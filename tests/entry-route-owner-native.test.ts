// The entry route's reads and synchronous hand-over (`src/entry-route-owner.ts`; ARS-025 sections 4.4, 12.6 and 12.9, ADR-016) over REAL components: the real Store with its
// private mark tables, the real retained journal projection, the real registry, the real entry codec, the real `createRootsSourceBridge` (so `decide` and the owner method's
// issuance are one actual Store snapshot) and the real owner method `createEntryQuestionLinks`. Only what the native host would supply is scripted: each Session's `get`, the
// path check and the placement reader's snapshot. Nothing is wired to a listener, a route table or the plugin, and no host, user data, network or key store is touched: a
// disposable WAL SQLite file in a private temp directory.
import { afterEach, describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { HISTORY_UNAVAILABLE_BODY } from "../src/foreign-history.js"
import { ENTRY_CHANGED_BODY, ENTRY_ROUTE_FAILED_MESSAGE, ENTRY_UNAVAILABLE_BODY, createEntryRouteOwner, type EntryRouteOwner } from "../src/entry-route-owner.js"
import { createEntryMarks, createEntryQuestionLinks, type EntryQuestionInput } from "../src/entry-question-link.js"
import type { LookupRead, PlacementEvidence, PlacementRow, SharedReader } from "../src/placement-reader.js"
import { createRootsSourceBridge } from "../src/roots-source-bridge.js"
import { createEntryHandles } from "../src/session-catalog.js"
import { UNAVAILABLE_BODY } from "../src/session-journal.js"
import { installSessionMarkSchema, sessionKeyId } from "../src/session-lifetime-marks.js"
import { captureFingerprint, createSessionRegistry, type Evidence, type ScopedSessionRegistry, type SessionRegistry } from "../src/session-registry.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store } from "../src/store.js"
import { hookedAdapter } from "./helpers/owner-read-faults.js"

const PROJECT = "proj_synthetic"
const DIRECTORY = "/synthetic/work"
const X = "ses_viewer" // the viewed Session: it answered the question and its entry is opened
const T = "ses_asker" // t: asked it
const OTHER = "ses_other" // a Session of the host that no request may ever read
const KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1)
const KEY_ID = sessionKeyId(KEY)
const HEX64 = /^[0-9a-f]{64}$/
const actor = (session: string, agent = "fixture-engineer") => ({ session_id: session, agent })
const NO_EVIDENCE: PlacementEvidence = {}
/** A native title that names no ID, so a leak of an ID is never hidden by a title. */
const titleOf = (id: string) => `Title ${id.slice(4)}`

type Row = { created: number; title: string | null; slug: string }

const worlds = new Set<World>()
afterEach(() => { for (const world of [...worlds]) world.close() })

class World {
  readonly dir = mkdtempSync(join(tmpdir(), "loom-entry-route-owner-"))
  readonly db = new Database(join(this.dir, "ledger.sqlite"))
  /** The Store's connection, recording every statement it is asked to run (`hooked.trace`). */
  readonly hooked = hookedAdapter(sqliteConnection(this.db))
  readonly raw = this.hooked.shared
  readonly store: Store
  readonly abort = new AbortController()
  readonly registry: ScopedSessionRegistry
  readonly bridge
  readonly entries = createEntryHandles(this.abort.signal)
  readonly route: EntryRouteOwner
  /** Every input the owner method was handed, in order. */
  readonly inputs: EntryQuestionInput[] = []
  /** What the route did, in order (`live` and `current` included). A microtask marker `tick` follows each `observe`. */
  readonly events: string[] = []
  readonly calls = { get: [] as string[], isLocal: [] as string[], snapshots: [] as string[][], ownerRead: 0, answer: 0 }
  /** What reached the shared reader since the last `reset()`: `read` is the placement-only snapshot, `readLookup` the one that also looks up the fingerprint slug. */
  readonly readerCalls = { read: 0, readLookup: 0 }
  readonly reported: string[] = []
  readonly rows = new Map<string, Row>()
  readonly hidden = new Set<string>()
  readonly unplaced = new Set<string>()
  readonly getRejects = new Set<string>()
  /** What `get` returns for an id instead of its own record (another Session's record). */
  readonly getAs = new Map<string, string>()
  readonly noCreated = new Set<string>()
  placementDown = false
  /** Ids the composition's `foreign` seam classifies `eligible-elsewhere` when the path check refuses them (`hidden`); any other refused id is `refused`. Needs `foreign: true`. */
  readonly elsewhere = new Set<string>()
  readonly verdicts: string[] = []
  /** Every scoped issuance, as `id:scope` per read. */
  readonly scoped: string[][] = []
  verdictThrows = false
  /** Each runs inside the dependency it names. `live` runs after the route's own `registry.live()` has been answered, with that answer unchanged. */
  readonly hooks: { get?: (id: string) => void | Promise<void>; isLocal?: (id: string) => void; snapshot?: (id: string) => void; live?: () => void; afterAnswer?: () => void; scoped?: (input: Parameters<ScopedSessionRegistry["issueScopedAnswer"]>[0]) => void } = {}
  /** The reporter itself is down: every report is recorded, then throws. */
  reportThrows = false
  keyOn: boolean
  private slugs = 0

