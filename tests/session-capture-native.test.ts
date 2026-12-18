// ARS-024 section 14 (ADR-014 slice F5, capture side) conformance C2-C5, C8 and C9 over the REAL components a capture runs on: the real Store over a file-backed WAL
// ledger with the private mark tables, the real `SessionWitness`, the real registry, the real roots-source bridge (so `decide` is a real owned Store read), the real mark
// owner and key, the real `Observer`, and `createSessionCapture` itself. What is scripted is only what the host supplies: the shared placement reader's snapshot of the
// host's placement database (the genuine external system) and the native Session records. The failures are injected at the Store adapter, as a statement or an unconfirmed
// end would fail, never inside the module under test. C1, C6 and C7 through the composition are in `tests/session-marks-plugin-native.test.ts`.
//
// ORACLE. Every stored fingerprint is compared with an HMAC computed HERE from the key row read out of the Store and the ADR's encoding written out again, never with a value
// the code under test returned. Every binding is read from the witness, which verifies each row against the committed ledger.
import { afterEach, describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { createHmac } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Observer } from "../src/context.js"
import type { LookupRead, PlacementRow, SharedReader } from "../src/placement-reader.js"
import { createRootsSourceBridge } from "../src/roots-source-bridge.js"
import { createSessionCapture, type CaptureEntry } from "../src/session-capture.js"
import { bindSessionMarkOwner, type SessionMarkOwner } from "../src/session-mark-owner.js"
import { createSessionRegistry, type SessionRegistry } from "../src/session-registry.js"
import { SessionWitness } from "../src/session-witness.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store, type RetirableSQL } from "../src/store.js"

const PROJECT = "proj_capture"
const DIRECTORY = "/synthetic/work"
const X = "ses_x", Y = "ses_y"
const SLUG: Readonly<Record<string, string>> = { [X]: "brave-otter", [Y]: "calm-heron" }
const T = (n: number) => 1_700_000_000_000 + n * 1000
const BOUNDARY = "SELECT seq FROM sqlite_sequence WHERE name = 'ledger'"
const handleOf = (n: number) => n.toString(16).padStart(64, "0")

type Faults = {
  /** Called with every prepared statement; the nth boundary read etc. are chosen by the test. */
  prepare?: (sql: string) => boolean
  /** The end of the owned read (`RELEASE loom_owner_txn_`) and the ROLLBACK both fail: an end that cannot be confirmed. */
  stuck: boolean
  retired: number
}

class World {
  readonly dir = mkdtempSync(join(tmpdir(), "loom-capture-"))
  readonly path = join(this.dir, "ledger.sqlite")
  readonly db = new Database(this.path)
  readonly faults: Faults = { stuck: false, retired: 0 }
  readonly abort = new AbortController()
  readonly raw = sqliteConnection(this.db)
  readonly conn: RetirableSQL
  readonly store: Store
  readonly witness: SessionWitness
  readonly observer: Observer
  readonly registry: SessionRegistry
  readonly owner: SessionMarkOwner
  readonly capture
  /** What the shared reader and the registry were asked, in total. */
  readonly calls = { lookups: 0, observe: 0, snapshot: 0, decide: 0, issue: 0 }
  /** Native creation time per id, the placement's `slug` lookup and what the scripted reader says. */
  readonly created = new Map<string, number>([[X, T(1)], [Y, T(2)]])
  readonly lookupAs = new Map<string, "absent" | "mismatch" | string>()
  readonly unplaced = new Set<string>()
  down = false

