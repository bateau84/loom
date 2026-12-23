import { createHmac } from "node:crypto"
import {
  compareMergedKeys,
  factKey,
  placedTieKey,
  readOccurrencePage,
  tieBefore,
  tieKeyOf,
  type MergedKey,
  type OccurrencePosition,
  type PlacedOccurrence,
  type NoteEvidence,
  type SequenceChild,
  type SequenceFact,
  type TieKey,
} from "./occurrence-sequence.js"

// The decisions of ARS-023 Part B for one Timeline answer: which dispatch starts are candidates for a host lookup (B1 at base), which are
// final pairs and bind a reported recipient at the final release (B1 and B2), and how a continuation is judged (B8).
//
// Pure: the caller supplies every read and classification explicitly, and this module reads nothing, keeps nothing between calls and
// invents no policy. It never receives a fingerprint, key material of a Session, a slug or a creation time of a Session, only
// the classes ADR-014 already decided and opaque identities. It does not run the host lookup, issue handles or decide what a
// class means: `author` on each fact and `recipientClass` are ADR-014's answers; `handle` is the shared handle contract's identity
// (ARS-024 issues it) or null when no usable control exists. Ordering and paging are `occurrence-sequence`, not repeated here.
//
// Two phases, so that no class can leak into selection:
// - `selectCandidates` is the base read (L0): row-local conditions only, no class, no native read.
// - `readDispatchPage` is the final release (L_f) and the continuation rules. Classes are used only here.
//
// What the caller must hold to, none of which this module can check:
// - `facts` are the rows of ONE Session at or before the read boundary that pass the journal's one fact rule. A classified, unreadable or
//   malformed row is not a fact and is never supplied (so it can neither make a key unique nor non-unique; B1 "Hidden rows never decide").
// - `meta` (the opaque consumed-range text of a fact) must not contain the dispatch outcome or a binding. Those are compared as C_out and
//   C_bind, so that a change in one stays comparable when the other cannot be computed (B8).
// - Recipient or note supersession at the synchronous release (ARS-024 section 9, "no stale fallback") is a release gate on the finished
//   answer. It is NOT decided here: ARS-024 does not say whether it precedes or follows a completed changed read, so the integration owns it.
//   An established loss of the viewed Session, including ARS-024's caller-generation check, is supplied as `owner: { status: "lost" }`.

/** An ADR-014 class: of a row's author against the viewed Session (author class), or of a finish's mark against a child (recipientLifetime). */
export type Classification = "matched" | "different" | "unestablished"

/** What a tool-call observation carries for ADR-007's pairing predicate and B1. Present on every started and finished tool fact, of any tool. */
export type Call = Readonly<{
  phase: "started" | "finished"
  tool: string
  /** A finish's stored host status. */
  status: string | null
  messageId: string | null
  callId: string | null
  correlationKey: string | null
  observerEpoch: string | null
  inputDigest: string | null
  /** A finish's `start_id`, only when its attribution is `captured-at-start`; null otherwise (including Loom's unpaired finish). */
  startId: string | null
  /** A start's `capture_gap`. */
  captureGap: boolean
  /** An ADR-014 author mark was written with the row (B1 condition 5). Never its value. */
  authorMark: boolean
  /** A reported-child mark was written with the finish (B1 condition 5). Never its value. */
  reportedChildMark: boolean
}>

export type DispatchFact = Readonly<{
  seq: number
  id: string
  /** The row-level agent: pairing compares it. */
  agent: string
  /** The recorded time, or null when it is not comparable. */
  time: number | null
  /** The opaque consumed-range text of the fact (see the header). */
  meta: string
  /** Exact private row version for tool phases and skill receipts; never serialized. */
  associationEvidence?: string | null
  /** Private attribution contribution, separate so an unavailable tracking key is not mistaken for a changed association. */
  associationAttribution?: string | null
  /**
   * What `meta`, `associationEvidence` and `associationAttribution` would be if the fixed edge's candidates (ARS-025 section 3.3, E) were part of the
   * read, for a fact that stays in W. Supplied only when E is not empty. A difference from the fact's own values is a decision that depends on E, so the
   * chain is `changed`. The caller computes both from the same rows: this module only compares.
   */
  whole?: Readonly<{ meta: string; associationEvidence: string | null; associationAttribution: string | null }>
  /** The author class at the final release. A `different` row is outside J(b): it is neither shown nor counted. */
  author: Classification
  call: Call | null
}>

