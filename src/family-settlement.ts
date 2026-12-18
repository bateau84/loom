import type { QualifiedSession } from "./consolidated-statistics.js"

// The final snapshot of the family walk (ADR-013 rule 7 "Final snapshot", BR-012 "Who contributes", BR-013, ARS-025 section 7).
//
// The walk (`family-traversal.ts`) reads native rows and pre-checks B1 across awaits, so what it found is a CLAIM about some earlier moment.
// This module is where that claim is settled, and it settles it in exactly ONE synchronous Loom snapshot that it asks the caller to open:
//   settleFamily(plan, snapshot)  =>  snapshot(view => ...)
// Inside that one call, and nowhere else, it asks the view for B1 (`eligible`), for the lifetime qualification (`qualify`) and for the facts of
// the Sessions that survive (`facts`). Because the three answers come from one view, a Session cannot be eligible in one snapshot and be
// counted from another: the boundary that decides who contributes is the boundary the facts are read at. There is no `await` here, no
// callback that is kept, and nothing is cached: a second snapshot after awaiting is not expressible.
//
// What the caller must provide is what only it can: `snapshot` opens the synchronous Loom read (for the Store, `withOwnerSnapshots` and one
// `ledgerBoundary()`), and the view reads through it. A view that reads anywhere else defeats the guarantee, and nothing here can detect it.
//
// - Ancestry is kept. The plan lists the Sessions the walk READ in level order, each with its parent, and separately the pre-eligible Sessions it
//   left UNREAD (N_max). A read member is asked about only while its parent survives, so an ineligible Session takes its whole subtree with it and
//   nothing bridges it. A Session the walk did not produce is never asked about, so the snapshot can remove members but never add one.
// - Refusal and failure are different answers. `eligible` says "eligible" or "refused" (a decision: the Session is dropped), and a throw is a
//   genuine read failure: the whole answer is unavailable, never the members that happened to be read before it. A boolean, or anything else, is
//   not an answer and fails the read, so a swallowed failure cannot pass for a refusal.
// - A read member lost to refusal while N_max was binding makes the scope unavailable: a hidden member must not decide which visible ones count.
//   Omission is claimed only with evidence: an unread member that is eligible in this snapshot, found by asking in order until the first.
// - A known replacement at the selected Session or any surviving member is unavailable (ADR-014 section 4), and two Sessions under one qualified
//   identity are a broken qualification, not one Session counted twice.
// - Nothing is released but qualified identities and the caller's own facts. No native ID, count or reason leaves; every unavailable result is
//   the same value, and only a failed read is reported, by stage.
// - Facts are read last, for survivors only, in level order, so a result that ends unavailable has read none, and a failed fact read releases
//   no prefix. Their meaning, their budget and their tally are the caller's; this module only carries them.
// - The opener may run `inside` again (a busy retry). Each run starts from nothing, so no run inherits another's members, answers or facts.

/** B1 for one Session in this snapshot. */
export type Eligibility = "eligible" | "refused"

/** What the lifetime check says of one Session: its identity qualified by generation (never the bare ID), or that it has a known replacement. */
export type LifetimeVerdict =
  | Readonly<{ kind: "qualified"; session: QualifiedSession }>
  | Readonly<{ kind: "known-replacement" }>

/**
 * Everything the final decision reads, each answer from THE snapshot this view was made for. A throw from any of them is a genuine read
 * failure. `eligible` answers a decision, `qualify` is asked only of an eligible Session, and `facts` only of a Session that is going to be counted.
 */
export type SnapshotView<Facts> = Readonly<{
  eligible(id: string): Eligibility
  qualify(id: string): LifetimeVerdict
  facts(id: string): Facts
}>

/** Opens ONE synchronous snapshot, runs `inside` in it and returns its result. It must not await, and it may retry `inside` from scratch. */
export type Snapshot<Facts> = <Result>(inside: (view: SnapshotView<Facts>) => Result) => Result

/** What the walk found, in the order it found it. Owner-internal: it holds native IDs and is never released. */
export type FamilyPlan = Readonly<{
  selected: string
  /** The descendants whose family was read, in level order; `parent` is the selected Session or an earlier member. */
  read: readonly Readonly<{ id: string; parent: string }>[]
  /** Pre-eligible descendants that were discovered and not read (N_max), in the order they would have been read. */
  unread: readonly string[]
}>

/** A Session to count: its qualified identity and the caller's facts for it, read in the final snapshot. */
export type SettledSession<Facts> = Readonly<{ session: QualifiedSession; facts: Facts }>

export type FamilySettlement<Facts> =
  /** Nothing is released, whatever the cause. The same value for every cause. */
  | Readonly<{ status: "unavailable" }>
  | Readonly<{
      status: "settled"
      selected: SettledSession<Facts>
      /** The contributors, in level order, each once, all eligible in the same snapshot as every ancestor. */
      descendants: readonly SettledSession<Facts>[]
      /** Positive evidence that an eligible descendant was left unread (N_max). Never true without it. */
      more_eligible_unread: boolean
    }>

