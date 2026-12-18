/**
 * ARS-024 (revision a0d6cb6) sections 7 and 9 (rules 1 and 2), and ADR-014 (1851ccd) rules 3.5 and section 4: the window W(G) of one Session
 * generation, per-item classification under a reference (O2), per-row classification of witness rows (O3), fresh classification against the
 * current fingerprint, and the evidence side of a cross-Session control and of a same-Session link.
 *
 * ISOLATED PRODUCTION MODULE. Nothing imports it yet: no route, journal, Plan body, capture, release check, Store read or dashboard uses it, and
 * `src/session-registry.ts` is unchanged. It is pure: every function is a computation over values the caller read. It stores nothing, reads no
 * Store, takes no observation, issues no handle and never changes the registry. Integration stays held (ARS-024 Confirmation).
 *
 * Inputs, and what is trusted.
 *  - A `Reference` comes from `SessionRegistry.resolve`; it is owner state and is checked only for structural coherence (a violation is a
 *    caller bug and throws `TypeError`).
 *  - Marks are STORED ROWS and are untrusted data, in the shape `SessionMark` has (`subject`, `subjectId`, `role`, `sessionId`, `kind`, `fp`,
 *    `keyId`, `basis`). Which rows count is decided here from the row itself and never from a label the caller attaches: only a ledger `author`
 *    row of `kind: "direct"` naming the Session is history (ADR-014 section 4). A malformed or duplicated qualifying row makes the history
 *    unestablished, never a guess.
 *  - Eligibility (ADR-006, ADR-005 section B) and positions are facts the caller establishes in the answer's own read. This module never
 *    decides eligibility; an ineligible item is excluded first.
 *
 * Private handling (OC-003, I5). No fingerprint, key, ID or slug appears in a result's text or in an error message: results are fixed codes,
 * and an error names the rule that was broken, never a value.
 */
import { attributionContext, classifyAttribution, compareFingerprints, directHistory } from "./session-fingerprint.js"
import type { Evidence, Generation, Handle64, IssueOutcome, Reference } from "./session-registry.js"

/** Validity of a direct history does not depend on the key (ADR-014 section 4: duplicates are checked before the key filter); any 8 bytes probe it. */
const PROBE_KEY = new Uint8Array(8)

/** Messages name the rule broken, never a value (I5). */
function invalid(what: string): never { throw new TypeError(`session window: ${what}`) }
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
const isRow = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null

// ---- the reference ------------------------------------------------------------------------------------------------------------------

/** The registry hands out coherent references. This refuses a hand-built or truncated one rather than classifying against it. */
function checkReference(reference: Reference): void {
  const { generations, g } = reference
  if (!Array.isArray(generations) || generations.length === 0 || !isCount(g) || g >= generations.length) invalid("the reference holds no generation g")
  generations.forEach((gen, index) => {
    if (gen.g !== index) invalid("generation indexes are not 0..n-1")
    if (index >= 1 && !isCount(gen.openHw)) invalid("a generation g >= 1 has no openHw")
  })
}

const at = (reference: Reference): Generation => reference.generations[reference.g]!
const lastOf = (reference: Reference): Generation => reference.generations[reference.generations.length - 1]!
const known = (e: Pick<Generation, "fp" | "keyId">): e is { fp: Uint8Array; keyId: Uint8Array } => e.fp !== null && e.keyId !== null
const against = (gen: Generation): { fp: Uint8Array; keyId: Uint8Array } | undefined => (known(gen) ? { fp: gen.fp, keyId: gen.keyId } : undefined)

/**
 * `sep(G)` (section 7.1): G's fingerprint is known and every earlier generation has a known fingerprint, under G's key, different from G's.
 * Marks then tell G's items from earlier ones, so no live lower bound is needed.
 */
function separable(generations: readonly Generation[], G: Generation): boolean {
  const own = against(G)
  if (own === undefined) return false
  return generations.slice(0, G.g).every((earlier) => {
    const other = against(earlier)
    return other !== undefined && compareFingerprints(own, other) === "different"
  })
}

// ---- marks --------------------------------------------------------------------------------------------------------------------------

