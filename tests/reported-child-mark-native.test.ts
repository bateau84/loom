import { describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { createHash, createHmac } from "node:crypto"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store, type LedgerInsertObserver, type LedgerInsertReport, type RetirableSQL, type SQL } from "../src/store.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { installSessionMarkSchema, readSessionMark, SESSION_MARK_DEFINITIONS, writeReportedChildSessionMark, writeSessionMarks } from "../src/session-lifetime-marks.js"
import { SessionMarkWriteError, type SessionMarkAuthor } from "../src/session-mark-capture.js"
import { computeSessionFingerprint, directHistory } from "../src/session-fingerprint.js"
import { CHILD_SQL, placementLookup, type LookupExec, type LookupRequest, type LookupResult, type NativeRecord } from "../src/placement-lookup.js"
import * as reportedChildModule from "../src/reported-child-mark.js"
import { reportedChildLookupKey, writeReportedChildMark, type ReportedChildCapture } from "../src/reported-child-mark.js"

// ADR-014 F3b (section 7) and ARS-023 (ee077e9, amendment 5, H15) D27 W1 to W7: the reported-child mark written at the exact SUCCESS `subagent` finish. A failed finish never gets a mark or a lookup. Every case drives the real Store write path over
// disposable SQLite files through the real bun:sqlite adapter, with synthetic keys, Sessions, slugs and times. The supplied fingerprint is computed by the real F1 from a
// slug that the real F2 guarded lookup (`CHILD_SQL` over a synthetic `session_v2` table) returned; an independent HMAC in this file cross-checks the bytes. Failure injection
// fakes only an external SQLite failure on the connection, never the code under test. Nothing here reads native state, starts OpenCode, or touches a plugin hook: the part of
// capture that happens at the hook (reading `result.metadata`, binding the key, running the lookup in the reader's snapshot) is the F3a activation owner's, and `supplyFrom`
// below only stands in for it. The reader's own snapshot, latch and key-off behaviour is F2/F3a evidence, not claimed here.

const actor = (session_id: string, agent = "fixture-engineer") => ({ session_id, agent })
const K = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
const KEY_ID_HEX = createHmac("sha256", K).update("loom.key-id.v1", "utf8").digest().subarray(0, 8).toString("hex").toUpperCase()
const AUTHOR_KEY = new Uint8Array(8).fill(7)
const author = (fill: number): SessionMarkAuthor => ({ fp: new Uint8Array(32).fill(fill), keyId: AUTHOR_KEY })
const CHILD = "ses_CANARY_child_7f3a91", SLUG = "canary-slug-quiet-harbor", CREATED = 1_700_000_123_456
const PARENT = "ses_parent_X", PARENT_CREATED = 1_700_000_000_001, PROJECT = "prj_synthetic", WORK = "/work/synthetic"

/** The F4 definition written out independently of F1: HMAC-SHA256(K, tag || u32be-length-prefixed UTF-8 fields). */
function independentFp(id: string, slug: string, created: number): string {
  const field = (text: string) => { const body = Buffer.from(text, "utf8"), length = Buffer.alloc(4); length.writeUInt32BE(body.length); return Buffer.concat([length, body]) }
  return createHmac("sha256", K).update("loom.session-fp.v1", "utf8").update(field(id)).update(field(slug)).update(field(String(created))).digest().toString("hex").toUpperCase()
}
const childCapture = (over: Partial<ReportedChildCapture> = {}, id = CHILD, slug = SLUG, created = CREATED): ReportedChildCapture => {
  const result = computeSessionFingerprint(K, { id, slug, timeCreated: created })
  if (result.kind !== "fingerprint") throw new Error("test fingerprint unavailable")
  return { ...result.fingerprint, ...over }
}
type Seam = { copy: true; reportedChild?: ReportedChildCapture }
const seam = (reportedChild?: ReportedChildCapture): Seam => ({ copy: true, ...(reportedChild ? { reportedChild } : {}) })

function open(options: { schema?: boolean; wrap?: (connection: RetirableSQL) => SQL } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "loom-reported-child-"))
  const path = join(dir, "ledger.sqlite")
  const db = new Database(path)
  const connection = sqliteConnection(db)
  const store = new Store(options.wrap ? options.wrap(connection) : connection)
  if (options.schema !== false) expect(installSessionMarkSchema(connection)).toBe("intact")
  let closed = false
  return { dir, path, db, connection, store, close() { if (closed) return; closed = true; try { db.close(true) } catch { /* retired already */ } rmSync(dir, { recursive: true, force: true }) } }
}
type Fixture = ReturnType<typeof open>
const rows = (f: Fixture, sql: string, ...params: unknown[]) => f.db.query(sql).all(...(params as never[])) as Record<string, unknown>[]
const seqOf = (f: Fixture, id: string) => (f.db.query("SELECT seq FROM ledger WHERE id=?").get(id) as { seq: number }).seq
const childMarks = (f: Fixture) => rows(f, "SELECT subject,subject_id,role,session_id,kind,basis,ledger_hw,hex(key_id) AS key_id,hex(fp) AS fp FROM session_lifetime_mark WHERE role='reported-child' ORDER BY subject_id")
const rolesOf = (f: Fixture, id: string) => rows(f, "SELECT role,kind FROM session_lifetime_mark WHERE subject='ledger' AND subject_id=? ORDER BY role", seqOf(f, id)).map(row => `${row.role}:${row.kind}`)
const startData = (call: string, extra: Record<string, unknown> = {}) => ({ phase: "started", tool: "subagent", message_id: "msg", call_id: call, correlation_key: "key-" + call, observer_epoch: "epoch", input_digest: "d".repeat(64), capture_gap: false, ...extra })
const finishData = (call: string, extra: Record<string, unknown> = {}) => ({ phase: "finished", tool: "subagent", message_id: "msg", call_id: call, correlation_key: "key-" + call, observer_epoch: "epoch", input_digest: "d".repeat(64), result_digest: "r".repeat(64), status: "completed", ...extra })
/** X's selected Action plus a tracked subagent start, so the start carries an author mark and a copied selection mark. */
function trackedStart(f: Fixture, call = "c1", extra: Record<string, unknown> = {}) {
  if (!f.store.selected("X")) f.store.create("Synthetic", "goal", actor("X"), { author: author(1) })
  return f.store.startObservation(actor("X"), startData(call, extra), { author: author(1) })
}
const normalized = (value: unknown) => String(value).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>").replace(/[0-9a-f]{64}/g, "<hash>")
const ledgerSnapshot = (f: Fixture) => rows(f, "SELECT seq,action_id,session_id,kind,data FROM ledger ORDER BY seq").map(row => ({ ...row, action_id: normalized(row.action_id), data: normalized(row.data) }))
const thrown = (fn: () => unknown): unknown => { try { fn() } catch (error) { return error } return undefined }

/** The writer called directly in a write transaction of its own, for the reason-level cases. */
function judge(f: Fixture, finishId: string, capture: ReportedChildCapture, on: SQL = f.connection) {
  f.db.exec("BEGIN IMMEDIATE")
  try { const result = writeReportedChildMark(on, finishId, capture); f.db.exec("COMMIT"); return result } catch (error) { if (f.db.inTransaction) f.db.exec("ROLLBACK"); throw error }
}
/** What a completed after-hook event looks like to the extractor, and the same for a failed one. */
const completed = (sessionID: unknown) => ({ status: "completed", result: { metadata: { sessionID } } })

