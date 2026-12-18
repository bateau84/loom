import { test, expect, spyOn } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store, type SQL } from "../src/store.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { assertClassification, classificationAdmitted } from "../src/semantic-reader.js"
import {
  SESSION_MARK_DEFINITIONS, SESSION_PRIVATE_TABLES, ensureSessionFingerprintKey, inspectSessionMarkSchema, installSessionMarkSchema,
  SessionMarkCleanupError, planMarkSubjectId, readSessionMark, sessionKeyId, writeSessionMarks, type MarkSkipReason, type SessionMarkInput,
} from "../src/session-lifetime-marks.js"

// ADR-014 (79c8f60; F3a unchanged at e6a6cf9) F3a preparation. Every case uses real Store instances over disposable SQLite files, the real bun:sqlite adapter and the
// real Store write paths for focus and ledger rows. Marks and keys are synthetic. Failure injection fakes only an external SQLite failure
// (I/O, corruption), never the module under test. Nothing here is wired: the Store constructor does not create the private objects.

const actor = (session_id: string) => ({ session_id, agent: "fixture-engineer" })
const bytes = (fill: number, length = 32) => new Uint8Array(length).fill(fill)
const KEY_ID = bytes(7, 8)
const NODES = [{ id: "n1", kind: "task", title: "Synthetic task" }]

function open(file?: string) {
  const dir = file ? undefined : mkdtempSync(join(tmpdir(), "loom-session-marks-"))
  const path = file ?? join(dir!, "ledger.sqlite")
  const db = new Database(path)
  const connection = sqliteConnection(db)
  const store = new Store(connection)
  return {
    dir, path, db, connection, store,
    close() { db.close(true); if (dir) rmSync(dir, { recursive: true, force: true }) },
  }
}
type Fixture = ReturnType<typeof open>
function prepared() {
  const f = open()
  expect(installSessionMarkSchema(f.connection)).toBe("intact")
  return f
}
const rows = (f: Fixture, sql: string, ...params: unknown[]) => f.db.query(sql).all(...(params as never[])) as Record<string, unknown>[]
const marks = (f: Fixture) => rows(f, "SELECT subject,subject_id,role,session_id,kind,basis FROM session_lifetime_mark ORDER BY subject,subject_id,role")
const count = (f: Fixture, where = "1") => (f.db.query(`SELECT count(*) AS n FROM session_lifetime_mark WHERE ${where}`).get() as { n: number }).n
const schemaSnapshot = (f: Fixture) => rows(f, "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name")
const notOurs = (r: Record<string, unknown>) => !SESSION_MARK_DEFINITIONS.some(d => d.name === r.name) && !String(r.name).startsWith("sqlite_autoindex_session_")
const ledgerMark = (seq: number, role: string, over: Partial<SessionMarkInput> = {}): SessionMarkInput => {
  const author = role === "author"
  return { subject: "ledger", subjectId: seq, role, sessionId: role === "reported-child" ? null : "A", fp: bytes(1), keyId: KEY_ID,
    kind: author || role === "reported-child" ? "direct" : "copied", basis: author ? "explicit" : null, ...over }
}
const focusMark = (session: string, fill = 2): SessionMarkInput => ({ subject: "focus", subjectId: session, role: "author", sessionId: session, fp: bytes(fill), keyId: KEY_ID, kind: "direct", basis: null })
const planMark = (subjectId: string, fill = 6): SessionMarkInput => ({ subject: "plan", subjectId, role: "author", sessionId: "S", fp: bytes(fill), keyId: KEY_ID, kind: "direct", basis: null })
/** A Plan or focus mark belongs in the write transaction of the save it describes (it carries the ledger high-water read there). */
const txWrite = (f: Fixture, marks: readonly SessionMarkInput[]) => {
  f.db.exec("BEGIN IMMEDIATE")
  try { const result = writeSessionMarks(f.connection, marks); f.db.exec("COMMIT"); return result } catch (error) { if (f.db.inTransaction) f.db.exec("ROLLBACK"); throw error }
}
const record = (f: Fixture, session = "A") => {
  const r = f.store.observe(actor(session), undefined, { phase: "synthetic-capture" })
  return (f.db.query("SELECT seq FROM ledger WHERE id=?").get(r.id) as { seq: number }).seq
}
const select = (f: Fixture, session: string) => {
  const action = f.store.create("Synthetic", "Synthetic goal", actor(session))
  return action
}
const hex = (value: Uint8Array) => Buffer.from(value).toString("hex")
/** The failure's own SQLite code, whatever the message. */
const sqliteCode = (fn: () => unknown): string | undefined => {
  try { fn() } catch (error) { return (error as { code?: string }).code ?? "non-sqlite" }
  return undefined
}

test("install creates exactly the two private tables and three focus triggers, all or nothing, without touching anything else", () => {
  const f = open()
  try {
    const before = schemaSnapshot(f), version = f.db.query("PRAGMA user_version").get(), generation = f.db.query("PRAGMA schema_version").get() as { schema_version: number }
    expect(inspectSessionMarkSchema(f.connection)).toBe("absent")
    expect(installSessionMarkSchema(f.connection)).toBe("intact")
    expect(inspectSessionMarkSchema(f.connection)).toBe("intact")
    expect(f.db.query("PRAGMA user_version").get()).toEqual(version) // ADR-014: no user_version change.
    expect(schemaSnapshot(f).filter(notOurs)).toEqual(before) // Every pre-existing object is byte-identical.
    const ours = schemaSnapshot(f).filter(r => SESSION_MARK_DEFINITIONS.some(d => d.name === r.name))
    expect(schemaSnapshot(f).filter(r => !notOurs(r) && !SESSION_MARK_DEFINITIONS.some(d => d.name === r.name)).map(r => r.name)).toEqual(["sqlite_autoindex_session_lifetime_mark_1"])
    expect(ours.map(r => `${r.type}:${r.name}:${r.tbl_name}`)).toEqual([
      "table:session_fingerprint_key:session_fingerprint_key", "table:session_lifetime_mark:session_lifetime_mark",
      "trigger:session_lifetime_mark_focus_delete:focus", "trigger:session_lifetime_mark_focus_insert:focus", "trigger:session_lifetime_mark_focus_update:focus",
    ])
    // The stored text is the exact definition, so a verifier that mirrors the exported strings cannot drift from it.
    for (const definition of SESSION_MARK_DEFINITIONS) expect(ours.find(r => r.name === definition.name)!.sql).toBe(definition.sql)
    const after = f.db.query("PRAGMA schema_version").get() as { schema_version: number }
    expect(after.schema_version).toBeGreaterThan(generation.schema_version)
    // Idempotent: a second install, or a Store reopen, changes nothing and does not bump the schema generation.
    expect(installSessionMarkSchema(f.connection)).toBe("intact")
    expect(f.db.query("PRAGMA schema_version").get()).toEqual(after)
    // Only fingerprints, keys, roles and an ordering number are persisted (ADR-014 section 2): no raw slug, creation time or text column exists.
    expect(rows(f, "SELECT name FROM pragma_table_info('session_lifetime_mark')").map(r => r.name)).toEqual(["subject", "subject_id", "role", "session_id", "fp", "key_id", "kind", "basis", "ledger_hw"])
    expect(rows(f, "SELECT name FROM pragma_table_info('session_fingerprint_key')").map(r => r.name)).toEqual(["singleton", "key", "key_id"])
  } finally { f.close() }
})

test("a Store opened by the current constructor has no private objects yet: the module is unconnected", () => {
  // Wiring slice: replace this tripwire with the constructor's own creation proof. Until then no live or startup Store is migrated.
  const f = open()
  try {
    expect(inspectSessionMarkSchema(f.connection)).toBe("absent")
    expect(schemaSnapshot(f).some(r => String(r.name).startsWith("session_"))).toBe(false)
  } finally { f.close() }
})

test("install is atomic in a caller's transaction, in autocommit and when a definition cannot be created", () => {
  const f = open()
  try {
    f.db.exec("BEGIN IMMEDIATE")
    expect(installSessionMarkSchema(f.connection)).toBe("intact")
    f.db.exec("ROLLBACK") // The caller's rollback takes the install with it.
    expect(inspectSessionMarkSchema(f.connection)).toBe("absent")
    f.db.exec("BEGIN IMMEDIATE")
    expect(installSessionMarkSchema(f.connection)).toBe("intact")
    expect(f.db.inTransaction).toBe(true) // The caller's transaction is still the caller's.
    f.db.exec("COMMIT")
    expect(inspectSessionMarkSchema(f.connection)).toBe("intact")
  } finally { f.close() }
  // No focus table: the trigger cannot be created, so the tables created first must not remain.
  const bare = new Database(":memory:")
  try {
    const connection = sqliteConnection(bare)
    expect(installSessionMarkSchema(connection)).toBe("defective")
    expect(bare.inTransaction).toBe(false)
    expect(bare.query("SELECT count(*) AS n FROM sqlite_schema WHERE name LIKE 'session\\_%' ESCAPE '\\'").get()).toEqual({ n: 0 })
  } finally { bare.close(true) }
})

test("a missing, altered or extra private object makes the Store defective, and install leaves it exactly as found: nothing is created, repaired, dropped, deleted or purged", () => {
  const cases: Array<[string, string[]]> = [
    ["missing update trigger", ["DROP TRIGGER session_lifetime_mark_focus_update"]],
    ["missing key table", ["DROP TABLE session_fingerprint_key"]],
    ["missing mark table", ["DROP TABLE session_lifetime_mark"]],
    ["altered insert trigger", ["DROP TRIGGER session_lifetime_mark_focus_insert", "CREATE TRIGGER session_lifetime_mark_focus_insert AFTER INSERT ON focus BEGIN SELECT 1; END"]],
    ["extra trigger under the prefix", ["CREATE TRIGGER session_lifetime_mark_focus_extra AFTER DELETE ON focus BEGIN SELECT 1; END"]],
    ["extra index on the mark table", ["CREATE INDEX session_mark_extra ON session_lifetime_mark(session_id)"]],
    ["altered mark table", ["ALTER TABLE session_lifetime_mark ADD COLUMN slug TEXT"]],
  ]
  for (const [label, statements] of cases) {
    const g = prepared()
    try {
      for (const statement of statements) g.db.exec(statement)
      const damaged = schemaSnapshot(g)
      expect(inspectSessionMarkSchema(g.connection), label).toBe("defective")
      // Marks are not trusted, a key is not created and nothing is written while the Store is defective.
      expect(ensureSessionFingerprintKey(g.connection), label).toEqual({ status: "off", reason: "schema-unavailable" })
      expect(writeSessionMarks(g.connection, [ledgerMark(record(g), "author")]), label).toEqual({ status: "skipped", reason: "schema-unavailable" })
      if (label !== "missing mark table") expect(count(g), label).toBe(0)
      const generation = (g.db.query("PRAGMA schema_version").get() as { schema_version: number }).schema_version
      expect(installSessionMarkSchema(g.connection), label).toBe("defective")
      expect(schemaSnapshot(g), label).toEqual(damaged) // Left exactly as found.
      expect((g.db.query("PRAGMA schema_version").get() as { schema_version: number }).schema_version, label).toBe(generation) // No DDL ran, not even one that was undone.
    } finally { g.close() }
  }
})

