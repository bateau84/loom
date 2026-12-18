/**
 * ARS-024 (revision a0d6cb6) sections 7 and 9 (rules 1 and 2), and ADR-014 (1851ccd) rules 3.5 and section 4: the window W(G) of one Session
 * generation, per-item classification under a reference (O2), per-row classification of witness rows (O3), fresh classification against the
 * current fingerprint, and the evidence side of a cross-Session control and of a same-Session link.
 *
 * ISOLATED PRODUCTION MODULE. Only the isolated `src/retained-timeline.ts` imports it, and nothing calls that: no route, journal, Plan body, capture, release check or dashboard uses it, and
 * `src/session-registry.ts` is never changed by it. It is pure: every function is a computation over values the caller read. It stores nothing, reads no
 * Store, takes no observation, issues no handle and never changes the registry. Integration stays held (ARS-024 Confirmation).
 *
 * Prepare once, classify many. Everything that depends on the whole mark history of one Session is computed ONCE by `prepareSession`, for one
 * reference, one current fingerprint and one list of stored rows, all read in the same answer snapshot: the history's validity, W(G), the
 * attribution context against `cur`, the live-downgrade condition and an index of the direct marks by `seq`. Every classification after it is
 * O(1) in the number of marks, so a page or a bulk read never repeats the history per item (ARS-024 section 13 leaves private helpers free).
 * The prepared value is opaque and frozen; its state lives in this module, so it cannot be forged or edited, and it must not outlive the answer
 * snapshot it describes (marks are immutable rows, section 10; a later read means a new `prepareSession`).
 *
 * Inputs, and what is trusted.
 *  - A `Reference` comes from `SessionRegistry.resolve`; it is owner state and is checked only for structural coherence (a violation is a
 *    caller bug and throws `TypeError`).
 *  - Marks are STORED ROWS and are untrusted data, in the shape `SessionMark` has (`subject`, `subjectId`, `role`, `sessionId`, `kind`, `fp`,
 *    `keyId`, `basis`). Which rows count is decided here from the row itself and never from a label the caller attaches: only a ledger `author`
 *    row of `kind: "direct"` naming the Session is history (ADR-014 section 4). A malformed or duplicated qualifying row (a duplicate `seq` is
 *    found before the key filter, whatever the key) makes the history unestablished, never a guess.
 *  - Eligibility (ADR-006, ADR-005 section B) and positions are facts the caller establishes in the answer's own read. This module never
 *    decides eligibility; an ineligible item is excluded first.
 *
 * Private handling (OC-003, I5). No fingerprint, key, ID or slug appears in a result's text or in an error message: results are fixed codes,
 * and an error names the rule that was broken, never a value.
 */
import { attributionContext, classifyAttribution, compareFingerprints, directHistory, type AttributionContext } from "./session-fingerprint.js"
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

const copyBytes = (bytes: Uint8Array | null): Uint8Array | null => (bytes === null ? null : Uint8Array.from(bytes))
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

/**
 * True when marks cannot tell the ID's current generation from an earlier one: the current g >= 1 and some earlier generation has a
 * fingerprint equal to c, null, or under another key.
 */
function marksCannotSeparate(generations: readonly Generation[], current: Generation, cur: NonNullable<Evidence>): boolean {
  if (current.g < 1) return false
  return generations.slice(0, current.g).some((earlier) => {
    const other = against(earlier)
    return other === undefined || compareFingerprints(other, cur) !== "different"
  })
}

// ---- marks --------------------------------------------------------------------------------------------------------------------------

/** One valid direct ledger author mark of the ID: `seq` and the evidence the row holds. */
type DirectMark = Readonly<{ seq: number; fp: Uint8Array; keyId: Uint8Array }>

/** The row selects itself: a ledger `author` row of `kind: "direct"` naming this Session. Nothing else is Session history (ADR-014 section 4). */
const isDirectAuthorOf = (row: unknown, id: string): boolean => isRow(row) && row.subject === "ledger" && row.role === "author" && row.kind === "direct" && row.sessionId === id

