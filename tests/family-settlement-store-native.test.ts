import { Database } from "bun:sqlite"
import { afterEach, describe, expect, test } from "bun:test"
import { consolidateStatistics, type Contributor, type EligibleFact, type QualifiedSession } from "../src/consolidated-statistics.js"
import type { Eligibility, FamilySettlement, LifetimeVerdict, Snapshot, SnapshotView } from "../src/family-settlement.js"
import { traverseFamily, type FamilyWalk } from "../src/family-traversal.js"
import { RetainedJournal, type JournalFact, type JournalPosition } from "../src/retained-journal.js"
import { withOwnerSnapshots } from "../src/semantic-reader.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store } from "../src/store.js"
import type { NativeRow } from "./helpers/fake-native-inventory.js"
import { familyHost } from "./helpers/family-host.js"
import { admitAllPlacement } from "./helpers/placement.js"
import { actor, at, iso, ledgerFile } from "./helpers/retained-owner.js"

// ADR-013 rule 7 "Final snapshot" and BR-012 "Compute totals and breakdowns against one consistent read of eligible recorded facts", over a REAL Loom
// Store: a ledger file, the real Store and RetainedJournal, real eligibility (the journal's row bound) and real facts, read through the owner's own
// synchronous snapshot (`withOwnerSnapshots`). Only the native host is faked. A SECOND connection to the same ledger commits while the owner's
// snapshot is open or between its walk and its settlement, which is how "eligibility at the final snapshot" is told from "after it".
//
// Everything below the line "the test-owned predicate" is the test's own: how this Store's journal answers "eligible", "refused" and "failed".
// Production's `RetainedJournal.eligible` answers a boolean and swallows every error, so it cannot back `SnapshotView.eligible` (see the last test).

const BOUND = 4 // The journal's row bound: a Session with more recorded facts than this is refused (ADR-007 B1).
const opened: Array<() => void> = []
afterEach(() => { while (opened.length) opened.pop()!() })

/** A ledger file, the owner's connection with its Store and journal, and a second writer's connection to the same file. */
function ledger() {
  const f = ledgerFile()
  const db = new Database(f.file), owner = sqliteConnection(db)
  const store = new Store(owner)
  const journal = new RetainedJournal(store, owner, { rows: BOUND, page: 50 })
  const writerDb = new Database(f.file)
  const writer = new Store(sqliteConnection(writerDb))
  opened.push(() => { writerDb.close(true); db.close(true); f.done() })
  let time = 0
  /** `count` skill-load receipts for `session`, committed by `by` (the owner, or the second connection). */
  const load = (session: string, count = 1, by: Store = store) => { for (let i = 0; i < count; i++) at(iso(time += 1), () => by.observe(actor(session, "worker"), undefined, { phase: "skill-load-result", skill_id: "review" })) }
  return { db, owner, store, journal, writer, load }
}
type Ledger = ReturnType<typeof ledger>

// ---- the test-owned predicate: how this Store answers B1 ---------------------------------------------------------------------------------------

/**
 * B1 for one Session at `boundary`, as three answers. The journal says "unavailable: limit" when the Session has more facts than the bound: that is a
 * REFUSAL. Any other reason (the classification is not admitted for this schema, an unreadable row, a read error) means the Store could not decide: a
 * genuine failure, which is thrown, never read as a refusal.
 */
function decide(l: Ledger, id: string, boundary: number): Eligibility {
  const page = l.journal.page({ session_id: id, boundary, limit: 1 })
  if (page.status === "available") return "eligible"
  if (page.reason === "limit") return "refused"
  throw new Error(`journal could not decide (${page.reason})`)
}

/** One Session's facts at `boundary`, as the tally's eligible facts (all pages). The tally's own budget and meaning are not applied here. */
function factsAt(l: Ledger, id: string, boundary: number): EligibleFact[] {
  const out: EligibleFact[] = []
  for (let after: JournalPosition | null = null, guard = 0; guard < 100; guard++) {
    const page = l.journal.page({ session_id: id, boundary, limit: 50, ...(after ? { after } : {}) })
    if (page.status !== "available") throw new Error(`journal could not be read (${page.reason})`)
    out.push(...page.facts.map(eligibleFact))
    if (!page.next_after) return out
    after = page.next_after
  }
  throw new Error("the journal did not end")
}
function eligibleFact(fact: JournalFact): EligibleFact {
  if (fact.kind === "skill-loaded") return { id: fact.record_id, agent: fact.agent, attribution: "attributed", kind: "skill-loaded", skill: String(fact.fields.skill), action_id: null, node_id: null, action_title: null, registered_content_present: null }
  return { id: fact.record_id, agent: fact.agent, attribution: "attributed", kind: "other" }
}