/** One valid direct ledger author mark of the ID: `seq` and the evidence the row holds. */
type DirectMark = Readonly<{ seq: number; fp: Uint8Array; keyId: Uint8Array }>

/** The row selects itself: a ledger `author` row of `kind: "direct"` naming this Session. Nothing else is Session history (ADR-014 section 4). */
const isDirectAuthorOf = (row: unknown, id: string): boolean => isRow(row) && row.subject === "ledger" && row.role === "author" && row.kind === "direct" && row.sessionId === id

/**
 * M(id), or `undefined` when the history is unestablished. Validity (a duplicate `seq` before the key filter, a non-positive `seq`, a
 * malformed `fp` or `keyId`) has one owner, `directHistory`; once it holds, every row `isDirectAuthorOf` selects is well formed.
 */
function directMarks(id: string, marks: readonly unknown[]): readonly DirectMark[] | undefined {
  if (directHistory(id, PROBE_KEY, marks).kind !== "history") return undefined
  return marks.filter((row) => isDirectAuthorOf(row, id)).map((row) => {
    const { subjectId, fp, keyId } = row as { subjectId: number; fp: Uint8Array; keyId: Uint8Array }
    return { seq: subjectId, fp, keyId }
  })
}

// ---- windows (sections 7.1 and 7.2) -------------------------------------------------------------------------------------------------

/** Each bound is a number or none (`null`). None means "no bound" and is never the number 0. */
export type Window =
  | Readonly<{ kind: "unestablished" }>
  | Readonly<{ kind: "window"; loM: number | null; upM: number | null; lo: number | null; up: number | null; separable: boolean }>

/**
 * W(G) for the generation the reference names. An unestablished history gives an empty window: O2 and O3 show nothing for this reference.
 *
 * Contrary mark (owner ruling F1): G's fingerprint is known, the mark is under G's key, and it differs. With G's fingerprint null, or under
 * another key, no mark is contrary, so nothing is excluded by a mark and nothing is attributed. `loM` is the largest contrary `seq` at or
 * below G's `issuedHw`, `upM` the smallest above it; `lo` is `openHw` for a g >= 1 that marks cannot separate; `up` is `closeHw`.
 * The continuity baseline is never read: a later baseline never strengthens O2 retroactively.
 */
export function windowOf(reference: Reference, marks: readonly unknown[]): Window {
  checkReference(reference)
  const G = at(reference)
  const direct = directMarks(reference.id, marks)
  if (direct === undefined) return { kind: "unestablished" }
  const own = against(G)
  let loM: number | null = null
  let upM: number | null = null
  if (own !== undefined) {
    for (const mark of direct) {
      if (compareFingerprints(own, mark) !== "different") continue
      if (mark.seq <= G.issuedHw) loM = loM === null ? mark.seq : Math.max(loM, mark.seq)
      else upM = upM === null ? mark.seq : Math.min(upM, mark.seq)
    }
  }
  const sep = separable(reference.generations, G)
  return { kind: "window", loM, upM, lo: G.g >= 1 && !sep ? G.openHw : null, up: G.closeHw, separable: sep }
}

/** Where an item sits against the ledger (section 7.1, "Position of an item"). A legacy Plan or selection without a mark has none. */
export type Position =
  | Readonly<{ kind: "ledger"; seq: number }>
  | Readonly<{ kind: "hw"; hw: number }>
  | Readonly<{ kind: "none" }>

type Bound = "loM" | "lo" | "upM" | "up"

/**
 * The conditions of the "Inside" table that a position fails; empty means inside. A comparison with a bound that is none is true. The
 * `ledger_hw` comparisons are strict where a save can share a high-water mark with the observing read; `p <= up` keeps the tie at the
 * detection high-water mark.
 */
