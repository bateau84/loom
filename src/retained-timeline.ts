import {
  edgeCandidates, pairedFinishes, pairedRowLocal, selectCandidates,
  type CandidateIdentity, type Classification, type DispatchFact, type DispatchItem, type DispatchPosition, type DispatchReads, type FamilyMember, type Modes, type OwnerRead,
} from "./dispatch-recipient.js"
import { releaseDispatchPage, type GenerationGuard, type ReleasedAnswer } from "./dispatch-release.js"
import { compareMergedKeys, factKey, type NoteEvidence } from "./occurrence-sequence.js"
import { releasedRetainedFact, type JournalFact, type RetainedJournal, type TimelineRow } from "./retained-journal.js"
import { associateRecordedSkill, type SkillPair, type SkillPhase, type SkillReceipt } from "./retained-skill-association.js"
import { withOwnerSnapshots } from "./semantic-reader.js"
import type { SessionIdentity } from "./session-catalog.js"
import { attributionContext, directHistory } from "./session-fingerprint.js"
import { SESSION_LIFETIME_MARK_TABLE, inspectSessionMarkSchema } from "./session-lifetime-marks.js"
import type { Evidence, Reference } from "./session-registry.js"
import { classifyFresh, classifyRecipientLifetime, prepareSession, type Item, type SessionSnapshot } from "./session-window.js"
import type { SQL, Store } from "./store.js"

// The retained Timeline's backend projection (ARS-025 section 3 and 4.1 steps 5b to 10), over the ONE Loom Store snapshot of the answer.
//
// ISOLATED: nothing imports it except `EngineeringHistory`, which only exposes it. No route, listener, catalog, handle table, registry or
// startup uses it; activation and integration stay held (ADR-014 F4 and F5, ARS-024 Confirmation, ARS-025 "Not unblocked here").
//
// What it owns. Inside one `Store.ownerRead` (ADR-016: its exact-name end is confirmed, or the shared connection is contained) it reads the Session's facts by the journal's ONE fact rule (so a classified, `system`,
// unreadable or malformed row is not input: ARS-023 Y3 and Y4), the marks written with those facts, and the direct histories ADR-014 section 4
// classifies from; classifies every fact against the Session's current fingerprint (ARS-024 section 7.3, with a finish matched exactly to its
// start taking the start's seat and class); hands the result, with the caller's family and lookup reads, to the reviewed `releaseDispatchPage`
// (which drops a different-lifetime row BEFORE any pairing or key count); and maps the released answer to the ARS-025 body.
//
// What it does not own, and takes as input. The viewed Session's admission, fresh fingerprint and registry reference (`subject`); the family F
// and its handles; the host lookup's results; the registry's generation guard; the entry handle codec; the continuation table; the titles.
// It reads no native record and issues no handle. Eligibility is never an input: it comes from the Store's rule and the marks, and a caller
// cannot assert it. Steps 1 to 5a of ARS-025 section 4.1 (unknown handle or continuation, T6/T7, an O3 continuation, an admitted but superseded
// handle) are the owner's and are decided before this runs; the O3 witness body is the journal owner's (`journal-rule`).
//
// Recipient lifetime (ADR-014 section 7, ARS-023 B9 U3). Critic's resolution of 0ac746f9 (dispatcher answer 9e277aed, conservative until the
// architects reconcile; authority 07228829 at d6bf809): a child whose admitted generation has g >= 1 and is not sep(G) (its own or an earlier
// generation's fingerprint unknown, incomparable or equal) never binds a reported recipient, at any position of the finish, before, at or
// after `openHw`. That veto is section 7's own, read from the registry's issuance records alone, and is distinct from section 4's fresh
// classifier (ARS-024 section 7.3 supersedes only the latter). A first-generation child and a child whose generations are all separable still
// match; an indistinguishable post-`openHw` link is neither delayed nor genuine and is not bound. The call and the child's own family note
// stay. The downstream requirement is R7: see `child`.
//
// Note identity (ADR-013 rule 4). A note's epoch, conflict state and qualification are bound into the consumed prefix and every tie group; the
// epoch survives a null current fingerprint because it is read from the stored direct history, not from the current read.
//
// Failures. A read that fails inside the snapshot, a child's own history read, or the snapshot itself (refused before any statement because the
// connection is not free, or not confirmed closed) is a failed L_f, decided by the same release block as every other: X's loss first, a
// superseded generation next, then Interrupted (later page) or unavailable (first page). A Session that is not admitted (`reads.owner` lost or
// failed) never reads the Store at all: `page` hands it to `unread` (ADR-016; ARS-025 section 4.1 steps 5a to 6 need no Store fact).
//
// Private handling (OC-003). Nothing returned or thrown here carries a fingerprint, key, ledger `seq`, record ID, digest, native ID or count.

const MARKS = SESSION_LIFETIME_MARK_TABLE
const MARK_COLUMNS = "m.subject,m.subject_id,m.role,m.session_id,m.fp,m.key_id,m.kind,m.basis,m.ledger_hw"

/** One fresh admission of a Session as the answer's own read and `issue` left it: the registry's reference and the fingerprint of that read. */
export type TimelineSubject = Readonly<{ reference: Reference; cur: Evidence }>
export type TimelineEntryTarget = Pick<JournalFact, "record_id" | "seq" | "sha256" | "recorded_at">