/** A provisional candidate's full identity (B2 "Exact occurrence"): a host result applies to exactly this and no other pair. */
export type CandidateIdentity = Readonly<{
  startSeq: number; startId: string; finishSeq: number; finishId: string; messageId: string; callId: string; status: "completed"
}>

/** One accepted, released host result: the persisted report named `recipient` (an exact string), or nothing usable (null). */
export type LookupResult = Readonly<{ identity: CandidateIdentity; recipient: string | null }>

/** An immediate child of the viewed Session in E(X) (ADR-013): its lifetime tag, creation time and the handle identity of its control. */
export type FamilyMember = Readonly<{ child: string; lifetime: string; created: number | null; handle: string | null }>

/** N_X: a failed read, an established loss (not admitted, or ARS-024's caller-generation check failed), or the viewed Session's lifetime tag. */
export type OwnerRead = Readonly<{ status: "failed" } | { status: "lost" } | { status: "admitted"; lifetime: string }>
/** L_f: the rows, or a failed snapshot. */
export type FinalRead = Readonly<{ status: "failed" } | { status: "ok"; facts: readonly DispatchFact[] }>
export type FamilyRead = Readonly<{ status: "failed" | "over-limit" } | { status: "ok"; members: readonly FamilyMember[] }>
/** Every host batch, as released by the shared close: all results, or an optional dispatch failure (absent capability included). */
export type LookupRead = Readonly<{ status: "failed" } | { status: "ok"; results: readonly LookupResult[] }>
export type DispatchReads = Readonly<{ owner: OwnerRead; final: FinalRead; family: FamilyRead; lookups: LookupRead }>

export type Modes = Readonly<{ family: "family-links" | "no-family-links"; dispatch: "recipients" | "outcomes-only" }>

/**
 * The chain's fixed upper browsing edge (ARS-025 section 3.3), set by its first page and copied unchanged into every later position. `upperSeq` is the
 * first page's ledger boundary; `head` is the tie key of its first occurrence. Private: it is never stored outside the owner's table, logged or sent.
 */
export type UpperEdge = Readonly<{ upperSeq: number; head: TieKey }>

/** Owner-side only, never serialized to a client. It binds consumed sequence, compound C_out, recipient bindings and their read mode. */
export type DispatchPosition = Readonly<{
  /** ADR-013 rule 5 and rule 6: count, boundary and tie keys, and C_seq as `prefix` (and `group`). */
  sequence: OccurrencePosition
  /** C_out: dispatch outcomes plus exact association and attribution evidence. */
  out: string
  /** Structural/outcome part used to distinguish changed evidence from unavailable attribution. */
  outBase: string
  associationTracking: boolean
  bind: string
  lifetime: string
  modes: Modes
  upper: UpperEdge
}>

export type DispatchItem = PlacedOccurrence & Readonly<{
  /** Non-null exactly on a `subagent` start: its paired host outcome, and the handle identity of its reported recipient (null when unbound). */
  dispatch: Readonly<{ outcome: "completed" | "error" | null; handle: string | null }> | null
}>

export type DispatchAnswer =
  | Readonly<{ status: "page"; items: readonly DispatchItem[]; next: DispatchPosition | null; modes: Modes }>
  /** A completed changed read: the view starts fresh, nothing is spliced. */
  | Readonly<{ status: "changed" }>
  /** Nothing is served and nothing restarts; the same continuation is tried again in the same modes. */
  | Readonly<{ status: "interrupted" }>
  /** An established loss: the journal rule applies and the chain ends. */
  | Readonly<{ status: "lost" }>
  /** A first page whose mandatory read of the viewed Session failed: the journal rule. */
  | Readonly<{ status: "unavailable" }>