export const UNAVAILABLE: Readonly<{ status: "unavailable" }> = Object.freeze({ status: "unavailable" })

export type Stage = "family" | "placement" | "eligibility" | "lifetime" | "facts" | "snapshot"
/** The walk stops: unavailable. `stage` is set only for a failed read, which is reported; a limit or a refusal is a decision and is not. */
export class Withheld extends Error {
  constructor(readonly stage?: Stage) { super("Family traversal withheld") }
}
/** A fixed message naming only the stage: no identity, count, path or native text. */
export const reportWithheld = (error: Withheld, report: (message: string) => void) => {
  if (error.stage) report(`Family traversal read failed (${error.stage})`)
}

/** A caller that breaks the snapshot contract. A defect, so it is thrown, never turned into an unavailable answer. */
class SnapshotMisuse extends TypeError {}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value)
const isThenable = (value: unknown) => (typeof value === "object" || typeof value === "function") && value !== null && typeof (value as { then?: unknown }).then === "function"

/**
 * Settles `plan` in one snapshot. Returns a value for every outcome the data can cause; throws only a contract breach (a snapshot that is
 * not synchronous). Reads nothing outside `snapshot`, keeps nothing, and does not mutate the plan.
 */
export function settleFamily<Facts>(plan: FamilyPlan, snapshot: Snapshot<Facts>, report: (message: string) => void): FamilySettlement<Facts> {
  try {
    const settled = snapshot<FamilySettlement<Facts>>(view => {
      try {
        return settleInside(plan, view)
      } catch (error) {
        if (!(error instanceof Withheld)) throw error
        reportWithheld(error, report)
        return UNAVAILABLE
      }
    })
    if (isThenable(settled)) throw new SnapshotMisuse("A family snapshot is synchronous")
    return settled
  } catch (error) {
    if (error instanceof SnapshotMisuse) throw error
    // The Loom read itself failed (it could not be opened, or ended in error): unknown, never an answer from what was read before it.
    reportWithheld(new Withheld("snapshot"), report)
    return UNAVAILABLE
  }
}

function settleInside<Facts>(plan: FamilyPlan, view: SnapshotView<Facts>): FamilySettlement<Facts> {
  /** One call into the view. A throw is a failed read, never a refusal. */
  const read = <T>(stage: Stage, call: () => T): T => {
    try {
      const value = call()
      if (isThenable(value)) throw new SnapshotMisuse("A family snapshot answers synchronously")
      return value
    } catch (error) {
      throw error instanceof SnapshotMisuse ? error : new Withheld(stage)
    }
  }
  const eligible = (id: string): boolean => {
    const verdict: unknown = read("eligibility", () => view.eligible(id))
    if (verdict === "eligible") return true
    if (verdict === "refused") return false
    throw new Withheld("eligibility") // Not a decision: it cannot be told from a swallowed failure.
  }
  const keys = new Set<string>()
  const qualify = (id: string): QualifiedSession => {
    const verdict: unknown = read("lifetime", () => view.qualify(id))
    if (isObject(verdict) && verdict.kind === "known-replacement") throw new Withheld()
    // Two Sessions under one identity would be counted as one: the qualification is broken, so nothing may rest on it.
    if (!isObject(verdict) || verdict.kind !== "qualified" || typeof verdict.session !== "string" || verdict.session === "" || keys.has(verdict.session))
      throw new Withheld("lifetime")
    keys.add(verdict.session)
    return verdict.session as QualifiedSession
  }

  if (!eligible(plan.selected)) throw new Withheld()
  const selected = qualify(plan.selected)
  const alive = new Set<string>([plan.selected])
  const counted: Array<{ id: string; session: QualifiedSession }> = []
  let lost = false
  for (const member of plan.read) {
    // A member under a Session that is gone is not asked about: nothing bridges an ineligible link.
    if (!alive.has(member.parent) || !eligible(member.id)) { lost = true; continue }
    counted.push({ id: member.id, session: qualify(member.id) })
    alive.add(member.id)
  }
  const bounded = plan.unread.length > 0
  // A read member lost while N_max was binding consumed a place an unread member would have had.
  if (bounded && lost) throw new Withheld()
  let more_eligible_unread = false
  if (bounded) for (const id of plan.unread) if (eligible(id)) { more_eligible_unread = true; break }

  const withFacts = (id: string, session: QualifiedSession): SettledSession<Facts> => Object.freeze({ session, facts: read("facts", () => view.facts(id)) })
  const selectedSession = withFacts(plan.selected, selected)
  const descendants = counted.map(member => withFacts(member.id, member.session))
  return Object.freeze({ status: "settled" as const, selected: selectedSession, descendants: Object.freeze(descendants), more_eligible_unread })
}