/**
 * The owner's one decision per instance about fingerprints (ADR-014 section 2, "Decided once"): the CONFIRMED current key ID every mark and
 * every current fingerprint is compared under, or off (K not loaded). It is supplied, never inferred: not from a generation of a cached
 * reference, not from the stored marks (K lost or replaced leaves old marks under another key, and those are incomparable, never a history).
 */
export type FingerprintKey = Readonly<{ status: "on"; keyId: Uint8Array }> | Readonly<{ status: "off" }>

export type FactOccurrence = Readonly<{
  occurrence: "fact"; dated: boolean; tied: boolean
  attribution: "best-effort" | "provisional" | null
  fact: ReturnType<typeof releasedRetainedFact>
  /** Present only on retained tool phases; server amendment keys follow `fact` in wire order. */
  paired_entry?: string | null
  recorded_skill?: string | null
  /** Present only on retained subagent phases; a finish inherits only its exact paired start's stored request. */
  requested_subagent?: string | null
}>
export type NoteOccurrence = Readonly<{
  occurrence: "note"; dated: boolean; tied: boolean
  attribution: "provisional" | null
  /** Null exactly when `dated` is false. */
  created_at: string | null
  child: SessionIdentity
}>
export type Occurrence = FactOccurrence | NoteOccurrence
/** The wire body, with exactly these keys in this order. `continuation` is what `remember` returned for the next position, or null at the end. */
export type TimelinePage = Readonly<{
  session: SessionIdentity; scope: "retained"; tracking: boolean; family: "links" | "unavailable"; occurrences: Occurrence[]; continuation: string | null
}>

/**
 * `page`: the body. `changed`, `interrupted` and `unavailable` are the three plain bodies. `journal-rule`: the answer is the journal rule of
 * ARS-025 section 4.1 (an O3 body when the instance witnessed showable rows, otherwise the unavailable body), which the journal owner applies:
 * X is not admitted in this request (a completed admission refused it, or its read failed on a first page or under a superseded handle).
 */
export type TimelineAnswer =
  | Readonly<{ status: "page"; body: TimelinePage }>
  | Readonly<{ status: "changed" | "interrupted" | "unavailable" | "journal-rule" }>

export type TimelineInput = Readonly<{
  /** X: the Loom Session ID, and its admitted identity (handle, and the title of the record that admitted it in this request). */
  session: string
  self: SessionIdentity
  /** The read boundary b, taken BEFORE the asynchronous admission read: the one frozen cutoff of every read here. */
  boundary: number
  /** 1 to the Timeline page limit. */
  limit: number
  /** Absent on a first page; otherwise the position the owner stored for the continuation. */
  after?: DispatchPosition
  /** The owner instance key of the three keyed digests. */
  key: string | Uint8Array
  /** The owner's one decision per instance (ARS-025 section 1). False: no mark is read, nothing is attributed and no recipient binds. */
  tracking: boolean
  /** The confirmed fingerprint key, or off. `tracking: true` requires it on; with it off no history can be read and no mark can match. */
  fingerprints: FingerprintKey
  /** X's fresh admission. Required when `tracking` is true; with `cur` null (K off, an optional miss) nothing classifies beyond unestablished. */
  subject?: TimelineSubject
  /**
   * A family member's fresh admission, asked only when a recipient lifetime must be decided (B2 step 6.5). Undefined: unestablished.
   *
   * HANDOFF TO THE OWNER (ARS-023 D27 R7; not proven here, and not provable from these values). This module checks that the admission names the
   * child, is its ID's last generation and carries the family member's own handle. It cannot tell WHERE the reference and `cur` came from. The
   * owner must supply, from the ONE answer's own issuance that admitted the child into E(X) and issued its `FamilyMember.handle`:
   *   (a) the `Reference` that answer's `issueAnswer` result resolved for that handle, never a cached one;
   *   (b) the `cur` fingerprint of that answer's own fresh native read of the child, under the confirmed key (a null or other-key `cur`
   *       classifies nothing, so a cached non-null `cur` must never stand in for a missing fresh one);
   *   (c) the same answer's `generations` guard, evaluated in the release's synchronous turn.
   * An equal ID, generation number or handle from another read, answer or registry must be refused before it reaches this call.
   * An ID with g >= 1 whose generation is not sep(G) never binds, at any finish position (ADR-014 section 7).
   */
  child: (child: string) => TimelineSubject | undefined
  /** N_X, N_F and the released host batches. L_f is read here. */
  reads: Pick<DispatchReads, "owner" | "family" | "lookups">
  /** The registry's `current`, evaluated in this call's own synchronous turn (ARS-024 section 9). */
  generations: GenerationGuard
  /** The member's identity as issued in this request. Its `handle` must be the member's own. */
  identity: (member: FamilyMember) => SessionIdentity
  /** The sealed entry handle of a fact, or undefined when it cannot be sealed (the whole answer is then unavailable, as today). */
  entry: (fact: TimelineEntryTarget) => string | undefined
  /** Stores the next position in the owner's continuation table (bound 64) and returns its opaque key. Called once, only for a page that is released. */
  remember: (next: DispatchPosition) => string
}>

