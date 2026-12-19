import { test, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store, type RetirableSQL, type SQL } from "../src/store.js"
import { SqlAdapterRetiredError, sqliteConnection } from "../src/sqlite-connection.js"
import { installSessionMarkSchema, readSessionMark } from "../src/session-lifetime-marks.js"
import { SELECTION_NOT_APPLIED, SessionMarkWriteError, type SessionMarkAuthor, type SessionMarkCapture } from "../src/session-mark-capture.js"
import { workReference, type AnswerCommit } from "../src/collaboration.js"
import type { Focus } from "../src/model.js"
import { SessionWitness } from "../src/session-witness.js"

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
function faulty(fault: { exec?: (statement: string) => void; insert?: (n: number) => void; retire?: () => void }): (connection: RetirableSQL) => RetirableSQL {
  return real => {
    let inserts = 0
    return {
      retire: () => { fault.retire?.(); real.retire() }, // Capture needs a retirable adapter; the injected failures wrap the real one and never replace its retirement.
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

// ---- collaboration records (rule 3.5) -----------------------------------------------------------------------------------------------

const QUESTION = { question: "Which cache policy?", to_agent: "researcher", blocking: false }
const BLOCKING = { ...QUESTION, blocking: true }
const ROUTED = { question: "Which cache policy?", recipient: { kind: "agent", id: "research" }, blocking: false }
const ROUTE = { expected_agent: "research" }
const COPY = { copy: true } as const
const askWith = (f: Fixture, who: string, fill: number | undefined, input: Record<string, unknown> = QUESTION, focus?: Focus, target = {}) =>
  f.store.collaboration.ask(actor(who), focus, input, target, fill === undefined ? undefined : { author: author(fill) })
const answerWith = (f: Fixture, who: string, questionId: string, marks?: SessionMarkCapture): AnswerCommit =>
  f.store.collaboration.answer(actor(who, "fixture-reviewer"), { question_id: questionId, answer: "An answer" }, undefined, marks)
const resumeData = (committed: AnswerCommit, extra: Record<string, unknown> = {}) =>
  ({ format: "loom-answer-resume/v1", ...committed.resume!, status: "admission-observed", reason: "native-acknowledged", attempted: true, qualification: "q", ...extra })
/** An Action with a one-task Plan, selected by `session` with a direct focus mark (fingerprint fill `fill`). */
const planned = (f: Fixture, session = "A", fill = 1) => {
  const action = f.store.create("Synthetic", "goal", actor(session), { author: author(fill) })
  f.store.savePlan(action.id, 0, NODES, actor(session))
  return { action, ref: workReference(f.store.action(action.id), f.store.plan(action.id), "n1") }
}
const ledgerCount = (f: Fixture) => rows(f, "SELECT 1 FROM ledger").length

test("a question's author mark records where its Action came from: only a saved selection is judged, and a block leaves no Action", () => {
  const f = open()
  try {
    const { action } = planned(f)
    const saved = f.store.selected("A")!
    const implicit = askWith(f, "A", 1, QUESTION, saved)
    expect(implicit.action_id).toBe(action.id)
    expect(ledgerMarks(f, implicit.id)).toEqual([`author:direct:implicit:${hex(1)}:A`, `selection:copied:-:${hex(1)}:A`])

    // Another lifetime's fingerprint under the same key: the selection is not inherited. No Action, no reference, basis none, no copy.
    const blocked = askWith(f, "A", 2, QUESTION, saved)
    expect(blocked.action_id).toBeUndefined()
    expect(blocked.data.reference).toBeUndefined()
    expect(blocked.data.action_revision).toBeUndefined()
    expect(ledgerMarks(f, blocked.id)).toEqual([`author:direct:none:${hex(2)}:A`])
    expect(f.store.selected("A")).toEqual(saved) // The saved selection itself is untouched.

    // An Action the author named is the author's own act: never judged, basis explicit, nothing copied.
    const named = askWith(f, "A", 2, { ...QUESTION, action_id: action.id }, saved)
    expect(named.action_id).toBe(action.id)
    expect(ledgerMarks(f, named.id)).toEqual([`author:direct:explicit:${hex(2)}:A`])
    const referenced = askWith(f, "A", 2, { ...QUESTION, reference: { action_id: action.id, kind: "task", id: "n1" } }, saved)
    expect(referenced.action_id).toBe(action.id)
    expect(ledgerMarks(f, referenced.id)).toEqual([`author:direct:explicit:${hex(2)}:A`])
    expect(ledgerMarks(f, askWith(f, "A", 2).id)).toEqual([`author:direct:none:${hex(2)}:A`]) // No selection and no named Action.

    // Nothing else blocks: the selection applies, qualified.
    const applies: Array<[string, SessionMarkCapture]> = [
      ["no author fingerprint", {}], ["another key", { author: author(2, OTHER_KEY) }], ["malformed fingerprint", { author: { fp: new Uint8Array(5), keyId: KEY } }],
    ]
    for (const [label, supplied] of applies) expect(f.store.collaboration.ask(actor("A"), saved, QUESTION, {}, supplied).action_id, label).toBe(action.id)
    expect(f.store.collaboration.ask(actor("A"), saved, QUESTION, {}, { author: author(1) }).action_id).toBe(action.id)

    // A selection that is no longer current at the transaction applies as today: no block, no selection mark, basis implicit.
    const other = f.store.create("Other", "goal", actor("A"), { author: author(5) })
    const stale = askWith(f, "A", 2, QUESTION, saved)
    expect(stale.action_id).toBe(action.id)
    expect(ledgerMarks(f, stale.id)).toEqual([`author:direct:implicit:${hex(2)}:A`])
    const current = askWith(f, "A", 5, QUESTION, f.store.selected("A"))
    expect(current.action_id).toBe(other.id)
    expect(ledgerMarks(f, current.id)).toEqual([`author:direct:implicit:${hex(5)}:A`, `selection:copied:-:${hex(5)}:A`])
    // No mark M (an older writer's focus write removed it): applies, qualified, with no copy.
    f.db.exec(`UPDATE focus SET data=data WHERE session_id='A'`)
    const unmarked = askWith(f, "A", 2, QUESTION, f.store.selected("A"))
    expect(unmarked.action_id).toBe(other.id)
    expect(ledgerMarks(f, unmarked.id)).toEqual([`author:direct:implicit:${hex(2)}:A`])
  } finally { f.close() }
})

test("an answer's actor gets the only direct mark and the question's author an origin copy; nothing chains and nothing is invented", () => {
  const f = open()
  try {
    const { action } = planned(f)
    const question = askWith(f, "A", 1, QUESTION, f.store.selected("A")) // Carries an author mark and a selection copy.
    const answer = answerWith(f, "B", question.id, { author: author(4) }).record
    expect(answer.action_id).toBe(action.id)
    // The answer takes its question's Action (basis explicit). The reference is A's author mark only: not the selection copy.
    expect(ledgerMarks(f, answer.id)).toEqual([`author:direct:explicit:${hex(4)}:B`, `ref:question_id:copied:-:${hex(1)}:A`])
    const source = readSessionMark(f.connection, "ledger", seqOf(f, question.id), "author")
    const copy = readSessionMark(f.connection, "ledger", seqOf(f, answer.id), "ref:question_id")
    expect(source.status === "present" && copy.status === "present" && source.mark.kind === "direct" && copy.mark.kind === "copied" && copy.mark.basis === null
      && Buffer.compare(source.mark.fp, copy.mark.fp) === 0 && Buffer.compare(source.mark.keyId, copy.mark.keyId) === 0 && copy.mark.sessionId === "A").toBe(true)

    // No author fingerprint: the origin copy stands alone.
    expect(ledgerMarks(f, answerWith(f, "C", question.id, {}).record.id)).toEqual([`ref:question_id:copied:-:${hex(1)}:A`])
    // Tracking off for this write: nothing.
    expect(ledgerMarks(f, answerWith(f, "D", question.id).record.id)).toEqual([])
    // A question with no mark copies as missing: nothing stands in for it, and the answerer's own mark stays.
    const plain = askWith(f, "A", undefined, { ...QUESTION, action_id: action.id })
    expect(ledgerMarks(f, answerWith(f, "B", plain.id, { author: author(4) }).record.id)).toEqual([`author:direct:explicit:${hex(4)}:B`])
    // A question with no Action: the answer has none either, so basis none.
    const sessionOnly = askWith(f, "A", 2)
    const answered = answerWith(f, "B", sessionOnly.id, { author: author(4) }).record
    expect(answered.action_id).toBeUndefined()
    expect(ledgerMarks(f, answered.id)).toEqual([`author:direct:none:${hex(4)}:B`, `ref:question_id:copied:-:${hex(2)}:A`])
    // An answer is identity-scoped: a focus mark of the answerer that differs never blocks it.
    f.store.select("B", { action_id: action.id }, { author: author(8) })
    expect(answerWith(f, "B", question.id, { author: author(9) }).record.action_id).toBe(action.id)
    // The same function through execute.
    const viaExecute = f.store.collaboration.execute(actor("B"), { operation: "answer", question_id: question.id, answer: "More" }, undefined, { author: author(4) }) as { id: string }
    expect(ledgerMarks(f, viaExecute.id)).toEqual([`author:direct:explicit:${hex(4)}:B`, `ref:question_id:copied:-:${hex(1)}:A`])
  } finally { f.close() }
})

test("a respondent binding has no actor: no author mark and no basis, only the question author's copy", () => {
  const f = open()
  try {
    planned(f)
    const question = askWith(f, "A", 1, ROUTED, f.store.selected("A"), ROUTE)
    const binding = f.store.collaboration.bindRespondent(question.id, "R", "research", undefined, COPY)
    expect(binding.agent).toBe("system")
    expect(binding.session_id).toBe("A") // An origin: the question's author, not the respondent.
    // The respondent in data is an arbitrary Session ID and gets no mark.
    expect(ledgerMarks(f, binding.id)).toEqual([`ref:question_id:copied:-:${hex(1)}:A`])
    // A caller that supplies an author anyway still gets none: a system record is never attributed to a fingerprint.
    const second = askWith(f, "A", 1, ROUTED, undefined, ROUTE)
    const forced = f.store.collaboration.bindRespondent(second.id, "R", "research", undefined, { ...COPY, author: author(9) } as never)
    expect(ledgerMarks(f, forced.id)).toEqual([`ref:question_id:copied:-:${hex(1)}:A`])
    expect(marksOf(f).some(m => m.fp === hex(9))).toBe(false)
    // No mark on the question: nothing. Capture omitted: nothing.
    const unmarked = askWith(f, "A", undefined, ROUTED, undefined, ROUTE)
    expect(ledgerMarks(f, f.store.collaboration.bindRespondent(unmarked.id, "R", "research", undefined, COPY).id)).toEqual([])
    const off = askWith(f, "A", 1, ROUTED, undefined, ROUTE)
    expect(ledgerMarks(f, f.store.collaboration.bindRespondent(off.id, "R", "research").id)).toEqual([])
  } finally { f.close() }
})

test("an answer-resume annotation copies the author marks of exactly the answer and question it names; links never chain", () => {
  const f = open()
  try {
    planned(f)
    const question = askWith(f, "A", 1, BLOCKING, f.store.selected("A"))
    const committed = answerWith(f, "B", question.id, { author: author(4) })
    expect(committed.resume).toBeDefined()
    const annotate = (data: Record<string, unknown>, marks?: typeof COPY) => f.store.collaboration.annotateAnswerHandoff(committed, data, marks)
    const saved = annotate(resumeData(committed), COPY)
    expect(saved.agent).toBe("system")
    expect(saved.session_id).toBe("B")
    // Each is the source's author mark: the answerer's own (not the question author's, which the answer itself merely references) and
    // the question author's (not its selection copy). The asking Session ID in data has no mark.
    expect(ledgerMarks(f, saved.id)).toEqual([`ref:answer_id:copied:-:${hex(4)}:B`, `ref:question_id:copied:-:${hex(1)}:A`])

    // A field names a record only when it is the record the admission read: anything else copies nothing.
    expect(ledgerMarks(f, annotate(resumeData(committed, { question_id: "another-question" }), COPY).id)).toEqual([`ref:answer_id:copied:-:${hex(4)}:B`])
    expect(ledgerMarks(f, annotate(resumeData(committed, { answer_id: "another-answer" }), COPY).id)).toEqual([`ref:question_id:copied:-:${hex(1)}:A`])
    // Not a closed-list format: no reference at all.
    expect(ledgerMarks(f, annotate(resumeData(committed, { format: "loom-question-dispatch/v1" }), COPY).id)).toEqual([])
    expect(ledgerMarks(f, annotate(resumeData(committed)).id)).toEqual([]) // Capture omitted.
    const forced = annotate(resumeData(committed), { ...COPY, author: author(9) } as never)
    expect(ledgerMarks(f, forced.id)).toEqual([`ref:answer_id:copied:-:${hex(4)}:B`, `ref:question_id:copied:-:${hex(1)}:A`])
    expect(marksOf(f).some(m => m.fp === hex(9))).toBe(false)

    // An answer with no author mark copies as missing for that field only.
    const other = askWith(f, "A", 1, BLOCKING, undefined)
    const untracked = answerWith(f, "C", other.id)
    expect(ledgerMarks(f, f.store.collaboration.annotateAnswerHandoff(untracked, resumeData(untracked), COPY).id)).toEqual([`ref:question_id:copied:-:${hex(1)}:A`])
  } finally { f.close() }
})

test("an explicit completion records its author with basis explicit and judges nothing", () => {
  const f = open()
  try {
    const { action, ref } = planned(f)
    // The completion names its work_ref, so a different fingerprint than the focus mark never blocks it.
    const done = f.store.collaboration.complete(actor("A"), { work_ref: ref, statement: "done" }, { author: author(3) })
    expect(done.action_id).toBe(action.id)
    expect(ledgerMarks(f, done.id)).toEqual([`author:direct:explicit:${hex(3)}:A`])
    expect(ledgerMarks(f, f.store.collaboration.complete(actor("A"), { work_ref: ref, statement: "again" }, {}).id)).toEqual([]) // No author fingerprint.
    expect(ledgerMarks(f, f.store.collaboration.complete(actor("A"), { work_ref: ref, statement: "off" }).id)).toEqual([]) // Capture omitted.
    const viaExecute = f.store.collaboration.execute(actor("A"), { operation: "complete", work_ref: ref, statement: "x" }, undefined, { author: author(3) }) as { id: string }
    expect(ledgerMarks(f, viaExecute.id)).toEqual([`author:direct:explicit:${hex(3)}:A`])
    // A refused completion writes nothing: no record and no mark.
    const before = [ledgerCount(f), marksOf(f).length]
    expect(thrown(() => f.store.collaboration.complete(actor("A"), { work_ref: { ...ref, hash: "0".repeat(64) }, statement: "bad" }, { author: author(3) }))).toBeInstanceOf(Error)
    expect([ledgerCount(f), marksOf(f).length]).toEqual(before)
  } finally { f.close() }
})

test("a reopening is judged only when its Action came from the saved selection; a block is the no-selection refusal plus the fixed remedy", () => {
  const f = open()
  try {
    const { action } = planned(f)
    f.store.select("A", { action_id: action.id, node_id: "n1" }, { author: author(1) })
    const focus = f.store.selected("A")!
    const remedy = `Provide action_id or select an Action for this operation (${SELECTION_NOT_APPLIED})`
    const reopen = (fill: number, provenance: "explicit" | "implicit", on: Focus = focus) => f.store.collaboration.reopen(actor("A"), on, "Again", { author: author(fill), provenance })
    const implicit = reopen(1, "implicit")
    expect(ledgerMarks(f, implicit.id)).toEqual([`author:direct:implicit:${hex(1)}:A`, `selection:copied:-:${hex(1)}:A`])

    const before = [ledgerCount(f), marksOf(f).length]
    expect((thrown(() => reopen(2, "implicit")) as Error).message).toBe(remedy)
    expect([ledgerCount(f), marksOf(f).length]).toEqual(before) // No record and no mark.
    expect(f.db.inTransaction).toBe(false)
    expect(ledgerMarks(f, reopen(2, "explicit").id)).toEqual([`author:direct:explicit:${hex(2)}:A`])

    // Through execute only the input knows whether the Action was named.
    const run = (input: Record<string, unknown>, fill: number) => f.store.collaboration.execute(actor("A"), { operation: "reopen", statement: "Again", ...input }, focus, { author: author(fill) }) as { id: string }
    expect(ledgerMarks(f, run({ action_id: action.id, node_id: "n1" }, 2).id)).toEqual([`author:direct:explicit:${hex(2)}:A`])
    expect((thrown(() => run({}, 2)) as Error).message).toBe(remedy)
    expect(ledgerMarks(f, run({}, 1).id)).toEqual([`author:direct:implicit:${hex(1)}:A`, `selection:copied:-:${hex(1)}:A`])
    const off = f.store.collaboration.execute(actor("A"), { operation: "reopen", statement: "Again" }, focus) as { id: string }
    expect(ledgerMarks(f, off.id)).toEqual([]) // Capture omitted.
  } finally { f.close() }
})

test("a blocked reopening is decided before the node check: it never meets a scope error of the selection it did not apply", () => {
  const f = open()
  try {
    const { action } = planned(f)
    const bare = f.store.selected("A")!
    expect(bare.node_id).toBeUndefined()
    const reopen = (fill: number | undefined) => f.store.collaboration.reopen(actor("A"), bare, "Again", fill === undefined ? undefined : { author: author(fill), provenance: "implicit" })
    expect((thrown(() => reopen(2)) as Error).message).toBe(`Provide action_id or select an Action for this operation (${SELECTION_NOT_APPLIED})`)
    // Applied, or untracked, the existing shape check answers as before.
    expect((thrown(() => reopen(1)) as Error).message).toMatch(/node id/)
    expect((thrown(() => reopen(undefined)) as Error).message).toMatch(/node id/)
    expect(action.id).toBeDefined()
  } finally { f.close() }
})

// Failure classes on the collaboration write paths. Setup runs before the fault is switched on, so a fault only ever meets the mark step
// of the one call under test.
type Prepared = (f: Fixture) => () => unknown
const COLLAB_PATHS: Array<[string, Prepared]> = [
  ["ask", f => () => askWith(f, "A", 2)],
  ["answer", f => { const q = askWith(f, "Q", undefined); return () => answerWith(f, "A", q.id, { author: author(2) }) }],
  ["complete", f => { const { ref } = planned(f, "Z"); return () => f.store.collaboration.complete(actor("A"), { work_ref: ref, statement: "done" }, { author: author(2) }) }],
  ["reopen", f => { const { action } = planned(f, "Z"); return () => f.store.collaboration.reopen(actor("A"), { action_id: action.id, node_id: "n1" }, "Again", { author: author(2), provenance: "explicit" }) }],
  ["binding", f => { const q = askWith(f, "Q", 1, ROUTED, undefined, ROUTE); return () => f.store.collaboration.bindRespondent(q.id, "R", "research", undefined, COPY) }],
  ["annotation", f => { const q = askWith(f, "Q", 1, BLOCKING); const committed = answerWith(f, "B", q.id, { author: author(4) }); return () => f.store.collaboration.annotateAnswerHandoff(committed, resumeData(committed), COPY) }],
]
/** A fault that is silent until `control.live`, so each path's setup runs on the same wrapped connection without meeting it. */
function collaborating(fault: { insert?: (real: SQL) => void; exec?: (statement: string, real: SQL) => void }) {
  const control = { live: false, retired: 0 }
  const wrap = (connection: RetirableSQL) => faulty({
    insert: () => { if (control.live) fault.insert?.(connection) },
    exec: statement => { if (control.live) fault.exec?.(statement, connection) },
    retire: () => { control.retired++ },
  })(connection)
  return { control, wrap }
}
/** The durable state, read by a connection of its own: what a fresh process would see after the adapter's connection is gone. */
function freshSnapshot(f: Fixture) {
  const fresh = new Database(join(f.dir, "ledger.sqlite"))
  try {
    fresh.exec("PRAGMA busy_timeout=0")
    const state = snapshot({ ...f, db: fresh } as Fixture)
    fresh.exec("BEGIN IMMEDIATE"); fresh.exec("ROLLBACK") // The write lock is free: a held one is an immediate SQLITE_BUSY.
    return state
  } finally { fresh.close(true) }
}
const snapshot = (f: Fixture) => ({ ledger: ledgerCount(f), marks: marksOf(f), focus: rows(f, "SELECT session_id,data FROM focus ORDER BY session_id") })

test("an optional mark failure keeps every collaboration record", () => {
  for (const [label, prepare] of COLLAB_PATHS) {
    const { control, wrap } = collaborating({ insert: () => { throw constraintFailure() } })
    const f = open({ wrap })
    try {
      const call = prepare(f), before = snapshot(f)
      control.live = true
      call()
      const after = snapshot(f)
      expect(after.ledger, label).toBe(before.ledger + 1) // The record is committed,
      expect(after.marks, label).toEqual(before.marks) // the failed mark left no row,
      expect(f.db.inTransaction, label).toBe(false) // and no transaction or savepoint is left behind.
    } finally { f.close() }
  }
})

test("a mandatory failure fails the whole collaboration write; one that SQLite ended reaches the caller as the original error", () => {
  for (const [label, prepare] of COLLAB_PATHS) for (const failure of [ioFailure, fullFailure]) {
    const { control, wrap } = collaborating({ insert: () => { throw failure() } })
    const f = open({ wrap })
    try {
      const call = prepare(f), before = snapshot(f)
      control.live = true
      expect((thrown(call) as { code?: string }).code, label).toBe((failure() as { code: string }).code)
      expect(snapshot(f), label).toEqual(before)
      expect(f.db.inTransaction, label).toBe(false)
    } finally { f.close() }
    // What SQLite does on FULL or IOERR: it ends the transaction itself. Rolling back again would replace the failure that matters.
    let original: Error | undefined
    const ended = collaborating({ insert: real => { real.exec("ROLLBACK"); original = failure(); throw original } })
    const g = open({ wrap: ended.wrap })
    try {
      const call = prepare(g), before = snapshot(g)
      ended.control.live = true
      expect(thrown(call), `${label}/ended`).toBe(original)
      expect(snapshot(g), `${label}/ended`).toEqual(before)
      expect(g.db.inTransaction, `${label}/ended`).toBe(false)
    } finally { g.close() }
  }
})

test("a failed savepoint cleanup rolls the collaboration write back and surfaces only a fixed error; a failed outer rollback does not claim the rollback", () => {
  const secret = "ses_PRIVSENT_" + "z".repeat(20)
  const nested = () => Object.assign(new Error(`${secret} hex ${hex(2)} key ${KEY_HEX}`), { code: "SQLITE_IOERR", errno: 10 })
  const fixed = (error: unknown) => {
    expect("cause" in (error as object)).toBe(false)
    expect(Object.keys(error as object).sort()).toEqual(["code", "name"])
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error as object))).not.toContain(secret)
    expect(String((error as Error).stack)).not.toContain(secret)
  }
  for (const [label, prepare] of COLLAB_PATHS) for (const unwind of ["ROLLBACK TO", "RELEASE"]) {
    // The cleanup fails; the Collaboration's own transaction then rolls everything back.
    let armed = false
    const one = collaborating({ insert: () => { armed = true; throw constraintFailure() }, exec: statement => { if (armed && statement.startsWith(unwind)) throw nested() } })
    const f = open({ wrap: one.wrap })
    try {
      const call = prepare(f), before = snapshot(f)
      one.control.live = true
      const error = thrown(call) as SessionMarkWriteError
      expect(error, `${label}/${unwind}`).toBeInstanceOf(SessionMarkWriteError)
      expect([error.code, error.message]).toEqual(["SESSION_MARK_WRITE_FAILED", "Session mark cleanup failed"])
      expect(error.message).not.toMatch(/rolled back/)
      fixed(error)
      expect(snapshot(f), `${label}/${unwind}`).toEqual(before)
      expect(f.db.inTransaction, `${label}/${unwind}`).toBe(false)
    } finally { f.close() }
    // The cleanup fails and so does the outer rollback: the fixed error says only that the rollback is unconfirmed.
    armed = false
    const two = collaborating({ insert: () => { armed = true; throw constraintFailure() }, exec: statement => { if (armed && (statement.startsWith(unwind) || statement === "ROLLBACK")) throw nested() } })
    const g = open({ wrap: two.wrap })
    try {
      const call = prepare(g), before = snapshot(g)
      two.control.live = true
      const error = thrown(call) as SessionMarkWriteError
      expect(error, `${label}/${unwind}/rollback`).toBeInstanceOf(SessionMarkWriteError)
      expect([error.code, error.message]).toEqual(["SESSION_MARK_ROLLBACK_UNCONFIRMED", "Session mark cleanup failed and the rollback was not confirmed"])
      expect(error.message).not.toMatch(/rolled back/)
      fixed(error)
      // The rollback really did not happen, so the Store's shared containment retired the adapter: its connection is force-closed, which
      // rolls the uncommitted write back and frees the lock. Nothing reopens or retries. (The full proof for the Collaboration path is
      // the containment test below.)
      expect(two.control.retired, `${label}/${unwind}/rollback`).toBe(1)
      expect(thrown(() => g.connection.exec("SELECT 1")), `${label}/${unwind}/rollback`).toBeInstanceOf(SqlAdapterRetiredError)
      expect(freshSnapshot(g), `${label}/${unwind}/rollback`).toEqual(before)
    } finally { g.close() }
  }
  // SQLite ended the transaction itself after the optional failure: nothing is left to roll back, and the fixed error is the cleanup's.
  for (const [label, prepare] of COLLAB_PATHS) {
    const ended = collaborating({ insert: real => { real.exec("ROLLBACK"); throw constraintFailure() } })
    const f = open({ wrap: ended.wrap })
    try {
      const call = prepare(f), before = snapshot(f)
      ended.control.live = true
      const error = thrown(call) as SessionMarkWriteError
      expect(error, label).toBeInstanceOf(SessionMarkWriteError)
      expect([error.code, error.message], label).toEqual(["SESSION_MARK_WRITE_FAILED", "Session mark cleanup failed"])
      expect(snapshot(f), label).toEqual(before)
      expect(f.db.inTransaction, label).toBe(false)
    } finally { f.close() }
  }
})

