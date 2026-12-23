import { test, expect, setSystemTime } from "bun:test"
import { Database } from "bun:sqlite"
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store, type LedgerInsertObserver, type SQL } from "../src/store.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Observer } from "../src/context.js"
import { SessionWitness, WITNESS_LIMITS, type WitnessIncarnation } from "../src/session-witness.js"
import { releasedFact, type SessionTimeline, type SessionTimelinePosition, type SessionTimelineUnavailable } from "../src/engineering-history.js"

// ADR-005 section A. Every case uses real Store instances over one SQLite file
// and the real bun:sqlite connection adapter; nothing here injects witness state.

const actor = (session_id: string) => ({ session_id, agent: "fixture-engineer" })

function open(statements?: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "loom-witness-"))
  const file = join(dir, "ledger.sqlite")
  const db = new Database(file)
  const base = sqliteConnection(db)
  // With `statements`, every statement the Store prepares is recorded; behavior is unchanged.
  const connection: SQL = statements ? { get inTransaction() { return base.inTransaction }, exec: sql => base.exec(sql),
    prepare: sql => { statements.push(sql); return base.prepare(sql) } } : base
  const store = new Store(connection)
  const witness = SessionWitness.start(store)
  const seqOf = (id: string) => (db.query("SELECT seq FROM ledger WHERE id=?").get(id) as { seq: number }).seq
  return { dir, file, db, store, witness, seqOf, close() { witness.dispose(); db.close(true); rmSync(dir, { recursive: true, force: true }) } }
}
type Fixture = ReturnType<typeof open>
const available = (timeline: SessionTimeline) => {
  if (timeline.status !== "available") throw new Error("timeline unavailable: " + timeline.reason)
  return timeline
}
/** The facts in the order they were RECORDED (ascending seq). The timeline itself is newest first, and a clock may disagree with insertion order. */
const recorded = (timeline: SessionTimeline) => [...available(timeline).events].sort((a, b) => a.seq - b.seq)
const claimKind = (f: Fixture, kind: "result" | "concern") =>
  f.witness.bound("A", () => f.store.record(actor("A"), undefined, { kind, statement: "s" }))
const claim = (f: Fixture, session: string, statement = "a claim") =>
  f.witness.bound(session, () => f.store.record(actor(session), undefined, { kind: "claim", statement }))
const quiet = (f: Fixture, session: string, data: Record<string, unknown> = { phase: "agent-context-snapshot" }) => f.store.observe(actor(session), undefined, data)

test("committed rows of the bound Session are admitted with the rowid their own INSERT reported, as closed facts only", () => {
  const f = open()
  try {
    for (let i = 0; i < 3; i++) quiet(f, "other") // The rowid cannot be a per-Session counter or a count.
    clock(T(1)); const first = claim(f, "A", "SECRET-STATEMENT-TEXT")
    quiet(f, "other")
    clock(T(2)); const second = claim(f, "A", "another"); setSystemTime()
    expect(f.witness.state).toBe("active")
    expect(f.seqOf(first.id)).toBe(4)
    expect(f.seqOf(second.id)).toBe(6)
    const timeline = available(f.witness.timeline("A"))
    expect(timeline.events).toEqual([ // newest first
      { record_id: second.id, seq: 6, kind: "claim", recorded_at: second.created_at, agent: "fixture-engineer", tied: false },
      { record_id: first.id, seq: 4, kind: "claim", recorded_at: first.created_at, agent: "fixture-engineer", tied: false },
    ])
    expect(timeline.next_after).toBeNull()
    for (const event of timeline.events) expect(Object.keys(event).sort()).toEqual(["agent", "kind", "record_id", "recorded_at", "seq", "tied"])
    expect(JSON.stringify(timeline)).not.toContain("SECRET-STATEMENT-TEXT")
    expect(available(f.witness.timeline("never-seen")).events).toEqual([])
  } finally { f.close() }
})

// ADR-005 section B, A1: the agent is the top-level `agent` string of the stored bytes the projection hashed.
test("each fact carries the stored agent exactly when it is a plain configured ID, otherwise the fixed label", () => {
  const f = open()
  try {
    const stored = ["reviewer", "Agent2", "a.b_c-d", "x".repeat(64), "", "has space", "x".repeat(65), "naïve", ".leading-dot", "-leading-dash",
      "trailing\n", " padded", "UPPER", "line\nbreak", "tab\tx", "ünï", "emoji😀"]
    const sessions = stored.map((agent, index) => {
      const session = "S" + index
      f.witness.bound(session, () => f.store.record({ session_id: session, agent }, undefined, { kind: "claim", statement: "s" }))
      return { agent, session }
    })
    const exact = new Set(["reviewer", "Agent2", "a.b_c-d", "x".repeat(64), "UPPER"])
    for (const { agent, session } of sessions)
      expect(available(f.witness.timeline(session)).events.map(event => event.agent), JSON.stringify(agent)).toEqual([exact.has(agent) ? agent : "Agent"])
  } finally { f.close() }
})

test("the agent comes only from the verified bytes: a stored agent that was rewritten makes the Session unavailable, never relabelled", () => {
  const f = open()
  try {
    const row = claim(f, "A")
    const original = (f.db.query("SELECT data FROM ledger WHERE id=?").get(row.id) as { data: string }).data
    expect(JSON.parse(original).agent).toBe("fixture-engineer")
    // Not a Loom write: the bytes, and so their hash, change. The projection refuses them instead of reading a new label.
    for (const agent of ["someone-else", 7, null]) {
      f.db.query("UPDATE ledger SET data=? WHERE id=?").run(JSON.stringify({ ...JSON.parse(original), agent }), row.id)
      expect(f.witness.timeline("A"), String(agent)).toEqual({ status: "unavailable", reason: "row" })
    }
    f.db.query("UPDATE ledger SET data=? WHERE id=?").run(original, row.id)
    expect(available(f.witness.timeline("A")).events.map(event => event.agent)).toEqual(["fixture-engineer"])
  } finally { f.close() }
})