/**
 * M(id), or `undefined` when the history is unestablished. Validity (a duplicate `seq` before the key filter, a non-positive `seq`, a
 * malformed `fp` or `keyId`) has one owner, `directHistory`; once it holds, every row `isDirectAuthorOf` selects is well formed and its `seq`
 * is unique among them, whatever its key.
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
 * Contrary mark (owner ruling F1): G's fingerprint is known, the mark is under G's key, and it differs. With G's fingerprint null, or under
 * another key, no mark is contrary, so nothing is excluded by a mark and nothing is attributed. `loM` is the largest contrary `seq` at or
 * below G's `issuedHw`, `upM` the smallest above it; `lo` is `openHw` for a g >= 1 that marks cannot separate; `up` is `closeHw`.
 * The continuity baseline is never read: a later baseline never strengthens O2 retroactively.
 */
function buildWindow(generations: readonly Generation[], G: Generation, direct: readonly DirectMark[] | undefined): Window {
  if (direct === undefined) return Object.freeze({ kind: "unestablished" })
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
  const sep = separable(generations, G)
  return Object.freeze({ kind: "window", loM, upM, lo: G.g >= 1 && !sep ? G.openHw : null, up: G.closeHw, separable: sep })
}

// ---- the prepared snapshot ----------------------------------------------------------------------------------------------------------

/**
 * One Session's reference, current fingerprint and stored marks, prepared once. Opaque: only `id` and `g` (the reference's generation) show.
 * Prepare one per Session per answer snapshot, then classify any number of items against it.
 */
export type SessionSnapshot = Readonly<{ id: string; g: number }>

type State = Readonly<{
  id: string
  /** Private copies: the registry's own arrays are never shared with a caller or edited here. */
  generations: readonly Generation[]
  G: Generation
  last: Generation
  window: Window
  /** M(id) by `seq`, or undefined when the history is unestablished. `seq` is unique (validity). */
  directBySeq: ReadonlyMap<number, DirectMark> | undefined
  cur: Evidence
  /** The ADR-014 section 4 context against `cur`; undefined when `cur` is null. */
  context: AttributionContext | undefined
  /** Section 7.3's live downgrade holds for items at or below `last.openHw`. */
  downgrades: boolean
}>

const prepared = new WeakMap<object, State>()

function stateOf(snapshot: SessionSnapshot): State {
  const state = prepared.get(snapshot)
  if (state === undefined) invalid("the snapshot was not made by prepareSession")
  return state
}

/**
 * Prepares one Session's snapshot: validates the reference, takes private copies of what it keeps, computes W(G) for `reference.g`, the
 * attribution context against `cur` and the downgrade condition, and indexes the direct marks by `seq`. Cost O(marks log marks), once.
 *
 * `cur` is the fingerprint of the answer's own native read of this Session after `issue`; null (K off, an optional miss, or no fresh read at
 * all, as on O2) makes every fresh classification unestablished. `marks` is every stored row the answer read for this Session, in any order;
 * rows that are not its direct ledger author marks are ignored and the history is judged by `directHistory`.
 */
export function prepareSession(reference: Reference, cur: Evidence, marks: readonly unknown[]): SessionSnapshot {
  checkReference(reference)
  const generations = Object.freeze(reference.generations.map((gen): Generation => Object.freeze({ ...gen, fp: copyBytes(gen.fp), keyId: copyBytes(gen.keyId), cmpFp: copyBytes(gen.cmpFp), cmpKeyId: copyBytes(gen.cmpKeyId) })))
  const G = generations[reference.g]!
  const last = generations[generations.length - 1]!
  const direct = directMarks(reference.id, marks)
  const currentCopy = cur === null ? null : Object.freeze({ fp: Uint8Array.from(cur.fp), keyId: Uint8Array.from(cur.keyId) })
  const state: State = {
    id: reference.id, generations, G, last,
    window: buildWindow(generations, G, direct),
    directBySeq: direct === undefined ? undefined : new Map(direct.map((mark) => [mark.seq, mark])),
    cur: currentCopy,
    context: currentCopy === null ? undefined : attributionContext(directHistory(reference.id, currentCopy.keyId, marks), currentCopy),
    downgrades: currentCopy !== null && marksCannotSeparate(generations, last, currentCopy),
  }
  const snapshot: SessionSnapshot = Object.freeze({ id: reference.id, g: reference.g })
  prepared.set(snapshot, state)
  return snapshot
}