/** What the owner does for a family answer: ONE synchronous Loom snapshot, one boundary, and a view that reads only through it. */
function owner(l: Ledger, options: { replaced?: ReadonlySet<string>; during?: (event: "eligible" | "facts", id: string) => void } = {}) {
  const boundaries: number[] = [], eligibleAsked: string[] = [], factsAsked: string[] = []
  const opaque = new Map<string, string>()
  const viewAt = (boundary: number): SnapshotView<EligibleFact[]> => {
    boundaries.push(boundary)
    return {
      eligible: id => { eligibleAsked.push(id); options.during?.("eligible", id); return decide(l, id, boundary) },
      qualify: (id): LifetimeVerdict => {
        if (options.replaced?.has(id)) return { kind: "known-replacement" }
        if (!opaque.has(id)) opaque.set(id, `q${opaque.size + 1}`) // The qualified identity is opaque: it is not the native ID.
        return { kind: "qualified", session: opaque.get(id) as QualifiedSession }
      },
      facts: id => { factsAsked.push(id); options.during?.("facts", id); return factsAt(l, id, boundary) },
    }
  }
  const snapshot: Snapshot<EligibleFact[]> = inside => withOwnerSnapshots([l.owner], () => inside(viewAt(l.journal.ledgerBoundary())))
  return { snapshot, viewAt, boundaries, eligibleAsked, factsAsked, reports: [] as string[] }
}

/** The walk's own reads, over the same Store: the B1 PRE-check is taken in its own snapshot at its own, earlier, boundary. */
async function walk(l: Ledger, rows: NativeRow[], o: ReturnType<typeof owner>, selected = "ses_root"): Promise<FamilyWalk> {
  const host = familyHost(rows)
  return traverseFamily({
    selected,
    family: parent => host.inventory.family(parent),
    eligibility: {
      place: admitAllPlacement,
      preCheck: ids => withOwnerSnapshots([l.owner], () => {
        const boundary = l.journal.ledgerBoundary()
        return new Set(ids.filter(id => decide(l, id, boundary) === "eligible"))
      }),
    },
    signal: new AbortController().signal,
    report: message => o.reports.push(message),
  })
}
function settled(walkResult: FamilyWalk, o: ReturnType<typeof owner>): FamilySettlement<EligibleFact[]> {
  if (walkResult.status !== "walked") throw new Error("expected a walk")
  return walkResult.settle(o.snapshot)
}
const answer = (result: FamilySettlement<EligibleFact[]>) => { if (result.status !== "settled") throw new Error("expected a settled family, got " + result.status); return result }

/** root -> a, b; b -> b1. One recorded load each, two for the root and b. */
const FAMILY_ROWS: NativeRow[] = [{ id: "ses_root" }, { id: "ses_a", parentID: "ses_root", created: 10 }, { id: "ses_b", parentID: "ses_root", created: 20 }, { id: "ses_b1", parentID: "ses_b", created: 30 }]
function seeded(l: Ledger) { l.load("ses_root", 2); l.load("ses_a", 1); l.load("ses_b", 2); l.load("ses_b1", 1) }
const UNAVAILABLE = '{"status":"unavailable"}'

