import { settleFamily, UNAVAILABLE, Withheld, reportWithheld, type FamilyPlan, type FamilySettlement, type Snapshot, type Stage } from "./family-settlement.js"
import { FAMILY_CHILD_LIMIT, type FamilyRead } from "./native-family-inventory.js"
import type { PlacementCheck } from "./session-catalog.js"

// The owner-side walk behind inclusive statistics (ADR-013 rule 7 "Walk and bounds", BR-012 "Who contributes" and "Family A limits").
//
// It finds WHICH Sessions may contribute, across awaits, and nothing else: it reads no fact, tallies nothing and issues no handle. What it
// reads is injected, each behind its own interface:
//   family      the reviewed native family read (`NativeFamilyInventory.family`): the whole family of one Session in ONE read, path-checked;
//   eligibility placement (ADR-011), and B1 as a PRE-check, one call per level.
// What it found is a claim about earlier moments, so it decides nothing final. The result is a single-use `walk` whose `settle` takes the one
// synchronous Loom snapshot the caller opens and settles everything in it (`family-settlement.ts`): final B1, lifetime qualification and
// the facts, all from that one boundary. The walk releases no native ID, count or record: those stay in the walk, and the settlement
// carries only qualified identities and the caller's own facts.
//
// The walk is exactly the ADR's:
// - Level order from the selected Session S. Within a level, order is (`time.created`, ID), used only to order. Each node is read with F;
//   its children pass the path check (in F), then placement, in the one call made after that F; the children that remain are pre-checked
//   for B1 by ONE call per level. Only pre-eligible children continue, so an ineligible branch is never read and never bridged. The
//   pre-check only chooses what to read: the final snapshot can remove a member but never add one.
// - A second arrival at an ID (a cycle, or one ID under two parents) makes the descendant scope unavailable (K9). Only an arrival that is
//   eligible this far counts: a refused or ineligible row never decides availability, and so cannot be probed through it.
// - Raw bounds: F over C = 2,000 at any node reached, or more than R_max = 20,000 raw rows read in the walk. Equality triggers neither.
//   Both give the unavailable result and never a prefix. The raw counts are used here and never leave: no result, report or error carries
//   one, and the unavailable result is the same bytes whatever made it unavailable.
// - Eligible bound: N_max = 500 descendants read (F called on them). The plan keeps the read members with their parents, and the
//   pre-eligible members left unread apart from them, so the snapshot can claim an omission only with evidence: an unread member that is
//   eligible in the final snapshot. Exactly N_max with nothing left is no omission.
//
// "Unavailable" is one value with no members, no count and no reason. A failed read (a thrown error, a malformed answer, an unavailable
// placement snapshot) is unavailable too, never a smaller family; it is reported once with a fixed message that names only the stage.
// Cancellation is not a failure: the query's own abort is thrown, no further read starts, and nothing is returned, at the walk and again
// at settlement. A read already in flight is not interrupted (the reviewed reads take no per-query signal); its answer is discarded.

/** R_max (BR-012 at ed95113b): more raw immediate child rows than this across one walk make the combined answer unavailable. Equality does not. */
export const TRAVERSAL_ROW_LIMIT = 20_000
/** N_max (ADR-013 rule 7, proposed; S-W may adjust): descendants read in one walk. */
export const TRAVERSAL_MEMBER_LIMIT = 500

/** ADR-011 placement and the B1 pre-check. Either may answer synchronously (the Store) or not; a throw is a failed read. */
export type TraversalEligibility = Readonly<{
  /** Placement of the records ONE family read admitted, taken after that read (`PlacementCheck`, snapshots of at most 50 IDs). Unavailable is never "fewer". */
  place: PlacementCheck
  /**
   * B1 for the children one level discovered, in one call: the IDs that are eligible now. Only the IDs asked about can be returned. This is a
   * pre-check across awaits and decides only what is read; the decision that counts is made in the final snapshot (`settle`).
   */
  preCheck(ids: readonly string[]): ReadonlySet<string> | Promise<ReadonlySet<string>>
}>

export type TraversalRequest = Readonly<{
  /** The selected Session, already admitted by the caller. */
  selected: string
  family(parentID: string): Promise<FamilyRead>
  eligibility: TraversalEligibility
  /** This query's own signal. */
  signal: AbortSignal
  /** Receives a fixed message naming a stage only, never an ID, path, count or native text. */
  report(message: string): void
}>

export type FamilyWalk =
  /** Nothing of any descendant is released, whatever the cause. Equal bytes for every cause. */
  | Readonly<{ status: "unavailable" }>
  | Readonly<{
      status: "walked"
      /**
       * Settles the walk in the ONE synchronous snapshot `snapshot` opens, and returns the contributors with their facts from it. Single use: a
       * second call, which could only be a second snapshot, throws. Throws the query's abort if it ended, before the snapshot and after it
       * (nothing is released), and a TypeError for a snapshot that is not synchronous. Every other outcome is a value.
       */
      settle<Facts>(snapshot: Snapshot<Facts>): FamilySettlement<Facts>
    }>