const ioFailure = () => Object.assign(new Error("injected"), { code: "SQLITE_IOERR", errno: 10 })
const constraintFailure = () => Object.assign(new Error("injected"), { code: "SQLITE_CONSTRAINT_CHECK", errno: 275 })
/** Chosen statements fail on the real connection. `insert` sees each private-table INSERT (1-based) before it runs. */
function faulty(fault: { exec?: (statement: string) => void; insert?: (n: number) => void; retire?: () => void }): (connection: RetirableSQL) => RetirableSQL {
  return real => {
    let inserts = 0
    return {
      retire: () => { fault.retire?.(); real.retire() },
      get inTransaction() { return real.inTransaction },
      exec: statement => { fault.exec?.(statement); return real.exec(statement) },
      prepare: statement => {
        const prepared = real.prepare(statement)
        if (!statement.startsWith("INSERT INTO session_lifetime_mark")) return prepared
        return { get: (...a) => prepared.get(...a), all: (...a) => prepared.all(...a), run: (...a) => { fault.insert?.(++inserts); return prepared.run(...a) } }
      },
    }
  }
}
const recording = (statements: string[]) => (real: RetirableSQL): RetirableSQL => ({
  retire: () => real.retire(),
  get inTransaction() { return real.inTransaction },
  exec: statement => { statements.push(statement); return real.exec(statement) },
  prepare: statement => { statements.push(statement); return real.prepare(statement) },
})

// ---- the supply: F2's guarded child-only lookup, then F1 ---------------------------------------------------------------------------

type Child = { id?: string; slug?: string; created?: number; project?: string; workspace?: string | null; directory?: string; updated?: number; parent?: string | null; fork?: string | null }
/** A synthetic `session_v2` with ARS-023 H2's declarations. The F2 statement itself runs against it, so the guard is real SQL. */
function nativeWorld(child: Child = {}, parent: Child = {}) {
  const db = new Database(":memory:")
  db.exec("CREATE TABLE session_v2 (id TEXT PRIMARY KEY, project_id TEXT, workspace_id TEXT, directory TEXT, time_updated INTEGER, slug TEXT NOT NULL, time_created INTEGER NOT NULL, parent_id TEXT, fork_session_id TEXT)")
  const put = (c: Child, defaults: Required<Pick<Child, "id" | "slug" | "created">> & { parent: string | null }) => db.query("INSERT INTO session_v2 VALUES (?,?,?,?,?,?,?,?,?)").run(
    c.id ?? defaults.id, c.project ?? PROJECT, c.workspace === undefined ? null : c.workspace, c.directory ?? WORK, c.updated ?? 100, c.slug ?? defaults.slug, c.created ?? defaults.created,
    c.parent === undefined ? defaults.parent : c.parent, c.fork === undefined ? null : c.fork)
  put(parent, { id: PARENT, slug: "parent-slug-ONLY-SEEN-BY-NOBODY", created: PARENT_CREATED, parent: null })
  put(child, { id: CHILD, slug: SLUG, created: CREATED, parent: PARENT })
  const record = (id: string, created: number): NativeRecord => ({ id, projectID: PROJECT, location: { directory: WORK }, time: { created, updated: 100 } })
  const columns = (db.query("PRAGMA table_info(session_v2)").all() as { name: string; type: string }[]).map(column => [column.name, column.type] as const)
  const rowsOf = (ids: readonly string[]) => ids.flatMap(id => db.query("SELECT id, project_id AS projectID, typeof(workspace_id) AS workspaceType, directory, time_updated AS timeUpdated FROM session_v2 WHERE id=?").all(id)) as never[]
  return { db, record, columns, rowsOf }
}
/** Runs the real F2 pure unit over the world, as the reader would inside its snapshot, and settles with the same rows (the reader's own result). */
function guardedLookup(world: ReturnType<typeof nativeWorld>, over: { childCreated?: number; parentCreated?: number; throwing?: boolean; settleRows?: never[] } = {}): LookupResult {
  const request: LookupRequest = { kind: "reported-child", child: world.record(CHILD, over.childCreated ?? CREATED), parent: world.record(PARENT, over.parentCreated ?? PARENT_CREATED) }
  const lookup = placementLookup(request, PROJECT)
  const rows = world.rowsOf(lookup.ids)
  const exec: LookupExec = (sql, params) => { if (over.throwing) throw new Error("injected"); expect(sql).toBe(CHILD_SQL); return world.db.query(sql).values(...params) as unknown[][] }
  const pending = lookup.inSnapshot({ ids: lookup.ids, rows, columns: world.columns }, exec)
  return pending.settle({ available: true, rows: over.settleRows ?? rows })
}
/** Stands in for the capture handler that the F3a activation owner writes: a fingerprint only for a child the guarded lookup returned a slug for. */
function supplyFrom(result: LookupResult, created = CREATED): ReportedChildCapture | undefined {
  const state = result.get(CHILD)
  return state?.state === "slug" ? childCapture({}, CHILD, state.slug, created) : undefined
}

// ---- W1: success finish ------------------------------------------------------------------------------------------------------------

describe("W1: a success finish writes exactly one reported-child mark, of the finish's own row, holding only the keyed fingerprint", () => {
  test("the row's shape, its subject, its fingerprint and its key, and the stored records equal those of an untracked finish", () => {
    const f = open(), control = open()
    try {
      const inserts: LedgerInsertReport[] = []
      const observer: LedgerInsertObserver = { wants: () => true, inserted: report => inserts.push(report), invalidate: () => { throw new Error("the witness was invalidated") } }
      f.store.attachLedgerObserver(observer)
      trackedStart(f); trackedStart(control)
      const world = nativeWorld()
      const supplied = supplyFrom(guardedLookup(world))
      expect(supplied).toBeDefined()
      const finished = f.store.finishObservation(actor("X"), finishData("c1"), true, true, seam(supplied))!
      const plain = control.store.finishObservation(actor("X"), finishData("c1"), true, true, seam())!
      expect(finished.data.attribution).toBe("captured-at-start")
      const marks = childMarks(f)
      expect(marks).toHaveLength(1)
      const mark = marks[0]!
      expect(mark).toEqual({ subject: "ledger", subject_id: seqOf(f, finished.id), role: "reported-child", session_id: null, kind: "direct", basis: null, ledger_hw: null, key_id: KEY_ID_HEX, fp: independentFp(CHILD, SLUG, CREATED) })
      // The subject is the finish insert's own row ID, as the connection reported it for that INSERT.
      expect(mark.subject_id).toBe(inserts.find(report => report.id === finished.id)!.seq)
      // Beside the F3a copies, which are unchanged; the mark stands alone.
      expect(rolesOf(f, finished.id)).toEqual(["author:copied", "reported-child:direct", "selection:copied"])
      // Normal write preservation: every stored ledger row is that of the finish written without the supply.
      expect(ledgerSnapshot(f)).toEqual(ledgerSnapshot(control))
      expect(rolesOf(control, plain.id)).toEqual(["author:copied", "selection:copied"])
      // The stored mark reads back as a valid reported-child shape and carries no ledger_hw.
      const stored = readSessionMark(f.connection, "ledger", seqOf(f, finished.id), "reported-child")
      expect(stored.status).toBe("present")
      expect(stored.status === "present" && stored.mark.sessionId === null && stored.mark.ledgerHw === null && stored.mark.basis === null).toBe(true)
    } finally { f.close(); control.close() }
  })

  test("a start with no marks, or none of its own selection, still gets the mark: each mark stands alone", () => {
    const f = open()
    try {
      f.store.startObservation(actor("X"), startData("untracked")) // written without tracking: no author mark, no selection
      const finished = f.store.finishObservation(actor("X"), finishData("untracked"), true, true, seam(childCapture()))!
      expect(rolesOf(f, finished.id)).toEqual(["reported-child:direct"])
      f.store.startObservation(actor("X"), startData("none"), { author: author(2) }) // no Action selected: basis none, nothing to copy
      const noneFinish = f.store.finishObservation(actor("X"), finishData("none"), true, true, seam(childCapture()))!
      expect(rolesOf(f, noneFinish.id)).toEqual(["author:copied", "reported-child:direct"])
      expect(childMarks(f)).toHaveLength(2)
    } finally { f.close() }
  })

  test("a finish whose Store has no private objects, or whose adapter cannot be retired, is recorded and gets no mark and no private statement", () => {
    const bare = open({ schema: false })
    try {
      bare.store.startObservation(actor("X"), startData("c1"), { author: author(1) })
      const finished = bare.store.finishObservation(actor("X"), finishData("c1"), true, true, seam(childCapture()))!
      expect(finished.data.attribution).toBe("captured-at-start")
      expect(rows(bare, "SELECT name FROM sqlite_schema WHERE name LIKE 'session\\_%' ESCAPE '\\'")).toEqual([]) // the writer creates nothing
    } finally { bare.close() }
    const statements: string[] = []
    const fixed = open({ wrap: real => { const wrapped = recording(statements)(real); return { exec: wrapped.exec, prepare: wrapped.prepare, get inTransaction() { return real.inTransaction } } as SQL } })
    try {
      trackedStart(fixed)
      statements.length = 0
      fixed.store.finishObservation(actor("X"), finishData("c1"), true, true, seam(childCapture()))
      expect(statements.filter(statement => /session_lifetime_mark|loom_session_mark|FROM ledger WHERE id = \?/.test(statement))).toEqual([]) // a non-retirable adapter ignores capture entirely
      expect(childMarks(fixed)).toEqual([])
    } finally { fixed.close() }
  })
})