  constructor(options: { tracking?: boolean; keyOn?: boolean; foreign?: true } = {}) {
    this.keyOn = options.keyOn ?? true
    worlds.add(this)
    this.db.exec("PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL")
    // The private objects move the schema generation, so they are installed into a stopped Store and the Store is opened again (`session-marks-private-state.ts`).
    new Store(this.raw)
    expect(installSessionMarkSchema(this.raw)).toBe("intact")
    this.store = new Store(this.raw)
    this.bridge = createRootsSourceBridge({ reader: () => this.reader, projectID: PROJECT, key: () => (this.keyOn ? KEY : null), store: this.raw, contain: () => this.store.containUnclosedTransaction() })
    this.registry = createSessionRegistry({ signal: this.abort.signal, ledgerBoundary: () => this.bridge.ledgerBoundary() })
    const real = createEntryQuestionLinks({ registry: this.registry, history: this.store.engineeringHistory, entries: this.entries, source: this.bridge.source,
      marks: createEntryMarks(this.raw), tracking: options.tracking ?? true })
    const links = { answer: (input: EntryQuestionInput) => {
      this.events.push("answer"); this.calls.answer++; this.inputs.push(input)
      const result = real.answer(input)
      this.events.push("decided")
      this.hooks.afterAnswer?.()
      queueMicrotask(() => this.events.push("microtask-after-answer"))
      return result
    } }
    // The route is given a tracing view of the SAME registry, store, history and source: every call is delegated, none is replaced.
    const registry: SessionRegistry = { ...this.registry,
      live: () => { this.events.push("live"); const alive = this.registry.live(); this.hooks.live?.(); return alive },
      resolve: handle => { this.events.push("resolve"); return this.registry.resolve(handle) },
      current: handle => { this.events.push("current"); return this.registry.current(handle) },
      observe: () => { const observation = this.registry.observe(); this.events.push("observe"); queueMicrotask(() => this.events.push("tick")); return observation } }
    const entries = { open: (handle: unknown, session: string) => { this.events.push("open"); return this.entries.open(handle, session) } }
    const store = { ownerRead: <T>(read: () => T): T => { this.events.push("ownerRead"); this.calls.ownerRead++; return this.store.ownerRead(read) } }
    const history = this.store.engineeringHistory
    const bridge = this.bridge
    const away = options.foreign === true ? {
      registry: { ...registry, issueScopedAnswer: (input: Parameters<ScopedSessionRegistry["issueScopedAnswer"]>[0]) => { this.scoped.push(input.reads.map(read => `${read.id}:${read.scope}`)); this.events.push("issueScoped"); const outcome = this.registry.issueScopedAnswer(input); this.hooks.scoped?.(input); return outcome } },
      foreign: { verdict: (read: { record: Readonly<Record<string, unknown>> }) => {
        this.verdicts.push(read.record.id as string); this.events.push(`verdict:${String(read.record.id)}`)
        if (this.verdictThrows) throw new Error("SECRET verdict failure /home/secret ses_leak")
        return this.elsewhere.has(read.record.id as string) ? "eligible-elsewhere" as const : "refused" as const } },
    } : {}
    this.route = createEntryRouteOwner({
      registry, entries, history, store, links,
      get: id => this.get(id),
      isLocal: async record => { this.calls.isLocal.push(record.id as string); this.events.push(`isLocal:${String(record.id)}`); this.hooks.isLocal?.(record.id as string); return !this.hidden.has(record.id as string) },
      source: { ...(options.foreign === true ? { decide: bridge.source.decide } : {}), snapshot: records => { const ids = records.map(record => record.id as string); this.calls.snapshots.push(ids); this.events.push(`snapshot:${ids.join(",")}`); for (const id of ids) this.hooks.snapshot?.(id); return this.bridge.source.snapshot(records) } },
      report: message => { this.reported.push(message); if (this.reportThrows) throw new Error("reporter down /home/secret ses_leak") },
      ...away,
    } as Parameters<typeof createEntryRouteOwner>[0])
    this.session(X, 1000)
    this.session(T, 1100)
    this.session(OTHER, 1200)
  }

  session(id: string, created: number, title: string | null = titleOf(id)) { this.rows.set(id, { created, title, slug: `slug-secret-${id}-${++this.slugs}` }) }
  /** The host re-creates the Session under the same ID: another creation time, another slug. */
  recreate(id: string, created: number) { const row = this.rows.get(id)!; this.rows.set(id, { ...row, created, slug: `slug-secret-${id}-${++this.slugs}` }) }

  // ---- the host the world scripts ----
  record(id: string): Record<string, unknown> {
    const row = this.rows.get(id)!
    return { id, projectID: PROJECT, ...(row.title === null ? {} : { title: row.title }), time: { created: row.created, updated: row.created + 5 }, location: { directory: DIRECTORY } }
  }
  private async get(id: string) {
    this.calls.get.push(id); this.events.push(`get:${id}`)
    await this.hooks.get?.(id)
    if (this.getRejects.has(id) || !this.rows.has(id)) throw new Error("not found /home/secret ses_leak")
    const record = this.record(this.getAs.get(id) ?? id)
    return this.noCreated.has(id) ? { ...record, time: { updated: 1 } } : record
  }
  /** The placement snapshot of `ids`, the one both reads below take: the bridge reads it alone when no key is lent (ARS-025 section 12.3) and with the lookup otherwise. */
  private placement(ids: readonly string[]): LookupRead["placement"] {
    if (this.placementDown) return { available: false, reason: "busy", latched: false, evidence: NO_EVIDENCE }
    const rows: PlacementRow[] = ids.filter(id => this.rows.has(id) && !this.unplaced.has(id)).map(id => ({
      id, projectID: PROJECT, workspaceType: "null", directory: DIRECTORY, timeUpdated: this.rows.get(id)!.created + 5 }))
    return { available: true, rows, evidence: NO_EVIDENCE }
  }
  private readonly reader: Pick<SharedReader, "read" | "readLookup" | "state"> = {
    state: () => "ready",
    read: ids => { this.readerCalls.read++; return this.placement(ids) },
    readLookup: (request): LookupRead => {
      this.readerCalls.readLookup++
      if (request.kind !== "ordinary") throw new Error("fixture: ordinary lookups only")
      const ids = request.sessions.map(session => session.id as string)
      const placement = this.placement(ids)
      if (!placement.available) return { placement, lookup: { available: false, reason: "placement-unavailable" } }
      const results = new Map<string, { state: "slug"; slug: string }>()
      for (const id of ids) if (this.rows.has(id)) results.set(id, { state: "slug", slug: this.rows.get(id)!.slug })
      return { placement, lookup: { available: true, results } }
    },
  }

