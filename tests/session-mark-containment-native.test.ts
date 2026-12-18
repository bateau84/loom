import { test, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { randomUUID } from "node:crypto"
import { mkdtempSync, readdirSync, readlinkSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store, type RetirableSQL, type SQL } from "../src/store.js"
import { SqlAdapterRetiredError, sqliteConnection } from "../src/sqlite-connection.js"
import { installSessionMarkSchema } from "../src/session-lifetime-marks.js"
import { SessionMarkWriteError, type SessionMarkAuthor } from "../src/session-mark-capture.js"
import { SessionWitness } from "../src/session-witness.js"

// ADR-014 F3a containment (decision 156cf669 after concern aa71ef08). When a mark-bearing write's mark step failed and its outer ROLLBACK
// then threw, the transaction may still be open and holding SQLite's write lock. The shared Action adapter must be retired (latch, then
// one force-close) before anyone reuses it. Every case runs the real Store over a real SQLite file through the real bun:sqlite adapter
// with synthetic data. Only the external SQLite failure is injected (a mark INSERT, an unwind statement and ROLLBACK that throw), never
// the code under test. Nothing here activates capture, reads a profile or touches real data.

const actor = (session_id: string) => ({ session_id, agent: "fixture-engineer" })
const KEY = new Uint8Array(8).fill(7)
const author = (fill: number): SessionMarkAuthor => ({ fp: new Uint8Array(32).fill(fill), keyId: KEY })
const NODES = [{ id: "n1", kind: "task", title: "Synthetic task" }]
const SECRET = "ses_PRIVSENT_" + "z".repeat(20)
const RETIRED_MESSAGE = "The Action database connection was retired and is no longer available"
const startData = (call: string) => ({ phase: "started", tool: "bash", message_id: "msg", call_id: call, correlation_key: "key-" + call, observer_epoch: "epoch", input_digest: "d".repeat(64), capture_gap: false })

const nested = () => Object.assign(new Error(`${SECRET} nested SQLite failure`), { code: "SQLITE_IOERR", errno: 10 })
const constraintFailure = () => Object.assign(new Error("injected"), { code: "SQLITE_CONSTRAINT_CHECK", errno: 275 })
const thrown = (fn: () => unknown): unknown => { try { fn() } catch (error) { return error } return undefined }

/**
 * What the injected SQLite failure does. It is off until a test enables it for one write; the first mark INSERT then throws a local
 * tracking failure and arms the rest:
 *  - `unwind`: the savepoint undo or release throws, so the mark step ends as `SessionMarkWriteError`;
 *  - `rollback`: `open` leaves the transaction open and throws; `ended` really rolls back and then throws (SQLite ended it anyway).
 * `retireInert` makes `retire` a no-op, so a run shows what the injection alone leaves behind. `fired` proves the faults really ran.
 */
type Fault = { enabled: boolean; armed: boolean; unwind: string; rollback: "open" | "ended"; retireInert: boolean; fired: { insert: number; unwind: number; rollback: number }; retired: number }
const freshFault = (): Fault => ({ enabled: false, armed: false, unwind: "ROLLBACK TO", rollback: "open", retireInert: false, fired: { insert: 0, unwind: 0, rollback: 0 }, retired: 0 })

function faultyShared(real: RetirableSQL, fault: Fault, statements?: string[]): RetirableSQL {
  return {
    retire: () => { fault.retired++; if (!fault.retireInert) real.retire() },
    get inTransaction() { return real.inTransaction },
    exec: statement => {
      statements?.push(statement)
      if (fault.armed) {
        if (statement.startsWith(fault.unwind)) { fault.fired.unwind++; throw nested() }
        if (statement === "ROLLBACK") { fault.fired.rollback++; if (fault.rollback === "ended") real.exec("ROLLBACK"); throw nested() }
      }
      return real.exec(statement)
    },
    prepare: statement => {
      statements?.push(statement)
      const prepared = real.prepare(statement)
      if (!statement.startsWith("INSERT INTO session_lifetime_mark")) return prepared
      return { get: (...a) => prepared.get(...a), all: (...a) => prepared.all(...a), run: (...a) => {
        if (!fault.enabled) return prepared.run(...a)
        fault.fired.insert++; fault.armed = true; throw constraintFailure()
      } }
    },
  }
}

function open(options: { retirable?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "loom-mark-containment-"))
  const file = join(dir, "ledger.sqlite")
  const db = new Database(file)
  let closes = 0
  const close = db.close.bind(db)
  db.close = ((throwOnError?: boolean) => { closes++; return close(throwOnError) }) as typeof db.close
  const real = sqliteConnection(db)
  const fault = freshFault(), statements: string[] = []
  const shared = options.retirable === false
    ? { get inTransaction() { return real.inTransaction }, exec: (s: string) => { statements.push(s); return real.exec(s) }, prepare: (s: string) => { statements.push(s); return real.prepare(s) } } satisfies SQL
    : faultyShared(real, fault)
  const store = new Store(shared)
  expect(installSessionMarkSchema(real)).toBe("intact")
  return {
    dir, file, db, real, shared, fault, store, statements, closeCount: () => closes,
    close() { db.close(true); rmSync(dir, { recursive: true, force: true }) },
  }
}
type Fixture = ReturnType<typeof open>