// ---- W2: a failed finish gets no mark and no lookup, and is still written (ARS-023 amendment 5, H15) ----------------------------------

describe("W2: a failed finish gets no mark and no lookup, and is retained; there is no error source to enable", () => {
  /** The statements other than the one read of the stored finish row that the writer judges (a ledger read, never a mark or a native read). */
  const withoutFinishRead = (statements: string[]) => statements.filter(statement => !/FROM ledger WHERE id = \?/.test(statement))

  test("through the Store an error finish, with a supply and with synthetic metadata in its data, is recorded as a paired finish with its copies, and gets no mark and no private statement", () => {
    const withSupply: string[] = [], without: string[] = []
    const a = open({ wrap: recording(withSupply) }), b = open({ wrap: recording(without) })
    try {
      for (const f of [a, b]) trackedStart(f)
      withSupply.length = 0; without.length = 0
      // Synthetic hook-visible metadata names the canary child, in the data the Store stores and in a supplied fingerprint of that child.
      const failure = { status: "error", metadata: { sessionID: CHILD }, error: { format: "loom-tool-error/v1", message: "synthetic failure", metadata: { sessionID: CHILD } } }
      const finished = a.store.finishObservation(actor("X"), finishData("c1", failure), true, true, seam(childCapture()))!
      b.store.finishObservation(actor("X"), finishData("c1", failure), true, true, seam())
      expect(finished.data.status).toBe("error")
      expect(finished.data.attribution).toBe("captured-at-start") // the failed finish is retained, paired and attributed as before
      expect(rows(a, "SELECT 1 FROM ledger WHERE id=?", finished.id)).toHaveLength(1)
      expect(childMarks(a)).toEqual([])
      expect(rolesOf(a, finished.id)).toEqual(["author:copied", "selection:copied"])
      expect(withoutFinishRead(withSupply)).toEqual(without) // no savepoint, no mark statement, nothing private
      expect(withSupply.length - without.length).toBe(1) // the one read of the stored finish, which is how the writer learns its status
    } finally { a.close(); b.close() }
  })

  test("the writer refuses every finish whose stored status is not exactly `completed`, whatever it is given", () => {
    const f = open()
    try {
      const ids: [string, string][] = []
      for (const [index, status] of ["error", "running", "", "Completed", "completed ", "COMPLETED", "failed", "aborted"].entries()) {
        trackedStart(f, "s" + index)
        const finished = f.store.finishObservation(actor("X"), finishData("s" + index, { status }), true, true, seam())!
        ids.push([status, finished.id])
      }
      trackedStart(f, "absent")
      const { status: _omitted, ...noStatus } = finishData("absent")
      ids.push(["(no status)", f.store.finishObservation(actor("X"), noStatus, true, true, seam())!.id])
      for (const [status, id] of ids) expect(judge(f, id, childCapture()), JSON.stringify(status)).toEqual({ status: "skipped", reason: "not-completed-finish" })
      expect(childMarks(f)).toEqual([])
      // Positive control: the same finish written as completed gets its mark.
      trackedStart(f, "ok")
      const ok = f.store.finishObservation(actor("X"), finishData("ok"), true, true, seam(childCapture()))!
      expect(rolesOf(f, ok.id)).toEqual(["author:copied", "reported-child:direct", "selection:copied"])
    } finally { f.close() }
  })

  test("the module offers no error source, no policy and no switch: its whole surface is the key extractor and the writer", () => {
    expect(Object.keys(reportedChildModule).sort()).toEqual(["reportedChildLookupKey", "writeReportedChildMark"])
    expect(reportedChildLookupKey.length).toBe(1) // one argument: the event
    expect(writeReportedChildMark.length).toBe(3) // db, finish ID, supply: no third-party override
  })

  test("the lookup key: only `result.metadata.sessionID` of a completed event; a failed one makes no lookup whatever metadata it carries", () => {
    expect(reportedChildLookupKey(completed("ses_child1"))).toBe("ses_child1")
    const failed: [string, unknown][] = [
      ["error with error.metadata.sessionID", { status: "error", error: { message: "x", metadata: { sessionID: "ses_child1" } } }],
      ["error with result.metadata.sessionID", { status: "error", result: { metadata: { sessionID: "ses_child1" } } }],
      ["error with both", { status: "error", result: { metadata: { sessionID: "ses_child1" } }, error: { metadata: { sessionID: "ses_child1" } } }],
      ["error with the projected plain error and a key beside it", { status: "error", error: { format: "loom-tool-error/v1", message: "x" }, sessionID: "ses_child1" }],
      ["no status", { result: { metadata: { sessionID: "ses_child1" } } }], ["status running", { status: "running", result: { metadata: { sessionID: "ses_child1" } } }],
      ["status Completed", { status: "Completed", result: { metadata: { sessionID: "ses_child1" } } }], ["status completed with a space", { status: "completed ", result: { metadata: { sessionID: "ses_child1" } } }],
      ["a null event", null], ["an array event", [completed("ses_child1")]],
    ]
    for (const [label, event] of failed) expect(reportedChildLookupKey(event), label).toBeUndefined()
    // A completed event reads only its result: an error field beside it is not a second source.
    expect(reportedChildLookupKey({ ...completed("ses_ok"), error: { metadata: { sessionID: "ses_other" } } })).toBe("ses_ok")
    expect(reportedChildLookupKey({ status: "completed", error: { metadata: { sessionID: "ses_other" } } })).toBeUndefined()
  })
})

