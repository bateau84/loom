import { test, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store, type RetirableSQL, type SQL } from "../src/store.js"
import { SqlAdapterRetiredError, sqliteConnection } from "../src/sqlite-connection.js"
import { installSessionMarkSchema, readSessionMark } from "../src/session-lifetime-marks.js"
import { SELECTION_NOT_APPLIED, SessionMarkWriteError, type SessionMarkAuthor } from "../src/session-mark-capture.js"

// ADR-014 F3a Store-side capture plumbing. Every case drives the real Store write paths over disposable SQLite files through the real
// bun:sqlite adapter; the marks are synthetic bytes supplied by the test (the Store never derives, reads or logs a fingerprint). Failure
// injection fakes only an external SQLite failure on the connection, never the code under test. Nothing here reads native state, and no
// plugin, hook, capability or startup path creates a capture argument: the last test proves that from the source.

const actor = (session_id: string, agent = "fixture-engineer") => ({ session_id, agent })
const KEY = new Uint8Array(8).fill(7), OTHER_KEY = new Uint8Array(8).fill(9)
const fpOf = (fill: number) => new Uint8Array(32).fill(fill)
const author = (fill: number, keyId = KEY): SessionMarkAuthor => ({ fp: fpOf(fill), keyId })
const NODES = [{ id: "n1", kind: "task", title: "Synthetic task" }]

function open(options: { schema?: boolean; wrap?: (connection: RetirableSQL) => SQL } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "loom-mark-capture-"))
  const db = new Database(join(dir, "ledger.sqlite"))
  const connection = sqliteConnection(db)
  const store = new Store(options.wrap ? options.wrap(connection) : connection)
  if (options.schema !== false) expect(installSessionMarkSchema(connection)).toBe("intact")
  return { dir, db, connection, store, close() { db.close(true); rmSync(dir, { recursive: true, force: true }) } }
}
type Fixture = ReturnType<typeof open>
const rows = (f: Fixture, sql: string, ...params: unknown[]) => f.db.query(sql).all(...(params as never[])) as Record<string, unknown>[]
const seqOf = (f: Fixture, id: string) => (f.db.query("SELECT seq FROM ledger WHERE id=?").get(id) as { seq: number }).seq
const highWater = (f: Fixture) => (f.db.query("SELECT COALESCE(MAX(seq),0) AS hw FROM ledger").get() as { hw: number }).hw
/** Every stored mark, readable: fingerprints as their fill byte so a case can assert which mark it holds. */
const marksOf = (f: Fixture) => rows(f, "SELECT subject,subject_id,role,session_id,hex(key_id) AS key_id,kind,basis,ledger_hw,hex(substr(fp,1,1)) AS fp FROM session_lifetime_mark ORDER BY subject,subject_id,role")
const ledgerMarks = (f: Fixture, id: string) => marksOf(f).filter(m => m.subject === "ledger" && m.subject_id === seqOf(f, id)).map(m => `${m.role}:${m.kind}:${m.basis ?? "-"}:${m.fp}:${m.session_id}`)
const hex = (fill: number) => fill.toString(16).padStart(2, "0").toUpperCase()
const KEY_HEX = "0707070707070707"
const startData = (call: string, extra: Record<string, unknown> = {}) => ({ phase: "started", tool: "bash", message_id: "msg", call_id: call, correlation_key: "key-" + call, observer_epoch: "epoch", input_digest: "d".repeat(64), capture_gap: false, ...extra })
const finishData = (call: string, extra: Record<string, unknown> = {}) => ({ phase: "finished", tool: "bash", message_id: "msg", call_id: call, correlation_key: "key-" + call, observer_epoch: "epoch", input_digest: "d".repeat(64), result_digest: "r".repeat(64), status: "completed", ...extra })
/** Rows as stored, with the identifiers, timestamps and digests the Store generates replaced, so two Stores can be compared. */
const normalized = (value: unknown) => String(value).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<id>").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>").replace(/[0-9a-f]{64}/g, "<hash>")
const ledgerSnapshot = (f: Fixture) => rows(f, "SELECT seq,action_id,session_id,kind,data FROM ledger ORDER BY seq").map(r => ({ ...r, action_id: normalized(r.action_id), data: normalized(r.data) }))