export type DispatchPageInput = Readonly<{
  /** The read boundary b: the rows of P(b) are those with `seq <= boundary`. */
  boundary: number
  limit: number
  /** Absent on a first page. */
  after?: DispatchPosition
  /** The owner instance key for the three keyed digests. */
  key: string | Uint8Array
  /**
   * Each read is touched only when the chain's modes need it, so a read that failed, or was never made, is never consulted for a component
   * it cannot decide.
   */
  reads: DispatchReads
  /** `recipientLifetime(finish.seq, child, coherentRow(child))`, called only at the release and only where B2 step 6.5 asks for it. */
  recipientClass: (finish: Readonly<{ seq: number; id: string }>, child: string) => Classification
  /** The epoch, conflict state and qualification every note of this read carries (ADR-013 rule 4), bound into C_seq. Absent: none is bound. */
  noteEvidence?: NoteEvidence
  /** Whether attribution needed by compact associations is authoritative in this read. */
  associationAttributionsKnown?: boolean
}>

const LABELS = { seq: "loom.prefix.seq.v1", out: "loom.prefix.out.v1", bind: "loom.prefix.bind.v1" } as const

// B4 "Exact text": 1 to 200 UTF-16 code units, well-formed, no U+0000 and no U+FFFD, so no conversion can make two different strings equal.
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
const isExact = (value: string | null): value is string =>
  value !== null && value.length >= 1 && value.length <= 200 && !value.includes("\u0000") && !value.includes("\ufffd") && !LONE_SURROGATE.test(value)

const identityKey = (id: CandidateIdentity) => JSON.stringify([id.startSeq, id.startId, id.finishSeq, id.finishId, id.messageId, id.callId, id.status])

/** The rows of P(b), by seq, with every identity and position unique. */
function population(facts: readonly DispatchFact[], boundary: number): DispatchFact[] {
  if (!Number.isSafeInteger(boundary)) throw new RangeError("boundary must be an integer")
  const rows = facts.filter(fact => fact.seq <= boundary).sort((a, b) => a.seq - b.seq)
  const ids = new Set<string>()
  rows.forEach((row, index) => {
    if (!Number.isSafeInteger(row.seq) || (index > 0 && rows[index - 1]!.seq === row.seq)) throw new RangeError("fact seq must be a unique integer")
    if (ids.has(row.id)) throw new RangeError("fact id must be unique")
    ids.add(row.id)
  })
  return rows
}

/** ADR-007 pairing conditions 1 to 6, decided from the two rows alone. Exported so a finish "matched exactly to its start" (ARS-024 section 7.1) is the same rule. */
export function pairedRowLocal(start: DispatchFact, finish: DispatchFact): boolean {
  const s = start.call, f = finish.call
  if (!s || !f || s.phase !== "started" || f.phase !== "finished" || start.seq >= finish.seq) return false
  if (f.startId === null || f.startId !== start.id || start.agent !== finish.agent || s.captureGap) return false
  const same = (a: string | null, b: string | null) => a !== null && a === b
  return same(s.correlationKey, f.correlationKey) && same(s.observerEpoch, f.observerEpoch) && same(s.inputDigest, f.inputDigest)
    && s.tool === f.tool && same(s.messageId, f.messageId) && same(s.callId, f.callId)
}

/**
 * B1 conditions 2 to 5, all row-local: the same answer at base and at the release for the same two rows. A failed call is never a candidate
 * (amendment 5, H15): no stock failure carries a reported child, so an `error` finish is refused whatever marks or host results are supplied.
 * Its start stays a dispatch start with outcome `error`, and it still counts for key uniqueness.
 */