  // ---- the ledger, through the Store's own write paths ----
  /** The fingerprint the real capture computes for this Session's own native read: what a mark of that Session carries. */
  ev(id: string): NonNullable<Evidence> {
    const row = this.rows.get(id)!
    const evidence = captureFingerprint(KEY, "slug", { id, slug: row.slug, timeCreated: row.created })
    if (evidence === null) throw new Error("fixture: no fingerprint")
    return evidence
  }
  /** A multi-choice question of `asker` to `destination`, marked with the asker's own fingerprint when `marked`. */
  ask(asker: string, destination: string, marked = true) {
    return this.store.collaboration.ask(actor(asker, "architect"), undefined, { question: "Which cache policy?", session_id: destination, blocking: false,
      context: "QUESTION-CONTEXT", context_attachments: ["notes/attached.md"], answer_type: "multi-choice",
      choices: [{ id: "lru", answer: "LRU-LABEL" }, { id: "ttl", answer: "TTL-LABEL" }] }, { expected_session: destination }, marked && this.keyOn ? { author: this.ev(asker) } : undefined)
  }
  answer(answerer: string, questionId: string, marked = true) {
    return this.store.collaboration.answer(actor(answerer, "coder"), { question_id: questionId, choice_id: "ttl", reason: "TTL fits our clock" }, undefined,
      marked && this.keyOn ? { author: this.ev(answerer) } : undefined).record
  }
  boundary() { return (this.db.query("SELECT COALESCE(MAX(seq),0) AS seq FROM ledger").get() as { seq: number }).seq }
  /** The entry handle the journal's own list names for `recordId` of `session`, sealed by the one codec. */
  entryHandle(session: string, recordId: string): string {
    const page = this.store.engineeringHistory.sessionJournal({ session_id: session, boundary: this.boundary(), limit: 50 })
    if (page.status !== "available") throw new Error("fixture: journal unavailable")
    const fact = page.facts.find(candidate => candidate.record_id === recordId)
    if (!fact) throw new Error("fixture: no fact")
    const sealed = this.entries.seal({ session, seq: fact.seq, record_id: fact.record_id, sha256: fact.sha256 })
    if (sealed === undefined) throw new Error("fixture: not sealed")
    return sealed
  }
  /** The handle a roots page or a select would have issued for `id`, by the real registry and the real bridge: the handle an entry request arrives with. */
  issue(id: string): string {
    const created = this.rows.get(id)!.created
    const observation = this.registry.observe()
    const known = this.bridge.source.snapshot([this.record(id)]).lookups.get(id)
    const answer = this.bridge.source.decide(({ hPost, marksSince }) => this.registry.issueAnswer({
      reads: [{ id, created, cur: known?.cur ?? null, lookup: known?.lookup ?? "absent", observation }], hPost, marksSince }))
    const issued = answer.kind === "issued" ? answer.byId.get(id) : undefined
    if (issued?.kind !== "issued") throw new Error("fixture: not issued")
    return issued.handle
  }

  /** The handle the rail issues for `id` when it lists a Session from another directory: a scoped `eligible-elsewhere` read, by the real registry and bridge. */
  issueElsewhere(id: string): string {
    const created = this.rows.get(id)!.created
    const observation = this.registry.observe()
    const answer = this.bridge.source.decide(({ hPost, marksSince }) => this.registry.issueScopedAnswer({
      reads: [{ id, created, cur: null, lookup: "absent", observation, scope: "eligible-elsewhere" }], hPost, marksSince }))
    const issued = answer.kind === "issued" ? answer.byId.get(id) : undefined
    if (issued?.kind !== "issued") throw new Error("fixture: not issued")
    return issued.handle
  }

  /** The two handles a request arrives with: X's Session handle and the entry handle of `record`. Nothing is traced for them. */
  request(record: { id: string }) {
    const handle = this.issue(X), entry = this.entryHandle(X, record.id)
    this.reset()
    return { handle, entry }
  }
  reset() { this.verdicts.length = 0; this.scoped.length = 0; this.hooked.trace.length = 0; this.events.length = 0; this.inputs.length = 0; this.reported.length = 0; this.calls.get.length = 0; this.calls.isLocal.length = 0; this.calls.snapshots.length = 0; this.calls.ownerRead = 0; this.calls.answer = 0; this.readerCalls.read = 0; this.readerCalls.readLookup = 0 }
  /** One request. Exactly one `send`, whatever happened. */
  async open(handle: unknown, entry: unknown, send?: (json: string) => void): Promise<string> {
    const sent: string[] = []
    await this.route.entry(handle, entry, json => { this.events.push("send"); sent.push(json); send?.(json) })
    expect(sent).toHaveLength(1)
    return sent[0]!
  }
  /** The events without `live`, `current`, `resolve`, `open` and the microtask markers: the reads and the hand-over. */
  reads() { return this.events.filter(event => !["live", "current", "resolve", "open", "tick", "microtask-after-answer", "decided"].includes(event)) }
  close() { worlds.delete(this); this.abort.abort(); try { this.db.close(true) } catch { /* already closed */ } rmSync(this.dir, { recursive: true, force: true }) }
}

const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
/**
 * A sealed handle with ONE character changed to the next of the base64url alphabet: always a different text, of the same length and alphabet, and
 * canonical (it re-encodes to itself), so only the codec's authentication can refuse it, never its cheap shape checks. It never touches the last
 * character: that one carries unused bits, and changing it could give another text for the same bytes, or a non-canonical one.
 */
const tampered = (handle: string, at: number): string => {
  if (at < 0 || at >= handle.length - 1) throw new RangeError("fixture: tamper position")
  return handle.slice(0, at) + BASE64URL[(BASE64URL.indexOf(handle[at]!) + 1) % BASE64URL.length] + handle.slice(at + 1)
}

const parse = (body: string) => JSON.parse(body) as { session: { handle: string; title: string | null }; entry: Record<string, any> }

