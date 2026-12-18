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
import type { LookupRead, PlacementResult, PlacementRow, SharedReader } from "../src/placement-reader.js"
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

/** The states of ARS-024 14.6 in which a REAL owner is not on, plus the owner the placement source has not bound yet (`absent`). */
type OwnerMode = "on" | "absent" | "unqualified" | "reader-unavailable" | "schema-unavailable" | "key-unavailable" | "closed" | "already-bound"

class World {
  readonly dir = mkdtempSync(join(tmpdir(), "loom-capture-"))
  readonly path = join(this.dir, "ledger.sqlite")
  /** Every statement attempt that reaches SQLite on the Store's connection, counted at the database itself (C8: a retired adapter must add none). */
  dbAttempts = 0
  readonly db = this.counted(new Database(this.path))
  /** The SQL the Store and the bridge ran through the shared adapter, in order, whitespace-normalized (C6: an off state adds none of the capture's). */
  readonly trace: string[] = []
  readerState = "ready"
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
  readonly calls = { lookups: 0, reads: 0, observe: 0, snapshot: 0, decide: 0, issue: 0 }
  /** Native creation time per id, the placement's `slug` lookup and what the scripted reader says. */
  readonly created = new Map<string, number>([[X, T(1)], [Y, T(2)]])
  readonly lookupAs = new Map<string, "absent" | "mismatch" | string>()
  readonly unplaced = new Set<string>()
  down = false

