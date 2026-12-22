import { randomBytes } from "node:crypto"
import type { DispatchPosition, FamilyMember, LookupRead, LookupResult } from "./dispatch-recipient.js"
import type { EngineeringHistory } from "./engineering-history.js"
import { HISTORY_UNAVAILABLE, type ForeignAdmission, type HistoryUnavailable } from "./foreign-history.js"
import { isEstablishedSessionLoss } from "./native-session-loss.js"
import type { NativeFamilyInventory } from "./native-family-inventory.js"
import { SNAPSHOT_IDS } from "./placement-admission.js"
import type { RecipientsResult, SharedReader } from "./placement-reader.js"
import { releasedTitle, type EntryHandles, type SessionIdentity } from "./session-catalog.js"
import { JOURNAL_CONTINUATION_BOUND, JOURNAL_PAGE_LIMIT } from "./session-journal.js"
import type { AdmittedRead, AnswerOutcome, Evidence, Observation, ScopedRead, ScopedSessionRegistry, SessionRegistry } from "./session-registry.js"
import type { RootsLookup, RootsSnapshot, RootsSource } from "./session-roots-catalog.js"

/**
 * The owner side of the retained parent Timeline (ARS-025 sections 3, 4.1 steps 1-5b and 5; ARS-024 sections 3, 6, 9 and 13; ARS-023 B2 and D27 R7),
 * over the isolated retained projection `EngineeringHistory.sessionRetainedTimeline`.
 *
 * ISOLATED PRODUCTION MODULE. Nothing imports it: no route, listener, plugin entry point or page uses it, the live flat discovery and the live
 * Session journal are untouched, and nothing in a shipping profile builds one. It is switched in only with the other slices under ADR-014's holds
 * (F4, F5) and ARS-024's Confirmation. It adds no route, gate, scope or wire change beyond ARS-025.
 *
 * What it owns, and nothing else: the ONE answer of a Timeline request. It sequences the reads the projection needs, issues every handle that
 * answer names in ONE registry issuance, gives the projection that issuance's own evidence, and returns what the projection returned.
 *
 *   1. L0, ONE real Store read transaction before any await: `source.decide`'s own transaction, whose first read fixes the snapshot and gives the
 *      ledger boundary b (its hPost), and, when recipients are wanted, the mark-schema state (a schema inspection, no row or mark of any Session; ARS-023 B2
 *      amendment). It selects nothing and reads no record of X, because X's placement is not yet known. It is confirmed closed, or the shared connection is
 *      contained by the Store owner (ADR-014 F3a), before this module can yield; a foreign or unconfirmed transaction or a latched bridge ends the answer
 *      there, with nothing awaited. X's own observation (`registry.observe()`, hPre) is taken right after, so b <= hPre.
 *   2. N_X. X's native `get`, the path check and ONE placement snapshot (`source.snapshot`). X is `readable-here` (today's admission), `eligible-elsewhere`
 *      (only when the composition supplies `foreign`, below) or refused.
 *   3. N_F. ONE unpaged native family read (`inventory.family`, with its own observation), only for a `readable-here` X, then the children in placement
 *      snapshots of at most `SNAPSHOT_IDS` records each, each acquired after every native read of it. A family of one read is never several reads of one
 *      family: a failed or refused snapshot, an over-limit family or a stale child makes the WHOLE family read failed, never a shorter list.
 *   4. ONE `registry.issueAnswer` for X and every admitted child, inside one Store snapshot (`source.decide`: hPost, every `marksSince` and the
 *      registry's own decision). This is what makes the caller's and the children's admissions one answer (ARS-024 section 9; D27 R7): the
 *      projection's `FamilyMember.handle`, its `child` evidence and its `subject` are all taken from THIS issuance, in the synchronous step that
 *      follows it, and nothing is read from an earlier answer, a table or the registry's stored fingerprints. L0′ (ARS-023 B2 amendment) runs inside this
 *      same transaction, before `issueAnswer`, and only for a `readable-here` X with recipients wanted: the projection's `sessionTimelineCandidates`
 *      selects the provisional candidates at the SAME b that L0 read, and only if the mark-schema state equals L0's. A failed selection throws out of the
 *      transaction before issuance, so nothing is issued and the answer is the transient failure (step 5b) a failed L0 gives.
 *   5. N_B1..N_Bk. The reported-recipient host batches, each its own independent snapshot of at most `RECIPIENT_BATCH_LIMIT` candidates, asked about
 *      exactly the candidates L0′ selected (step 4): that selection is never read again, so no later change can add a candidate, and the final
 *      release revalidates every pair. One failed batch fails
 *      the lookups whole; no batch is retried, and nothing claims that two batches agree. No Store transaction is open across any await.
 *   6. L_f and the release: ONE synchronous `sessionRetainedTimeline` call, with the registry's `current` as the generation guard evaluated in that
 *      call's own turn. The projection decides eligibility, classification, the recipient lifetime, notes, order and the release table of ARS-024
 *      section 9, and calls `remember` once for a released page. This module adds no eligibility rule and no fallback. The projection reads the Store
 *      through `Store.ownerRead` (ADR-016) and only for an admitted X: every answer for an X that is not admitted (a refusal, a failed read, a refused
 *      L0 snapshot) is decided by `sessionTimelineUnread`, with no Store statement.
 *
 * An `eligible-elsewhere` X (ARD-022 decision 5; ARS-025 "Routes with a fresh admission read", step 4c). Only when the composition passes `foreign`. The order
 * of steps 1, 2 and 4 is unchanged (the registry's issuance runs for this X too, as a scoped read), but nothing reads a record of X: no candidate selection
 * (L0′ never runs), no journal row, fact, entry or family read, no host batch and no projection call. Its answer is decided after issuance, in ONE
 * synchronous turn that reads `registry.resolve(handle)`, whose `local` and `state` belong to the request's own generation and are read together there,
 * never from a value taken earlier:
 *   - T6 or T7 for X: unavailable (step 2), before anything below;
 *   - the generation is `local` (some readable-here read or capture issued it): today's answer for a completed read that refused X, the journal rule
 *     (O3 when it applies; a retained chain ends; an O3 continuation stays O3), whether or not the handle is superseded (ARS-024 V48);
 *   - otherwise a continuation cannot be one of ours: unavailable; otherwise step 4c: `changed` when the handle is superseded (before this request or by T4
 *     in it), else `{"status":"history-unavailable","reason":"not-verified-here"}`.
 * A failed issuance is decided from the same registry state: `local` keeps today's transient failure (step 5b), anything else is unavailable, so a handle that
 * was never local never reaches the O3 owner.
 *
 * What it does not own, and passes through. The journal rule (ARS-025 section 4.1, steps 5a, 5b and 6: the O3 body, or the unavailable body) is the O3
 * witness owner's: the answer is `{ status: "journal-rule", refused }` and nothing here builds an O3 body. `refused` is X's refusal
 * evidence (`RefusedRecord`, ARS-025 section 12.5), taken from X's own admission read of this request and attached to EVERY `journal-rule`, so the O3 owner
 * needs no second read of X and the evidence never rides the optional family input.
 *
 * X's admission read follows ARS-025 section 4.3 and ARS-026 section 2: a record that is not admitted, and a positive absence of X (either NotFound tag,
 * on any OpenCode version, with X's `sessionID`: `isEstablishedSessionLoss`), are completed refusals (5a, never Interrupted); every other rejection, a record without a valid creation
 * time and an unavailable placement are transient failures (5b). A superseded request handle still outranks Interrupted (the release block, step 6).
 *
 * Outcomes of steps 1 to 4 of ARS-025 section 4.1, decided here because they need this answer's issuance: an unknown handle or continuation
 * (including a continuation of another Session) and T6 or T7 for X are `unavailable`; a superseded handle, or one this answer superseded (T4), is
 * `changed`. An O3 (`this-instance`) continuation is the journal owner's table, not this one: the route that recognised it says so
 * (`instanceContinuation`), and this module answers only what depends on X's admission now (step 3): `changed` when X is admitted, `journal-rule` when
 * it is not admitted (refused or failed), `unavailable` for T6 or T7.
 *
 * Lifecycle. One registry, one `AbortSignal`, one owner instance key and one continuation table (bound `JOURNAL_CONTINUATION_BOUND`, oldest forgotten
 * first). A continuation is the stored position of one Session, bound to EXACTLY the request handle it was issued under (ARS-025 section 5, "Exact binding
 * first"): it opens only with that handle, never with another handle of the same Session (another generation's, or a later one), and that is decided before
 * any read, as step 1 of section 4.1 (`unavailable`), never as a loss, a `changed` or a fallback. It is revisitable (a retry after `interrupted`, or going
 * back, reads the same position again) and is never consumed. After the abort every call is `unavailable`, the table is dropped, an answer in flight is
 * abandoned before it issues a handle or stores a continuation. Nothing else outlives a call: no admission, evidence, reference, handle or title is kept
 * between requests.
 *
 * Hand-over (ARS-025 section 12.9). The answer is not returned: it is given to the route's `send`, once, in the SAME synchronous turn as the release that
 * decided it. For the released page that turn holds the projection's release table, its `GenerationGuard` checks (`callerCurrent` for X and `handleCurrent`
 * for every handle the page names) and `remember`; no Promise resolution lies between those checks and `send`, so another route's issuance cannot supersede
 * a generation between the guard and the write. Every other outcome is handed over the same way. `send` is the route's guarded block: it serializes and
 * writes in that same turn. The owner ended before the block: `send` gets the unavailable answer (the route's existing abort handling may still decide
 * not to write it). A throw from `send` is reported once as the fixed failure message and is not retried, and a reporter that throws is contained: neither can start a second handover.
 *
 * Non-disclosure (OC-003). The answer is the projection's closed body: no native ID, record, cursor, fingerprint, key, slug, ledger position, digest
 * or count. A dependency failure is reported as ONE of two fixed messages (a failed read, or a broken contract of the projection), and nothing that was
 * thrown is read.
 *
 * Interface the accepting caller must supply (and nothing more; `page` takes the route's `send`, see "Hand-over"):
 *   - `registry`      the owner's one registry; `source.decide` and the registry's `ledgerBoundary` come from one `createRootsSourceBridge`;
 *   - `inventory`     `NativeFamilyInventory`, for the one family read;
 *   - `get`, `isLocal` X's admission read and the owner's path check;
 *   - `source`        `RootsSource` (`snapshot` for at most `SNAPSHOT_IDS` records, `decide`) plus `recipients`: one host batch, which is
 *                     `reader.readRecipients` of the SAME bound reader the bridge reads, or an unavailable result while it is unbound;
 *   - `history`       `store.engineeringHistory` of the SAME Store whose connection the bridge reads;
 *   - `entries`       the owner's entry handle codec; `fingerprints` the owner's one decision per instance (ADR-014 section 1).
 *   - `recipientCapability` the owner's one decision about the reported-recipient capability, independent of `fingerprints`; absent means disabled (see the dependency).
 */