type RowMarks = { author?: Readonly<Record<string, unknown>>; reported?: Readonly<Record<string, unknown>> }
type Marks = ReadonlyMap<number, RowMarks>

const markOf = (row: Record<string, unknown>): Readonly<Record<string, unknown>> =>
  ({ subject: row.subject, subjectId: row.subject_id, role: row.role, sessionId: row.session_id, kind: row.kind, fp: row.fp, keyId: row.key_id, basis: row.basis, ledgerHw: row.ledger_hw })

/**
 * The first page of the outcomes of ARS-025 section 4.1 steps 6 to 10, for a released answer that is not a page. `later` is a page after the
 * first. The module cannot return `changed` or `interrupted` on a first page, nor `unavailable` on a later one; if one arrives, the release
 * fails closed (ARS-024 section 9, "Statuses the module cannot return").
 */
export function stoppedAnswer(answer: Exclude<ReleasedAnswer, { status: "page" }>, owner: OwnerRead, later: boolean): "changed" | "interrupted" | "unavailable" | "journal-rule" {
  switch (answer.status) {
    // A loss of an ADMITTED viewed Session is a changed view (step 4, 6 or 7); a refusal, or a failed read, is the journal rule (steps 5a, 5b, 6).
    case "lost": return owner.status === "admitted" ? "changed" : "journal-rule"
    case "changed": return later ? "changed" : "unavailable"
    case "interrupted": return later ? "interrupted" : "unavailable"
    // A first page whose own read of X failed is the journal rule (5b); with X admitted it is the plain unavailable body (step 8).
    case "unavailable": return later ? "interrupted" : owner.status === "failed" ? "journal-rule" : "unavailable"
    case "unavailable-plain": return later ? "interrupted" : "unavailable"
  }
}

/** A broken input contract is the caller's bug and is never an answer. The message names the rule, never a value. */
const caller: (what: string) => never = what => { throw new RangeError(`retained timeline: ${what}`) }

/**
 * Runs a Store read and turns its failure into undefined. A RangeError or TypeError is a broken contract (the caller's, or a module's own
 * check of its input), never a storage failure: it is thrown on, so a bug is not read as an unavailable Store.
 */
function contained<T>(read: () => T): T | undefined {
  try { return read() } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) throw error
    return undefined
  }
}

/** The current fingerprint when it is under the confirmed key; otherwise null, which classifies nothing. */
const underKey = (cur: Evidence, key: Uint8Array | undefined): Evidence =>
  cur !== null && key !== undefined && cur.keyId.length === key.length && cur.keyId.every((byte, index) => byte === key[index]) ? cur : null

/** What a note carries when no history was read (no tracking): nothing is established, nothing is qualified. */
const UNREAD_NOTE: NoteEvidence = { epoch: null, conflict: null, qualified: false }

export class RetainedTimeline {
  /** `store` is the Store whose connection `db` is: the one outermost read of an answer is `store.ownerRead` (ADR-016), never a top-level snapshot of its own. */
  constructor(private journal: RetainedJournal, private db: SQL, private store: Pick<Store, "ownerRead">, private limits: { page: number }) {}

  /**
   * L0's mark-schema observation (ARS-023 B2 amendment, step 1): the schema inspection and nothing else. It reads no row and no mark of any Session, so
   * it may run for a Session this owner may not read. L0′ (`candidates`) later requires the same state.
   */
  markSchema(): ReturnType<typeof inspectSessionMarkSchema> { return inspectSessionMarkSchema(this.db) }

  /**
   * The provisional candidates the host lookup is to be asked about (ARS-023 B2 amendment, L0′), from the Store's facts at `boundary` by row-local
   * conditions only. No class is computed and nothing about X's admission is assumed, so the set is a superset of what can bind. It reads X's real
   * journal rows and marks, so the owner calls it only for a Session that is readable here, inside the issuance's Store snapshot, at the `boundary` L0 read.
   * Rows and marks at or below that boundary cannot change after it commits, so this selects the set a selection at L0 would have; the one thing that can
   * differ is the mark schema, so `schema` (the state L0 observed) must equal the state read here, otherwise the selection is unavailable.
   * Without tracking no mark is read and no candidate exists: nothing could bind, so no host statement is worth issuing.
   */
  candidates(input: { session: string; boundary: number; tracking: boolean; schema?: ReturnType<typeof inspectSessionMarkSchema> }): { status: "available"; candidates: CandidateIdentity[] } | { status: "unavailable" } {
    if (!input.tracking) return { status: "available", candidates: [] }
    if (input.schema !== undefined && contained(() => inspectSessionMarkSchema(this.db)) !== input.schema) return { status: "unavailable" }
    const read = contained(() => withOwnerSnapshots([this.db], () => {
      const rows = this.journal.timelineRows(input.session, input.boundary)
      if (rows.status !== "available") return undefined
      return { rows: rows.rows, marks: this.rowMarks(input.session, input.boundary) }
    }))
    return read ? { status: "available", candidates: selectCandidates(dispatchFacts(read.rows, read.marks), input.boundary) } : { status: "unavailable" }
  }

