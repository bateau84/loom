import { Database } from "bun:sqlite"
import { setSystemTime } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { DispatchCandidate } from "../../src/dispatch-recipient-lookup.js"
import type { DispatchPosition } from "../../src/dispatch-recipient.js"
import { createNativeFamilyInventory, type NativeSessionQuery } from "../../src/native-family-inventory.js"
import type { LookupRead, PlacementEvidence, PlacementResult, PlacementRow, RecipientsResult, SharedReader } from "../../src/placement-reader.js"
import { createRootsSourceBridge } from "../../src/roots-source-bridge.js"
import { createEntryHandles } from "../../src/session-catalog.js"
import { installSessionMarkSchema, sessionKeyId } from "../../src/session-lifetime-marks.js"
import { captureFingerprint, createSessionRegistry, type Evidence, type ScopedSessionRegistry, type SessionRegistry } from "../../src/session-registry.js"
import { createRetainedTimelineOwner, type RetainedTimelineOwner, type TimelineHandover, type TimelinePage, type TimelineRequest } from "../../src/session-timeline-owner.js"
import { sqliteConnection } from "../../src/sqlite-connection.js"
import { Store, type RetirableSQL } from "../../src/store.js"

// A disposable synthetic world for the retained Timeline OWNER (`src/session-timeline-owner.ts`): the real Store with the private mark tables, the real
// registry, the real roots-source bridge (so `decide` is a real Store read snapshot), the real native family inventory, the real entry codec and the real
// projection. Only what the host would supply is scripted: the native Session list/get and path check, the shared placement reader's snapshots (placement
// rows, the F2 lookup, the recipient batches) and the clock. No native or live database, key, data or route is touched.

export const PROJECT = "proj_synthetic"
export const DIRECTORY = "/synthetic/work"
export const X = "ses_x"
export const KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1)
export const KEY_ID = sessionKeyId(KEY)
export const actor = (session: string, agent = "fixture-engineer") => ({ session_id: session, agent })
export const ms = (seconds: number) => Date.UTC(2026, 11, 10, 12, 0, 0) + seconds * 1000
const iso = (seconds: number) => new Date(ms(seconds)).toISOString()
export const at = <T>(seconds: number, write: () => T): T => { setSystemTime(new Date(iso(seconds))); try { return write() } finally { setSystemTime() } }
export const pad = (n: number) => String(n).padStart(4, "0")

type Row = { id: string; parentID: string | null; created: number; title: string | null; slug: string }
const NO_EVIDENCE: PlacementEvidence = {}

const callData = (phase: "started" | "finished", id: string) => ({
  phase, tool: "subagent", message_id: `msg-${id}`, call_id: `call-${id}`, correlation_key: `key-${id}`, observer_epoch: "epoch", input_digest: "d".repeat(64),
  ...(phase === "started" ? { capture_gap: false } : { result_digest: "r".repeat(64), status: "completed" }),
})

export type Hooks = {
  /** Runs inside the host's native child list, after it counted the read. */
  list?: () => void | Promise<void>
  /** Runs inside the host's recipient batch, with the zero-based batch index and its size; it may throw as the reader would not. */
  batch?: (index: number, size: number) => void
  /**
   * Runs inside the projection's provisional candidate selection (L0′, ARS-023 B2 amendment), when it is called: in the issuance's own Store snapshot, after
   * its boundary has been read and before the scan.
   */
  l0?: () => void
  /** Runs when the owner asks the projection for the mark-schema state (L0), before the projection answers. */
  schema?: () => void
  /** Runs when the owner's registry is asked to resolve a handle (the final release's read point included), before the registry answers. */
  resolve?: (handle: string) => void
  /** Runs inside the host's native `get`, before it answers. */
  get?: (id: string) => void
  /** Runs inside the composition's `foreign` seam, after X's record was read and placed and before the issuance. */
  verdict?: () => void
  /** Runs when the owner's registry is asked whether a generation is still current (the release's generation guard), before the registry answers. */
  current?: (handle: string) => void
}

