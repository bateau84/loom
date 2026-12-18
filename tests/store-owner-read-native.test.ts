import { afterEach, describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createRootsSourceBridge } from "../src/roots-source-bridge.js"
import { withOwnerSnapshots } from "../src/semantic-reader.js"
import type { WitnessIncarnation } from "../src/session-witness.js"
import { SqlAdapterRetiredError, sqliteConnection } from "../src/sqlite-connection.js"
import { OwnerReadUnavailable, Store, type RetirableSQL, type SQL } from "../src/store.js"

// ADR-016: `Store.ownerRead`, the one Store-owned outermost read transaction for an isolated owner answer. Every case runs the real Store
// over a real file-backed WAL database through the real bun:sqlite adapter, with a second connection of its own acting as the independent
// writer, and with synthetic data only. Only the external SQLite failure is injected at the adapter (a statement that throws, a connection
// that reports a state it cannot back), never the code under test. The owners (Timeline, O2, O3, statistics) are NOT rewired by this
// change, so the owner-level cases of ADR-016's Confirmation (2, 7 and 8) are exercised here through the Store primitive and the real
// `EngineeringHistory` reads, not through the owner modules.

const SECRET = "ses_PRIVSENT_" + "z".repeat(20)
const nested = () => Object.assign(new Error(`${SECRET} injected SQLite failure`), { code: "SQLITE_IOERR", errno: 10 })
const thrown = (fn: () => unknown): unknown => { try { fn() } catch (error) { return error } return undefined }
const actor = (session_id: string) => ({ session_id, agent: "fixture-engineer" })
const OWNER_SAVEPOINT = /^SAVEPOINT loom_owner_txn_(\d+)$/

/** What the injected connection does, per statement and per state read. Everything is off until a test sets it. */
type Hooks = {
  /** Runs before the statement reaches SQLite, with the statement's text; may throw. */
  exec?: (sql: string) => void
  /** Runs when a statement is prepared, before the real `prepare`; may throw. */
  prepare?: (sql: string) => void
  /** Replaces the `inTransaction` report; may throw. Cleared when the adapter is retired, so a retired adapter answers as it really does. */
  state?: () => boolean | undefined
}