  /** One Timeline answer: ARS-025 section 3 and the outcomes of section 4.1 from step 5a on, in one Store snapshot at `input.boundary`. */
  page(input: TimelineInput): TimelineAnswer {
    this.check(input)
    // A Session that is not admitted has no page and its answer needs no Store fact: no statement is issued for it (ADR-016, ARS-025 section 4.1).
    if (input.reads.owner.status !== "admitted") return this.unread(input)
    const later = input.after !== undefined
    // A failure of the snapshot itself (refused before any statement, opening, reading outside the journal's own guards, releasing) is a failed L_f
    // like any other: the same release block decides it, so an established loss of X still outranks it and a stale generation is never read as a
    // failure (ARS-024 section 9).
    const read = contained(() => this.store.ownerRead(() => this.read(input))) ?? this.failedRead(input)
    if (read.kind === "stopped") return { status: read.status }
    const body = this.body(input, read)
    return body === undefined ? { status: later ? "interrupted" : "unavailable" } : { status: "page", body }
  }

  /**
   * The outcome of a request that reads no Store fact: a Session that is not admitted (`reads.owner` lost or failed), or a Store snapshot that was refused
   * BEFORE any read (a transaction that is not ours, a latched bridge, an unclosable snapshot). The release block's own decision over a failed L_f with X's
   * loss and generation first, exactly as `page` decides a failed read, but without running any Store statement. `reads.owner`, `generations`, `after` and the
   * other inputs are the same ones `page` takes; no page can result.
   */
  unread(input: TimelineInput): Exclude<TimelineAnswer, { status: "page" }> {
    this.check(input)
    return { status: this.failedRead(input).status }
  }