/** What every scripted dependency was asked, in order: the evidence that nothing was reused between requests. */
export type Calls = {
  get: string[]; list: Array<string | null>; snapshots: string[][]; /** Placement-only `read` snapshots (no key lent). */ placementReads: string[][]; batches: number[]
  issued: string[][]; /** Every scoped issuance, as `id:scope` per read. */ scoped: string[][]; releases: number
}

export class World {
  readonly dir = mkdtempSync(join(tmpdir(), "loom-timeline-owner-"))
  readonly db = new Database(join(this.dir, "ledger.sqlite"))
  readonly raw = sqliteConnection(this.db)
  /** What the Store, the bridge and the history share: the real adapter, or a test's wrapper of it (a fault in a statement of the transaction). */
  readonly conn: RetirableSQL
  readonly store: Store
  /** Whether the Store connection was inside a transaction when L0's candidate scan began, and the statements it ran from then on. */
  l0InTransaction: boolean | undefined
  private second: { db: Database; store: Store } | undefined
  readonly abort = new AbortController()
  readonly rows = new Map<string, Row>()
  /** Sessions whose native record names a fork origin. */
  readonly forks = new Set<string>()
  /** Rows the owner's path check refuses. */
  readonly hidden = new Set<string>()
  readonly getFails = new Set<string>()
  /** What `get` rejects with for an id, when it is not the generic failure. */
  readonly getError = new Map<string, unknown>()
  /** What `get` returns for an id instead of its own record (another Session's record). */
  readonly getAs = new Map<string, string>()
  /** Ids whose record has no valid creation time. */
  readonly noCreated = new Set<string>()
  /** What happened, in order: the base read L0 and every asynchronous dependency; and whether a Store transaction was open at each await. */
  readonly order: string[] = []
  readonly openAtAwait: boolean[] = []
  /** Ids whose placement snapshot says refused (no placement row). */
  readonly unplaced = new Set<string>()
  /** Ids the composition's seam classifies `eligible-elsewhere` when the path check refuses them (`hidden`); any other refused id is `refused`. Needs `foreign: true`. */
  readonly elsewhere = new Set<string>()
  /** What the seam was asked about, in order. */
  readonly verdicts: string[] = []
  /** The seam itself fails (it throws what a broken composition would). */
  verdictThrows = false
  /** What the projection's candidate selection (L0′) was asked, in order. */
  readonly selections: Array<{ boundary: number; schema: unknown }> = []
  /** What the F2 lookup says per id when it is not `slug`. */
  readonly lookupAs = new Map<string, "absent" | "mismatch">()
  /** What the persisted subagent part reports for a call (by `call_id`): a child ID, or nothing. */
  readonly reports = new Map<string, string | null>()
  /** Every family read the owner made, as `[parent, project]`: what the OWNER passed (ARD-022 decision 4), `undefined` when it passed no project. */
  readonly familyReads: Array<[string, string | undefined]> = []
  readonly calls: Calls = { get: [], list: [], snapshots: [], placementReads: [], batches: [], issued: [], scoped: [], releases: 0 }
  readonly hooks: Hooks = {}
  /** Every report the owner attempted, in order. A reporter that throws has still been asked. */
  readonly reported: string[] = []
  /** The reporter itself fails: on its next call only, or on every call. */
  reportThrows: "once" | "always" | undefined
  placementDown = false
  /** Thrown by the projection call itself, as a broken contract of its own would be. */
  projectionError: Error | undefined
  batchFails = new Set<number>()
  /** The shared reader cannot take a recipient batch at all (a mandatory outcome of the reader, not an optional dispatch failure). */
  recipientsDown = false
  /** The recipient capability the owner is told (`dashboard-dispatch-recipient`), independent of the fingerprint decision. The existing cases are the capable ones. */
  recipientsOn = true
  /** Every position the projection stored for a continuation, in order: what the chain's modes are, as the owner's table keeps them. */
  readonly positions: DispatchPosition[] = []
  /** The reader released one result fewer than it was asked about. */
  shortBatch = false
  keyOn = true
  /** The history the owner is given: the real one, observed, so a test can see what the projection was handed. */
  /** Every request the owner handed to the projection's no-statement path (a refused Store snapshot). */
  readonly unread: Array<Parameters<Store["engineeringHistory"]["sessionTimelineUnread"]>[0]> = []
  readonly seen: Array<Parameters<Store["engineeringHistory"]["sessionRetainedTimeline"]>[0]> = []
  readonly registry: ScopedSessionRegistry
  readonly bridge
  readonly owner: RetainedTimelineOwner
  private slugs = 0

