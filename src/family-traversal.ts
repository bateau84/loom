import type { QualifiedSession } from "./consolidated-statistics.js"
import { FAMILY_CHILD_LIMIT, type FamilyRead } from "./native-family-inventory.js"
import type { PlacementCheck } from "./session-catalog.js"

// The owner-side walk behind inclusive statistics (ADR-013 rule 7 "Walk and bounds", BR-012 "Who contributes" and "Family A limits").
//
// It decides WHICH Sessions contribute, and nothing else: it reads no fact, tallies nothing and issues no handle. What it reads and how
// it is told eligible are injected, each behind its own interface, so that none of them can stand in for another:
//   family      the reviewed native family read (`NativeFamilyInventory.family`): the whole family of one Session in ONE read, path-checked;
//   eligibility placement (ADR-011), B1 pre-checks (one call per level) and the one final B1 decision;
//   qualify     lifetime qualification (BR-013, ADR-014 section 4): the Session's qualified identity, or a known replacement.
// The result is for the owner that asked: it holds native IDs and qualified identities, never a response, and nothing here is serialized.
//
// The walk is exactly the ADR's:
// - Level order from the selected Session S. Within a level, order is (`time.created`, ID), used only to order. Each node is read with F;
//   its children pass the path check (in F), then placement, in the one call made after that F; the children that remain are pre-checked
//   for B1 by ONE call per level. Only pre-eligible children continue, so an ineligible branch is never read and never bridged.
// - A second arrival at an ID (a cycle, or one ID under two parents) makes the descendant scope unavailable (K9). Only an arrival that is
//   eligible this far counts: a refused or ineligible row never decides availability, and so cannot be probed through it.
// - Raw bounds: F over C = 2,000 at any node reached, or more than R_max = 20,000 raw rows read in the walk. Equality triggers neither.
//   Both give the unavailable result and never a prefix. The raw counts are used here and never leave: no result, report or error carries
//   one, and the unavailable result is the same bytes whatever made it unavailable.
// - Eligible bound: N_max = 500 descendants read (F called on them). An omission is claimed only with evidence: at least one pre-eligible
//   member was left unread and is eligible in the final snapshot. Exactly N_max with nothing left is no omission.
// - One authoritative final boundary: after the walk, `eligibility.final` is called ONCE with the selected Session and every member the
//   walk produced, read or unread. It must be bound by the caller to the boundary it reads the members' facts at, so eligibility and facts
//   share one snapshot. Only IDs the walk itself produced can be admitted by it. A member that is ineligible now is dropped with its whole
//   subtree, and if the N_max bound was binding that dropped a read member, the scope is unavailable: a hidden member must not change
//   which visible members were counted.
// - A known replacement at S or at any node the walk passes through makes the descendant join unsupported (ADR-014 section 4): unavailable.
//   A Session whose history is merely unestablished is not a known replacement; its figures are qualified by the tally, not withheld here.
//
// "Unavailable" is one value with no members, no count and no reason. A failed read (a thrown error, a malformed answer, an unavailable
// placement snapshot) is unavailable too, never a smaller family; it is reported once with a fixed message that names only the stage.
// Cancellation is not a failure: the query's own abort is thrown, no further read starts, and nothing is returned. A read already in
// flight is not interrupted (the reviewed reads take no per-query signal); its answer is discarded.

/** R_max (BR-012 at ed95113b): more raw immediate child rows than this across one walk make the combined answer unavailable. Equality does not. */
export const TRAVERSAL_ROW_LIMIT = 20_000
/** N_max (ADR-013 rule 7, proposed; S-W may adjust): descendants read in one walk. */
export const TRAVERSAL_MEMBER_LIMIT = 500

/** ADR-011 placement, B1 and the final decision. Each may answer synchronously (the Store) or not; a throw is a failed read. */
export type TraversalEligibility = Readonly<{
  /** Placement of the records ONE family read admitted, taken after that read (`PlacementCheck`, snapshots of at most 50 IDs). Unavailable is never "fewer". */
  place: PlacementCheck
  /** B1 for the children one level discovered, in one call: the IDs eligible now. Only the IDs asked about can be returned. */
  preCheck(ids: readonly string[]): ReadonlySet<string> | Promise<ReadonlySet<string>>
  /** B1 decided again for S and every member, in the snapshot the caller reads their facts at. Called once per walk. */
  final(ids: readonly string[]): ReadonlySet<string> | Promise<ReadonlySet<string>>
}>

/** What the caller's lifetime check says of one Session: its identity qualified by generation (never the bare ID), or that it has a known replacement. */
export type LifetimeVerdict =
  | Readonly<{ kind: "qualified"; session: QualifiedSession }>
  | Readonly<{ kind: "known-replacement" }>