test("a connection that already judged the schema intact notices another connection damaging or repairing it", () => {
  const f = prepared()
  const other = open(f.path)
  try {
    select(f, "A")
    const seq = record(f)
    expect(writeSessionMarks(f.connection, [ledgerMark(seq, "author")])).toEqual({ status: "written", count: 1 }) // The verdict "intact" is now cached.
    other.db.exec("DROP TRIGGER session_lifetime_mark_focus_insert")
    expect(txWrite(f, [focusMark("A")])).toEqual({ status: "skipped", reason: "schema-unavailable" })
    expect(readSessionMark(f.connection, "ledger", seq, "author")).toEqual({ status: "absent" }) // Nothing is trusted while the Store is defective.
    expect(installSessionMarkSchema(other.connection)).toBe("defective") // Install never repairs it.
    expect(txWrite(f, [focusMark("A")])).toEqual({ status: "skipped", reason: "schema-unavailable" })
    other.db.exec(SESSION_MARK_DEFINITIONS.find(definition => definition.name === "session_lifetime_mark_focus_insert")!.sql) // Repair by someone who owns the Store.
    expect(txWrite(f, [focusMark("A")])).toEqual({ status: "written", count: 1 })
    expect(installSessionMarkSchema(other.connection)).toBe("intact")
  } finally { other.db.close(true); f.close() }
})

test("a missing focus trigger is never recreated by install and no mark is purged: the marks, including the ones the trigger would have made untrustworthy, stay as found", () => {
  const f = prepared()
  try {
    select(f, "A")
    select(f, "B")
    const seq = record(f)
    expect(txWrite(f, [focusMark("A")])).toEqual({ status: "written", count: 1 })
    expect(txWrite(f, [focusMark("B", 3)])).toEqual({ status: "written", count: 1 })
    expect(writeSessionMarks(f.connection, [ledgerMark(seq, "author")])).toEqual({ status: "written", count: 1 })
    f.db.exec("DROP TRIGGER session_lifetime_mark_focus_update")
    f.store.select("A", undefined) // An unseen selection change: with no trigger, A's stale mark survives it.
    expect(count(f, "subject='focus'")).toBe(2)
    const before = [marks(f), schemaSnapshot(f)]
    expect(installSessionMarkSchema(f.connection)).toBe("defective")
    expect([marks(f), schemaSnapshot(f)]).toEqual(before) // Nothing recreated, nothing deleted. Absence of trust is the verdict, not a purge.
    expect(count(f, "subject='focus'")).toBe(2)
  } finally { f.close() }
})

test("the key is created once in its own transaction, shared across connections, and never nested, repaired or exposed", () => {
  const f = prepared()
  try {
    expect(count(f)).toBe(0)
    const first = ensureSessionFingerprintKey(f.connection)
    if (first.status !== "ready") throw new Error("key unavailable: " + first.reason)
    expect(first.key.length).toBe(32)
    expect(first.keyId.length).toBe(8)
    expect(hex(first.keyId)).toBe(hex(sessionKeyId(first.key)))
    expect(f.db.inTransaction).toBe(false)
    // Another connection to the same file reads the same key and creates nothing.
    const other = open(f.path)
    try {
      const second = ensureSessionFingerprintKey(other.connection)
      if (second.status !== "ready") throw new Error("key unavailable")
      expect(hex(second.key)).toBe(hex(first.key))
    } finally { other.db.close(true) }
    expect(f.db.query("SELECT count(*) AS n FROM session_fingerprint_key").get()).toEqual({ n: 1 })
    // The caller owns what it is given: zeroing it cannot change the stored key.
    const stored = hex(first.key)
    first.key.fill(0)
    const again = ensureSessionFingerprintKey(f.connection)
    expect(again.status === "ready" && hex(again.key)).toBe(stored)
    // Never nested: inside another Store transaction nothing is written and the caller's transaction is untouched.
    const g = prepared()
    try {
      g.db.exec("BEGIN IMMEDIATE")
      expect(ensureSessionFingerprintKey(g.connection)).toEqual({ status: "off", reason: "in-transaction" })
      expect(g.db.inTransaction).toBe(true)
      g.db.exec("ROLLBACK")
      expect(g.db.query("SELECT count(*) AS n FROM session_fingerprint_key").get()).toEqual({ n: 0 })
    } finally { g.close() }
    // A stored row whose key_id is not the HMAC of its key is never trusted or replaced: marks stay incomparable, not different.
    f.db.exec("UPDATE session_fingerprint_key SET key_id=x'0000000000000000'")
    expect(ensureSessionFingerprintKey(f.connection)).toEqual({ status: "off", reason: "key-invalid" })
    expect(f.db.query("SELECT hex(key_id) AS k FROM session_fingerprint_key").get()).toEqual({ k: "0000000000000000" })
  } finally { f.close() }
})

test("a busy database turns fingerprints off for the process without throwing or leaving a transaction, then succeeds", () => {
  const f = prepared()
  const other = open(f.path)
  try {
    f.db.exec("PRAGMA busy_timeout=30")
    other.db.exec("BEGIN IMMEDIATE")
    expect(ensureSessionFingerprintKey(f.connection)).toEqual({ status: "off", reason: "busy" })
    expect(f.db.inTransaction).toBe(false)
    other.db.exec("ROLLBACK")
    expect(ensureSessionFingerprintKey(f.connection).status).toBe("ready")
  } finally { other.db.close(true); f.close() }
})

test("processes racing to create the key agree on one key", async () => {
  const f = prepared()
  try {
    const go = join(f.dir!, "go")
    const workers = Array.from({ length: 6 }, () => Bun.spawn([process.execPath, join(import.meta.dir, "helpers", "session-key-race-worker.ts"), f.path, go], { stdout: "pipe", stderr: "pipe" }))
    await Bun.sleep(300) // Let every worker open the file and start polling for the go-file.
    writeFileSync(go, "")
    const outcomes = await Promise.all(workers.map(async worker => {
      const [stdout, stderr] = await Promise.all([new Response(worker.stdout).text(), new Response(worker.stderr).text(), worker.exited])
      expect(stderr).toBe("")
      return JSON.parse(stdout.trim()) as { status: string; consistent?: boolean; same?: string; reason?: string }
    }))
    expect(outcomes.every(o => o.status === "ready" && o.consistent === true)).toBe(true)
    expect(new Set(outcomes.map(o => o.same)).size).toBe(1)
    expect(f.db.query("SELECT count(*) AS n FROM session_fingerprint_key").get()).toEqual({ n: 1 })
  } finally { f.close() }
}, 30000)

test("every F3a record role is written with the F1 field names and read back exactly, with ledger_hw on Plan and focus marks only; a stored mark is never replaced", () => {
  const f = prepared()
  try {
    for (let i = 0; i < 4; i++) record(f, "A")
    const seq = record(f, "A") // The ledger now holds five rows.
    const action = f.store.create("Synthetic plan", "goal", actor("S"))
    const batch = [
      ledgerMark(seq, "author", { basis: "implicit" }),
      ledgerMark(seq, "selection", { sessionId: "S", fp: bytes(3) }),
      ledgerMark(seq, "ref:origin", { sessionId: "B", fp: bytes(4) }),
    ]
    expect(writeSessionMarks(f.connection, batch)).toEqual({ status: "written", count: 3 })
    // A Plan revision and a selection are saved and marked in one write transaction; each mark takes the Store's highest seq at that point.
    f.db.exec("BEGIN IMMEDIATE")
    f.db.prepare("INSERT INTO plans(action_id,revision,data) VALUES(?,1,?)").run(action.id, JSON.stringify({ revision: 1, nodes: NODES, saved_by: actor("S") }))
    f.db.prepare("INSERT INTO focus(session_id,data) VALUES('S',?) ON CONFLICT(session_id) DO UPDATE SET data=excluded.data").run(JSON.stringify({ action_id: action.id }))
    expect(writeSessionMarks(f.connection, [planMark(planMarkSubjectId(action.id, 1)), focusMark("S", 8)])).toEqual({ status: "written", count: 2 })
    f.db.exec("COMMIT")
    record(f, "B") // Later ledger rows never move a stored high-water.
    for (const expected of batch) {
      const read = readSessionMark(f.connection, "ledger", seq, expected.role)
      expect(read.status === "present" && { ...read.mark, fp: hex(read.mark.fp), keyId: hex(read.mark.keyId) }).toEqual({ ...expected, ledgerHw: null, fp: hex(expected.fp), keyId: hex(expected.keyId) })
    }
    const plan = readSessionMark(f.connection, "plan", planMarkSubjectId(action.id, 1), "author")
    const focus = readSessionMark(f.connection, "focus", "S", "author")
    expect(plan.status === "present" && plan.mark.ledgerHw).toBe(seq)
    expect(focus.status === "present" && focus.mark.ledgerHw).toBe(seq)
    expect(rows(f, "SELECT subject, ledger_hw FROM session_lifetime_mark ORDER BY subject, subject_id, role").map(r => `${r.subject}:${r.ledger_hw}`)).toEqual([`focus:${seq}`, "ledger:null", "ledger:null", "ledger:null", `plan:${seq}`])
    // The ledger seq stays an INTEGER and the focus identifier stays TEXT: the column has no affinity that would coerce either.
    expect(rows(f, "SELECT subject, typeof(subject_id) AS t, typeof(ledger_hw) AS h FROM session_lifetime_mark GROUP BY subject ORDER BY subject")).toEqual([
      { subject: "focus", t: "text", h: "integer" }, { subject: "ledger", t: "integer", h: "null" }, { subject: "plan", t: "text", h: "integer" },
    ])
    // Immutable: the same key again is refused and nothing is overwritten, even in a batch that also had a new mark.
    const before = rows(f, "SELECT hex(fp) AS fp FROM session_lifetime_mark ORDER BY subject,subject_id,role")
    expect(writeSessionMarks(f.connection, [ledgerMark(seq, "author", { fp: bytes(99) })])).toEqual({ status: "skipped", reason: "constraint" })
    expect(writeSessionMarks(f.connection, [ledgerMark(seq, "ref:other"), ledgerMark(seq, "author", { fp: bytes(98) })])).toEqual({ status: "skipped", reason: "constraint" })
    expect(rows(f, "SELECT hex(fp) AS fp FROM session_lifetime_mark ORDER BY subject,subject_id,role")).toEqual(before)
    expect(f.db.inTransaction).toBe(false)
  } finally { f.close() }
})