test("the released fact is exactly kind, recorded time and agent, and is the same projection the owner reads", () => {
  const f = open()
  try {
    const observer = new Observer(f.store)
    const call = { sessionID: "A", agent: "reviewer", messageID: "m", id: "c1", tool: "TOOL-NAME-SECRET", input: { command: "x" } }
    f.witness.bound("A", () => observer.before(call))
    f.witness.bound("A", () => observer.after({ ...call, status: "error", error: { format: "loom-tool-error/v1", message: "OUTCOME-SECRET" } } as never))
    const events = recorded(f.witness.timeline("A"))
    expect(events.map(event => event.host_status)).toEqual([undefined, "error"]) // The owner keeps the status; it is never released.
    const released = events.map(releasedFact)
    expect(released.map(fact => Object.keys(fact))).toEqual([["kind", "recorded_at", "agent"], ["kind", "recorded_at", "agent"]])
    expect(released.map(fact => fact.agent)).toEqual(["reviewer", "reviewer"])
    const text = JSON.stringify(released)
    for (const secret of ["TOOL-NAME-SECRET", "OUTCOME-SECRET", "error", "record_id", "seq", events[0]!.record_id]) expect(text).not.toContain(secret)
  } finally { f.close() }
})

test("observer-recorded tool, skill and lens rows and authored kinds become fixed kinds; other rows are left out", () => {
  const f = open()
  try {
    const observer = new Observer(f.store)
    const call = { sessionID: "A", agent: "fixture-engineer", messageID: "m", id: "c1", tool: "shell", input: { command: "x" } }
    f.witness.bound("A", () => observer.before(call))
    f.witness.bound("A", () => observer.after({ ...call, status: "completed", result: { ok: true } }))
    const failing = { ...call, id: "c2" }
    f.witness.bound("A", () => observer.before(failing))
    f.witness.bound("A", () => observer.after({ ...failing, status: "error", error: { format: "loom-tool-error/v1", message: "boom" } } as never))
    f.witness.bound("A", () => quiet(f, "A", { phase: "skill-load-result", skill_id: "s" }))
    f.witness.bound("A", () => quiet(f, "A", { phase: "companion-load-result", lens: "qa" }))
    f.witness.bound("A", () => quiet(f, "A", { phase: "agent-context-snapshot" })) // Context-hook phase: admitted, never listed.
    f.witness.bound("A", () => quiet(f, "A", { phase: "finished", status: "surprise" })) // Unknown host status: not a fact.
    for (const kind of ["completion", "reopen", "question", "answer", "assignment"] as const)
      f.witness.bound("A", () => f.store.append({ ...actor("A"), kind, data: { statement: "text" } }))
    for (const kind of ["result", "concern"] as const) claimKind(f, kind)
    f.witness.bound("A", () => f.store.record(actor("A"), undefined, { kind: "assessment", statement: "s", verdict: "pass" }))
    f.witness.bound("A", () => f.store.record(actor("A"), undefined, { kind: "qa", statement: "s", verdict: "fail" }))
    expect(f.witness.state).toBe("active")
    const events = recorded(f.witness.timeline("A"))
    expect(events.map(event => event.kind + (event.host_status ? ":" + event.host_status : ""))).toEqual([
      "tool-started", "tool-finished:completed", "tool-started", "tool-finished:error", "skill-loaded", "review-lens-loaded",
      "completion-reported", "reopened", "question", "answer", "result", "concern", "assessment", "qa",
    ])
    expect(events.map(event => event.seq)).toEqual([...events.map(event => event.seq)].sort((a, b) => a - b))
  } finally { f.close() }
})
test("rows of another Session or another Store object are never admitted", () => {
  const f = open()
  const second = new Database(f.file)
  try {
    const other = new Store(sqliteConnection(second))
    f.witness.bound("A", () => quiet(f, "B"))
    f.witness.bound("A", () => other.record(actor("A"), undefined, { kind: "claim", statement: "written by a second Store object" }))
    f.witness.bound("B", () => f.store.record(actor("A"), undefined, { kind: "claim", statement: "Session A written while bound for B" }))
    expect(f.witness.state).toBe("active")
    expect((f.db.query("SELECT count(*) AS n FROM ledger").get() as { n: number }).n).toBe(3)
    expect(available(f.witness.timeline("A")).events).toEqual([])
    expect(available(f.witness.timeline("B")).events).toEqual([])
    // Positive control: a row this Store wrote for the bound Session is admitted.
    claim(f, "A")
    expect(available(f.witness.timeline("A")).events).toHaveLength(1)
  } finally { second.close(true); f.close() }
})

test("a rolled-back write is discarded and does not disturb the witness or later rowids", () => {
  const f = open()
  try {
    const result = f.witness.bound("A", () => {
      f.db.exec("BEGIN IMMEDIATE")
      quiet(f, "A")
      f.db.exec("ROLLBACK")
      return "returned"
    })
    expect(result).toBe("returned")
    expect(f.witness.state).toBe("active")
    expect(available(f.witness.timeline("A")).events).toEqual([])
    const later = claim(f, "A")
    expect(available(f.witness.timeline("A")).events).toEqual([{ record_id: later.id, seq: f.seqOf(later.id), kind: "claim", recorded_at: later.created_at, agent: "fixture-engineer", tied: false }])
    // A real Store transaction that throws before committing is the same discard.
    expect(() => f.witness.bound("A", () => f.store.record(actor("A"), { action_id: "missing" }, { kind: "claim", statement: "x" }))).toThrow("Unknown Action")
    expect(f.witness.state).toBe("active")
    expect(available(f.witness.timeline("A")).events).toHaveLength(1)
  } finally { f.close() }
})

test("a write whose transaction is still open when the call returns invalidates the witness", () => {
  const f = open()
  try {
    claim(f, "A")
    f.db.exec("BEGIN IMMEDIATE")
    f.witness.bound("A", () => quiet(f, "A"))
    f.db.exec("COMMIT")
    expect(f.witness.state).toBe("invalidated")
    expect(f.witness.invalidation).toBe("open-transaction")
    expect(f.witness.timeline("A")).toEqual({ status: "unavailable", reason: "invalidated" })
    expect((f.db.query("SELECT count(*) AS n FROM ledger").get() as { n: number }).n).toBe(2) // The write itself was untouched.
  } finally { f.close() }
})