  constructor(options: {
    adapter?: (raw: RetirableSQL) => RetirableSQL
    /** The owner is built without the recipient capability dependency at all (its default: disabled). */
    recipientCapability?: "omitted"
    /** The owner is built with the composition's `foreign` seam (ARD-022 decision 1): `elsewhere` ids are `eligible-elsewhere`. Without it the owner is today's. */
    foreign?: true
  } = {}) {
    // The private objects move the schema generation, so they are installed into a stopped Store and the Store is opened again (`session-marks-private-state.ts`).
    new Store(this.raw)
    if (installSessionMarkSchema(this.raw) !== "intact") throw new Error("fixture: mark schema")
    this.conn = options.adapter ? options.adapter(this.raw) : this.raw
    this.store = new Store(this.conn)
    this.bridge = createRootsSourceBridge({ reader: () => this.reader, projectID: PROJECT, key: () => (this.keyOn ? KEY : null), store: this.conn, contain: () => this.store.containUnclosedTransaction() })
    this.registry = createSessionRegistry({ signal: this.abort.signal, ledgerBoundary: () => this.bridge.ledgerBoundary() })
    const real = this.store.engineeringHistory
    const history = {
      sessionTimelineMarkSchema: () => { this.order.push("L0"); this.hooks.schema?.(); return real.sessionTimelineMarkSchema() },
      sessionTimelineCandidates: (input: Parameters<typeof real.sessionTimelineCandidates>[0]) => {
        this.order.push("L0'"); this.l0InTransaction = this.raw.inTransaction === true; this.selections.push({ boundary: input.boundary, schema: input.schema }); this.hooks.l0?.()
        return real.sessionTimelineCandidates(input)
      },
      sessionTimelineUnread: (input: Parameters<typeof real.sessionTimelineUnread>[0]) => { this.unread.push(input); return real.sessionTimelineUnread(input) },
      sessionRetainedTimeline: (input: Parameters<typeof real.sessionRetainedTimeline>[0]) => {
        this.seen.push(input); this.calls.releases++; if (this.projectionError) throw this.projectionError
        return real.sessionRetainedTimeline({ ...input, remember: position => { this.positions.push(position); return input.remember(position) } })
      },
    }
    const registry: ScopedSessionRegistry = { ...this.registry, issueAnswer: input => { this.calls.issued.push(input.reads.map(read => read.id)); return this.registry.issueAnswer(input) },
      issueScopedAnswer: input => { this.calls.scoped.push(input.reads.map(read => `${read.id}:${read.scope}`)); return this.registry.issueScopedAnswer(input) },
      resolve: handle => { this.hooks.resolve?.(handle as string); return this.registry.resolve(handle) },
      current: handle => { this.hooks.current?.(handle); return this.registry.current(handle) } }
    const foreign = options.foreign === true ? { registry, foreign: { verdict: (read: { record: Readonly<Record<string, unknown>> }) => {
      this.verdicts.push(read.record.id as string)
      this.hooks.verdict?.()
      if (this.verdictThrows) throw new Error("SECRET verdict failure /home/secret ses_leak")
      return this.elsewhere.has(read.record.id as string) ? "eligible-elsewhere" as const : "refused" as const
    } } } : { registry }
    this.owner = createRetainedTimelineOwner({
      ...foreign,
      inventory: (() => {
        const inventory = createNativeFamilyInventory({ project: PROJECT, list: query => this.list(query), isLocal: async record => !this.hidden.has(record.id as string), signal: this.abort.signal })
        return { ...inventory, family: (parent: string, project?: string) => { this.familyReads.push([parent, project]); return inventory.family(parent, project) } }
      })(),
      get: async id => this.get(id),
      isLocal: async record => !this.hidden.has(record.id as string),
      source: {
        snapshot: records => this.bridge.source.snapshot(records),
        decide: run => this.bridge.source.decide(run),
        recipients: (session, candidates) => this.recipients(session, candidates),
      },
      history,
      entries: createEntryHandles(this.abort.signal),
      fingerprints: () => (this.keyOn ? { status: "on", keyId: KEY_ID } : { status: "off" }),
      ...(options.recipientCapability === "omitted" ? {} : { recipientCapability: () => this.recipientsOn }),
      report: message => {
        this.reported.push(message)
        const throws = this.reportThrows
        if (throws === "once") this.reportThrows = undefined
        if (throws !== undefined) throw new Error("SECRET reporter failure /home/secret ses_leak")
      },
    })
    this.session(X, null, ms(-100), "Fix cache expiry")
  }