const ioFailure = () => Object.assign(new Error("injected"), { code: "SQLITE_IOERR", errno: 10 })
const fullFailure = () => Object.assign(new Error("injected"), { code: "SQLITE_FULL", errno: 13 })
const constraintFailure = () => Object.assign(new Error("injected"), { code: "SQLITE_CONSTRAINT_CHECK", errno: 275 })
/** Chosen statements fail on the real connection. `insert` sees each private-table INSERT (1-based) before it runs. */
function faulty(fault: { exec?: (statement: string) => void; insert?: (n: number) => void }): (connection: RetirableSQL) => RetirableSQL {
  return real => {
    let inserts = 0
    return {
      retire: () => real.retire(), // Capture needs a retirable adapter; the injected failures wrap the real one and never replace its retirement.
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
const thrown = (fn: () => unknown): unknown => { try { fn() } catch (error) { return error } return undefined }

// ---- start --------------------------------------------------------------------------------------------------------------------------

test("a start writes its ledger row and its marks in one transaction: a direct author mark with implicit basis and the current selection copied", () => {
  const f = open()
  try {
    const action = f.store.create("Synthetic", "goal", actor("A"), { author: author(1) })
    // The same lifetime has the same fingerprint at selection and at the start, so the focus mark matches the author.
    const started = f.store.startObservation(actor("A"), startData("c1"), { author: author(1) })
    expect(started.action_id).toBe(action.id)
    expect(ledgerMarks(f, started.id)).toEqual([`author:direct:implicit:${hex(1)}:A`, `selection:copied:-:${hex(1)}:A`])
    expect(marksOf(f).every(m => m.key_id === KEY_HEX)).toBe(true)
    // The copy is the focus mark itself, unchanged and not re-derived: the same bytes, the same key.
    const focus = readSessionMark(f.connection, "focus", "A", "author")
    const copy = readSessionMark(f.connection, "ledger", seqOf(f, started.id), "selection")
    expect(focus.status === "present" && copy.status === "present" && Buffer.compare(focus.mark.fp, copy.mark.fp) === 0 && Buffer.compare(focus.mark.keyId, copy.mark.keyId) === 0).toBe(true)
  } finally { f.close() }
})

test("a start with no selection records its author with basis none and copies nothing", () => {
  const f = open()
  try {
    const started = f.store.startObservation(actor("A"), startData("c1"), { author: author(2) })
    expect(started.action_id).toBeUndefined()
    expect(ledgerMarks(f, started.id)).toEqual([`author:direct:none:${hex(2)}:A`])
    // A selection that carries no mark (an older writer, or tracking never on) still applies, with no copy.
    f.store.select("B", { action_id: f.store.create("Other", "goal", actor("Z")).id })
    const noMark = f.store.startObservation(actor("B"), startData("c2"), { author: author(3) })
    expect(noMark.action_id).toBeDefined()
    expect(ledgerMarks(f, noMark.id)).toEqual([`author:direct:implicit:${hex(3)}:B`])
  } finally { f.close() }
})

test("only a comparable, different focus mark and author fingerprint block the saved selection; nothing else does", () => {
  const f = open()
  try {
    const action = f.store.create("Synthetic", "goal", actor("A"), { author: author(1) })
    const blocked = f.store.startObservation(actor("A"), startData("blocked"), { author: author(2) })
    // Decided before the scope-dependent steps: no Action, no node, no frozen fingerprint, work scope unscoped, basis none, no selection copy.
    expect(blocked.action_id).toBeUndefined()
    expect(blocked.fingerprint).toBeUndefined()
    expect(blocked.data.work_scope).toEqual({ status: "unscoped" })
    expect(ledgerMarks(f, blocked.id)).toEqual([`author:direct:none:${hex(2)}:A`])
    expect(f.store.selected("A")).toEqual({ action_id: action.id }) // The saved selection itself is untouched.

    const applies: Array<[string, SessionMarkAuthor | undefined]> = [
      ["same fingerprint", author(1)], ["no author fingerprint", undefined], ["another key", author(2, OTHER_KEY)],
      ["malformed author fingerprint", { fp: new Uint8Array(5), keyId: KEY }], ["malformed key id", { fp: fpOf(2), keyId: new Uint8Array(3) }],
    ]
    for (const [label, supplied] of applies) {
      const started = f.store.startObservation(actor("A"), startData(label), supplied ? { author: supplied } : {})
      expect(started.action_id, label).toBe(action.id)
    }
    // Another key: nothing is comparable, so the selection applies; the copy is still M, key and all, while the author mark has its own key.
    const otherKey = f.store.startObservation(actor("A"), startData("copy-fidelity"), { author: author(2, OTHER_KEY) })
    expect(marksOf(f).filter(m => m.subject_id === seqOf(f, otherKey.id)).map(m => `${m.role}:${m.fp}:${m.key_id}`)).toEqual([`author:${hex(2)}:0909090909090909`, `selection:${hex(1)}:${KEY_HEX}`])
    // No mark M (an older writer's focus write removed it): the selection applies, qualified, with no copy.
    f.db.exec(`UPDATE focus SET data=data WHERE session_id='A'`)
    expect(marksOf(f).filter(m => m.subject === "focus")).toEqual([])
    const unmarked = f.store.startObservation(actor("A"), startData("no-mark"), { author: author(2) })
    expect(unmarked.action_id).toBe(action.id)
    expect(ledgerMarks(f, unmarked.id)).toEqual([`author:direct:implicit:${hex(2)}:A`])
  } finally { f.close() }
})

// ---- finish -------------------------------------------------------------------------------------------------------------------------

test("a finish matched to its start copies the start's author mark and selection mark, never re-reading either", () => {
  const f = open()
  try {
    f.store.create("Synthetic", "goal", actor("A"), { author: author(1) })
    const started = f.store.startObservation(actor("A"), startData("c1"), { author: author(1) })
    // A replacement takes over the selection before the late finish: a re-read would pick up its mark.
    f.store.select("A", { action_id: f.store.create("Replacement", "goal", actor("B")).id }, { author: author(5) })
    expect(marksOf(f).filter(m => m.subject === "focus").map(m => m.fp)).toEqual([hex(5)]) // The replacement's mark is current now.
    const finished = f.store.finishObservation(actor("A"), finishData("c1"), true, true, { copy: true })!
    expect(finished.data.start_id).toBe(started.id)
    expect(ledgerMarks(f, finished.id)).toEqual([`author:copied:implicit:${hex(1)}:A`, `selection:copied:-:${hex(1)}:A`])
    expect(ledgerMarks(f, started.id)).toEqual([`author:direct:implicit:${hex(1)}:A`, `selection:copied:-:${hex(1)}:A`]) // The start is untouched.
  } finally { f.close() }
})

test("a finish whose start has no marks copies as missing, and a start with basis none keeps it", () => {
  const f = open()
  try {
    const plain = f.store.startObservation(actor("A"), startData("c1"), undefined) // Written without tracking.
    const finished = f.store.finishObservation(actor("A"), finishData("c1"), true, true, { copy: true })!
    expect(finished.data.start_id).toBe(plain.id)
    expect(marksOf(f)).toEqual([])
    const none = f.store.startObservation(actor("A"), startData("c2"), { author: author(2) })
    const noneFinish = f.store.finishObservation(actor("A"), finishData("c2"), true, true, { copy: true })!
    expect(ledgerMarks(f, none.id)).toEqual([`author:direct:none:${hex(2)}:A`])
    expect(ledgerMarks(f, noneFinish.id)).toEqual([`author:copied:none:${hex(2)}:A`])
  } finally { f.close() }
})

test("an unmatched finish gets no mark, whatever the reason it is unmatched", () => {
  const f = open()
  try {
    f.store.create("Synthetic", "goal", actor("A"), { author: author(1) })
    f.store.startObservation(actor("A"), startData("pair"), { author: author(2) })
    f.store.startObservation(actor("A"), startData("restarted", { observer_epoch: "old" }), { author: author(2) })
    f.store.startObservation(actor("A"), startData("input"), { author: author(2) })
    f.store.startObservation(actor("A"), startData("gap", { capture_gap: true }), { author: author(2) })
    f.store.startObservation(actor("A"), startData("dup"), { author: author(2) })
    f.db.prepare("INSERT INTO ledger(id,action_id,session_id,kind,data) SELECT 'second-start',action_id,session_id,kind,data FROM ledger WHERE json_extract(data,'$.data.call_id')='dup'").run()
    f.store.startObservation(actor("A"), startData("pairing-off"), { author: author(2) })
    const before = marksOf(f).length
    const cases: Array<[string, Record<string, unknown>, boolean, string]> = [
      ["no start", finishData("none"), true, "missing-start"],
      ["another observer epoch", finishData("restarted"), true, "observer-restarted"],
      ["different input", finishData("input", { input_digest: "x".repeat(64) }), true, "input-mismatch"],
      ["start after a capture gap", finishData("gap"), true, "capture-gap"],
      ["ambiguous host call", finishData("dup"), true, "ambiguous-host-call"],
      ["pairing disabled", finishData("pairing-off"), false, "capture-gap"],
    ]
    for (const [label, data, allow, reason] of cases) {
      const finished = f.store.finishObservation(actor("A"), data, allow, true, { copy: true })!
      expect(finished.data.attribution, label).toContain(reason)
      expect(finished.data.start_id, label).toBeUndefined()
      expect(ledgerMarks(f, finished.id), label).toEqual([])
    }
    // Another Session's finish with the same key finds no start of its own, so it cannot borrow this one's marks.
    const foreign = f.store.finishObservation(actor("B"), finishData("pair"), true, true, { copy: true })!
    expect(foreign.data.start_id).toBeUndefined()
    expect(ledgerMarks(f, foreign.id)).toEqual([])
    // Another agent of the same Session is an actor mismatch.
    const agent = f.store.finishObservation(actor("A", "another-agent"), finishData("pair"), true, true, { copy: true })!
    expect(agent.data.start_id).toBeUndefined()
    expect(ledgerMarks(f, agent.id)).toEqual([])
    expect(marksOf(f).length).toBe(before)
    // And a finish that the capture-off rule declines to record is not written at all.
    expect(f.store.finishObservation(actor("A"), finishData("absent"), true, false, { copy: true })).toBeUndefined()
  } finally { f.close() }
})

// ---- ordinary records ---------------------------------------------------------------------------------------------------------------

test("explicit and implicit provenance are recorded as the author's basis; only an implicit selection is copied", () => {
  const f = open()
  try {
    const action = f.store.create("Synthetic", "goal", actor("A"), { author: author(1) })
    const input = (statement: string) => ({ kind: "claim" as const, statement })
    const implicit = f.store.record(actor("A"), { action_id: action.id }, input("implicit"), { author: author(1), provenance: "implicit" })
    expect(ledgerMarks(f, implicit.id)).toEqual([`author:direct:implicit:${hex(1)}:A`, `selection:copied:-:${hex(1)}:A`])
    const explicit = f.store.record(actor("A"), { action_id: action.id }, input("explicit"), { author: author(1), provenance: "explicit" })
    expect(explicit.action_id).toBe(action.id)
    expect(ledgerMarks(f, explicit.id)).toEqual([`author:direct:explicit:${hex(1)}:A`])
    const session = f.store.record(actor("A"), undefined, input("session"), { author: author(1), provenance: "implicit" })
    expect(session.action_id).toBeUndefined()
    expect(ledgerMarks(f, session.id)).toEqual([`author:direct:none:${hex(1)}:A`])
    // No author fingerprint: the implicit selection is still copied and nothing blocks.
    const missing = f.store.record(actor("A"), { action_id: action.id }, input("no author"), { provenance: "implicit" })
    expect(ledgerMarks(f, missing.id)).toEqual([`selection:copied:-:${hex(1)}:A`])
  } finally { f.close() }
})

test("a genuine mismatch blocks an implicit selection before validation: scoped citations fail with the fixed remedy and nothing is written", () => {
  const f = open()
  try {
    const action = f.store.create("Synthetic", "goal", actor("A"), { author: author(1) })
    const scoped = f.store.startObservation(actor("A"), startData("scoped", { n: 1 }))
    const unscoped = f.store.observe(actor("A"), undefined, { phase: "synthetic-capture" })
    expect(scoped.action_id).toBe(action.id)
    const claim = (evidence: string[]) => ({ kind: "claim" as const, statement: "claim", evidence_ids: evidence })
    const mismatch = { author: author(2), provenance: "implicit" as const }
    const before = rows(f, "SELECT seq FROM ledger").length, marksBefore = marksOf(f).length

    // Citing the selected Action's observation fails exactly as with no selection, plus the fixed cause and remedy.
    const failure = thrown(() => f.store.record(actor("A"), { action_id: action.id }, claim([scoped.id]), mismatch)) as Error
    expect(failure.message).toBe(`Evidence must reference an existing observation in this Session: ${scoped.id} (${SELECTION_NOT_APPLIED})`)
    expect(failure.message).not.toContain("mismatch") // The exact text above is all that is said: no mark, key or reason.
    const noSelection = thrown(() => f.store.record(actor("A"), undefined, claim([scoped.id]))) as Error
    expect(failure.message.startsWith(noSelection.message)).toBe(true)
    expect(rows(f, "SELECT seq FROM ledger").length).toBe(before) // No record, no mark: the transaction was rolled back.
    expect(marksOf(f).length).toBe(marksBefore)

    // Without scoped citations the record is written unscoped; an unscoped observation of the Session is a valid citation.
    const written = f.store.record(actor("A"), { action_id: action.id }, claim([unscoped.id]), mismatch)
    expect(written.action_id).toBeUndefined(); expect(written.fingerprint).toBeUndefined()
    expect(ledgerMarks(f, written.id)).toEqual([`author:direct:none:${hex(2)}:A`])

    // An explicit action_id is the author's own act: it validates in scope and records basis explicit.
    const explicit = f.store.record(actor("A"), { action_id: action.id }, claim([scoped.id]), { author: author(2), provenance: "explicit" })
    expect(explicit.action_id).toBe(action.id)
    expect(ledgerMarks(f, explicit.id)).toEqual([`author:direct:explicit:${hex(2)}:A`])
  } finally { f.close() }
})

test("a valid reselection by the current lifetime applies normally after a block, and the new mark is what later records copy", () => {
  const f = open()
  try {
    const first = f.store.create("First", "goal", actor("A"), { author: author(1) })
    const claim = { kind: "claim" as const, statement: "claim" }
    const blocked = f.store.record(actor("A"), { action_id: first.id }, claim, { author: author(2), provenance: "implicit" })
    expect(blocked.action_id).toBeUndefined()
    f.store.select("A", { action_id: first.id }, { author: author(2) }) // The replacement selects again.
    const next = f.store.record(actor("A"), { action_id: first.id }, claim, { author: author(2), provenance: "implicit" })
    expect(next.action_id).toBe(first.id)
    expect(ledgerMarks(f, next.id)).toEqual([`author:direct:implicit:${hex(2)}:A`, `selection:copied:-:${hex(2)}:A`])
  } finally { f.close() }
})

test("a saved selection the caller read is judged only if it is still the current one; otherwise it applies and nothing is copied", () => {
  const f = open()
  try {
    const first = f.store.create("First", "goal", actor("A"), { author: author(1) })
    const second = f.store.create("Second", "goal", actor("Z"))
    f.store.select("A", { action_id: second.id }, { author: author(1) }) // Changed since the caller read `first`.
    const record = f.store.record(actor("A"), { action_id: first.id }, { kind: "claim", statement: "claim" }, { author: author(2), provenance: "implicit" })
    expect(record.action_id).toBe(first.id) // Existing behavior: the caller's selection applies. Mark M describes the new one, so it is not used.
    expect(ledgerMarks(f, record.id)).toEqual([`author:direct:implicit:${hex(2)}:A`])
  } finally { f.close() }
})

// ---- selection and Plan -------------------------------------------------------------------------------------------------------------

test("a selection write replaces the focus mark with the ledger high-water of its own transaction; clearing and an older writer leave none", () => {
  const f = open()
  try {
    const action = f.store.create("First", "goal", actor("A"), { author: author(1) })
    f.store.observe(actor("A"), undefined, { phase: "synthetic-capture" })
    f.store.observe(actor("A"), undefined, { phase: "synthetic-capture" })
    expect(marksOf(f)).toEqual([expect.objectContaining({ subject: "focus", subject_id: "A", role: "author", fp: hex(1), kind: "direct", basis: null, ledger_hw: 0 })])
    f.store.select("A", { action_id: action.id }, { author: author(3) }) // Identical reselection is still a new selection write.
    expect(marksOf(f)).toEqual([expect.objectContaining({ subject: "focus", fp: hex(3), ledger_hw: highWater(f) })])
    expect(highWater(f)).toBe(2)
    f.store.select("A", undefined, { author: author(4) })
    expect(marksOf(f)).toEqual([]) // A cleared selection has no mark, even when a fingerprint was supplied.
    f.store.select("A", { action_id: action.id }, { author: author(5) })
    f.store.select("A", { action_id: action.id }, {}) // No fingerprint: the old mark is gone and none replaces it.
    expect(marksOf(f)).toEqual([])
    f.store.select("A", { action_id: action.id }, { author: author(6) })
    // An older writer knows nothing of marks. Its focus write is this very upsert (no frozen release can open a version 2 Store), so the
    // triggers remove the stale mark for its selection, its identical re-selection and its clear.
    const older = (data: unknown) => f.db.prepare("INSERT INTO focus(session_id,data) VALUES('A',?) ON CONFLICT(session_id) DO UPDATE SET data=excluded.data").run(JSON.stringify(data))
    older({ action_id: action.id })
    expect(marksOf(f)).toEqual([])
    f.store.select("A", { action_id: action.id }, { author: author(7) })
    older({ action_id: action.id })
    expect(marksOf(f)).toEqual([])
    f.store.select("A", { action_id: action.id }, { author: author(7) })
    older(null)
    expect(marksOf(f)).toEqual([])
    // Another Session's mark is untouched by this Session's selection writes.
    f.store.select("B", { action_id: action.id }, { author: author(8) })
    f.store.select("A", { action_id: action.id }, { author: author(9) })
    expect(marksOf(f).map(m => `${m.subject_id}:${m.fp}`)).toEqual([`A:${hex(9)}`, `B:${hex(8)}`])
  } finally { f.close() }
})

test("a selection that fails validation writes no mark and leaves the previous one", () => {
  const f = open()
  try {
    const action = f.store.create("First", "goal", actor("A"), { author: author(1) })
    expect(thrown(() => f.store.select("A", { action_id: action.id, node_id: "missing" }, { author: author(2) }))).toBeInstanceOf(Error)
    expect(marksOf(f).map(m => m.fp)).toEqual([hex(1)])
  } finally { f.close() }
})

test("a Plan save writes the saving Session's author mark with the high-water of its own transaction; a save without a saver or fingerprint writes none", () => {
  const f = open()
  try {
    const action = f.store.create("Synthetic", "goal", actor("A"))
    f.store.observe(actor("A"), undefined, { phase: "synthetic-capture" })
    const saved = f.store.savePlan(action.id, 0, NODES, actor("S"), { author: author(6) })
    expect(saved.revision).toBe(1)
    f.store.observe(actor("A"), undefined, { phase: "synthetic-capture" })
    f.store.observe(actor("A"), undefined, { phase: "synthetic-capture" })
    const second = f.store.savePlan(action.id, 1, NODES, actor("S"), { author: author(7) })
    expect(marksOf(f)).toEqual([
      expect.objectContaining({ subject: "plan", subject_id: `1:${action.id}`, role: "author", session_id: "S", fp: hex(6), kind: "direct", basis: null, ledger_hw: 1 }),
      expect.objectContaining({ subject: "plan", subject_id: `2:${action.id}`, role: "author", session_id: "S", fp: hex(7), kind: "direct", basis: null, ledger_hw: 3 }),
    ])
    expect(second.revision).toBe(2)
    f.store.savePlan(action.id, 2, NODES, undefined, { author: author(8) })
    f.store.savePlan(action.id, 3, NODES, actor("S"), {})
    expect(marksOf(f).length).toBe(2)
    // A stale save fails before the mark and writes nothing.
    expect(thrown(() => f.store.savePlan(action.id, 1, NODES, actor("S"), { author: author(9) }))).toBeInstanceOf(Error)
    expect(marksOf(f).length).toBe(2)
  } finally { f.close() }
})

// ---- failure classes ----------------------------------------------------------------------------------------------------------------

test("an optional mark failure keeps every record, selection and Plan revision; a tracking-less Store records exactly as before", () => {
  const cases: Array<[string, (f: Fixture) => unknown, string]> = [
    ["start", f => f.store.startObservation(actor("A"), startData("c1"), { author: author(2) }), "SELECT 1 FROM ledger WHERE session_id='A'"],
    ["record", f => f.store.record(actor("A"), undefined, { kind: "claim", statement: "claim" }, { author: author(2), provenance: "implicit" }), "SELECT 1 FROM ledger WHERE session_id='A'"],
    ["selection", f => f.store.select("A", { action_id: f.store.create("Z", "goal", actor("Z")).id }, { author: author(2) }), "SELECT 1 FROM focus WHERE session_id='A'"],
    ["plan", f => f.store.savePlan(f.store.create("Z", "goal", actor("Z")).id, 0, NODES, actor("A"), { author: author(2) }), "SELECT 1 FROM plans"],
  ]
  for (const [label, run, committed] of cases) {
    const f = open({ wrap: faulty({ insert: () => { throw constraintFailure() } }) })
    try {
      run(f)
      expect(marksOf(f), label).toEqual([]) // The failed mark left no row,
      expect(f.db.inTransaction, label).toBe(false) // no transaction and no savepoint behind,
      expect(rows(f, committed).length, label).toBe(1) // and the record, selection or revision is committed.
    } finally { f.close() }
  }
  // No private objects at all (the Store constructor never creates them): the capture reads and writes nothing and the record stands.
  const bare = open({ schema: false })
  try {
    const action = bare.store.create("Z", "goal", actor("A"), { author: author(1) })
    const started = bare.store.startObservation(actor("A"), startData("c1"), { author: author(2) })
    bare.store.finishObservation(actor("A"), finishData("c1"), true, true, { copy: true })
    bare.store.record(actor("A"), { action_id: action.id }, { kind: "claim", statement: "claim" }, { author: author(2), provenance: "implicit" })
    bare.store.savePlan(action.id, 0, NODES, actor("A"), { author: author(3) })
    expect(started.action_id).toBe(action.id)
    expect(rows(bare, "SELECT name FROM sqlite_schema WHERE name LIKE 'session\\_%' ESCAPE '\\'")).toEqual([])
  } finally { bare.close() }
})

test("a mandatory failure fails the whole write as it would without tracking: no record and no mark remain", () => {
  const cases: Array<[string, (f: Fixture) => unknown]> = [
    ["start", f => f.store.startObservation(actor("A"), startData("c1"), { author: author(2) })],
    ["record", f => f.store.record(actor("A"), undefined, { kind: "claim", statement: "claim" }, { author: author(2), provenance: "implicit" })],
    ["selection", f => f.store.select("A", { action_id: f.store.create("Z", "goal", actor("Z")).id }, { author: author(2) })],
    ["plan", f => f.store.savePlan(f.store.create("Z", "goal", actor("Z")).id, 0, NODES, actor("A"), { author: author(2) })],
  ]
  for (const [label, run] of cases) for (const failure of [ioFailure, fullFailure]) {
    const f = open({ wrap: faulty({ insert: () => { throw failure() } }) })
    try {
      const before = { ledger: rows(f, "SELECT 1 FROM ledger").length, plans: rows(f, "SELECT 1 FROM plans").length, focusA: rows(f, "SELECT 1 FROM focus WHERE session_id='A'").length }
      const error = thrown(() => run(f)) as { code?: string }
      expect(error.code, label).toBe((failure() as { code: string }).code)
      expect(f.db.inTransaction, label).toBe(false)
      expect(rows(f, "SELECT 1 FROM ledger WHERE session_id='A'").length, label).toBe(before.ledger)
      expect(rows(f, "SELECT 1 FROM plans").length, label).toBe(before.plans)
      expect(rows(f, "SELECT 1 FROM focus WHERE session_id='A'").length, label).toBe(before.focusA)
      expect(marksOf(f).filter(m => m.fp === hex(2)), label).toEqual([])
    } finally { f.close() }
  }
})

test("a failed savepoint cleanup rolls the whole write back and surfaces only a fixed error with no nested cause", () => {
  const secret = "ses_PRIVSENT_" + "x".repeat(20)
  const nested = () => Object.assign(new Error(`${secret} hex ${hex(2)} key ${KEY_HEX}`), { code: "SQLITE_IOERR", errno: 10 })
  const run: Array<[string, (f: Fixture) => unknown]> = [
    ["start", f => f.store.startObservation(actor("A"), startData("c1"), { author: author(2) })],
    ["record", f => f.store.record(actor("A"), undefined, { kind: "claim", statement: "claim" }, { author: author(2), provenance: "implicit" })],
    ["selection", f => f.store.select("A", { action_id: f.store.create("Z", "goal", actor("Z")).id }, { author: author(2) })],
    ["plan", f => f.store.savePlan(f.store.create("Z", "goal", actor("Z")).id, 0, NODES, actor("A"), { author: author(2) })],
  ]
  for (const [label, go] of run) for (const unwind of ["ROLLBACK TO", "RELEASE"]) {
    let armed = false
    const f = open({ wrap: faulty({
      // The optional failure that makes cleanup necessary (the first mark INSERT), then the cleanup statement itself failing.
      insert: () => { armed = true; throw constraintFailure() },
      exec: statement => { if (armed && statement.startsWith(unwind)) throw nested() },
    }) })
    try {
      const ledgerBefore = rows(f, "SELECT 1 FROM ledger").length, plansBefore = rows(f, "SELECT 1 FROM plans").length
      const error = thrown(() => go(f)) as SessionMarkWriteError
      expect(error, `${label}/${unwind}`).toBeInstanceOf(SessionMarkWriteError)
      expect(error.code).toBe("SESSION_MARK_WRITE_FAILED")
      expect(error.message).toBe("Session mark cleanup failed")
      expect(error.message).not.toMatch(/rolled back/) // The error is thrown before the Store's rollback; it makes no claim about it.
      expect("cause" in error, `${label}/${unwind}`).toBe(false)
      expect(Object.keys(error).sort()).toEqual(["code", "name"]) // No `original`, no wrapped value: the error owns nothing else.
      expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(secret)
      expect(String(error.stack)).not.toContain(secret)
      // The Store's own transaction rolled everything back, including the ledger row and the selection the failing step belonged to.
      expect(f.db.inTransaction, label).toBe(false)
      expect(rows(f, "SELECT 1 FROM ledger").length).toBe(ledgerBefore)
      expect(rows(f, "SELECT 1 FROM plans").length).toBe(plansBefore)
      expect(rows(f, "SELECT 1 FROM focus WHERE session_id='A'").length).toBe(0)
      expect(marksOf(f)).toEqual([])
    } finally { f.close() }
  }
})

test("a transaction that SQLite itself ended is not rolled back again: the fixed error is not replaced by a rollback failure", () => {
  const run: Array<[string, (f: Fixture) => unknown]> = [
    ["start", f => f.store.startObservation(actor("A"), startData("c1"), { author: author(2) })],
    ["plan", f => f.store.savePlan(f.store.create("Z", "goal", actor("Z")).id, 0, NODES, actor("A"), { author: author(2) })],
  ]
  for (const [label, go] of run) {
    let real: SQL | undefined
    const f = open({ wrap: connection => { real = connection; return faulty({ insert: () => { real!.exec("ROLLBACK"); throw constraintFailure() } })(connection) } })
    try {
      const error = thrown(() => go(f)) as SessionMarkWriteError
      expect(error, label).toBeInstanceOf(SessionMarkWriteError)
      expect([error.code, error.message], label).toEqual(["SESSION_MARK_WRITE_FAILED", "Session mark cleanup failed"]) // Not the unconfirmed-rollback error: nothing was left to roll back.
      expect(f.db.inTransaction, label).toBe(false)
      expect(rows(f, "SELECT 1 FROM ledger WHERE session_id='A'"), label).toEqual([])
    } finally { f.close() }
  }
})

// The four write paths, for the failure-combination tests below.
const WRITE_PATHS: Array<[string, (f: Fixture) => unknown]> = [
  ["start", f => f.store.startObservation(actor("A"), startData("c1"), { author: author(2) })],
  ["record", f => f.store.record(actor("A"), undefined, { kind: "claim", statement: "claim" }, { author: author(2), provenance: "implicit" })],
  ["selection", f => f.store.select("A", { action_id: f.store.create("Z", "goal", actor("Z")).id }, { author: author(2) })],
  ["plan", f => f.store.savePlan(f.store.create("Z", "goal", actor("Z")).id, 0, NODES, actor("A"), { author: author(2) })],
]

test("a mandatory failure after which SQLite itself ended the transaction (FULL, IOERR) reaches the caller as the original error, not a rollback failure", () => {
  for (const [label, go] of WRITE_PATHS) for (const failure of [fullFailure, ioFailure]) {
    let real: SQL | undefined, original: Error | undefined
    const f = open({ wrap: connection => {
      real = connection
      return faulty({ insert: () => { real!.exec("ROLLBACK"); original = failure(); throw original } })(connection) // What SQLite does on FULL or IOERR.
    } })
    try {
      const before = { ledger: rows(f, "SELECT 1 FROM ledger").length, plans: rows(f, "SELECT 1 FROM plans").length }
      const error = thrown(() => go(f))
      expect(error, `${label}/${(original as { code?: string } | undefined)?.code}`).toBe(original) // The very error SQLite raised: not "no transaction is active".
      expect(f.db.inTransaction, label).toBe(false)
      expect(rows(f, "SELECT 1 FROM ledger WHERE session_id='A'").length, label).toBe(before.ledger)
      expect(rows(f, "SELECT 1 FROM plans").length, label).toBe(before.plans)
      expect(rows(f, "SELECT 1 FROM focus WHERE session_id='A'").length, label).toBe(0)
      expect(marksOf(f), label).toEqual([])
    } finally { f.close() }
  }
})

test("a failed cleanup followed by a failed outer rollback throws a fixed error that neither claims the rollback nor carries any nested value", () => {
  const secret = "ses_PRIVSENT_" + "y".repeat(20)
  const nested = () => Object.assign(new Error(`${secret} hex ${hex(2)} key ${KEY_HEX}`), { code: "SQLITE_IOERR", errno: 10 })
  for (const [label, go] of WRITE_PATHS) for (const unwind of ["ROLLBACK TO", "RELEASE"]) {
    let armed = false, fired = 0
    const f = open({ wrap: faulty({
      insert: () => { armed = true; throw constraintFailure() },
      exec: statement => { if (armed && (statement.startsWith(unwind) || statement === "ROLLBACK")) { fired++; throw nested() } },
    }) })
    try {
      const error = thrown(() => go(f)) as SessionMarkWriteError
      expect(fired, `${label}/${unwind}: the injected cleanup and rollback failures really ran`).toBe(2)
      expect(error, `${label}/${unwind}`).toBeInstanceOf(SessionMarkWriteError)
      expect(error.code).toBe("SESSION_MARK_ROLLBACK_UNCONFIRMED")
      expect(error.message).toBe("Session mark cleanup failed and the rollback was not confirmed")
      expect(error.message).not.toMatch(/rolled back/)
      expect("cause" in error, `${label}/${unwind}`).toBe(false)
      expect(Object.keys(error).sort()).toEqual(["code", "name"])
      expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain(secret)
      expect(String(error.stack)).not.toContain(secret)
      // The rollback really did not happen, so the Store does not leave the possibly open transaction behind: the shared adapter is
      // retired (its connection force-closed, which rolls the uncommitted write back and frees the lock). The full containment proof
      // (second connection, every sharer, witness, shutdown) is tests/session-mark-containment-native.test.ts.
      expect(thrown(() => f.connection.exec("SELECT 1")), `${label}/${unwind}`).toBeInstanceOf(SqlAdapterRetiredError)
      const fresh = new Database(join(f.dir, "ledger.sqlite"))
      try {
        for (const table of ["ledger", "plans", "session_lifetime_mark"]) expect(fresh.query(`SELECT 1 FROM ${table}`).all().length, `${label}/${table}`).toBe(0)
      } finally { fresh.close(true) }
    } finally { f.close() }
  }
})

test("without marks the Store's failure flow is unchanged: an ordinary error rolls back and is rethrown, a failed rollback keeps its own error, an ended transaction keeps the original", () => {
  const save = (f: Fixture, expected: number) => { const action = f.store.create("Z", "goal", actor("Z")); return () => f.store.savePlan(action.id, expected, NODES, actor("A")) }
  const g = open()
  try {
    const error = thrown(save(g, 7)) as Error
    expect(error.message).toMatch(/^Plan changed; read revision 0 before editing/)
    expect(g.db.inTransaction).toBe(false)
  } finally { g.close() }
  // A failed rollback is the rollback's own error, as before this change (only the mark step's fixed error is protected).
  const rollbackFailure = Object.assign(new Error("injected rollback"), { code: "SQLITE_IOERR", errno: 10 })
  const h = open({ wrap: faulty({ exec: statement => { if (statement === "ROLLBACK") throw rollbackFailure } }) })
  try {
    expect(thrown(save(h, 7))).toBe(rollbackFailure)
    h.db.exec("ROLLBACK")
  } finally { h.close() }
  // A transaction that SQLite ended (no marks involved) keeps the original error instead of "no transaction is active".
  let real: SQL | undefined, original: Error | undefined
  const k = open({ wrap: connection => {
    real = connection
    return { get inTransaction() { return connection.inTransaction }, exec: s => connection.exec(s),
      prepare: sql => { const prepared = connection.prepare(sql); return !sql.startsWith("INSERT INTO plans") ? prepared : { get: prepared.get, all: prepared.all, run: () => { real!.exec("ROLLBACK"); original = fullFailure(); throw original } } } }
  } })
  try {
    expect(thrown(save(k, 0))).toBe(original)
    expect(k.db.inTransaction).toBe(false)
  } finally { k.close() }
})

// ---- default off --------------------------------------------------------------------------------------------------------------------

test("by default the Store runs no mark statement, reads no mark and records exactly the same rows as a Store that never had the objects", () => {
  const statements: string[] = []
  const recording = (connection: SQL): SQL => ({
    get inTransaction() { return connection.inTransaction },
    exec: statement => { statements.push(statement); return connection.exec(statement) },
    prepare: statement => { statements.push(statement); return connection.prepare(statement) },
  })
  const script = (f: Fixture) => {
    const action = f.store.create("Synthetic", "goal", actor("A"))
    const started = f.store.startObservation(actor("A"), startData("c1"))
    const finished = f.store.finishObservation(actor("A"), finishData("c1"), true)!
    f.store.record(actor("A"), { action_id: action.id }, { kind: "claim", statement: "claim", evidence_ids: [started.id] })
    f.store.savePlan(action.id, 0, NODES, actor("S"))
    f.store.select("B", { action_id: action.id })
    f.store.select("B")
    return finished
  }
  const prepared = open({ schema: true, wrap: recording })
  const bare = open({ schema: false })
  try {
    script(prepared); script(bare)
    // No statement of the default path touches a private object, a savepoint of this module or the schema generation.
    const touched = statements.filter(s => /session_lifetime_mark|session_fingerprint_key|loom_session_mark/.test(s))
    expect(touched).toEqual([])
    // The prepared Store holds no mark; the focus triggers fired and found nothing to remove.
    expect(rows(prepared, "SELECT * FROM session_lifetime_mark")).toEqual([])
    // Same ledger, plans and focus, up to the ids and timestamps the Store generates.
    expect(ledgerSnapshot(prepared)).toEqual(ledgerSnapshot(bare))
    expect(rows(prepared, "SELECT revision,json_extract(data,'$.saved_by.session_id') AS saved_by FROM plans")).toEqual(rows(bare, "SELECT revision,json_extract(data,'$.saved_by.session_id') AS saved_by FROM plans"))
    expect(rows(prepared, "SELECT session_id,data FROM focus ORDER BY session_id").map(r => r.data === "null")).toEqual(rows(bare, "SELECT session_id,data FROM focus ORDER BY session_id").map(r => r.data === "null"))
  } finally { prepared.close(); bare.close() }
})

test("the Store constructor still creates no private object and no production source supplies a capture argument", () => {
  const f = open({ schema: false })
  try { expect(rows(f, "SELECT name FROM sqlite_schema WHERE name LIKE 'session\\_%' ESCAPE '\\'")).toEqual([]) } finally { f.close() }
  // Not activated: only the Store reaches the capture module, and only the capture module reaches the mark module.
  const root = join(import.meta.dir, "..")
  const sources = readdirSync(join(root, "src"), { recursive: true, withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith(".ts")).map(e => join(e.parentPath, e.name))
  const importers = (needle: string) => sources.filter(file => new RegExp(`from "\\./${needle}\\.js"`).test(readFileSync(file, "utf8"))).map(file => file.slice(root.length + 1)).sort()
  expect(importers("session-mark-capture")).toEqual([join("src", "store.ts")])
  // The one other importer is the isolated READ-ONLY reference reader (ARS-024 section 7 inputs): it takes the schema inspection and the table
  // name, never a writer, a key or a copy, and only the three isolated O2/O3 owner modules import it. Nothing production imports those yet.
  expect(importers("session-lifetime-marks")).toEqual([join("src", "session-mark-capture.ts"), join("src", "session-reference-marks.ts")])
  expect(readFileSync(join(root, "src/session-reference-marks.ts"), "utf8")).toMatch(/import \{ inspectSessionMarkSchema, SESSION_LIFETIME_MARK_TABLE \} from "\.\/session-lifetime-marks\.js"/)
  expect(importers("session-reference-marks")).toEqual([join("src", "session-reference-controls.ts"), join("src", "session-reference-ties.ts"), join("src", "session-witness-access.ts")])
  for (const isolated of ["session-reference-controls", "session-reference-ties", "session-witness-access"]) expect(importers(isolated)).toEqual([])
  // The one shared helper of the reporter-controls and O3 modules (exact repeats of one read) is imported by those two alone.
  expect(importers("session-reference-reads")).toEqual([join("src", "session-reference-controls.ts"), join("src", "session-witness-access.ts")])
  // The callers outside the Store pass no capture argument: nothing there names a capture shape, helper or provenance.
  for (const file of ["plugin.ts", "context.ts", "work-context.ts", "collaboration.ts", "workspaces.ts"]) {
    expect(readFileSync(join(root, "src", file), "utf8"), file).not.toMatch(/provenance\s*:|copy\s*:\s*true|writeFocusMark|writePlanMark|SessionMarkCapture|session-mark-capture/)
  }
})
