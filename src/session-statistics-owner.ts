import type { RecordedActivity } from "./consolidated-statistics.js"
import { decideAway, HISTORY_UNAVAILABLE, type ForeignAdmission, type HistoryUnavailable } from "./foreign-history.js"
import { createFamilyStatistics, type FamilyStatistics, type FamilyStatisticsDeps, type LifetimeInput } from "./family-statistics.js"
import type { NativeFamilyInventory } from "./native-family-inventory.js"
import { isEstablishedSessionLoss } from "./native-session-loss.js"
import { SNAPSHOT_IDS } from "./placement-admission.js"
import { releasedTitle, type PlacementCheck, type SessionIdentity } from "./session-catalog.js"
import { admittedReadsConflict, representativeRead, type AdmittedRead, type Evidence, type IssueOutcome, type Observation, type ScopedRead, type ScopedSessionRegistry, type SessionRegistry } from "./session-registry.js"
import type { RootsSnapshot, RootsSource } from "./session-roots-catalog.js"
import type { SQL, Store } from "./store.js"

/**
 * The owner side of the Session's Recorded activity (ARS-025 section 7; ARS-024 sections 3, 6 and 13; ADR-013 rule 7; BR-012), as ONE method over the real
 * components: the native family inventory, the placement snapshot with the F2 lookup, the Session reference registry, the intervening-mark probe and the
 * isolated family statistics (walk, final settlement, tally).
 *
 * ISOLATED PRODUCTION MODULE. Nothing imports it: no route, listener, plugin entry point or page uses it, and nothing in a shipping profile builds one. It
 * is switched in only with the other slices under ADR-014's holds (F4, F5) and ARS-024's Confirmation. It adds no route, gate, scope or wire change.
 *
 * What it owns, and nothing else: the ONE answer of one statistics request, and the order of the reads that answer needs.
 *
 *   1. The request's handle is resolved to its Session in the registry. An unknown handle is `unavailable`, and no read starts.
 *   2. X, the Session of the handle, is admitted by THIS request: one observation (hPre) in the same synchronous step that starts the native `get`, then the
 *      owner's path check and ONE placement snapshot with its lookup (`source.snapshot`). A Session that is not admitted, or whose admission failed, has no
 *      statistics: `unavailable`, with no fallback (ARS-025 section 1: the one unavailable body). A rejected `get` is classified by the shared rule of
 *      `native-session-loss.ts` (ARS-025 section 4.3, ARS-026 section 2): a positive absence is a completed refusal and silent, any other rejection is a
 *      transient failure and is reported once. Section 4.3 decides only which step of the Timeline applies; statistics have one outcome for both.
 *   3. The family walk (`family-statistics.ts`) runs over this module's two wrappers. `family` takes an observation before each native family read, `place`
 *      places the records of that read in snapshots of at most `SNAPSHOT_IDS` and keeps what each admitted child's snapshot said about it (its creation time,
 *      its lookup, the read's observation). Nothing else about a child is kept, and nothing outlives the request.
 *   4. ONE registry issuance, between the walk and the final snapshot, in one Store snapshot of its own that reads no fact (`source.decide`: hPost, every
 *      `marksSince` and the registry's decision). It covers X and exactly the descendants the walk READ, because those are the only Sessions the final snapshot
 *      can ask about; an ineligible or unread child is never issued. That is one generation per lifetime, as for every other route (ARS-024 L1): a repeated
 *      visit finds the same generations (T2) and allocates nothing, and no handle but X's is ever released. X's outcome decides the answer: T6 or T7 is
 *      `unavailable`; T4, or a handle that is not X's current one, is `changed` (ARS-024 section 6, which names statistics among the handle-only routes), and no
 *      figure is read.
 *   5. The final settlement and tally, unchanged: ONE Loom snapshot opened by the statistics, where B1, the lifetime qualification (this issuance's references,
 *      judged again with `registry.current` inside that snapshot) and every fact are read at one boundary and tallied once. The own-only fallback is the
 *      statistics' own, read in that same snapshot; a descendant whose issuance was stale (T6, T7) has no lifetime and gives the same fallback.
 *
 * A Session listed from another directory (ARD-022 decision 5; ARS-025 "Routes with a fresh admission read", step 4c). Only when the composition passes
 * `foreign` (`src/foreign-history.ts`) may an X that the path check refused be `eligible-elsewhere`. Order, observation and placement are unchanged, and ONE
 * scoped issuance runs for it, but nothing of X is read: no family walk, no journal statement, no figure. Its answer is decided in the same synchronous turn
 * as that issuance by `decideAway`: `unavailable` when the generation is `local` (today's answer for a refusal), `changed` when a never-local handle is
 * superseded (before this request or by T4 in it), otherwise `{"status":"history-unavailable","reason":"not-verified-here"}`. Without `foreign` nothing
 * differs from the above.
 *
 * Not decided here, and not decided anywhere yet: ARS-025 section 7 gives the statistics route no body for `changed`. The status is handed over as it is, for
 * the route owner to map; nothing in this module chooses wire bytes.
 *
 * Hand-over (ARS-025 section 12.9). The answer is not returned: it is given to the route's `send`, once, in the SAME synchronous turn that issued the lifetimes,
 * read the final snapshot (whose own `registry.current` checks are the generation guard of every Session the figures count, X included) and tallied it. No
 * Promise resolution lies between those checks and `send`, so another route's issuance cannot supersede a generation between the guard and the write. `send`
 * is the route's guarded block: it serializes and writes in that same turn. The owner ended before the block: `send` gets the unavailable answer (the route's
 * existing abort handling may still decide not to write it). A throw from `send` is reported once as the fixed failure message and is not retried, and a reporter that throws is contained: neither can start a second handover.
 *
 * Lifecycle. One registry, one `AbortSignal` (the registry's). After the abort every call is `unavailable` and an answer in flight is abandoned. Nothing
 * outlives a call: no admission, evidence, reference, handle, title, count or table is kept between requests.
 *
 * Non-disclosure (OC-003). The body is the closed set of ARS-025 section 7: `session` (X's own handle, which the caller supplied, and its released title),
 * then the statistics' `scope`, `tracking`, `tools` and `team`. No native ID, descendant handle, record, cursor, fingerprint, key, slug, ledger position, digest
 * or count of anything hidden is in it. A dependency failure is reported as ONE of two fixed messages, and nothing that was thrown is read.
 *
 * Interface the accepting caller must supply (and nothing more):
 *   - `registry`      the owner's one registry, made over `bridge.ledgerBoundary`;
 *   - `inventory`     `NativeFamilyInventory`; `get`, `isLocal`  X's admission read and the owner's path check;
 *   - `source`        `RootsSource` of the SAME bridge, whose `store` is `db`;
 *   - `journal`, `db` the Store's retained journal and the connection both the journal and the bridge read; `store` that Store (ADR-016's `ownerRead`);
 *   - `fingerprints`  the owner's one decision per instance (ADR-014 section 1, "Decided once"). It must be the key the bridge's `key()` supplies, or a
 *                     tracked Session whose evidence is under another key fails its read (the statistics' own check), never silently counts.
 */