  /** One native Session. A child of `parent` when one is named. */
  session(id: string, parent: string | null, created: number, title: string | null = `Title of ${id}`) {
    this.rows.set(id, { id, parentID: parent, created, title, slug: `slug-secret-${id}-${++this.slugs}` })
  }
  children(parent: string, count: number, created = (i: number) => ms(100 + i), prefix = "ses_k") {
    for (let i = 0; i < count; i++) this.session(`${prefix}${pad(i)}`, parent, created(i))
  }

  // ---- the host the world scripts ----------------------------------------------------------------------------------------------------

  record(id: string): Record<string, unknown> {
    const row = this.rows.get(id)!
    return { id, projectID: PROJECT, ...(row.parentID === null ? {} : { parentID: row.parentID }), ...(row.title === null ? {} : { title: row.title }), ...(this.forks.has(id) ? { fork: { id: "ses_origin" } } : {}),
      time: { created: row.created, updated: row.created + 5 }, location: { directory: DIRECTORY } }
  }
  private async get(id: string) {
    this.calls.get.push(id); this.order.push("get"); this.openAtAwait.push(this.raw.inTransaction === true)
    this.hooks.get?.(id)
    if (this.getError.has(id)) throw this.getError.get(id)
    if (this.getFails.has(id) || !this.rows.has(id)) throw new Error("not found /home/secret ses_leak")
    const record = this.record(this.getAs.get(id) ?? id)
    if (this.noCreated.has(id)) return { ...record, time: { updated: (record.time as { updated: number }).updated } }
    return record
  }
  private async list(query: NativeSessionQuery) {
    if (!("parentID" in query)) throw new Error("fixture: only family reads are scripted")
    this.calls.list.push(query.parentID); this.order.push("list"); this.openAtAwait.push(this.raw.inTransaction === true)
    await this.hooks.list?.()
    const data = [...this.rows.values()].filter(row => row.parentID === query.parentID).slice(0, query.limit).map(row => this.record(row.id))
    return { data, cursor: { next: null } }
  }
  /** The placement answer for these IDs: what `read` returns and what `readLookup` carries as its `placement` (the reader's own contract: they are byte-identical). */
  private placementOf(ids: readonly string[]): PlacementResult {
    if (this.placementDown) return { available: false, reason: "busy", latched: false, evidence: NO_EVIDENCE }
    const rows: PlacementRow[] = ids.filter(id => this.rows.has(id) && !this.unplaced.has(id)).map(id => ({
      id, projectID: PROJECT, workspaceType: "null", directory: DIRECTORY, timeUpdated: this.rows.get(id)!.created + 5 }))
    return { available: true, rows, evidence: NO_EVIDENCE }
  }
  private readonly reader: Pick<SharedReader, "read" | "readLookup" | "state"> = {
    state: () => "ready",
    read: ids => { this.calls.placementReads.push([...ids]); return this.placementOf(ids) },
    readLookup: (request): LookupRead => {
      if (request.kind !== "ordinary") throw new Error("fixture: ordinary lookups only")
      const ids = request.sessions.map(session => session.id as string)
      this.calls.snapshots.push(ids)
      const placement = this.placementOf(ids)
      if (!placement.available) return { placement, lookup: { available: false, reason: "placement-unavailable" } }
      const results = new Map<string, { state: "slug"; slug: string } | { state: "mismatch" }>()
      for (const id of ids) {
        const mode = this.lookupAs.get(id)
        if (mode === "absent" || !this.rows.has(id)) continue
        results.set(id, mode === "mismatch" ? { state: "mismatch" } : { state: "slug", slug: this.rows.get(id)!.slug })
      }
      return { placement, lookup: { available: true, results } }
    },
  }
  private recipients(session: string, candidates: readonly DispatchCandidate[]): RecipientsResult {
    if (session !== X) throw new Error("fixture: one Session")
    const index = this.calls.batches.length
    this.order.push("batch"); this.openAtAwait.push(this.raw.inTransaction === true)
    this.calls.batches.push(candidates.length)
    this.hooks.batch?.(index, candidates.length)
    if (this.recipientsDown) return { available: false, reason: "disposed", latched: false, evidence: NO_EVIDENCE }
    if (this.batchFails.has(index)) return { available: true, batch: { released: false, failure: "dispatch-error" }, evidence: NO_EVIDENCE }
    const recipients = candidates.map(candidate => this.reports.get(candidate.callID) ?? null)
    return { available: true, batch: { released: true, recipients: this.shortBatch ? recipients.slice(1) : recipients }, evidence: NO_EVIDENCE }
  }