function failedBounds(w: Extract<Window, { kind: "window" }>, position: Position): readonly Bound[] {
  const failed: Bound[] = []
  switch (position.kind) {
    case "ledger":
      if (w.loM !== null && !(position.seq > w.loM)) failed.push("loM")
      if (w.lo !== null && !(position.seq > w.lo)) failed.push("lo")
      if (w.upM !== null && !(position.seq < w.upM)) failed.push("upM")
      if (w.up !== null && !(position.seq <= w.up)) failed.push("up")
      return failed
    case "hw":
      if (w.loM !== null && !(position.hw >= w.loM)) failed.push("loM")
      if (w.lo !== null && !(position.hw > w.lo)) failed.push("lo")
      if (w.upM !== null && !(position.hw < w.upM)) failed.push("upM")
      if (w.up !== null && !(position.hw < w.up)) failed.push("up")
      return failed
    case "none":
      // Inside only when every bound is none.
      return (["loM", "lo", "upM", "up"] as const).filter((bound) => w[bound] !== null)
  }
}

/** A finish matched exactly to its start takes the start's `seq` and the start's class. Equal fingerprints alone never join two records. */
export type MatchedStart = Readonly<{ seq: number; /** The start's own stored author mark row, or null when it has none. */ mark: unknown }>

/** One thing to classify: a ledger record, a Plan revision or a focus selection. */
export type Item = Readonly<{
  /** Independently eligible in this answer (ADR-006, ADR-005 section B). Decided by the caller; this module only honors it. */
  eligible: boolean
  position: Position
  /** The item's own stored mark row (an author, Plan, focus or copied mark), or null/undefined when it has none. */
  mark?: unknown
  matchedStart?: MatchedStart
}>

const effectivePosition = (item: Item): Position => (item.matchedStart === undefined ? item.position : { kind: "ledger", seq: item.matchedStart.seq })
const effectiveMark = (item: Item): unknown => (item.matchedStart === undefined ? item.mark : item.matchedStart.mark)

/**
 * Owner ruling F2: the one item shown qualified although it fails only the live lower bound. It is a ledger tie recorded with `basis =
 * explicit`, and its own DIRECT author mark (a matched finish uses its start's, which is the direct one) is comparable and equal to G's
 * fingerprint. A copied, Plan, focus or selection mark is never that evidence, whatever its fingerprint.
 */
function independentExplicitTie(G: Generation, item: Item): boolean {
  if (effectivePosition(item).kind !== "ledger") return false
  const mark = effectiveMark(item)
  const own = against(G)
  return own !== undefined && isRow(mark) && mark.subject === "ledger" && mark.role === "author" && mark.kind === "direct" && mark.basis === "explicit" && compareFingerprints(own, mark) === "equal"
}

export type Verdict = Readonly<{
  verdict: "excluded" | "attributed" | "qualified"
  why: "ineligible" | "no-window" | "outside" | "different" | "matched" | "uncertain" | "explicit-tie-below-lo" | "unbound"
}>

/** O2, section 7.2 steps 1 to 5 in this order. `window` is `windowOf` for the same reference and marks, computed once for all items. */
export function classifyUnderReference(reference: Reference, window: Window, item: Item): Verdict {
  checkReference(reference)
  const G = at(reference)
  if (!item.eligible) return { verdict: "excluded", why: "ineligible" }
  if (window.kind !== "window") return { verdict: "excluded", why: "no-window" }
  const failed = failedBounds(window, effectivePosition(item))
  if (failed.length > 0) {
    return failed.length === 1 && failed[0] === "lo" && independentExplicitTie(G, item)
      ? { verdict: "qualified", why: "explicit-tie-below-lo" }
      : { verdict: "excluded", why: "outside" }
  }
  const own = against(G)
  const compared = own === undefined ? "unestablished" : compareFingerprints(own, effectiveMark(item))
  if (compared === "different") return { verdict: "excluded", why: "different" }
  if (compared === "equal") return { verdict: "attributed", why: "matched" }
  return { verdict: "qualified", why: "uncertain" }
}

/** `{ id, g }` of the generation a capture was bound to. Written only on T1, T2 or T4; on T3, T6 and T7 the row is unbound (section 5). */
export type WitnessBinding = Readonly<{ id: string; g: number }>

/** A witnessed row has no mark of its own here: its binding stands in for it, and its own mark only decides its position. */
export type WitnessRow = Readonly<{
  eligible: boolean
  position: Position
  /** A finish matched exactly to its start takes the start's `seq` (never a fresh read). */
  matchedStartSeq?: number
  binding: WitnessBinding | null
}>