test("without marks the collaboration failure flow is exactly as before; with marks a non-mark failure keeps its own error", () => {
  const g = open()
  try {
    const error = thrown(() => answerWith(g, "A", "no-such-question")) as Error
    expect(error.message).toMatch(/^Unknown question/)
    expect(g.db.inTransaction).toBe(false)
  } finally { g.close() }
  // A failed rollback is the rollback's own error, as before, with or without marks (only the mark step's fixed error is protected).
  const rollbackFailure = Object.assign(new Error("injected rollback"), { code: "SQLITE_IOERR", errno: 10 })
  const h = open({ wrap: faulty({ exec: statement => { if (statement === "ROLLBACK") throw rollbackFailure } }) })
  try {
    expect(thrown(() => answerWith(h, "A", "no-such-question"))).toBe(rollbackFailure)
    h.db.exec("ROLLBACK")
    expect(thrown(() => answerWith(h, "A", "no-such-question", { author: author(2) }))).toBe(rollbackFailure)
    expect(thrown(() => h.connection.exec("SELECT 1"))).toBeUndefined() // Not a mark failure: nothing is retired.
    h.db.exec("ROLLBACK")
  } finally { h.close() }
  // A transaction that SQLite ended, with no marks involved, takes the path it always had: the failed ROLLBACK ("no transaction is
  // active") is what the caller sees. (The Store's own write paths and every marked collaboration write keep the original error.)
  let live = false, original: Error | undefined
  const k = open({ wrap: connection => ({ get inTransaction() { return connection.inTransaction }, exec: s => connection.exec(s),
    prepare: sql => { const prepared = connection.prepare(sql); return !sql.startsWith("INSERT INTO ledger") ? prepared : { get: prepared.get, all: prepared.all, run: (...a) => { if (!live) return prepared.run(...a); connection.exec("ROLLBACK"); original = fullFailure(); throw original } } } }) })
  try {
    const { ref } = planned(k, "Z")
    live = true
    const error = thrown(() => k.store.collaboration.complete(actor("A"), { work_ref: ref, statement: "done" })) as Error
    expect(error).not.toBe(original)
    expect(error.message).toMatch(/no transaction is active/)
    expect(k.db.inTransaction).toBe(false)
  } finally { k.close() }
})