test("ledger_hw is the Store's highest ledger seq read in the writing transaction: empty ledger, serialized writers, and per save", () => {
  const f = prepared()
  const other = open(f.path)
  try {
    const action = f.store.create("Hw", "goal", actor("S"))
    const savePlan = (revision: number, fill: number) => {
      f.db.prepare("INSERT INTO plans(action_id,revision,data) VALUES(?,?,?)").run(action.id, revision, JSON.stringify({ revision, nodes: NODES, saved_by: actor("S") }))
      return writeSessionMarks(f.connection, [planMark(planMarkSubjectId(action.id, revision), fill)])
    }
    const hwOf = (revision: number) => { const r = readSessionMark(f.connection, "plan", planMarkSubjectId(action.id, revision), "author"); return r.status === "present" ? r.mark.ledgerHw : r.status }
    // An empty ledger gives 0, not null.
    f.db.exec("BEGIN IMMEDIATE"); expect(savePlan(1, 1)).toEqual({ status: "written", count: 1 }); f.db.exec("COMMIT")
    expect(hwOf(1)).toBe(0)
    record(f, "A"); record(f, "A")
    // Serialized: while this write transaction is open no other writer can add a ledger row, so the value read cannot be overtaken (E5).
    f.db.exec("BEGIN IMMEDIATE")
    other.db.exec("PRAGMA busy_timeout=30")
    expect(sqliteCode(() => other.store.observe(actor("B"), undefined, { phase: "peer" }))).toBe("SQLITE_BUSY")
    expect(savePlan(2, 2)).toEqual({ status: "written", count: 1 })
    f.db.exec("COMMIT")
    expect(hwOf(2)).toBe(2)
    other.store.observe(actor("B"), undefined, { phase: "peer" }) // The peer's row is seq 3: after the save at 2, before the next.
    f.db.exec("BEGIN IMMEDIATE"); expect(savePlan(3, 3)).toEqual({ status: "written", count: 1 }); f.db.exec("COMMIT")
    expect([hwOf(1), hwOf(2), hwOf(3)]).toEqual([0, 2, 3])
    // A rolled-back save leaves no mark and no trace of its high-water.
    f.db.exec("BEGIN IMMEDIATE"); expect(savePlan(4, 4)).toEqual({ status: "written", count: 1 }); f.db.exec("ROLLBACK")
    expect(hwOf(4)).toBe("absent")
  } finally { other.db.close(true); f.close() }
})

test("a Plan or focus mark outside a write transaction is refused without a statement, and a caller can never supply ledger_hw", () => {
  const f = prepared()
  try {
    const action = f.store.create("Tx", "goal", actor("S"))
    f.store.savePlan(action.id, 0, NODES, actor("S"))
    const statements: string[] = []
    const watched: SQL = { get inTransaction() { return f.connection.inTransaction }, exec: s => { statements.push(s); return f.connection.exec(s) }, prepare: s => { statements.push(s); return f.connection.prepare(s) } }
    const plan = planMark(planMarkSubjectId(action.id, 1))
    expect(writeSessionMarks(watched, [plan])).toEqual({ status: "skipped", reason: "not-in-transaction" })
    expect(writeSessionMarks(watched, [focusMark("S")])).toEqual({ status: "skipped", reason: "not-in-transaction" })
    expect(writeSessionMarks(watched, [ledgerMark(record(f), "author"), plan])).toEqual({ status: "skipped", reason: "not-in-transaction" }) // A group with one such mark is not partly written.
    expect(statements).toEqual([])
    expect(count(f)).toBe(0)
    // The ledger seq places a ledger mark exactly, so it needs no transaction.
    expect(writeSessionMarks(f.connection, [ledgerMark(record(f), "author")])).toEqual({ status: "written", count: 1 })
    // A supplied or copied high-water is not the Store's: the mark is refused, whatever the value.
    f.db.exec("BEGIN IMMEDIATE")
    for (const supplied of [0, 5, null, 1.5, -1, "5"]) expect(writeSessionMarks(f.connection, [{ ...plan, ledgerHw: supplied } as unknown as SessionMarkInput]), String(supplied)).toEqual({ status: "skipped", reason: "invalid-mark" })
    expect(writeSessionMarks(f.connection, [{ ...ledgerMark(1, "author"), ledgerHw: null } as unknown as SessionMarkInput])).toEqual({ status: "skipped", reason: "invalid-mark" })
    expect(writeSessionMarks(f.connection, [plan])).toEqual({ status: "written", count: 1 })
    f.db.exec("COMMIT")
  } finally { f.close() }
})

test("the F3b reported-child mark is not written here, but the table keeps its role so that F3b needs no table rebuild", () => {
  const f = prepared()
  try {
    const seq = record(f)
    expect(writeSessionMarks(f.connection, [ledgerMark(seq, "reported-child", { fp: bytes(5) })])).toEqual({ status: "skipped", reason: "invalid-mark" })
    expect(count(f)).toBe(0)
    expect(f.db.prepare("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('ledger',?,'reported-child',NULL,?,?,'direct',NULL,NULL)").run(seq, bytes(5), KEY_ID)).toBeDefined()
    const stored = readSessionMark(f.connection, "ledger", seq, "reported-child")
    expect(stored.status === "present" && { role: stored.mark.role, sessionId: stored.mark.sessionId, ledgerHw: stored.mark.ledgerHw }).toEqual({ role: "reported-child", sessionId: null, ledgerHw: null })
  } finally { f.close() }
})

test("invalid marks are refused before any statement runs, and the table refuses what the helper would", () => {
  const f = prepared()
  try {
    const seq = record(f)
    const statements: string[] = []
    const watched: SQL = { get inTransaction() { return f.connection.inTransaction }, exec: s => { statements.push(s); return f.connection.exec(s) }, prepare: s => { statements.push(s); return f.connection.prepare(s) } }
    const good = ledgerMark(seq, "author")
    const invalid: Array<[string, SessionMarkInput]> = [
      ["seq 0", { ...good, subjectId: 0 }], ["seq 1.5", { ...good, subjectId: 1.5 }], ["unsafe seq", { ...good, subjectId: 2 ** 53 }], ["text seq", { ...good, subjectId: "1" }],
      ["short fp", { ...good, fp: bytes(1, 31) }], ["long key id", { ...good, keyId: bytes(1, 9) }], ["fp as text", { ...good, fp: "x".repeat(32) as unknown as Uint8Array }],
      ["author without basis", { ...good, basis: null }], ["author without session", { ...good, sessionId: null }], ["bad session id", { ...good, sessionId: "bad id" }],
      ["unknown basis", { ...good, basis: "maybe" as never }], ["unknown kind", { ...good, kind: "derived" as never }], ["unknown subject", { ...good, subject: "action" as never }],
      ["selection direct", ledgerMark(seq, "selection", { kind: "direct" }) ], ["selection with basis", ledgerMark(seq, "selection", { basis: "explicit" })],
      ["reference direct", ledgerMark(seq, "ref:origin", { kind: "direct" })], ["reference with odd field", ledgerMark(seq, "ref:a b")], ["reference with empty field", ledgerMark(seq, "ref:")],
      ["reported-child (F3b)", ledgerMark(seq, "reported-child")], ["reported-child with session", ledgerMark(seq, "reported-child", { sessionId: "B" })],
      ["unknown role", ledgerMark(seq, "origin")], ["plan copied", { ...planMark("1:x"), kind: "copied" }], ["plan unparsable", planMark("plan")], ["plan with basis", { ...planMark("1:x"), basis: "explicit" }],
      ["focus other session", { ...focusMark("A"), sessionId: "B" }], ["focus with basis", { ...focusMark("A"), basis: "explicit" }], ["focus selection role", { ...focusMark("A"), role: "selection" }],
    ]
    for (const [label, mark] of invalid) expect(writeSessionMarks(watched, [mark]), label).toEqual({ status: "skipped", reason: "invalid-mark" })
    expect(writeSessionMarks(watched, [])).toEqual({ status: "skipped", reason: "invalid-mark" })
    expect(writeSessionMarks(watched, [good, good])).toEqual({ status: "skipped", reason: "invalid-mark" }) // The same key twice in one call.
    expect(writeSessionMarks(watched, Array.from({ length: 9 }, (_, i) => ledgerMark(seq, `ref:f${i}`)))).toEqual({ status: "skipped", reason: "invalid-mark" })
    expect(statements).toEqual([]) // No statement of any kind ran for an invalid mark: nothing to roll back.
    expect(count(f)).toBe(0)
    // Defense in depth: a direct INSERT by any other writer cannot create a mark the helper would refuse.
    const insert = (subject: string, subjectId: unknown, role: string, sessionId: string | null, fp: Uint8Array, keyId: Uint8Array, kind: string, basis: string | null, hw: unknown = subject === "ledger" ? null : 0) =>
      sqliteCode(() => f.db.prepare("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES(?,?,?,?,?,?,?,?,?)").run(subject, subjectId as never, role, sessionId, fp, keyId, kind, basis, hw as never))
    expect(insert("ledger", 5, "author", "A", bytes(1), KEY_ID, "direct", "explicit")).toBeUndefined() // Controls: a valid row of each subject is accepted.
    expect(insert("plan", "1:x", "author", "A", bytes(1), KEY_ID, "direct", null, 0)).toBeUndefined()
    expect(insert("focus", "A", "author", "A", bytes(1), KEY_ID, "direct", null, 9007199254740991)).toBeUndefined()
    for (const [label, code] of [
      ["text seq", insert("ledger", "6", "author", "A", bytes(1), KEY_ID, "direct", "explicit")],
      ["fp length", insert("ledger", 6, "author", "A", bytes(1, 16), KEY_ID, "direct", "explicit")],
      ["author without basis", insert("ledger", 6, "author", "A", bytes(1), KEY_ID, "direct", null)],
      ["selection direct", insert("ledger", 6, "selection", "A", bytes(1), KEY_ID, "direct", null)],
      ["reported-child with session", insert("ledger", 6, "reported-child", "A", bytes(1), KEY_ID, "direct", null)],
      ["reference field", insert("ledger", 6, "ref:a b", "A", bytes(1), KEY_ID, "copied", null)],
      ["focus mismatch", insert("focus", "B", "author", "C", bytes(1), KEY_ID, "direct", null, 0)],
      ["plan role", insert("plan", "2:x", "selection", "A", bytes(1), KEY_ID, "direct", null, 0)],
      ["unknown subject", insert("action", "x", "author", "A", bytes(1), KEY_ID, "direct", null)],
      ["session id too long", insert("focus", "A".repeat(121), "author", "A".repeat(121), bytes(1), KEY_ID, "direct", null, 0)],
      ["ledger mark with a high-water", insert("ledger", 7, "author", "A", bytes(1), KEY_ID, "direct", "explicit", 3)],
      ["plan without a high-water", insert("plan", "3:x", "author", "A", bytes(1), KEY_ID, "direct", null, null)],
      ["focus without a high-water", insert("focus", "D", "author", "D", bytes(1), KEY_ID, "direct", null, null)],
      ["negative high-water", insert("plan", "4:x", "author", "A", bytes(1), KEY_ID, "direct", null, -1)],
      ["fractional high-water", insert("plan", "5:x", "author", "A", bytes(1), KEY_ID, "direct", null, 1.5)],
      ["text high-water", insert("plan", "6:x", "author", "A", bytes(1), KEY_ID, "direct", null, "high")],
      ["unsafe high-water", insert("plan", "7:x", "author", "A", bytes(1), KEY_ID, "direct", null, 2 ** 63 - 1025)],
    ] as const) expect(code, label).toMatch(/^SQLITE_CONSTRAINT/)
  } finally { f.close() }
})