test("any throw after a reported INSERT invalidates the witness, committed or rolled back, and the error is unchanged", () => {
  const throwing: Array<[string, (f: Fixture) => void]> = [
    ["rolled back before the throw", f => { f.db.exec("BEGIN IMMEDIATE"); quiet(f, "A"); f.db.exec("ROLLBACK") }],
    ["committed before the throw", f => { quiet(f, "A") }],
    ["still open at the throw", f => { f.db.exec("BEGIN IMMEDIATE"); quiet(f, "A") }],
  ]
  for (const [name, write] of throwing) {
    const f = open()
    try {
      const earlier = claim(f, "A") // Admitted before the failing call.
      expect(available(f.witness.timeline("A")).events.map(event => event.record_id), name).toEqual([earlier.id])
      const failure = new Error("thrown " + name)
      expect(() => f.witness.bound("A", () => { write(f); throw failure }), name).toThrow(failure)
      if (f.db.inTransaction) f.db.exec("ROLLBACK")
      expect(f.witness.state, name).toBe("invalidated")
      expect(f.witness.invalidation, name).toBe("failure-after-insert")
      expect(f.witness.timeline("A"), name).toEqual({ status: "unavailable", reason: "invalidated" })
    } finally { f.close() }
  }
})

test("a throw before any INSERT changes nothing, and a normal return after rollback keeps earlier admissions", () => {
  const f = open()
  try {
    const earlier = claim(f, "A")
    const failure = new Error("before any write")
    expect(() => f.witness.bound("A", () => { throw failure })).toThrow(failure)
    expect(() => f.witness.bound("A", () => f.store.record(actor("A"), { action_id: "missing" }, { kind: "claim", statement: "x" }))).toThrow("Unknown Action")
    expect(f.witness.state).toBe("active")
    f.witness.bound("A", () => { f.db.exec("BEGIN IMMEDIATE"); quiet(f, "A"); f.db.exec("ROLLBACK") }) // Returns normally.
    expect(f.witness.state).toBe("active")
    expect(available(f.witness.timeline("A")).events.map(event => event.record_id)).toEqual([earlier.id])
  } finally { f.close() }
})

test("a row whose stored bytes, Session or kind differ from what its INSERT reported is not admitted", () => {
  const cases: Array<[string, string]> = [
    ["bytes", "UPDATE ledger SET data=replace(data,'a claim','a claiM') WHERE id=?"],
    ["Session", "UPDATE ledger SET session_id='B' WHERE id=?"],
    ["kind", "UPDATE ledger SET kind='concern' WHERE id=?"],
  ]
  for (const [name, statement] of cases) {
    const f = open()
    try {
      f.witness.bound("A", () => { const row = f.store.record(actor("A"), undefined, { kind: "claim", statement: "a claim" }); f.db.query(statement).run(row.id) })
      expect(f.witness.invalidation, name).toBe("stored-row-mismatch")
    } finally { f.close() }
  }
})

test("a reused or older rowid means the database is not the one the witness began on", () => {
  const f = open()
  try {
    claim(f, "A")
    const second = claim(f, "A")
    f.db.query("DELETE FROM ledger WHERE id=?").run(second.id)
    f.db.exec("UPDATE sqlite_sequence SET seq=1 WHERE name='ledger'")
    const reused = claim(f, "A")
    expect(f.seqOf(reused.id)).toBe(2) // The same rowid the witness already admitted.
    expect(f.witness.invalidation).toBe("non-monotonic-rowid")
  } finally { f.close() }
})

test("an asynchronous or nested bound write cannot be confirmed and invalidates", () => {
  const first = open(), second = open()
  try {
    first.witness.bound("A", () => Promise.resolve(quiet(first, "A")))
    expect(first.witness.invalidation).toBe("asynchronous-write")
    second.witness.bound("A", () => second.witness.bound("A", () => quiet(second, "A")))
    expect(second.witness.invalidation).toBe("nested-binding")
  } finally { first.close(); second.close() }
})

test("any changed, moved, deleted or classified admitted row makes the whole Session unavailable", () => {
  const cases: Array<[string, string, SessionTimelineUnavailable]> = [
    ["changed bytes", "UPDATE ledger SET data=replace(data,'original','0riginal') WHERE id=?", "row"],
    ["moved rowid", "UPDATE ledger SET seq=seq+1000 WHERE id=?", "row"],
    ["deleted", "DELETE FROM ledger WHERE id=?", "row"],
    ["reassigned Session", "UPDATE ledger SET session_id='B' WHERE id=?", "row"],
    ["semantic classification", `UPDATE ledger SET data=json_set(data,'$.data.semantic_v1',json('{}')) WHERE id=?`, "classified"],
  ]
  for (const [name, statement, reason] of cases) {
    const f = open()
    try {
      const target = claim(f, "A", "original"), untouched = claim(f, "A", "untouched")
      expect(recorded(f.witness.timeline("A")).map(event => event.record_id)).toEqual([target.id, untouched.id])
      f.db.query(statement).run(target.id)
      expect(f.witness.timeline("A"), name).toEqual({ status: "unavailable", reason })
      expect(f.witness.state, name).toBe("active") // Reads fail; the witness itself is not guessed invalid.
    } finally { f.close() }
  }
})

test("verification covers every admitted row for every page, including rows before and after the requested page", () => {
  const f = open()
  try {
    const rows = recordAt(f, "A", Array.from({ length: 7 }, (_, i) => T(i)))
    const first = available(f.witness.timeline("A", { limit: 3 }))
    expect(first.events.map(event => event.record_id)).toEqual([rows[6], rows[5], rows[4]]) // newest first
    // The position names the last row shown, the range read, and the chain's fixed upper edge (its largest admitted seq and its first row's time).
    expect(first.next_after).toEqual({ recorded_at: T(4), seq: f.seqOf(rows[4]!), consumed: expect.stringMatching(/^[a-f0-9]{64}$/), upperSeq: f.seqOf(rows[6]!), head: T(6) })
    const second = available(f.witness.timeline("A", { after: first.next_after!, limit: 3 }))
    expect(second.events.map(event => event.record_id)).toEqual([rows[3], rows[2], rows[1]])
    expect(second.next_after).toMatchObject({ upperSeq: f.seqOf(rows[6]!), head: T(6) }) // copied unchanged
    const last = available(f.witness.timeline("A", { after: second.next_after!, limit: 3 }))
    expect(last.events.map(event => event.record_id)).toEqual([rows[0]])
    expect(last.next_after).toBeNull()
    f.db.query("UPDATE ledger SET data=replace(data,'at ','AT ') WHERE id=?").run(rows[0]!)
    expect(f.witness.timeline("A", { after: second.next_after!, limit: 3 })).toEqual({ status: "unavailable", reason: "row" })
    expect(f.witness.timeline("A", { limit: 3 })).toEqual({ status: "unavailable", reason: "row" })
    expect(() => f.witness.timeline("A", { limit: 51 })).toThrow("Timeline limit")
  } finally { setSystemTime(); f.close() }
})