// ---- the key is never inferred from a payload ---------------------------------------------------------------------------------------

describe("the lookup key is read from one field and inferred from nothing", () => {
  test("a value that is not a string uid at exactly `result.metadata.sessionID` gives no key", () => {
    const refused: [string, unknown][] = [
      ["no result", { status: "completed" }], ["undefined result", { status: "completed", result: undefined }], ["null result", { status: "completed", result: null }],
      ["a string result", { status: "completed", result: "ses_x" }], ["a number result", { status: "completed", result: 7 }], ["an array result", { status: "completed", result: [completed("ses_x").result] }],
      ["no metadata", { status: "completed", result: {} }], ["metadata not an object", { status: "completed", result: { metadata: "ses_x" } }],
      ["metadata an array", { status: "completed", result: { metadata: [{ sessionID: "ses_x" }] } }], ["no sessionID", { status: "completed", result: { metadata: {} } }],
      ["a number", completed(7)], ["an object", completed({})], ["an array", completed(["ses_x"])], ["null", completed(null)], ["empty", completed("")], ["a space", completed("has space")],
      ["a slash", completed("a/b")], ["121 characters", completed("a".repeat(121))], ["a leading dash", completed("-ses")], ["a non-ASCII letter", completed("ses_é")], ["a NUL", completed("ses\u0000x")],
      ["a newline", completed("ses_x\n")], ["a boxed string", completed(Object("ses_x"))],
    ]
    for (const [label, event] of refused) expect(reportedChildLookupKey(event), label).toBeUndefined()
    expect(reportedChildLookupKey(completed("a".repeat(120)))).toBe("a".repeat(120))
  })

  test("another field, another place or text that merely names a Session is never a candidate", () => {
    const text = JSON.stringify({ sessionID: "ses_x" })
    const inResult = (result: unknown) => ({ status: "completed", result })
    const elsewhere: [string, unknown][] = [
      ["result.sessionID", inResult({ sessionID: "ses_x" })], ["result.output.sessionID", inResult({ output: { sessionID: "ses_x" } })], ["output.metadata (the hook's other field)", inResult({ output: { metadata: { sessionID: "ses_x" } } })],
      ["event.metadata", { status: "completed", metadata: { sessionID: "ses_x" } }], ["event.output.metadata", { status: "completed", output: { metadata: { sessionID: "ses_x" } } }], ["event.sessionID", { status: "completed", sessionID: "ses_x" }],
      ["metadata.session.id", inResult({ metadata: { session: { id: "ses_x" } } })], ["metadata.child_session_id", inResult({ metadata: { child_session_id: "ses_x" } })], ["metadata.sessionId", inResult({ metadata: { sessionId: "ses_x" } })],
      ["metadata.status text", inResult({ metadata: { status: "running " + "ses_x" } })], ["a text output naming it", inResult({ output: "sessionID: ses_x", content: [{ type: "text", text }] })],
      ["JSON text in metadata", inResult({ metadata: text })], ["a task_id style field", inResult({ metadata: { task_id: "ses_x" } })], ["the input", { status: "completed", input: { sessionID: "ses_x" } }],
    ]
    for (const [label, event] of elsewhere) expect(reportedChildLookupKey(event), label).toBeUndefined()
  })

  test("an accessor or an inherited member is never invoked or followed; an own data property of a plain class instance is read", () => {
    let calls = 0
    const status = { get status() { calls++; return "completed" }, result: { metadata: { sessionID: "ses_x" } } }
    const outer = { status: "completed", get result() { calls++; return { metadata: { sessionID: "ses_x" } } } }
    const middle = { status: "completed", result: { get metadata() { calls++; return { sessionID: "ses_x" } } } }
    const inner = { status: "completed", result: { metadata: { get sessionID() { calls++; return "ses_x" } } } }
    const inherited = Object.create({ status: "completed", result: { metadata: { sessionID: "ses_x" } } })
    const innerInherited = { status: "completed", result: { metadata: Object.create({ sessionID: "ses_x" }) } }
    for (const event of [status, outer, middle, inner, inherited, innerInherited]) expect(reportedChildLookupKey(event)).toBeUndefined()
    expect(calls).toBe(0)
    class HostResult { metadata = { sessionID: "ses_class" } }
    expect(reportedChildLookupKey({ status: "completed", result: new HostResult() })).toBe("ses_class")
  })
})

// ---- W3: no mark, and the finish still written -------------------------------------------------------------------------------------