function rowLocalCandidate(start: DispatchFact, finish: DispatchFact): CandidateIdentity | null {
  if (!pairedRowLocal(start, finish)) return null
  const s = start.call!, f = finish.call!
  if (s.tool !== "subagent" || f.status !== "completed") return null
  if (!isExact(s.messageId) || !isExact(s.callId)) return null
  if (!s.authorMark || !f.authorMark || !f.reportedChildMark) return null
  return { startSeq: start.seq, startId: start.id, finishSeq: finish.seq, finishId: finish.id, messageId: s.messageId, callId: s.callId, status: f.status }
}

/**
 * The base read (L0): which (start, finish) pairs to look up. It uses row-local conditions only, so it is a superset of what can bind at the
 * release, and it takes no class and no native read. A pair that fails a later condition is still looked up and then discarded.
 */
export function selectCandidates(facts: readonly DispatchFact[], boundary: number): CandidateIdentity[] {
  const rows = population(facts, boundary)
  const byId = new Map(rows.map(row => [row.id, row]))
  const out: CandidateIdentity[] = []
  for (const finish of rows) {
    const start = finish.call?.phase === "finished" && finish.call.startId !== null ? byId.get(finish.call.startId) : undefined
    const candidate = start && rowLocalCandidate(start, finish)
    if (candidate) out.push(candidate)
  }
  return out
}

/**
 * The fixed edge's candidates E (ARS-025 section 3.3): the committed facts of J(b) that are provably added after the first page (`seq` above the edge's
 * `upperSeq`, which ledger sequences only grow past) AND strictly newer than the edge (a tie key shown before `head`; a tie with `head` is never one, so a
 * tie at the edge is never split). A family note is never a candidate and is not a fact here. Pure, and the one definition: the caller that projects
 * labels over W uses the same function.
 */
export function edgeCandidates(facts: readonly DispatchFact[], edge: UpperEdge): ReadonlySet<number> {
  const out = new Set<number>()
  for (const fact of facts) if (fact.seq > edge.upperSeq && tieBefore(tieKeyOf(factKey(fact.time, fact.seq)), edge.head)) out.add(fact.seq)
  return out
}

const isDispatchStart = (fact: DispatchFact) => fact.call?.phase === "started" && fact.call.tool === "subagent"

/** ADR-007 pairing over J(b): each start's finish when conditions 1 to 7 hold (the two uniqueness counts are over J(b), N2). */
export function pairedFinishes(joined: readonly DispatchFact[]): Map<string, DispatchFact> {
  const startsByKey = new Map<string, number>(), finishesByStart = new Map<string, DispatchFact[]>()
  for (const fact of joined) {
    const call = fact.call
    if (call?.phase === "started" && call.correlationKey !== null) startsByKey.set(call.correlationKey, (startsByKey.get(call.correlationKey) ?? 0) + 1)
    if (call?.phase === "finished" && call.startId !== null) {
      const finishes = finishesByStart.get(call.startId) ?? []
      finishes.push(fact)
      finishesByStart.set(call.startId, finishes)
    }
  }
  const paired = new Map<string, DispatchFact>()
  for (const start of joined) {
    const finishes = finishesByStart.get(start.id), key = start.call?.correlationKey
    if (finishes?.length === 1 && typeof key === "string" && startsByKey.get(key) === 1 && pairedRowLocal(start, finishes[0]!)) paired.set(start.id, finishes[0]!)
  }
  return paired
}

type Pair = Readonly<{ start: DispatchFact; finish: DispatchFact; identity: CandidateIdentity }>