test("a changed stored kind on an earlier page makes every later page unavailable too", () => {
  const f = open()
  try {
    const rows = recordAt(f, "A", Array.from({ length: 7 }, (_, i) => T(i)))
    const first = available(f.witness.timeline("A", { limit: 3 }))
    const second = available(f.witness.timeline("A", { after: first.next_after!, limit: 3 }))
    // Only the kind column moves: id, rowid, Session and the encoded bytes (and so the hash) are untouched.
    f.db.query("UPDATE ledger SET kind='concern' WHERE id=?").run(rows[0]!)
    expect(f.witness.timeline("A", { limit: 3 })).toEqual({ status: "unavailable", reason: "row" })
    expect(f.witness.timeline("A", { after: first.next_after!, limit: 3 })).toEqual({ status: "unavailable", reason: "row" })
    expect(f.witness.timeline("A", { after: second.next_after!, limit: 3 })).toEqual({ status: "unavailable", reason: "row" })
    // Positive control: restoring the original kind restores every page.
    f.db.query("UPDATE ledger SET kind='claim' WHERE id=?").run(rows[0]!)
    expect(available(f.witness.timeline("A", { after: second.next_after!, limit: 3 })).events.map(event => event.record_id)).toEqual([rows[0]])
  } finally { setSystemTime(); f.close() }
})

test("a schema-generation change fails closed without the whole-ledger classification comparison", () => {
  const statements: string[] = []
  const f = open(statements)
  try {
    const row = claim(f, "A")
    for (let i = 0; i < 20; i++) quiet(f, "other") // Unrelated rows a full comparison would have to scan.
    statements.length = 0
    expect(available(f.witness.timeline("A")).events.map(event => event.record_id)).toEqual([row.id])
    expect(statements.some(sql => /LEFT JOIN/.test(sql))).toBe(false)
    f.db.exec("CREATE TABLE schema_generation_probe(x)") // Any schema change moves PRAGMA schema_version.
    statements.length = 0
    expect(f.witness.timeline("A")).toEqual({ status: "unavailable", reason: "classified" })
    expect(f.witness.state).toBe("active")
    // Nothing ran that reads ledger rows or compares classification with the ledger.
    expect(statements.filter(sql => /FROM ledger|LEFT JOIN|ledger_semantic/.test(sql))).toEqual([])
    // Another reader's own revalidation (outside this bounded read) re-admits it.
    f.store.records({ session_id: "A", limit: 1 })
    expect(available(f.witness.timeline("A")).events.map(event => event.record_id)).toEqual([row.id])
  } finally { f.close() }
})

test("a changed Store identity or a replaced main or -wal file makes reads unavailable", () => {
  const replace = (path: string) => { copyFileSync(path, path + ".copy"); renameSync(path + ".copy", path) }
  const cases: Array<[string, (f: Fixture) => void]> = [
    ["store_id", f => f.db.exec("UPDATE review_store_identity SET store_id='replacement-' || store_id")],
    ["main file", f => replace(f.file)],
    ["-wal file", f => replace(f.file + "-wal")],
  ]
  for (const [name, tamper] of cases) {
    const f = open()
    try {
      claim(f, "A")
      expect(available(f.witness.timeline("A")).events, name).toHaveLength(1)
      tamper(f)
      expect(f.witness.timeline("A"), name).toEqual({ status: "unavailable", reason: "incarnation" })
    } finally { f.close() }
  }
})

test("the projection rejects another Store object's incarnation and a restart starts empty", () => {
  const f = open()
  const second = new Database(f.file)
  try {
    claim(f, "A")
    const other = new Store(sqliteConnection(second))
    const incarnation = (f.witness as unknown as { incarnation: WitnessIncarnation }).incarnation
    expect(other.engineeringHistory.sessionTimeline({ session_id: "A", admitted: [], incarnation })).toEqual({ status: "unavailable", reason: "incarnation" })
    // The same instance, restarted over the same file, has nothing admitted and backfills nothing.
    f.witness.dispose()
    const restarted = SessionWitness.start(other)
    expect(available(restarted.timeline("A")).events).toEqual([])
    expect((f.db.query("SELECT count(*) AS n FROM ledger").get() as { n: number }).n).toBe(1)
    restarted.dispose()
  } finally { second.close(true); f.close() }
})

test("disposal clears every admitted row, refuses admission and leaves writes untouched", () => {
  const f = open()
  try {
    claim(f, "A")
    // Release of memory is observable only in the witness's own state.
    const held = () => (f.witness as unknown as { admitted: Map<string, unknown[]> }).admitted.size
    expect(held()).toBe(1)
    f.witness.dispose()
    expect(held()).toBe(0)
    expect(f.witness.state).toBe("disposed")
    expect(f.witness.timeline("A")).toEqual({ status: "unavailable", reason: "disposed" })
    const after = f.witness.bound("A", () => f.store.record(actor("A"), undefined, { kind: "claim", statement: "after disposal" }))
    expect(f.seqOf(after.id)).toBe(2)
    expect(f.witness.timeline("A")).toEqual({ status: "unavailable", reason: "disposed" })
    // The Store observer slot is free again: nothing keeps the witness reachable.
    const probe: LedgerInsertObserver = { wants: () => false, inserted() {}, invalidate() {} }
    expect(() => f.store.attachLedgerObserver(probe)).not.toThrow()
    expect(SessionWitness.start(f.store).invalidation).toBe("start-failed") // Only one observer at a time.
  } finally { f.close() }
})

