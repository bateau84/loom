import { createHash } from "node:crypto"

// The Timeline's one ordered occurrence sequence and its paging (ADR-013 rules 4 and 5; BR-010 at 450a3c77, newest first; DS-004 "Immediate family boundary").
//
// Order is DISPLAY order: dated occurrences newest first, equal times kept together in a fixed internal order (facts before notes, then
// ascending `seq` or child ID) that claims no precedence, and the undated group last. `compareMergedKeys` is the one comparator: every
// "before", "after", "consumed" and "later" in this module and in its users is a position in this order.
//
// Pure: the caller supplies every input explicitly and this module reads nothing, keeps nothing between calls and infers no identity. It
// does not decide eligibility, attribution or whether a link is usable; it orders what it is given and compares a continuation with a
// recomputation of the same read. Every call recomputes the whole sequence, so a note's place never depends on the page being served.
//
// Inputs, all already qualified by the caller:
// - `facts`: the requested Session's eligible retained occurrences across ALL pages of the read, each with its time (null when not
//   comparable), the opaque consumed-range `meta` and ADR-014 `attribution` class, and the call control's `target` (null = unbound). A
//   target is passed only when the caller found the link usable; a null target never suppresses a note.
// - `children`: the eligible immediate children, each with its native creation time (null when not comparable) and its opaque lifetime
//   tag. A child whose destination (child ID and lifetime) is the target of any fact gets no note, wherever that fact sits in the read.

/** A destination, which is a child Session in one lifetime. A replacement child has the same `child` and another `lifetime`. */
export type Destination = { readonly child: string; readonly lifetime: string }
export type SequenceFact = {
  /** The fact's stable key: unique within the read. */
  readonly seq: number
  readonly time: number | null
  readonly meta: string
  readonly attribution: string
  readonly target: Destination | null
}
/**
 * What ADR-013 rule 4 adds to a note's identity beyond its child and lifetime: the change epoch and conflict state of the history the note's
 * qualification rests on (null: that history is unestablished) and the qualification itself. A change of any of them is a different note, so a
 * continuation that consumed the old one is a changed read (rule 5).
 */
export type NoteEvidence = Readonly<{ epoch: number | null; conflict: boolean | null; qualified: boolean }>
/** An eligible child, which becomes one family note unless a fact's usable target is its destination. `evidence` absent: the caller binds none. */
export type SequenceChild = Destination & { readonly created: number | null; readonly evidence?: NoteEvidence }
export type OccurrenceInput = { readonly facts: readonly SequenceFact[]; readonly children: readonly SequenceChild[] }

type Placement = {
  /** Where this occurrence sits in the whole sequence. */
  readonly index: number
  /** What the continuation and a return target compare: the destination, the attribution class and the meta, never a bare child ID. */
  readonly identity: string
  /** False for the final group of occurrences without a comparable time. */
  readonly dated: boolean
  /** More than one occurrence shares this time class and time (DS-004 "Relative order unknown"), also when the group spans pages. */
  readonly tied: boolean
}
type Subject = { readonly kind: "fact"; readonly fact: SequenceFact } | { readonly kind: "note"; readonly child: SequenceChild }
export type PlacedOccurrence = Placement & Subject

/** Server-side only: the next page's starting point. Callers keep it opaque and never serialize it to a client. */
export type OccurrencePosition = {
  readonly consumed: number
  /** The merged key of the last consumed occurrence; its time class and time are the tie key. */
  readonly boundary: MergedKey
  /** Hash of the consumed occurrences' ordered identities, keys and tie qualification. */
  readonly prefix: string
  /** Set only when the page ended inside a tie group: hash of that whole group. */
  readonly group?: string
}
export type OccurrencePage =
  | { readonly status: "page"; readonly items: readonly PlacedOccurrence[]; readonly next: OccurrencePosition | null }
  /** The continuation no longer matches this read. The caller starts a fresh first page and never splices. */
  | { readonly status: "changed" }