test("an unconfirmed rollback on any collaboration write retires the shared adapter through the Store's containment: durable rollback, lock released, every sharer and the witness fail closed", () => {
  const secret = "ses_PRIVSENT_" + "c".repeat(20)
  const nested = () => Object.assign(new Error(`${secret} nested`), { code: "SQLITE_IOERR", errno: 10 })
  for (const [label, prepare] of COLLAB_PATHS) {
    let armed = false
    const c = collaborating({ insert: () => { armed = true; throw constraintFailure() }, exec: statement => { if (armed && (statement.startsWith("ROLLBACK TO") || statement === "ROLLBACK")) throw nested() } })
    const f = open({ wrap: c.wrap })
    try {
      const witness = SessionWitness.start(f.store)
      expect(witness.state, label).toBe("active")
      const call = prepare(f), before = snapshot(f)
      const cached = f.connection.prepare("SELECT 1")
      c.control.live = true
      const error = thrown(() => witness.bound("A", call)) as SessionMarkWriteError
      expect(error, label).toBeInstanceOf(SessionMarkWriteError)
      expect([error.code, "cause" in error, Object.keys(error).sort()], label).toEqual(["SESSION_MARK_ROLLBACK_UNCONFIRMED", false, ["code", "name"]])
      expect(JSON.stringify(error, Object.getOwnPropertyNames(error)), label).not.toContain(secret)
      expect(c.control.retired, `${label}: retired once`).toBe(1)
      // The witness distrusts the write on every path, with the containment's reason.
      expect([witness.state, witness.invalidation], label).toEqual(["invalidated", "rollback-unconfirmed"])
      // Every sharer of the adapter fails closed, with the fixed error: raw operations, a cached statement, the getter, and a retry.
      const sharers: Array<[string, () => unknown]> = [
        ["exec", () => f.connection.exec("SELECT 1")], ["prepare", () => f.connection.prepare("SELECT 1")], ["cached", () => cached.get()],
        ["getter", () => f.connection.inTransaction], ["store read", () => f.store.action("x")], ["retry", () => prepare(f)()], ["same write again", call],
      ]
      for (const [what, run] of sharers) {
        const failure = thrown(run) as SqlAdapterRetiredError
        expect(failure, `${label}/${what}`).toBeInstanceOf(SqlAdapterRetiredError)
        expect([failure.code, "cause" in failure], `${label}/${what}`).toEqual(["SQL_ADAPTER_RETIRED", false])
      }
      f.connection.retire() // Idempotent: nothing is closed twice and nothing throws.
      expect(c.control.retired, label).toBe(1)
      // Durable: a fresh connection sees none of the write and the write lock is free.
      expect(freshSnapshot(f), label).toEqual(before)
      witness.dispose()
    } finally { f.close() }
  }
})