const opened = new Set<Fixture>()
function open(options: { retirable?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "loom-owner-read-"))
  const file = join(dir, "ledger.sqlite")
  const db = new Database(file)
  db.exec("PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL")
  expect((db.query("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode).toBe("wal")
  const real = sqliteConnection(db)
  const hooks: Hooks = {}
  const trace: string[] = []
  let retires = 0
  /** Every statement the Store's adapter is asked to run, in order. A state read is not a statement. */
  const shared = {
    get inTransaction() { return hooks.state ? hooks.state() : real.inTransaction },
    exec: (sql: string) => { trace.push(sql); hooks.exec?.(sql); return real.exec(sql) },
    prepare: (sql: string) => { trace.push(sql); hooks.prepare?.(sql); return real.prepare(sql) },
    ...(options.retirable === false ? {} : { retire: () => { retires++; hooks.state = undefined; real.retire() } }),
  } as RetirableSQL
  const store = new Store(shared)
  // The Store's own containment, counted. The same call still reaches the real implementation.
  const containment = { calls: 0, outcomes: [] as string[] }
  const contain = store.containUnclosedTransaction.bind(store)
  store.containUnclosedTransaction = () => { containment.calls++; const outcome = contain(); containment.outcomes.push(outcome); return outcome }
  // The private witness's port is the Store's way to distrust a witness; an unconfirmed end must invalidate it.
  const invalidated: Array<string | undefined> = []
  const port = store.attachLedgerObserver({ wants: () => false, inserted: () => {}, invalidate: reason => { invalidated.push(reason) } })
  trace.length = 0 // setup statements are not the answer's
  const fixture = {
    dir, file, db, real, shared, hooks, trace, store, containment, invalidated, port,
    retires: () => retires,
    /** An independent writer: its own connection and its own Store on the same file, as a second Loom process would have. */
    second() {
      const other = new Database(file)
      other.exec("PRAGMA busy_timeout=2000")
      const otherStore = new Store(sqliteConnection(other))
      return { db: other, store: otherStore, close: () => other.close(true) }
    },
    /** A fresh connection with no busy wait: what the rest of the world sees of the database. */
    fresh() { const f = new Database(file); f.exec("PRAGMA busy_timeout=0"); return f },
    count: () => (shared.prepare("SELECT count(*) AS n FROM actions").get() as { n: number }).n,
    close() { opened.delete(fixture); try { db.close(true) } catch { /* already retired */ } rmSync(dir, { recursive: true, force: true }) },
  }
  opened.add(fixture)
  return fixture
}
type Fixture = ReturnType<typeof open>
afterEach(() => { for (const f of [...opened]) f.close() })

const COUNT = "SELECT count(*) AS n FROM actions"
const insertAction = (db: Database, id: string) => db.query("INSERT INTO actions(id,data) VALUES(?,?)").run(id, JSON.stringify({ id }))
/** `wal_checkpoint(TRUNCATE)` from a connection of its own: busy 1 means a stuck snapshot or lock still holds the WAL. */
const checkpointBusy = (f: Fixture) => { const c = f.fresh(); try { return (c.query("PRAGMA wal_checkpoint(TRUNCATE)").get() as { busy: number }).busy } finally { c.close(true) } }
const expectFixed = (error: unknown) => {
  expect(error).toBeInstanceOf(OwnerReadUnavailable)
  const e = error as OwnerReadUnavailable
  expect(e.name).toBe("OwnerReadUnavailable")
  expect(e.message).toBe("The Loom Store cannot isolate this read")
  expect((e as { cause?: unknown }).cause).toBeUndefined()
  expect(JSON.stringify(e) + String(e) + (e.stack ?? "")).not.toContain(SECRET)
}
/** The next answer on the same Store succeeds, and nothing was retired or contained for it. */
const expectUsable = (f: Fixture) => {
  const before = f.containment.calls
  f.hooks.exec = undefined; f.hooks.prepare = undefined; f.hooks.state = undefined
  expect(f.shared.inTransaction).toBe(false)
  expect(f.store.ownerRead(() => f.count())).toBe(f.count())
  expect(f.containment.calls).toBe(before)
  expect(f.retires()).toBe(0)
}

describe("clean read (ADR-016 Confirmation 1)", () => {
  test("the trace is exactly SAVEPOINT loom_owner_txn_<n>, the reads, RELEASE of that name; the value is returned and nothing is contained", () => {
    const f = open()
    const value = f.store.ownerRead(() => f.count())
    expect(value).toBe(0)
    expect(f.trace[0]).toMatch(OWNER_SAVEPOINT)
    const name = f.trace[0]!.slice("SAVEPOINT ".length)
    expect(f.trace).toEqual([`SAVEPOINT ${name}`, COUNT, `RELEASE ${name}`])
    expect(f.shared.inTransaction).toBe(false)
    expect(f.containment.calls).toBe(0)
    expect(f.retires()).toBe(0)
    expect(checkpointBusy(f)).toBe(0)
  })

  test("each call names its own savepoint, never the shared loom_owner_read, and never reuses a name", () => {
    const f = open()
    const names: string[] = []
    for (let i = 0; i < 3; i++) {
      f.trace.length = 0
      f.store.ownerRead(() => 1)
      names.push(f.trace[0]!.match(OWNER_SAVEPOINT)![1]!)
    }
    expect(new Set(names).size).toBe(3)
    expect(names.map(Number)).toEqual([...names.map(Number)].sort((a, b) => a - b))
    // A second Store in the same process continues the same counter.
    const other = open()
    other.store.ownerRead(() => 1)
    expect(names).not.toContain(other.trace[0]!.match(OWNER_SAVEPOINT)![1]!)
    expect([...f.trace, ...other.trace].some(sql => sql.includes("loom_owner_read"))).toBe(false)
  })

  test("a value that is falsy or nullish is returned as it is", () => {
    const f = open()
    for (const value of [0, "", false, null, undefined]) expect(f.store.ownerRead(() => value)).toBe(value as never)
    expect(f.containment.calls).toBe(0)
  })
})

describe("one snapshot (ADR-016 Confirmation 10, at the Store primitive)", () => {
  test("a second writer committing at every read point changes nothing the read sees; its rows are there for the next read, and it was never blocked", () => {
    const f = open()
    const writer = f.second()
    try {
      const seen = f.store.ownerRead(() => {
        const reads: number[] = [f.count()]
        for (let i = 0; i < 3; i++) { insertAction(writer.db, `w${i}`); reads.push(f.count()) }
        return reads
      })
      expect(seen).toEqual([0, 0, 0, 0])
      expect(f.store.ownerRead(() => f.count())).toBe(3)
      expect(checkpointBusy(f)).toBe(0)
    } finally { writer.close() }
  })

  test("the real EngineeringHistory.sessionActions read inside the owner read is one snapshot while a second Store commits new tied Actions at every later read", () => {
    const f = open()
    const writer = f.second()
    try {
      f.store.create("Baseline", "goal", actor("S1"))
      let prepares = 0
      f.hooks.prepare = () => {
        if (++prepares === 1) return
        const later = writer.store.create(`Later ${prepares}`, "goal", actor("W"))
        writer.store.record(actor("S1"), { action_id: later.id }, { kind: "claim", statement: "ties S1 to the new Action" })
      }
      const answer = f.store.ownerRead(() => f.store.engineeringHistory.sessionActions({ session_id: "S1" }))
      f.hooks.prepare = undefined
      expect(prepares).toBeGreaterThan(2)
      expect(answer.status).toBe("available")
      expect(answer.status === "available" && answer.actions.map(a => a.title)).toEqual(["Baseline"])
      const next = f.store.ownerRead(() => f.store.engineeringHistory.sessionActions({ session_id: "S1" }))
      expect(next.status === "available" && next.actions.length).toBe(prepares)
    } finally { writer.close() }
  })
})

describe("foreign, busy and unknown connections are refused with no statement (ADR-016 Confirmation 2)", () => {
  const foreign: Array<[string, (f: Fixture) => void]> = [
    ["a plain BEGIN", f => { f.shared.exec("BEGIN") }],
    ["BEGIN IMMEDIATE with an uncommitted INSERT", f => { f.shared.exec("BEGIN IMMEDIATE"); f.shared.prepare("INSERT INTO actions(id,data) VALUES(?,?)").run("uncommitted", "{}") }],
  ]
  for (const [label, begin] of foreign) {
    test(`${label}: no statement, no containment, the other transaction and its row stay, and the row is in no answer`, () => {
      const f = open()
      const writer = f.second()
      try {
        begin(f)
        const before = f.count()
        f.trace.length = 0
        let ran = false
        const error = thrown(() => f.store.ownerRead(() => { ran = true; return f.count() }))
        expectFixed(error)
        expect(ran).toBe(false)
        expect(f.trace).toEqual([])
        expect(f.containment.calls).toBe(0)
        expect(f.retires()).toBe(0)
        expect(f.shared.inTransaction).toBe(true)
        expect(f.count()).toBe(before)
        expect((writer.db.query(COUNT).get() as { n: number }).n).toBe(0) // still uncommitted for everybody else
        f.real.exec("ROLLBACK")
        expectUsable(f)
        expect(f.count()).toBe(0)
      } finally { writer.close() }
    })
  }

  const unknown: Array<[string, () => boolean | undefined]> = [
    ["inTransaction undefined", () => undefined],
    ["a throwing inTransaction getter", () => { throw nested() }],
  ]
  for (const [label, state] of unknown) {
    test(`${label}: no statement, no containment, nothing retired`, () => {
      const f = open()
      f.hooks.state = state
      let ran = false
      const error = thrown(() => f.store.ownerRead(() => { ran = true; return 1 }))
      expectFixed(error)
      expect(ran).toBe(false)
      expect(f.trace).toEqual([])
      expect(f.containment.calls).toBe(0)
      expect(f.retires()).toBe(0)
      expectUsable(f)
    })
  }

  test("a non-retirable adapter: refused with no statement, because an unclosed transaction there could not be contained", () => {
    const f = open({ retirable: false })
    let ran = false
    const error = thrown(() => f.store.ownerRead(() => { ran = true; return 1 }))
    expectFixed(error)
    expect(ran).toBe(false)
    expect(f.trace).toEqual([])
    expect(f.containment.calls).toBe(0)
    expect(f.shared.inTransaction).toBe(false)
  })

  test("outermost only: inside another owner read, inside the bridge's decide and inside a Store transaction it refuses with no statement of its own", () => {
    const f = open()
    // Inside another owner read.
    let inner: unknown
    f.trace.length = 0
    expect(f.store.ownerRead(() => { inner = thrown(() => f.store.ownerRead(() => 1)); return "outer" })).toBe("outer")
    expectFixed(inner)
    expect(f.trace).toHaveLength(2) // the outer SAVEPOINT and RELEASE only
    // Inside the roots source bridge's decide.
    const bridge = createRootsSourceBridge({ reader: () => undefined, projectID: "p", key: () => null, store: f.shared, contain: () => f.store.containUnclosedTransaction() })
    let viaBridge: unknown
    f.trace.length = 0
    expect(thrown(() => bridge.source.decide(() => { viaBridge = thrown(() => f.store.ownerRead(() => 1)); return 1 }))).toBeUndefined()
    expectFixed(viaBridge)
    // The bridge's own owned read is the only one: its savepoint, its hPost read and the RELEASE of that exact name, and nothing from the refused inner call.
    expect(f.trace).toHaveLength(3)
    expect(f.trace[0]).toMatch(/^SAVEPOINT loom_owner_txn_\d+$/)
    expect(f.trace[1]).toContain("sqlite_sequence")
    expect(f.trace[2]).toBe(f.trace[0]!.replace("SAVEPOINT", "RELEASE"))
    // Inside a transaction that is not ours.
    f.shared.exec("BEGIN IMMEDIATE")
    f.trace.length = 0
    expectFixed(thrown(() => f.store.ownerRead(() => 1)))
    expect(f.trace).toEqual([])
    f.real.exec("ROLLBACK")
    expect(f.containment.calls).toBe(0)
  })
})

describe("a nested failure that is swallowed cannot leave the connection open (ADR-016 Confirmation 5)", () => {
  /** An inner `withOwnerSnapshots` failure whose own cleanup then fails too, as `EngineeringHistory` swallows into an `unavailable` value. */
  function injectInnerFailure(f: Fixture, options: { failRead: boolean }) {
    const fired = { read: 0, cleanup: 0 }
    let armed = false, prepares = 0
    f.hooks.exec = sql => {
      if (sql === "SAVEPOINT loom_owner_read") { armed = true; prepares = 0 }
      if (armed && sql.startsWith("ROLLBACK TO loom_owner_read")) { fired.cleanup++; throw nested() }
    }
    f.hooks.prepare = () => { if (options.failRead && armed && ++prepares === 2) { fired.read++; throw nested() } }
    return fired
  }
  const missingIncarnation = {} as unknown as WitnessIncarnation
  const nestedReads: Array<[string, (f: Fixture) => unknown, boolean]> = [
    ["sessionActions", f => f.store.engineeringHistory.sessionActions({ session_id: "S1" }), true],
    ["sessionTimeline", f => f.store.engineeringHistory.sessionTimeline({ session_id: "S1", admitted: [], incarnation: missingIncarnation }), false],
  ]
  for (const [label, nestedRead, failRead] of nestedReads) {
    test(`${label}: the exact-name RELEASE ends the transaction the inner savepoint was left in; the answer is unavailable, nothing is retired, the next answer succeeds`, () => {
      const f = open()
      const writer = f.second()
      try {
        const fired = injectInnerFailure(f, { failRead })
        const answer = f.store.ownerRead(() => { f.count(); return nestedRead(f) }) as { status: string }
        expect(answer.status).toBe("unavailable")
        expect(fired).toEqual({ read: failRead ? 1 : 0, cleanup: 1 }) // the injected failures really ran
        expect(f.shared.inTransaction).toBe(false)
        f.hooks.exec = undefined; f.hooks.prepare = undefined
        expect(thrown(() => f.real.exec("RELEASE loom_owner_read"))).toMatchObject({ message: expect.stringContaining("no such savepoint") })
        insertAction(writer.db, "after")
        expect(checkpointBusy(f)).toBe(0)
        expect(f.containment.calls).toBe(0)
        expectUsable(f)
        expect(f.count()).toBe(1)
      } finally { writer.close() }
    })
  }

  test("RED CONTROL: the same injection under the current top-level withOwnerSnapshots leaves the transaction open and the WAL checkpoint busy", () => {
    const f = open()
    const writer = f.second()
    try {
      const fired = injectInnerFailure(f, { failRead: true })
      const answer = withOwnerSnapshots([f.shared], () => { f.count(); return f.store.engineeringHistory.sessionActions({ session_id: "S1" }) })
      expect(answer.status).toBe("unavailable")
      expect(fired).toEqual({ read: 1, cleanup: 1 })
      expect(f.shared.inTransaction).toBe(true) // the same-name release released only the inner savepoint
      insertAction(writer.db, "after")
      expect(checkpointBusy(f)).toBe(1)
      f.hooks.exec = undefined; f.hooks.prepare = undefined
      f.real.exec("ROLLBACK")
      expect(f.shared.inTransaction).toBe(false)
    } finally { writer.close() }
  })
})

describe("a transaction lost inside the read (ADR-016 Confirmation 6)", () => {
  const reopenings: Array<[string, (f: Fixture) => void]> = [
    ["lost", () => {}],
    ["lost, then reopened by a nested snapshot whose cleanup succeeded", f => { withOwnerSnapshots([f.shared], () => f.count()) }],
    ["lost, then reopened by a nested snapshot whose cleanup failed", f => {
      f.hooks.exec = sql => { if (sql.startsWith("ROLLBACK TO loom_owner_read")) throw nested() }
      expect(thrown(() => withOwnerSnapshots([f.shared], () => { throw new Error("inner") }))).toBeInstanceOf(Error)
      f.hooks.exec = undefined
      expect(f.shared.inTransaction).toBe(true)
    }],
  ]
  for (const [label, reopen] of reopenings) {
    test(`${label}: no value, the fallback ROLLBACK leaves the connection closed, nothing is retired, the next answer succeeds`, () => {
      const f = open()
      const error = thrown(() => f.store.ownerRead(() => {
        f.count()
        f.real.exec("ROLLBACK") // through the raw adapter: the transaction the owner read began is gone
        reopen(f)
        return "a value read across two snapshots"
      }))
      expectFixed(error)
      expect(f.shared.inTransaction).toBe(false)
      expect(f.trace.some(sql => /^RELEASE loom_owner_txn_\d+$/.test(sql))).toBe(true) // the exact name was asked for, and it failed
      expect(f.containment.calls).toBe(0)
      expectUsable(f)
    })
  }
})

describe("SQLite rolls the transaction back by itself inside the read (ADR-016 Confirmation 6, second bullet)", () => {
  // The read swallows a failing statement that SQLite answered with a rollback of the whole transaction: `INSERT OR ROLLBACK` of a duplicate key. Nothing
  // in the test ends the transaction: no ROLLBACK statement was issued, the adapter reports "no transaction" on SQLite's word alone, the row written
  // earlier in the same transaction is gone, and the savepoint the owned read opened no longer exists. A check that only asks "is the connection in a
  // transaction?" would accept the value; the exact-name RELEASE cannot.
  const reopenings: Array<[string, (f: Fixture) => void, boolean]> = [
    ["rolled back by SQLite, not reopened", () => {}, false],
    ["rolled back by SQLite, then reopened by a nested snapshot whose cleanup succeeded", f => { withOwnerSnapshots([f.shared], () => f.count()) }, false],
    ["rolled back by SQLite, then reopened by a nested snapshot whose cleanup failed (the transaction is open again)", f => {
      f.hooks.exec = sql => { if (sql.startsWith("ROLLBACK TO loom_owner_read")) throw nested() }
      expect(thrown(() => withOwnerSnapshots([f.shared], () => { throw new Error("inner") }))).toBeInstanceOf(Error)
      f.hooks.exec = undefined
      expect(f.shared.inTransaction).toBe(true)
    }, true],
  ]
  for (const [label, reopen, stillOpen] of reopenings) {
    test(`${label}: no value, a confirmed end, nothing retired or contained, the rolled-back write is gone, and the next answer succeeds`, () => {
      const f = open()
      f.db.exec("CREATE TABLE auto_probe(id INTEGER PRIMARY KEY); INSERT INTO auto_probe(id) VALUES(1)")
      f.trace.length = 0
      let proof: { failure: unknown; openAfterFailure: boolean | undefined; explicitRollbacks: string[]; rowInsideBefore: number; openAtReturn?: boolean | undefined } | undefined
      const error = thrown(() => f.store.ownerRead(() => {
        f.count() // the snapshot's first read
        f.shared.prepare("INSERT INTO auto_probe(id) VALUES(2)").run() // a write of this transaction, which SQLite will take back
        const rowInsideBefore = (f.shared.prepare("SELECT count(*) AS n FROM auto_probe").get() as { n: number }).n
        const failure = thrown(() => f.shared.prepare("INSERT OR ROLLBACK INTO auto_probe(id) VALUES(1)").run())
        const seen = { failure, openAfterFailure: f.shared.inTransaction, explicitRollbacks: f.trace.filter(sql => /^ROLLBACK/.test(sql)), rowInsideBefore }
        reopen(f)
        proof = { ...seen, openAtReturn: f.shared.inTransaction }
        return "a value read across two snapshots"
      }))
      // SQLite did it: a constraint error, no transaction afterwards, and not one ROLLBACK statement had been issued by anybody.
      expect(proof).toBeDefined()
      expect(proof!.failure).toBeInstanceOf(Error)
      expect(String((proof!.failure as Error).message)).toMatch(/UNIQUE constraint failed: auto_probe\.id/)
      expect(proof!.rowInsideBefore).toBe(2)
      expect(proof!.openAfterFailure).toBe(false)
      expect(proof!.explicitRollbacks).toEqual([])
      expectFixed(error)
      expect(f.shared.inTransaction).toBe(false)
      const release = f.trace.find(sql => /^RELEASE loom_owner_txn_\d+$/.test(sql))
      expect(release).toBe(f.trace[0]!.replace("SAVEPOINT", "RELEASE")) // the exact name was asked for, and SQLite had no such savepoint any more
      expect(thrown(() => f.real.exec(release!))).toMatchObject({ message: expect.stringContaining("no such savepoint") })
      // The fallback ROLLBACK is the owner's own, and it runs only when something is left open.
      expect(f.trace.slice(f.trace.indexOf(release!) + 1).includes("ROLLBACK")).toBe(true)
      expect(proof!.openAtReturn).toBe(stillOpen) // a reopened transaction is what the fallback ROLLBACK really ended; otherwise nothing was open at all
      expect(f.containment.calls).toBe(0)
      expect((f.shared.prepare("SELECT id FROM auto_probe ORDER BY id").all() as Array<{ id: number }>).map(row => row.id)).toEqual([1]) // the rolled-back row is gone
      expect(checkpointBusy(f)).toBe(0)
      expectUsable(f)
    })
  }
})

describe("a failed end that the fallback ROLLBACK confirms (ADR-016 Confirmation 7)", () => {
  test("RELEASE fails: no value, one ROLLBACK, closed, nothing retired or contained, the next answer succeeds", () => {
    const f = open()
    f.hooks.exec = sql => { if (sql.startsWith("RELEASE loom_owner_txn_")) throw nested() }
    const error = thrown(() => f.store.ownerRead(() => f.count()))
    expectFixed(error)
    expect(f.trace.slice(1)).toEqual([COUNT, expect.stringMatching(/^RELEASE loom_owner_txn_\d+$/), "ROLLBACK"])
    expect(f.containment.calls).toBe(0)
    expectUsable(f)
  })

  test("RELEASE and the first ROLLBACK fail, the second ends it: still no value and no containment", () => {
    const f = open()
    let rollbacks = 0
    f.hooks.exec = sql => {
      if (sql.startsWith("RELEASE loom_owner_txn_")) throw nested()
      if (sql === "ROLLBACK" && ++rollbacks === 1) throw nested()
    }
    expectFixed(thrown(() => f.store.ownerRead(() => f.count())))
    expect(f.trace.filter(sql => sql === "ROLLBACK")).toHaveLength(2)
    expect(f.containment.calls).toBe(0)
    expectUsable(f)
  })

  test("RELEASE succeeds but the connection still reports a transaction: no value (the state is checked), and an ended connection is not contained", () => {
    const f = open()
    let lie = true
    f.hooks.exec = sql => { if (sql.startsWith("RELEASE loom_owner_txn_")) f.hooks.state = () => { const said = lie; lie = false; return said ? true : f.real.inTransaction } }
    expectFixed(thrown(() => f.store.ownerRead(() => f.count())))
    expect(f.trace.at(-1)).toBe("ROLLBACK")
    expect(f.containment.calls).toBe(0)
    expectUsable(f)
  })

  test("a failed open: read never runs, no value, nothing retired", () => {
    const f = open()
    f.hooks.exec = sql => { if (sql.startsWith("SAVEPOINT loom_owner_txn_")) throw nested() }
    let ran = false
    expectFixed(thrown(() => f.store.ownerRead(() => { ran = true; return 1 })))
    expect(ran).toBe(false)
    expect(f.containment.calls).toBe(0)
    expectUsable(f)
  })

  for (const [label, make] of [["a pending Promise", () => new Promise(() => {})], ["a resolved Promise", () => Promise.resolve(1)], ["a bare thenable", () => ({ then() {} })]] as Array<[string, () => unknown]>) {
    test(`${label} is a failure, never returned, and the transaction is ended`, () => {
      const f = open()
      expectFixed(thrown(() => f.store.ownerRead(() => make())))
      expect(f.trace.slice(1)).toEqual(["ROLLBACK"])
      expect(f.containment.calls).toBe(0)
      expectUsable(f)
    })
  }

  test("an error the read throws is rethrown unchanged after the end (a RangeError and a TypeError stay visible, and so does a thrown non-error)", () => {
    const f = open()
    for (const error of [new RangeError("range"), new TypeError("type"), "plain string"]) {
      f.trace.length = 0
      expect(thrown(() => f.store.ownerRead(() => { f.count(); throw error }))).toBe(error)
      expect(f.trace.slice(-1)).toEqual(["ROLLBACK"])
      expect(f.shared.inTransaction).toBe(false)
    }
    expect(f.containment.calls).toBe(0)
    expectUsable(f)
  })
})

describe("an end that cannot be confirmed is contained once, by the Store (ADR-016 Confirmation 7)", () => {
  const states: Array<[string, () => boolean | undefined]> = [
    ["inTransaction stays true", () => true],
    ["inTransaction is undefined", () => undefined],
    ["the inTransaction getter throws", () => { throw nested() }],
  ]
  for (const [label, state] of states) {
    test(`RELEASE and both ROLLBACKs fail and ${label}: containment once, the adapter is retired, the witness is invalidated and every later answer refuses`, () => {
      const f = open()
      const writer = f.second()
      try {
        const cached = f.shared.prepare("SELECT 1")
        const read = () => { f.count(); insertAction(writer.db, "committed-by-second-writer"); return "unreleased" }
        f.hooks.exec = sql => {
          if (sql.startsWith("RELEASE loom_owner_txn_")) { if (label !== "inTransaction stays true") f.hooks.state = state }
          if (sql.startsWith("RELEASE loom_owner_txn_") || sql === "ROLLBACK") throw nested()
        }
        const error = thrown(() => f.store.ownerRead(read))
        expectFixed(error)
        expect(f.trace.filter(sql => sql === "ROLLBACK")).toHaveLength(2)
        expect(f.containment).toEqual({ calls: 1, outcomes: ["retired"] })
        expect(f.retires()).toBe(1)
        expect(f.invalidated).toEqual(["rollback-unconfirmed"])
        // The adapter, a cached statement, the getter and the witness all fail closed with the fixed retirement error.
        for (const use of [() => f.shared.exec("SELECT 1"), () => f.shared.prepare("SELECT 1"), () => cached.get(), () => f.shared.inTransaction, () => f.port.inTransaction(), () => f.real.exec("SELECT 1")])
          expect(thrown(use)).toBeInstanceOf(SqlAdapterRetiredError)
        // The force-close released the stuck snapshot: a fresh connection sees the second writer's row and the checkpoint is not busy.
        const fresh = f.fresh()
        try { expect((fresh.query(COUNT).get() as { n: number }).n).toBe(1) } finally { fresh.close(true) }
        expect(checkpointBusy(f)).toBe(0)
        // Every later owner read, and the bridge's hPre and decide, refuse with no statement.
        const before = f.trace.length
        expectFixed(thrown(() => f.store.ownerRead(() => 1)))
        const bridge = createRootsSourceBridge({ reader: () => undefined, projectID: "p", key: () => null, store: f.shared, contain: () => f.store.containUnclosedTransaction() })
        expect(thrown(() => bridge.ledgerBoundary())).toBeInstanceOf(Error)
        expect(thrown(() => bridge.source.decide(() => 1))).toBeInstanceOf(Error)
        expect(f.trace).toHaveLength(before)
        expect(f.containment.calls).toBe(1)
      } finally { writer.close() }
    })
  }

  test("an error the read threw is rethrown even when the end is contained", () => {
    const f = open()
    f.hooks.exec = sql => { if (sql === "ROLLBACK" || sql.startsWith("RELEASE loom_owner_txn_")) throw nested() }
    const error = new RangeError("contract")
    expect(thrown(() => f.store.ownerRead(() => { f.count(); throw error }))).toBe(error)
    expect(f.containment.calls).toBe(1)
    expect(f.retires()).toBe(1)
  })

  test("when the state reads false by the time containment looks, it answers ended and nothing is retired or invalidated", () => {
    const f = open()
    let reads = 0
    f.hooks.exec = sql => {
      if (sql.startsWith("RELEASE loom_owner_txn_")) f.hooks.state = () => { if (++reads === 3) f.real.exec("ROLLBACK"); return f.real.inTransaction }
      if (sql.startsWith("RELEASE loom_owner_txn_") || sql === "ROLLBACK") throw nested()
    }
    expectFixed(thrown(() => f.store.ownerRead(() => f.count())))
    expect(reads).toBe(3) // after each ROLLBACK, then inside containment
    expect(f.containment).toEqual({ calls: 1, outcomes: ["ended"] })
    expect(f.retires()).toBe(0)
    expect(f.invalidated).toEqual([])
    expect(f.real.inTransaction).toBe(false)
    expectUsable(f)
  })
})