test("a throwing observer never changes, delays or fails the write and invalidates itself", () => {
  const dir = mkdtempSync(join(tmpdir(), "loom-witness-"))
  const db = new Database(join(dir, "ledger.sqlite"))
  try {
    const store = new Store(sqliteConnection(db))
    let invalidated = 0
    for (const broken of ["wants", "inserted"] as const) {
      const observer: LedgerInsertObserver = {
        wants: () => { if (broken === "wants") throw new Error("observer wants failure"); return true },
        inserted: () => { throw new Error("observer inserted failure") },
        invalidate: () => { invalidated++ },
      }
      const port = store.attachLedgerObserver(observer)
      const record = store.record(actor("A"), undefined, { kind: "claim", statement: "still written " + broken })
      expect(record.kind).toBe("claim")
      expect((db.query("SELECT count(*) AS n FROM ledger WHERE id=?").get(record.id) as { n: number }).n).toBe(1)
      port.detach()
    }
    expect(invalidated).toBe(2)
  } finally { db.close(true); rmSync(dir, { recursive: true, force: true }) }
})

test("stored ledger bytes are the same with and without the witness", () => {
  const normalize = (db: Database) => (db.query("SELECT seq,kind,session_id,data FROM ledger ORDER BY seq").all() as { seq: number; kind: string; session_id: string; data: string }[])
    .map(row => ({ ...row, data: row.data.replace(/"id":"[^"]+"/, '"id":"ID"').replace(/"created_at":"[^"]+"/, '"created_at":"TIME"') }))
  const run = (witnessed: boolean) => {
    const f = open()
    try {
      if (!witnessed) f.witness.dispose()
      const write = (fn: () => unknown) => witnessed ? f.witness.bound("A", fn) : fn()
      write(() => f.store.record(actor("A"), undefined, { kind: "claim", statement: "same bytes" }))
      write(() => f.store.observe(actor("A"), undefined, { phase: "started", tool: "t" }))
      return normalize(f.db)
    } finally { f.close() }
  }
  expect(run(true)).toEqual(run(false))
})

test("the admitted-row bound stops admission without evicting or recording anything else", () => {
  const f = open()
  try {
    const total = WITNESS_LIMITS.admittedRows + 1
    f.witness.bound("A", () => {
      f.db.exec("BEGIN IMMEDIATE")
      for (let i = 0; i < total; i++) quiet(f, "A", { phase: "started", tool: "t" })
      f.db.exec("COMMIT")
    })
    expect(f.witness.state).toBe("active")
    const lastSeq = (f.db.query("SELECT max(seq) AS seq FROM ledger").get() as { seq: number }).seq
    expect(lastSeq).toBe(total)
    // Rows 1..50,000 are admitted and kept (nothing evicted); row 50,001 was never admitted. Walking 1,000 pages of
    // a 50,000-row Session would re-verify it each time, so the admitted rows are read from the witness itself.
    const admitted = (f.witness as unknown as { admitted: Map<string, Array<{ seq: number }>> }).admitted.get("A")!
    expect([admitted.length, admitted[0]!.seq, admitted.at(-1)!.seq]).toEqual([WITNESS_LIMITS.admittedRows, 1, WITNESS_LIMITS.admittedRows])
    // Thousands of rows share a few milliseconds, yet the whole Session is one verified, bounded read. The first page
    // is the newest tie group (or the first 50 of one longer than a page, in ascending seq) and has a continuation bound to the edge.
    const first = available(f.witness.timeline("A", { limit: 50 }))
    expect(first.events.length).toBeGreaterThan(0)
    expect(first.events.length).toBeLessThanOrEqual(50)
    const seqs = first.events.map(event => event.seq)
    // Newest first: recorded times never increase down the page, and inside one time the seq ascends.
    first.events.forEach((event, i) => {
      const before = first.events[i - 1]
      if (before) expect(before.recorded_at > event.recorded_at || (before.recorded_at === event.recorded_at && before.seq < event.seq)).toBe(true)
    })
    expect(first.next_after?.seq).toBe(seqs.at(-1))
    expect(first.next_after?.upperSeq).toBe(WITNESS_LIMITS.admittedRows)
    const stillBound = claim(f, "B")
    expect(available(f.witness.timeline("B")).events).toEqual([])
    expect(stillBound.session_id).toBe("B")
  } finally { f.close() }
}, 60000)

// DS-004 / Plan r2 t1-2: comparable recorded times, NEWEST first (BR-010 at 450a3c77); equal times are "relative order unknown", on both sides of a page boundary.
const clock = (iso: string) => setSystemTime(new Date(iso))
const T = (second: number, ms = 0) => `2026-12-10T12:00:${String(second).padStart(2, "0")}.${String(ms).padStart(3, "0")}Z`
/** Records one claim per entry at that recorded time, in the order given (insertion order), returning ids in that order. */
function recordAt(f: Fixture, session: string, times: string[]) {
  try { return times.map(time => { clock(time); return claim(f, session, "at " + time).id }) } finally { setSystemTime() }
}
const walk = (f: Fixture, session: string, limit: number) => {
  const pages: Array<ReturnType<typeof available>> = []
  let after: SessionTimelinePosition | undefined
  for (let guard = 0; guard < 100; guard++) {
    const page = available(f.witness.timeline(session, { ...(after ? { after } : {}), limit })) as ReturnType<typeof available> & { next_after?: typeof after | null }
    pages.push(page)
    if (!page.next_after) return pages
    after = page.next_after
  }
  throw new Error("pages did not end")
}

test("a Session's facts are ordered by recorded time newest first, not by insertion order, with equal times marked as tied", () => {
  const f = open()
  try {
    // The owner's clock was set back after the first write, and two writes share one millisecond.
    const [late, early, mid1, mid2, last] = recordAt(f, "A", [T(10), T(0), T(5), T(5), T(20)])
    const events = available(f.witness.timeline("A")).events
    expect(events.map(event => event.record_id)).toEqual([last, late, mid1, mid2, early])
    expect(events.map(event => event.recorded_at)).toEqual([T(20), T(10), T(5), T(5), T(0)])
    expect((events as unknown as Array<{ tied: boolean }>).map(event => event.tied)).toEqual([false, false, true, true, false])
    // Ties keep a stable, repeatable position (ascending insertion order) that is not a claim about which came first.
    expect(available(f.witness.timeline("A")).events.map(event => event.record_id)).toEqual(events.map(event => event.record_id))
    // Rows of other Sessions and unlisted phases never break or join a tie.
    f.witness.bound("A", () => quiet(f, "A", { phase: "agent-context-snapshot" }))
    expect((available(f.witness.timeline("A")).events as unknown as Array<{ tied: boolean }>).map(event => event.tied)).toEqual([false, false, true, true, false])
  } finally { setSystemTime(); f.close() }
})