/**
 * O3: the same rules as O2 with the row's binding standing in for the mark (section 7.2). A binding never moves a row inside W(G). Bound to
 * another generation: excluded. Bound to this generation: equal when G's fingerprint is known, otherwise qualified (owner ruling F4), with or
 * without the row's own mark. Unbound: unmarked when G's fingerprint is known; when it is null the row is excluded, because an unbound capture
 * cannot inherit G by ID (V17b). The F2 exception does not apply: a witness row carries no `basis` and no mark of its own to compare.
 */
export function classifyWitnessRow(reference: Reference, window: Window, row: WitnessRow): Verdict {
  checkReference(reference)
  const G = at(reference)
  if (!row.eligible) return { verdict: "excluded", why: "ineligible" }
  if (window.kind !== "window") return { verdict: "excluded", why: "no-window" }
  const position: Position = row.matchedStartSeq === undefined ? row.position : { kind: "ledger", seq: row.matchedStartSeq }
  if (failedBounds(window, position).length > 0) return { verdict: "excluded", why: "outside" }
  if (row.binding !== null) {
    if (row.binding.id !== reference.id || row.binding.g !== reference.g) return { verdict: "excluded", why: "different" }
    return known(G) ? { verdict: "attributed", why: "matched" } : { verdict: "qualified", why: "uncertain" }
  }
  return known(G) ? { verdict: "qualified", why: "uncertain" } : { verdict: "excluded", why: "unbound" }
}

// ---- fresh classification (section 7.3) ---------------------------------------------------------------------------------------------

export type Fresh = "matched" | "different" | "unestablished"

/**
 * True when marks cannot tell the ID's current generation from an earlier one: the current g >= 1 and some earlier generation has a
 * fingerprint equal to c, null, or under another key.
 */
function marksCannotSeparate(reference: Reference, cur: NonNullable<Evidence>): boolean {
  const current = lastOf(reference)
  if (current.g < 1) return false
  return reference.generations.slice(0, current.g).some((earlier) => {
    const other = against(earlier)
    return other === undefined || compareFingerprints(other, cur) !== "different"
  })
}

const numericPosition = (position: Position): number | undefined => (position.kind === "ledger" ? position.seq : position.kind === "hw" ? position.hw : undefined)

/**
 * ADR-014 section 4's table against the current fingerprint `cur` of the ID, in the order it was read after `issue` (so the reference holds the
 * ID's current generation last, whichever handle the request carried). Section 7.3's positional live downgrade REPLACES the table's
 * "equal-tag live generations" condition: an item matched only by fingerprint, with position <= `openHw` of the current generation, is
 * unestablished when marks cannot separate that generation from an earlier one (V7). An unestablished history stops equal from meaning matched
 * (V16); a comparable unequal mark stays different whatever the history. `cur` null (K off or an optional miss) gives unestablished.
 */
export function classifyFresh(reference: Reference, cur: Evidence, marks: readonly unknown[], item: Item): Fresh {
  checkReference(reference)
  if (cur === null) return "unestablished"
  const context = attributionContext(directHistory(reference.id, cur.keyId, marks), cur)
  const position = numericPosition(effectivePosition(item))
  const downgraded = position !== undefined && marksCannotSeparate(reference, cur) && position <= (lastOf(reference).openHw ?? 0)
  return classifyAttribution(cur, effectiveMark(item), context, downgraded)
}

// ---- links and controls (section 9, rules 1 and 2) ----------------------------------------------------------------------------------

/**
 * Rule 1, a same-Session exact record link (`session: null`): r must be independently eligible in this answer's own journal read of the viewed
 * Session, and its fresh class against that Session's `cur` must not be different. Equal IDs alone never suffice (V26). An unestablished
 * class does not refuse the link; only the comparable unequal one does (ARS-024 conversion row for `3eb1c94e`). It never yields a control.
 */
export function sameSessionLink(reference: Reference, cur: Evidence, marks: readonly unknown[], record: Item): "link" | "withheld" {
  return record.eligible && classifyFresh(reference, cur, marks, record) !== "different" ? "link" : "withheld"
}

export type ControlWithheld =
  | "issue-not-T1-T2-T4" | "superseded" | "record-ineligible" | "no-current-fingerprint" | "not-a-ledger-record" | "no-direct-author-mark" | "not-matched"