/** A node the walk will read, or a discovered child: `parent` is null for the selected Session. */
type Node = Readonly<{ id: string; created: number; parent: string | null }>

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value)
const isCount = (value: unknown, least: number): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= least
const byCreation = (a: Node, b: Node) => a.created - b.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** The family answer exactly as the reviewed read promises it; anything else is a failed read, not a shorter family. */
function checkedFamily(value: unknown): FamilyRead {
  if (!isObject(value)) throw new TypeError("family read is not an object")
  if (value.kind === "over-limit") {
    if (!isCount(value.raw, FAMILY_CHILD_LIMIT + 1)) throw new TypeError("over-limit read has no raw count")
    return value as FamilyRead
  }
  if (value.kind !== "family" || !Array.isArray(value.children) || !isCount(value.raw, value.children.length) || value.raw > FAMILY_CHILD_LIMIT)
    throw new TypeError("family read is not a family")
  for (const child of value.children as unknown[]) {
    if (!isObject(child) || typeof child.id !== "string" || child.id === "" || !isCount(child.created, 0) || !isObject(child.record))
      throw new TypeError("family read holds a malformed member")
  }
  return value as FamilyRead
}

/**
 * Walks the family of `request.selected`. Nothing is kept between calls and the arguments are never mutated, so two walks (two queries)
 * are independent. Rejects only with the query's abort, or with a TypeError when no Session was named; every other outcome is a value.
 */
export async function traverseFamily(request: TraversalRequest): Promise<FamilyWalk> {
  if (typeof request.selected !== "string" || request.selected === "") throw new TypeError("A family traversal starts at a Session ID")
  request.signal.throwIfAborted()
  try {
    const plan = await walk(request)
    let spent = false
    return Object.freeze({
      status: "walked" as const,
      settle<Facts>(snapshot: Snapshot<Facts>): FamilySettlement<Facts> {
        if (spent) throw new TypeError("A family walk is settled once: a second settlement would be a second snapshot")
        spent = true
        request.signal.throwIfAborted()
        const settlement = settleFamily(plan, snapshot, request.report)
        request.signal.throwIfAborted() // The query ended while the snapshot ran: nothing of it is released.
        return settlement
      },
    })
  } catch (error) {
    if (!(error instanceof Withheld)) throw error
    reportWithheld(error, request.report)
    return UNAVAILABLE
  }
}

async function walk(request: TraversalRequest): Promise<FamilyPlan> {
  const { selected, signal, eligibility } = request

  /** One call into an injected read. Its throw is a failed read, unless the query ended: that is the query's own abort. */
  async function dependency<T>(stage: Stage, read: () => T | Promise<T>): Promise<T> {
    signal.throwIfAborted()
    try {
      const value = await read()
      signal.throwIfAborted()
      return value
    } catch (error) {
      signal.throwIfAborted()
      throw error instanceof Withheld ? error : new Withheld(stage)
    }
  }

  /** The IDs of `asked` that `decided` admits. An answer that cannot be read as a set fails the read; an ID nobody asked about is ignored. */
  const admittedOf = (decided: unknown, asked: readonly string[]): Set<string> => {
    if (!isObject(decided) || typeof decided.has !== "function") throw new TypeError("eligibility answer is not a set")
    const has = decided.has as (id: string) => unknown
    return new Set(asked.filter(id => has.call(decided, id) === true))
  }

  const seen = new Set<string>([selected])
  const read: Array<{ id: string; parent: string }> = []
  let unread: Node[] = []
  let level: Node[] = [{ id: selected, created: 0, parent: null }]
  let rows = 0

  while (level.length > 0) {
    const found: Node[] = []
    let next = 0
    for (; next < level.length; next++) {
      const node = level[next]!
      // N_max counts descendants read; S is read without counting.
      if (node.parent !== null) {
        if (read.length === TRAVERSAL_MEMBER_LIMIT) break
        read.push({ id: node.id, parent: node.parent })
      }
      const family = await dependency("family", async () => checkedFamily(await request.family(node.id)))
      // Family A: over the limit is unavailable at any node reached; the raw rows read are summed and only ever compared (R_max).
      if (family.kind === "over-limit") throw new Withheld()
      rows += family.raw
      if (rows > TRAVERSAL_ROW_LIMIT) throw new Withheld()
      const placed = await dependency("placement", () => {
        const verdict: unknown = eligibility.place(family.children.map(child => child.record))
        if (!isObject(verdict) || typeof verdict.available !== "boolean") throw new TypeError("placement answer is malformed")
        // An unavailable snapshot is unknown, never a smaller family; the placement source has reported its own reason.
        if (!verdict.available) throw new Withheld()
        return admittedOf(verdict.admitted, family.children.map(child => child.id))
      })
      for (const child of family.children) {
        if (placed.has(child.id)) found.push({ id: child.id, created: child.created, parent: node.id })
      }
    }
    const rest = level.slice(next)

    // B1 for everything this level discovered, in one call. Only a pre-eligible arrival can continue, and only it can be a second arrival.
    const asked = [...new Set(found.map(child => child.id))]
    const pre = asked.length === 0 ? new Set<string>() : await dependency("eligibility", async () => admittedOf(await eligibility.preCheck(asked), asked))
    const arrivals = found.filter(child => pre.has(child.id))
    for (const arrival of arrivals) {
      if (seen.has(arrival.id)) throw new Withheld() // K9: a second arrival at an ID, including S itself.
      seen.add(arrival.id)
    }
    arrivals.sort(byCreation)

    if (rest.length > 0) { unread = [...rest, ...arrivals]; break } // N_max was binding: these members exist and were not read.
    level = arrivals
  }

  return { selected, read, unread: unread.map(node => node.id) }
}