/** (time class, time, rank, stable key): dated before undated, then NEWEST first, facts before notes, then seq or child ID. */
export type MergedKey = readonly [undated: 0 | 1, time: number, rank: 0 | 1, stable: number | string]
/** `identity` keeps a fact's target (a return target compares it). `evidence` is what a continuation hashes: the same without the target when asked. */
type Entry = { readonly key: MergedKey; readonly identity: string; readonly evidence: string; readonly subject: Subject; groupStart: number; groupEnd: number }

/** How a continuation's evidence is formed. The defaults are ADR-013 rule 5 as first built; ARS-023 B8 asks for the other two. */
export type OccurrenceEvidence = {
  /** Leave each fact's call-control target out of the hashed evidence (a changed target is then compared elsewhere). Default: keep it. */
  readonly omitTargets?: boolean
  /** The digest of an ordered list of tuples. Default: SHA-256 of its JSON. */
  readonly digest?: (list: unknown) => string
}

const sha256 = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex")
/** The merged key of a fact. Notes sort after facts of the same time class and time, so two facts never share a full key. */
export const factKey = (time: number | null, seq: number): MergedKey => [time === null ? 1 : 0, time ?? 0, 0, seq]
/** The tie key of a placed occurrence, as the merged order formed it (a note keys on its child's creation time). */
export const placedTieKey = (item: PlacedOccurrence): TieKey =>
  item.kind === "fact" ? tieKeyOf(factKey(item.fact.time, item.fact.seq)) : [item.child.created === null ? 1 : 0, item.child.created ?? 0]
const destination = (target: Destination) => JSON.stringify([target.child, target.lifetime])
const sameTie = (a: MergedKey, b: MergedKey) => a[0] === b[0] && a[1] === b[1]

/** Negative when `a` is shown before `b`. Only the direction of time is newest first; the time class, rank and stable key keep their order. */
export function compareMergedKeys(a: MergedKey, b: MergedKey): number {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1
  if (a[1] !== b[1]) return a[1] > b[1] ? -1 : 1
  if (a[2] !== b[2]) return a[2] < b[2] ? -1 : 1
  return a[3] === b[3] ? 0 : a[3] < b[3] ? -1 : 1
}

/** The tie key of a merged key: the time class and time that occurrences share when they are `tied`. */
export type TieKey = readonly [undated: 0 | 1, time: number]
export const tieKeyOf = (key: MergedKey): TieKey => [key[0], key[1]]
/**
 * Whether tie key `a` is shown strictly before tie key `b` (a later dated time first; any dated time before the undated group). Equal tie keys are
 * neither before nor after, which is how a fixed upper edge never splits a tie (ARS-025 section 3.3).
 */
export const tieBefore = (a: TieKey, b: TieKey): boolean => compareMergedKeys([a[0], a[1], 0, 0], [b[0], b[1], 0, 0]) < 0

function timeOf(value: number | null, what: string): number | null {
  if (value === null || Number.isFinite(value)) return value
  throw new RangeError(`${what} must be a finite number or null`)
}

/** The whole ordered sequence, with each occurrence's tie group. */
function order(input: OccurrenceInput): Entry[] {
  const linked = new Set<string>()
  const seqs = new Set<number>()
  const entries: Entry[] = []
  for (const fact of input.facts) {
    if (!Number.isSafeInteger(fact.seq) || seqs.has(fact.seq)) throw new RangeError("fact seq must be a unique integer")
    seqs.add(fact.seq)
    const time = timeOf(fact.time, "fact time")
    if (fact.target) linked.add(destination(fact.target))
    entries.push({ key: factKey(time, fact.seq), subject: { kind: "fact", fact },
      identity: JSON.stringify(["fact", fact.meta, fact.attribution, fact.target && [fact.target.child, fact.target.lifetime]]),
      evidence: JSON.stringify(["fact", fact.meta, fact.attribution]), groupStart: 0, groupEnd: 0 })
  }
  const children = new Set<string>()
  for (const child of input.children) {
    if (children.has(child.child)) throw new RangeError("child must appear once")
    children.add(child.child)
    const time = timeOf(child.created, "child created time")
    if (linked.has(destination(child))) continue
    const note = child.evidence
    if (note && ((note.epoch !== null && (!Number.isSafeInteger(note.epoch) || note.epoch < 0)) || typeof note.qualified !== "boolean" || (note.conflict !== null && typeof note.conflict !== "boolean"))) {
      throw new RangeError("note evidence must be a count or null, a boolean or null and a boolean")
    }
    const identity = JSON.stringify(["family-note", child.child, child.lifetime, ...(note ? [note.epoch, note.conflict, note.qualified] : [])])
    entries.push({ key: [time === null ? 1 : 0, time ?? 0, 1, child.child], subject: { kind: "note", child }, identity, evidence: identity, groupStart: 0, groupEnd: 0 })
  }
  entries.sort((a, b) => compareMergedKeys(a.key, b.key))
  for (let start = 0, end = 0; start < entries.length; start = end) {
    while (end < entries.length && sameTie(entries[end]!.key, entries[start]!.key)) end++
    for (let i = start; i < end; i++) { entries[i]!.groupStart = start; entries[i]!.groupEnd = end }
  }
  return entries
}