describe("W3: no mark, and the finish still written", () => {
  test("only an exact subagent finish: another tool name, a lookalike or a wrapper never gets the mark, even paired and supplied", () => {
    const f = open()
    try {
      f.store.create("Synthetic", "goal", actor("X"), { author: author(1) })
      const finishes: [string, string][] = []
      for (const [index, tool] of ["bash", "execute", "codemode", "Subagent", "SUBAGENT", "subagent ", " subagent", "sub-agent", "subagents", "task"].entries()) {
        const call = "t" + index
        f.store.startObservation(actor("X"), startData(call, { tool }), { author: author(1) })
        const finished = f.store.finishObservation(actor("X"), finishData(call, { tool }), true, true, seam(childCapture()))!
        expect(finished.data.attribution, tool).toBe("captured-at-start")
        finishes.push([tool, finished.id])
      }
      expect(childMarks(f)).toEqual([])
      for (const [tool, id] of finishes) expect(judge(f, id, childCapture()), tool).toEqual({ status: "skipped", reason: "not-subagent-finish" })
    } finally { f.close() }
  })

  test("only a finish the Store paired: every unmatched reason gets no mark, and the finish is recorded unpaired", () => {
    const f = open()
    try {
      f.store.create("Synthetic", "goal", actor("X"), { author: author(1) })
      trackedStart(f, "pair")
      trackedStart(f, "control")
      f.store.startObservation(actor("X"), startData("restarted", { observer_epoch: "old" }), { author: author(1) })
      f.store.startObservation(actor("X"), startData("input"), { author: author(1) })
      f.store.startObservation(actor("X"), startData("gap", { capture_gap: true }), { author: author(1) })
      f.store.startObservation(actor("X"), startData("dup"), { author: author(1) })
      f.db.prepare("INSERT INTO ledger(id,action_id,session_id,kind,data) SELECT 'second-start',action_id,session_id,kind,data FROM ledger WHERE json_extract(data,'$.data.call_id')='dup'").run()
      f.store.startObservation(actor("X"), startData("pairing-off"), { author: author(1) })
      const cases: Array<[string, string, Record<string, unknown>, boolean, string]> = [
        ["no start", "none", finishData("none"), true, "missing-start"],
        ["another observer epoch", "restarted", finishData("restarted"), true, "observer-restarted"],
        ["different input", "input", finishData("input", { input_digest: "x".repeat(64) }), true, "input-mismatch"],
        ["start after a capture gap", "gap", finishData("gap"), true, "capture-gap"],
        ["ambiguous host call", "dup", finishData("dup"), true, "ambiguous-host-call"],
        ["pairing disabled", "pairing-off", finishData("pairing-off"), false, "capture-gap"],
      ]
      for (const [label, , data, allow, reason] of cases) {
        const finished = f.store.finishObservation(actor("X"), data, allow, true, seam(childCapture()))!
        expect(finished.data.attribution, label).toContain(reason)
        expect(judge(f, finished.id, childCapture()), label).toEqual({ status: "skipped", reason: "unpaired-finish" })
      }
      // Another Session, or another agent of this one, finishing the same key has no start of its own.
      expect(f.store.finishObservation(actor("Y"), finishData("pair"), true, true, seam(childCapture()))!.data.start_id).toBeUndefined()
      expect(f.store.finishObservation(actor("X", "another-agent"), finishData("pair"), true, true, seam(childCapture()))!.data.start_id).toBeUndefined()
      expect(childMarks(f)).toEqual([])
      // Declined altogether by capture-off: not written, so nothing can be marked.
      expect(f.store.finishObservation(actor("X"), finishData("absent"), true, false, seam(childCapture()))).toBeUndefined()
      // Positive control after every negative: the paired one gets its mark.
      expect(f.store.finishObservation(actor("X"), finishData("control"), true, true, seam(childCapture()))!.data.attribution).toBe("captured-at-start")
      expect(childMarks(f)).toHaveLength(1)
    } finally { f.close() }
  })

  test("an unmatched finish that carries a start_id in its own data is still unpaired: only the Store's own attribution establishes a pairing", () => {
    const f = open()
    try {
      const started = trackedStart(f, "spoof")
      // Pairing is off, so the Store records the finish unpaired; the caller's data (here a real, consistent start ID) is stored beside it.
      const spoofed = f.store.finishObservation(actor("X"), finishData("spoof", { start_id: started.id }), false, true, seam(childCapture()))!
      expect(spoofed.data.start_id).toBe(started.id)
      expect(spoofed.data.attribution).toContain("capture-gap")
      expect(childMarks(f)).toEqual([])
      expect(judge(f, spoofed.id, childCapture())).toEqual({ status: "skipped", reason: "unpaired-finish" })
      expect(childMarks(f)).toEqual([])
    } finally { f.close() }
  })

  test("a pairing the Store accepts but the stored rows do not support is refused: a start that is not a subagent start, or another message or call", () => {
    const f = open()
    try {
      f.store.create("Synthetic", "goal", actor("X"), { author: author(1) })
      // One correlation key, so the Store pairs them; only the stored facts differ.
      const cases: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
        ["a start of another tool", { tool: "bash" }, {}],
        ["another message", { message_id: "other" }, {}],
        ["another call", { call_id: "other" }, {}],
      ]
      for (const [index, [label, startOver, finishOver]] of cases.entries()) {
        const call = "forged" + index
        f.store.startObservation(actor("X"), startData(call, { correlation_key: "shared-" + call, ...startOver }), { author: author(1) })
        const finished = f.store.finishObservation(actor("X"), finishData(call, { correlation_key: "shared-" + call, ...finishOver }), true, true, seam(childCapture()))!
        expect(finished.data.attribution, label).toBe("captured-at-start")
        expect(judge(f, finished.id, childCapture()), label).toEqual({ status: "skipped", reason: "unpaired-finish" })
      }
      expect(childMarks(f)).toEqual([])
    } finally { f.close() }
  })

  test("a row that is not a finish of a subagent call, or does not exist: the start, a non-observation record, an unknown ID", () => {
    const f = open()
    try {
      const started = trackedStart(f)
      const claim = f.store.record(actor("X"), undefined, { kind: "claim", statement: "claim" })
      expect(judge(f, started.id, childCapture())).toEqual({ status: "skipped", reason: "not-subagent-finish" })
      expect(judge(f, claim.id, childCapture())).toEqual({ status: "skipped", reason: "not-subagent-finish" })
      expect(judge(f, "no-such-record", childCapture())).toEqual({ status: "skipped", reason: "finish-unavailable" })
      expect(judge(f, undefined as unknown as string, childCapture())).toEqual({ status: "skipped", reason: "finish-unavailable" })
      expect(childMarks(f)).toEqual([])
    } finally { f.close() }
  })

  test("a supply that is not a 32-byte fingerprint with an 8-byte key ID is refused before any statement runs, and through the Store the finish is recorded and unmarked", () => {
    const statements: string[] = []
    let adapter: SQL | undefined
    const f = open({ wrap: real => (adapter = recording(statements)(real)) })
    try {
      trackedStart(f)
      const finished = f.store.finishObservation(actor("X"), finishData("c1"), true, true, seam())!
      const good = childCapture()
      const refused: [string, unknown][] = [
        ["fp too short", { ...good, fp: new Uint8Array(31) }], ["fp too long", { ...good, fp: new Uint8Array(33) }], ["key id too short", { ...good, keyId: new Uint8Array(7) }],
        ["key id too long", { ...good, keyId: new Uint8Array(9) }], ["fp as an array", { ...good, fp: Array.from(good.fp) }], ["fp as hex text", { ...good, fp: "ab".repeat(32) }],
        ["fp as a Buffer view of the wrong length", { ...good, fp: Buffer.alloc(16) }], ["fp missing", { keyId: good.keyId }], ["key id missing", { fp: good.fp }],
        ["a null supply", null], ["no supply", undefined], ["a string supply", "ses_x"], ["a number supply", 7],
      ]
      statements.length = 0
      for (const [label, supply] of refused) expect(writeReportedChildMark(adapter!, finished.id, supply as ReportedChildCapture), label).toEqual({ status: "skipped", reason: "invalid-capture" })
      expect(statements).toEqual([]) // the recorder is the Store's own adapter: the writer reached neither a read nor a savepoint
      // Through the Store the same supplies leave the finish recorded and unmarked.
      for (const [index, [label, supply]] of refused.entries()) {
        trackedStart(f, "r" + index)
        const through = f.store.finishObservation(actor("X"), finishData("r" + index), true, true, { copy: true, reportedChild: supply as ReportedChildCapture })!
        expect(through.data.attribution, label).toBe("captured-at-start")
      }
      expect(childMarks(f)).toEqual([])
    } finally { f.close() }
  })

  test("the supply is made only for a child the guarded lookup returned: every refusal of the lookup gives nothing to supply, so the finish is recorded and unmarked", () => {
    const refusals: Array<[string, () => LookupResult]> = [
      ["not X's child (another parent)", () => guardedLookup(nativeWorld({ parent: "ses_someone_else" }))],
      ["a fork of X's child (parent null)", () => guardedLookup(nativeWorld({ parent: null, fork: PARENT }))],
      ["a fork that still names the parent", () => guardedLookup(nativeWorld({ fork: "ses_origin" }))],
      ["a parent creation time mismatch", () => guardedLookup(nativeWorld(), { parentCreated: PARENT_CREATED + 1 })],
      ["a child creation time mismatch (the private mismatch state)", () => guardedLookup(nativeWorld(), { childCreated: CREATED + 1 })],
      ["the child not admitted: another project", () => guardedLookup(nativeWorld({ project: "prj_other" }))],
      ["the child not admitted: a workspace", () => guardedLookup(nativeWorld({ workspace: "wrk_1" }))],
      ["the child not admitted: another directory", () => guardedLookup(nativeWorld({ directory: "/elsewhere" }))],
      ["the parent not admitted", () => guardedLookup(nativeWorld({}, { project: "prj_other" }))],
      ["a lookup exception", () => guardedLookup(nativeWorld(), { throwing: true })],
      ["the after-close decision disagreeing with the in-snapshot one", () => guardedLookup(nativeWorld(), { settleRows: nativeWorld({ directory: "/elsewhere" }).rowsOf([CHILD, PARENT]) })],
      ["an unusable slug", () => guardedLookup(nativeWorld({ slug: "bad\uFFFDslug" }))],
    ]
    const f = open()
    try {
      // Positive control first: the same world, unmodified, supplies and the finish gets its mark.
      trackedStart(f, "control")
      const control = supplyFrom(guardedLookup(nativeWorld()))
      expect(control).toBeDefined()
      f.store.finishObservation(actor("X"), finishData("control"), true, true, seam(control))
      expect(childMarks(f)).toHaveLength(1)
      for (const [index, [label, lookup]] of refusals.entries()) {
        const supplied = supplyFrom(lookup())
        expect(supplied, label).toBeUndefined()
        trackedStart(f, "n" + index)
        const finished = f.store.finishObservation(actor("X"), finishData("n" + index), true, true, seam(supplied))!
        expect(finished.data.attribution, label).toBe("captured-at-start")
        expect(rolesOf(f, finished.id), label).toEqual(["author:copied", "selection:copied"])
      }
      expect(childMarks(f)).toHaveLength(1)
    } finally { f.close() }
  })

  test("the supplied fingerprint is the CHILD's only: the same lookup never projects the parent's slug, and a fingerprint over the parent differs from the stored one", () => {
    const world = nativeWorld()
    const result = guardedLookup(world)
    expect([...result.keys()]).toEqual([CHILD]) // one entry, for the child; the parent has none
    expect(JSON.stringify([...result])).not.toContain("parent-slug")
    expect(supplyFrom(result)!.fp).not.toEqual(childCapture({}, PARENT, "parent-slug-ONLY-SEEN-BY-NOBODY", PARENT_CREATED).fp)
    expect(Buffer.from(supplyFrom(result)!.fp).toString("hex").toUpperCase()).toBe(independentFp(CHILD, SLUG, CREATED))
  })
})