test("a mark describes a subject that exists: no mark for a missing row, a missing Plan revision or a cleared selection", () => {
  const f = prepared()
  try {
    const seq = record(f)
    const action = f.store.create("Plan holder", "goal", actor("S"))
    f.store.savePlan(action.id, 0, NODES, actor("S"))
    const plan = (revision: number, id = action.id) => planMark(planMarkSubjectId(id, revision), 1)
    expect(writeSessionMarks(f.connection, [ledgerMark(seq + 1, "author")])).toEqual({ status: "skipped", reason: "subject-missing" })
    expect(txWrite(f, [plan(2)])).toEqual({ status: "skipped", reason: "subject-missing" })
    expect(txWrite(f, [plan(1, "other-action")])).toEqual({ status: "skipped", reason: "subject-missing" })
    expect(txWrite(f, [focusMark("nobody")])).toEqual({ status: "skipped", reason: "subject-missing" })
    f.store.select("S", undefined) // Clearing the selection leaves a row whose data is `null` and no mark (rule 3.3).
    expect(txWrite(f, [focusMark("S")])).toEqual({ status: "skipped", reason: "subject-missing" })
    // A group stands or falls together: one missing subject leaves no half-written record behind.
    expect(writeSessionMarks(f.connection, [ledgerMark(seq, "author"), ledgerMark(seq + 5, "ref:origin")])).toEqual({ status: "skipped", reason: "subject-missing" })
    expect(count(f)).toBe(0)
    expect(txWrite(f, [plan(1)])).toEqual({ status: "written", count: 1 }) // Control: the existing revision is accepted.
    expect(planMarkSubjectId("a:1", 2)).toBe("2:a:1") // Injective even though an Action ID may contain ":".
    expect(() => planMarkSubjectId("a", 0)).toThrow()
  } finally { f.close() }
})

test("marks live and die with the record's own transaction; an optional mark failure keeps the record", () => {
  const f = prepared()
  try {
    // The mark is keyed by the rowid its own INSERT reported, taken before any other insert, not looked up afterwards.
    const insertRecord = (id: string) => f.db.prepare("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,NULL,'A','claim',?)").run(id, JSON.stringify({ id, session_id: "A", kind: "claim", data: {} })) as { lastInsertRowid: number | bigint }
    const rowid = (r: { lastInsertRowid: number | bigint }) => Number(r.lastInsertRowid)
    f.db.exec("BEGIN IMMEDIATE")
    const kept = rowid(insertRecord("kept"))
    expect(writeSessionMarks(f.connection, [ledgerMark(kept, "author")])).toEqual({ status: "written", count: 1 })
    // A failed tracking statement keeps the record and the marks written before it in the same transaction.
    expect(writeSessionMarks(f.connection, [ledgerMark(kept, "author", { fp: bytes(9) })])).toEqual({ status: "skipped", reason: "constraint" })
    expect(f.db.inTransaction).toBe(true)
    f.db.exec("COMMIT")
    expect(count(f)).toBe(1)
    expect(rows(f, "SELECT id FROM ledger WHERE seq=?", kept)).toEqual([{ id: "kept" }])
    // A rolled-back write takes the record and its marks away together.
    f.db.exec("BEGIN IMMEDIATE")
    const lost = rowid(insertRecord("lost"))
    expect(writeSessionMarks(f.connection, [ledgerMark(lost, "author")])).toEqual({ status: "written", count: 1 })
    f.db.exec("ROLLBACK")
    expect(count(f, `subject_id=${lost}`)).toBe(0)
    expect(rows(f, "SELECT id FROM ledger WHERE id='lost'")).toEqual([])
    // The same helper works in autocommit, in its own transaction, and leaves no open transaction behind.
    const solo = rowid(insertRecord("solo"))
    expect(writeSessionMarks(f.connection, [ledgerMark(solo, "author")])).toEqual({ status: "written", count: 1 })
    expect(f.db.inTransaction).toBe(false)
    // Another writer's marks at the same time: each record keeps the seq of its own insert.
    const other = open(f.path)
    try {
      const mine = rowid(insertRecord("mine"))
      const theirs = Number((other.db.prepare("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES('theirs',NULL,'B','claim','{}')").run() as { lastInsertRowid: number | bigint }).lastInsertRowid)
      expect(theirs).toBe(mine + 1)
      expect(writeSessionMarks(other.connection, [ledgerMark(theirs, "author", { sessionId: "B" })])).toEqual({ status: "written", count: 1 })
      expect(writeSessionMarks(f.connection, [ledgerMark(mine, "author")])).toEqual({ status: "written", count: 1 })
      expect(rows(f, "SELECT subject_id AS seq, session_id FROM session_lifetime_mark WHERE subject_id>=? ORDER BY subject_id", mine)).toEqual([{ seq: mine, session_id: "A" }, { seq: theirs, session_id: "B" }])
    } finally { other.db.close(true) }
  } finally { f.close() }
})

test("mandatory SQLite failures are rethrown, optional ones are not: full, busy, I/O, corruption, read-only and unknown", () => {
  // Real disk-full: a mark that needs a new page after the file may not grow must fail the whole write, never be skipped.
  const f = prepared()
  try {
    for (let i = 0; i < 400; i++) record(f)
    f.db.exec("PRAGMA max_page_count=" + (f.db.query("PRAGMA page_count").get() as { page_count: number }).page_count)
    const seqs = rows(f, "SELECT seq FROM ledger ORDER BY seq").map(r => r.seq as number)
    f.db.exec("BEGIN IMMEDIATE")
    const attempts: string[] = []
    let failure: string | undefined
    for (const seq of seqs) {
      try { attempts.push(writeSessionMarks(f.connection, [ledgerMark(seq, "author")]).status) } catch (error) { failure = (error as { code?: string }).code; break }
    }
    expect(failure).toBe("SQLITE_FULL")
    expect(attempts.every(status => status === "written")).toBe(true)
    // SQLite abandoned the transaction as it does without tracking, so no half of the write remains.
    if (f.db.inTransaction) f.db.exec("ROLLBACK")
    expect(count(f)).toBe(0)
  } finally { f.close() }
  // Real busy: another writer holds the lock, so the mark insert is a mandatory failure and no savepoint stays open.
  const g = prepared()
  const other = open(g.path)
  try {
    const seq = record(g)
    g.db.exec("PRAGMA busy_timeout=30")
    other.db.exec("BEGIN IMMEDIATE")
    expect(sqliteCode(() => writeSessionMarks(g.connection, [ledgerMark(seq, "author")]))).toBe("SQLITE_BUSY")
    expect(g.db.inTransaction).toBe(false)
    other.db.exec("ROLLBACK")
    expect(writeSessionMarks(g.connection, [ledgerMark(seq, "author")])).toEqual({ status: "written", count: 1 })
  } finally { other.db.close(true); g.close() }
  // External failures that cannot be produced on demand are injected at the mark INSERT only.
  const h = prepared()
  try {
    const seq = record(h)
    const failing = (error: unknown): SQL => ({ get inTransaction() { return h.connection.inTransaction }, exec: s => h.connection.exec(s),
      prepare: s => s.startsWith("INSERT INTO session_lifetime_mark") ? { get: () => undefined, all: () => [], run: () => { throw error } } : h.connection.prepare(s) })
    const sqliteError = (code: string, errno: number) => Object.assign(new Error("injected"), { code, errno })
    for (const [code, errno] of [["SQLITE_IOERR", 10], ["SQLITE_IOERR_WRITE", 778], ["SQLITE_CORRUPT", 11], ["SQLITE_READONLY", 8], ["SQLITE_NOTADB", 26], ["SQLITE_CANTOPEN", 14], ["SQLITE_LOCKED", 6]] as const) {
      expect(sqliteCode(() => writeSessionMarks(failing(sqliteError(code, errno)), [ledgerMark(seq, "author")])), code).toBe(code)
      expect(h.db.inTransaction, code).toBe(false) // The savepoint is released even though the failure is reported.
    }
    expect(sqliteCode(() => writeSessionMarks(failing(new RangeError("unexpected")), [ledgerMark(seq, "author")]))).toBe("non-sqlite")
    // The optional classes: constraint (any extended code), a changed schema and a bind failure.
    expect(writeSessionMarks(failing(sqliteError("SQLITE_CONSTRAINT_UNIQUE", 2067)), [ledgerMark(seq, "author")])).toEqual({ status: "skipped", reason: "constraint" })
    expect(writeSessionMarks(failing(sqliteError("SQLITE_ERROR", 1)), [ledgerMark(seq, "author")])).toEqual({ status: "skipped", reason: "schema-unavailable" })
    expect(writeSessionMarks(failing(new TypeError("Binding expected a string")), [ledgerMark(seq, "author")])).toEqual({ status: "skipped", reason: "bind" })
    expect(count(h)).toBe(0)
  } finally { h.close() }
})

// ---- focus invalidation (rule 3.3): triggers fire for every writer ----------------------------------------------------------------------------

/** What each focus-writing statement does to the focus marks of A and B. The statements are the shapes any Loom version or tool could issue. */
const FOCUS_WRITES: Array<{ label: string; sql: string; params?: unknown[]; gone: string[] }> = [
  { label: "current writer upsert (update path)", sql: "INSERT INTO focus(session_id,data) VALUES(?,?) ON CONFLICT(session_id) DO UPDATE SET data=excluded.data", params: ["A", '{"action_id":"x"}'], gone: ["A"] },
  { label: "identical re-selection", sql: "INSERT INTO focus(session_id,data) VALUES(?,?) ON CONFLICT(session_id) DO UPDATE SET data=excluded.data", params: ["A", "SAME"], gone: ["A"] },
  { label: "clear selection (data is null)", sql: "INSERT INTO focus(session_id,data) VALUES(?,?) ON CONFLICT(session_id) DO UPDATE SET data=excluded.data", params: ["A", "null"], gone: ["A"] },
  { label: "INSERT OR REPLACE", sql: "INSERT OR REPLACE INTO focus(session_id,data) VALUES(?,?)", params: ["A", '{"action_id":"y"}'], gone: ["A"] },
  { label: "REPLACE INTO", sql: "REPLACE INTO focus(session_id,data) VALUES(?,?)", params: ["A", '{"action_id":"z"}'], gone: ["A"] },
  { label: "UPDATE data", sql: "UPDATE focus SET data=? WHERE session_id=?", params: ["{}", "A"], gone: ["A"] },
  { label: "UPDATE with the identical value", sql: "UPDATE focus SET data=data WHERE session_id=?", params: ["A"], gone: ["A"] },
  { label: "UPDATE of the key", sql: "UPDATE focus SET session_id=? WHERE session_id=?", params: ["C", "A"], gone: ["A"] },
  { label: "UPDATE of every row", sql: "UPDATE focus SET data=data", gone: ["A", "B"] },
  { label: "DELETE one", sql: "DELETE FROM focus WHERE session_id=?", params: ["A"], gone: ["A"] },
  { label: "DELETE all", sql: "DELETE FROM focus", gone: ["A", "B"] },
  { label: "INSERT OR IGNORE that ignores", sql: "INSERT OR IGNORE INTO focus(session_id,data) VALUES(?,?)", params: ["A", "{}"], gone: [] },
  { label: "ON CONFLICT DO NOTHING", sql: "INSERT INTO focus(session_id,data) VALUES(?,?) ON CONFLICT(session_id) DO NOTHING", params: ["A", "{}"], gone: [] },
  { label: "UPDATE that matches no row", sql: "UPDATE focus SET data=? WHERE session_id=?", params: ["{}", "nobody"], gone: [] },
  { label: "DELETE that matches no row", sql: "DELETE FROM focus WHERE session_id=?", params: ["nobody"], gone: [] },
]
for (const recursive of ["OFF", "ON"] as const) {
  test(`every statement that changes a focus row removes that Session's focus mark and nothing else (recursive_triggers ${recursive})`, () => {
    for (const write of FOCUS_WRITES) {
      const f = prepared()
      try {
        f.db.exec(`PRAGMA recursive_triggers=${recursive}`)
        select(f, "A"); select(f, "B")
        const seq = record(f)
        const action = f.store.create("Plan holder", "goal", actor("S"))
        const plan = f.store.savePlan(action.id, 0, NODES, actor("S"))
        for (const mark of [focusMark("A"), focusMark("B", 3), ledgerMark(seq, "author"), planMark(planMarkSubjectId(action.id, plan.revision))])
          expect(txWrite(f, [mark]), write.label).toEqual({ status: "written", count: 1 })
        const params = (write.params ?? []).map(p => p === "SAME" ? (f.db.query("SELECT data FROM focus WHERE session_id='A'").get() as { data: string }).data : p)
        f.db.prepare(write.sql).run(...(params as never[]))
        const remaining = rows(f, "SELECT subject_id FROM session_lifetime_mark WHERE subject='focus' ORDER BY subject_id").map(r => r.subject_id)
        expect(remaining, write.label).toEqual(["A", "B"].filter(s => !write.gone.includes(s)))
        expect(count(f, "subject<>'focus'"), write.label).toBe(2) // Ledger and Plan marks describe immutable rows and are never touched.
      } finally { f.close() }
    }
  })
}