test("a rollback that SQLite ended while it failed is confirmed ended on every collaboration write: fixed write error, the adapter and witness stay in service", () => {
  const nested = () => Object.assign(new Error("nested"), { code: "SQLITE_IOERR", errno: 10 })
  for (const [label, prepare] of COLLAB_PATHS) {
    let armed = false
    // The cleanup fails and the outer ROLLBACK fails too, but the transaction really ended: the recheck confirms it.
    const c = collaborating({ insert: () => { armed = true; throw constraintFailure() },
      exec: (statement, real) => { if (!armed) return; if (statement.startsWith("ROLLBACK TO")) throw nested(); if (statement === "ROLLBACK") { real.exec("ROLLBACK"); throw nested() } } })
    const f = open({ wrap: c.wrap })
    try {
      const witness = SessionWitness.start(f.store)
      const call = prepare(f), before = snapshot(f)
      c.control.live = true
      const error = thrown(() => witness.bound("A", call)) as SessionMarkWriteError
      expect(error, label).toBeInstanceOf(SessionMarkWriteError)
      expect([error.code, error.message], label).toEqual(["SESSION_MARK_WRITE_FAILED", "Session mark cleanup failed"])
      expect(c.control.retired, label).toBe(0)
      expect(witness.invalidation, label).not.toBe("rollback-unconfirmed")
      c.control.live = false; armed = false
      expect(f.db.inTransaction, label).toBe(false)
      expect(snapshot(f), label).toEqual(before) // Rolled back; the adapter still answers and writes.
      expect(thrown(() => f.connection.exec("SELECT 1")), label).toBeUndefined()
      expect(askWith(f, "A", 2).id, label).toBeString()
      expect(freshSnapshot(f).ledger, label).toBe(before.ledger + 1)
      witness.dispose()
    } finally { f.close() }
  }
})