/** W(G) for the generation the snapshot's reference names. An unestablished history gives an empty window: O2 and O3 show nothing for it. */
export function windowOf(snapshot: SessionSnapshot): Window {
  return stateOf(snapshot).window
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

/** O2, section 7.2 steps 1 to 5 in this order, against the snapshot's reference generation. */
export function classifyUnderReference(snapshot: SessionSnapshot, item: Item): Verdict {
  const { G, window } = stateOf(snapshot)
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
 * What O3's row rule needs beyond the row and the reference. Both fields are optional and the defaults are the conservative ones, so a caller
 * that passes nothing gets the K-on rule with no refused replacement (the rule before ARS-024 at 7bb8e39).
 */
export type WitnessContext = Readonly<{
  /**
   * ADR-014 section 1's decision K for this instance (ARS-025 section 12.3: the tracking presentation is the same decision). `false` is an
   * instance with K off (user decision 7a815ba3, option A). Default `true`. Any other value is a caller bug.
   */
  tracking?: boolean
  /**
   * The request's own refused admission record of X (ARS-024 section 7.2, "Refused replacement (O3)"), or `null` / absent when there is none
   * (a positive absence, a transient failure, an incomplete read, or a record without a valid `time.created`). Only its native `time.created` is
   * read, and it is compared with G's `created`; a fuller record (`parentID`, `fork`) is accepted and the rest is never consulted. A different
   * value is a detected replacement of X that the registry never sees, because issuance takes only admitted reads.
   */
  refused?: Readonly<{ created: number }> | null
}>

/** `refused.created` is a native `time.created`: a safe non-negative integer, as the registry's own `created`. Anything else is a caller bug. */
function refusedCreated(context: WitnessContext): number | null {
  const { refused } = context
  if (refused === null || refused === undefined) return null
  if (!isRow(refused) || !isCount(refused.created)) invalid("the refused record carries no usable creation time")
  return refused.created
}

/**
 * O3: the same rules as O2 with the row's binding standing in for the mark (section 7.2). A binding never moves a row inside W(G). Bound to
 * another generation: excluded. Bound to this generation: equal when G's fingerprint is known, otherwise qualified (owner ruling F4), with or
 * without the row's own mark. The F2 exception does not apply: a witness row carries no `basis` and no mark of its own to compare.
 *
 * An UNBOUND row, in this order (the window above has already excluded every row outside W(G)):
 *  1. A refused replacement of X (`context.refused.created` differs from G's `created`): excluded, whatever the tracking state and whatever
 *     G's fingerprint, because nothing particular to G's lifetime places the row there. A bound row keeps its rule above. An equal value, or
 *     no record, changes nothing.
 *  2. G's fingerprint is known: unmarked, so qualified.
 *  3. G's fingerprint is null, `tracking` true (K on): excluded, because an unbound capture cannot inherit G by ID (owner ruling on V17b).
 *     This is also the result when `context` omits `tracking`.
 *  4. G's fingerprint is null, `tracking` false (K off, user decision 7a815ba3, option A): qualified. With K off no generation has a
 *     fingerprint, so W(G) is only its live bounds, and a witnessed row inside them is shown, never attributed and never authority for a tie.
 *     The caller sends `attribution: null` for it (`tracking: false`); this module reads no capture, no access and no handle.
 *
 * The binding rules and the finish rule (a paired finish takes its start's position, through `matchedStartSeq`) do not depend on `context`.
 */
export function classifyWitnessRow(snapshot: SessionSnapshot, row: WitnessRow, context: WitnessContext = {}): Verdict {
  const { id, G, window } = stateOf(snapshot)
  const { tracking = true } = context
  if (typeof tracking !== "boolean") invalid("tracking is not a boolean")
  const refused = refusedCreated(context)
  if (!row.eligible) return { verdict: "excluded", why: "ineligible" }
  if (window.kind !== "window") return { verdict: "excluded", why: "no-window" }
  const position: Position = row.matchedStartSeq === undefined ? row.position : { kind: "ledger", seq: row.matchedStartSeq }
  if (failedBounds(window, position).length > 0) return { verdict: "excluded", why: "outside" }
  if (row.binding !== null) {
    if (row.binding.id !== id || row.binding.g !== G.g) return { verdict: "excluded", why: "different" }
    return known(G) ? { verdict: "attributed", why: "matched" } : { verdict: "qualified", why: "uncertain" }
  }
  if (refused !== null && refused !== G.created) return { verdict: "excluded", why: "unbound" }
  return known(G) || !tracking ? { verdict: "qualified", why: "uncertain" } : { verdict: "excluded", why: "unbound" }
}

// ---- fresh classification (section 7.3) ---------------------------------------------------------------------------------------------

export type Fresh = "matched" | "different" | "unestablished"

const numericPosition = (position: Position): number | undefined => (position.kind === "ledger" ? position.seq : position.kind === "hw" ? position.hw : undefined)

/**
 * ADR-014 section 4's table against the snapshot's current fingerprint, in the order it was read after `issue` (so the ID's current generation
 * is the snapshot's last, whichever handle the request carried). Section 7.3's positional live downgrade REPLACES the table's "equal-tag live
 * generations" condition: an item matched only by fingerprint, with position <= `openHw` of the current generation, is unestablished when
 * marks cannot separate that generation from an earlier one (V7). An unestablished history stops equal from meaning matched (V16); a
 * comparable unequal mark stays different whatever the history. A snapshot prepared with `cur` null (K off, an optional miss, or no fresh
 * read as on O2) gives unestablished.
 */
export function classifyFresh(snapshot: SessionSnapshot, item: Item): Fresh {
  const { cur, context, downgrades, last } = stateOf(snapshot)
  if (cur === null || context === undefined) return "unestablished"
  const position = numericPosition(effectivePosition(item))
  const downgraded = downgrades && position !== undefined && position <= (last.openHw ?? 0)
  return classifyAttribution(cur, effectiveMark(item), context, downgraded)
}

/**
 * `recipientLifetime` (ADR-014 section 7 at d6bf809, ARS-023 B9 U3 and D27 R1-R10 at 18d1d54). The class of a reported-child mark against the
 * child's own admission, with NO position: the mark's subject is the finish row, and where that row sits against `openHw` is not an input.
 * ARS-024 section 7.3's positional downgrade replaces only section 4's author-mark condition and is never consulted here.
 *
 * - Unknown current fingerprint, an unusable or other-key mark: unestablished.
 * - Comparable and unequal: different, whatever the history and whatever the veto below.
 * - Comparable and equal: matched only when the ID's direct history is established with no conflict AND the veto does not hold; otherwise
 *   unestablished.
 * - The veto holds for a generation G with g >= 1 that is not `sep(G)` (G's own fingerprint unknown, or an earlier generation's unknown,
 *   under another key, or equal). It is read from the registry's issuance records alone, never from the fresh `cur`, and it is independent of
 *   the history, so an unestablished history or a conflict cannot lift or hide it.
 * - g = 0 and `sep(G)` keep their match.
 *
 * Whether the snapshot is this answer's own issuance of the child is the owner's (R7); nothing here can prove it.
 */
export function classifyRecipientLifetime(snapshot: SessionSnapshot, mark: unknown): Fresh {
  const { cur, context, G, generations } = stateOf(snapshot)
  // `cur` null (no fresh read) compares as unestablished inside `classifyAttribution`, for an equal and an unequal mark alike.
  const vetoed = G.g >= 1 && !separable(generations, G)
  return classifyAttribution(cur, mark, context ?? { kind: "unestablished" }, vetoed)
}

// ---- links and controls (section 9, rules 1 and 2) ----------------------------------------------------------------------------------

/**
 * Rule 1, a same-Session exact record link (`session: null`): r must be independently eligible in this answer's own journal read of the viewed
 * Session, and its fresh class against that Session's `cur` must not be different. Equal IDs alone never suffice (V26). An unestablished
 * class does not refuse the link; only the comparable unequal one does (ARS-024 conversion row for `3eb1c94e`). It never yields a control.
 */
export function sameSessionLink(snapshot: SessionSnapshot, record: Item): "link" | "withheld" {
  return record.eligible && classifyFresh(snapshot, record) !== "different" ? "link" : "withheld"
}

export type ControlWithheld =
  | "issue-not-T1-T2-T4" | "superseded" | "record-ineligible" | "no-current-fingerprint" | "not-a-ledger-record" | "no-direct-author-mark" | "not-matched"
/** `decided` carries the target's returned generation handle. It is released only after the final guard (`releaseControl`). */
export type ControlDecision =
  | Readonly<{ kind: "decided"; handle: Handle64; id: string; g: number }>
  | Readonly<{ kind: "withheld"; reason: ControlWithheld }>

/** The linked record r: eligible in this answer's own journal read, at a position, with the stored row of its `author` role (or none). */
export type ControlRecord = Readonly<{ eligible: boolean; position: Position; authorMark?: unknown }>

/**
 * A supplied mark row must be the row OF THIS RECORD: a ledger record's mark is the ledger row at its own `seq`, and a record at another kind
 * of position has no ledger row. A row from another record is a caller bug and throws, even when its fingerprint equals the right one
 * (a Q mark at seq 14 offered for the record at seq 12 must never stand in for it). Whether the row SUPPORTS a control (role, kind, naming
 * the target) is decided afterwards and only withholds.
 */
function ownMark(record: ControlRecord): Readonly<Record<string, unknown>> | undefined {
  const mark = record.authorMark
  if (mark === null || mark === undefined) return undefined
  if (!isRow(mark)) invalid("the control record's mark is not a stored row")
  if (record.position.kind === "ledger" ? mark.subject !== "ledger" || mark.subjectId !== record.position.seq : mark.subject === "ledger") invalid("the control record's mark belongs to another record")
  return mark
}

/**
 * The evidence side of a cross-Session control for target t and linked record r (rule 2). The caller has already admitted t natively in this
 * answer and run `issue` for it; `issued` is that outcome and `snapshot` is `prepareSession(registry.resolve(issued.handle), cur, marks)` for
 * the fingerprint of that same read and the stored rows the answer read for t. A snapshot is prepared once per target and serves every record
 * linked to it.
 *
 * Released only when ALL hold: `issue` gave T1, T2 or T4 (T3, T6, T7 withhold); the returned generation is still t's last; r is eligible; `cur`
 * is known; r is a ledger record whose own DIRECT AUTHOR mark naming t exists (a copied author mark, a `ref:` or `selection` mark, a Plan or
 * focus mark never counts: only the original row of role `author` and kind `direct` supports a control); and section 7.3 classifies r as
 * matched against `cur`. No previously issued handle is required (T1 creates the generation), and no earlier answer's control is ever input.
 *
 * Input consistency (section 10): marks are immutable and r's mark is a record of the same snapshot, so r's mark must be r's own row (see
 * `ownMark`), r's direct mark must be exactly the one M(t) holds at r's `seq`, and a record without one must find none there. A disagreement
 * is invalid input and throws; it is not decided on. When M(t) is unestablished it cannot be checked, and no record can classify as matched.
 */
export function decideControl(input: Readonly<{ issued: IssueOutcome; snapshot: SessionSnapshot | undefined; record: ControlRecord }>): ControlDecision {
  const { issued, snapshot, record } = input
  const mark = ownMark(record)
  if (issued.kind !== "issued") return { kind: "withheld", reason: "issue-not-T1-T2-T4" }
  if (snapshot === undefined) invalid("the snapshot is not the one issued")
  const state = stateOf(snapshot)
  if (state.generations[issued.g]?.handle !== issued.handle) invalid("the snapshot is not the one issued")
  const supported = isDirectAuthorOf(mark, state.id) ? mark : undefined
  if (state.directBySeq !== undefined && record.position.kind === "ledger") {
    const held = state.directBySeq.get(record.position.seq)
    const agrees = supported === undefined ? held === undefined : held !== undefined && compareFingerprints(held, supported) === "equal"
    if (!agrees) invalid("the control record disagrees with the marks it was read with")
  }
  if (issued.transition === "T3") return { kind: "withheld", reason: "issue-not-T1-T2-T4" }
  if (issued.g !== state.last.g) return { kind: "withheld", reason: "superseded" }
  if (!record.eligible) return { kind: "withheld", reason: "record-ineligible" }
  if (state.cur === null) return { kind: "withheld", reason: "no-current-fingerprint" }
  if (record.position.kind !== "ledger") return { kind: "withheld", reason: "not-a-ledger-record" }
  if (supported === undefined) return { kind: "withheld", reason: "no-direct-author-mark" }
  if (classifyFresh(snapshot, { eligible: true, position: record.position, mark: supported }) !== "matched") return { kind: "withheld", reason: "not-matched" }
  return { kind: "decided", handle: issued.handle, id: state.id, g: issued.g }
}

/**
 * The final supersession guard, in the same synchronous block as the release (V27b): the decided generation must still be t's last. `current`
 * is the answer's own registry's `current`; it compares the handle, never `(id, g)` across an `await` (I3).
 */
export function releaseControl(decision: ControlDecision, current: (handle: Handle64) => boolean): "released" | "withheld" {
  return decision.kind === "decided" && current(decision.handle) ? "released" : "withheld"
}