  constructor() {
    const raw = this.raw
    const faults = this.faults
    this.conn = {
      retire: () => { faults.retired++; raw.retire() },
      get inTransaction(): boolean { return raw.inTransaction as boolean },
      exec: sql => {
        if (faults.stuck && (sql.startsWith("RELEASE loom_owner_txn_") || sql === "ROLLBACK")) throw new Error("injected end failure")
        return raw.exec(sql)
      },
      prepare: sql => { if (faults.prepare?.(sql)) throw new Error("injected statement failure"); return raw.prepare(sql) },
    }
    this.store = new Store(this.conn, "scope", true, { sessionMarks: "install" })
    this.witness = SessionWitness.start(this.store)
    this.abort.signal.addEventListener("abort", () => this.witness.dispose(), { once: true })
    this.observer = new Observer(this.store)
    const reader = this.reader()
    const owner = bindSessionMarkOwner({ qualification: { capability: "session-fingerprint-read", hostVersion: "2.6.1", sqliteVersion: "3.53.4" },
      store: this.store, reader: reader as never, projectID: PROJECT, lifetime: this.abort.signal })
    this.owner = owner
    const bridge = createRootsSourceBridge({ reader: () => reader, projectID: PROJECT, store: this.conn, contain: () => this.store.containUnclosedTransaction(), key: () => owner.key() })
    let minted = 0
    const real = createSessionRegistry({ signal: this.abort.signal, ledgerBoundary: bridge.ledgerBoundary, mint: () => handleOf(++minted) })
    this.registry = { ...real,
      observe: () => { this.calls.observe++; return real.observe() },
      issueAnswer: input => { this.calls.issue++; return real.issueAnswer(input) } }
    this.real = real
    this.capture = createSessionCapture({ registry: this.registry, witness: this.witness, owner: () => this.owner,
      source: { snapshot: records => { this.calls.snapshot++; return bridge.source.snapshot(records) }, decide: run => { this.calls.decide++; return bridge.source.decide(run) } } })
    this.bridge = bridge
  }
  readonly real: SessionRegistry
  readonly bridge: ReturnType<typeof createRootsSourceBridge>

  private reader(): Pick<SharedReader, "readLookup" | "state"> & { engine: { sqliteVersion: string } } {
    return {
      engine: { sqliteVersion: "3.53.4" },
      state: () => "ready",
      readLookup: (request): LookupRead => {
        if (request.kind !== "ordinary") throw new Error("fixture: ordinary lookups only")
        this.calls.lookups++
        const ids = request.sessions.map(session => session.id as string)
        if (this.down) return { placement: { available: false, reason: "busy", latched: false, evidence: {} }, lookup: { available: false, reason: "placement-unavailable" } }
        const rows: PlacementRow[] = ids.filter(id => !this.unplaced.has(id)).map(id => ({ id, projectID: PROJECT, workspaceType: "null", directory: DIRECTORY, timeUpdated: this.updated(id) }))
        const results = new Map<string, { state: "slug"; slug: string } | { state: "mismatch" }>()
        for (const id of ids) {
          const mode = this.lookupAs.get(id)
          if (mode === "absent") continue
          results.set(id, mode === "mismatch" ? { state: "mismatch" } : { state: "slug", slug: mode ?? SLUG[id]! })
        }
        return { placement: { available: true, rows, evidence: {} }, lookup: { available: true, results } }
      },
    }
  }
  /** Always an integer: only `time.created` is made invalid by a test, so placement still admits the Session and the registry is the one that refuses the read. */
  updated = (id: string) => Math.trunc(this.created.get(id)!) + 5
  native(id: string, over: Record<string, unknown> = {}) {
    return { id, projectID: PROJECT, location: { directory: DIRECTORY }, time: { created: this.created.get(id)!, updated: this.updated(id) }, ...over }
  }
  actor = (id: string) => ({ session_id: id, agent: "author" })
  /** One witness-bound `result` record by `id`, through `entry`. Returns its record id. */
  write(entry: CaptureEntry, id = X, native: Record<string, unknown> = this.native(id)) {
    return entry.bound(id, native, marks => this.store.record(this.actor(id), undefined, { kind: "result", statement: "s" }, marks.record("explicit"))).id
  }
  /** The `g` bound to each admitted row of `id`, in order, and null for an unbound one. */
  bindings = (id: string) => this.witness.admittedRows(id).map(row => (row.binding === null || row.binding === undefined ? null : row.binding.g))
  key = () => { const row = this.ro("SELECT key FROM session_fingerprint_key")[0] as { key: Uint8Array } | undefined; return row ? Buffer.from(row.key) : undefined }
  ro(sql: string, ...params: unknown[]) { const db = new Database(this.path, { readonly: true }); try { return db.query(sql).all(...(params as never[])) as Record<string, unknown>[] } finally { db.close() } }
  /** The direct author mark of ledger row `id`: the hex fingerprint, or undefined when it has none. */
  authorMark = (recordID: string) => (this.ro(`SELECT hex(m.fp) AS fp, hex(m.key_id) AS key_id FROM session_lifetime_mark m JOIN ledger l ON m.subject='ledger' AND m.subject_id=l.seq
    WHERE l.id=? AND m.role='author' AND m.kind='direct'`, recordID)[0] as { fp: string; key_id: string } | undefined)
  close() { if (!this.abort.signal.aborted) this.abort.abort(); try { this.db.close(true) } catch { /* retired */ } rmSync(this.dir, { recursive: true, force: true }) }
}
const worlds: World[] = []
const world = () => { const w = new World(); worlds.push(w); return w }
afterEach(() => { for (const w of worlds.splice(0)) w.close() })