test("the insert trigger removes a stale mark left for a Session that has no focus row, and a rolled-back focus write keeps the mark", () => {
  const f = prepared()
  try {
    select(f, "A")
    expect(txWrite(f, [focusMark("A")])).toEqual({ status: "written", count: 1 })
    // A mark with no focus row (for instance after a restore) is removed when the row is next written.
    f.db.prepare("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('focus','D','author','D',?,?,'direct',NULL,0)").run(bytes(4), KEY_ID)
    f.db.exec("INSERT INTO focus(session_id,data) VALUES('D','{}')")
    expect(count(f, "subject_id='D'")).toBe(0)
    // The trigger runs inside the writer's transaction: if that transaction rolls back, the selection and its mark are both as before.
    f.db.exec("BEGIN IMMEDIATE")
    f.db.exec("UPDATE focus SET data='{}' WHERE session_id='A'")
    expect(count(f, "subject_id='A'")).toBe(0)
    f.db.exec("ROLLBACK")
    expect(count(f, "subject_id='A'")).toBe(1)
  } finally { f.close() }
})

test("the current writer's selection and its new mark commit or fail together, and a failed mark leaves the selection applied with no mark", () => {
  const f = prepared()
  try {
    select(f, "A")
    expect(txWrite(f, [focusMark("A", 2)])).toEqual({ status: "written", count: 1 })
    const upsert = "INSERT INTO focus(session_id,data) VALUES('A',?) ON CONFLICT(session_id) DO UPDATE SET data=excluded.data"
    // One transaction: upsert (the trigger removes the old mark), then the new direct mark. Both are committed together.
    f.db.exec("BEGIN IMMEDIATE")
    f.db.prepare(upsert).run('{"action_id":"b"}')
    expect(writeSessionMarks(f.connection, [focusMark("A", 9)])).toEqual({ status: "written", count: 1 })
    f.db.exec("COMMIT")
    const stored = readSessionMark(f.connection, "focus", "A", "author")
    expect(stored.status === "present" && hex(stored.mark.fp)).toBe(hex(bytes(9)))
    expect(stored.status === "present" && stored.mark.ledgerHw).toBe(0) // No ledger rows exist yet in this Store.
    // A→B where the new mark fails: the selection still applies (normal work is preserved), and no mark describes it.
    const failing: SQL = { get inTransaction() { return f.connection.inTransaction }, exec: s => f.connection.exec(s),
      prepare: s => s.startsWith("INSERT INTO session_lifetime_mark") ? { get: () => undefined, all: () => [], run: () => { throw Object.assign(new Error("injected"), { code: "SQLITE_CONSTRAINT_CHECK", errno: 275 }) } } : f.connection.prepare(s) }
    f.db.exec("BEGIN IMMEDIATE")
    f.db.prepare(upsert).run('{"action_id":"c"}')
    expect(writeSessionMarks(failing, [focusMark("A", 10)])).toEqual({ status: "skipped", reason: "constraint" })
    f.db.exec("COMMIT")
    expect(rows(f, "SELECT data FROM focus WHERE session_id='A'")).toEqual([{ data: '{"action_id":"c"}' }])
    expect(count(f, "subject='focus'")).toBe(0)
  } finally { f.close() }
})

// ---- older and reopened writers ---------------------------------------------------------------------------------------------------------------

test("a Store carrying the private objects reopens under the current constructor with every mark, object and version preserved and still writable", () => {
  const f = prepared()
  const path = f.path
  try {
    select(f, "A")
    const seq = record(f)
    expect(txWrite(f, [focusMark("A")])).toEqual({ status: "written", count: 1 })
    expect(writeSessionMarks(f.connection, [ledgerMark(seq, "author")])).toEqual({ status: "written", count: 1 })
    const key = ensureSessionFingerprintKey(f.connection)
    if (key.status !== "ready") throw new Error("key unavailable")
    const version = f.db.query("PRAGMA user_version").get(), objects = schemaSnapshot(f), stored = marks(f), keyHash = hex(key.key)
    f.db.close(true)
    for (let reopen = 0; reopen < 2; reopen++) {
      const again = open(path)
      try {
        expect(again.db.query("PRAGMA user_version").get()).toEqual(version)
        expect(schemaSnapshot(again)).toEqual(objects) // The constructor's CREATE ... IF NOT EXISTS and classification checks add or change nothing.
        expect(marks(again)).toEqual(stored)
        expect(inspectSessionMarkSchema(again.connection)).toBe("intact")
        const reread = ensureSessionFingerprintKey(again.connection)
        expect(reread.status === "ready" && hex(reread.key)).toBe(keyHash)
      } finally { again.db.close(true) }
    }
    // A reopened current writer keeps working: records, selection (its trigger removes the focus mark) and new marks.
    const again = open(path)
    try {
      const claim = again.store.record(actor("A"), undefined, { kind: "claim", statement: "after reopen" })
      expect(claim.kind).toBe("claim")
      again.store.select("A", undefined)
      expect(count(again, "subject='focus'")).toBe(0)
      const claimSeq = (again.db.query("SELECT seq FROM ledger WHERE id=?").get(claim.id) as { seq: number }).seq
      expect(writeSessionMarks(again.connection, [ledgerMark(claimSeq, "author", { fp: bytes(12) })])).toEqual({ status: "written", count: 1 })
      expect(count(again, "subject='ledger'")).toBe(2)
    } finally { again.db.close(true) }
  } finally { rmSync(f.dir!, { recursive: true, force: true }) }
})