/** The owner's one decision about fingerprints. Structurally the retained Timeline's `FingerprintKey`, declared here so the two owners share no module. */
export type StatisticsFingerprints = Readonly<{ status: "on"; keyId: Uint8Array }> | Readonly<{ status: "off" }>

/** ARS-025 section 7: `session` first, then the component's `scope`, `tracking`, `tools`, `team`. */
export type StatisticsBody = Readonly<{ session: SessionIdentity }> & RecordedActivity

/** The route's guarded block of ARS-025 section 12.9: it serializes the answer and writes it in the turn it is called, and never awaits. */
export type StatisticsSend = (answer: StatisticsAnswer) => void

export type StatisticsAnswer =
  | Readonly<{ status: "ok"; body: StatisticsBody }>
  /** The handle names a superseded lifetime of a Session this request admitted, or this request superseded it. No figure, no handle. */
  | Readonly<{ status: "changed" }>
  | Readonly<{ status: "unavailable" }>
  /** A Session listed from elsewhere whose handle was never local (see the header). Handed over whole: the route sends it as `JSON.stringify` and never by status alone. */
  | HistoryUnavailable

export const STATISTICS_FAILED_MESSAGE = "Dashboard Session statistics read failed"
export const STATISTICS_CONTRACT_MESSAGE = "Dashboard Session statistics contract violated"