/** B1 final conditions 1 to 8 and B2 steps 6.3 and 6.4: the final pairs over J(b) whose two author classes are matched. */
function finalPairs(joined: readonly DispatchFact[], paired: ReadonlyMap<string, DispatchFact>): Pair[] {
  const carriers = new Map<string, { started: number; finished: number }>()
  for (const fact of joined) {
    const call = fact.call
    if (!call || call.messageId === null || call.callId === null) continue
    const key = JSON.stringify([call.messageId, call.callId]), counts = carriers.get(key) ?? { started: 0, finished: 0 }
    counts[call.phase === "started" ? "started" : "finished"]++
    carriers.set(key, counts)
  }
  const out: Pair[] = []
  for (const start of joined) {
    const finish = paired.get(start.id), identity = finish && rowLocalCandidate(start, finish)
    if (!finish || !identity) continue
    const counts = carriers.get(JSON.stringify([identity.messageId, identity.callId]))
    if (counts?.started === 1 && counts.finished === 1 && start.author === "matched" && finish.author === "matched") out.push({ start, finish, identity })
  }
  return out
}

type Binding = Readonly<{ child: string; lifetime: string; handle: string }>

/** B6: the starts that bind, by seq. Called only when the chain is in `recipients` mode and every read it needs completed. */
function bindings(pairs: readonly Pair[], results: readonly LookupResult[], members: ReadonlyMap<string, FamilyMember>,
  recipientClass: DispatchPageInput["recipientClass"]): Map<number, Binding> {
  const named = new Map<string, string | null>()
  for (const result of results) {
    const key = identityKey(result.identity)
    if (named.has(key)) throw new RangeError("a host result must name its candidate once")
    named.set(key, result.recipient)
  }
  const bound = new Map<number, Binding>()
  for (const { start, finish, identity } of pairs) {
    const recipient = named.get(identityKey(identity))
    if (recipient === undefined || !isExact(recipient)) continue
    const member = members.get(recipient)
    if (!member || recipientClass({ seq: finish.seq, id: finish.id }, recipient) !== "matched" || member.handle === null) continue
    bound.set(start.seq, { child: recipient, lifetime: member.lifetime, handle: member.handle })
  }
  return bound
}