test("an adapter that cannot be retired carries no collaboration marks: the writers run as without the argument and read and write no private object", () => {
  const statements: string[] = []
  const plain = (connection: RetirableSQL): SQL => ({
    get inTransaction() { return connection.inTransaction },
    exec: statement => { statements.push(statement); return connection.exec(statement) },
    prepare: statement => { statements.push(statement); return connection.prepare(statement) },
  })
  const blind = open({ wrap: plain }), bare = open({ schema: false })
  try {
    expect("retire" in (blind.store as unknown as { db: object }).db).toBe(false)
    collaborationScript(blind, true); collaborationScript(bare, false)
    expect(statements.filter(s => /session_lifetime_mark|session_fingerprint_key|loom_session_mark/.test(s))).toEqual([])
    expect(marksOf(blind)).toEqual([]) // The private tables exist and stay empty.
    expect(ledgerSnapshot(blind)).toEqual(ledgerSnapshot(bare))
    // A blocked selection is not judged either: with no capture there is nothing to compare.
    const saved = blind.store.selected("A")
    expect(askWith(blind, "A", 2, QUESTION, saved).action_id).toBe(saved!.action_id)
  } finally { blind.close(); bare.close() }
})

test("a record whose agent is system has no actor (rule 3.5): no author, no basis, no judged or copied selection, and it cannot seed a copied author", () => {
  const f = open()
  try {
    const { action, ref } = planned(f)
    f.store.select("A", { action_id: action.id, node_id: "n1" }, { author: author(1) })
    const saved = f.store.selected("A")!
    const system = (session = "A") => ({ session_id: session, agent: "system" })
    const allMarks = (fill: number) => marksOf(f).filter(m => m.fp === hex(fill))

    // A system question with a valid author capture stores its record, applies the saved selection unjudged (fingerprint 2 against
    // the selection mark 1 would block an ordinary author), and has no mark of any role.
    const question = f.store.collaboration.ask(system(), saved, QUESTION, {}, { author: author(2) })
    expect([question.agent, question.action_id]).toEqual(["system", action.id])
    expect(ledgerMarks(f, question.id)).toEqual([])
    // The worker's answer has no origin to copy: nothing stands in for the system question's missing author mark. Its own mark is kept.
    expect(ledgerMarks(f, answerWith(f, "B", question.id, { author: author(4) }).record.id)).toEqual([`author:direct:explicit:${hex(4)}:B`])
    // Control: an ordinary author's question, same input, is judged, marked, and its genuine author is copied.
    const ordinary = askWith(f, "A", 1, QUESTION, saved)
    expect(ledgerMarks(f, ordinary.id)).toEqual([`author:direct:implicit:${hex(1)}:A`, `selection:copied:-:${hex(1)}:A`])
    expect(ledgerMarks(f, answerWith(f, "B", ordinary.id, { author: author(4) }).record.id)).toEqual([`author:direct:explicit:${hex(4)}:B`, `ref:question_id:copied:-:${hex(1)}:A`])
    expect(askWith(f, "A", 2, QUESTION, saved).action_id).toBeUndefined() // The same mismatch does block an ordinary author.

    // A routed system question: the binding copies nothing either (still no author mark of its own).
    const routed = f.store.collaboration.ask(system(), undefined, ROUTED, ROUTE, { author: author(2) })
    expect(ledgerMarks(f, f.store.collaboration.bindRespondent(routed.id, "R", "research", undefined, COPY).id)).toEqual([])

    // A system answer keeps its record and the copy from the genuine author of the question, but no author mark or basis.
    const answered = f.store.collaboration.answer(system("B"), { question_id: ordinary.id, answer: "From the system" }, undefined, { author: author(9) }).record
    expect(answered.agent).toBe("system")
    expect(ledgerMarks(f, answered.id)).toEqual([`ref:question_id:copied:-:${hex(1)}:A`])
    expect(allMarks(9)).toEqual([])

    // System completion and reopening: written, unjudged (reopening applies despite the mismatch), no mark.
    expect(ledgerMarks(f, f.store.collaboration.complete(system(), { work_ref: ref, statement: "done" }, { author: author(3) }).id)).toEqual([])
    const reopened = f.store.collaboration.reopen(system(), saved, "Again", { author: author(2), provenance: "implicit" })
    expect(reopened.action_id).toBe(action.id)
    expect(ledgerMarks(f, reopened.id)).toEqual([])
    expect((thrown(() => f.store.collaboration.reopen(actor("A"), saved, "Again", { author: author(2), provenance: "implicit" })) as Error).message).toMatch(SELECTION_NOT_APPLIED)

    // The Store's ledger writers take the same rule: unjudged, unmarked, and a matched finish copies nothing from such a start.
    const started = f.store.startObservation(system(), startData("sys"), { author: author(2) })
    expect(started.action_id).toBe(action.id)
    expect(ledgerMarks(f, started.id)).toEqual([])
    const finished = f.store.finishObservation(system(), finishData("sys"), true, true, { copy: true })!
    expect(finished.data.start_id).toBe(started.id)
    expect(ledgerMarks(f, finished.id)).toEqual([])
    const recorded = f.store.record(system(), saved, { kind: "claim", statement: "claim" }, { author: author(2), provenance: "implicit" })
    expect(recorded.action_id).toBe(action.id)
    expect(ledgerMarks(f, recorded.id)).toEqual([])
    expect(f.store.record(actor("A"), saved, { kind: "claim", statement: "claim" }, { author: author(2), provenance: "implicit" }).action_id).toBeUndefined() // Control.
  } finally { f.close() }
})