const UNAVAILABLE: StatisticsAnswer = Object.freeze({ status: "unavailable" })
const CHANGED: StatisticsAnswer = Object.freeze({ status: "changed" })

type Lookup = Pick<AdmittedRead, "cur" | "lookup">
type Admission =
  | Readonly<{ kind: "admitted"; record: Record<string, unknown>; created: number; lookup: Lookup }>
  /** Eligible but not readable here (`ForeignAdmission`): its admission read alone is kept. */
  | Readonly<{ kind: "elsewhere"; created: number; lookup: Lookup }>
  /** The path check refused X and the placement source could not classify it: what that means depends on the request's generation (see `answer`). */
  | Readonly<{ kind: "unplaced" }>
  | Readonly<{ kind: "refused" | "failed" }>

export interface SessionStatisticsOwner {
  /** True until the owner lifetime ends. Callers check it again when they write a response. */
  live(): boolean
  /** Answers one request through `send`, called exactly once and synchronously at the final release (section 12.9). Never rejects, and never calls `send` twice. */
  read(request: Readonly<{ handle: unknown }>, send: StatisticsSend): Promise<void>
}

/**
 * The owner's one registry. A `ForeignAdmission` needs its scoped issuance, so the type keeps one registry for both kinds of read and gives an owner without
 * `foreign` no way to issue an `eligible-elsewhere` read.
 */
type Registered = Readonly<{ registry: SessionRegistry; foreign?: undefined }> | Readonly<{ registry: ScopedSessionRegistry; foreign: ForeignAdmission }>