// ---- W4: failure classes -------------------------------------------------------------------------------------------------------------

describe("W4: an optional failure of the mark insert keeps the finish; a mandatory one fails the whole finish; a failed cleanup is fixed and contained", () => {
  /** A tracked start, then the finish under test: its two copies are the finish's private inserts 1 and 2, the reported-child mark is insert 3. Earlier inserts are not counted. */
  const counter = { armed: false, seen: 0 }
  const onFinish = (fault: (n: number) => void) => (n: number) => { if (counter.armed) fault(++counter.seen) }
  const finishCase = (f: Fixture, call = "c1") => { trackedStart(f, call); counter.armed = true; counter.seen = 0; return () => f.store.finishObservation(actor("X"), finishData(call), true, true, seam(childCapture())) }

  test("a constraint failure of the reported-child insert rolls back its savepoint only: the finish and the copies stand, and the next finish is unaffected", () => {
    const f = open({ wrap: faulty({ insert: onFinish(n => { if (n === 3) throw constraintFailure() }) }) })
    try {
      const finish = finishCase(f)
      const finished = finish()!
      expect(f.db.inTransaction).toBe(false)
      expect(finished.data.attribution).toBe("captured-at-start")
      expect(rows(f, "SELECT 1 FROM ledger WHERE id=?", finished.id)).toHaveLength(1)
      expect(rolesOf(f, finished.id)).toEqual(["author:copied", "selection:copied"])
      expect(childMarks(f)).toEqual([])
      expect(rows(f, "SELECT name FROM sqlite_schema WHERE type='savepoint'")).toEqual([]) // nothing is left open
      // Later insert numbers succeed: the same path writes the mark once the fault is gone.
      counter.armed = false
      trackedStart(f, "c2")
      f.store.finishObservation(actor("X"), finishData("c2"), true, true, seam(childCapture()))
      expect(childMarks(f)).toHaveLength(1)
    } finally { f.close() }
  })

  test("a mandatory failure (I/O) at the reported-child insert fails the whole finish exactly as it would without tracking: no finish row, no copy, no mark", () => {
    const f = open({ wrap: faulty({ insert: onFinish(n => { if (n === 3) throw ioFailure()  }) }) })
    try {
      const finish = finishCase(f)
      const before = rows(f, "SELECT 1 FROM ledger").length, marksBefore = rows(f, "SELECT 1 FROM session_lifetime_mark").length
      const error = thrown(finish) as { code?: string }
      expect(error.code).toBe("SQLITE_IOERR")
      expect(f.db.inTransaction).toBe(false)
      expect(rows(f, "SELECT 1 FROM ledger")).toHaveLength(before)
      expect(rows(f, "SELECT 1 FROM session_lifetime_mark")).toHaveLength(marksBefore)
      expect(childMarks(f)).toEqual([])
    } finally { f.close() }
  })

  test("a savepoint cleanup that fails becomes the fixed write error with no cause, no value, no claim of rollback, and the whole finish is rolled back", () => {
    const secret = CHILD + " " + SLUG
    let armed = false
    for (const unwind of ["ROLLBACK TO", "RELEASE"]) {
      armed = false
      const nested = () => Object.assign(new Error(secret), { code: "SQLITE_IOERR", errno: 10 })
      const f = open({ wrap: faulty({ insert: onFinish(n => { if (n === 3) { armed = true; throw constraintFailure() } }), exec: statement => { if (armed && statement.startsWith(unwind)) throw nested() } }) })
      try {
        const finish = finishCase(f)
        const before = rows(f, "SELECT 1 FROM ledger").length
        const error = thrown(finish) as SessionMarkWriteError
        expect(error, unwind).toBeInstanceOf(SessionMarkWriteError)
        expect(error.code).toBe("SESSION_MARK_WRITE_FAILED")
        expect(error.message).toBe("Session mark cleanup failed")
        expect("cause" in error, unwind).toBe(false)
        expect(Object.keys(error).sort()).toEqual(["code", "name"])
        expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(CHILD)
        expect(String(error.stack)).not.toContain(CHILD)
        expect(f.db.inTransaction).toBe(false)
        expect(rows(f, "SELECT 1 FROM ledger")).toHaveLength(before) // the finish, which the mark step belonged to, is not kept
        expect(childMarks(f)).toEqual([])
      } finally { f.close() }
    }
  })

  test("a cleanup failure followed by a rollback that cannot be confirmed retires the shared adapter through the Store's containment, with the fixed unconfirmed error", () => {
    let armed = false, retired = 0
    const f = open({ wrap: faulty({
      insert: onFinish(n => { if (n === 3) { armed = true; throw constraintFailure() } }),
      exec: statement => { if (armed && (statement.startsWith("ROLLBACK TO") || statement === "ROLLBACK")) throw ioFailure() },
      retire: () => { retired++ },
    }) })
    try {
      const finish = finishCase(f)
      const error = thrown(finish) as SessionMarkWriteError
      expect(error).toBeInstanceOf(SessionMarkWriteError)
      expect(error.code).toBe("SESSION_MARK_ROLLBACK_UNCONFIRMED")
      expect("cause" in error).toBe(false)
      expect(retired).toBe(1)
    } finally { f.close() }
  })
})

// ---- W5: the table refuses what the writer must never write ----------------------------------------------------------------------------------