/** The projection's own types, taken from the one module that exposes it, so this module imports nothing from the projection's file. */
type Projection = Pick<EngineeringHistory, "sessionTimelineCandidates" | "sessionTimelineMarkSchema" | "sessionRetainedTimeline" | "sessionTimelineUnread">
type TimelineInput = Parameters<Projection["sessionRetainedTimeline"]>[0]
export type TimelineAnswer = ReturnType<Projection["sessionRetainedTimeline"]>
export type TimelinePage = Extract<TimelineAnswer, { status: "page" }>["body"]
type TimelineSubject = NonNullable<TimelineInput["subject"]>
type FingerprintKey = TimelineInput["fingerprints"]
/** The mark-schema state L0 observed, as the projection names it: this module reads no mark module. */
type MarkSchema = ReturnType<Projection["sessionTimelineMarkSchema"]>
type FamilyReads = TimelineInput["reads"]["family"]

/**
 * One reported-recipient candidate as the shared reader takes it. It is derived from the reader's own operation (a type-only use of the reader): the private
 * lookup that defines it is imported by the reader alone (ARS-023 D18), so this module cannot name it.
 */
type DispatchCandidate = Parameters<SharedReader["readRecipients"]>[1][number]

/**
 * The most candidates one N_B snapshot holds: the pure `SNAPSHOT_IDS`, which equals the private lookup's batch size (a test pins the two equal, and that 51
 * candidates go as 50 and 1). This module imports no private lookup for it.
 */