const tied = (entry: Entry) => entry.groupEnd - entry.groupStart > 1
// ADR-013 rule 5 binds the tie qualification of every consumed group. Identity and key order already imply it, so it is a redundant bind.
type Evidence = Required<OccurrenceEvidence>
const tuple = (entry: Entry, evidence: Evidence) => [evidence.omitTargets ? entry.evidence : entry.identity, entry.key, tied(entry)]
const prefixHash = (entries: readonly Entry[], count: number, evidence: Evidence) => evidence.digest(entries.slice(0, count).map(entry => tuple(entry, evidence)))
const groupHash = (entries: readonly Entry[], member: Entry, evidence: Evidence) =>
  evidence.digest(entries.slice(member.groupStart, member.groupEnd).map(entry => tuple(entry, evidence)))

/** Whether `after` still describes the first `consumed` occurrences of this recomputed sequence. */
function resumes(entries: readonly Entry[], after: OccurrencePosition, evidence: Evidence): boolean {
  const n = after.consumed
  if (!Number.isSafeInteger(n) || n < 1 || n > entries.length || prefixHash(entries, n, evidence) !== after.prefix) return false
  // Inside a group (longer than a page): the whole recomputed group must be exactly the one hashed.
  if (after.group !== undefined) return groupHash(entries, entries[n - 1]!, evidence) === after.group
  // At a group's end: nothing unconsumed may share the boundary's tie key. The full merged key is unique, so only the tie key catches a
  // new equal-time member. Anything strictly later is not a change.
  return n === entries.length || !sameTie(entries[n]!.key, after.boundary)
}

/**
 * One page of the occurrence sequence. Without `after` it is the first page; with it, the page continues the earlier one if and only if
 * the recomputed read still has the same consumed prefix and tie boundary, otherwise `{ status: "changed" }`.
 *
 * A page holds at most `limit` occurrences and never ends inside a tie group unless that group alone is longer than a page, in which
 * case it is split and `next.group` binds the whole group.
 */
export function readOccurrencePage(input: OccurrenceInput, after: OccurrencePosition | undefined, limit: number, options: OccurrenceEvidence = {}): OccurrencePage {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("page limit must be a positive integer")
  const evidence: Evidence = { omitTargets: options.omitTargets ?? false, digest: options.digest ?? sha256 }
  const entries = order(input)
  if (after && !resumes(entries, after, evidence)) return { status: "changed" }
  const start = after?.consumed ?? 0
  let end = Math.min(start + limit, entries.length)
  if (end < entries.length) {
    const cut = entries[end]!.groupStart
    if (cut < end && cut > start) end = cut
  }
  const items = entries.slice(start, end).map((entry, offset): PlacedOccurrence =>
    ({ ...entry.subject, index: start + offset, identity: entry.identity, dated: entry.key[0] === 0, tied: tied(entry) }))
  if (end === entries.length) return { status: "page", items, next: null }
  const last = entries[end - 1]!
  return { status: "page", items, next: { consumed: end, boundary: last.key, prefix: prefixHash(entries, end, evidence),
    ...(entries[end]!.groupStart < end ? { group: groupHash(entries, last, evidence) } : {}) } }
}