describe("W5: the table and the writers refuse a reported-child row that names a Session, is copied, carries a basis or a high-water, or repeats", () => {
  const insert = (f: Fixture, seq: number, over: Partial<Record<"role" | "session_id" | "kind" | "basis" | "ledger_hw" | "fp" | "key_id", unknown>> = {}) => {
    const value = { role: "reported-child", session_id: null, kind: "direct", basis: null, ledger_hw: null, fp: new Uint8Array(32).fill(5), key_id: new Uint8Array(8).fill(7), ...over }
    return f.db.query("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('ledger',?,?,?,?,?,?,?,?)")
      .run(seq as never, value.role as never, value.session_id as never, value.fp as never, value.key_id as never, value.kind as never, value.basis as never, value.ledger_hw as never)
  }
  const code = (fn: () => unknown) => (thrown(fn) as { code?: string } | undefined)?.code

  test("each malformed reported-child row is refused by the table's own CHECKs, a second row for one finish by the primary key, and a well-formed one is accepted", () => {
    const f = open()
    try {
      trackedStart(f)
      const finished = f.store.finishObservation(actor("X"), finishData("c1"), true, true, seam())!
      const seq = seqOf(f, finished.id)
      for (const [label, over] of [["a Session ID", { session_id: CHILD }], ["a copied kind", { kind: "copied" }], ["a basis", { basis: "explicit" }], ["a ledger high-water", { ledger_hw: 3 }],
        ["a short fingerprint", { fp: new Uint8Array(31) }], ["a text fingerprint", { fp: "x".repeat(32) }], ["a short key id", { key_id: new Uint8Array(7) }]] as const) {
        expect(code(() => insert(f, seq, over)), label).toBe("SQLITE_CONSTRAINT_CHECK")
      }
      expect(childMarks(f)).toEqual([])
      insert(f, seq) // the well-formed row (control)
      expect(code(() => insert(f, seq, { fp: new Uint8Array(32).fill(6) }))).toBe("SQLITE_CONSTRAINT_PRIMARYKEY")
      expect(childMarks(f)).toHaveLength(1)
    } finally { f.close() }
  })

  test("the writer never replaces: a second write for the finish is skipped, and the first fingerprint stands", () => {
    const f = open()
    try {
      trackedStart(f)
      const finished = f.store.finishObservation(actor("X"), finishData("c1"), true, true, seam(childCapture()))!
      const first = childMarks(f)
      expect(judge(f, finished.id, childCapture({}, CHILD, "another-slug", CREATED))).toEqual({ status: "skipped", reason: "constraint" })
      expect(childMarks(f)).toEqual(first)
    } finally { f.close() }
  })

  test("`writeSessionMarks` still refuses the role, and the reported-child entry point refuses every other role and any non-null Session", () => {
    const f = open()
    try {
      trackedStart(f)
      const finished = f.store.finishObservation(actor("X"), finishData("c1"), true, true, seam())!
      const seq = seqOf(f, finished.id)
      const mark = { subject: "ledger" as const, subjectId: seq, role: "reported-child", sessionId: null, fp: new Uint8Array(32).fill(5), keyId: new Uint8Array(8).fill(7), kind: "direct" as const, basis: null }
      expect(writeSessionMarks(f.connection, [mark])).toEqual({ status: "skipped", reason: "invalid-mark" })
      for (const [label, over] of [["author", { role: "author", sessionId: "X", basis: "explicit" as const }], ["selection", { role: "selection", sessionId: "X", kind: "copied" as const }], ["a reference", { role: "ref:question_id", sessionId: "X", kind: "copied" as const }],
        ["a Session", { sessionId: CHILD }], ["copied", { kind: "copied" as const }], ["a basis", { basis: "none" as const }], ["a focus subject", { subject: "focus" as const, subjectId: "X" }], ["a Plan subject", { subject: "plan" as const, subjectId: "1:act" }]] as const) {
        expect(writeReportedChildSessionMark(f.connection, { ...mark, ...over }), label).toEqual({ status: "skipped", reason: "invalid-mark" })
      }
      expect(writeReportedChildSessionMark(f.connection, { ...mark, subjectId: 987654 })).toEqual({ status: "skipped", reason: "subject-missing" }) // only an existing finish row
      expect(rows(f, "SELECT 1 FROM session_lifetime_mark WHERE role='reported-child'")).toEqual([])
      expect(writeReportedChildSessionMark(f.connection, mark)).toEqual({ status: "written", count: 1 })
    } finally { f.close() }
  })
})

// ---- W6: the child is not stored anywhere ----------------------------------------------------------------------------------------------------

describe("W6: the child's raw ID and slug appear in no mark row, no new column and no byte of the database", () => {
  test("a canary child ID and slug are absent from every stored byte after capture, while the same scan finds a canary that IS stored", () => {
    const f = open()
    try {
      const schemaBefore = rows(f, "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name")
      trackedStart(f)
      // The pre-existing result digest hashes the whole result, child included: a hash, never compared or read by this slice.
      const digest = createHash("sha256").update(JSON.stringify({ metadata: { sessionID: CHILD, status: "running" } })).digest("hex")
      // A supply that also carries the raw candidate (an ID, a slug, a time) must not leak them: only `fp` and `keyId` are ever read.
      const careless = { ...childCapture(), id: CHILD, sessionID: CHILD, slug: SLUG, timeCreated: CREATED } as ReportedChildCapture
      f.store.finishObservation(actor("X"), finishData("c1", { result_digest: digest }), true, true, seam(careless))
      expect(childMarks(f)).toHaveLength(1)
      f.db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
      const scan = (needle: string) => readdirSync(f.dir).filter(name => name.startsWith("ledger.sqlite")).filter(name => readFileSync(join(f.dir, name)).includes(Buffer.from(needle, "utf8")))
      expect(scan(CHILD)).toEqual([])
      expect(scan(SLUG)).toEqual([])
      expect(scan(CHILD.slice(0, 12))).toEqual([]) // not even a recognizable part
      // No new object, table or column: the private tables are the F3a ones, with the columns the F3a module defines.
      expect(rows(f, "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name")).toEqual(schemaBefore)
      expect(rows(f, "SELECT name FROM pragma_table_info('session_lifetime_mark') ORDER BY cid").map(row => row.name)).toEqual(["subject", "subject_id", "role", "session_id", "fp", "key_id", "kind", "basis", "ledger_hw"])
      expect(SESSION_MARK_DEFINITIONS.map(definition => definition.name).filter(name => /child/i.test(name))).toEqual([])
      expect(rows(f, "SELECT name FROM sqlite_schema WHERE name LIKE '%child%'")).toEqual([])
      // Oracle sanity: the scan does find a canary that is written in the clear.
      f.db.exec("CREATE TABLE oracle(t TEXT)")
      f.db.query("INSERT INTO oracle VALUES(?)").run(CHILD)
      f.db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
      expect(scan(CHILD)).toEqual(["ledger.sqlite"])
    } finally { f.close() }
  })
})

// ---- W7 and the boundary: nothing else reaches the writer ------------------------------------------------------------------------------------