const field = (text: string) => { const body = Buffer.from(text, "utf8"), length = Buffer.alloc(4); length.writeUInt32BE(body.length); return Buffer.concat([length, body]) }
/** The ADR's encoding, written out again here: raw domain tag, then u32-big-endian length-prefixed UTF-8 fields. */
const expected = (key: Buffer, id: string, created: number) =>
  createHmac("sha256", key).update("loom.session-fp.v1", "utf8").update(field(id)).update(field(SLUG[id]!)).update(field(String(created))).digest("hex").toUpperCase()

describe("C2 binding by outcome, with the real registry, bridge, Store and witness", () => {
  test("T1 binds g 0, T2 keeps it, T4 binds g + 1; each row carries the author mark (C3: one lookup per write, mark equals the oracle and the issued read)", () => {
    const w = world()
    expect(w.witness.state).toBe("active")
    const a = w.write(w.capture.enter())
    const b = w.write(w.capture.enter())
    w.created.set(X, T(9)) // the same ID, a new creation time: a new lifetime
    const c = w.write(w.capture.enter())
    expect(w.bindings(X)).toEqual([0, 0, 1])
    expect(w.real.size()).toEqual({ ids: 1, generations: 2 })
    expect(w.calls).toMatchObject({ lookups: 3, snapshot: 3, decide: 3, issue: 3, observe: 3 }) // C3: exactly one reader lookup per witness-bound write
    expect(w.authorMark(a)!.fp).toBe(expected(w.key()!, X, T(1)))
    expect(w.authorMark(b)!.fp).toBe(expected(w.key()!, X, T(1)))
    expect(w.authorMark(c)!.fp).toBe(expected(w.key()!, X, T(9)))
    // The issued read's `cur` and the stored mark are the same bytes: the generation's own fingerprint is the stored mark (C3).
    const generations = w.real.resolve(handleOf(2))!.generations
    expect(Buffer.from(generations[1]!.fp!).toString("hex").toUpperCase()).toBe(w.authorMark(c)!.fp)
    expect(Buffer.from(generations[1]!.keyId!).toString("hex").toUpperCase()).toBe(w.authorMark(c)!.key_id)
  })

  test("an admitted Session whose lookup is absent, or whose slug the fingerprint refuses (U+FFFD, V34), is still bound with no author mark; a changed creation time then binds g + 1", () => {
    const w = world()
    w.lookupAs.set(X, "absent")
    const a = w.write(w.capture.enter())
    w.lookupAs.set(X, "bad�slug")
    w.created.set(X, T(5))
    const b = w.write(w.capture.enter()) // T4: another creation time, no fingerprint
    expect(w.bindings(X)).toEqual([0, 1])
    expect([w.authorMark(a), w.authorMark(b)]).toEqual([undefined, undefined])
    expect(w.real.resolve(handleOf(2))!.generations.map(generation => generation.fp)).toEqual([null, null])
  })

  type Miss = [name: string, arrange: (w: World) => void, expect: { issues: number; mark: boolean; ids: number; binding: number | null }]
  const misses: Miss[] = [
    // T3: a null baseline against a known one is unverified: unbound, the mark kept, the handle and generation kept.
    ["T3 (a generation with no baseline, then a known fingerprint)", w => { w.lookupAs.set(X, "absent"); w.write(w.capture.enter()); w.lookupAs.delete(X) }, { issues: 2, mark: true, ids: 1, binding: null }],
    ["T7 (the lookup says mismatch)", w => { w.lookupAs.set(X, "mismatch") }, { issues: 1, mark: false, ids: 0, binding: null }],
    ["a refused read (a creation time that is not a safe integer)", w => { w.created.set(X, 1.5) }, { issues: 1, mark: false, ids: 0, binding: null }],
    ["X not admitted by the snapshot", w => { w.unplaced.add(X) }, { issues: 0, mark: false, ids: 0, binding: null }],
    ["placement unavailable from the shared reader", w => { w.down = true }, { issues: 0, mark: false, ids: 0, binding: null }],
  ]
  for (const [name, arrange, want] of misses) {
    test(`optional miss, ${name}: the record is written unbound, the Store and bridge stay usable, and the next capture binds`, () => {
      const w = world()
      arrange(w)
      const entry = w.capture.enter()
      const before = w.real.size()
      const id = w.write(entry)
      expect(w.bindings(X).at(-1)).toBe(want.binding)
      expect(Boolean(w.authorMark(id))).toBe(want.mark)
      expect(w.calls.issue).toBe(want.issues)
      expect(w.real.size().ids).toBe(want.ids)
      if (want.ids === 0) expect(w.real.size()).toEqual(before) // a refused read changes no registry state
      expect(w.bridge.retired()).toBe(false)
      // Not latched, not retired: the next capture of the same Session runs normally.
      w.lookupAs.delete(X); w.unplaced.clear(); w.down = false; w.created.set(X, T(1))
      w.write(w.capture.enter())
      expect(w.witness.state).toBe("active")
      expect(w.witness.admittedRows(X)).toHaveLength(name.startsWith("T3") ? 3 : 2)
    })
  }

  test("T3 keeps the handle and the generation and raises lastObs; T6 (a) leaves the registry as it was", () => {
    const w = world()
    w.lookupAs.set(X, "absent")
    w.write(w.capture.enter()) // T1 with no baseline
    w.lookupAs.delete(X)
    w.write(w.capture.enter()) // T3: the baseline is set once, the handle is kept
    const generation = w.real.resolve(handleOf(1))!.generations[0]!
    expect(w.real.size()).toEqual({ ids: 1, generations: 1 })
    expect(generation.lastObs).toBe(1)
    // T6 (a): an answer that began before the generation G was created, and sees a different creation time, is stale: nothing is issued.
    const older = w.capture.enter() // obs 2
    const newer = w.capture.enter() // obs 3
    w.created.set(X, T(8))
    w.write(newer) // T4, g 1, obs 3
    w.created.set(X, T(1))
    const stale = w.write(older)
    expect(w.bindings(X)).toEqual([0, null, 1, null])
    expect(w.real.size()).toEqual({ ids: 1, generations: 2 })
    expect(Boolean(w.authorMark(stale))).toBe(true) // stale evidence still has its own author mark
  })

  test("a statement-local failure of the ledger-boundary read gives no observation: nothing is issued, the record is written unbound with its mark, and the next capture binds", () => {
    const w = world()
    let failBoundary = true
    w.faults.prepare = sql => sql === BOUNDARY && failBoundary
    const entry = w.capture.enter()
    expect(w.calls.observe).toBe(1)
    failBoundary = false
    const id = w.write(entry)
    expect(w.calls.issue).toBe(0)
    expect(w.bindings(X)).toEqual([null])
    expect(Boolean(w.authorMark(id))).toBe(true)
    w.write(w.capture.enter())
    expect(w.bindings(X)).toEqual([null, 0])
  })

  test("a decide whose own read ended and was confirmed (hPost fails inside it) refuses: unbound with the mark, not latched, and the registry keeps no state", () => {
    const w = world()
    const entry = w.capture.enter()
    let reads = 0
    w.faults.prepare = sql => sql === BOUNDARY && ++reads === 1 // the first boundary read after the observation is decide's hPost
    const id = w.write(entry)
    expect(w.calls.decide).toBe(1)
    expect(w.bindings(X)).toEqual([null])
    expect(Boolean(w.authorMark(id))).toBe(true)
    expect(w.real.size()).toEqual({ ids: 0, generations: 0 })
    expect(w.bridge.retired()).toBe(false)
    w.faults.prepare = undefined
    w.write(w.capture.enter())
    expect(w.bindings(X)).toEqual([null, 0])
  })

  test("existing stop: after the lifetime aborted, capture calls no registry, snapshot or decide, and the write runs as with tracking off: unbound, no mark, not witnessed", () => {
    const w = world()
    const entry = w.capture.enter()
    w.write(entry)
    const before = { ...w.calls }
    w.abort.abort()
    expect(w.owner.state()).toEqual({ status: "off", reason: "closed" })
    const id = w.write(w.capture.enter())
    expect(w.calls).toEqual(before)
    expect(w.authorMark(id)).toBeUndefined()
    expect(w.ro("SELECT count(*) AS n FROM ledger WHERE id=?", id)[0]!.n).toBe(1) // written
    expect(w.witness.admittedRows(X)).toEqual([]) // disposed: nothing is admitted or kept
  })
})