describe("the final snapshot over a real Loom Store", () => {
  test("contributors and their facts come from one boundary, and the tally counts exactly what the Store holds at it", async () => {
    const l = ledger()
    seeded(l)
    const o = owner(l)
    const result = answer(settled(await walk(l, FAMILY_ROWS, o), o))
    expect(result.descendants).toHaveLength(3)
    expect(result.more_eligible_unread).toBe(false)
    expect(new Set(o.boundaries).size).toBe(1) // one snapshot, one boundary, for the decision AND every fact
    expect(o.boundaries).toHaveLength(1)
    expect(o.factsAsked).toEqual(["ses_root", "ses_a", "ses_b", "ses_b1"])
    const contributor = (s: { session: QualifiedSession; facts: EligibleFact[] }): Contributor => ({ session: s.session, facts: s.facts })
    const tally = consolidateStatistics({
      selected: contributor(result.selected), budget: 1_000, tracking: false,
      descendants: { status: "supplied", contributors: result.descendants.map(contributor), more_eligible_unread: result.more_eligible_unread },
    })
    expect(tally.status === "subtotal" && tally.counted_sessions).toBe(4)
    const tools = tally.status === "subtotal" ? tally.figures.tools : undefined
    expect(tools).toMatchObject({ state: "counted", recorded: { skill_loads: 6 } }) // 2 + 1 + 2 + 1, each fact once; tracking is off, so one `recorded` partition holds them all
  })

  test("more than 50 members: every one is decided and read at the single boundary", async () => {
    const l = ledger()
    const rows: NativeRow[] = [{ id: "ses_root" }, ...Array.from({ length: 60 }, (_, i): NativeRow => ({ id: `ses_k${String(i).padStart(2, "0")}`, parentID: "ses_root", created: i }))]
    l.load("ses_root", 1)
    for (const row of rows.slice(1)) l.load(row.id, 1)
    const o = owner(l)
    const result = answer(settled(await walk(l, rows, o), o))
    expect(result.descendants).toHaveLength(60)
    expect(result.descendants.every(member => member.facts.length === 1)).toBe(true)
    expect(o.boundaries).toHaveLength(1)
    expect(o.eligibleAsked).toHaveLength(61)
    expect(o.factsAsked).toHaveLength(61)
  })

  test("eligibility is decided at the final snapshot: a Session that was eligible when walked and is refused by then is dropped with its subtree", async () => {
    const l = ledger()
    seeded(l)
    const o = owner(l)
    const walked = await walk(l, FAMILY_ROWS, o) // the pre-check saw `ses_b` eligible (2 facts, bound 4)
    l.load("ses_b", 3, l.writer) // another connection commits before the final snapshot: 5 facts, over the bound
    const result = answer(settled(walked, o))
    expect(result.descendants.map(member => member.facts.length)).toEqual([1]) // only `ses_a`
    expect(o.eligibleAsked).toEqual(["ses_root", "ses_a", "ses_b"]) // `ses_b1` is below a refused member and is never asked about
    expect(o.factsAsked).toEqual(["ses_root", "ses_a"]) // no fact of a dropped member, nor of its subtree, is read
    expect(o.reports).toEqual([]) // a refusal is a decision, not a failure
  })

  test("a commit after the final snapshot opened changes nothing in it: contributors and facts stay at the boundary, and only a new walk sees the change", async () => {
    const l = ledger()
    seeded(l)
    let committed = false
    const o = owner(l, { during: (event, id) => {
      // After every eligibility decision and before `ses_b`'s facts are read: another connection pushes `ses_b` over the bound.
      if (event === "facts" && id === "ses_a" && !committed) { committed = true; l.load("ses_b", 3, l.writer) }
    } })
    const result = answer(settled(await walk(l, FAMILY_ROWS, o), o))
    expect(committed).toBe(true)
    expect(result.descendants).toHaveLength(3)
    expect(result.descendants[1]!.facts).toHaveLength(2) // `ses_b` as it was at the boundary, not the 5 facts that were committed meanwhile
    expect(new Set(o.boundaries).size).toBe(1)
    // A second snapshot after awaiting, which this module does not offer, would have disagreed with the decision it was meant to serve: `ses_b` was
    // counted as eligible, and its journal is now over the bound, so it cannot even be read.
    expect(() => withOwnerSnapshots([l.owner], () => factsAt(l, "ses_b", l.journal.ledgerBoundary()))).toThrow("limit")
    // A new walk is a new snapshot: it sees the change, and drops `ses_b` and `ses_b1` with it.
    const again = owner(l)
    expect(answer(settled(await walk(l, FAMILY_ROWS, again), again)).descendants).toHaveLength(1)
  })
})