const RECIPIENT_BATCH_LIMIT = SNAPSHOT_IDS

/** `source.recipients` is one ARS-023 N_B snapshot: `SharedReader.readRecipients` (`src/placement-reader.ts`), 1 to `RECIPIENT_BATCH_LIMIT` candidates. */
export type TimelineSource = Pick<RootsSource, "snapshot" | "decide"> & Readonly<{
  recipients(session: string, candidates: readonly DispatchCandidate[]): RecipientsResult
}>

/**
 * `instanceContinuation`: the route found `continuation` in the journal owner's O3 table, not in this one (ARS-025 section 4.1 step 3). It is the only
 * thing this module knows about that table. `continuation` is then ignored.
 */
export type TimelineRequest = Readonly<{ handle: unknown; continuation?: unknown; instanceContinuation?: true }>

/**
 * X's refused admission record (ARS-025 section 12.5, "X's refusal evidence, on every O3 entry"): taken from the record this request's own completed
 * admission read of X returned, when that record has `id = X` and a valid `time.created` and X was nevertheless not admitted (moved out of scope, or
 * refused by placement). `parentID` is the record's parent or null, `fork` whether it names a fork. It is route-only, never serialized, and it is the
 * only thing the O3 body needs from X's native record: X is never read a second time for it.
 */
export type RefusedRecord = Readonly<{ created: number; parentID: string | null; fork: boolean }>

/**
 * The journal rule's answer, with X's refusal evidence beside it on EVERY occurrence (ARS-025 section 12.5): `null` for a positive absence, a transient
 * failure, an incomplete read, a record of another ID, and for every `journal-rule` decided before X's admission read completed. It does not depend on the
 * optional family read, so it is present exactly when the family is not.
 */
export type RuleHandover = Readonly<{ status: "journal-rule"; refused: RefusedRecord | null }>

export type { HistoryUnavailable }

/** What the owner hands to the route's `send`: the projection's answer, with `journal-rule` carrying X's refusal evidence. */
export type TimelineHandover = Exclude<TimelineAnswer, { status: "journal-rule" }> | RuleHandover | HistoryUnavailable

/** The route's guarded block of ARS-025 section 12.9: it serializes the answer and writes it in the turn it is called, and never awaits. */
export type TimelineSend = (answer: TimelineHandover) => void

export interface RetainedTimelineOwner {
  /** True until the owner lifetime ends. Callers check it again when they write a response. */
  live(): boolean
  /**
   * Hands the projection's answer to `send`, exactly once, in the synchronous turn of the release that decided it (section 12.9): `{ status: "page", body }`,
   * or one of the four plain statuses. `journal-rule` (with X's refusal evidence beside it) is the O3 owner's to answer (an O3 body or the unavailable body);
   * every other status is a body of its own. This call never rejects, and never calls `send` twice.
   */
  page(request: TimelineRequest, send: TimelineSend): Promise<void>
}

export const TIMELINE_FAILED_MESSAGE = "Dashboard Session timeline read failed"
export const TIMELINE_CONTRACT_MESSAGE = "Dashboard Session timeline projection contract violated"