export function createSessionStatisticsOwner(deps: Registered & Readonly<{
  inventory: NativeFamilyInventory
  /** The admission read of one Session: the record the host returns for exactly this Session. */
  get(sessionID: string): Promise<Record<string, unknown>>
  /** The owner's path check (`sessionIsLocal`). */
  isLocal(session: Record<string, unknown>): Promise<boolean>
  source: RootsSource
  journal: FamilyStatisticsDeps["journal"]
  /** The connection the journal reads and the bridge's `source.decide` runs on. */
  db: SQL
  /** The Store whose connection is `db`: its `ownerRead` opens the statistics' two snapshots, the pre-check's and the final one (ADR-016). */
  store: Pick<Store, "ownerRead">

  /** B, as `createFamilyStatistics` takes it. Defaults to ARS-020's row budget. */
  budget?: number
  /** Read once per request and never kept (ADR-014 section 1, "Decided once"). */
  fingerprints(): StatisticsFingerprints
  /** Receives fixed messages only; never native text, identifiers or paths. */
  report(message: string): void
}>): SessionStatisticsOwner {
  const { registry, inventory, source } = deps
  const foreign = deps.foreign
  const scoped: ScopedSessionRegistry | undefined = deps.foreign === undefined ? undefined : deps.registry
  const { signal } = registry
  const live = () => registry.live()
  /** The diagnostic channel is not part of the answer: a reporter that throws is contained here, so it can neither change an outcome nor start, repeat or replace a handover. */
  const diagnose = (message: string = STATISTICS_FAILED_MESSAGE) => {
    if (!live()) return
    try { deps.report(message) } catch { /* nothing else can report that the reporter failed */ }
  }
  const failed = (message?: string): StatisticsAnswer => { diagnose(message); return UNAVAILABLE }

  /** The request's own state, read by the walk's wrappers and by the statistics' callbacks. One per request, so two requests share nothing. */
  type Request = {
    /** Each admitted child's creation time, as its family read named it, and the observation taken before that read. */
    pending: Readonly<{ observation: Observation; created: ReadonlyMap<string, number> }> | undefined
    /**
     * Every admitted reading of a child, one per native read that named it, in arrival order. An ID can be read more than once (X again under one of its own
     * descendants, a descendant under two parents); none is dropped, because the registry judges all readings of one ID together (ARS-024 I3b).
     */
    reads: AdmittedRead[]
    /** The Sessions whose family the walk read, in order: X first, then each descendant that was read. */
    reached: string[]
    lifetimes: Map<string, LifetimeInput>
    changed: boolean
  }

  const lookupOf = (snapshot: RootsSnapshot, id: string): Lookup => {
    const known = snapshot.lookups.get(id)
    return known === undefined ? { cur: null, lookup: "absent" } : { cur: known.cur, lookup: known.lookup }
  }

  /** X: the record this request's `get` returned and the placement snapshot's verdict. Both a refusal and a failed read give no statistics. */
  async function admitX(id: string): Promise<Admission> {
    let record: Record<string, unknown>
    try { record = await deps.get(id) } catch (error) {
      signal.throwIfAborted()
      // ARS-025 section 4.3, the one shared rule: only a positive absence of X (either NotFound tag with X's sessionID, on any version) is a completed
      // refusal (nothing to report). Any other rejection is a transient failure and is reported once, as a fixed message. Both give the same unavailable answer; the rule changes no wire body.
      if (isEstablishedSessionLoss(error, id)) return { kind: "refused" }
      diagnose()
      return { kind: "failed" }
    }
    signal.throwIfAborted()
    if (record.id !== id) return { kind: "refused" }
    try {
      const local = await deps.isLocal(record)
      signal.throwIfAborted()
      const time = record.time
      const created = typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined
      const validCreated = typeof created === "number" && Number.isSafeInteger(created) && created >= 0
      if (!local) {
        // Today: not admitted, no placement snapshot. With the composition's `foreign` seam an X with a valid creation time is placed once and classified.
        if (foreign === undefined || !validCreated) return { kind: "refused" }
        const placed = source.snapshot([record])
        if (!placed.placement.available) return { kind: "unplaced" }
        return foreign.verdict({ record, snapshot: placed }) === "eligible-elsewhere" ? { kind: "elsewhere", created, lookup: lookupOf(placed, id) } : { kind: "refused" }
      }
      if (!validCreated) return { kind: "failed" }
      const snapshot = source.snapshot([record])
      if (!snapshot.placement.available) return { kind: "failed" }
      return snapshot.placement.admitted.has(id) ? { kind: "admitted", record, created, lookup: lookupOf(snapshot, id) } : { kind: "refused" }
    } catch { signal.throwIfAborted(); diagnose(); return { kind: "failed" } }
  }

  const statistics: FamilyStatistics = createFamilyStatistics({
    journal: deps.journal, db: deps.db, store: deps.store, ...(deps.budget === undefined ? {} : { budget: deps.budget }), signal,
    report: message => diagnose(message),
  })

  /**
   * The registry's reference for the handle THIS issuance returned, resolved in the synchronous step that follows it and paired with the evidence of the
   * very read that was issued. Undefined when the reference is not that issuance's own (another ID, another generation, another handle).
   */
  function lifetimeOf(handle: string, id: string, cur: Evidence, keyId: Uint8Array | null): LifetimeInput | undefined {
    const reference = registry.resolve(handle)
    if (reference === undefined || reference.id !== id || reference.state !== "current" || reference.generations[reference.g]?.handle !== handle) return undefined
    return { reference, cur, keyId }
  }

  /** ONE scoped issuance for an `eligible-elsewhere` X and `decideAway` in the same synchronous turn. A failed issuance is unavailable: it proves nothing about supersession. */
  function away(handle: string, read: AdmittedRead, deliver: (answer: StatisticsAnswer) => void): void {
    let issued: IssueOutcome | undefined
    try {
      const scopedRead: ScopedRead = { ...read, scope: "eligible-elsewhere" }
      const outcome = source.decide(({ hPost, marksSince }) => scoped!.issueScopedAnswer({ reads: [scopedRead], hPost, marksSince }))
      if (outcome.kind === "issued") issued = outcome.byId.get(read.id)
    } catch { signal.throwIfAborted(); diagnose() }
    const decision = decideAway(registry, handle, issued)
    return deliver(decision === "changed" ? CHANGED : decision === "history-unavailable" ? HISTORY_UNAVAILABLE : UNAVAILABLE)
  }

  async function answer(handle: string, id: string, deliver: (answer: StatisticsAnswer) => void): Promise<void> {
    const fingerprints = deps.fingerprints()
    const tracking = fingerprints.status === "on"
    const keyId = fingerprints.status === "on" ? fingerprints.keyId : null
    // X's observation is taken in the same synchronous step that starts its admission read (ARS-024 section 3, I3a).
    let observation: Observation
    try { observation = registry.observe() } catch { signal.throwIfAborted(); return deliver(failed()) }
    const x = await admitX(id)
    // An X readable elsewhere is issued and decided in this one synchronous step, and nothing of it is read (see the header).
    if (x.kind === "elsewhere") return away(handle, { id, created: x.created, ...x.lookup, observation }, deliver)
    // The extra placement read of the foreign seam is not the path check's: its being unavailable keeps today's completed refusal for a generation some readable-here
    // read issued (`local`), read in this turn with nothing issued or awaited since, and the transient failure for any other handle.
    if (x.kind === "unplaced") return deliver(registry.resolve(handle)?.local === true ? UNAVAILABLE : failed())
    if (x.kind !== "admitted") return deliver(UNAVAILABLE)

    const state: Request = { pending: undefined, reads: [], reached: [], lifetimes: new Map(), changed: false }

    /** One native family read, with its own observation taken before it (I3a). A failure is the walk's failed read; this module reports nothing for it. */
    // Each walked Session is read under the project of its OWN native record: X's from this request's admission read, a descendant's from the family read that
    // admitted it (ARD-022 decision 4). A parent with no such project is not walked.
    const projects = new Map<string, string>()
    if (typeof x.record.projectID === "string") projects.set(id, x.record.projectID)
    const family = async (parent: string) => {
      const taken = registry.observe()
      const project = projects.get(parent)
      if (project === undefined) throw new TypeError("a family was asked for a Session whose project is unknown")
      const read = await inventory.family(parent, project)
      if (read.kind === "family") for (const child of read.children) if (typeof child.record.projectID === "string") projects.set(child.id, child.record.projectID)
      state.reached.push(parent)
      const created = new Map<string, number>()
      if (read.kind === "family") for (const child of read.children) created.set(child.id, child.created)
      state.pending = { observation: taken, created }
      return read
    }

    /**
     * ADR-011 placement of the records the read just before it admitted: ONE snapshot per at most `SNAPSHOT_IDS` records, each acquired after every native
     * read of it, and an unavailable one makes the whole check unavailable (never a shorter family). An empty family still asks once: a source that cannot
     * answer is not a confirmed empty family (ADR-011 section 7).
     */
    const place: PlacementCheck = records => {
      const read = state.pending
      if (read === undefined) throw new TypeError("a placement was asked without a family read")
      const admitted = new Set<string>()
      for (let at = 0; at === 0 || at < records.length; at += SNAPSHOT_IDS) {
        const chunk = records.slice(at, at + SNAPSHOT_IDS)
        const snapshot = source.snapshot(chunk)
        if (!snapshot.placement.available) return { available: false }
        for (const record of chunk) {
          const child = record.id
          if (typeof child !== "string" || !snapshot.placement.admitted.has(child)) continue
          const created = read.created.get(child)
          if (created === undefined) throw new TypeError("a placed record that the family read did not name")
          admitted.add(child)
          state.reads.push({ id: child, created, ...lookupOf(snapshot, child), observation: read.observation })
        }
      }
      return { available: true, admitted }
    }

    /**
     * The one issuance (step 4). Returns whether the final snapshot may open.
     *
     * First EVERY admitted reading of EVERY Session is reconciled, whatever the walk became and whichever Sessions will be issued: two readings of one Session
     * that disagree (X again under a descendant, a descendant under two parents) are an I3b conflict even when the walk failed or was withheld, and the answer
     * is unavailable with nothing issued and no fact read. Only then is issuance limited: X's admission and every reading of X, and, for a walk that settled,
     * every reading of each descendant it read. A descendant the walk did not read, or a walk that did not settle, issues no control for it.
     */
    const issue = (walked: boolean): boolean => {
      const xRead: AdmittedRead = { id, created: x.created, ...x.lookup, observation }
      if (admittedReadsConflict([xRead, ...state.reads])) { diagnose(); return false }
      const reads: AdmittedRead[] = [xRead]
      const members = new Set<string>(walked ? state.reached.filter(member => member !== id) : [])
      for (const member of members) if (!state.reads.some(read => read.id === member)) throw new TypeError("a descendant the walk read has no admission")
      for (const read of state.reads) if (read.id === id || members.has(read.id)) reads.push(read)
      const outcome = source.decide(({ hPost, marksSince }) => registry.issueAnswer({ reads, hPost, marksSince }))
      // The owner ended: abandoned. I3b (reads of one ID conflict) leaves no read that can be trusted: a failed answer.
      if (outcome.kind === "aborted") return false
      if (outcome.kind === "unavailable") { diagnose(); return false }
      const issuedX = outcome.byId.get(id)
      // T6 or T7: the answer cannot be trusted and the page retries.
      if (issuedX === undefined || issuedX.kind !== "issued") return false
      // A superseded handle, or one this issuance superseded (T4): the view changed, and no figure of the new lifetime is shown under the old handle.
      if (issuedX.transition === "T4" || issuedX.handle !== handle) { state.changed = true; return false }
      for (const sessionId of new Set(reads.map(read => read.id))) {
        const issued = outcome.byId.get(sessionId)
        if (issued?.kind !== "issued") continue // a stale descendant has no lifetime: the statistics fall back to X's own figures
        // The evidence about a Session is the registry's representative of its readings, the one it judged the Session by, whichever order they arrived in.
        const { cur } = representativeRead(reads.filter(read => read.id === sessionId))
        const lifetime = lifetimeOf(issued.handle, sessionId, cur, keyId)
        if (lifetime !== undefined) state.lifetimes.set(sessionId, lifetime)
      }
      return true
    }

    await statistics.read({
      selected: id, tracking, family, place, issue,
      lifetime: session => state.lifetimes.get(session),
      current: sessionHandle => registry.current(sessionHandle),
      release: body => {
        if (state.changed) return deliver(CHANGED)
        if (body === null) return deliver(UNAVAILABLE)
        return deliver(Object.freeze({ status: "ok" as const, body: Object.freeze({ session: Object.freeze({ handle, title: releasedTitle(x.record) }), ...body }) }))
      },
    })
  }

  return {
    live,
    async read(request, send) {
      /**
       * The one hand-over: the owner is checked again here, in the turn of `send`, so an answer of an owner that ended is the unavailable one. Once it has begun
       * it is never begun again, whatever `send` or the reporter then does: a `send` that wrote and then threw is reported, not answered a second time.
       */
      let begun = false
      const deliver = (answer: StatisticsAnswer): void => {
        if (begun) return
        begun = true
        try { send(live() ? answer : UNAVAILABLE) } catch { diagnose() }
      }
      if (!live()) return deliver(UNAVAILABLE)
      const handle = request.handle
      const reference = typeof handle === "string" ? registry.resolve(handle) : undefined
      // An unknown handle (malformed, never issued, another owner instance), after the abort included.
      if (typeof handle !== "string" || reference === undefined) return deliver(UNAVAILABLE)
      try {
        await answer(handle, reference.id, deliver)
      } catch (error) {
        // An abort abandons the answer: not a failure, nothing reported. A broken input contract is the caller's bug, reported apart.
        if (!live()) return deliver(UNAVAILABLE)
        return deliver(failed(error instanceof RangeError || error instanceof TypeError ? STATISTICS_CONTRACT_MESSAGE : STATISTICS_FAILED_MESSAGE))
      }
    },
  }
}