test("pages follow recorded time and never separate a tie group unless the group alone exceeds the page; every entry is reachable exactly once", () => {
  const f = open()
  try {
    // t0, then a group of three at t1, then t2, written out of order.
    const ids = recordAt(f, "A", [T(3), T(1), T(1), T(0), T(1), T(2)])
    const [t3, t1a, t1b, t0, t1c, t2] = ids
    const pages = walk(f, "A", 2)
    // Newest first: t3 and t2, then the group of three, which is longer than the page and so split in ascending seq, then t0 below it.
    expect(pages.map(page => page.events.map(event => event.record_id))).toEqual([[t3!, t2!], [t1a!, t1b!], [t1c!, t0!]])
    const flat = pages.flatMap(page => page.events)
    expect(flat.map(event => event.recorded_at)).toEqual([T(3), T(2), T(1), T(1), T(1), T(0)])
    expect(new Set(flat.map(event => event.record_id)).size).toBe(6)
    // Tie qualification does not depend on the page: the first member of the group on a later page is still tied.
    expect((flat as unknown as Array<{ tied: boolean }>).map(event => event.tied)).toEqual([false, false, true, true, true, false])
    // A group that fits inside a page stays whole: the page ends before it, and it opens the next one.
    expect(walk(f, "A", 4).map(page => page.events.length)).toEqual([2, 4])
    expect(walk(f, "A", 50).map(page => page.events.length)).toEqual([6])
  } finally { setSystemTime(); f.close() }
})

test("a continuation resumes strictly after the last returned position in display order and still verifies every row", () => {
  const f = open()
  try {
    const rows = recordAt(f, "A", Array.from({ length: 7 }, (_, i) => T(40 - i * 5))) // Recorded newest first: insertion order is display order.
    const pages = walk(f, "A", 3)
    expect(pages.flatMap(page => page.events.map(event => event.record_id))).toEqual(rows)
    const second = (pages[0] as unknown as { next_after: SessionTimelinePosition }).next_after
    // A change to the row that is OLDEST by time and newest by insertion, on a page not yet returned, still voids later pages.
    f.db.query("UPDATE ledger SET data=replace(data,'at ','AT ') WHERE id=?").run(rows[6]!)
    expect(f.witness.timeline("A", { after: second, limit: 3 })).toEqual({ status: "unavailable", reason: "row" })
    expect(() => f.witness.timeline("A", { after: { ...second, recorded_at: "yesterday" }, limit: 3 })).toThrow()
    expect(() => f.witness.timeline("A", { after: { ...second, seq: -1 }, limit: 3 })).toThrow()
    expect(() => f.witness.timeline("A", { after: { ...second, upperSeq: -1 }, limit: 3 })).toThrow()
    expect(() => f.witness.timeline("A", { after: { ...second, head: "yesterday" }, limit: 3 })).toThrow()
    expect(() => f.witness.timeline("A", { after: { ...second, group: "not-a-digest" }, limit: 3 })).toThrow()
  } finally { setSystemTime(); f.close() }
})

// A continuation names the range already read (its display-order prefix, with each entry's tie qualification). It
// continues only while that range is unchanged; otherwise the read is "revised" and the reader starts again.
test("a continuation continues without omission while the range already read is unchanged; newer work committed after the first page is left out", () => {
  const f = open()
  try {
    recordAt(f, "A", Array.from({ length: 6 }, (_, i) => T(i * 10)))
    const first = available(f.witness.timeline("A", { limit: 3 }))
    expect(first.events.map(event => event.recorded_at)).toEqual([T(50), T(40), T(30)])
    // New work recorded after the first page and newer than everything read (and other Sessions' work) does not disturb the chain: the fixed upper
    // edge leaves it out, so More reaches the older rows that are still there instead of reading `revised` once per new fact.
    const [later] = recordAt(f, "A", [T(100)])
    recordAt(f, "B", [T(5)])
    const second = available(f.witness.timeline("A", { after: first.next_after!, limit: 3 }))
    expect(second.events.map(event => event.recorded_at)).toEqual([T(20), T(10), T(0)])
    expect(second.events.map(event => event.record_id)).not.toContain(later)
    expect(second.next_after).toBeNull()
    // A new first page takes a new edge and shows it, first.
    const fresh = available(f.witness.timeline("A", { limit: 3 }))
    expect(fresh.events.map(event => event.record_id)[0]).toBe(later)
  } finally { setSystemTime(); f.close() }
})

test("repeated unrelated appends before every More: a 120-row Session is reached to its end, each row once, and nothing newer is shown", () => {
  const f = open()
  try {
    const rows = recordAt(f, "A", Array.from({ length: 120 }, (_, i) => T(i % 60, Math.floor(i / 60) * 100 + 1)))
    const seen: string[] = []
    let after: SessionTimelinePosition | undefined
    for (let step = 0; step < 6; step++) {
      const page = available(f.witness.timeline("A", { ...(after ? { after } : {}), limit: 50 }))
      seen.push(...page.events.map(event => event.record_id))
      if (!page.next_after) break
      after = page.next_after
      recordAt(f, "A", [T(59, 900 + step)]) // one new committed fact: newer than the first page's head, added after it
    }
    expect(seen).toHaveLength(120)
    expect(new Set(seen)).toEqual(new Set(rows))
  } finally { setSystemTime(); f.close() }
})