const UNAVAILABLE: TimelineAnswer = Object.freeze({ status: "unavailable" })
const CHANGED: TimelineAnswer = Object.freeze({ status: "changed" })
const JOURNAL_RULE: TimelineAnswer = Object.freeze({ status: "journal-rule" })

type BaseSelection = ReturnType<Projection["sessionTimelineCandidates"]>
/** A continuation: the position, and the one request handle it was issued under. The handle names the Session and its generation; nothing else is kept. */
type Stored = Readonly<{ handle: string; position: DispatchPosition }>
/** A native child that placement admitted, with what its snapshot said about it, before any handle exists. */
type Child = Readonly<{ id: string; created: number; record: Readonly<Record<string, unknown>>; lookup: Pick<AdmittedRead, "cur" | "lookup"> }>
type Family =
  | Readonly<{ status: "failed" | "over-limit" }>
  | Readonly<{ status: "ok"; children: readonly Child[]; observation: Observation }>

export type { ForeignAdmission }

/**
 * The owner's one registry, and so the owner lifetime (I3). A `ForeignAdmission` needs the registry's scoped issuance (`ScopedSessionRegistry`), so the
 * type itself keeps one registry for both kinds of read and gives an owner without `foreign` no way to issue an `eligible-elsewhere` read.
 */
type Registered = Readonly<{ registry: SessionRegistry; foreign?: undefined }> | Readonly<{ registry: ScopedSessionRegistry; foreign: ForeignAdmission }>