describe("C4 one issuance per observation", () => {
  test("two witness-bound writes of one event call issueAnswer once; the second row is unbound, has its own author mark, and no TypeError escapes", () => {
    const w = world()
    const entry = w.capture.enter()
    const first = w.write(entry)
    const second = w.write(entry)
    expect(w.calls.issue).toBe(1)
    expect(w.bindings(X)).toEqual([0, null])
    expect([Boolean(w.authorMark(first)), Boolean(w.authorMark(second))]).toEqual([true, true])
    expect(w.calls.lookups).toBe(2) // each write has its own one snapshot; the observation is what is spent
  })

  test("a first write with no issuable read still spends the event's observation, so a later write cannot reuse it", () => {
    const w = world()
    const entry = w.capture.enter()
    w.unplaced.add(X)
    w.write(entry)
    w.unplaced.clear()
    w.write(entry)
    expect(w.calls.issue).toBe(0)
    expect(w.bindings(X)).toEqual([null, null])
  })
})

describe("C5 finish takes its binding from its paired start and does no capture work of its own", () => {
  const event = (id: string, session = X) => ({ sessionID: session, agent: "author", messageID: "m", id, tool: "shell", input: { command: "x" } })
  const start = (w: World, e: ReturnType<typeof event>, native = w.native(e.sessionID)) => w.capture.enter().bound(e.sessionID, native, marks => w.observer.before(e, marks.author()))
  const finish = (w: World, e: ReturnType<typeof event>) =>
    w.witness.bound(e.sessionID, () => w.observer.after({ ...e, status: "completed", result: { content: "done" } } as never, true, w.owner.finish()), "from-paired-start")

  test("a paired finish carries its start's g, and the finish makes no observe, snapshot, decide or reader call", () => {
    const w = world()
    start(w, event("c1"))
    const before = { ...w.calls }
    finish(w, event("c1"))
    expect(w.bindings(X)).toEqual([0, 0])
    expect(w.calls).toEqual(before)
  })

  test("a delayed finish never acquires a replacement's generation: after the Session's lifetime changed, the finish still has the start's g", () => {
    const w = world()
    start(w, event("c1"))
    w.created.set(X, T(9))
    w.write(w.capture.enter()) // T4: g 1 is now current
    finish(w, event("c1"))
    expect(w.bindings(X)).toEqual([0, 1, 0])
  })

  test("an unmatched finish, a finish of an unbound start, and a finish of a start this witness never admitted are all unbound", () => {
    const w = world()
    finish(w, event("lone")) // no start
    w.lookupAs.set(X, "mismatch")
    start(w, event("c2")) // T7: an unbound start
    finish(w, event("c2"))
    w.lookupAs.delete(X)
    w.observer.before(event("c3"), w.owner.authored(undefined)) // a start written outside `witness.bound`: never admitted
    finish(w, event("c3"))
    expect(w.bindings(X)).toEqual([null, null, null, null])
    expect(w.witness.admittedRows(X)).toHaveLength(4)
  })

  test("after the witness was invalidated, nothing is admitted or bound, and the finish is still written", () => {
    const w = world()
    start(w, event("c1"))
    w.witness.invalidate("test")
    const written = finish(w, event("c1"))
    expect(written).toBeDefined()
    expect(w.witness.admittedRows(X)).toEqual([])
  })

  test("only the paired finish's own row takes the start's binding: the other rows a write admits stay unbound", () => {
    const w = world()
    start(w, event("c1"))
    const record = w.witness.bound(X, () => {
      w.store.observe(w.actor(X), undefined, { phase: "other" }) // an unrelated row of the same write
      return w.observer.after({ ...event("c1"), status: "completed", result: { content: "done" } } as never, true, w.owner.finish())
    }, "from-paired-start")
    expect(record).toBeDefined()
    expect(w.bindings(X)).toEqual([0, null, 0])
  })
})