test("a continuation is revised, never silently short, when work is committed before it with a clock set back, or when a tie changes", () => {
  const cases: Array<[string, string, boolean]> = [
    // [name, recorded time of the new commit, whether it falls inside the range already read]
    ["before the cursor after a clock set-back", T(25), true],
    ["equal to an entry already read (its tie qualification changes)", T(20), true],
    ["equal to the cursor entry", T(10), true],
    ["newer than the first page's first row but not provably added after it is impossible here; one at its time is a tie member", T(50), true],
    ["after the cursor (not part of the range read)", T(5), false],
  ]
  for (const [name, time, inside] of cases) {
    const f = open()
    try {
      recordAt(f, "A", Array.from({ length: 6 }, (_, i) => T(i * 10))) // T(0) .. T(50); page of 5 reads T(50)..T(10)
      const first = available(f.witness.timeline("A", { limit: 5 }))
      expect(first.events).toHaveLength(5)
      recordAt(f, "A", [time])
      const second = f.witness.timeline("A", { after: first.next_after!, limit: 5 })
      if (inside) {
        expect(second, name).toEqual({ status: "unavailable", reason: "revised" })
        // The fresh read has the new fact, with its tie qualification, in place.
        const fresh = available(f.witness.timeline("A", { limit: 50 }))
        expect(fresh.events.map(event => event.recorded_at), name).toContain(time)
        expect(fresh.events.length, name).toBe(7)
      } else {
        expect(available(second).events.map(event => event.recorded_at), name).toEqual([T(5), T(0)])
      }
    } finally { setSystemTime(); f.close() }
  }
})

// ARS-025 section 4.2: the boundary's tie group is bound whole, so a new equal-time member is a revision whether the group is split or ended at the page.
test("a tie group of 51 rows is served once each in ascending seq across pages, and a new equal-time member inside it, or just after a whole group, is revised", () => {
  const f = open()
  try {
    const rows = recordAt(f, "A", [...Array.from({ length: 120 }, () => T(5)), T(1)]) // 120 rows at one time, one older row
    const pages = walk(f, "A", 50)
    expect(pages.map(page => page.events.length)).toEqual([50, 50, 21])
    expect(pages.flatMap(page => page.events.map(event => event.record_id))).toEqual([...rows.slice(0, 120), rows[120]!]) // each once, ascending seq, then the older row
    expect(pages.flatMap(page => page.events).slice(0, 120).every(event => event.tied)).toBe(true)
    const first = available(f.witness.timeline("A", { limit: 50 }))
    expect(first.next_after?.group).toMatch(/^[a-f0-9]{64}$/) // ended INSIDE the group
    const afterFirst = first.next_after!
    // A new member at the group's time, added while the group is split: a larger seq sorts just after the position, but it is bound, so the chain is revised.
    const [joiner] = recordAt(f, "A", [T(5)])
    expect(f.witness.timeline("A", { after: afterFirst, limit: 50 })).toEqual({ status: "unavailable", reason: "revised" })
    expect(joiner).toBeDefined()
    // The group digest cannot be dropped or forged.
    const { group: _dropped, ...withoutGroup } = afterFirst
    expect(f.witness.timeline("A", { after: withoutGroup, limit: 50 })).toEqual({ status: "unavailable", reason: "revised" })
    expect(f.witness.timeline("A", { after: { ...afterFirst, group: "0".repeat(64) }, limit: 50 })).toEqual({ status: "unavailable", reason: "revised" })
  } finally { setSystemTime(); f.close() }
})

test("an unrelated newer row appended while a tie group is split is left out and does not revise; the split group is still served exactly as first bound", () => {
  const f = open()
  try {
    const rows = recordAt(f, "A", [...Array.from({ length: 60 }, () => T(5)), T(1)])
    const first = available(f.witness.timeline("A", { limit: 50 }))
    expect(typeof first.next_after?.group).toBe("string") // ended inside the group
    const [newer] = recordAt(f, "A", [T(30)]) // seq above the edge and a later time than the head
    const second = available(f.witness.timeline("A", { after: first.next_after!, limit: 50 }))
    expect(second.events.map(event => event.record_id)).toEqual([...rows.slice(50, 60), rows[60]!])
    expect(second.events.map(event => event.record_id)).not.toContain(newer)
  } finally { setSystemTime(); f.close() }
})

test("a page that ends at a whole tie group binds that its end has no later equal-time member: a new one is revised, an older one is not", () => {
  const f = open()
  try {
    const rows = recordAt(f, "A", [T(5), T(5), T(1), T(0)])
    const first = available(f.witness.timeline("A", { limit: 2 }))
    expect(first.events.map(event => event.record_id)).toEqual([rows[0]!, rows[1]!])
    expect(first.next_after!.group).toBeUndefined() // the page ended at the group's end
    const afterFirst = first.next_after!
    recordAt(f, "A", [T(1)]) // older than the group: appears in its place
    expect(available(f.witness.timeline("A", { after: afterFirst, limit: 5 })).events.map(event => event.recorded_at)).toEqual([T(1), T(1), T(0)])
    recordAt(f, "A", [T(5)]) // at the group's time, larger seq: it sorts right after the position
    expect(f.witness.timeline("A", { after: afterFirst, limit: 5 })).toEqual({ status: "unavailable", reason: "revised" })
  } finally { setSystemTime(); f.close() }
})

test("a row with seq at or below the edge cannot be left out: only rows provably added after the first page and newer than its head are", () => {
  const f = open()
  try {
    // The clock is set back: the last row written is the OLDEST by time, so it sorts below everything and is never a candidate.
    const rows = recordAt(f, "A", [T(30), T(20), T(10)])
    const first = available(f.witness.timeline("A", { limit: 2 }))
    expect(first.next_after).toMatchObject({ upperSeq: f.seqOf(rows[2]!), head: T(30) })
    const [added] = recordAt(f, "A", [T(30, 500)]) // newer than the head and added after it: left out
    const second = available(f.witness.timeline("A", { after: first.next_after!, limit: 5 }))
    expect(second.events.map(event => event.record_id)).toEqual([rows[2]!])
    expect(second.events.map(event => event.record_id)).not.toContain(added)
    recordAt(f, "A", [T(15)]) // between the shown rows and the remainder, added after: older than the boundary, appears in its place
    expect(available(f.witness.timeline("A", { after: first.next_after!, limit: 5 })).events.map(event => event.recorded_at)).toEqual([T(15), T(10)])
  } finally { setSystemTime(); f.close() }
})