describe("the entry route's reads (ARS-025 section 12.6)", () => {
  test("one request reads in the fixed order, takes each observation in the turn that starts its read, and sends the wrapped owner answer", async () => {
    const w = new World()
    const question = w.ask(T, X)
    const answer = w.answer(X, question.id)
    const { handle, entry } = w.request(answer)
    const body = await w.open(handle, entry)

    // 2. the owned read of the boundary b, then X: observe and get with no await between them (the tick marker comes after the get), identity, path, placement;
    // then, for an admitted X only, the owned read of the asker at b; then t: its own owned read BEFORE its observation, and the same again; then the owner method, then the guards and the send.
    expect(w.reads()).toEqual(["ownerRead", "observe", `get:${X}`, `isLocal:${X}`, `snapshot:${X}`, "ownerRead", "ownerRead", "observe", `get:${T}`, `isLocal:${T}`, `snapshot:${T}`, "answer", "send"])
    for (const id of [X, T]) {
      const at = w.events.indexOf(`get:${id}`)
      expect(w.events[at - 1]).toBe("observe")
      expect(w.events.indexOf("tick", at - 1)).toBeGreaterThan(at) // the get was started before any microtask could run
    }
    expect(w.calls.get).toEqual([X, T]) // the asker is the Session the journal named, and the decoy host Session is never read
    expect(w.calls.ownerRead).toBe(3)

    // The owner method got X's own read (with the observation taken before it) and t's admission, and nothing else.
    expect(w.inputs).toHaveLength(1)
    const input = w.inputs[0]!
    expect(input).toMatchObject({ handle, viewer: { id: X, created: 1000, lookup: "slug" }, content: { record_id: answer.id }, question: { session_id: T, admission: { id: T, created: 1100, lookup: "slug" } } })
    expect(input.boundary).toBe(w.boundary())
    expect(input.question!.boundary).toBe(w.boundary())

    // The wire: `{ session: { handle, title }, entry }`, X's own request handle and title, the entry the owner method released, t's link as t's own generation handle.
    const sent = parse(body)
    expect(Object.keys(sent)).toEqual(["session", "entry"])
    expect(sent.session).toEqual({ handle, title: titleOf(X) })
    expect(Object.keys(sent.entry)).toEqual(["kind", "recorded_at", "agent", "work", "attribution", "text", "reason", "question", "attachments"])
    expect(sent.entry).toMatchObject({ kind: "answer", text: "TTL-LABEL", reason: "TTL fits our clock" })
    expect(["best-effort", "provisional"]).toContain(sent.entry.attribution)
    expect(Object.keys(sent.entry.question)).toEqual(["session", "entry", "kind", "recorded_at"])
    expect(sent.entry.question.session).toMatch(HEX64)
    expect(w.registry.resolve(sent.entry.question.session)).toMatchObject({ id: T, g: 0, state: "current" })
    expect(w.entries.open(sent.entry.question.entry, T)).toMatchObject({ record_id: question.id })
    expect(w.entries.open(sent.entry.question.entry, X)).toBeUndefined()
    expect(w.reported).toEqual([])
    // Nothing private leaves: no native ID, slug, fingerprint, key or sequence.
    expect(body).not.toMatch(/ses_viewer|ses_asker|ses_other|slug-secret|"fp"|keyId|"seq"/)
  })

  test("a title the page may not show is null, never invented", async () => {
    const w = new World()
    w.session(X, 1000, null)
    const answer = w.answer(X, w.ask(T, X).id)
    const { handle, entry } = w.request(answer)
    expect(parse(await w.open(handle, entry)).session).toEqual({ handle, title: null })
  })

  test("an unknown handle, an entry handle that does not open for X and an owner that ended read nothing at all", async () => {
    const w = new World()
    const answer = w.answer(X, w.ask(T, X).id)
    const { handle, entry } = w.request(answer)
    const foreign = w.entryHandle(T, w.ask(T, X).id) // sealed for the other Session
    const cases: Array<[string, unknown, unknown]> = [
      ["malformed handle", "not-a-handle", entry], ["never issued", "0".repeat(64), entry], ["no handle", undefined, entry],
      ["entry sealed for another Session", handle, foreign], ["no entry", handle, undefined], ["entry of the wrong type", handle, 7],
      // The same handle with one character altered in each region of the sealed bytes (nonce, ciphertext, tag): distinct from it, canonical, and refused by the codec.
      ["forged entry (nonce)", handle, tampered(entry, 3)], ["forged entry (ciphertext)", handle, tampered(entry, Math.floor(entry.length / 2))], ["forged entry (tag)", handle, tampered(entry, entry.length - 8)],
    ]
    // Positive control, and what makes the forgeries honest: the genuine handle opens for X, each forgery is not the genuine text and is a canonical base64url text of the
    // same length, and the codec itself refuses it: the zero-read refusals below come from the authentication, not from a malformed text.
    expect(w.entries.open(entry, X)).toMatchObject({ record_id: answer.id })
    for (const [name, , forged] of cases.filter(([name]) => name.startsWith("forged entry"))) {
      expect(forged, name).not.toBe(entry)
      expect((forged as string).length, name).toBe(entry.length)
      expect(forged as string, name).toMatch(/^[A-Za-z0-9_-]+$/)
      expect(Buffer.from(forged as string, "base64url").toString("base64url"), name).toBe(forged as string)
      expect(w.entries.open(forged, X), name).toBeUndefined()
    }
    for (const [name, h, e] of cases) {
      w.reset()
      expect(await w.open(h, e), name).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.calls, name).toEqual({ get: [], isLocal: [], snapshots: [], ownerRead: 0, answer: 0 })
      expect(w.registry.size().ids, name).toBe(1) // only X's own handle issuance of the fixture
    }
    w.abort.abort()
    w.reset()
    expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
    expect(w.calls).toEqual({ get: [], isLocal: [], snapshots: [], ownerRead: 0, answer: 0 })
  })

  describe("X is not admitted: unavailable, and the route stops (section 12.6 step 3)", () => {
    const refusals: Array<[string, (w: World) => void]> = [
      ["the native read rejects", w => w.getRejects.add(X)],
      ["the host returns another Session's record", w => w.getAs.set(X, OTHER)],
      ["the path check refuses it", w => w.hidden.add(X)],
      ["the placement snapshot refuses it", w => w.unplaced.add(X)],
      ["the placement source is unavailable", w => { w.placementDown = true }],
      ["the record has no valid creation time", w => w.noCreated.add(X)],
    ]
    for (const [name, refuse] of refusals) {
      test(`${name}: no probe of the question's Session, no owner method, nothing issued`, async () => {
        const w = new World()
        // The question was asked by another Session: exactly the case in which a probe would be tempting.
        const answer = w.answer(X, w.ask(T, X).id)
        const { handle, entry } = w.request(answer)
        refuse(w)
        expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
        expect(w.calls.get).toEqual([X])
        expect(w.calls.isLocal.every(id => id === X)).toBe(true)
        expect(w.calls.snapshots.every(ids => ids.length === 1 && ids[0] === X)).toBe(true)
        expect(w.calls.ownerRead).toBe(1) // X's own: the asker's boundary is never taken
        expect(w.calls.answer).toBe(0)
        expect(w.events.filter(event => event === "observe")).toHaveLength(1)
        expect(w.registry.size()).toEqual({ ids: 1, generations: 1 }) // the fixture's own issuance of X only
        expect(w.reported).toEqual([]) // a refusal is not a failure of ours
      })
    }

    test("a superseded handle of a Session that is not admitted is unavailable, never `changed`", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.recreate(X, 2000)
      w.unplaced.add(X)
      expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.calls.answer).toBe(0)
    })
  })

  describe("the question's Session t, read only after X was admitted and only as the Session the journal named (steps 2 and 4)", () => {
    const refusals: Array<[string, (w: World) => void]> = [
      ["t's native read rejects", w => w.getRejects.add(T)],
      ["the host returns another Session's record for t (the exact ID)", w => w.getAs.set(T, OTHER)],
      ["t's path is not local", w => w.hidden.add(T)],
      ["t's placement is refused", w => w.unplaced.add(T)],
      ["t's record has no valid creation time", w => w.noCreated.add(T)],
    ]
    for (const [name, refuse] of refusals) {
      test(`${name}: t has no admission, the control is withheld with its label, X's answer is released unchanged and nothing is issued for t`, async () => {
        const w = new World()
        const answer = w.answer(X, w.ask(T, X).id)
        const { handle, entry } = w.request(answer)
        refuse(w)
        const sent = parse(await w.open(handle, entry))
        expect(w.calls.get).toEqual([X, T])
        expect(w.calls.answer).toBe(1)
        expect(w.inputs[0]!.question).toMatchObject({ session_id: T })
        expect(w.inputs[0]!.question).not.toHaveProperty("admission")
        expect(sent.entry).toMatchObject({ kind: "answer", reason: "TTL fits our clock", question: null, text: null })
        expect(sent.session.handle).toBe(handle)
        expect(w.registry.size().ids).toBe(1)
        expect(JSON.stringify(sent)).not.toContain("LABEL")
        expect(w.reported).toEqual([])
      })
    }

    test("t's boundary read that cannot be taken leaves t unread and the control withheld, and says so once", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      const real = w.store.ownerRead.bind(w.store)
      let reads = 0
      // Only the second owned read fails, as it would if another transaction held the connection then.
      w.store.ownerRead = <U>(read: () => U): U => { if (++reads === 3) throw new Error("not free /home/secret ses_leak"); return real(read) }
      const sent = parse(await w.open(handle, entry))
      w.store.ownerRead = real
      expect(w.calls.get).toEqual([X]) // t is not read without its own boundary
      expect(w.inputs[0]!.question).not.toHaveProperty("admission")
      expect(sent.entry).toMatchObject({ kind: "answer", question: null })
      expect(w.reported).toEqual([ENTRY_ROUTE_FAILED_MESSAGE])
    })

    test("an answer to a question that nobody named reads no other Session and passes no question", async () => {
      const w = new World()
      const claim = w.store.record(actor(X), undefined, { kind: "claim", statement: "cached" }, { provenance: "explicit", author: w.ev(X) })
      const { handle, entry } = w.request(claim)
      const sent = parse(await w.open(handle, entry))
      expect(sent.entry).toMatchObject({ kind: "claim" })
      expect(w.calls.get).toEqual([X])
      expect(w.calls.ownerRead).toBe(2)
      expect(w.inputs[0]).not.toHaveProperty("question")
    })
  })

  describe("X asked the question itself (section 12.6 step 4)", () => {
    test("no further read: the input is X's own boundary and no admission, the own question keeps its link with tracking on", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(X, X).id)
      const { handle, entry } = w.request(answer)
      const sent = parse(await w.open(handle, entry))
      expect(w.reads()).toEqual(["ownerRead", "observe", `get:${X}`, `isLocal:${X}`, `snapshot:${X}`, "ownerRead", "answer", "send"])
      expect(w.inputs[0]!.question).toEqual({ session_id: X, boundary: w.inputs[0]!.boundary })
      expect(w.inputs[0]!.question).not.toHaveProperty("admission")
      expect(sent.entry.question).toMatchObject({ session: null, kind: "question" })
      expect(sent.entry).toMatchObject({ text: "TTL-LABEL" })
      expect(w.readerCalls).toEqual({ read: 0, readLookup: 1 }) // the control: with a lent key the one snapshot is the lookup, so the counters below are not blind
    })

    test("with tracking off the entry carries no attribution, is never classified, and the own question still keeps its link", async () => {
      const w = new World({ tracking: false, keyOn: false })
      const answer = w.answer(X, w.ask(X, X).id)
      const { handle, entry } = w.request(answer)
      const sent = parse(await w.open(handle, entry))
      expect(w.calls.get).toEqual([X]) // still no further read
      expect(w.calls.ownerRead).toBe(2)
      expect(w.inputs[0]!.viewer.cur).toBeNull()
      expect(w.inputs[0]!.question).toEqual({ session_id: X, boundary: w.inputs[0]!.boundary })
      expect(w.inputs[0]!.question).not.toHaveProperty("admission") // the same-Session link has the tracking-on shape: X's own read is its admission
      expect(w.readerCalls).toEqual({ read: 1, readLookup: 0 }) // one placement-only snapshot and no fingerprint lookup (ARS-025 section 12.3)
      expect(sent.entry.attribution).toBeNull()
      expect(sent.entry.question).toMatchObject({ session: null, kind: "question" }) // with `cur` null nothing is different
      expect(sent.entry).toMatchObject({ text: "TTL-LABEL", reason: "TTL fits our clock" })
      expect(Object.keys(sent.entry)).toContain("attribution")
    })
  })

  describe("T4: X's Session was re-created under the same ID (section 4.4 step 3)", () => {
    test("`changed`, byte for byte the Timeline's body, with no handle, title, link or entry content; the new generation is X's now", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.recreate(X, 2000)
      const body = await w.open(handle, entry)
      expect(body).toBe(JSON.stringify({ status: "changed" }))
      expect(body).toBe(ENTRY_CHANGED_BODY)
      expect(body).not.toMatch(/Title|TTL|handle|entry|HEX/)
      expect(w.registry.resolve(handle)).toMatchObject({ id: X, state: "superseded" })
      expect(w.calls.answer).toBe(1)
      // Asked again with the same, now superseded, handle: still `changed`, from a fresh read.
      w.reset()
      expect(await w.open(handle, entry)).toBe(ENTRY_CHANGED_BODY)
      expect(w.calls.get[0]).toBe(X)
    })
  })

  describe("the write (section 12.9)", () => {
    test("from the owner method to `send` there is no await: the guards, the serialization and the send all precede any queued microtask", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      await w.open(handle, entry)
      const at = w.events.indexOf("answer")
      // answer, the owner's decision, the route's two guards in their order, then the send: and only then the microtask queued inside the owner method.
      expect(w.events.slice(at)).toEqual(["answer", "decided", "live", "current", "send", "microtask-after-answer"])
    })

    test("an owner that ends after the decision releases nothing that was decided: the unavailable body, no entry, no title", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.hooks.afterAnswer = () => w.abort.abort()
      const body = await w.open(handle, entry)
      expect(body).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.calls.answer).toBe(1)
      expect(w.reported).toEqual([]) // an ended lifetime reports nothing
    })

    test("a request handle that is no longer the generation the answer was decided under releases nothing; the guard runs after the owner method", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      // Another issuance for X (its host record changed) lands after the decision and before the write.
      w.hooks.afterAnswer = () => { w.recreate(X, 3000); w.issue(X) }
      const body = await w.open(handle, entry)
      expect(body).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.registry.current(handle)).toBe(false)
      // The guard read the generation AFTER the other issuance (it saw it superseded), and the send still followed in the same block.
      expect(w.events.slice(w.events.indexOf("decided"))).toEqual(["decided", "live", "current", "send", "microtask-after-answer"])
    })

    test("an owner method that fails sends the unavailable body, reports one fixed message and nothing it threw", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.hooks.afterAnswer = () => { throw new TypeError("entry question link: /home/secret ses_leak") }
      expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
      // The throw is the test's hook after the real decision, which is how a caller bug surfaces from the owner method.
      expect(w.reported).toEqual([ENTRY_ROUTE_FAILED_MESSAGE])
      expect(w.reported.join()).not.toMatch(/ses_|secret|home/)
    })

    test("a `send` that throws leaves nothing pending and nothing reported", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      await w.open(handle, entry, () => { throw new Error("socket closed") })
      expect(w.reported).toEqual([])
    })
  })

  describe("an aborted lifetime inside the route (section 12.9)", () => {
    test("during X's native read: the unavailable body, no later read (not even t's), no owner method, nothing reported", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.hooks.get = id => { if (id === X) w.abort.abort() }
      expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.calls.get).toEqual([X])
      expect(w.calls.isLocal).toEqual([]) // the ended lifetime reads nothing more of X
      expect(w.calls.snapshots).toEqual([])
      expect(w.calls.ownerRead).toBe(1)
      expect(w.calls.answer).toBe(0)
      expect(w.reported).toEqual([])
    })

    test("during X's path check: no placement snapshot, no read of t, no owner method", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.hooks.isLocal = id => { if (id === X) w.abort.abort() }
      expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.calls.get).toEqual([X])
      expect(w.calls.snapshots).toEqual([])
      expect(w.calls.ownerRead).toBe(1)
      expect(w.calls.answer).toBe(0)
      expect(w.reported).toEqual([])
    })

    test("during t's native read: the unavailable body and no owner method", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.hooks.get = id => { if (id === T) w.abort.abort() }
      expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.calls.get).toEqual([X, T])
      expect(w.calls.answer).toBe(0)
      expect(w.reported).toEqual([])
    })
  })

  describe("a reporter that throws never decides the answer or prevents the one `send`", () => {
    test("X's own read refused by a foreign transaction: the unavailable body is sent once and the route does not reject", async () => {
      const w = new World()
      w.reportThrows = true
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.db.exec("BEGIN")
      try {
        expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
      } finally { w.db.exec("ROLLBACK") }
      expect(w.reported).toEqual([ENTRY_ROUTE_FAILED_MESSAGE]) // it was asked, and it threw
      expect(w.calls.get).toEqual([])
      expect(w.calls.answer).toBe(0)
    })

    test("a dependency that throws inside X's admission: the unavailable body is sent once, with no later read", async () => {
      const w = new World()
      w.reportThrows = true
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.hooks.isLocal = id => { if (id === X) throw new Error("path check down /home/secret") }
      expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.reported).toEqual([ENTRY_ROUTE_FAILED_MESSAGE])
      expect(w.calls.get).toEqual([X])
      expect(w.calls.ownerRead).toBe(1)
      expect(w.calls.answer).toBe(0)
    })

    test("t's boundary read fails and the reporter throws: X's valid answer is still released, with the control and its label withheld, and t is not read", async () => {
      const w = new World()
      w.reportThrows = true
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      const real = w.store.ownerRead.bind(w.store)
      let reads = 0
      w.store.ownerRead = <U>(read: () => U): U => { if (++reads === 3) throw new Error("not free /home/secret ses_leak"); return real(read) }
      let sent: ReturnType<typeof parse>
      try { sent = parse(await w.open(handle, entry)) } finally { w.store.ownerRead = real }
      expect(w.reported).toEqual([ENTRY_ROUTE_FAILED_MESSAGE])
      expect(w.calls.get).toEqual([X])
      expect(w.calls.answer).toBe(1)
      expect(sent.session).toEqual({ handle, title: titleOf(X) })
      expect(sent.entry).toMatchObject({ kind: "answer", reason: "TTL fits our clock", question: null, text: null })
    })

    test("an owner method that fails and a reporter that throws: the unavailable body is sent once", async () => {
      const w = new World()
      w.reportThrows = true
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.hooks.afterAnswer = () => { throw new TypeError("entry question link: /home/secret ses_leak") }
      expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.reported).toEqual([ENTRY_ROUTE_FAILED_MESSAGE])
    })
  })

  describe("the lifetime is checked in every microtask gap of the route (typescript-async: each `await` and each async return)", () => {
    test("a dependency that throws because the lifetime already ended reports nothing, even to a reporter that would throw", async () => {
      const w = new World()
      w.reportThrows = true
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.hooks.isLocal = id => { if (id === X) { w.abort.abort(); throw new Error("path check down /home/secret") } }
      expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.reported).toEqual([]) // the reporter was never asked
      expect(w.calls.ownerRead).toBe(1)
      expect(w.calls.answer).toBe(0)
    })

    test("an abort queued as X's admission returns: t's boundary is not taken, t is not read, the owner method is not called", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      // Queued while `admit` is still running, so it runs BEFORE the route resumes from `await admit(...)`.
      w.hooks.snapshot = id => { if (id === X) queueMicrotask(() => w.abort.abort()) }
      expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.calls.ownerRead).toBe(1) // X's own; the asker's boundary is never taken
      expect(w.calls.get).toEqual([X])
      expect(w.calls.answer).toBe(0)
      expect(w.reported).toEqual([])
    })

    test("an abort queued as t's admission returns: the owner method is not called", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.hooks.snapshot = id => { if (id === T) queueMicrotask(() => w.abort.abort()) }
      expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.calls.get).toEqual([X, T])
      expect(w.calls.answer).toBe(0)
      expect(w.reported).toEqual([])
    })

    test("an abort queued as the preparation's last check passes (it ends the async function, so the route resumes a tick later): the owner method is not called", async () => {
      const w = new World()
      const claim = w.store.record(actor(X), undefined, { kind: "claim", statement: "cached" }, { provenance: "explicit", author: w.ev(X) })
      const { handle, entry } = w.request(claim)
      // Armed once X's snapshot is taken: the next `live()` is the preparation's check right after `await admit(...)`. The abort is queued there, after that check.
      let armed = false
      w.hooks.snapshot = () => { armed = true }
      w.hooks.live = () => { if (armed) { armed = false; queueMicrotask(() => w.abort.abort()) } }
      expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(armed).toBe(false) // the hook really fired at that check
      expect(w.calls.get).toEqual([X])
      expect(w.calls.answer).toBe(0)
      expect(w.reported).toEqual([])
    })
  })

  describe("a Store connection that is not free (ADR-016)", () => {
    test("another transaction on the connection refuses the owned read with no statement: unavailable, one fixed report, no native read; the next request recovers", async () => {
      const w = new World()
      const answer = w.answer(X, w.ask(T, X).id)
      const { handle, entry } = w.request(answer)
      w.db.exec("BEGIN")
      try {
        expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
        expect(w.calls.get).toEqual([])
        expect(w.calls.answer).toBe(0)
        expect(w.reported).toEqual([ENTRY_ROUTE_FAILED_MESSAGE])
        expect(w.reported.join()).not.toMatch(/ses_|secret|savepoint|transaction/i)
      } finally { w.db.exec("ROLLBACK") }
      w.reset()
      expect(parse(await w.open(handle, entry)).entry).toMatchObject({ kind: "answer" })
      expect(w.reported).toEqual([])
    })
  })

  describe("what this module is", () => {
    test("its bytes are the Session journal's unavailable body, and no instance of the shared lifetime is made here", () => {
      expect(ENTRY_UNAVAILABLE_BODY).toBe(UNAVAILABLE_BODY)
      expect(ENTRY_CHANGED_BODY).toBe('{"status":"changed"}')
      const source = readFileSync(join(import.meta.dir, "..", "src", "entry-route-owner.ts"), "utf8")
      for (const forbidden of ["createSessionRegistry(", "createEntryHandles(", "createRootsSourceBridge(", "createEntryQuestionLinks(", "new Store(", "new RetainedJournal(", "setTimeout", "setInterval"]) {
        expect(source, forbidden).not.toContain(forbidden)
      }
      // The only runtime imports are the title rule and the shared decision for a Session listed from elsewhere (it reads nothing); every other import is a type.
      const runtime = source.split("\n").filter(line => /^import /.test(line) && !/^import type /.test(line))
      expect(runtime).toEqual(['import { releasedTitle, type EntryHandles } from "./session-catalog.js"', 'import { decideAway, HISTORY_UNAVAILABLE_BODY, type ForeignAdmission } from "./foreign-history.js"'])
    })

    test("the one importer is the route composition: no listener, plugin, page or entry point names it (ARS-025 section 12)", () => {
      const src = join(import.meta.dir, "..", "src")
      const importers = readdirSync(src).filter(file => file.endsWith(".ts") && readFileSync(join(src, file), "utf8").includes("entry-route-owner")).sort()
      expect(importers).toEqual(["dashboard-routes.ts"])
      for (const entry of ["dashboard-listener.ts", "dashboard-page.ts", "plugin.ts"]) expect(readFileSync(join(src, entry), "utf8"), entry).not.toContain("entry-route-owner")
      expect(readFileSync(join(import.meta.dir, "..", "server.ts"), "utf8")).not.toContain("entry-route-owner")
    })
  })
})