  private check(input: TimelineInput) {
    if (!Number.isSafeInteger(input.boundary) || input.boundary < 0) caller("the boundary is not a ledger position")
    if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > this.limits.page) caller(`the limit is not 1 to ${this.limits.page}`)
    if (input.tracking) {
      if (input.subject === undefined) caller("tracking needs the viewed Session's fresh admission")
      else if (input.subject.reference.id !== input.session) caller("the subject is another Session")
      if (input.fingerprints.status !== "on") caller("tracking needs the confirmed fingerprint key")
    }
  }

  /** Reads, classifies and releases inside the snapshot. Everything that reaches outside the Store waits for the body. */
  private read(input: TimelineInput): Stopped | Released {
    const later = input.after !== undefined
    const stopped = (answer: Exclude<ReleasedAnswer, { status: "page" }>): Stopped => ({ kind: "stopped", status: stoppedAnswer(answer, input.reads.owner, later) })
    const rows = this.journal.timelineRows(input.session, input.boundary)
    let marks: Marks = new Map(), direct: readonly unknown[] = []
    let final: DispatchReads["final"] = { status: "failed" }
    let associationVersions: ReadonlyMap<number, string> = new Map()
    let associationFacts: ReadonlyMap<number, TimelineEntryTarget> = new Map()
    if (rows.status === "available") {
      try {
        if (input.tracking) { marks = this.rowMarks(input.session, input.boundary); direct = this.directMarks(input.session) }
        const associationRows = rows.rows.filter(row => row.call !== null || row.skillReceipt !== undefined)
        const versions = this.journal.timelineAssociationVersions(input.session, input.boundary, associationRows)
        if (versions.status !== "available" || associationRows.some(row => !versions.versions.has(row.seq))) throw new Error("timeline association version read unavailable")
        associationVersions = new Map(Array.from(versions.versions, ([seq, fact]) => [seq, fact.sha256]))
        associationFacts = new Map(associationRows.map(row => {
          const version = versions.versions.get(row.seq)!
          return [row.seq, { ...version, recorded_at: row.recorded_at }] as const
        }))
        final = { status: "ok", facts: [] }
      } catch { /* A failed read is a failed L_f, decided with the owner's loss first (precedence 1). */ }
    }
    const tracked = input.tracking && input.subject !== undefined ? this.prepare(input.subject, direct, input.fingerprints) : undefined
    const classes = new Map<number, Classification>()
    if (final.status === "ok" && rows.status === "available") {
      const facts = dispatchFacts(rows.rows, marks, associationVersions)
      const byId = new Map(facts.map(fact => [fact.id, fact]))
      for (const fact of facts) classes.set(fact.seq, tracked ? classify(tracked.snapshot, fact, byId, marks) : "unestablished")
      final = { status: "ok", facts: facts.map(fact => ({ ...fact, author: classes.get(fact.seq)! })) }
    }
    // The fixed upper edge (ARS-025 3.3). On a later page E is the set of committed facts that are provably added after the first page and strictly newer
    // than it. Labels, receipts, pairs and requested names are projected over W (the read without E) so that no label or name can rest on a row of E; the
    // same projection over W plus E is carried as `whole`, and a difference between them is a decision that depends on E, which the dispatch module judges.
    // E is still read, classified and version-checked above, like every other row.
    const excluded = final.status === "ok" && input.after
      ? edgeCandidates(final.facts.filter(fact => fact.author !== "different"), input.after.upper) : new Set<number>()
    const inW = <T extends { seq: number }>(items: readonly T[]) => excluded.size === 0 ? items : items.filter(item => !excluded.has(item.seq))
    // Requested-name evidence is projected only from the private start metadata and row-local call pairing. It does not use timeline body
    // reads, receipt associations, native lookups or child data. Appending it to the same sealed metadata protects both sequence and C_out.
    const project = (set: readonly TimelineRow[], facts: readonly DispatchFact[]) => ({
      requested: projectRequestedSubagents(set, facts, classes),
      association: projectTimelineAssociations(set, facts, classes, associationVersions),
    })
    const decorate = (fact: DispatchFact, projection: ReturnType<typeof project>): DispatchFact => ({
      ...fact, ...(projection.requested.has(fact.seq) ? { meta: JSON.stringify([fact.meta, projection.requested.get(fact.seq)]) } : {}),
      ...(projection.association.evidence.has(fact.seq) ? { associationEvidence: projection.association.evidence.get(fact.seq)! } : {}),
      ...(projection.association.attributions.has(fact.seq) ? { associationAttribution: projection.association.attributions.get(fact.seq)! } : {}),
    })
    let requestedSubagents: ReadonlyMap<number, string | null> = new Map()
    let associationProjection: ReturnType<typeof projectTimelineAssociations> = { skills: new Map<number, string>(), evidence: new Map<number, string>(), attributions: new Map<number, string>(), pairs: new Map<number, number>() }
    if (final.status === "ok" && rows.status === "available") {
      const all = final.facts
      const kept = project(inW(rows.rows), inW(all))
      const whole = excluded.size > 0 ? project(rows.rows, all) : undefined
      requestedSubagents = kept.requested
      associationProjection = kept.association
      final = { status: "ok", facts: all.map(fact => {
        if (excluded.has(fact.seq)) return fact
        const own = decorate(fact, kept)
        if (!whole) return own
        const other = decorate(fact, whole)
        return { ...own, whole: { meta: other.meta, associationEvidence: other.associationEvidence ?? null, associationAttribution: other.associationAttribution ?? null } }
      }) }
    }
    // A child's own history is read here, inside the snapshot, when the release first needs it. A failed read throws out of the snapshot, and
    // `page` decides it as a failed L_f with the same release block (X's loss first), exactly as a failed read of X's own marks is.
    const children = new Map<string, SessionSnapshot | null>()
    const memberHandles = new Map<string, string | null>(input.reads.family.status === "ok" ? input.reads.family.members.map(member => [member.child, member.handle]) : [])
    const recipientClass = (finish: Readonly<{ seq: number; id: string }>, child: string): Classification => {
      const mark = marks.get(finish.seq)?.reported
      if (!tracked || mark === undefined) return "unestablished"
      if (!children.has(child)) children.set(child, this.prepareChild(input.child(child), child, memberHandles.get(child), input.fingerprints.status === "on" ? input.fingerprints.keyId : undefined))
      const snapshot = children.get(child)
      return snapshot ? classifyRecipientLifetime(snapshot, mark) : "unestablished"
    }
    const released = releaseDispatchPage({ boundary: input.boundary, limit: input.limit, ...(input.after ? { after: input.after } : {}), key: input.key,
      reads: { owner: input.reads.owner, final, family: input.reads.family, lookups: input.reads.lookups }, recipientClass, generations: input.generations,
      noteEvidence: tracked?.note ?? UNREAD_NOTE, associationAttributionsKnown: input.tracking })
    if (released.status !== "page") return stopped(released)
    const onPage = new Set(released.items.flatMap(item => item.kind === "fact" ? [item.fact.seq] : []))
    const bodies = this.journal.timelineFacts(input.session, input.boundary, rows.status === "available" ? rows.rows.filter(row => onPage.has(row.seq)) : [])
    if (bodies.status !== "available") return { kind: "stopped", status: later ? "interrupted" : "unavailable" }
    return { kind: "released", items: released.items, next: released.next, modes: released.modes, facts: bodies.facts, classes,
      recordedSkills: associationProjection.skills, requestedSubagents, pairs: associationProjection.pairs, associationFacts,
      replaced: tracked?.replaced === true }
  }

  /** A read that failed outside the journal's own guards: the release block decides it as a failed L_f, with X's loss and generation first. */
  private failedRead(input: TimelineInput): Stopped {
    const released = releaseDispatchPage({ boundary: input.boundary, limit: input.limit, ...(input.after ? { after: input.after } : {}), key: input.key,
      reads: { owner: input.reads.owner, final: { status: "failed" }, family: input.reads.family, lookups: input.reads.lookups },
      recipientClass: () => "unestablished", generations: input.generations })
    return { kind: "stopped", status: released.status === "page" ? (input.after ? "interrupted" : "unavailable") : stoppedAnswer(released, input.reads.owner, input.after !== undefined) }
  }

  private prepare(subject: TimelineSubject, direct: readonly unknown[], fingerprints: FingerprintKey) {
    const key = fingerprints.status === "on" ? fingerprints.keyId : undefined
    // A current fingerprint under another key than the confirmed one is not this instance's read: it classifies nothing.
    const snapshot = prepareSession(subject.reference, underKey(subject.cur, key), direct)
    // A note is qualified only when ADR-014 section 4 establishes a known replacement of the viewed Session, from the direct history under the
    // confirmed key alone. A missing current fingerprint removes only the current comparison, never the epoch the marks under that key show.
    const history = key ? directHistory(subject.reference.id, key, direct) : undefined
    const context = history ? attributionContext(history, underKey(subject.cur, key)) : undefined
    const replaced = context?.kind === "context" && context.knownReplacement
    const note: NoteEvidence = { epoch: history?.kind === "history" ? history.epoch : null, conflict: context?.kind === "context" ? context.conflict : null, qualified: replaced }
    return { snapshot, replaced, note }
  }

  /**
   * A child's snapshot for the lifetime of a reported-child mark. Only the admission that IS the family read's member handle, and is its ID's
   * LAST generation, can match (ADR-014 section 7; R7): equal ID and generation number prove nothing. Anything else is unestablished.
   */
  private prepareChild(subject: TimelineSubject | undefined, child: string, memberHandle: string | null | undefined, key: Uint8Array | undefined): SessionSnapshot | null {
    if (subject === undefined) return null
    if (subject.reference.id !== child) caller("a child's admission names another Session")
    if (subject.reference.g !== subject.reference.generations.length - 1) return null
    if (memberHandle === undefined || subject.reference.generations[subject.reference.g]!.handle !== memberHandle) return null
    return prepareSession(subject.reference, underKey(subject.cur, key), this.directMarks(child))
  }

  /** The author and reported-child marks written WITH the Session's own facts at or before the boundary. Nothing is inferred from another row. */
  private rowMarks(session: string, boundary: number): Marks {
    const marks = new Map<number, RowMarks>()
    if (inspectSessionMarkSchema(this.db) !== "intact") return marks
    const rows = this.db.prepare(`SELECT ${MARK_COLUMNS} FROM ${MARKS} AS m JOIN ledger AS l ON l.seq=m.subject_id
      WHERE m.subject='ledger' AND l.session_id=? AND l.seq<=? AND m.role IN ('author','reported-child')`).all(session, boundary) as Record<string, unknown>[]
    for (const row of rows) {
      const seq = row.subject_id as number, entry = marks.get(seq) ?? {}
      entry[row.role === "author" ? "author" : "reported"] = markOf(row)
      marks.set(seq, entry)
    }
    return marks
  }

  /** The stored direct author marks that name the Session, wherever they sit in the ledger: the ID's direct history (ADR-014 section 4). */
  private directMarks(session: string): readonly unknown[] {
    if (inspectSessionMarkSchema(this.db) !== "intact") return []
    return (this.db.prepare(`SELECT ${MARK_COLUMNS} FROM ${MARKS} AS m WHERE m.subject='ledger' AND m.role='author' AND m.kind='direct' AND m.session_id=?`)
      .all(session) as Record<string, unknown>[]).map(markOf)
  }

  /** The wire body of a released page, or undefined when an entry cannot be sealed. */
  private body(input: TimelineInput, read: Released): TimelinePage | undefined {
    const members = input.reads.family.status === "ok" && read.modes.family === "family-links" ? input.reads.family.members : []
    const byHandle = new Map<string, FamilyMember>(), byChild = new Map<string, FamilyMember>()
    for (const member of members) {
      if (member.handle === null) caller("a family member has no handle")
      byHandle.set(member.handle!, member); byChild.set(member.child, member)
    }
    const identityOf = (member: FamilyMember): SessionIdentity => {
      const identity = input.identity(member)
      if (identity.handle !== member.handle) caller("a member's identity is another handle")
      return identity
    }
    const label = (seq: number) => !input.tracking ? null : read.classes.get(seq) === "matched" ? "best-effort" as const : "provisional" as const
    const occurrences: Occurrence[] = []
    const sealedEntries = new Map<number, string>()
    for (const item of read.items) {
      if (item.kind === "note") {
        const member = byChild.get(item.child.child) ?? caller("a note names a child outside the family read")
        const created = item.child.created
        if (created !== null && Number.isNaN(new Date(created).getTime())) caller("a child's creation time is not a date")
        occurrences.push({ occurrence: "note", dated: item.dated, tied: item.tied, attribution: input.tracking && read.replaced ? "provisional" : null,
          created_at: item.dated && created !== null ? new Date(created).toISOString() : null, child: identityOf(member) })
        continue
      }
      const fact = read.facts.get(item.fact.seq) ?? caller("a page fact has no body")
      const entry = input.entry(fact)
      if (entry === undefined) return undefined
      sealedEntries.set(item.fact.seq, entry)
      const recipient = item.dispatch?.handle ? identityOf(byHandle.get(item.dispatch.handle) ?? caller("a recipient is outside the family read")) : null
      const listed: JournalFact = { ...fact, ...(isCall(fact) ? { dispatch: item.dispatch && { outcome: item.dispatch.outcome } } : {}) }
      const releasedFact = releasedRetainedFact(listed, entry, recipient)
      if (isCall(fact)) {
        const mateSeq = read.pairs.get(item.fact.seq)
        let pairedEntry: string | null = null
        if (mateSeq !== undefined) {
          const mate = read.associationFacts.get(mateSeq) ?? caller("a paired phase has no verified row")
          // "Later" is the later member in the Timeline's own merged order (ARS-025 3.1), which is newest first: usually the start, and inside a tie
          // the larger `seq`. It is the shared comparator, never a second time or `seq` comparison.
          const isLater = compareMergedKeys(factKey(Date.parse(fact.recorded_at), fact.seq), factKey(Date.parse(mate.recorded_at), mate.seq)) > 0
          if (isLater) {
            const sealedMate = sealedEntries.get(mateSeq) ?? input.entry(mate)
            if (sealedMate === undefined) return undefined
            pairedEntry = sealedMate
          }
        }
        occurrences.push({ occurrence: "fact", dated: item.dated, tied: item.tied, attribution: label(item.fact.seq), fact: releasedFact,
          paired_entry: pairedEntry, recorded_skill: read.recordedSkills.get(item.fact.seq) ?? null,
          ...("tool" in releasedFact && releasedFact.tool === "subagent" ? { requested_subagent: read.requestedSubagents.get(item.fact.seq) ?? null } : {}) })
      } else occurrences.push({ occurrence: "fact", dated: item.dated, tied: item.tied, attribution: label(item.fact.seq), fact: releasedFact })
    }
    return { session: input.self, scope: "retained", tracking: input.tracking, family: read.modes.family === "family-links" ? "links" : "unavailable", occurrences,
      continuation: read.next === null ? null : input.remember(read.next) }
  }
}