  // ---- what Loom would have recorded -------------------------------------------------------------------------------------------------

  /**
   * ANOTHER connection to the same WAL file, as another process's writer: it commits while this world's connection holds a read snapshot open. Its own Store
   * writes rows exactly as the ledger author would, and `mark` is the row the dispatch capture writes for a finish.
   */
  writer() {
    if (this.second === undefined) {
      const db = new Database(join(this.dir, "ledger.sqlite"))
      db.exec("PRAGMA busy_timeout=0")
      this.second = { db, store: new Store(sqliteConnection(db)) }
    }
    return this.second
  }
  /** A claim of X written by the second connection at `seconds`: a late row, whose time decides where it would sort. */
  writeClaimElsewhere(seconds: number, statement: string) {
    const { store } = this.writer()
    return at(seconds, () => store.record(actor(X), undefined, { kind: "claim", statement }, { provenance: "explicit", author: this.ev(X) }))
  }
  /** The reported-child mark of a finish, written by the second connection: it changes which finishes are candidates. */
  markElsewhere(finishId: string, child: string) {
    const { db } = this.writer()
    const seq = (db.query("SELECT seq FROM ledger WHERE id=?").get(finishId) as { seq: number }).seq
    db.query("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('ledger',?,'reported-child',NULL,?,?,'direct',NULL,NULL)").run(seq, this.ev(child).fp, KEY_ID)
  }