export type TraversalRequest = Readonly<{
  /** The selected Session, already admitted by the caller. */
  selected: string
  family(parentID: string): Promise<FamilyRead>
  eligibility: TraversalEligibility
  qualify(id: string): LifetimeVerdict | Promise<LifetimeVerdict>
  /** This query's own signal. */
  signal: AbortSignal
  /** Receives a fixed message naming a stage only, never an ID, path, count or native text. */
  report(message: string): void
}>

/** A descendant the walk read, eligible in the final snapshot together with every ancestor. */
export type TraversedMember = Readonly<{ id: string; session: QualifiedSession }>

export type FamilyTraversal =
  /** Nothing of any descendant is released, whatever the cause. Equal bytes for every cause. */
  | Readonly<{ status: "unavailable" }>
  | Readonly<{
      status: "supplied"
      /** The selected Session's qualified identity. */
      selected: QualifiedSession
      /** The contributors to count, in level order, each once. With `selected`, the whole of what the tally may count. */
      descendants: readonly TraversedMember[]
      /** Positive evidence that an eligible descendant was left unread (N_max). Never true without it. */
      more_eligible_unread: boolean
    }>

const UNAVAILABLE: FamilyTraversal = Object.freeze({ status: "unavailable" })

type Stage = "family" | "placement" | "eligibility" | "lifetime"
/** The walk stops: unavailable. `stage` is set only for a failed read, which is reported; a limit or a refusal is not. */
class Withheld extends Error {
  constructor(readonly stage?: Stage) { super("Family traversal withheld") }
}

/** A node the walk will read, or a discovered child: `parent` is null for the selected Session. */
type Node = Readonly<{ id: string; created: number; parent: string | null }>
type Read = Readonly<{ id: string; parent: string; session: QualifiedSession }>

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
export async function traverseFamily(request: TraversalRequest): Promise<FamilyTraversal> {
  if (typeof request.selected !== "string" || request.selected === "") throw new TypeError("A family traversal starts at a Session ID")
  request.signal.throwIfAborted()
  try {
    return await walk(request)
  } catch (error) {
    if (!(error instanceof Withheld)) throw error
    if (error.stage) request.report(`Family traversal read failed (${error.stage})`)
    return UNAVAILABLE
  }
}

async function walk(request: TraversalRequest): Promise<FamilyTraversal> {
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

  const keys = new Set<QualifiedSession>()
  /** The lifetime check of one Session the walk passes through. A known replacement makes the join through it unsupported. */
  async function qualified(id: string): Promise<QualifiedSession> {
    const verdict: unknown = await dependency("lifetime", () => request.qualify(id))
    if (isObject(verdict) && verdict.kind === "known-replacement") throw new Withheld()
    // Two Sessions under one identity would be counted as one: the lifetime check is broken, so nothing may rest on it.
    if (!isObject(verdict) || verdict.kind !== "qualified" || typeof verdict.session !== "string" || verdict.session === "" || keys.has(verdict.session as QualifiedSession))
      throw new Withheld("lifetime")
    keys.add(verdict.session as QualifiedSession)
    return verdict.session as QualifiedSession
  }

  const selectedSession = await qualified(selected)
  const seen = new Set<string>([selected])
  const read: Read[] = []
  let unread: Node[] = []
  let level: Node[] = [{ id: selected, created: 0, parent: null }]
  let rows = 0

  while (level.length > 0) {
    const found: Node[] = []
    let next = 0
    for (; next < level.length; next++) {
      const node = level[next]!
      if (node.parent !== null) {
        // N_max counts descendants read; S is read without counting.
        if (read.length === TRAVERSAL_MEMBER_LIMIT) break
        read.push({ id: node.id, parent: node.parent, session: await qualified(node.id) })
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

  // The one final decision, over exactly what this walk produced.
  const produced = [selected, ...read.map(member => member.id), ...unread.map(member => member.id)]
  const decided = await dependency("eligibility", async () => admittedOf(await eligibility.final(produced), produced))
  if (!decided.has(selected)) throw new Withheld()

  // An ineligible member takes its whole subtree with it, so no ineligible link is bridged. `read` is in level order: a parent precedes its children.
  const alive = new Set<string>([selected])
  const descendants: TraversedMember[] = []
  for (const member of read) {
    if (!decided.has(member.id) || !alive.has(member.parent)) continue
    alive.add(member.id)
    descendants.push(Object.freeze({ id: member.id, session: member.session }))
  }
  const bounded = unread.length > 0
  // A read member lost to the final snapshot while N_max was binding consumed a place that an unread member would have had.
  if (bounded && descendants.length !== read.length) throw new Withheld()

  return Object.freeze({
    status: "supplied" as const,
    selected: selectedSession,
    descendants: Object.freeze(descendants),
    more_eligible_unread: bounded && unread.some(member => decided.has(member.id)),
  })
}