describe("W7 and the boundary: no progress subscription, one caller, no activation", () => {
  const root = join(import.meta.dir, "..")
  const files = (dir: string): string[] => readdirSync(join(root, dir), { recursive: true, withFileTypes: true }).filter(entry => entry.isFile() && entry.name.endsWith(".ts")).map(entry => join(entry.parentPath, entry.name).slice(root.length + 1)).sort()
  const sources = [...files("src"), "server.ts"]
  const read = (file: string) => readFileSync(join(root, file), "utf8")
  /** The code only: comments removed, so a word in a comment cannot satisfy or violate a structural check. */
  const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")
  const importers = (module: string) => sources.filter(file => file !== `src/${module}.ts` && new RegExp(`from "\\./${module}\\.js"`).test(code(file)))

  test("no source subscribes to or holds a progress event (C2), and nothing in this module is async, timed or stateful", () => {
    for (const file of sources) expect(code(file), file).not.toMatch(/session\.tool\.progress|tool\.progress/)
    const own = code("src/reported-child-mark.ts")
    expect(own).not.toMatch(/\bawait\b|\basync\b|\bsetTimeout\b|\bsetInterval\b|subscribe|process\.|Bun\.|console\.|node:fs|fetch\(/)
    expect(own).not.toMatch(/^(let|var|export let) /m)
  })

  test("only the Store imports the writer, it imports only the ID validator, the F1 type, the mark module, the capture error and the SQL type, and the Store calls it once with three arguments", () => {
    // DELIBERATE PIN UPDATE (Action e3d57090, plugin capture): the plugin imports the WRITE-FREE lookup-key helper only (`reportedChildLookupKey`), for the one completed-subagent
    // finish it admits; it never calls the writer, which only the Store does (pinned below).
    expect(importers("reported-child-mark")).toEqual(["src/plugin.ts", "src/store.ts"])
    expect(code("src/plugin.ts").match(/reported-child-mark/g)).toHaveLength(1)
    expect(code("src/plugin.ts").match(/reportedChildLookupKey/g)).toHaveLength(2) // the import and the one call
    expect(code("src/plugin.ts")).not.toMatch(/writeReportedChild|ReportedChildCapture|ReportedChildSeam/)
    expect([...code("src/reported-child-mark.ts").matchAll(/^import .*?from "([^"]+)"/gm)].map(match => match[1]).sort())
      .toEqual(["./model.js", "./session-fingerprint.js", "./session-lifetime-marks.js", "./session-mark-capture.js", "./store.js"])
    const calls = [...code("src/store.ts").matchAll(/writeReportedChildMark\(([^)]*)\)/g)].map(match => match[1])
    expect(calls).toEqual(["this.db, recorded.id, marks.reportedChild"]) // no policy is ever passed outside tests
    expect([...code("src/store.ts").matchAll(/marks\.reportedChild/g)]).toHaveLength(2)
  })

  test("the writer is reached only from the finish's own write transaction, after the copies, for a matched finish", () => {
    const store = code("src/store.ts")
    const finish = store.slice(store.indexOf("finishObservation(actor"), store.indexOf("append(input: Omit<LedgerRecord"))
    expect(finish).toMatch(/if \(marks && matched\) \{\s*copyStartMarks\(this\.db, matched\.id, recorded\.id\)\s*if \(marks\.reportedChild\) writeReportedChildMark\(this\.db, recorded\.id, marks\.reportedChild\)\s*\}/)
    expect(finish.indexOf("return this.transaction(")).toBeGreaterThan(-1)
    expect(store.indexOf("writeReportedChildMark(", store.indexOf("append(input: Omit<LedgerRecord"))).toBe(-1)
    expect(store.match(/writeReportedChildMark\(/g)).toHaveLength(1)
  })

  test("nothing that starts the plugin, activates a capability, lists one, reads a dashboard or reaches the reader names the mark", () => {
    const untouched = ["server.ts", "src/context.ts", "src/dashboard-listener.ts", "src/dashboard-page.ts", "src/dashboard-placement.ts", "src/placement-reader.ts", "src/placement-lookup.ts", "src/placement-admission.ts", "src/session-catalog.ts", "src/session-journal.ts"]
    for (const file of untouched) expect(code(file), file).not.toMatch(/reportedChild|reported-child-mark|writeReportedChild|reportedChildLookupKey/)
    // The capability is not listed and no host-visible permission or tool descriptor mentions the mark.
    // Deliberate pin update at the F3a/F3b union: the F3a owner binding (src/session-mark-owner.ts) declares the qualification shape for the
    // unlisted capability, so it is the one source that names it. No other source may, and no profile lists it.
    // `src/host-version.ts` carries the type member; the plugin names it as the release gate's argument (`hostCapability(version, "session-fingerprint-read")`) and as the qualification's capability, and nowhere else.
    for (const file of sources.filter(file => !["src/session-mark-owner.ts", "src/plugin.ts", "src/host-version.ts"].includes(file))) expect(code(file), file).not.toMatch(/session-fingerprint-read/)
    expect(code("src/host-version.ts").match(/session-fingerprint-read/g)).toHaveLength(1) // the `HostCapability` type member; no profile lists it
    expect(code("src/plugin.ts").match(/session-fingerprint-read/g)).toHaveLength(2)
    // Deliberate pin update at the family union: the two read-only readers of the private rows (the Timeline projection and the family statistics
    // owner) import the mark module beside the capture module and the reported-child writer; the F3a owner binding imports the capture types.
    // Deliberate pin update at the F4 union: the isolated read-only reference reader (src/session-reference-marks.ts, ARS-024 section 7 inputs) is
    // the third reader; tests/session-mark-capture-native.test.ts pins its import shape and that only the three isolated O2/O3 owners import it.
    expect(importers("session-lifetime-marks")).toEqual(["src/family-statistics.ts", "src/reported-child-mark.ts", "src/retained-timeline.ts", "src/session-mark-capture.ts", "src/session-reference-marks.ts"])
    // Deliberate pin update at ADR-016: the roots source bridge is the one more importer, a value import of the neutral owned-read core (`ownedReadTransaction`) for its `decide`.
    expect(importers("session-mark-capture")).toEqual(["src/collaboration.ts", "src/reported-child-mark.ts", "src/roots-source-bridge.ts", "src/session-mark-owner.ts", "src/store.ts"])
  })
})

// ---- composition with F1 -------------------------------------------------------------------------------------------------------------------------

describe("the reported-child mark is never Session history", () => {
  test("F1's direct history of the parent is the same with and without the stored reported-child mark", () => {
    const f = open()
    try {
      trackedStart(f, "c1"); trackedStart(f, "c2")
      f.store.finishObservation(actor("X"), finishData("c1"), true, true, seam(childCapture()))
      f.store.finishObservation(actor("X"), finishData("c2"), true, true, seam(childCapture({}, "ses_other_child", "other-slug", 5)))
      const stored = rows(f, "SELECT subject,subject_id AS subjectId,role,session_id AS sessionId,kind,fp,key_id AS keyId FROM session_lifetime_mark")
      expect(stored.filter(mark => mark.role === "reported-child")).toHaveLength(2)
      const all = directHistory("X", AUTHOR_KEY, stored), without = directHistory("X", AUTHOR_KEY, stored.filter(mark => mark.role !== "reported-child"))
      expect(all).toEqual(without)
      expect(all.kind === "history" && all.entries.length).toBe(1) // X's own direct author marks only
      // Even a reported-child mark under X's own key, claiming X, does not enter the history.
      const forged = { ...stored.find(mark => mark.role === "reported-child")!, sessionId: "X", keyId: AUTHOR_KEY }
      expect(directHistory("X", AUTHOR_KEY, [...stored, forged])).toEqual(without)
    } finally { f.close() }
  })
})