describe("C8 failure and retirement", () => {
  test("a write that throws after its insert invalidates the witness, rethrows its own error, and the registry keeps the generation", () => {
    const w = world()
    expect(() => w.capture.enter().bound(X, w.native(X), marks => { w.store.record(w.actor(X), undefined, { kind: "result", statement: "s" }, marks.record("explicit")); throw new Error("after insert") })).toThrow("after insert")
    expect([w.witness.state, w.witness.invalidation]).toEqual(["invalidated", "failure-after-insert"])
    expect(w.real.size()).toEqual({ ids: 1, generations: 1 }) // issuance is not compensated
  })

  test("a rolled-back write leaves no admitted row and no ledger row", () => {
    const w = world()
    w.faults.prepare = sql => sql.startsWith("INSERT INTO session_lifetime_mark")
    expect(() => w.write(w.capture.enter())).toThrow("injected statement failure")
    w.faults.prepare = undefined
    expect(w.ro("SELECT count(*) AS n FROM ledger")[0]!.n).toBe(0)
    expect(w.witness.admittedRows(X)).toEqual([])
    expect(w.real.size()).toEqual({ ids: 1, generations: 1 })
  })

  test("a decide whose end cannot be confirmed retires the adapter once, invalidates the witness and latches the bridge; this write fails, and no later capture runs a statement", () => {
    const w = world()
    const entry = w.capture.enter()
    w.faults.stuck = true
    expect(() => w.write(entry)).toThrow() // a mandatory storage failure of the retired adapter, not a capture miss
    expect(w.faults.retired).toBe(1)
    expect([w.witness.state, w.witness.invalidation]).toEqual(["invalidated", "rollback-unconfirmed"])
    expect(w.bridge.retired()).toBe(true)
    const calls = { ...w.calls }
    w.faults.stuck = false
    expect(() => w.write(w.capture.enter())).toThrow() // every later write is refused by the retired adapter: nothing retries or reopens
    expect(w.faults.retired).toBe(1)
    expect(w.calls.issue).toBe(calls.issue) // nothing was issued after the latch
  })
})