// ---- Sessions listed from another directory (ARD-022 decision 5; ARS-023 B2 amendment; ARS-025 section 4.4 step 4c and section 2) ----
const HISTORY_UNAVAILABLE = '{"status":"history-unavailable","reason":"not-verified-here"}'
/** Every statement a request for an unreadable X may run: the registry's inputs (ledger boundary, mark-schema state, intervening-mark probe) and the owned read's savepoints. */
const BOUNDARY = "SELECT seq FROM sqlite_sequence WHERE name = 'ledger'"
const ALLOWED: ReadonlyArray<(sql: string) => boolean> = [
  sql => /^SAVEPOINT loom_owner_txn_\d+$/.test(sql) || /^RELEASE loom_owner_txn_\d+$/.test(sql),
  sql => sql === BOUNDARY || sql === "SELECT COALESCE(MAX(seq),0) AS seq FROM ledger",
  sql => /^SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE /.test(sql),
  sql => /^SELECT subject, subject_id AS subjectId, role, session_id AS sessionId, kind, fp, key_id AS keyId FROM session_lifetime_mark WHERE subject = 'ledger' AND role = 'author'/.test(sql),
]
const stray = (trace: readonly string[]) => trace.filter(sql => !ALLOWED.some(allowed => allowed(sql)))
const NO_MARKS = () => { throw new Error("fixture: no mark probe expected") }
/** X is listed from another directory: the path check refuses it, and the composition says it is `eligible-elsewhere`. */
const away = (w: World, id = X) => { w.hidden.add(id); w.elsewhere.add(id) }