describe("a genuine read failure is not a refusal", () => {
  test("a Store that cannot decide makes the whole answer unavailable with no prefix; a Store that refuses a Session only drops it", async () => {
    const l = ledger()
    seeded(l)
    const refusing = owner(l)
    const walkedA = await walk(l, FAMILY_ROWS, refusing)
    l.load("ses_b", 3, l.writer) // a refusal: over the bound
    expect(answer(settled(walkedA, refusing)).descendants).toHaveLength(1)
    expect(refusing.reports).toEqual([])

    const failing = owner(l)
    const walkedB = await walk(l, FAMILY_ROWS, failing)
    l.db.exec("CREATE TABLE schema_generation_probe(x)") // the classification is no longer admitted for this schema: nothing can be decided
    expect(JSON.stringify(settled(walkedB, failing))).toBe(UNAVAILABLE) // not "the Sessions that were decided before it", and not an empty family
    expect(failing.eligibleAsked).toEqual(["ses_root"]) // it stopped at the first Session the Store could not decide
    expect(failing.factsAsked).toEqual([]) // no fact was read for anyone
    expect(failing.reports).toEqual(["Family traversal read failed (eligibility)"])
    expect(failing.reports.join()).not.toMatch(/classified|ses_|journal/) // the Store's reason does not leave the owner
  })

  test("the production boolean cannot tell them apart, which is why the view's `eligible` is three-valued", async () => {
    const l = ledger()
    seeded(l)
    l.load("ses_b", 3) // over the bound: refused
    const boundary = l.journal.ledgerBoundary()
    const refused = l.journal.eligible("ses_b", boundary)
    l.db.exec("CREATE TABLE schema_generation_probe(x)")
    const failed = l.journal.eligible("ses_a", l.journal.ledgerBoundary()) // a Session that is perfectly eligible, under a Store that cannot decide
    expect([refused, failed]).toEqual([false, false])
  })
})

describe("no retry prefix", () => {
  test("a snapshot that retries from scratch gives exactly a fresh answer: nothing of the first run's members or facts carries over", async () => {
    const l = ledger()
    seeded(l)
    const o = owner(l)
    const walked = await walk(l, FAMILY_ROWS, o)
    if (walked.status !== "walked") throw new Error("expected a walk")
    const retrying: Snapshot<EligibleFact[]> = inside => {
      const first = withOwnerSnapshots([l.owner], () => inside(o.viewAt(l.journal.ledgerBoundary())))
      expect(answer(first as FamilySettlement<EligibleFact[]>).descendants).toHaveLength(3) // the first run counted `ses_b` and `ses_b1`...
      l.load("ses_b", 3, l.writer) // ...then the Store changed, and the opener ran again
      return withOwnerSnapshots([l.owner], () => inside(o.viewAt(l.journal.ledgerBoundary())))
    }
    const result = answer(walked.settle(retrying))
    expect(result.descendants).toHaveLength(1)
    const fresh = owner(l)
    expect(JSON.stringify(result)).toBe(JSON.stringify(settled(await walk(l, FAMILY_ROWS, fresh), fresh)))
    expect(new Set(o.boundaries).size).toBe(2) // two runs, two boundaries, never one run's decision over the other's facts
  })

  test("a walk is settled once, so a retry after a failure is a new walk, never the old one's prefix", async () => {
    const l = ledger()
    seeded(l)
    const o = owner(l)
    const walked = await walk(l, FAMILY_ROWS, o)
    if (walked.status !== "walked") throw new Error("expected a walk")
    expect(answer(walked.settle(o.snapshot)).descendants).toHaveLength(3)
    expect(() => walked.settle(o.snapshot)).toThrow(TypeError)
  })
})

describe("nothing private is released", () => {
  test("the walk, the settlement, the tally and every report hold no native ID, record ID, digest, bound or Store reason", async () => {
    const l = ledger()
    seeded(l)
    const o = owner(l)
    const walked = await walk(l, FAMILY_ROWS, o)
    expect(JSON.stringify(walked)).toBe('{"status":"walked"}')
    const result = answer(settled(walked, o))
    const contributor = (s: { session: QualifiedSession; facts: EligibleFact[] }): Contributor => ({ session: s.session, facts: s.facts })
    const tally = consolidateStatistics({
      selected: contributor(result.selected), budget: 1_000, tracking: false,
      descendants: { status: "supplied", contributors: result.descendants.map(contributor), more_eligible_unread: result.more_eligible_unread },
    })
    // What the owner would release is the tally's figures. Its members are qualified identities, which are opaque here (`q1`...), never native IDs.
    const released = JSON.stringify([result.selected.session, result.descendants.map(member => member.session), tally])
    const recordIds = [result.selected, ...result.descendants].flatMap(member => member.facts.map(fact => fact.id))
    expect(recordIds.length).toBe(6)
    expect(released).not.toMatch(/ses_/)
    for (const id of recordIds) expect(released).not.toContain(id)
    expect(released).not.toMatch(/[a-f0-9]{64}/)
    expect(o.reports).toEqual([])
  })
})