type Stopped = Readonly<{ kind: "stopped"; status: "changed" | "interrupted" | "unavailable" | "journal-rule" }>
type Released = Readonly<{
  kind: "released"; items: readonly DispatchItem[]; next: DispatchPosition | null; modes: Modes
  facts: ReadonlyMap<number, JournalFact>; classes: ReadonlyMap<number, Classification>; recordedSkills: ReadonlyMap<number, string>
  requestedSubagents: ReadonlyMap<number, string | null>
  pairs: ReadonlyMap<number, number>; replaced: boolean
  // `associationFacts` contains only the entry-target metadata selected for this page; off-page bodies are never hydrated.
  associationFacts: ReadonlyMap<number, TimelineEntryTarget>
}>

/** The exact stored start name, or null, for each eligible subagent phase in this read. */
function projectRequestedSubagents(
  rows: readonly TimelineRow[],
  facts: readonly DispatchFact[],
  classes: ReadonlyMap<number, Classification>,
): ReadonlyMap<number, string | null> {
  const eligible = facts.filter(fact => classes.get(fact.seq) !== "different")
  const rowBySeq = new Map(rows.map(row => [row.seq, row]))
  const paired = pairedFinishes(eligible)
  const startById = new Map(eligible.filter(fact => fact.call?.tool === "subagent" && fact.call.phase === "started").map(fact => [fact.id, fact]))
  const requested = new Map<number, string | null>()
  for (const fact of eligible) {
    if (fact.call?.tool === "subagent" && fact.call.phase === "started")
      requested.set(fact.seq, rowBySeq.get(fact.seq)?.requestedSubagent ?? null)
  }
  for (const [startId, finish] of paired) {
    const start = startById.get(startId)
    if (start && finish.call?.tool === "subagent") requested.set(finish.seq, requested.get(start.seq) ?? null)
  }
  for (const fact of eligible) {
    if (fact.call?.tool === "subagent" && !requested.has(fact.seq)) requested.set(fact.seq, null)
  }
  return requested
}