export function readDispatchPage(input: DispatchPageInput): DispatchAnswer {
  const { after, limit, reads } = input
  if (input.key.length === 0) throw new RangeError("the owner key must not be empty")
  const mac = (label: string, list: unknown) => createHmac("sha256", input.key).update(label + JSON.stringify(list)).digest("hex")

  // Precedence 1: an established loss, decided before anything else is compared, even beside a failure of another read.
  const owner = reads.owner
  if (owner.status === "lost" || (after && owner.status === "admitted" && owner.lifetime !== after.lifetime)) return { status: "lost" }
  const failed: DispatchAnswer = after ? { status: "interrupted" } : { status: "unavailable" }
  if (owner.status === "failed") return failed
  const final = reads.final
  if (final.status === "failed") return failed

  // J(b), then the fixed upper edge (section 3.3): W is J(b) without E. Everything below (pairs, outcomes, digests, bindings, the sequence) is over W.
  const eligible = population(final.facts, input.boundary).filter(fact => fact.author !== "different")
  const excluded = after ? edgeCandidates(eligible, after.upper) : undefined
  const joined = excluded && excluded.size > 0 ? eligible.filter(fact => !excluded.has(fact.seq)) : eligible
  const pairs = pairedFinishes(joined)
  const outcomeOf = (start: DispatchFact) => { const status = pairs.get(start.id)?.call?.status; return status === "completed" || status === "error" ? status : null }

  // Modes are decided once, on the first page; a later page reads only what the stored modes need.
  let modes: Modes
  let family: FamilyRead | undefined, lookups: LookupRead | undefined
  if (after) modes = after.modes
  else {
    family = reads.family
    if (family.status !== "ok") modes = { family: "no-family-links", dispatch: "outcomes-only" }
    else { lookups = reads.lookups; modes = { family: "family-links", dispatch: lookups.status === "ok" ? "recipients" : "outcomes-only" } }
  }
  if (modes.family === "family-links") family ??= reads.family
  const familyKnown = modes.family === "no-family-links" || family?.status === "ok"
  if (modes.dispatch === "recipients" && familyKnown) lookups ??= reads.lookups
  const lookupsKnown = modes.dispatch === "outcomes-only" || lookups?.status === "ok"

  // C_out uses the complete final fact read and association evidence. C_bind needs binding reads only in a `recipients` chain. C_seq needs note inputs.
  // `through(key, group)`: the facts at or before the boundary key in display order and, when the page ended INSIDE a tie group (`group`), every fact of
  // that whole tie group, served or not (ARS-025 3.1: the evidence covers the entire split tie as well as the consumed rows).
  const through = (fact: DispatchFact, key: MergedKey, group: boolean) => {
    const own = factKey(fact.time, fact.seq)
    return compareMergedKeys(own, key) <= 0 || (group && compareMergedKeys([own[0], own[1], 0, 0], [key[0], key[1], 0, 0]) === 0)
  }
  const starts = (key: MergedKey) => joined.filter(fact => isDispatchStart(fact) && compareMergedKeys(factKey(fact.time, fact.seq), key) <= 0)
  const outBaseDigest = (key: MergedKey, group: boolean) => mac(LABELS.out + ":base", joined
    .filter(fact => (fact.call !== null || fact.associationEvidence != null) && through(fact, key, group))
    .map(fact => [fact.seq, fact.id, fact.meta, fact.associationEvidence ?? null, isDispatchStart(fact) ? outcomeOf(fact) : null]))
  const associationRows = joined.filter(fact => fact.associationAttribution != null)
  const associationTrackingAt = (key: MergedKey, group: boolean) => !associationRows.some(fact => through(fact, key, group))
    || input.associationAttributionsKnown !== false
  const associationAttributionDigest = (key: MergedKey, group: boolean) => mac(LABELS.out + ":association-attribution", associationRows
    .filter(fact => through(fact, key, group))
    .map(fact => [fact.seq, fact.id, fact.meta, fact.associationAttribution]))
  const outDigest = (key: MergedKey, group: boolean) => mac(LABELS.out, JSON.stringify([
    outBaseDigest(key, group), associationAttributionDigest(key, group),
  ]))
  const bindDigest = (key: MergedKey, bound: ReadonlyMap<number, Binding>) =>
    mac(LABELS.bind, starts(key).map(start => [start.seq, start.id, bound.get(start.seq)?.handle ?? null]))
  const boundOver = (rows: readonly DispatchFact[], rowPairs: ReadonlyMap<string, DispatchFact>) => {
    const members = familyKnown && family?.status === "ok" ? family.members : []
    const memberByChild = new Map(members.map(member => [member.child, member]))
    if (memberByChild.size !== members.length) throw new RangeError("a family member must appear once")
    const bound = modes.dispatch === "recipients" && lookups?.status === "ok" ? bindings(finalPairs(rows, rowPairs), lookups.results, memberByChild, input.recipientClass) : new Map<number, Binding>()
    return { bound, members }
  }
  const computeBound = () => boundOver(joined, pairs)
  const mateIds = (rowPairs: ReadonlyMap<string, DispatchFact>) => {
    const mates = new Map<string, string>()
    for (const [start, finish] of rowPairs) { mates.set(start, finish.id); mates.set(finish.id, start) }
    return mates
  }
  /**
   * ARS-025 3.3 "Unrelated, or the chain changed": E may be left out only when nothing decided for a fact or note of W depends on it. The decisions
   * are computed over W and over W plus E and must be identical: each fact's association (its pair mate, label, receipt and requested name, as the caller
   * supplied them in `whole`), a start's outcome, a start's recipient binding, and whether a note is suppressed by a usable link. The binding and note
   * parts need the family and lookup reads: without them they cannot be judged, and the chain is `interrupted` below, never decided by guess.
   */
  const edgeChanged = (known: ReturnType<typeof computeBound> | undefined): boolean => {
    if (!excluded || excluded.size === 0) return false
    for (const fact of joined) {
      const whole = fact.whole
      if (whole && (whole.meta !== fact.meta || whole.associationEvidence !== (fact.associationEvidence ?? null)
        || whole.associationAttribution !== (fact.associationAttribution ?? null))) return true
    }
    const wholePairs = pairedFinishes(eligible)
    const mateW = mateIds(pairs), mateAll = mateIds(wholePairs)
    for (const fact of joined) if (fact.call !== null && (mateW.get(fact.id) ?? null) !== (mateAll.get(fact.id) ?? null)) return true
    if (!known) return false
    const all = boundOver(eligible, wholePairs)
    for (const start of joined) if (isDispatchStart(start) && (known.bound.get(start.seq)?.handle ?? null) !== (all.bound.get(start.seq)?.handle ?? null)) return true
    const linked = (bound: ReadonlyMap<number, Binding>) => new Set(Array.from(bound.values(), binding => JSON.stringify([binding.child, binding.lifetime])))
    const linkedW = linked(known.bound), linkedAll = linked(all.bound)
    for (const member of known.members) {
      const destination = JSON.stringify([member.child, member.lifetime])
      if (linkedW.has(destination) !== linkedAll.has(destination)) return true
    }
    return false
  }

  let seen: ReturnType<typeof computeBound> | undefined
  if (after) {
    const boundary = after.sequence.boundary
    const bindKnown = modes.dispatch === "outcomes-only" || (familyKnown && lookupsKnown)
    if (bindKnown) seen = computeBound()
    const group = after.sequence.group !== undefined
    const associationTracking = associationTrackingAt(boundary, group)
    // A computable component that differs is a completed changed read, whatever else could not be computed (F5).
    if ((associationTracking === after.associationTracking ? outDigest(boundary, group) !== after.out : outBaseDigest(boundary, group) !== after.outBase)
      || (seen && bindDigest(boundary, seen.bound) !== after.bind) || edgeChanged(seen)) return { status: "changed" }
    if (associationTracking !== after.associationTracking) return { status: "interrupted" }
    // Everything equal so far; an unknown component is not a change and is never guessed (F6): no C_seq is formed from an assumed binding.
    if (!familyKnown || !lookupsKnown) return { status: "interrupted" }
  }
  const computed = seen ?? computeBound()

  const facts: SequenceFact[] = joined.map(fact => {
    const binding = computed.bound.get(fact.seq)
    return { seq: fact.seq, time: fact.time, meta: fact.meta, attribution: fact.author, target: binding ? { child: binding.child, lifetime: binding.lifetime } : null }
  })
  const children: SequenceChild[] = computed.members.map(member => ({ child: member.child, lifetime: member.lifetime, created: member.created, ...(input.noteEvidence ? { evidence: input.noteEvidence } : {}) }))
  const page = readOccurrencePage({ facts, children }, after?.sequence, limit, { omitTargets: true, digest: list => mac(LABELS.seq, list) })
  if (page.status === "changed") return { status: "changed" }

  const byFactSeq = new Map(joined.map(fact => [fact.seq, fact]))
  const items = page.items.map((occurrence): DispatchItem => {
    const fact = occurrence.kind === "fact" ? byFactSeq.get(occurrence.fact.seq) : undefined
    return { ...occurrence, dispatch: fact && isDispatchStart(fact) ? { outcome: outcomeOf(fact), handle: computed.bound.get(fact.seq)?.handle ?? null } : null }
  })
  // The first page fixes the edge; every later position copies it unchanged (ARS-025 3.3). A page with no occurrence has no continuation.
  const upper: UpperEdge | undefined = after ? after.upper : items[0] && { upperSeq: input.boundary, head: placedTieKey(items[0]) }
  const next: DispatchPosition | null = page.next && upper && {
    sequence: page.next, out: outDigest(page.next.boundary, page.next.group !== undefined),
    outBase: outBaseDigest(page.next.boundary, page.next.group !== undefined),
    associationTracking: associationTrackingAt(page.next.boundary, page.next.group !== undefined),
    bind: bindDigest(page.next.boundary, computed.bound), lifetime: owner.lifetime, modes, upper,
  }
  return { status: "page", items, next, modes }
}
