// ADR-016 at the owners: one fault-injecting adapter over the REAL connection of a REAL file-backed WAL Store, and one scenario suite that every owner path
// that reads through `Store.ownerRead` runs. Only the external SQLite failure is injected (a statement that throws, a connection that reports a state it cannot
// back, a transaction ended through the raw adapter): never the owner, the Store or the registry. A second connection to the same file is the independent
// writer. Synthetic data only. The Store primitive's own cases are `store-owner-read-native.test.ts`; this file proves each owner is bound to it.
import { Database } from "bun:sqlite"
import { describe, expect, test } from "bun:test"
import { withOwnerSnapshots } from "../../src/semantic-reader.js"
import { SqlAdapterRetiredError } from "../../src/sqlite-connection.js"
import type { RetirableSQL, Store } from "../../src/store.js"

export const SECRET = "ses_PRIVSENT_" + "z".repeat(20)
export const injected = () => Object.assign(new Error(`${SECRET} injected SQLite failure`), { code: "SQLITE_IOERR", errno: 10 })
export const thrown = (fn: () => unknown): unknown => { try { fn() } catch (error) { return error } return undefined }
const OWNER_SAVEPOINT = /^SAVEPOINT loom_owner_txn_(\d+)$/
const OWNER_RELEASE = /^RELEASE loom_owner_txn_(\d+)$/

/** What the injected connection does, per statement and per state read. Everything is off until a test sets it. */
export type Hooks = {
  /** Runs before the statement reaches SQLite, with its text; may throw. */
  exec?: (sql: string) => void
  /** Runs when a statement is prepared, before the real `prepare`; may throw. */
  prepare?: (sql: string) => void
  /** Replaces the `inTransaction` report; may throw. Cleared when the adapter is retired, so a retired adapter answers as it really does. */
  state?: () => boolean | undefined
}

/** The Store's adapter: records every statement it is asked to run (a state read is not a statement) and lets a test fault the external connection. */
export function hookedAdapter(real: RetirableSQL) {
  const hooks: Hooks = {}
  const trace: string[] = []
  let retires = 0
  const shared = {
    get inTransaction() { return hooks.state ? hooks.state() : real.inTransaction },
    exec: (sql: string) => { trace.push(sql); hooks.exec?.(sql); return real.exec(sql) },
    prepare: (sql: string) => { trace.push(sql); hooks.prepare?.(sql); return real.prepare(sql) },
    retire: () => { retires++; hooks.state = undefined; real.retire() },
  } as RetirableSQL
  return { shared, real, hooks, trace, retires: () => retires }
}
export type Hooked = ReturnType<typeof hookedAdapter>

/** The Store's own containment, counted. The same call still reaches the real implementation. */
export function spyContainment(store: Store) {
  const containment = { calls: 0, outcomes: [] as string[] }
  const contain = store.containUnclosedTransaction.bind(store)
  store.containUnclosedTransaction = () => { containment.calls++; const outcome = contain(); containment.outcomes.push(outcome); return outcome }
  return containment
}

/** `wal_checkpoint(TRUNCATE)` from a connection of its own: busy 1 means a stuck snapshot or lock still holds the WAL. */
export function checkpointBusy(file: string): number {
  const c = new Database(file)
  try { c.exec("PRAGMA busy_timeout=0"); return (c.query("PRAGMA wal_checkpoint(TRUNCATE)").get() as { busy: number }).busy } finally { c.close(true) }
}
const ACTIONS = "SELECT count(*) AS n FROM actions"
/** What a fresh connection sees of the database: committed rows only. */
export function committedActions(file: string): number {
  const c = new Database(file)
  try { c.exec("PRAGMA busy_timeout=0"); return (c.query(ACTIONS).get() as { n: number }).n } finally { c.close(true) }
}
/** A second writer on the same file, as a second Loom process would be. */
export function peerInsert(file: string, id: string) {
  const c = new Database(file)
  try { c.exec("PRAGMA busy_timeout=2000"); c.query("INSERT INTO actions(id,data) VALUES(?,?)").run(id, JSON.stringify({ id })) } finally { c.close(true) }
}

/** Runs `action` once, at the first prepared statement after the owner's read transaction opened, i.e. while that owner read is running. */
export function whileReading(h: Hooked, action: () => void) {
  let armed = false, fired = false
  h.hooks.exec = sql => { if (OWNER_SAVEPOINT.test(sql)) armed = true }
  h.hooks.prepare = () => { if (armed && !fired) { fired = true; action() } }
  return { fired: () => fired }
}