/** Build the private per-read receipt association from the complete eligible fact population, before the occurrence page is selected. */
function projectTimelineAssociations(
  rows: readonly TimelineRow[],
  facts: readonly DispatchFact[],
  classes: ReadonlyMap<number, Classification>,
  versions: ReadonlyMap<number, string>,
): Readonly<{ skills: ReadonlyMap<number, string>; evidence: ReadonlyMap<number, string>; attributions: ReadonlyMap<number, string>; pairs: ReadonlyMap<number, number> }> {
  const eligible = facts.filter(fact => classes.get(fact.seq) !== "different")
  const pairsByStart = pairedFinishes(eligible)
  const rowBySeq = new Map(rows.map(row => [row.seq, row]))
  const phaseRows = eligible.filter(fact => fact.call?.tool === "skill" && fact.call.messageId !== null && fact.call.callId !== null
    && fact.call.messageId.length > 0 && fact.call.callId.length > 0)
  const phases: SkillPhase[] = phaseRows.map(fact => ({
    messageId: fact.call!.messageId!, callId: fact.call!.callId!, phase: fact.call!.phase,
  }))
  const pairs: SkillPair[] = []
  for (const start of phaseRows) {
    if (start.call?.phase !== "started") continue
    const finish = pairsByStart.get(start.id)
    if (finish?.call?.tool !== "skill" || finish.call.messageId === null || finish.call.callId === null
      || finish.call.messageId.length === 0 || finish.call.callId.length === 0) continue
    const context = rowBySeq.get(finish.seq)?.skillCallContext
    pairs.push({
      messageId: finish.call.messageId, callId: finish.call.callId, finishStatus: finish.call.status, finishSeq: finish.seq,
      agent: finish.agent, actionId: context?.actionId ?? null, nodeId: context?.nodeId ?? null, workScope: context?.workScope,
    })
  }
  const receipts: SkillReceipt[] = rows.flatMap(row => {
    const value = row.skillReceipt
    if (!value || classes.get(row.seq) === "different" || value.messageId === null || value.callId === null
      || value.messageId.length === 0 || value.callId.length === 0) return []
    return [{ messageId: value.messageId, callId: value.callId, seq: row.seq, skillId: value.skillId,
      agent: row.agent, actionId: value.actionId, nodeId: value.nodeId, workScope: value.workScope }]
  })
  const associated = associateRecordedSkill(phases, pairs, receipts)
  const startByKey = new Map(phaseRows.filter(fact => fact.call?.phase === "started").map(fact =>
    [JSON.stringify([fact.call!.messageId, fact.call!.callId]), fact]))
  const skills = new Map<number, string>()
  for (const [key, skill] of associated) {
    const start = startByKey.get(key)
    const finish = start && pairsByStart.get(start.id)
    if (finish) { skills.set(start.seq, skill); skills.set(finish.seq, skill) }
  }
  const receiptByKey = new Map<string, SkillReceipt[]>()
  for (const receipt of receipts) {
    const key = JSON.stringify([receipt.messageId, receipt.callId]), matches = receiptByKey.get(key) ?? []
    matches.push(receipt); receiptByKey.set(key, matches)
  }
  const finishToStart = new Map<string, DispatchFact>()
  const eligibleById = new Map(eligible.map(fact => [fact.id, fact]))
  const pairsBySeq = new Map<number, number>()
  for (const [startId, finish] of pairsByStart) {
    const start = eligibleById.get(startId)
    if (start) {
      finishToStart.set(finish.id, start)
      pairsBySeq.set(start.seq, finish.seq)
      pairsBySeq.set(finish.seq, start.seq)
    }
  }
  const evidence = new Map<number, string>()
  const attributions = new Map<number, string>()
  for (const fact of eligible) {
    if (fact.call) {
      const mate = fact.call.phase === "started" ? pairsByStart.get(fact.id) : finishToStart.get(fact.id)
      const mateEvidence = mate ? [mate.seq, mate.id, versions.get(mate.seq) ?? null] : null
      const messageId = fact.call.messageId, callId = fact.call.callId
      const key = messageId !== null && callId !== null ? JSON.stringify([messageId, callId]) : ""
      const skill = skills.get(fact.seq) ?? null
      const receipt = skill === null ? undefined : receiptByKey.get(key)?.[0]
      evidence.set(fact.seq, JSON.stringify([
        "tool-phase", fact.seq, fact.id, versions.get(fact.seq) ?? null, mateEvidence,
        skill === null || !receipt ? null : [skill, receipt.seq, rowBySeq.get(receipt.seq)?.id ?? null,
          versions.get(receipt.seq) ?? null],
      ]))
      attributions.set(fact.seq, JSON.stringify([
        fact.author, mate?.author ?? null, receipt ? classes.get(receipt.seq) ?? "unestablished" : null,
      ]))
    } else if (rowBySeq.get(fact.seq)?.skillReceipt) {
      evidence.set(fact.seq, JSON.stringify([
        "skill-receipt", fact.seq, fact.id, versions.get(fact.seq) ?? null,
      ]))
      attributions.set(fact.seq, JSON.stringify([fact.author]))
    }
  }
  return { skills, evidence, attributions, pairs: pairsBySeq }
}