  private counted(db: Database): Database {
    for (const method of ["prepare", "query", "exec", "run"] as const) {
      const original = (db[method] as (...args: unknown[]) => unknown).bind(db)
      ;(db as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => { this.dbAttempts++; return original(...args) }
    }
    return db
  }

  constructor(readonly mode: OwnerMode = "on") {
    const raw = this.raw
    const faults = this.faults
    const trace = this.trace
    const normalized = (sql: string) => sql.replace(/\s+/g, " ").trim()
    this.conn = {
      retire: () => { faults.retired++; raw.retire() },
      get inTransaction(): boolean { return raw.inTransaction as boolean },
      exec: sql => {
        trace.push("exec: " + normalized(sql))
        if (faults.stuck && (sql.startsWith("RELEASE loom_owner_txn_") || sql === "ROLLBACK")) throw new Error("injected end failure")
        return raw.exec(sql)
      },
      prepare: sql => { trace.push("prepare: " + normalized(sql)); if (faults.prepare?.(sql)) throw new Error("injected statement failure"); return raw.prepare(sql) },
    }
    // `schema-unavailable`: a Store that was not asked for the private objects, so its owner must come up off.
    this.store = new Store(this.conn, "scope", true, mode === "schema-unavailable" ? undefined : { sessionMarks: "install" })
    this.witness = SessionWitness.start(this.store)
    this.abort.signal.addEventListener("abort", () => this.witness.dispose(), { once: true })
    this.observer = new Observer(this.store)
    if (mode === "reader-unavailable") this.readerState = "latched"
    const reader = this.reader()
    const bind = () => bindSessionMarkOwner({ qualification: { capability: "session-fingerprint-read", hostVersion: mode === "unqualified" ? "" : "2.6.1", sqliteVersion: "3.53.4" },
      store: this.store, reader: reader as never, projectID: PROJECT, lifetime: this.abort.signal })
    if (mode === "key-unavailable") faults.prepare = sql => sql.includes("session_fingerprint_key") // the key cannot be read or created while the owner binds
    if (mode === "already-bound") bind() // a Store is bound once for its whole life: the owner below is the second
    const owner = bind()
    faults.prepare = undefined
    if (mode === "closed") owner.close()
    this.owner = owner
    const bridge = createRootsSourceBridge({ reader: () => reader, projectID: PROJECT, store: this.conn, contain: () => this.store.containUnclosedTransaction(), key: () => owner.lend()?.key ?? null })
    let minted = 0
    const real = createSessionRegistry({ signal: this.abort.signal, ledgerBoundary: bridge.ledgerBoundary, mint: () => handleOf(++minted) })
    this.registry = { ...real,
      observe: () => { this.calls.observe++; return real.observe() },
      issueAnswer: input => { this.calls.issue++; return real.issueAnswer(input) } }
    this.real = real
    this.capture = createSessionCapture({ registry: this.registry, witness: this.witness, owner: mode === "absent" ? () => undefined : () => this.owner,
      source: { snapshot: records => { this.calls.snapshot++; return bridge.source.snapshot(records) }, decide: run => { this.calls.decide++; return bridge.source.decide(run) } } })
    this.bridge = bridge
  }
  readonly real: SessionRegistry
  readonly bridge: ReturnType<typeof createRootsSourceBridge>

  private placementOf(ids: readonly string[]): PlacementResult {
    if (this.down) return { available: false, reason: "busy", latched: false, evidence: {} }
    const rows: PlacementRow[] = ids.filter(id => !this.unplaced.has(id)).map(id => ({ id, projectID: PROJECT, workspaceType: "null", directory: DIRECTORY, timeUpdated: this.updated(id) }))
    return { available: true, rows, evidence: {} }
  }
  private reader(): Pick<SharedReader, "read" | "readLookup" | "state"> & { engine: { sqliteVersion: string } } {
    return {
      engine: { sqliteVersion: "3.53.4" },
      state: () => this.readerState as "ready",
      // The placement-only operation (ARS-025 section 12.3): a capture never takes it while the owner is on, so every case below pins `calls.reads` at zero.
      read: ids => { this.calls.reads++; return this.placementOf(ids) },
      readLookup: (request): LookupRead => {
        if (request.kind !== "ordinary") throw new Error("fixture: ordinary lookups only")
        this.calls.lookups++
        const ids = request.sessions.map(session => session.id as string)
        const placement = this.placementOf(ids)
        if (!placement.available) return { placement, lookup: { available: false, reason: "placement-unavailable" } }
        const results = new Map<string, { state: "slug"; slug: string } | { state: "mismatch" }>()
        for (const id of ids) {
          const mode = this.lookupAs.get(id)
          if (mode === "absent") continue
          results.set(id, mode === "mismatch" ? { state: "mismatch" } : { state: "slug", slug: mode ?? SLUG[id]! })
        }
        return { placement, lookup: { available: true, results } }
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
const world = (mode?: OwnerMode) => { const w = new World(mode); worlds.push(w); return w }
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
    expect(w.calls).toMatchObject({ lookups: 3, reads: 0, snapshot: 3, decide: 3, issue: 3, observe: 3 }) // C3: exactly one reader lookup per witness-bound write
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

// Reviewer assessment e5af6b56 / efb14877 at da80d059: the unissued classes of ARS-024 14.4 and 14.8 C2, each through the capture's own binding, the stored marks and the
// registry's state, with the real registry, bridge, Store and witness. Every expected number below is the one section 5 and V21b / V42 give, not what the code returned.
describe("C2 the T3 variants and T6 clauses b and c, through capture binding, marks and registry state", () => {
  const MARKS_PROBE = (sql: string) => sql.startsWith("SELECT subject, subject_id AS subjectId")
  const generationsOf = (w: World, handleNumber = 1) => w.real.resolve(handleOf(handleNumber))!

  test("T3 with a marksSince of unknown (the intervening-mark probe itself fails): unbound, the author mark kept, the handle and generation kept, lastObs raised, and the next capture binds", () => {
    const w = world()
    w.write(w.capture.enter()) // T1, g 0, startObs 0
    let probes = 0
    w.faults.prepare = sql => { if (!MARKS_PROBE(sql)) return false; probes++; return true }
    const second = w.write(w.capture.enter()) // startObs 1: the probe is `unknown`, so the read is unverified: T3
    w.faults.prepare = undefined
    expect(probes).toBe(1) // the failure really was injected into the probe, once
    expect(w.bindings(X)).toEqual([0, null])
    expect(w.authorMark(second)!.fp).toBe(expected(w.key()!, X, T(1))) // cur is non-null, so the mark is kept
    const kept = generationsOf(w)
    expect([kept.state, kept.generations.length, kept.generations[0]!.lastObs]).toEqual(["current", 1, 1]) // the handle resolves to the same generation; lastObs 0 -> 1
    expect(w.real.size()).toEqual({ ids: 1, generations: 1 })
    expect([w.bridge.retired(), w.witness.state]).toEqual([false, "active"])
    w.write(w.capture.enter()) // the probe works again: T2
    expect(w.bindings(X)).toEqual([0, null, 0])
  })

  test("T3 with a null current against an existing generation with the same creation time: unbound, no author mark, the handle kept, lastObs raised and the baseline not erased", () => {
    const w = world()
    const first = w.write(w.capture.enter()) // T1: the generation's fingerprint is known
    w.lookupAs.set(X, "absent") // the lookup now has no fingerprint for X: cur null, the same creation time
    const second = w.write(w.capture.enter()) // T3
    w.lookupAs.delete(X)
    expect(w.bindings(X)).toEqual([0, null])
    expect(w.authorMark(second)).toBeUndefined() // "cur if non-null, else none"
    const kept = generationsOf(w)
    expect([kept.state, kept.generations.length, kept.generations[0]!.lastObs]).toEqual(["current", 1, 1])
    expect(Buffer.from(kept.generations[0]!.fp!).toString("hex").toUpperCase()).toBe(w.authorMark(first)!.fp) // not downgraded to a null baseline
    w.write(w.capture.enter())
    expect(w.bindings(X)).toEqual([0, null, 0])
  })

  test("T6 (b), V21b: an answer older than G's newest confirmation, reading a changed creation time, is stale: unbound with its own author mark, G0 untouched and current, and a fresh capture then binds g 1", () => {
    const w = world()
    w.write(w.capture.enter()) // G0, startObs 0
    const older = w.capture.enter() // startObs 1
    const newer = w.capture.enter() // startObs 2
    w.write(newer) // T2: G0.lastObs = 2
    const before = JSON.stringify(generationsOf(w).generations)
    w.created.set(X, T(8)) // `older` reads another creation time: `changed`, but 1 < lastObs 2
    const stale = w.write(older)
    expect(w.bindings(X)).toEqual([0, 0, null])
    expect(w.authorMark(stale)!.fp).toBe(expected(w.key()!, X, T(8))) // the stale read still has its own mark
    expect(JSON.stringify(generationsOf(w).generations)).toBe(before) // no registry state changed (no lastObs, no new generation)
    expect(generationsOf(w).state).toBe("current")
    expect([w.real.size(), w.bridge.retired(), w.witness.state]).toEqual([{ ids: 1, generations: 1 }, false, "active"])
    w.write(w.capture.enter()) // startObs 3 >= lastObs: the real change
    expect(w.bindings(X)).toEqual([0, 0, null, 1])
  })

  for (const [name, moveBoundary] of [["hPre equal for P, Q and R", false], ["P's hPre below Q's and R's (another Session wrote in between)", true]] as const) {
    test(`T6 (c), V42 stale-equal A -> B -> A, ${name}: the old read P gets no binding but its own author mark, and G0..G2 are unchanged`, () => {
      const w = world()
      w.write(w.capture.enter()) // G0: created T(1), fingerprint A
      const p = w.capture.enter() // P begins before the change is observed
      if (moveBoundary) w.write(w.capture.enter(), Y, w.native(Y)) // a ledger row moves the boundary, so Q and R take a higher hPre than P
      const q = w.capture.enter(), r = w.capture.enter()
      w.created.set(X, T(9)); w.write(q) // T4: G1, fingerprint B
      w.created.set(X, T(1)); w.write(r) // T4: G2 reads (T(1), A) again, which equals G0's: G2 is not separable
      const before = JSON.stringify(generationsOf(w).generations)
      const stale = w.write(p) // reads (T(1), A): `same` as G2, but P began before G2 was observed and A does not tell G2 from G0
      expect(w.bindings(X)).toEqual([0, 1, 2, null])
      expect(w.authorMark(stale)!.fp).toBe(expected(w.key()!, X, T(1))) // cur is non-null: the mark is kept
      expect(generationsOf(w).generations).toHaveLength(3)
      expect(JSON.stringify(generationsOf(w).generations)).toBe(before) // no lastObs raised, nothing issued
      expect([w.bridge.retired(), w.witness.state]).toEqual([false, "active"])
    })
  }

  test("T6 (c) does not apply to a separable generation (V42's separable variant): P reads B after Q made G1, so P takes T2 and G1's binding", () => {
    const w = world()
    w.write(w.capture.enter()) // G0: A
    const p = w.capture.enter(), q = w.capture.enter()
    w.created.set(X, T(9))
    w.write(q) // T4: G1 = B, which differs from G0's A: separable
    w.write(p) // P also reads B: same, began before G1 was observed, but G1 is separable
    expect(w.bindings(X)).toEqual([0, 1, 1])
    expect(w.real.size()).toEqual({ ids: 1, generations: 2 })
  })
})

describe("C6 every off state of ARS-024 14.6: no observe, snapshot, decide, issuance or reader call, and the Store sees what a write without capture sees", () => {
  const STATES: ReadonlyArray<readonly [OwnerMode, string]> = [
    ["absent", "the placement source has not bound the owner"],
    ["unqualified", "unqualified"],
    ["reader-unavailable", "reader-unavailable"],
    ["schema-unavailable", "schema-unavailable"],
    ["key-unavailable", "key-unavailable"],
    ["closed", "closed"],
    ["already-bound", "already-bound"],
  ]
  /** What a write does with no capture at all: the pre-F5 path (`witness.bound` with no binding, no capture argument). */
  const plain = (w: World, id: string) => w.witness.bound(id, () => w.store.record(w.actor(id), undefined, { kind: "result", statement: "s" })).id
  const marks = (w: World) => { try { return Number(w.ro("SELECT count(*) AS n FROM session_lifetime_mark")[0]!.n) } catch { return 0 } } // the table exists only on an installed Store

  for (const [mode, reason] of STATES) {
    test(`${reason}: two witness-bound writes of one event, a direct mark request and another Session's write call nothing of the capture, bind nothing, and run the statements of a plain write`, () => {
      const w = world(mode), baseline = world(mode)
      if (mode !== "absent" && mode !== "on") expect(w.owner.state()).toEqual({ status: "off", reason: mode })
      w.trace.length = 0; baseline.trace.length = 0
      const entry = w.capture.enter()
      const a = w.write(entry), b = w.write(entry)
      expect(entry.direct(X, w.native(X)).author()).toBeUndefined()
      const c = w.write(w.capture.enter(), Y, w.native(Y))
      plain(baseline, X); plain(baseline, X); plain(baseline, Y)
      expect(w.calls).toEqual({ lookups: 0, reads: 0, observe: 0, snapshot: 0, decide: 0, issue: 0 }) // not one call, of any kind, on the registry, the bridge or the reader
      expect([w.bindings(X), w.bindings(Y)]).toEqual([[null, null], [null]])
      expect([a, b, c].map(id => w.ro("SELECT count(*) AS n FROM ledger WHERE id=?", id)[0]!.n)).toEqual([1, 1, 1]) // every record is written
      expect(marks(w)).toBe(0) // no author mark and no private row of any kind
      expect(w.real.size()).toEqual({ ids: 0, generations: 0 })
      expect(w.trace).toEqual(baseline.trace) // the same statements, in the same order, as a write with no capture
      expect(w.trace.some(sql => /sqlite_sequence|loom_owner_txn_|session_lifetime_mark WHERE/.test(sql))).toBe(false)
    })
  }
})

describe("C8 after retirement nothing runs", () => {
  test("once the bridge latched, every later boundary read, observe, snapshot, decide and capture attempts no statement at the database and no reader lookup; each refusal is a fixed message", () => {
    const w = world()
    const entry = w.capture.enter()
    w.faults.stuck = true
    expect(() => w.write(entry)).toThrow()
    expect(w.bridge.retired()).toBe(true)
    w.faults.stuck = false
    const attempts = w.dbAttempts, calls = { ...w.calls }, statements = w.trace.length // the stuck run's own statements are already counted
    const messages: string[] = []
    const refused = (run: () => unknown) => { try { run() } catch (error) { messages.push(String((error as Error).message)); return true } return false }
    expect(refused(() => w.bridge.ledgerBoundary())).toBe(true)
    expect(refused(() => w.registry.observe())).toBe(true)
    expect(refused(() => w.bridge.source.decide(() => 1))).toBe(true)
    expect(w.bridge.source.snapshot([w.native(X)]).placement.available).toBe(false) // nothing to say, and the reader is not asked
    const later = w.capture.enter() // its observation was refused inside, and swallowed there
    expect(refused(() => w.write(later))).toBe(true) // the mandatory write fails on the retired adapter
    expect(refused(() => w.write(w.capture.enter(), Y, w.native(Y)))).toBe(true)
    expect(w.dbAttempts).toBe(attempts) // not one statement reached SQLite after the latch
    expect(w.trace.slice(statements).every(sql => !/sqlite_sequence|loom_owner_txn_|session_lifetime_mark WHERE/.test(sql))).toBe(true) // and no statement of the capture was even asked of the adapter
    expect([w.calls.lookups, w.calls.issue]).toEqual([calls.lookups, calls.issue])
    expect(w.faults.retired).toBe(1) // the adapter was retired once and nothing retried or reopened
    expect(messages.length).toBeGreaterThan(0)
    for (const message of messages) expect(message).not.toMatch(/ses_|brave|calm|[0-9a-f]{16}|\d{10}/) // no ID, slug, fingerprint, key or time in a refusal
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