/** For each owned read of a trace, in order, how many statements (prepared or executed, nested snapshots' included) run strictly inside it: its read points. */
export function readPoints(trace: readonly string[]): number[] {
  const points: number[] = []
  let open: string | undefined
  for (const sql of trace) {
    const begun = OWNER_SAVEPOINT.exec(sql)
    if (begun) { open = begun[1]; points.push(0); continue }
    if (open !== undefined && sql === `RELEASE loom_owner_txn_${open}`) { open = undefined; continue }
    if (open !== undefined) points[points.length - 1]!++
  }
  return points
}

/**
 * Runs `action` once, immediately before the `point`-th statement (1-based, as `readPoints` counts) inside the `read`-th owned read (1-based) that
 * follows: a second writer committing at exactly that read point. Counting starts when this is called.
 */
export function atReadPoint(h: Pick<Hooked, "hooks">, read: number, point: number, action: () => void) {
  let opens = 0, inside = false, seen = 0, fired = false
  const onStatement = (sql: string) => {
    if (OWNER_SAVEPOINT.test(sql)) { opens++; inside = opens === read; seen = 0; return }
    if (OWNER_RELEASE.test(sql)) { inside = false; return }
    if (inside && ++seen === point && !fired) { fired = true; action() }
  }
  h.hooks.exec = onStatement
  h.hooks.prepare = onStatement
  return { fired: () => fired }
}

/** Every owned read in a trace is outermost, closed by its own exact name, never reuses a name; and no `loom_owner_read` savepoint is the outermost one. */
export function ownedReads(trace: readonly string[]): string[] {
  const names: string[] = []
  let open: string | undefined, bridge = false
  for (const sql of trace) {
    const begun = OWNER_SAVEPOINT.exec(sql)
    if (begun) { expect(open, "an owned read is outermost").toBeUndefined(); open = begun[1]; names.push(begun[1]!); continue }
    const ended = OWNER_RELEASE.exec(sql)
    if (ended) { expect(open, "the exact name closes it").toBe(ended[1]); open = undefined; continue }
    if (sql === "BEGIN" || sql === "BEGIN IMMEDIATE") bridge = true
    if (sql === "COMMIT") bridge = false
    if (sql === "SAVEPOINT loom_owner_read") expect(open !== undefined || bridge, "a top-level loom_owner_read snapshot is not an owned read").toBe(true)
  }
  expect(open, "every owned read was closed").toBeUndefined()
  expect(new Set(names).size, "no name is reused").toBe(names.length)
  return names
}

/** One owner path: an answer it gives from a fresh call over the fixture's Store, the answer it gives when its read is served, and the one it gives when its read is refused or dropped. */
export type OwnerPath = {
  /** Anything the answer needs that itself reads the Store (a registry observation, a high-water mark): done before the answer's statements are counted. */
  before?: () => void
  run: () => unknown
  served: (answer: any) => void
  refused: (answer: any) => void
}
export type OwnerFixture = { file: string; hooked: Hooked; store: Store; containment: ReturnType<typeof spyContainment>; path: OwnerPath; close(): void }

/**
 * ADR-016's Confirmation for one owner path: the clean trace; refusal with no statement (a foreign transaction of either kind, a connection that cannot say,
 * a retired or non-retirable adapter); a transaction lost inside the read, with and without a nested snapshot reopening one; a failed end that the fallback
 * ROLLBACK confirms; and an end that cannot be confirmed, contained once. `refused` must hold for every one of them, and no answer may carry SQLite text.
 */