test("the consumed-range identity cannot be forged or omitted, and covers every page read so far, not just the last", () => {
  const f = open()
  try {
    recordAt(f, "A", Array.from({ length: 9 }, (_, i) => T(i)))
    const first = available(f.witness.timeline("A", { limit: 3 }))
    const second = available(f.witness.timeline("A", { after: first.next_after!, limit: 3 }))
    expect(second.next_after!.consumed).not.toBe(first.next_after!.consumed)
    // The second position's identity is of all six entries; the first position's of three. Swapping them is a revision.
    expect(f.witness.timeline("A", { after: { ...second.next_after!, consumed: first.next_after!.consumed }, limit: 3 })).toEqual({ status: "unavailable", reason: "revised" })
    expect(f.witness.timeline("A", { after: { ...first.next_after!, consumed: "0".repeat(64) }, limit: 3 })).toEqual({ status: "unavailable", reason: "revised" })
    expect(() => f.witness.timeline("A", { after: { recorded_at: first.next_after!.recorded_at, seq: first.next_after!.seq } as never, limit: 3 })).toThrow()
    expect(() => f.witness.timeline("A", { after: { ...first.next_after!, consumed: "not-a-digest" }, limit: 3 })).toThrow()
    // Positive control: the genuine positions still continue.
    expect(available(f.witness.timeline("A", { after: second.next_after!, limit: 3 })).events).toHaveLength(3)
  } finally { setSystemTime(); f.close() }
})

test("a row changed, removed or newly classified beyond the first page makes even the first page unavailable", () => {
  const cases: Array<[string, string, SessionTimelineUnavailable]> = [
    ["changed bytes", "UPDATE ledger SET data=replace(data,'at ','AT ') WHERE id=?", "row"],
    ["deleted", "DELETE FROM ledger WHERE id=?", "row"],
    ["semantic classification", `UPDATE ledger SET data=json_set(data,'$.data.semantic_v1',json('{}')) WHERE id=?`, "classified"],
  ]
  for (const [name, statement, reason] of cases) {
    const f = open()
    try {
      const ids = recordAt(f, "A", Array.from({ length: 8 }, (_, i) => T(i)))
      expect(walk(f, "A", 3)[0]!.events).toHaveLength(3)
      f.db.query(statement).run(ids[0]!) // The oldest row, on the last page; the first page holds only the three newest.
      expect(f.witness.timeline("A", { limit: 3 }), name).toEqual({ status: "unavailable", reason })
    } finally { setSystemTime(); f.close() }
  }
})

test("no tool, log, listener or other module can reach the witness or its projection: the route composition holds the witness by type only and hands it to the witness access", () => {
  const root = join(import.meta.dir, "..")
  const sources = readdirSync(join(root, "src")).filter(name => name.endsWith(".ts")).map(name => join("src", name)).concat("server.ts")
  const importers = sources.filter(path => /session-witness/.test(readFileSync(join(root, path), "utf8"))).sort()
  // The Session journal (ADR-005 section B) is the one owner-side reader, handed the witness by the core setup closure.
  // `session-witness-access` is the owner-side O3 reader under an issued reference (ARS-024 section 7.2).
  // DELIBERATE PIN UPDATE (Action e3d57090, route assembly, ARS-025 sections 12.1 and 12.4): the dashboard route composition (`src/dashboard-routes.ts`) is the one importer
  // of the witness access, by exactly the named import below, and names the witness itself by TYPE only (`SessionWitness`: the instance it is handed is passed to the access).
  // It reaches no projection: no `sessionTimeline` or `sessionWitness` member is named there, and the listener and the packaged entry name none of it (checked last).
  // F5 (ARS-024 section 14): `src/session-capture.ts` hands each capture write to `SessionWitness.bound` with its binding and imports the witness's TYPE only.
  expect(importers).toEqual(["src/dashboard-routes.ts", "src/engineering-history.ts", "src/plugin.ts", "src/session-capture.ts", "src/session-journal.ts", "src/session-witness-access.ts"])
  expect(readFileSync(join(root, "src/session-journal.ts"), "utf8")).toMatch(/import type \{ SessionWitness \} from "\.\/session-witness\.js"/)
  expect(readFileSync(join(root, "src/session-witness-access.ts"), "utf8")).toMatch(/import type \{ AdmittedRow, SessionWitness \} from "\.\/session-witness\.js"/)
  expect(sources.filter(path => path !== "src/session-witness-access.ts" && /session-witness-access/.test(readFileSync(join(root, path), "utf8")))).toEqual(["src/dashboard-routes.ts"])
  const routes = readFileSync(join(root, "src/dashboard-routes.ts"), "utf8")
  expect(routes.match(/^import .* from "\.\/session-witness\.js"$/gm)).toEqual(['import type { SessionWitness } from "./session-witness.js"'])
  expect(routes.match(/^import .* from "\.\/session-witness-access\.js"$/gm)).toEqual(['import { createWitnessAccess, type WitnessAccess, type WitnessAnswer, type WitnessRequest } from "./session-witness-access.js"'])
  expect(routes).not.toMatch(/sessionTimeline|sessionWitness/)
  const referencing = sources.filter(path => /sessionTimeline|sessionWitness|SessionWitness/.test(readFileSync(join(root, path), "utf8"))).sort()
  // Deliberate pin update at the Timeline-owner union: `src/session-timeline-owner.ts` matches only through the SUBSTRING `sessionTimeline` of the
  // base-selection and retained-projection methods it calls on EngineeringHistory (`sessionTimelineCandidates`, `sessionRetainedTimeline`,
  // `sessionTimelineUnread`), never the witness's own `sessionTimeline`. It imports no witness module (the importers pin above and
  // tests/session-timeline-owner-native.test.ts both hold that) and nothing imports it.
  // F5 adds `src/session-capture.ts` (it names the witness type and calls `bound` only; it reads no projection).
  // The route composition matches only through the TYPE name `SessionWitness` (asserted above to have no `sessionTimeline` or `sessionWitness` member).
  expect(referencing).toEqual(["src/dashboard-routes.ts", "src/engineering-history.ts", "src/plugin.ts", "src/session-capture.ts", "src/session-journal.ts", "src/session-timeline-owner.ts", "src/session-witness-access.ts", "src/session-witness.ts"])
  // The packaged entry and the listener reach the journal only through its closed `respond` seam.
  expect(readFileSync(join(root, "server.ts"), "utf8")).not.toMatch(/sessionWitness|SessionWitness|sessionTimeline/)
  expect(readFileSync(join(root, "src/dashboard-listener.ts"), "utf8")).not.toMatch(/sessionWitness|SessionWitness|sessionTimeline|session-witness/)
})