/** `decided` carries the target's returned generation handle. It is released only after the final guard (`releaseControl`). */
export type ControlDecision =
  | Readonly<{ kind: "decided"; handle: Handle64; id: string; g: number }>
  | Readonly<{ kind: "withheld"; reason: ControlWithheld }>

/** The linked record r: eligible in this answer's own journal read, at a ledger position, with the stored row of its `author` role (or none). */
export type ControlRecord = Readonly<{ eligible: boolean; position: Position; authorMark?: unknown }>

/**
 * The evidence side of a cross-Session control for target t and linked record r (rule 2). The caller has already admitted t natively in this
 * answer and run `issue` for it; `issued` is that outcome and `reference` is `resolve(issued.handle)` read afterwards, with `cur` the
 * fingerprint of that same read and `marks` the stored rows the answer read for t (the one list the classification also reads).
 *
 * Released only when ALL hold: `issue` gave T1, T2 or T4 (T3, T6, T7 withhold); the returned generation is still t's last; r is eligible; `cur`
 * is known; r is a ledger record whose own DIRECT AUTHOR mark naming t exists (a copied author mark, a `ref:` or `selection` mark, a Plan or
 * focus mark never counts: only the original row of role `author` and kind `direct` supports a control); and section 7.3 classifies r as matched
 * against `cur`. No previously issued handle is required (T1 creates the generation), and no earlier answer's control is ever input.
 *
 * Input consistency (section 10): marks are immutable and r's mark is a record of the same snapshot, so r's direct mark must be exactly the one
 * M(t) holds at r's `seq`, and a record without one must find none there. A disagreement is invalid input and throws; it is not decided on.
 * When M(t) is unestablished it cannot be checked, and no record can classify as matched.
 */
export function decideControl(input: Readonly<{
  issued: IssueOutcome
  reference: Reference | undefined
  cur: Evidence
  marks: readonly unknown[]
  record: ControlRecord
}>): ControlDecision {
  const { issued, reference, cur, marks, record } = input
  if (issued.kind !== "issued") return { kind: "withheld", reason: "issue-not-T1-T2-T4" }
  if (reference === undefined || reference.generations[issued.g]?.handle !== issued.handle) invalid("the reference is not the one issued")
  checkReference(reference)
  const t = reference.id
  const supported = isDirectAuthorOf(record.authorMark, t) ? record.authorMark : undefined
  const direct = directMarks(t, marks)
  if (direct !== undefined && record.position.kind === "ledger") {
    const seq = record.position.seq
    const held = direct.filter((mark) => mark.seq === seq)
    const mark = supported as Readonly<{ fp: Uint8Array; keyId: Uint8Array }> | undefined
    const agrees = mark === undefined ? held.length === 0 : held.length === 1 && compareFingerprints(held[0], mark) === "equal"
    if (!agrees) invalid("the control record disagrees with the marks it was read with")
  }
  if (issued.transition === "T3") return { kind: "withheld", reason: "issue-not-T1-T2-T4" }
  if (issued.g !== lastOf(reference).g) return { kind: "withheld", reason: "superseded" }
  if (!record.eligible) return { kind: "withheld", reason: "record-ineligible" }
  if (cur === null) return { kind: "withheld", reason: "no-current-fingerprint" }
  if (record.position.kind !== "ledger") return { kind: "withheld", reason: "not-a-ledger-record" }
  if (supported === undefined) return { kind: "withheld", reason: "no-direct-author-mark" }
  const item: Item = { eligible: true, position: record.position, mark: supported }
  if (classifyFresh(reference, cur, marks, item) !== "matched") return { kind: "withheld", reason: "not-matched" }
  return { kind: "decided", handle: issued.handle, id: t, g: issued.g }
}

/**
 * The final supersession guard, in the same synchronous block as the release (V27b): the decided generation must still be t's last. `current`
 * is the answer's own registry's `current`; it compares the handle, never `(id, g)` across an `await` (I3).
 */
export function releaseControl(decision: ControlDecision, current: (handle: Handle64) => boolean): "released" | "withheld" {
  return decision.kind === "decided" && current(decision.handle) ? "released" : "withheld"
}