/** One of every collaboration write, over one Store. `marked` supplies the capture arguments; the records written are the same. */
function collaborationScript(f: Fixture, marked: boolean) {
  const m = (fill: number): SessionMarkCapture | undefined => marked ? { author: author(fill) } : undefined
  const origin = marked ? COPY : undefined
  const action = f.store.create("Synthetic", "goal", actor("A"), m(1))
  f.store.savePlan(action.id, 0, NODES, actor("A"))
  const ref = workReference(f.store.action(action.id), f.store.plan(action.id), "n1")
  f.store.select("A", { action_id: action.id, node_id: "n1" }, m(1))
  const question = f.store.collaboration.ask(actor("A"), f.store.selected("A"), BLOCKING, {}, m(1))
  const committed = f.store.collaboration.answer(actor("B", "fixture-reviewer"), { question_id: question.id, answer: "An answer" }, undefined, m(4))
  f.store.collaboration.annotateAnswerHandoff(committed, resumeData(committed), origin)
  const routed = f.store.collaboration.ask(actor("A"), undefined, ROUTED, ROUTE, m(1))
  f.store.collaboration.bindRespondent(routed.id, "R", "research", undefined, origin)
  f.store.collaboration.complete(actor("A"), { work_ref: ref, statement: "done" }, m(3))
  f.store.collaboration.reopen(actor("A"), f.store.selected("A")!, "Again", marked ? { author: author(1), provenance: "implicit" } : undefined)
}