export function ownerReadScenarios(label: string, open: () => OwnerFixture) {
  const noLeak = (answer: unknown) => expect(JSON.stringify(answer) ?? "").not.toContain(SECRET)
  const refusedAnswer = (f: OwnerFixture, answer: unknown) => { f.path.refused(answer); noLeak(answer) }
  /** One answer, with the trace holding only its statements. */
  const ask = async (f: OwnerFixture) => { f.path.before?.(); f.hooked.trace.length = 0; return await f.path.run() }
  /** The next answer on the same Store is served, and nothing was retired or contained for it. */
  const usable = async (f: OwnerFixture) => {
    const before = f.containment.calls
    f.hooked.hooks.exec = undefined; f.hooked.hooks.prepare = undefined; f.hooked.hooks.state = undefined
    expect(f.hooked.shared.inTransaction).toBe(false)
    f.path.served(await ask(f))
    expect(f.containment.calls).toBe(before)
    expect(f.hooked.retires()).toBe(0)
  }

  describe(`${label}: ADR-016 owner read`, () => {
    test("clean: the outermost transaction is SAVEPOINT loom_owner_txn_<n> closed by its exact name, each call has its own n, and nothing is contained", async () => {
      const f = open()
      try {
        f.path.served(await ask(f))
        const first = ownedReads(f.hooked.trace)
        expect(first.length).toBeGreaterThan(0)
        f.path.served(await ask(f))
        const second = ownedReads(f.hooked.trace)
        expect(second.length).toBeGreaterThan(0)
        expect(first.filter(name => second.includes(name))).toEqual([])
        expect(f.hooked.shared.inTransaction).toBe(false)
        expect(f.containment.calls).toBe(0)
        expect(f.hooked.retires()).toBe(0)
        expect(checkpointBusy(f.file)).toBe(0)
      } finally { f.close() }
    })

    const foreign: Array<[string, (f: OwnerFixture) => void]> = [
      ["a plain BEGIN", f => f.hooked.real.exec("BEGIN")],
      ["BEGIN IMMEDIATE with an uncommitted INSERT", f => { f.hooked.real.exec("BEGIN IMMEDIATE"); f.hooked.real.prepare("INSERT INTO actions(id,data) VALUES(?,?)").run("uncommitted", "{}") }],
    ]
    for (const [kind, begin] of foreign) {
      test(`${kind} left open on the shared connection: no statement at all, no containment, the other transaction and its row stay and are in no answer`, async () => {
        const f = open()
        try {
          const committed = committedActions(f.file)
          begin(f)
          refusedAnswer(f, await ask(f))
          expect(f.hooked.trace).toEqual([])
          expect(f.containment.calls).toBe(0)
          expect(f.hooked.retires()).toBe(0)
          expect(f.hooked.shared.inTransaction).toBe(true)
          expect(committedActions(f.file)).toBe(committed) // still uncommitted for everybody else
          f.hooked.real.exec("ROLLBACK")
          await usable(f)
          expect(committedActions(f.file)).toBe(committed)
        } finally { f.close() }
      })
    }

    const unknown: Array<[string, () => boolean | undefined]> = [["inTransaction undefined", () => undefined], ["a throwing inTransaction getter", () => { throw injected() }]]
    for (const [kind, state] of unknown) {
      test(`${kind}: no statement, no containment, nothing retired`, async () => {
        const f = open()
        try {
          f.hooked.hooks.state = state
          refusedAnswer(f, await ask(f))
          expect(f.hooked.trace).toEqual([])
          expect(f.containment.calls).toBe(0)
          expect(f.hooked.retires()).toBe(0)
          await usable(f)
        } finally { f.close() }
      })
    }

    test("a retired adapter and a non-retirable adapter: no statement and no containment", async () => {
      const retired = open()
      try {
        retired.path.before?.()
        retired.hooked.shared.retire()
        retired.hooked.trace.length = 0
        refusedAnswer(retired, await retired.path.run())
        expect(retired.hooked.trace).toEqual([])
        expect(retired.containment.calls).toBe(0)
      } finally { retired.close() }
      const free = open()
      try {
        free.path.before?.()
        delete (free.hooked.shared as { retire?: unknown }).retire
        free.hooked.trace.length = 0
        refusedAnswer(free, await free.path.run())
        expect(free.hooked.trace).toEqual([])
        expect(free.containment.calls).toBe(0)
        expect(free.hooked.shared.inTransaction).toBe(false)
      } finally { free.close() }
    })

    const reopenings: Array<[string, (f: OwnerFixture) => void]> = [
      ["lost", () => {}],
      ["lost, then reopened by a nested snapshot whose cleanup succeeded", f => { withOwnerSnapshots([f.hooked.shared], () => f.hooked.shared.prepare("SELECT 1").get()) }],
      ["lost, then reopened by a nested snapshot whose cleanup failed", f => {
        f.hooked.hooks.exec = sql => { if (sql.startsWith("ROLLBACK TO loom_owner_read")) throw injected() }
        expect(thrown(() => withOwnerSnapshots([f.hooked.shared], () => { throw new Error("inner") }))).toBeInstanceOf(Error)
        f.hooked.hooks.exec = undefined
        expect(f.hooked.shared.inTransaction).toBe(true)
      }],
    ]
    for (const [kind, reopen] of reopenings) {
      test(`the transaction is ${kind} inside the read: no value is released, the end is confirmed, nothing is retired or contained`, async () => {
        const f = open()
        try {
          const lost = whileReading(f.hooked, () => { f.hooked.real.exec("ROLLBACK"); reopen(f) }) // through the raw adapter: the transaction the owner read began is gone
          refusedAnswer(f, await ask(f))
          expect(lost.fired()).toBe(true)
          expect(f.hooked.shared.inTransaction).toBe(false)
          expect(f.hooked.trace.some(sql => OWNER_RELEASE.test(sql)), "the exact name was asked for, and it failed").toBe(true)
          expect(f.containment.calls).toBe(0)
          await usable(f)
        } finally { f.close() }
      })
    }

    test("RELEASE fails and the fallback ROLLBACK confirms the end (the first ROLLBACK may fail too): no value, nothing retired or contained, the next answer is served", async () => {
      for (const failingRollbacks of [0, 1]) {
        const f = open()
        try {
          let rollbacks = 0
          f.hooked.hooks.exec = sql => {
            if (OWNER_SAVEPOINT.test(sql)) rollbacks = 0 // each owned read of the answer meets the same failures
            if (OWNER_RELEASE.test(sql)) throw injected()
            if (sql === "ROLLBACK" && ++rollbacks <= failingRollbacks) throw injected()
          }
          refusedAnswer(f, await ask(f))
          // Every owned read of the answer (an owner may open several, one per read it makes) ended by the fallback: the failed ROLLBACKs, then the one that confirmed.
          const opened = f.hooked.trace.filter(sql => OWNER_SAVEPOINT.test(sql)).length
          expect(opened).toBeGreaterThan(0)
          expect(f.hooked.trace.filter(sql => sql === "ROLLBACK")).toHaveLength(opened * (failingRollbacks + 1))
          expect(f.containment.calls).toBe(0)
          await usable(f)
        } finally { f.close() }
      }
    })

    test("RELEASE succeeds but the connection still reports a transaction: no value (the state is checked), and an ended connection is not contained", async () => {
      const f = open()
      try {
        let lie = true
        f.hooked.hooks.exec = sql => { if (OWNER_RELEASE.test(sql)) f.hooked.hooks.state = () => { const said = lie; lie = false; return said ? true : f.hooked.real.inTransaction } }
        refusedAnswer(f, await ask(f))
        expect(f.hooked.trace[f.hooked.trace.findIndex(sql => OWNER_RELEASE.test(sql)) + 1], "the fallback follows the first RELEASE").toBe("ROLLBACK")
        expect(f.containment.calls).toBe(0)
        await usable(f)
      } finally { f.close() }
    })

    const states: Array<[string, () => boolean | undefined]> = [
      ["inTransaction stays true", () => true], ["inTransaction is undefined", () => undefined], ["the inTransaction getter throws", () => { throw injected() }],
    ]
    for (const [kind, state] of states) {
      test(`an end that cannot be confirmed (RELEASE and both ROLLBACKs fail and ${kind}) is contained once by the Store: the adapter is retired, a peer's commit is visible, and every later answer refuses with no statement`, async () => {
        const f = open()
        try {
          const cached = f.hooked.shared.prepare("SELECT 1")
          const committedBefore = committedActions(f.file)
          const peer = whileReading(f.hooked, () => peerInsert(f.file, "committed-by-second-writer"))
          const exec = f.hooked.hooks.exec!
          f.hooked.hooks.exec = sql => {
            exec(sql)
            if (OWNER_RELEASE.test(sql) && kind !== "inTransaction stays true") f.hooked.hooks.state = state
            if (OWNER_RELEASE.test(sql) || sql === "ROLLBACK") throw injected()
          }
          refusedAnswer(f, await ask(f))
          expect(peer.fired()).toBe(true)
          expect(f.hooked.trace.filter(sql => sql === "ROLLBACK")).toHaveLength(2)
          expect(f.containment).toEqual({ calls: 1, outcomes: ["retired"] })
          expect(f.hooked.retires()).toBe(1)
          for (const use of [() => f.hooked.shared.exec("SELECT 1"), () => f.hooked.shared.prepare("SELECT 1"), () => cached.get(), () => f.hooked.shared.inTransaction])
            expect(thrown(use)).toBeInstanceOf(SqlAdapterRetiredError)
          // The force-close released the stuck snapshot: a fresh connection sees the second writer's commit, and the checkpoint is not busy.
          expect(committedActions(f.file)).toBe(committedBefore + 1)
          expect(checkpointBusy(f.file)).toBe(0)
          // Every later answer refuses with no statement.
          const before = f.hooked.trace.length
          refusedAnswer(f, await f.path.run())
          expect(f.hooked.trace).toHaveLength(before)
          expect(f.containment.calls).toBe(1)
        } finally { f.close() }
      })
    }
  })
}