const isCall = (fact: JournalFact) => fact.kind === "tool-started" || fact.kind === "tool-finished"

/** Every fact as the dispatch decisions read it. `author` is a placeholder until classified. A mark counts only as present, never by value. */
function dispatchFacts(rows: readonly TimelineRow[], marks: Marks, associationVersions: ReadonlyMap<number, string> = new Map()): DispatchFact[] {
  return rows.map(row => ({
    seq: row.seq, id: row.id, agent: row.agent, time: Date.parse(row.recorded_at),
    meta: JSON.stringify([row.seq, row.recorded_at, row.id, row.kind, row.agent, row.bytes, associationVersions.get(row.seq) ?? null]),
    ...(row.call !== null || row.skillReceipt !== undefined ? { associationEvidence: associationVersions.get(row.seq) ?? null } : {}),
    author: "unestablished" as const,
    call: row.call && { ...row.call, authorMark: marks.get(row.seq)?.author !== undefined, reportedChildMark: marks.get(row.seq)?.reported !== undefined },
  }))
}

/**
 * ADR-014 section 4 against X's current fingerprint (ARS-024 section 7.3). A fact's class is that of its own author mark; a finish matched
 * exactly to its start (ADR-007 conditions 1 to 6) takes the start's seat and the start's mark, never a fresh read and never by equal
 * fingerprints alone. A row with no mark is unestablished.
 */
function classify(snapshot: SessionSnapshot, fact: DispatchFact, byId: ReadonlyMap<string, DispatchFact>, marks: Marks): Classification {
  const item: Item = { eligible: true, position: { kind: "ledger", seq: fact.seq }, mark: marks.get(fact.seq)?.author ?? null }
  const start = fact.call?.phase === "finished" && fact.call.startId !== null ? byId.get(fact.call.startId) : undefined
  return classifyFresh(snapshot, start && pairedRowLocal(start, fact) ? { ...item, matchedStart: { seq: start.seq, mark: marks.get(start.seq)?.author ?? null } } : item)
}