describe("C9 privacy: no binding, g, observation, fingerprint or key reaches an error, a log or a ledger byte", () => {
  test("after bound, refused and failing captures, the ledger bytes, every error and every console line carry none of them", () => {
    const logs: string[] = []
    const spies = (["log", "warn", "error", "info", "debug"] as const).map(name => { const original = console[name]; console[name] = (...args: unknown[]) => { logs.push(args.map(String).join(" ")) }; return () => { console[name] = original } })
    const thrown: string[] = []
    const w = world()
    try {
      w.write(w.capture.enter())
      w.created.set(X, 1.5)
      w.write(w.capture.enter()) // a refused read
      w.created.set(X, T(1)); w.lookupAs.set(X, "mismatch")
      w.write(w.capture.enter()) // T7
      w.faults.prepare = sql => sql === BOUNDARY
      w.write(w.capture.enter()) // observe and decide refused
      w.faults.prepare = undefined
      try { w.capture.enter().bound(X, w.native(X), () => { throw new Error("after insert") }) } catch (error) { thrown.push(String((error as Error).message)) }
    } finally { for (const restore of spies) restore() }
    const key = w.key() ?? Buffer.alloc(0)
    const secrets = [key.toString("hex"), key.toString("hex").toUpperCase(), expected(key, X, T(1)), expected(key, X, T(1)).toLowerCase(), handleOf(1), handleOf(2),
      ...w.witness.admittedRows(X).map(row => (row.binding ? `"g":${row.binding.g}` : ""))].filter(Boolean)
    const ledger = w.ro("SELECT data FROM ledger").map(row => String(row.data)).join("\n")
    for (const secret of secrets) {
      expect(ledger).not.toContain(secret)
      expect([...logs, ...thrown].join("\n")).not.toContain(secret)
    }
    expect(ledger).not.toMatch(/startObs|hPre|hPost|binding|"g":/)
    expect(logs).toEqual([])
  })
})