test("the frozen 3f08da9 writer opens and writes a Store that carries the private objects: its focus writes fire the triggers and nothing else changes", async () => {
  const { Store: Old } = await import("./fixtures/historical-3f08da9/store.js")
  const dir = mkdtempSync(join(tmpdir(), "loom-session-marks-old-"))
  const path = join(dir, "ledger.sqlite")
  const primary = { session_id: "P", agent: "primary" }
  try {
    // A version-1 Store written by the old Store, then prepared by the current code, then reopened by the old Store again.
    let db = new Database(path)
    const old = new Old(db)
    const action = old.create("Legacy", "Stored only", primary)
    old.savePlan(action.id, 0, [{ id: "work", kind: "task", title: "Work" }])
    const legacy = old.observe(primary, undefined, { phase: "legacy" })
    const seq = (db.query("SELECT seq FROM ledger WHERE id=?").get(legacy.id) as { seq: number }).seq
    expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 1 })
    const connection = sqliteConnection(db)
    expect(installSessionMarkSchema(connection)).toBe("intact")
    db.exec("BEGIN IMMEDIATE")
    expect(writeSessionMarks(connection, [focusMark("P")])).toEqual({ status: "written", count: 1 })
    db.exec("COMMIT")
    expect(writeSessionMarks(connection, [ledgerMark(seq, "author", { sessionId: "P" })])).toEqual({ status: "written", count: 1 })
    db.close(true)
    db = new Database(path)
    const reopened = new Old(db)
    expect(db.query("PRAGMA user_version").get()).toEqual({ user_version: 1 }) // No version change by either writer.
    expect(reopened.select("P", { action_id: action.id })).toBeUndefined() // The old writer's own focus write.
    const view = (sql: string) => db.query(sql).all() as Record<string, unknown>[]
    expect(view("SELECT subject,subject_id FROM session_lifetime_mark")).toEqual([{ subject: "ledger", subject_id: seq }]) // Focus mark gone, ledger mark intact.
    reopened.observe(primary, undefined, { phase: "legacy-after" }) // Ordinary old writes are unaffected.
    reopened.create("Second", "goal", primary) // Creates an Action and writes focus through the old create path.
    expect(inspectSessionMarkSchema(sqliteConnection(db))).toBe("intact")
    db.close(true)
    // Back to the current code: version 2 is applied as before, and the marks survive.
    const current = open(path)
    try {
      expect(current.db.query("PRAGMA user_version").get()).toEqual({ user_version: 2 })
      expect(marks(current).map(m => `${m.subject}:${m.subject_id}`)).toEqual([`ledger:${seq}`])
      expect(inspectSessionMarkSchema(current.connection)).toBe("intact")
    } finally { current.db.close(true) }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test("installing the private objects on one connection makes another connection's classification admission lapse; it revalidates without error", () => {
  // Any DDL changes SQLite's schema generation. A running writer that already admitted the semantic classification must revalidate it
  // before a bounded-budget read can trust it again (classificationAdmitted), which the wiring slice must expect once per upgrade.
  const f = open()
  const other = open(f.path)
  try {
    expect(classificationAdmitted(f.connection)).toBe(true)
    expect(installSessionMarkSchema(other.connection)).toBe("intact")
    expect(classificationAdmitted(f.connection)).toBe(false)
    expect(() => assertClassification(f.connection)).not.toThrow() // The new objects are not classification objects: revalidation passes.
    expect(classificationAdmitted(f.connection)).toBe(true)
    expect(f.store.record(actor("A"), undefined, { kind: "claim", statement: "still writable" }).kind).toBe("claim")
  } finally { other.db.close(true); f.close() }
})

test("the frozen 3f08da9 writer that is already open when the private objects are installed keeps writing, and its focus writes fire the triggers", async () => {
  const { Store: Old } = await import("./fixtures/historical-3f08da9/store.js")
  const dir = mkdtempSync(join(tmpdir(), "loom-session-marks-across-"))
  const path = join(dir, "ledger.sqlite")
  const primary = { session_id: "P", agent: "primary" }
  const peer = { session_id: "Q", agent: "peer" }
  try {
    const oldDb = new Database(path)
    const old = new Old(oldDb) // Constructed before the change: its statements and schema view predate the private objects.
    const action = old.create("Legacy", "Stored only", primary)
    old.select("Q", { action_id: action.id })
    const first = old.observe(primary, undefined, { phase: "before" })
    // A second connection (another process in production) installs and uses the private objects while the old writer stays open.
    const writer = new Database(path)
    const connection = sqliteConnection(writer)
    const generation = (writer.query("PRAGMA schema_version").get() as { schema_version: number }).schema_version
    expect(installSessionMarkSchema(connection)).toBe("intact")
    expect((writer.query("PRAGMA schema_version").get() as { schema_version: number }).schema_version).toBeGreaterThan(generation)
    const seq = (writer.query("SELECT seq FROM ledger WHERE id=?").get(first.id) as { seq: number }).seq
    writer.exec("BEGIN IMMEDIATE")
    expect(writeSessionMarks(connection, [focusMark("P"), focusMark("Q", 3)])).toEqual({ status: "written", count: 2 })
    writer.exec("COMMIT")
    expect(writeSessionMarks(connection, [ledgerMark(seq, "author", { sessionId: "P" })])).toEqual({ status: "written", count: 1 })
    const view = () => (writer.query("SELECT subject||':'||subject_id AS k FROM session_lifetime_mark ORDER BY 1").all() as { k: string }[]).map(r => r.k)
    expect(view()).toEqual(["focus:P", "focus:Q", `ledger:${seq}`])
    // The still-open old writer carries on across the schema change: its own statements fire the triggers and it never errors.
    old.select("P", { action_id: action.id })
    expect(view()).toEqual(["focus:Q", `ledger:${seq}`])
    old.select("Q", undefined)
    expect(view()).toEqual([`ledger:${seq}`])
    old.observe(primary, undefined, { phase: "after" })
    old.create("Another", "goal", peer)
    expect(oldDb.query("PRAGMA user_version").get()).toEqual({ user_version: 1 })
    expect(inspectSessionMarkSchema(connection)).toBe("intact")
    oldDb.close(true); writer.close(true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test("every optional failure keeps the record it accompanies committed, for ledger, Plan and focus records", () => {
  // Rule 3.2 and integration hold 2: each optional class below fails only the tracking statement. The record is written in the same
  // transaction by the real Store path (observation) or the real Plan and focus SQL, and must be committed with no mark.
  const failingInsert = (f: Fixture, error: unknown): SQL => ({ get inTransaction() { return f.connection.inTransaction }, exec: s => f.connection.exec(s),
    prepare: s => s.startsWith("INSERT INTO session_lifetime_mark") ? { get: () => undefined, all: () => [], run: () => { throw error } } : f.connection.prepare(s) })
  const constraint = Object.assign(new Error("injected"), { code: "SQLITE_CONSTRAINT_CHECK", errno: 275 })
  const classes: Array<[string, MarkSkipReason, (f: Fixture, seq: number, planId: string) => ReturnType<typeof writeSessionMarks>, (f: Fixture) => void]> = [
    ["invalid input", "invalid-mark", (f, seq) => writeSessionMarks(f.connection, [ledgerMark(seq, "author", { fp: bytes(1, 5) })]), () => {}],
    ["private schema absent (capability off)", "schema-unavailable", (f, seq) => writeSessionMarks(f.connection, [ledgerMark(seq, "author")]), f => { f.db.exec("DROP TRIGGER session_lifetime_mark_focus_insert; DROP TRIGGER session_lifetime_mark_focus_update; DROP TRIGGER session_lifetime_mark_focus_delete; DROP TABLE session_lifetime_mark") }],
    ["private schema defective", "schema-unavailable", (f, seq) => writeSessionMarks(f.connection, [ledgerMark(seq, "author")]), f => { f.db.exec("DROP TRIGGER session_lifetime_mark_focus_update") }],
    ["subject not present", "subject-missing", (f, seq) => writeSessionMarks(f.connection, [ledgerMark(seq + 100, "author")]), () => {}],
    ["constraint", "constraint", (f, seq) => writeSessionMarks(failingInsert(f, constraint), [ledgerMark(seq, "author")]), () => {}],
    ["bind", "bind", (f, seq) => writeSessionMarks(failingInsert(f, new TypeError("Binding expected a string")), [ledgerMark(seq, "author")]), () => {}],
    ["duplicate mark", "constraint", (f, seq) => { writeSessionMarks(f.connection, [ledgerMark(seq, "author")]); return writeSessionMarks(f.connection, [ledgerMark(seq, "author", { fp: bytes(8) })]) }, () => {}],
  ]
  for (const [label, reason, attempt, damage] of classes) {
    const f = prepared()
    try {
      damage(f)
      // Ledger record, in the caller's write transaction.
      f.db.exec("BEGIN IMMEDIATE")
      const record = f.store.observe(actor("A"), undefined, { phase: "synthetic-capture" })
      const seq = (f.db.query("SELECT seq FROM ledger WHERE id=?").get(record.id) as { seq: number }).seq
      const result = attempt(f, seq, "")
      expect(result, label).toEqual(label === "duplicate mark" ? { status: "skipped", reason } : { status: "skipped", reason })
      expect(f.db.inTransaction, label).toBe(true)
      f.db.exec("COMMIT")
      expect(rows(f, "SELECT id FROM ledger WHERE id=?", record.id), label).toEqual([{ id: record.id }])
      // Plan revision and selection records: the same, with their high-water path.
      const action = f.store.create("Optional", "goal", actor("S"))
      f.db.exec("BEGIN IMMEDIATE")
      f.db.prepare("INSERT INTO plans(action_id,revision,data) VALUES(?,1,?)").run(action.id, JSON.stringify({ revision: 1, nodes: NODES, saved_by: actor("S") }))
      f.db.prepare("INSERT INTO focus(session_id,data) VALUES('S',?) ON CONFLICT(session_id) DO UPDATE SET data=excluded.data").run(JSON.stringify({ action_id: action.id }))
      const marksFor = [planMark(planMarkSubjectId(action.id, 1)), focusMark("S")]
      const planResult = label === "invalid input" ? writeSessionMarks(f.connection, [{ ...marksFor[0]!, fp: bytes(1, 5) }])
        : label === "subject not present" ? writeSessionMarks(f.connection, [planMark(planMarkSubjectId(action.id, 9))])
        : label === "constraint" || label === "bind" ? writeSessionMarks(failingInsert(f, label === "bind" ? new TypeError("Binding expected a string") : constraint), marksFor)
        : label === "duplicate mark" ? (writeSessionMarks(f.connection, [marksFor[0]!]), writeSessionMarks(f.connection, [{ ...marksFor[0]!, fp: bytes(8) }]))
        : writeSessionMarks(f.connection, marksFor)
      expect(planResult.status, label).toBe("skipped")
      f.db.exec("COMMIT")
      expect(rows(f, "SELECT revision FROM plans WHERE action_id=?", action.id), label).toEqual([{ revision: 1 }])
      expect(rows(f, "SELECT data FROM focus WHERE session_id='S'"), label).toEqual([{ data: JSON.stringify({ action_id: action.id }) }])
    } finally { f.close() }
  }
  // Outside a transaction a Plan or focus mark is refused, and the record committed before it is untouched.
  const g = prepared()
  try {
    const action = g.store.create("Autocommit", "goal", actor("S"))
    g.store.savePlan(action.id, 0, NODES, actor("S"))
    expect(writeSessionMarks(g.connection, [planMark(planMarkSubjectId(action.id, 1))])).toEqual({ status: "skipped", reason: "not-in-transaction" })
    expect(rows(g, "SELECT revision FROM plans WHERE action_id=?", action.id)).toEqual([{ revision: 1 }])
  } finally { g.close() }
})

// ---- release review of 4b3e8c5: validate before release, never swallow cleanup, bind authors ------------------------------------------------

const ioFailure = () => Object.assign(new Error("injected"), { code: "SQLITE_IOERR", errno: 10 })
const fullFailure = () => Object.assign(new Error("injected"), { code: "SQLITE_FULL", errno: 13 })
const constraintFailure = () => Object.assign(new Error("injected"), { code: "SQLITE_CONSTRAINT_CHECK", errno: 275 })
/** The real connection with chosen statements failed. `insert` sees each mark INSERT (1-based) before it runs; `exec` sees every exec. */
function faulty(f: Fixture, fault: { exec?: (statement: string) => void; insert?: (n: number) => void }): SQL {
  let inserts = 0
  return {
    get inTransaction() { return f.connection.inTransaction },
    exec: statement => { fault.exec?.(statement); return f.connection.exec(statement) },
    prepare: statement => {
      const real = f.connection.prepare(statement)
      if (!statement.startsWith("INSERT INTO session_lifetime_mark")) return real
      return { get: (...a) => real.get(...a), all: (...a) => real.all(...a), run: (...a) => { fault.insert?.(++inserts); return real.run(...a) } }
    },
  }
}
const cleanupError = (fn: () => unknown): SessionMarkCleanupError | undefined => {
  try { fn() } catch (error) { if (error instanceof SessionMarkCleanupError) return error; throw error }
  return undefined
}

test("an incompatible existing private object is never given triggers: install is rolled back whole and ordinary focus writes keep working", () => {
  const damage: Array<[string, string[]]> = [
    ["mark table without subject_id", ["CREATE TABLE session_lifetime_mark(subject TEXT, role TEXT)"]],
    ["mark table with an extra column", ["CREATE TABLE session_lifetime_mark(subject TEXT NOT NULL, subject_id NOT NULL, role TEXT NOT NULL, session_id TEXT, fp BLOB, key_id BLOB, kind TEXT, basis TEXT, ledger_hw INTEGER, slug TEXT)"]],
    ["foreign key table", ["CREATE TABLE session_fingerprint_key(x)"]],
    ["altered trigger with the tables missing", ["CREATE TRIGGER session_lifetime_mark_focus_insert AFTER INSERT ON focus BEGIN SELECT 1; END"]],
  ]
  for (const [label, statements] of damage) {
    for (const inCallerTransaction of [false, true]) {
      const f = open()
      try {
        const action = select(f, "A")
        for (const statement of statements) f.db.exec(statement)
        const before = schemaSnapshot(f)
        const version = f.db.query("PRAGMA user_version").get()
        if (inCallerTransaction) f.db.exec("BEGIN IMMEDIATE")
        expect(installSessionMarkSchema(f.connection), label).toBe("defective")
        expect(f.db.inTransaction, label).toBe(inCallerTransaction) // The caller's transaction is untouched; autocommit leaves none.
        expect(schemaSnapshot(f), label).toEqual(before) // Not one table, index or trigger was kept: the Store is exactly as found.
        if (inCallerTransaction) f.db.exec("COMMIT")
        // The failure this prevents: a trigger over a table without subject_id fails every writer's focus write.
        f.store.select("B", { action_id: action.id })
        f.store.select("A", undefined)
        f.store.select("A", { action_id: action.id })
        f.store.observe(actor("A"), undefined, { phase: "after-defective-install" })
        expect(rows(f, "SELECT session_id FROM focus ORDER BY session_id").map(r => r.session_id), label).toEqual(["A", "B"])
        expect(f.db.query("PRAGMA user_version").get(), label).toEqual(version)
        expect(inspectSessionMarkSchema(f.connection), label).toBe("defective")
        expect(schemaSnapshot(f).filter(r => r.type === "trigger" && String(r.name).startsWith("session_lifetime_mark_focus_")).length, label).toBe(label.startsWith("altered") ? 1 : 0)
      } finally { f.close() }
    }
  }
})

test("an older writer that is already open keeps its focus writes working across a rejected install", async () => {
  const { Store: Old } = await import("./fixtures/historical-3f08da9/store.js")
  const dir = mkdtempSync(join(tmpdir(), "loom-session-marks-rejected-"))
  const path = join(dir, "ledger.sqlite")
  try {
    const oldDb = new Database(path)
    const old = new Old(oldDb)
    const action = old.create("Legacy", "Stored only", { session_id: "P", agent: "primary" })
    const other = new Database(path)
    other.exec("CREATE TABLE session_lifetime_mark(subject TEXT, role TEXT)")
    expect(installSessionMarkSchema(sqliteConnection(other))).toBe("defective")
    other.close(true)
    old.select("Q", { action_id: action.id })
    old.select("P", undefined)
    old.select("P", { action_id: action.id })
    expect((oldDb.query("SELECT count(*) AS n FROM focus").get() as { n: number }).n).toBe(2)
    expect(oldDb.query("SELECT count(*) AS n FROM sqlite_schema WHERE type='trigger'").get()).toEqual({ n: 0 })
    oldDb.close(true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test("a failed install rollback or release is thrown, not reported as defective, and the caller's rollback restores the Store", () => {
  for (const failing of ["ROLLBACK TO", "RELEASE"]) {
    const f = open()
    try {
      const before = schemaSnapshot(f) // A Store with no private object: the installation creates the tables, then a trigger fails locally.
      f.db.exec("BEGIN IMMEDIATE")
      const connection = faulty(f, { exec: statement => {
        if (statement.startsWith("CREATE TRIGGER")) throw Object.assign(new Error("injected"), { code: "SQLITE_ERROR", errno: 1 })
        if (statement.startsWith(failing)) throw ioFailure()
      } })
      const thrown = cleanupError(() => installSessionMarkSchema(connection))
      expect(thrown, failing).toBeInstanceOf(SessionMarkCleanupError)
      expect(thrown!.code).toBe("SESSION_MARK_CLEANUP_FAILED")
      expect(thrown!.message).toBe("Session mark cleanup failed; roll the transaction back")
      expect((thrown!.cause as { code?: string }).code).toBe("SQLITE_IOERR")
      if (failing === "ROLLBACK TO") expect(schemaSnapshot(f).length, failing).toBeGreaterThan(before.length) // The unreleased DDL is still pending: that is why it is thrown.
      f.db.exec("ROLLBACK")
      expect(schemaSnapshot(f), failing).toEqual(before)
      expect(sqliteCode(() => f.store.select("A", undefined)), failing).toBeUndefined()
    } finally { f.close() }
  }
})

test("a mark group is never partly kept when its cleanup fails: the cleanup failure is thrown after one insert and the caller's rollback removes it", () => {
  const cases: Array<[string, (n: number) => void, (statement: string) => void, string]> = [
    ["optional failure after one insert, then ROLLBACK TO fails", n => { if (n === 2) throw constraintFailure() }, s => { if (s.startsWith("ROLLBACK TO")) throw ioFailure() }, "ROLLBACK TO"],
    ["optional failure after one insert, then RELEASE fails", n => { if (n === 2) throw constraintFailure() }, s => { if (s.startsWith("RELEASE")) throw ioFailure() }, "RELEASE"],
    ["mandatory failure after one insert, then ROLLBACK TO fails", n => { if (n === 2) throw ioFailure() }, s => { if (s.startsWith("ROLLBACK TO")) throw fullFailure() }, "ROLLBACK TO"],
    ["mandatory failure after one insert, then RELEASE fails", n => { if (n === 2) throw ioFailure() }, s => { if (s.startsWith("RELEASE")) throw fullFailure() }, "RELEASE"],
    ["the closing RELEASE of a complete group fails (an optional class), then the cleanup fails too", () => {}, (() => { let release = 0; return (s: string) => { if (s.startsWith("RELEASE") && ++release === 1) throw Object.assign(new Error("injected"), { code: "SQLITE_ERROR", errno: 1 }); if (s.startsWith("ROLLBACK TO")) throw ioFailure() } })(), "ROLLBACK TO"],
  ]
  for (const [label, insert, execFault, failing] of cases) {
    const f = prepared()
    try {
      const cleanups: string[] = []
      const exec = (statement: string) => { if (/^(ROLLBACK TO|RELEASE)/.test(statement)) cleanups.push(statement.split(" ")[0] === "RELEASE" ? "RELEASE" : "ROLLBACK TO"); execFault(statement) }
      f.db.exec("BEGIN IMMEDIATE")
      const record = f.store.observe(actor("A"), undefined, { phase: "caller-record" })
      const seq = (f.db.query("SELECT seq FROM ledger WHERE id=?").get(record.id) as { seq: number }).seq
      const group = [ledgerMark(seq, "author"), ledgerMark(seq, "ref:origin", { sessionId: "B" })]
      const thrown = cleanupError(() => writeSessionMarks(faulty(f, { insert, exec }), group))
      expect(thrown, label).toBeInstanceOf(SessionMarkCleanupError) // Never a `skipped` result and never the bare failure.
      expect(String((thrown!.cause as { code?: string }).code), label).toMatch(/^SQLITE_(IOERR|FULL)$/)
      if (failing === "ROLLBACK TO" && !label.startsWith("the closing")) expect(count(f), label).toBe(1) // The partial group really is there: the throw is what protects it.
      expect(cleanups.filter(c => c === "ROLLBACK TO").length, label).toBe(1) // Cleanup is attempted once, not re-run on its own failure.
      expect(f.db.inTransaction, label).toBe(true)
      f.db.exec("ROLLBACK") // The caller's rollback takes the partial group and its own record away.
      expect(count(f), label).toBe(0)
      expect(rows(f, "SELECT id FROM ledger WHERE id=?", record.id), label).toEqual([])
      expect(f.db.inTransaction, label).toBe(false)
    } finally { f.close() }
  }
})

/** The real connection whose transaction-state probe throws for its next `blink.next` reads and then answers truthfully (a transient failure). */
function blinking(f: Fixture, blink: { next: number }, exec: (statement: string) => void, insert?: (n: number) => void): SQL {
  const inner = faulty(f, { exec, insert })
  return {
    get inTransaction() { if (blink.next > 0) { blink.next--; throw Object.assign(new Error("transient probe /secret/path"), { code: "SQLITE_IOERR", errno: 10 }) } return inner.inTransaction },
    exec: statement => inner.exec(statement),
    prepare: statement => inner.prepare(statement),
  }
}

test("a probe of the transaction state that fails while a savepoint is being undone is a cleanup failure, never the end of the cleanup: the savepoint stays pending for the caller's rollback", () => {
  // The installation: a mandatory failure creating the focus-update trigger, then one transient failure of the probe.
  const f = open()
  try {
    const before = schemaSnapshot(f)
    const blink = { next: 0 }
    f.db.exec("BEGIN IMMEDIATE")
    const connection = blinking(f, blink, statement => { if (statement.includes("CREATE TRIGGER IF NOT EXISTS session_lifetime_mark_focus_update")) { blink.next = 1; throw ioFailure() } })
    const thrown = cleanupError(() => installSessionMarkSchema(connection))
    expect(thrown).toBeInstanceOf(SessionMarkCleanupError) // Not the probe's own error, and not a silent end of the unwind.
    expect((thrown!.original as { code?: string }).code).toBe("SQLITE_IOERR")
    expect(thrown!.message).toBe("Session mark cleanup failed; roll the transaction back")
    expect(schemaSnapshot(f).length).toBeGreaterThan(before.length) // The tables created before the failure are still pending: that is why it is thrown.
    expect(f.db.inTransaction).toBe(true)
    f.db.exec("ROLLBACK")
    expect(schemaSnapshot(f)).toEqual(before)
  } finally { f.close() }
  // A mark group: a mandatory failure after one insert, and an optional skip, each followed by the transient probe failure.
  for (const [label, skip] of [["a mandatory failure", false], ["an optional skip", true]] as const) {
    const g = prepared()
    try {
      g.db.exec("BEGIN IMMEDIATE")
      const record = g.store.observe(actor("A"), undefined, { phase: "caller-record" })
      const seq = (g.db.query("SELECT seq FROM ledger WHERE id=?").get(record.id) as { seq: number }).seq
      // The skip: the second mark names a subject that does not exist, decided after the first insert. The failure: the second insert fails.
      const group = [ledgerMark(seq, "author"), skip ? ledgerMark(seq + 50, "ref:origin", { sessionId: "B" }) : ledgerMark(seq, "ref:origin", { sessionId: "B" })]
      const blink = { next: 0 }
      const connection = blinking(g, blink, () => {}, n => { if (n === (skip ? 1 : 2)) { blink.next = 1; if (!skip) throw ioFailure() } })
      const thrown = cleanupError(() => writeSessionMarks(connection, group))
      expect(thrown, label).toBeInstanceOf(SessionMarkCleanupError)
      expect(thrown!.message, label).toBe("Session mark cleanup failed; roll the transaction back")
      expect(count(g), label).toBe(1) // The first insert is still pending: that is why it is thrown, not skipped.
      g.db.exec("ROLLBACK")
      expect(count(g), label).toBe(0)
    } finally { g.close() }
  }
  // The key transaction: its commit and rollback fail, and the probe that decides whether it ended fails too.
  const k = prepared()
  try {
    const blink = { next: 0 }
    const connection = blinking(k, blink, statement => { if (statement === "COMMIT") throw ioFailure(); if (statement === "ROLLBACK") { blink.next = 1; throw ioFailure() } })
    const thrown = cleanupError(() => ensureSessionFingerprintKey(connection))
    expect(thrown).toBeInstanceOf(SessionMarkCleanupError) // Not the probe's own error: the Store's containment keys on this class.
    expect(k.db.inTransaction).toBe(true)
    k.db.exec("ROLLBACK")
  } finally { k.close() }
})

test("a skip decided after one insert (missing subject, wrong author) that cannot be cleaned up is thrown once, not skipped or retried", () => {
  for (const [label, second] of [["missing subject", (seq: number) => ledgerMark(seq + 50, "ref:origin", { sessionId: "B" })], ["wrong author", (seq: number) => ledgerMark(seq, "author", { sessionId: "B", fp: bytes(4) })]] as const) {
    for (const failing of ["ROLLBACK TO", "RELEASE"]) {
      const f = prepared()
      try {
        f.db.exec("BEGIN IMMEDIATE")
        const record = f.store.observe(actor("A"), undefined, { phase: "caller-record" })
        const seq = (f.db.query("SELECT seq FROM ledger WHERE id=?").get(record.id) as { seq: number }).seq
        // The author mark of the first position is valid; the second position decides the skip only after the first was inserted.
        const group = label === "wrong author" ? [ledgerMark(seq, "ref:origin", { sessionId: "B" }), second(seq)] : [ledgerMark(seq, "author"), second(seq)]
        let attempts = 0
        const thrown = cleanupError(() => writeSessionMarks(faulty(f, { exec: statement => { if (statement.startsWith("ROLLBACK TO")) attempts++; if (statement.startsWith(failing)) throw ioFailure() } }), group))
        expect(thrown, `${label} ${failing}`).toBeInstanceOf(SessionMarkCleanupError)
        expect(attempts, `${label} ${failing}`).toBe(1)
        if (failing === "ROLLBACK TO") expect(count(f), `${label} ${failing}`).toBe(1) // The first mark really was left behind.
        f.db.exec("ROLLBACK")
        expect(count(f), `${label} ${failing}`).toBe(0)
      } finally { f.close() }
    }
  }
})

test("a schema verdict cached for a generation that a rollback erased is not reused when a later install reaches the same generation", () => {
  const f = open()
  try {
    const generation = () => (f.db.query("PRAGMA schema_version").get() as { schema_version: number }).schema_version
    f.db.exec("BEGIN IMMEDIATE")
    for (let i = 0; i < SESSION_MARK_DEFINITIONS.length; i++) f.db.exec(`CREATE TABLE unrelated_${i}(x)`)
    const reached = generation()
    expect(readSessionMark(f.connection, "focus", "A", "author")).toEqual({ status: "absent" }) // Caches "absent" for this generation.
    f.db.exec("ROLLBACK") // The generation goes back; the cached answer names one that no longer exists.
    expect(installSessionMarkSchema(f.connection)).toBe("intact")
    expect(generation()).toBe(reached) // Precondition of the case: the install reached the very same generation number.
    select(f, "A")
    expect(txWrite(f, [focusMark("A")])).toEqual({ status: "written", count: 1 })
  } finally { f.close() }
})

test("a transaction SQLite already ended is not a cleanup failure for a mandatory error, but is for an optional skip", () => {
  const f = prepared()
  try {
    f.db.exec("BEGIN IMMEDIATE")
    const record = f.store.observe(actor("A"), undefined, { phase: "full-record" })
    const seq = (f.db.query("SELECT seq FROM ledger WHERE id=?").get(record.id) as { seq: number }).seq
    const group = [ledgerMark(seq, "author"), ledgerMark(seq, "ref:origin", { sessionId: "B" })]
    // SQLITE_FULL: SQLite has rolled the whole transaction back by the time the error is seen. The original failure is what the caller must see.
    const ended = (failure: () => Error) => (n: number) => { if (n === 2) { f.db.exec("ROLLBACK"); throw failure() } }
    expect(sqliteCode(() => writeSessionMarks(faulty(f, { insert: ended(fullFailure) }), group))).toBe("SQLITE_FULL")
    expect(f.db.inTransaction).toBe(false)
    expect(count(f)).toBe(0)
    // An optional failure that finds its transaction gone has lost the caller's record, so it cannot be reported as a skipped mark.
    f.db.exec("BEGIN IMMEDIATE")
    const second = f.store.observe(actor("A"), undefined, { phase: "gone-record" })
    const seq2 = (f.db.query("SELECT seq FROM ledger WHERE id=?").get(second.id) as { seq: number }).seq
    const thrown = cleanupError(() => writeSessionMarks(faulty(f, { insert: ended(constraintFailure) }), [ledgerMark(seq2, "author"), ledgerMark(seq2, "ref:origin", { sessionId: "B" })]))
    expect(thrown).toBeInstanceOf(SessionMarkCleanupError)
    expect(rows(f, "SELECT id FROM ledger WHERE id=?", second.id)).toEqual([])
  } finally { f.close() }
})

test("a key transaction that cannot be rolled back is thrown, not left open behind an `off` result", () => {
  const f = prepared()
  try {
    const connection = faulty(f, { exec: statement => { if (statement === "COMMIT") throw ioFailure(); if (statement === "ROLLBACK") throw ioFailure() } })
    const thrown = cleanupError(() => ensureSessionFingerprintKey(connection))
    expect(thrown).toBeInstanceOf(SessionMarkCleanupError)
    expect((thrown!.original as { code?: string }).code).toBe("SQLITE_IOERR")
    expect(f.db.inTransaction).toBe(true) // Reported, not hidden: the caller knows it must roll back.
    f.db.exec("ROLLBACK")
    expect(count(f)).toBe(0)
    expect(ensureSessionFingerprintKey(f.connection).status).toBe("ready") // And an ordinary failure still only turns the key off.
    expect(ensureSessionFingerprintKey(faulty(f, { exec: statement => { if (statement === "BEGIN IMMEDIATE") throw ioFailure() } }))).toEqual({ status: "off", reason: "storage-error" })
  } finally { f.close() }
})

test("an author mark must name the Session that wrote its subject: ledger session_id and Plan saved_by.session_id, missing or different is refused", () => {
  const f = prepared()
  try {
    const seq = record(f, "A")
    const action = f.store.create("Binding", "goal", actor("S"))
    f.store.savePlan(action.id, 0, NODES, actor("S"))
    const unsigned = f.store.create("Unsigned", "goal", actor("S"))
    f.db.prepare("INSERT INTO plans(action_id,revision,data) VALUES(?,1,?)").run(unsigned.id, JSON.stringify({ revision: 1, nodes: NODES })) // No saved_by.
    f.db.prepare("INSERT INTO plans(action_id,revision,data) VALUES(?,1,?)").run(f.store.create("Broken", "goal", actor("S")).id, "not json")
    const broken = (f.db.query("SELECT action_id FROM plans WHERE data='not json'").get() as { action_id: string }).action_id
    const mismatch = { status: "skipped", reason: "session-mismatch" } as const
    // Ledger author: the row was written by A.
    expect(writeSessionMarks(f.connection, [ledgerMark(seq, "author", { sessionId: "B" })])).toEqual(mismatch)
    expect(writeSessionMarks(f.connection, [ledgerMark(seq, "author", { sessionId: "a" })])).toEqual(mismatch) // Exact comparison, no case folding.
    expect(writeSessionMarks(f.connection, [ledgerMark(seq, "author", { sessionId: "A" }), ledgerMark(seq, "ref:origin", { sessionId: "B" }), ledgerMark(seq, "selection", { sessionId: "B" })])).toEqual({ status: "written", count: 3 })
    // A group with one wrong author is not partly written.
    const seq2 = record(f, "A")
    expect(writeSessionMarks(f.connection, [ledgerMark(seq2, "ref:origin", { sessionId: "B" }), ledgerMark(seq2, "author", { sessionId: "B" })])).toEqual(mismatch)
    expect(count(f, `subject_id=${seq2}`)).toBe(0)
    // A missing row is a missing subject, not a mismatch.
    expect(writeSessionMarks(f.connection, [ledgerMark(seq2 + 50, "author", { sessionId: "A" })])).toEqual({ status: "skipped", reason: "subject-missing" })
    // References are not bound to the writer: they name other Sessions, and only their subject must exist.
    expect(writeSessionMarks(f.connection, [ledgerMark(seq2, "ref:other", { sessionId: "Z" })])).toEqual({ status: "written", count: 1 })
    expect(writeSessionMarks(f.connection, [ledgerMark(seq2 + 50, "ref:other", { sessionId: "Z" })])).toEqual({ status: "skipped", reason: "subject-missing" })
    // Plan author: the revision was saved by S.
    const plan = (id: string, session: string): SessionMarkInput => ({ ...planMark(planMarkSubjectId(id, 1), 6), sessionId: session })
    expect(txWrite(f, [plan(action.id, "T")])).toEqual(mismatch)
    expect(txWrite(f, [plan(unsigned.id, "S")])).toEqual(mismatch) // The revision names no Session.
    expect(txWrite(f, [plan(broken, "S")])).toEqual(mismatch) // Unreadable data names none either.
    expect(txWrite(f, [{ ...planMark(planMarkSubjectId(action.id, 9), 6) }])).toEqual({ status: "skipped", reason: "subject-missing" })
    expect(count(f, "subject='plan'")).toBe(0)
    expect(txWrite(f, [plan(action.id, "S")])).toEqual({ status: "written", count: 1 })
    expect(f.db.inTransaction).toBe(false)
  } finally { f.close() }
})

// ---- private handling -----------------------------------------------------------------------------------------------------------------------

test("no function logs, and no result or error carries a key, fingerprint, Session identifier, slug or creation time", () => {
  const spies = [spyOn(console, "log"), spyOn(console, "info"), spyOn(console, "warn"), spyOn(console, "error"), spyOn(console, "debug"),
    spyOn(process.stdout, "write").mockImplementation(() => true), spyOn(process.stderr, "write").mockImplementation(() => true)]
  const f = prepared()
  const unprepared = open() // A second, unprepared Store: its key request fails closed. Closed below with the first.
  try {
    const SLUG = "SLUG-SENTINEL-silver-falcon", CREATED = 1734480123456, SESSION = "SESSION-SENTINEL-1"
    select(f, SESSION)
    const seq = record(f, SESSION)
    const key = ensureSessionFingerprintKey(f.connection)
    if (key.status !== "ready") throw new Error("key unavailable")
    const fp = bytes(0x5a)
    const outputs: unknown[] = [
      key.status === "ready" ? { status: key.status } : key,
      // Extra properties a caller might hold (raw slug, creation time) are never read, copied or stored.
      writeSessionMarks(f.connection, [{ ...ledgerMark(seq, "author", { sessionId: SESSION, fp, keyId: key.keyId }), slug: SLUG, timeCreated: CREATED } as SessionMarkInput]),
      writeSessionMarks(f.connection, [ledgerMark(seq, "author", { sessionId: SESSION, fp: bytes(0x5b), keyId: key.keyId })]), // Constraint.
      writeSessionMarks(f.connection, [ledgerMark(seq + 9, "author", { sessionId: SESSION, fp })]), // Subject missing.
      writeSessionMarks(f.connection, [ledgerMark(0, "author", { sessionId: SESSION, fp })]), // Invalid.
      readSessionMark(f.connection, "ledger", seq, "ref:absent"),
      installSessionMarkSchema(f.connection), inspectSessionMarkSchema(f.connection), ensureSessionFingerprintKey(unprepared.connection),
    ]
    const errors: string[] = []
    for (const thrown of [() => planMarkSubjectId("bad id", 1), () => planMarkSubjectId(SESSION, 0), () => sessionKeyId(new Uint8Array(3))]) {
      try { thrown() } catch (error) { errors.push(String((error as Error).message)) }
    }
    const text = JSON.stringify(outputs) + errors.join("|")
    for (const secret of [SLUG, String(CREATED), SESSION, hex(fp), hex(key.key), hex(key.keyId), Buffer.from(fp).toString("base64"), Buffer.from(key.key).toString("base64"), JSON.stringify(Array.from(fp))])
      expect(text.includes(secret), secret.slice(0, 12)).toBe(false)
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    // No raw input is retained: the sentinel slug and creation time appear nowhere in the database file, its journal or its checkpointed pages.
    f.db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
    const file = readFileSync(f.path)
    expect(file.includes(Buffer.from(SLUG))).toBe(false)
    expect(file.includes(Buffer.from(String(CREATED)))).toBe(false)
    expect(SESSION_PRIVATE_TABLES).toEqual(["session_fingerprint_key", "session_lifetime_mark"])
  } finally { for (const spy of spies) spy.mockRestore(); unprepared.close(); f.close() }
})