export function createRetainedTimelineOwner(deps: Registered & Readonly<{
  inventory: NativeFamilyInventory
  /** The admission read of one Session: the record the host returns for exactly this Session. */
  get(sessionID: string): Promise<Record<string, unknown>>
  /** The owner's path check (`sessionIsLocal`). */
  isLocal(session: Record<string, unknown>): Promise<boolean>
  source: TimelineSource
  history: Projection
  entries: Pick<EntryHandles, "seal">
  /** The owner's one decision about fingerprints, read once per request; never kept (ADR-014 section 1, "Decided once"). */
  fingerprints(): FingerprintKey
  /**
   * The reported-recipient capability (`dashboard-dispatch-recipient`, ARS-023 B8 and "Compatibility"), a decision of its own that tracking does not imply and does
   * not replace. Read once per request; never kept. Optional, and only `true` enables it: absent, or anything else, is DISABLED. Disabled, the answer asks nothing
   * optional: no candidate selection (L0's scan) and no host batch, so a first page stores `outcomes-only` for the whole chain, with every member's note and no
   * recipient, whatever the tracking (an empty scan is not the capability, and a scan is not asked for when it is absent). Enabled, the chain is `recipients` unless
   * a first-page batch fails; with no candidate nothing is asked and the lookup that ran and found nothing is the successful, empty one.
   */
  recipientCapability?(): boolean
  /** Receives one of two fixed messages only; never native text, identifiers or paths. */
  report(message: string): void
}>): RetainedTimelineOwner {
  const { registry, inventory, source, history } = deps
  const foreign = deps.foreign
  const scoped: ScopedSessionRegistry | undefined = deps.foreign === undefined ? undefined : deps.registry
  const { signal } = registry
  const live = () => registry.live()
  const continuations = new Map<string, Stored>()
  /** The owner instance key of the three keyed digests of every position. It lives and dies with the table. */
  const ownerKey = randomBytes(32)
  if (signal.aborted) continuations.clear()
  else signal.addEventListener("abort", () => continuations.clear(), { once: true })

  /** Called by the projection once, in the synchronous release that follows the abort check, so an abandoned answer never reaches it. */
  const remember = (handle: string) => (position: DispatchPosition): string => {
    const key = randomBytes(32).toString("hex")
    continuations.set(key, { handle, position })
    if (continuations.size > JOURNAL_CONTINUATION_BOUND) continuations.delete(continuations.keys().next().value!)
    return key
  }

  /**
   * A dependency that threw (the family read, a placement snapshot, the Store snapshot or a host batch) reports one fixed message and nothing that was
   * thrown. A refusal is not a failure and reports nothing: a host `get` or path check that did not admit X, a placement source that is unavailable.
   * The diagnostic channel is not part of the answer: a reporter that throws is contained here, so it can neither change an outcome nor start, repeat or
   * replace a handover.
   */
  const diagnose = (message: string = TIMELINE_FAILED_MESSAGE) => {
    if (!live()) return
    try { deps.report(message) } catch { /* nothing else can report that the reporter failed */ }
  }
  const lookupOf = (snapshot: RootsSnapshot, id: string): Pick<AdmittedRead, "cur" | "lookup"> => {
    const known: RootsLookup | undefined = snapshot.lookups.get(id)
    return known === undefined ? { cur: null, lookup: "absent" } : { cur: known.cur, lookup: known.lookup }
  }

  /**
   * X: the record this request's `get` returned, and the placement snapshot's verdict. `refused` is a completed read that did not admit X (5a), `failed` one
   * that did not complete (5b). A refusal carries `evidence` only when the record read has `id = X` and a valid creation time (see `RefusedRecord`): a positive
   * absence and a record of another ID have none. The record is the one this call already read; nothing is read again for it. `elsewhere` is X eligible but not
   * readable here (`ForeignAdmission`), with the same evidence a refusal carries: the journal rule needs it when the request's generation is local.
   */
  async function admitX(id: string): Promise<
    | Readonly<{ kind: "admitted"; record: Record<string, unknown>; created: number; lookup: Pick<AdmittedRead, "cur" | "lookup"> }>
    | Readonly<{ kind: "elsewhere"; created: number; lookup: Pick<AdmittedRead, "cur" | "lookup">; evidence: RefusedRecord | null }>
    /**
     * The path check refused X and the placement source could not say whether X is `eligible-elsewhere`. The path check alone is today's completed refusal, which no
     * placement read took part in, so what this means is decided where the request's generation is read (see `answer`), never here.
     */
    | Readonly<{ kind: "unplaced"; evidence: RefusedRecord | null }>
    | Readonly<{ kind: "refused"; evidence: RefusedRecord | null }> | Readonly<{ kind: "failed" }>> {
    let record: Record<string, unknown>
    // ARS-025 section 4.3, ARS-026 section 2: only a positive absence of X (either NotFound tag with X's `sessionID`, on any OpenCode version) is a completed
    // refusal (5a); every other rejection is a transient failure (5b).
    try { record = await deps.get(id) } catch (error) { signal.throwIfAborted(); return isEstablishedSessionLoss(error, id) ? { kind: "refused", evidence: null } : { kind: "failed" } }
    signal.throwIfAborted()
    if (record.id !== id) return { kind: "refused", evidence: null }
    const time = record.time
    const created = typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined
    const validCreated = typeof created === "number" && Number.isSafeInteger(created) && created >= 0
    const evidence: RefusedRecord | null = validCreated
      ? { created, parentID: typeof record.parentID === "string" ? record.parentID : null, fork: record.fork !== undefined && record.fork !== null } : null
    try {
      const local = await deps.isLocal(record)
      signal.throwIfAborted()
      if (!local) {
        // Today: not admitted, no placement snapshot. With the composition's `foreign` seam an X with a valid creation time is placed once and classified.
        if (foreign === undefined || !validCreated) return { kind: "refused", evidence }
        const placed = source.snapshot([record])
        if (!placed.placement.available) return { kind: "unplaced", evidence }
        return foreign.verdict({ record, snapshot: placed }) === "eligible-elsewhere"
          ? { kind: "elsewhere", created, lookup: lookupOf(placed, id), evidence } : { kind: "refused", evidence }
      }
      if (!validCreated) return { kind: "failed" }
      const snapshot = source.snapshot([record])
      if (!snapshot.placement.available) return { kind: "failed" }
      return snapshot.placement.admitted.has(id) ? { kind: "admitted", record, created, lookup: lookupOf(snapshot, id) } : { kind: "refused", evidence }
    } catch { signal.throwIfAborted(); diagnose(); return { kind: "failed" } }
  }

  /**
   * N_F: ONE native read, then the children in snapshots of at most `SNAPSHOT_IDS`. Any failure fails the whole family. The read names the project of X's own
   * native record, the one this request's admission read returned (ARD-022 decision 4), never the owner's by default; a record without one reads no family.
   */
  async function readFamily(id: string, parentRecord: Readonly<Record<string, unknown>>): Promise<Family> {
    const project = parentRecord.projectID
    if (typeof project !== "string") { diagnose(); return { status: "failed" } }
    let observation: Observation
    try { observation = registry.observe() } catch { signal.throwIfAborted(); diagnose(); return { status: "failed" } }
    let read: Awaited<ReturnType<NativeFamilyInventory["family"]>>
    try { read = await inventory.family(id, project) } catch { signal.throwIfAborted(); diagnose(); return { status: "failed" } }
    signal.throwIfAborted()
    if (read.kind === "over-limit") return { status: "over-limit" }
    const children: Child[] = []
    try {
      for (let at = 0; at < read.children.length; at += SNAPSHOT_IDS) {
        const chunk = read.children.slice(at, at + SNAPSHOT_IDS)
        // One snapshot per chunk, acquired after every native read of it. An unavailable one fails the whole family: a shorter list reads as a complete one.
        const snapshot = source.snapshot(chunk.map(row => row.record))
        if (!snapshot.placement.available) return { status: "failed" }
        for (const row of chunk) {
          if (snapshot.placement.admitted.has(row.id)) children.push({ id: row.id, created: row.created, record: row.record, lookup: lookupOf(snapshot, row.id) })
        }
        signal.throwIfAborted()
      }
    } catch { signal.throwIfAborted(); diagnose(); return { status: "failed" } }
    return { status: "ok", children, observation }
  }

  /**
   * N_B1..N_Bk: one independent snapshot per at most 50 of the candidates that L0 froze with the boundary. `base` is that frozen selection: it is never
   * read again, so a row that changes after L0 can neither add a candidate nor remove one; the projection's final release decides what binds (ARS-023 B1).
   */
  async function readLookups(id: string, base: BaseSelection): Promise<LookupRead> {
    const candidates = base
    if (candidates.status !== "available") return { status: "failed" }
    const results: LookupResult[] = []
    for (let at = 0; at < candidates.candidates.length; at += RECIPIENT_BATCH_LIMIT) {
      // Each batch is one synchronous turn, and the owner yields between them.
      if (at > 0) { await Promise.resolve(); signal.throwIfAborted() }
      const batch = candidates.candidates.slice(at, at + RECIPIENT_BATCH_LIMIT)
      let read: RecipientsResult
      try { read = source.recipients(id, batch.map(identity => ({ messageID: identity.messageId, callID: identity.callId, status: identity.status }))) } catch { diagnose(); return { status: "failed" } }
      // A mandatory failure (the reader's own latch) and an optional dispatch failure are the same failed batch: nothing is released from it.
      const released = read.available ? read.batch : undefined
      if (released === undefined || !released.released || released.recipients.length !== batch.length) return { status: "failed" }
      batch.forEach((identity, index) => results.push({ identity, recipient: released.recipients[index] ?? null }))
    }
    return { status: "ok", results }
  }

  async function answer(handle: string, id: string, scope: "first" | "retained" | "instance", after: DispatchPosition | undefined, deliver: (answer: TimelineHandover) => void): Promise<void> {
    // X's refusal evidence (ARS-025 section 12.5): set once, by X's own admission read below, and attached to EVERY `journal-rule` this answer hands over,
    // whatever the family read did. Before that read completes there is none.
    let refused: RefusedRecord | null = null
    const handOver = (answer: TimelineAnswer | HistoryUnavailable): void => deliver(answer.status === "journal-rule" ? { status: "journal-rule", refused } : answer)
    const fingerprints = deps.fingerprints()
    const tracking = fingerprints.status === "on"
    const recipientsCapable = deps.recipientCapability?.() === true
    const wantsRecipients = recipientsCapable && tracking && scope !== "instance" && (after === undefined || (after.modes.family === "family-links" && after.modes.dispatch === "recipients"))
    let boundary = 0
    const generations = { callerCurrent: () => registry.current(handle), handleCurrent: (other: string) => registry.current(other) }

    /**
     * The journal's outcome for an X that is not admitted, decided by the projection's own release block over a failed or lost owner read. No page is released
     * and no Store statement is run for it, whatever the reason X is not admitted, including a refused L0 snapshot (ADR-016).
     */
    const stopped = (owner: { status: "failed" } | { status: "lost" }): void => {
      if (scope === "instance") return handOver(JOURNAL_RULE)
      const input: TimelineInput = {
        session: id, self: { handle, title: null }, boundary, limit: JOURNAL_PAGE_LIMIT, ...(after ? { after } : {}), key: ownerKey, tracking: false, fingerprints,
        child: () => undefined, reads: { owner, family: { status: "failed" }, lookups: { status: "failed" } }, generations,
        identity: () => { throw new RangeError("no member is read for a Session that is not admitted") }, entry: () => undefined,
        remember: () => { throw new RangeError("no page is released for a Session that is not admitted") },
      }
      return handOver(history.sessionTimelineUnread(input))
    }

    /**
     * An `eligible-elsewhere` X (see the header): issued as a scoped read, nothing of X read, and decided in one synchronous turn after the issuance. The caller
     * has already set `refused` (the journal rule needs X's refusal evidence), and `observation` is the one taken before X's native read.
     */
    const elsewhere = (x: Readonly<{ created: number; lookup: Pick<AdmittedRead, "cur" | "lookup"> }>, observation: Observation): void => {
      let outcome: AnswerOutcome | undefined
      try {
        const read: ScopedRead = { id, created: x.created, ...x.lookup, observation, scope: "eligible-elsewhere" }
        outcome = source.decide(({ hPost, marksSince }) => scoped!.issueScopedAnswer({ reads: [read], hPost, marksSince }))
      } catch { signal.throwIfAborted(); diagnose() }
      if (outcome?.kind === "aborted") return handOver(UNAVAILABLE)
      const issued = outcome?.kind === "issued" ? outcome.byId.get(id) : undefined
      // Step 2: T6 or T7. The page retries.
      if (issued !== undefined && issued.kind !== "issued") return handOver(UNAVAILABLE)
      // THE read point (ARS-024 amendment, ARS-025 "Final synchronous decision"): the request's generation, its `local` and its supersession, in one synchronous
      // copy taken here, after issuance, with nothing awaited since. Nothing is taken from before this turn.
      const request = registry.resolve(handle)
      if (request === undefined) return handOver(UNAVAILABLE)
      // Local: some readable-here read or capture issued this generation, so today's answers stand for a completed read that refused X, superseded or not.
      // A failed issuance keeps today's transient failure for it.
      if (request.local) return stopped({ status: issued === undefined ? "failed" : "lost" })
      // Never local: its answer is never the journal rule and never O3. A failed issuance proves nothing about supersession in this request.
      if (issued === undefined || scope !== "first") return handOver(UNAVAILABLE)
      // Step 4c: `changed` when the handle is superseded or this request superseded it (T4), else the closed unavailable-history body.
      return handOver(request.state === "superseded" ? CHANGED : HISTORY_UNAVAILABLE)
    }

    // L0 (ARS-023 B2 amendment, step 1): the boundary b, and the mark-schema state when recipients are wanted, come from ONE real Store read transaction, taken
    // here before any await. It is the bridge's own `decide` transaction: its first read fixes the snapshot and gives b (hPost), it is closed and CONFIRMED
    // closed (or the shared connection is contained, ADR-014 F3a) before this function can yield. It reads no row or mark of X: whether X may be read here is
    // not yet known, so the provisional candidates are selected later (L0′, in the issuance transaction, at this same b). A connection that is busy with
    // someone else's transaction, a latched bridge or an unclosable snapshot stops the answer here: nothing is awaited from it.
    // What the answer learns later can only revoke (a candidate with no exact host result is unbound) and the projection revalidates every pair at L_f.
    let schema: MarkSchema | undefined
    if (scope !== "instance") {
      try {
        const l0 = source.decide(({ hPost }) => ({ hPost, schema: wantsRecipients ? history.sessionTimelineMarkSchema() : undefined }))
        boundary = l0.hPost
        schema = l0.schema
      } catch { signal.throwIfAborted(); diagnose(); return stopped({ status: "failed" }) }
    }
    // X's own observation (hPre) follows b, so b <= hPre: the registry's mark window covers at least every row the page can show. Still before X's native read.
    let observation: Observation | undefined
    try { observation = registry.observe() } catch { signal.throwIfAborted(); diagnose() }
    if (observation === undefined) return stopped({ status: "failed" })
    const x = await admitX(id)
    if (x.kind === "refused" || x.kind === "elsewhere") refused = x.evidence
    if (x.kind === "elsewhere") return elsewhere(x, observation)
    if (x.kind === "unplaced") {
      // The extra placement read that classifies an away X is this composition's, not the path check's: its being unavailable must not turn a completed refusal into
      // an interruption. The request's generation is read here, in the same synchronous turn that follows X's admission read and with nothing issued or awaited since:
      // a generation some readable-here read or capture issued (`local`) keeps today's completed refusal (5a), its evidence kept for the journal rule, whether or not
      // the handle is superseded (V48); any other handle (never local, or unknown) keeps the transient failure it always had (5b).
      if (registry.resolve(handle)?.local === true) { refused = x.evidence; return stopped({ status: "lost" }) }
      return stopped({ status: "failed" })
    }
    if (x.kind !== "admitted") return stopped({ status: x.kind === "refused" ? "lost" : "failed" })

    // A chain without family links asks no family read; a chain without recipients asks no host read (ARS-023 B8, "a later page reads only what the stored modes need").
    const needsFamily = scope !== "instance" && (after === undefined || after.modes.family === "family-links")
    const family: Family = needsFamily ? await readFamily(id, x.record) : { status: "failed" }
    signal.throwIfAborted()

    // ONE issuance for X and every admitted child (ARS-024 sections 3 and 9; D27 R7), after every native read and every placement snapshot of the answer.
    const reads: AdmittedRead[] = [{ id, created: x.created, ...x.lookup, observation }]
    if (family.status === "ok") for (const child of family.children) reads.push({ id: child.id, created: child.created, ...child.lookup, observation: family.observation })
    let outcome: AnswerOutcome
    // L0′ (ARS-023 B2 amendment): in this very transaction, before `issueAnswer`, only for a `readable-here` X (this point is reached for no other) and only when
    // recipients are wanted. It selects at L0's b, with L0's mark-schema state required. A failed selection throws out of the transaction: nothing is issued and
    // the answer is the transient failure a failed L0 gives (step 5b).
    let base: BaseSelection | undefined
    try {
      const issuance = source.decide(({ hPost, marksSince }) => {
        const selected = wantsRecipients ? history.sessionTimelineCandidates({ session: id, boundary, tracking: true, ...(schema === undefined ? {} : { schema }) }) : undefined
        if (selected !== undefined && selected.status !== "available") throw new Error("candidate selection unavailable")
        return { base: selected, outcome: registry.issueAnswer({ reads, hPost, marksSince }) }
      })
      outcome = issuance.outcome
      base = issuance.base
    } catch { signal.throwIfAborted(); diagnose(); return stopped({ status: "failed" }) }
    if (outcome.kind === "aborted") return handOver(UNAVAILABLE)
    // I3b: reads of one ID conflict. Nothing was issued, so X's admission did not complete as an answer.
    if (outcome.kind === "unavailable") return stopped({ status: "failed" })
    const issuedX = outcome.byId.get(id)
    // Step 2: T6 or T7. The page retries.
    if (issuedX === undefined || issuedX.kind !== "issued") return handOver(UNAVAILABLE)
    // Step 3 (an O3 continuation and X admitted now) and step 4 (a superseded handle, or one this answer superseded: T4 always returns a NEW handle) are a
    // changed view; no handle is named.
    if (scope === "instance" || issuedX.handle !== handle) return handOver(CHANGED)

    // From here on, in this one synchronous step: the evidence of THIS issuance, and nothing older.
    const subject = subjectOf(issuedX.handle, id, x.lookup.cur)
    const subjects = new Map<string, TimelineSubject>()
    const members: FamilyMember[] = []
    const titles = new Map<string, string | null>()
    let familyRead: FamilyReads = { status: family.status === "ok" ? "failed" : family.status }
    if (family.status === "ok") {
      let complete = true
      for (const child of family.children) {
        const issued = outcome.byId.get(child.id)
        const evidence = issued?.kind === "issued" ? subjectOf(issued.handle, child.id, child.lookup.cur, issued.g) : undefined
        // A child that is stale (T6, T7) or whose reference is not this issuance's own is no member: the family is then failed, never a shorter list.
        if (issued?.kind !== "issued" || evidence === undefined) { complete = false; break }
        members.push({ child: child.id, lifetime: issued.handle, created: child.created, handle: issued.handle })
        subjects.set(child.id, evidence)
        titles.set(child.id, releasedTitle(child.record as Record<string, unknown>))
      }
      familyRead = complete ? { status: "ok", members } : { status: "failed" }
    }
    if (subject === undefined) return stopped({ status: "failed" })

    // L0′ ran only for a chain that asks for recipients (capable, tracked, family links, recipients mode), so `base` is the whole decision. A lookup that was
    // not asked for cannot be reported as one that ran and found nothing: `ok` with no result is a successful lookup and makes a first page a `recipients` chain
    // (ARS-023 B8). A disabled capability, or no tracking, is an optional dispatch failure, so the first page stores `outcomes-only` for the whole chain, and a
    // later page of a chain that needs the lookup finds it unavailable and is interrupted. A chain that is already `outcomes-only` never reads this. A candidate
    // set that is empty because the scan ran and found nothing IS a lookup that ran: it is `ok`, with nothing asked of the host.
    let lookups: LookupRead
    try { lookups = base !== undefined && familyRead.status === "ok" ? await readLookups(id, base) : { status: "failed" } } catch { signal.throwIfAborted(); lookups = { status: "failed" } }

    // The release: ONE synchronous call, with the generation guard evaluated inside it, and the hand-over to the route in the same turn (section 12.9). An
    // answer abandoned by the abort stores nothing.
    signal.throwIfAborted()
    return handOver(history.sessionRetainedTimeline({
      session: id, self: { handle, title: releasedTitle(x.record) }, boundary, limit: JOURNAL_PAGE_LIMIT, ...(after ? { after } : {}), key: ownerKey, tracking, fingerprints,
      ...(tracking ? { subject } : {}),
      child: child => subjects.get(child),
      reads: { owner: { status: "admitted", lifetime: handle }, family: familyRead, lookups },
      generations,
      identity: (member): SessionIdentity => ({ handle: member.handle!, title: titles.get(member.child) ?? null }),
      entry: fact => deps.entries.seal({ session: id, seq: fact.seq, record_id: fact.record_id, sha256: fact.sha256 }),
      remember: remember(handle),
    }))
  }

  /**
   * The registry's reference for the handle THIS issuance returned, resolved in the synchronous step that follows it, paired with the evidence of the very
   * read that was issued. Undefined when the reference is not that issuance's own (another ID, another generation, another handle).
   */
  function subjectOf(handle: string, id: string, cur: Evidence, g?: number): TimelineSubject | undefined {
    const reference = registry.resolve(handle)
    if (reference === undefined || reference.id !== id || reference.state !== "current" || reference.generations[reference.g]?.handle !== handle) return undefined
    if (g !== undefined && reference.g !== g) return undefined
    return { reference, cur }
  }

  return {
    live,
    async page(request, send) {
      /**
       * The one hand-over: the owner is checked again here, in the turn of `send`, so an answer of an owner that ended is the unavailable one. Once it has begun
       * it is never begun again, whatever `send` or the reporter then does: a `send` that wrote and then threw is reported, not answered a second time.
       */
      let begun = false
      const deliver = (answer: TimelineHandover): void => {
        if (begun) return
        begun = true
        try { send(live() ? answer : UNAVAILABLE) } catch { diagnose() }
      }
      if (!live()) return deliver(UNAVAILABLE)
      const handle = request.handle
      const reference = typeof handle === "string" ? registry.resolve(handle) : undefined
      // Step 1: an unknown handle (malformed, never issued, another owner instance), after the abort included.
      if (typeof handle !== "string" || reference === undefined) return deliver(UNAVAILABLE)
      let after: DispatchPosition | undefined
      let scope: "first" | "retained" | "instance" = "first"
      if (request.instanceContinuation === true) scope = "instance"
      else if (request.continuation !== undefined) {
        const stored = typeof request.continuation === "string" ? continuations.get(request.continuation) : undefined
        // Step 1, before any read: unknown or evicted, or issued under another handle (another Session's, or another generation of this one): the same
        // unavailable answer. Exact binding first (section 5): never a loss, a `changed` or a fallback.
        if (stored === undefined || stored.handle !== handle) return deliver(UNAVAILABLE)
        scope = "retained"
        after = stored.position
      }
      try {
        await answer(handle, reference.id, scope, after, deliver)
      } catch (error) {
        // An abort abandons the answer: not a failure, nothing reported. A broken input contract of the projection is the caller's bug, reported apart.
        if (!live()) return deliver(UNAVAILABLE)
        diagnose(error instanceof RangeError || error instanceof TypeError ? TIMELINE_CONTRACT_MESSAGE : TIMELINE_FAILED_MESSAGE)
        return deliver(UNAVAILABLE)
      }
    },
  }
}