  /** The fingerprint the real capture computes for this Session's own native read: what a mark of that Session carries. */
  ev(id: string): NonNullable<Evidence> {
    const row = this.rows.get(id)!
    const evidence = captureFingerprint(KEY, "slug", { id, slug: row.slug, timeCreated: row.created })
    if (evidence === null) throw new Error("fixture: no fingerprint")
    return evidence
  }
  claim(seconds: number, statement: string, session = X) {
    return at(seconds, () => this.store.record(actor(session), undefined, { kind: "claim", statement }, { provenance: "explicit", author: this.ev(session) }))
  }
  /** One `subagent` call: a start, its paired finish a second later and, when a child is named, the reported-child mark the dispatch capture writes for it. */
  call(seconds: number, id: string, child?: string, markOf: string | null | undefined = child) {
    const started = at(seconds, () => this.store.startObservation(actor(X), callData("started", id), { author: this.ev(X) }))
    const finished = at(seconds + 1, () => this.store.finishObservation(actor(X), callData("finished", id), true, true, { copy: true }))!
    if (markOf !== undefined && markOf !== null) {
      const seq = (this.db.query("SELECT seq FROM ledger WHERE id=?").get(finished.id) as { seq: number }).seq
      const { fp } = this.ev(markOf)
      this.db.query("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('ledger',?,'reported-child',NULL,?,?,'direct',NULL,NULL)").run(seq, fp, KEY_ID)
    }
    this.reports.set(`call-${id}`, child ?? null)
    return { started, finished }
  }

  // ---- the owner's callers ------------------------------------------------------------------------------------------------------------

  /** The handle a roots page or a select would have issued for `id`, by the real registry and the real bridge: the handle a Timeline request arrives with. */
  issue(id: string): string {
    const created = this.rows.get(id)!.created
    const observation = this.registry.observe()
    const snapshot = this.bridge.source.snapshot([this.record(id)])
    const known = snapshot.lookups.get(id)
    const answer = this.bridge.source.decide(({ hPost, marksSince }) => this.registry.issueAnswer({
      reads: [{ id, created, cur: known?.cur ?? null, lookup: known?.lookup ?? "absent", observation }], hPost, marksSince }))
    const issued = answer.kind === "issued" ? answer.byId.get(id) : undefined
    if (issued?.kind !== "issued") throw new Error("fixture: not issued")
    return issued.handle
  }
  /**
   * The handle the rail would have issued for `id` when it lists a Session from another directory: a scoped `eligible-elsewhere` read, so its generation
   * is not `local` unless a readable-here read or a capture issued it too.
   */
  issueElsewhere(id: string): string {
    const created = this.rows.get(id)!.created
    const observation = this.registry.observe()
    const answer = this.bridge.source.decide(({ hPost, marksSince }) => this.registry.issueScopedAnswer({
      reads: [{ id, created, cur: null, lookup: "absent", observation, scope: "eligible-elsewhere" }], hPost, marksSince }))
    const issued = answer.kind === "issued" ? answer.byId.get(id) : undefined
    if (issued?.kind !== "issued") throw new Error("fixture: not issued")
    return issued.handle
  }
  /** The answer the owner handed to `send` for one request. The owner must call `send` exactly once, and `page` must not settle before it did. */
  async answer(request: TimelineRequest): Promise<TimelineHandover> {
    const sent: TimelineHandover[] = []
    await this.owner.page(request, answer => { sent.push(answer) })
    if (sent.length !== 1) throw new Error(`the owner called send ${sent.length} times`)
    return sent[0]!
  }
  ask(handle: unknown, continuation?: unknown): Promise<TimelineHandover> { return this.answer({ handle, ...(continuation === undefined ? {} : { continuation }) }) }
  async page(handle: unknown, continuation?: unknown): Promise<TimelinePage> {
    const answer = await this.ask(handle, continuation)
    if (answer.status !== "page") throw new Error(`expected a page, got ${answer.status}`)
    return answer.body
  }
  /** Every page of one chain, by the continuation each body names. */
  async walk(handle: string): Promise<TimelinePage[]> {
    const pages: TimelinePage[] = []
    let continuation: string | undefined
    for (let guard = 0; guard < 100; guard++) {
      const body = await this.page(handle, continuation)
      pages.push(body)
      if (body.continuation === null) return pages
      continuation = body.continuation
    }
    throw new Error("the chain did not end")
  }
  close() {
    this.abort.abort()
    try { this.second?.db.close(true) } catch { /* already closed */ }
    try { this.db.close(true) } catch { /* already retired */ }
    rmSync(this.dir, { recursive: true, force: true })
  }
}