/** A fresh connection with no busy wait: a held write lock is an immediate SQLITE_BUSY. */
const second = (f: Fixture) => { const db = new Database(f.file); db.exec("PRAGMA busy_timeout=0"); return db }
/** Every durable row of the Store and of the private mark tables, read by a connection of its own. */
const durable = (f: Fixture): string => {
  const db = new Database(f.file)
  try {
    const out: Record<string, unknown[]> = {}
    for (const table of ["actions", "plans", "focus", "ledger", "session_lifetime_mark", "session_fingerprint_key"]) out[table] = db.query(`SELECT * FROM ${table} ORDER BY 1,2`).all()
    expect(db.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" })
    return JSON.stringify(out)
  } finally { db.close(true) }
}
/** Descriptors this process still holds on the fixture's files: any open connection has the database, its WAL and its shared memory. */
const heldFiles = (f: Fixture) => readdirSync("/proc/self/fd").flatMap(fd => { try { return [readlinkSync(`/proc/self/fd/${fd}`)] } catch { return [] } }).filter(path => path.startsWith(f.dir))

/** The four mark-bearing write paths: committed setup, then the write whose mark step fails. */
const PATHS: Array<{ label: string; setup: (f: Fixture) => string; act: (f: Fixture, action: string) => unknown }> = [
  { label: "start", setup: () => "", act: f => f.store.startObservation(actor("A"), startData("c1"), { author: author(2) }) },
  { label: "record", setup: () => "", act: f => f.store.record(actor("A"), undefined, { kind: "claim", statement: "claim" }, { author: author(2), provenance: "implicit" }) },
  { label: "selection", setup: f => f.store.create("Z", "goal", actor("Z")).id, act: (f, action) => f.store.select("A", { action_id: action }, { author: author(2) }) },
  { label: "plan", setup: f => f.store.create("Z", "goal", actor("Z")).id, act: (f, action) => f.store.savePlan(action, 0, NODES, actor("A"), { author: author(2) }) },
]
/** Runs one write with the injection enabled from its first mark INSERT, and proves the injected failures really ran. */
function attempt(f: Fixture, act: () => unknown, options: { unwind?: string; rollback?: Fault["rollback"] } = {}) {
  Object.assign(f.fault, { enabled: true, armed: false, unwind: options.unwind ?? "ROLLBACK TO", rollback: options.rollback ?? "open", fired: { insert: 0, unwind: 0, rollback: 0 } })
  const error = thrown(act)
  Object.assign(f.fault, { enabled: false, armed: false })
  expect(f.fault.fired, "the injected mark, unwind and rollback failures each ran exactly once").toEqual({ insert: 1, unwind: 1, rollback: 1 })
  return error
}
const sharers = (f: Fixture, cached: ReturnType<SQL["prepare"]>): Array<[string, () => unknown]> => [
  ["raw exec", () => f.shared.exec("SELECT 1")],
  ["raw prepare", () => f.shared.prepare("SELECT 1")],
  ["cached statement get", () => cached.get()],
  ["cached statement all", () => cached.all()],
  ["cached statement run", () => cached.run()],
  ["inTransaction getter", () => f.shared.inTransaction],
  ["the underlying adapter", () => f.real.exec("SELECT 1")],
  ["Store read", () => f.store.action(randomUUID())],
  ["Store list", () => f.store.list()],
  ["Store selected", () => f.store.selected("A")],
  ["Store ordinary write", () => f.store.create("after", "goal", actor("B"))],
  ["Store mark-bearing write", () => f.store.record(actor("A"), undefined, { kind: "claim", statement: "again" }, { author: author(3), provenance: "explicit" })],
  ["Collaboration", () => f.store.collaboration.inbox("A")],
  ["EngineeringHistory", () => f.store.engineeringHistory.skillLoads("A", {})],
]
const expectFixedFailure = (error: unknown, code: "SESSION_MARK_WRITE_FAILED" | "SESSION_MARK_ROLLBACK_UNCONFIRMED", label: string) => {
  expect(error, label).toBeInstanceOf(SessionMarkWriteError)
  const mark = error as SessionMarkWriteError
  expect(mark.code, label).toBe(code)
  expect(mark.message, label).toBe(code === "SESSION_MARK_WRITE_FAILED" ? "Session mark cleanup failed" : "Session mark cleanup failed and the rollback was not confirmed")
  expect("cause" in mark, label).toBe(false)
  expect(Object.keys(mark).sort(), label).toEqual(["code", "name"])
  expect(JSON.stringify(mark, Object.getOwnPropertyNames(mark)), label).not.toContain(SECRET)
  expect(String(mark.stack), label).not.toContain(SECRET)
}

// ---- retirement on an unconfirmed rollback ------------------------------------------------------------------------------------------

test("control: with the retirement made inert, the injected failure leaves the write lock held and the write uncommitted on every path", () => {
  for (const path of PATHS) for (const unwind of ["ROLLBACK TO", "RELEASE"]) {
    const f = open()
    try {
      const action = path.setup(f)
      const before = durable(f)
      f.fault.retireInert = true
      const error = attempt(f, () => path.act(f, action), { unwind })
      expectFixedFailure(error, "SESSION_MARK_ROLLBACK_UNCONFIRMED", `${path.label}/${unwind}`)
      expect(f.fault.retired, "the containment did try to retire").toBe(1)
      expect(f.closeCount()).toBe(0)
      expect(f.real.inTransaction, "the transaction really was left open").toBe(true)
      const other = second(f)
      try {
        expect((thrown(() => other.exec("BEGIN IMMEDIATE")) as { code?: string }).code, `${path.label}/${unwind}: another connection cannot take the write lock`).toBe("SQLITE_BUSY")
      } finally { other.close(true) }
      f.real.exec("ROLLBACK") // The test's own cleanup of what the inert retirement left.
      expect(durable(f)).toBe(before)
    } finally { f.close() }
  }
})

test("an unconfirmed rollback retires the shared adapter: the lock is free at once, no row changed, every sharer fails closed, nothing retries or reopens", () => {
  for (const path of PATHS) for (const unwind of ["ROLLBACK TO", "RELEASE"]) {
    const label = `${path.label}/${unwind}`
    const f = open()
    try {
      const action = path.setup(f)
      const cached = f.shared.prepare("SELECT COUNT(*) AS n FROM ledger") // A statement cached before the failure, as the Store caches its INSERT.
      expect(cached.get()).toEqual({ n: expect.any(Number) })
      const before = durable(f)
      expect(heldFiles(f).length, "the live connection holds the database and its WAL").toBeGreaterThan(0)

      const error = attempt(f, () => path.act(f, action), { unwind })
      expectFixedFailure(error, "SESSION_MARK_ROLLBACK_UNCONFIRMED", label)
      expect(f.fault.retired, label).toBe(1)
      expect(f.closeCount(), `${label}: one force-close`).toBe(1)
      expect(heldFiles(f), `${label}: the retired connection holds no descriptor`).toEqual([])

      // A second connection takes the write lock immediately, and nothing the failed write did is durable.
      const other = second(f)
      try { other.exec("BEGIN IMMEDIATE"); other.exec("ROLLBACK") } finally { other.close(true) }
      expect(durable(f), label).toBe(before)

      for (const [use, call] of sharers(f, cached)) {
        const refused = thrown(call)
        expect(refused, `${label}: ${use}`).toBeInstanceOf(SqlAdapterRetiredError)
        expect((refused as Error).message).toBe(RETIRED_MESSAGE)
        expect("cause" in (refused as Error)).toBe(false)
        expect(Object.keys(refused as Error).sort()).toEqual(["code", "name"])
      }
      // No retry, no reopening: the refusals above reached nothing, and the file is still held by no descriptor of ours.
      expect(f.fault.fired, label).toEqual({ insert: 1, unwind: 1, rollback: 1 })
      expect(f.closeCount(), label).toBe(1)
      expect(heldFiles(f), label).toEqual([])
      expect(durable(f), label).toBe(before)

      // Shutdown after retirement: the owner's own close and a second retirement neither throw nor close anything again.
      f.real.retire()
      expect(f.closeCount(), `${label}: retire is idempotent`).toBe(1)
      expect(() => f.db.close(true), label).not.toThrow()
      expect(() => f.db.close(), label).not.toThrow()
    } finally { f.close() }
  }
})

test("a store on another connection or another file is unaffected by the retirement", () => {
  const f = open(), g = open()
  try {
    f.store.create("kept", "goal", actor("K"))
    const error = attempt(f, () => PATHS[0]!.act(f, ""))
    expectFixedFailure(error, "SESSION_MARK_ROLLBACK_UNCONFIRMED", "start")
    const sibling = new Database(f.file)
    try {
      const store = new Store(sqliteConnection(sibling))
      expect(store.list().items.map(action => action.title)).toEqual(["kept"])
      store.record(actor("A"), undefined, { kind: "claim", statement: "still writable" }, { author: author(4), provenance: "explicit" })
      expect(f.fault.retired).toBe(1)
    } finally { sibling.close(true) }
    expect(g.store.create("other", "goal", actor("O")).title).toBe("other")
    expect(g.closeCount()).toBe(0)
  } finally { f.close(); g.close() }
})

test("a witness is invalidated by an unconfirmed rollback on every path, including a selection or Plan write that has no ledger row to make it distrust it", () => {
  for (const path of PATHS) {
    const ledgerRow = path.label === "start" || path.label === "record"
    // Control 1: a write that fails for an ordinary reason leaves the witness alone.
    // Control 2: a confirmed-ended rollback. On a ledger path the witness already distrusts a write that failed after its INSERT (its own
    // rule, not the containment's); on a selection or Plan path nothing but the containment can make it distrust the write.
    const c = open()
    try {
      const action = path.setup(c)
      const witness = SessionWitness.start(c.store)
      expect(witness.state, "the witness started on this real file").toBe("active")
      expect(thrown(() => witness.bound("A", () => c.store.select("A", { action_id: randomUUID() })))).toBeInstanceOf(Error)
      expect(witness.state, `${path.label}: an ordinary failure`).toBe("active")
      expectFixedFailure(attempt(c, () => witness.bound("A", () => path.act(c, action)), { rollback: "ended" }), "SESSION_MARK_WRITE_FAILED", path.label)
      expect([witness.state, witness.invalidation], `${path.label}: confirmed-ended rollback`).toEqual(ledgerRow ? ["invalidated", "failure-after-insert"] : ["active", undefined])
    } finally { c.close() }

    const f = open()
    try {
      const action = path.setup(f)
      const witness = SessionWitness.start(f.store)
      const error = attempt(f, () => witness.bound("A", () => path.act(f, action)))
      expectFixedFailure(error, "SESSION_MARK_ROLLBACK_UNCONFIRMED", path.label)
      expect([witness.state, witness.invalidation], path.label).toEqual(["invalidated", "rollback-unconfirmed"]) // The containment acts first, inside the Store, so its reason stands on every path.
      expect(witness.timeline("A"), path.label).toEqual({ status: "unavailable", reason: "invalidated" })
      expect(witness.sessions()).toEqual([])
      witness.dispose(); witness.dispose()
    } finally { f.close() }
  }
})

test("the helper on the Store gives a collaborator the same containment: confirmed ended keeps the adapter, anything else retires it and invalidates the witness", () => {
  const f = open()
  try {
    const witness = SessionWitness.start(f.store)
    expectFixedFailure(f.store.containUnconfirmedRollback(), "SESSION_MARK_WRITE_FAILED", "no transaction open")
    expect(f.fault.retired).toBe(0)
    expect(witness.state).toBe("active")
    f.real.exec("BEGIN IMMEDIATE") // A transaction the caller could not roll back.
    expectFixedFailure(f.store.containUnconfirmedRollback(), "SESSION_MARK_ROLLBACK_UNCONFIRMED", "open transaction")
    expect([f.fault.retired, f.closeCount(), witness.state, witness.invalidation]).toEqual([1, 1, "invalidated", "rollback-unconfirmed"])
    // A second call after the retirement (the getter now throws) is still unconfirmed, still one close, never a thrown error.
    expectFixedFailure(f.store.containUnconfirmedRollback(), "SESSION_MARK_ROLLBACK_UNCONFIRMED", "after retirement")
    expect(f.closeCount()).toBe(1)
  } finally { f.close() }
})

// ---- what stays as it was -----------------------------------------------------------------------------------------------------------

test("a rollback that SQLite itself had ended is confirmed: the fixed write failure, the adapter stays in service and no lock is held", () => {
  for (const path of PATHS) {
    const f = open()
    try {
      const action = path.setup(f)
      const before = durable(f)
      const error = attempt(f, () => path.act(f, action), { rollback: "ended" })
      expectFixedFailure(error, "SESSION_MARK_WRITE_FAILED", path.label)
      expect([f.fault.retired, f.closeCount(), f.real.inTransaction], path.label).toEqual([0, 0, false])
      const other = second(f)
      try { other.exec("BEGIN IMMEDIATE"); other.exec("ROLLBACK") } finally { other.close(true) }
      expect(durable(f), path.label).toBe(before)
      expect(f.store.create("later", "goal", actor("L")).title).toBe("later") // Still in service.
    } finally { f.close() }
  }
})

test("ordinary failures keep their own errors and never retire the adapter: an unmarked or non-mark failure with a failed rollback, and an optional mark failure", () => {
  const f = open()
  try {
    const action = f.store.create("Z", "goal", actor("Z")).id
    // A stale Plan revision with a failed rollback: the rollback's own error, as before, marked or not.
    for (const marks of [undefined, { author: author(2) }]) {
      Object.assign(f.fault, { armed: true, unwind: "NEVER", rollback: "open", fired: { insert: 0, unwind: 0, rollback: 0 } })
      const error = thrown(() => f.store.savePlan(action, 7, NODES, actor("A"), marks)) as Error
      Object.assign(f.fault, { armed: false })
      expect(f.fault.fired.rollback, "the injected rollback failure ran").toBe(1)
      expect(error.message).toContain("nested SQLite failure")
      expect(error).not.toBeInstanceOf(SessionMarkWriteError)
      expect([f.fault.retired, f.closeCount(), f.real.inTransaction]).toEqual([0, 0, true])
      f.real.exec("ROLLBACK") // The test's cleanup: nothing retired it, so it is still the caller's transaction.
    }
    // An optional failure of the mark step (a local tracking failure whose cleanup works) keeps the record and the adapter.
    Object.assign(f.fault, { enabled: true, armed: false, unwind: "NEVER", fired: { insert: 0, unwind: 0, rollback: 0 } })
    const started = f.store.startObservation(actor("A"), startData("c9"), { author: author(2) })
    Object.assign(f.fault, { enabled: false, armed: false })
    expect(f.fault.fired.insert).toBeGreaterThan(0)
    expect(started.id).toBeDefined()
    expect([f.fault.retired, f.closeCount(), f.real.inTransaction]).toEqual([0, 0, false])
    const db = new Database(f.file)
    try { expect(db.query("SELECT COUNT(*) AS n FROM ledger WHERE id=?").get(started.id)).toEqual({ n: 1 }) } finally { db.close(true) }
  } finally { f.close() }
})

test("an adapter that cannot be retired never enables marks: the capture argument is ignored on every entry point and no mark statement runs", () => {
  const f = open({ retirable: false })
  try {
    const marked = new Store(f.real) // A retirable Store over the same file, to hold a focus mark and to be the control.
    const action = marked.create("Synthetic", "goal", actor("A"), { author: author(1) })
    const marksBefore = () => { const db = new Database(f.file); try { return db.query("SELECT COUNT(*) AS n FROM session_lifetime_mark").get() as { n: number } } finally { db.close(true) } }
    expect(marksBefore()).toEqual({ n: 1 })
    f.statements.length = 0

    // A different author fingerprint under the same key would block the saved selection if marks were on: here it applies, with no mark.
    const started = f.store.startObservation(actor("A"), startData("c1"), { author: author(2) })
    expect(started.action_id).toBe(action.id)
    f.store.finishObservation(actor("A"), { ...startData("c1"), phase: "finished", result_digest: "r".repeat(64), status: "completed" }, true, true, { copy: true })
    f.store.record(actor("A"), undefined, { kind: "claim", statement: "claim" }, { author: author(2), provenance: "implicit" })
    f.store.select("B", { action_id: action.id }, { author: author(2) })
    f.store.savePlan(action.id, 0, NODES, actor("A"), { author: author(2) })
    f.store.create("Other", "goal", actor("C"), { author: author(2) })
    expect(f.statements.filter(statement => /session_lifetime_mark|session_fingerprint_key/.test(statement))).toEqual([])
    expect(marksBefore()).toEqual({ n: 1 })

    // Control: the same start through the retirable adapter is blocked and writes its author mark.
    const blocked = marked.startObservation(actor("A"), startData("c2"), { author: author(2) })
    expect(blocked.action_id).toBeUndefined()
    expect(marksBefore().n).toBeGreaterThan(1)
  } finally { f.close() }
})

// ---- the adapter itself -------------------------------------------------------------------------------------------------------------

test("retire latches before it closes, closes once, swallows a failed close without retrying, and leaves shutdown idempotent", () => {
  const dir = mkdtempSync(join(tmpdir(), "loom-retire-"))
  try {
    // Latched before the force-close, whatever the close then does.
    const a = new Database(join(dir, "a.sqlite")), adapterA = sqliteConnection(a)
    let during: unknown, closesA = 0
    const closeA = a.close.bind(a)
    a.close = ((throwOnError?: boolean) => { closesA++; during = thrown(() => adapterA.exec("SELECT 1")); return closeA(throwOnError) }) as typeof a.close
    adapterA.retire(); adapterA.retire()
    expect(during).toBeInstanceOf(SqlAdapterRetiredError)
    expect(closesA).toBe(1)
    expect(() => { a.close(true); a.close() }).not.toThrow() // The owner's own shutdown.

    // A close that fails is swallowed, never retried, and the adapter is retired regardless.
    const b = new Database(join(dir, "b.sqlite")), adapterB = sqliteConnection(b)
    let closesB = 0
    const closeB = b.close.bind(b)
    b.close = (() => { closesB++; throw nested() }) as typeof b.close
    expect(() => adapterB.retire()).not.toThrow()
    expect(() => adapterB.retire()).not.toThrow()
    expect(closesB).toBe(1)
    const refused = thrown(() => adapterB.prepare("SELECT 1").get())
    expect(refused).toBeInstanceOf(SqlAdapterRetiredError)
    expect(String((refused as Error).stack)).not.toContain(SECRET)
    b.close = closeB; b.close(true)

    // Retiring after the owner already closed is a no-op.
    const c = new Database(join(dir, "c.sqlite")), adapterC = sqliteConnection(c)
    c.close(true)
    expect(() => adapterC.retire()).not.toThrow()
    expect(thrown(() => adapterC.exec("SELECT 1"))).toBeInstanceOf(SqlAdapterRetiredError)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test("a live adapter behaves exactly as before: reads, writes, prepared handles and the transaction getter pass through", () => {
  const dir = mkdtempSync(join(tmpdir(), "loom-live-"))
  const db = new Database(join(dir, "x.sqlite"))
  try {
    const sql = sqliteConnection(db)
    sql.exec("CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)")
    expect(sql.inTransaction).toBe(false)
    sql.exec("BEGIN IMMEDIATE")
    expect(sql.inTransaction).toBe(true)
    const insert = sql.prepare("INSERT INTO t(id,v) VALUES(?,?)")
    insert.run(1, "one"); insert.run(2, "two")
    sql.exec("COMMIT")
    expect(sql.prepare("SELECT v FROM t WHERE id=?").get(2)).toEqual({ v: "two" })
    expect(sql.prepare("SELECT id FROM t ORDER BY id").all()).toEqual([{ id: 1 }, { id: 2 }])
    expect((thrown(() => insert.run(1, "dup")) as { code?: string }).code).toBe("SQLITE_CONSTRAINT_PRIMARYKEY")
  } finally { db.close(true); rmSync(dir, { recursive: true, force: true }) }
})