test("with capture the collaboration rows are those of the untracked write, and the marks are exactly the permitted ones", () => {
  const tracked = open(), bare = open({ schema: false }), blind = open({ schema: false })
  try {
    collaborationScript(tracked, true); collaborationScript(bare, false); collaborationScript(blind, true)
    expect(ledgerSnapshot(tracked)).toEqual(ledgerSnapshot(bare))
    expect(rows(tracked, "SELECT revision,data FROM plans").map(r => normalized(r.data))).toEqual(rows(bare, "SELECT revision,data FROM plans").map(r => normalized(r.data)))
    // A Store without the private objects takes the same capture arguments, writes no mark and records exactly the same rows.
    expect(ledgerSnapshot(blind)).toEqual(ledgerSnapshot(bare))
    expect(rows(blind, "SELECT name FROM sqlite_schema WHERE name LIKE 'session\\_%' ESCAPE '\\'")).toEqual([])
    // Per kind: authors only on actors, copies only on the closed list, no system row with an author mark.
    const byKind = (kind: string, extra = "") => rows(tracked, `SELECT id FROM ledger WHERE kind='${kind}'${extra} ORDER BY seq`).map(r => ledgerMarks(tracked, r.id as string))
    expect(byKind("question")).toEqual([[`author:direct:implicit:${hex(1)}:A`, `selection:copied:-:${hex(1)}:A`], [`author:direct:none:${hex(1)}:A`]])
    expect(byKind("answer")).toEqual([[`author:direct:explicit:${hex(4)}:B`, `ref:question_id:copied:-:${hex(1)}:A`]])
    expect(byKind("completion")).toEqual([[`author:direct:explicit:${hex(3)}:A`]])
    expect(byKind("reopen")).toEqual([[`author:direct:implicit:${hex(1)}:A`, `selection:copied:-:${hex(1)}:A`]])
    expect(byKind("result")).toEqual([
      [`ref:answer_id:copied:-:${hex(4)}:B`, `ref:question_id:copied:-:${hex(1)}:A`], // The answer-resume annotation.
      [`ref:question_id:copied:-:${hex(1)}:A`], // The respondent binding.
    ])
    const systemAuthors = rows(tracked, "SELECT 1 FROM session_lifetime_mark m JOIN ledger l ON l.seq=m.subject_id WHERE m.subject='ledger' AND m.role='author' AND json_extract(l.data,'$.agent')='system'")
    expect(systemAuthors).toEqual([])
  } finally { tracked.close(); bare.close(); blind.close() }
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
    collaborationScript(f, false)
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

test("the Store constructor creates no private object by default and no production source supplies a capture argument", () => {
  const f = open({ schema: false })
  try { expect(rows(f, "SELECT name FROM sqlite_schema WHERE name LIKE 'session\\_%' ESCAPE '\\'")).toEqual([]) } finally { f.close() }
  // Not activated: only the Store, its collaboration writer and the qualification-only owner binding (types only; no source imports that) reach the
  // capture module, and only the capture module and the three read-only readers (the Timeline projection, the family statistics owner and the reference reader) reach the mark module.
  const root = join(import.meta.dir, "..")
  const sources = readdirSync(join(root, "src"), { recursive: true, withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith(".ts")).map(e => join(e.parentPath, e.name))
  const importers = (needle: string) => sources.filter(file => new RegExp(`from "\\./${needle}\\.js"`).test(readFileSync(file, "utf8"))).map(file => file.slice(root.length + 1)).sort()
  // F3b adds exactly one more importer of both: the reported-child writer, which only the Store reaches (tests/reported-child-mark-native.test.ts pins that).
  // ADR-016 adds exactly one more importer: the roots source bridge, for the neutral owned-read core (`ownedReadTransaction`) its `decide` runs on (its import shape is pinned below).
  expect(importers("session-mark-capture")).toEqual([join("src", "collaboration.ts"), join("src", "reported-child-mark.ts"), join("src", "roots-source-bridge.ts"), join("src", "session-mark-owner.ts"), join("src", "store.ts")])
  expect(readFileSync(join(root, "src/roots-source-bridge.ts"), "utf8").match(/import \{[^}]*\} from "\.\/session-mark-capture\.js"/)![0]).toBe('import { ownedReadTransaction, type TransactionContainment } from "./session-mark-capture.js"')
  // DELIBERATE PIN UPDATE (Action e3d57090, plugin capture): the plugin is the one importer of the owner binding, which it binds once behind its composition gate
  // (pinned in tests/session-marks-plugin-native.test.ts). The callers below still name no capture shape: they pass what the owner returned.
  // DELIBERATE PIN UPDATE (F5 capture, ARS-024 section 14): `src/session-capture.ts` imports the owner's TYPE only, to build the capture arguments from its one snapshot.
  expect(importers("session-mark-owner")).toEqual([join("src", "plugin.ts"), join("src", "session-capture.ts")])
  // Three readers of the private rows exist, all isolated and read-only: the retained Timeline projection (ARS-025), the family statistics owner
  // (ADR-013 rule 7) and the reference reader (ARS-024 section 7 inputs). None holds a writer, key access, a copy or a schema installer. Nothing but
  // `EngineeringHistory` (which no route calls) imports the Timeline, only the isolated statistics owner imports the family statistics owner and only the
  // route composition imports that owner (see below), and only the three isolated O2/O3 owner modules import the reference reader. Any other reader or writer fails here; the only writer is the
  // reported-child module above.
  expect(importers("session-lifetime-marks")).toEqual([join("src", "family-statistics.ts"), join("src", "reported-child-mark.ts"), join("src", "retained-timeline.ts"), join("src", "session-mark-capture.ts"), join("src", "session-reference-marks.ts")])
  for (const reader of ["retained-timeline.ts", "family-statistics.ts"]) {
    expect(readFileSync(join(root, "src", reader), "utf8").match(/import \{[^}]*\} from "\.\/session-lifetime-marks\.js"/)![0].replace(/\s+/g, " "), reader)
      .toBe('import { SESSION_LIFETIME_MARK_TABLE, inspectSessionMarkSchema } from "./session-lifetime-marks.js"')
  }
  expect(readFileSync(join(root, "src/session-reference-marks.ts"), "utf8")).toMatch(/import \{ inspectSessionMarkSchema, SESSION_LIFETIME_MARK_TABLE \} from "\.\/session-lifetime-marks\.js"/)
  expect(importers("retained-timeline")).toEqual([join("src", "engineering-history.ts")])
  expect(importers("family-statistics")).toEqual([join("src", "session-statistics-owner.ts")])
  // DELIBERATE PIN UPDATE (Action e3d57090, route assembly, ARS-025 sections 12.1 and 12.2): the dashboard route composition (`src/dashboard-routes.ts`) is the one importer of
  // the statistics owner, the Actions and Plan owner and the O3 witness access below. It builds each once per lifetime, by exactly these named imports. No listener, plugin,
  // page or tool imports them, and the composition names no mark module, table or capture shape (the callers pinned further down stay clean).
  const routes = join("src", "dashboard-routes.ts")
  const routesImport = (module: string) => readFileSync(join(root, routes), "utf8").match(new RegExp(`^import .* from "\\./${module}\\.js"$`, "gm"))
  expect(importers("session-statistics-owner")).toEqual([routes])
  expect(routesImport("session-statistics-owner")).toEqual(['import { createSessionStatisticsOwner, type SessionStatisticsOwner } from "./session-statistics-owner.js"'])
  expect(importers("session-reference-marks")).toEqual([join("src", "session-reference-controls.ts"), join("src", "session-reference-ties.ts"), join("src", "session-witness-access.ts")])
  // The Actions and Plan owner is the one importer of the tie and control modules, and itself imported by the route composition alone (named above).
  for (const composed of ["session-reference-controls", "session-reference-ties"]) expect(importers(composed)).toEqual([join("src", "session-reference-actions.ts")])
  for (const composedByRoutes of ["session-reference-actions", "session-witness-access"]) expect(importers(composedByRoutes)).toEqual([routes])
  expect(routesImport("session-reference-actions")).toEqual(['import { createSessionReferenceActions, type SessionReferenceActions } from "./session-reference-actions.js"'])
  expect(routesImport("session-witness-access")).toEqual(['import { createWitnessAccess, type WitnessAccess, type WitnessAnswer, type WitnessRequest } from "./session-witness-access.js"'])
  expect(readFileSync(join(root, routes), "utf8")).not.toMatch(/session-lifetime-marks|session-reference-marks|session-mark-capture|session-mark-owner|SESSION_LIFETIME_MARK_TABLE|session_lifetime_mark/)
  // The shared exact-repeat helper is imported by the reporter-controls module alone (the O3 owner reads its family through its own native reads).
  expect(importers("session-reference-reads")).toEqual([join("src", "session-reference-controls.ts")])
  // The callers outside the Store and its collaboration writer pass no capture argument: nothing there names a capture shape, helper or provenance.
  for (const file of ["plugin.ts", "context.ts", "work-context.ts", "answer-resume.ts", "question-routing.ts", "workspaces.ts"]) {
    expect(readFileSync(join(root, "src", file), "utf8"), file).not.toMatch(/provenance\s*:|copy\s*:\s*true|writeFocusMark|writePlanMark|SessionMarkCapture|session-mark-capture/)
  }
})