describe("the entry of a Session listed from another directory (ARS-025 section 4.4 step 4c)", () => {
  /** An answer of X to a question of T: a request with real content, as the readable-here control has. */
  function entryOfX(w: World) {
    const answer = w.answer(X, w.ask(T, X).id)
    return w.entryHandle(X, answer.id)
  }

  test("a handle only ever issued for an eligible-elsewhere X: the closed history-unavailable body, no statement reads X, no owner method, nothing of the question's Session", async () => {
    const w = new World({ foreign: true }); const entry = entryOfX(w)
    away(w); const handle = w.issueElsewhere(X)
    w.reset()
    const body = await w.open(handle, entry)
    expect(body).toBe(HISTORY_UNAVAILABLE)
    expect(body).toBe(HISTORY_UNAVAILABLE_BODY)
    expect(w.reads()).toEqual(["ownerRead", "observe", `get:${X}`, `isLocal:${X}`, `snapshot:${X}`, `verdict:${X}`, "issueScoped", "send"])
    expect(stray(w.hooked.trace), "only the registry's inputs and the owned read's savepoints").toEqual([])
    expect(w.calls).toMatchObject({ get: [X], answer: 0, ownerRead: 1 })
    expect(w.scoped).toEqual([[`${X}:eligible-elsewhere`]])
    expect(w.verdicts).toEqual([X])
    expect(w.reported).toEqual([])
    expect(body).not.toMatch(/ses_|slug|Title/)
  })

  test("the readable-here control, same handle shape, does read X's rows: the statement spy is not vacuous", async () => {
    const w = new World({ foreign: true }); const entry = entryOfX(w)
    const handle = w.issue(X)
    w.reset()
    const body = await w.open(handle, entry)
    expect(parse(body).entry).toMatchObject({ kind: "answer" })
    expect(stray(w.hooked.trace).length).toBeGreaterThan(0)
    expect(w.scoped).toEqual([])
    expect(w.verdicts).toEqual([])
    expect(w.calls.answer).toBe(1)
  })

  test("a generation that some readable-here read issued keeps today's unavailable, whether or not it is superseded (V48)", async () => {
    for (const superseded of [false, true]) {
      const w = new World({ foreign: true }); const entry = entryOfX(w)
      const handle = w.issue(X) // local
      if (superseded) { w.recreate(X, 1500); w.issue(X) } // another lifetime: the first handle is superseded, and still local
      away(w)
      w.reset()
      expect(await w.open(handle, entry), `superseded ${superseded}`).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.scoped, "the refused read still counts as a completed read").toEqual([[`${X}:eligible-elsewhere`]])
      expect(stray(w.hooked.trace)).toEqual([])
      expect(w.calls.answer).toBe(0)
    }
  })

  test("a never-local handle that is superseded is changed, before the request or by T4 in it; changed takes precedence over history-unavailable", async () => {
    // before the request: a later eligible-elsewhere issuance of a new lifetime superseded it
    const a = new World({ foreign: true }); const entryA = entryOfX(a)
    away(a); const old = a.issueElsewhere(X); a.recreate(X, 1500); a.issueElsewhere(X)
    a.reset()
    expect(await a.open(old, entryA)).toBe(ENTRY_CHANGED_BODY)
    expect(stray(a.hooked.trace)).toEqual([])
    // by T4 in this request: the host re-created X after the handle was issued, and this request's own read sees the new lifetime
    const b = new World({ foreign: true }); const entryB = entryOfX(b)
    away(b); const handle = b.issueElsewhere(X); b.recreate(X, 1500)
    b.reset()
    expect(await b.open(handle, entryB)).toBe(ENTRY_CHANGED_BODY)
    expect(stray(b.hooked.trace)).toEqual([])
    expect(b.registry.resolve(handle)).toMatchObject({ state: "superseded", local: false })
  })

  test("a read of the same generation that lands while X's native read is pending leaves this request stale (T6): unavailable, whatever it would have been", async () => {
    // A readable-here issuance, and a later lifetime's issuance: each overtakes this request's observation, so its own issuance is not the newest word on the generation.
    const cases: Array<[string, (w: World) => void]> = [
      ["a readable-here capture of the generation", w => { w.hidden.delete(X); w.issue(X); away(w) }],
      ["another lifetime of X, listed from elsewhere", w => { w.recreate(X, 1500); w.issueElsewhere(X) }],
    ]
    for (const [name, land] of cases) {
      const w = new World({ foreign: true }); const entry = entryOfX(w)
      away(w); const handle = w.issueElsewhere(X)
      w.reset()
      w.hooks.get = () => { w.hooks.get = undefined; land(w) }
      expect(await w.open(handle, entry), name).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.calls.answer, name).toBe(0)
    }
  })

  test("T6 and T7: a lifetime that ended, at any point, is unavailable and never history-unavailable", async () => {
    const stops: Array<[string, (w: World) => void]> = [
      ["before the request", w => w.abort.abort()],
      ["in the native read", w => { w.hooks.get = () => { w.abort.abort() } }],
      ["in the path check", w => { w.hooks.isLocal = () => w.abort.abort() }],
      ["after the issuance", w => { w.hooks.scoped = () => w.abort.abort() }],
    ]
    for (const [name, stop] of stops) {
      const w = new World({ foreign: true }); const entry = entryOfX(w)
      away(w); const handle = w.issueElsewhere(X)
      w.reset(); stop(w)
      expect(await w.open(handle, entry), name).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.calls.answer, name).toBe(0)
      if (name === "after the issuance") expect(w.scoped, "the issuance ran before the lifetime ended").toHaveLength(1)
    }
  })

  test("a verdict of refused, a verdict that throws, no placement and a record without a creation time are unavailable, and none issues a scoped read", async () => {
    const cases: Array<[string, (w: World) => void, boolean]> = [
      ["refused", w => w.elsewhere.delete(X), true],
      ["verdict throws", w => { w.verdictThrows = true }, true],
      ["placement unavailable", w => { w.placementDown = true }, false],
      ["no valid creation time", w => w.noCreated.add(X), false],
    ]
    for (const [name, setup, asked] of cases) {
      const w = new World({ foreign: true }); const entry = entryOfX(w)
      const handle = w.issueElsewhere(X)
      away(w); setup(w); w.reset()
      expect(await w.open(handle, entry), name).toBe(ENTRY_UNAVAILABLE_BODY)
      expect(w.scoped, name).toEqual([])
      expect(w.verdicts.length > 0, name).toBe(asked)
      expect(stray(w.hooked.trace), name).toEqual([])
      expect(w.reported, name).toEqual(name === "verdict throws" ? [ENTRY_ROUTE_FAILED_MESSAGE] : [])
    }
  })

  test("without the composition's seam nothing differs from today: a refused X takes no placement snapshot, asks no verdict and issues no scoped read", async () => {
    const w = new World(); const entry = entryOfX(w)
    const handle = w.issue(X)
    away(w); w.reset()
    expect(await w.open(handle, entry)).toBe(ENTRY_UNAVAILABLE_BODY)
    expect(w.calls.snapshots).toEqual([])
    expect(w.verdicts).toEqual([])
    expect(w.scoped).toEqual([])
    expect(w.readerCalls).toEqual({ read: 0, readLookup: 0 })
  })

  test("the question's Session is never classified: a t listed from elsewhere is not linked, and asks no verdict", async () => {
    const w = new World({ foreign: true })
    const answer = w.answer(X, w.ask(T, X).id)
    const { handle, entry } = w.request(answer)
    away(w, T)
    const sent = parse(await w.open(handle, entry))
    expect(sent.entry.question).toBeNull()
    expect(w.verdicts).toEqual([])
    expect(w.scoped).toEqual([])
  })

  test("the answer for the unreadable X is the same wherever X asked the question itself", async () => {
    const w = new World({ foreign: true })
    const question = w.ask(X, T)
    const entry = w.entryHandle(X, question.id)
    away(w); const handle = w.issueElsewhere(X); w.reset()
    expect(await w.open(handle, entry)).toBe(HISTORY_UNAVAILABLE)
    expect(stray(w.hooked.trace)).toEqual([])
  })
})
