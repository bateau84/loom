import { describe, expect, test } from "bun:test"
import { consolidateStatistics, type Contributor, type EligibleFact, type QualifiedSession } from "../src/consolidated-statistics.js"
import { createPlacementCheck } from "../src/dashboard-placement.js"
import {
  traverseFamily, TRAVERSAL_MEMBER_LIMIT, TRAVERSAL_ROW_LIMIT, type FamilyTraversal, type LifetimeVerdict, type TraversalRequest,
} from "../src/family-traversal.js"
import { createNativeFamilyInventory, FAMILY_CHILD_LIMIT, type NativeSessionList } from "../src/native-family-inventory.js"
import type { PlacementReader, PlacementResult } from "../src/placement-reader.js"
import { nativeSession, type NativeRow } from "./helpers/fake-native-inventory.js"
import { childRows, createdAt, fanOut, FAMILY, FAMILY_CREATED, familyRows, TRAVERSAL_ROOT, traversalRows } from "./helpers/family-fixtures.js"
import { fakePlacement } from "./helpers/placement.js"

// ADR-013 rule 7 "Walk and bounds", BR-012 "Who contributes" and "Family A limits", K5, K7 and K9, over the existing synthetic families.
// Only the host is faked: `list` has the pinned host's filter and `limit`, `isLocal` is the fixture's `local` flag (as in the inventory test),
// and placement, B1 and the lifetime check are the injected interfaces under their own fakes. The inventory and the walk are real.

const PROJECT = "prj_owner"
const WORK = "/work/atlas"
const UNAVAILABLE = '{"status":"unavailable"}'

type Options = {
  /** B1 at the per-level pre-check, and at the final decision. Default: every Session is eligible. */
  pre?: (id: string) => boolean
  final?: (id: string) => boolean
  /** Sessions whose lifetime has a known replacement. */
  replaced?: ReadonlySet<string>
  /** Called with each native family read's parent, before it answers. */
  onRead?: (parent: string) => void | Promise<void>
  failRead?: ReadonlySet<string>
  placement?: ReturnType<typeof fakePlacement>
  qualify?: TraversalRequest["qualify"]
  /** Replaces the placement check outright (the real one over a fake reader). */
  place?: TraversalRequest["eligibility"]["place"]
}

/** One world: native rows, the real inventory over them, and recorded calls of every injected interface. */
function world(rows: NativeRow[], options: Options = {}) {
  const byParent = new Map<string, NativeRow[]>()
  for (const row of rows) if (row.parentID !== undefined) byParent.set(row.parentID, [...(byParent.get(row.parentID) ?? []), row])
  const reads: string[] = []
  const list: NativeSessionList = async query => {
    if ("cursor" in query) throw new Error("a family read is never continued")
    reads.push(query.parentID as string)
    await options.onRead?.(query.parentID as string)
    if (options.failRead?.has(query.parentID as string)) throw new Error("SECRET host failure")
    const data = (byParent.get(query.parentID as string) ?? []).slice(0, query.limit).map(row => {
      const native = nativeSession(row, row.id)
      return { ...native, projectID: PROJECT, location: { directory: WORK }, time: { ...native.time, updated: 100 } }
    })
    return { data, cursor: { next: null } }
  }
  const owner = new AbortController()
  const inventory = createNativeFamilyInventory({ project: PROJECT, list, isLocal: async session => session.local === true, signal: owner.signal })
  const placement = options.placement ?? fakePlacement()
  const pre = options.pre ?? (() => true), final = options.final ?? options.pre ?? (() => true)
  const preChecks: string[][] = [], finals: string[][] = [], qualified: string[] = [], reports: string[] = []
  const request = (selected: string, signal = new AbortController().signal): TraversalRequest => ({
    selected,
    family: parent => inventory.family(parent),
    eligibility: {
      place: options.place ?? placement.check,
      preCheck: ids => { preChecks.push([...ids]); return new Set(ids.filter(pre)) },
      final: ids => { finals.push([...ids]); return new Set(ids.filter(final)) },
    },
    qualify: options.qualify ?? (id => {
      qualified.push(id)
      return options.replaced?.has(id) ? { kind: "known-replacement" } : { kind: "qualified", session: `${id}@g1` as QualifiedSession }
    }),
    signal,
    report: message => reports.push(message),
  })
  return { reads, preChecks, finals, qualified, reports, placement, request, walk: (selected: string, signal?: AbortSignal) => traverseFamily(request(selected, signal)) }
}

function supplied(result: FamilyTraversal) {
  if (result.status !== "supplied") throw new Error("expected a supplied traversal, got " + result.status)
  return result
}
const idsOf = (result: FamilyTraversal) => supplied(result).descendants.map(member => member.id)
const q = (key: string) => key as QualifiedSession

/** The root Session `ses_p` with `count` raw children, native order. A member count above the limits needs no other rows. */
const flat = (count: number, excluded = 0) => fanOut("ses_p", count, excluded)
const childId = (parent: string, index: number) => `${parent}_c${String(index).padStart(5, "0")}`

describe("the walk over the existing family (ADR-013 rule 7)", () => {
  test("level order, each branch read through eligible links only, one B1 pre-check per level and one final decision", async () => {
    const w = world(familyRows())
    const result = await w.walk(FAMILY.root)
    // The root's raw children are empty, cut, reused, kid. `cut` is refused by the path check, so its eligible child is never reached.
    expect(idsOf(result)).toEqual([FAMILY.empty, FAMILY.reused, FAMILY.kid, FAMILY.grandA, FAMILY.grandB])
    expect(w.reads).toEqual([FAMILY.root, FAMILY.empty, FAMILY.reused, FAMILY.kid, FAMILY.grandA, FAMILY.grandB])
    expect(w.reads).not.toContain(FAMILY.cut)
    expect(w.reads).not.toContain(FAMILY.cutKid)
    expect(w.preChecks).toEqual([[FAMILY.empty, FAMILY.reused, FAMILY.kid], [FAMILY.grandA, FAMILY.grandB]]) // one call per level
    expect(w.finals).toEqual([[FAMILY.root, FAMILY.empty, FAMILY.reused, FAMILY.kid, FAMILY.grandA, FAMILY.grandB]]) // once, over what the walk produced
    expect(supplied(result).more_eligible_unread).toBe(false)
  })

  test("within a level the order is (creation time, ID), whatever the native order and the parent", async () => {
    const rows: NativeRow[] = [{ id: "ses_p" },
      { id: "x2", parentID: "ses_p", created: 50 }, { id: "x1", parentID: "ses_p", created: 50 }, { id: "x3", parentID: "ses_p", created: 10 },
      { id: "y1", parentID: "x2", created: 5 }, { id: "y2", parentID: "x3", created: 5 }, { id: "y0", parentID: "x1", created: 99 }]
    const result = await world(rows).walk("ses_p")
    expect(idsOf(result)).toEqual(["x3", "x1", "x2", "y1", "y2", "y0"])
  })

  test("members carry their qualified identity, never the bare ID; one native ID in two generations is two Sessions", async () => {
    const generation = new Map<string, number>([["ses_p", 1], [childId("ses_p", 0), 2], [childId("ses_p", 1), 1]])
    const w = world(flat(2), { qualify: id => ({ kind: "qualified", session: q(`${id}@g${generation.get(id)}`) }) })
    const result = supplied(await w.walk("ses_p"))
    expect(result.selected).toBe(q("ses_p@g1"))
    expect(result.descendants.map(member => member.session)).toEqual([q(`${childId("ses_p", 0)}@g2`), q(`${childId("ses_p", 1)}@g1`)])
    expect(Object.keys(result).sort()).toEqual(["descendants", "more_eligible_unread", "selected", "status"])
    expect(Object.isFrozen(result) && Object.isFrozen(result.descendants)).toBe(true)
  })

  test("a childless Session is a supported, empty walk, not an unavailable one", async () => {
    const result = supplied(await world(familyRows()).walk(FAMILY.empty))
    expect(result.descendants).toEqual([])
    expect(result.more_eligible_unread).toBe(false)
  })

  test("it feeds the tally: a subtotal over exactly the members supplied, and the unavailable result gives own figures only", async () => {
    const w = world(familyRows())
    const result = supplied(await w.walk(FAMILY.root))
    const load = (id: string): EligibleFact => ({ id, agent: "worker", kind: "skill-loaded", skill: "review", action_id: null, node_id: null, action_title: null, registered_content_present: null })
    const contributor = (session: QualifiedSession, id: string): Contributor => ({ session, facts: [load(`${id}-1`), load(`${id}-2`)] })
    const answer = consolidateStatistics({
      selected: contributor(result.selected, "root"),
      descendants: { status: "supplied", contributors: result.descendants.map(member => contributor(member.session, member.id)), more_eligible_unread: result.more_eligible_unread },
      budget: 1_000,
    })
    expect(answer.status === "subtotal" && answer.counted_sessions).toBe(6) // the root and its five eligible descendants
    expect(answer.status === "subtotal" && answer.omission).toBe("not-established")

    const unavailable = await world(fanOut("ses_p", FAMILY_CHILD_LIMIT + 1)).walk("ses_p")
    const own = consolidateStatistics({ selected: contributor(q("ses_p@g1"), "own"), descendants: { status: "unavailable" }, budget: 1_000 })
    expect(unavailable).toEqual({ status: "unavailable" })
    expect(own.status).toBe("selected-only") // never a prefix of the family
  })
})

describe("more than 50 members (the old 50-row slice)", () => {
  test.each([51, 120])("%i eligible children are all members, in order, with none dropped at 50", async count => {
    const w = world(flat(count))
    const result = await w.walk("ses_p")
    expect(idsOf(result)).toEqual(Array.from({ length: count }, (_, index) => childId("ses_p", index)))
    expect(w.preChecks).toHaveLength(1) // one B1 call for the whole level, not one per 50
    expect(w.preChecks[0]).toHaveLength(count)
    expect(w.placement.state.calls.filter(ids => ids.length === count)).toHaveLength(1) // the placement check is handed the whole read
  })

  /** A placement reader that is the real check's source: it records each snapshot and can refuse one of them. */
  function fakeReader(options: { refuseSnapshot?: number } = {}) {
    const snapshots: string[][] = []
    const reader: PlacementReader = {
      engine: { sqliteVersion: "3.53.4" },
      read(ids): PlacementResult {
        snapshots.push([...ids])
        if (snapshots.length === options.refuseSnapshot) return { available: false, reason: "busy", latched: false, evidence: {} }
        return { available: true, rows: ids.map(id => ({ id, projectID: PROJECT, workspaceType: "null", directory: WORK, timeUpdated: 100 })), evidence: {} }
      },
      dispose() {},
      state: () => "ready",
    }
    const reports: string[] = []
    return { snapshots, reports, place: createPlacementCheck({ reader: () => reader, projectID: PROJECT, report: message => reports.push(message) }) }
  }

  test("the real placement check places 120 children in snapshots of at most 50, after the read", async () => {
    const source = fakeReader()
    const result = await world(flat(120), { place: source.place }).walk("ses_p")
    expect(idsOf(result)).toHaveLength(120)
    // The root's 120 children: 50, 50, 20. Every child is a leaf, and each leaf's empty family needs no snapshot, only a source that can answer.
    expect(source.snapshots.map(ids => ids.length)).toEqual([50, 50, 20])
  })

  test("K7: one unavailable placement snapshot among three is unavailable, never a shorter family", async () => {
    const source = fakeReader({ refuseSnapshot: 2 })
    const w = world(flat(120), { place: source.place })
    expect(JSON.stringify(await w.walk("ses_p"))).toBe(UNAVAILABLE)
    expect(w.preChecks).toEqual([]) // nothing was decided from the 50 that were placed
    expect(w.finals).toEqual([])
    expect(source.reports).toEqual(["Dashboard placement admission unavailable (busy)"]) // the placement source's own fixed code
    expect(w.reports).toEqual([]) // an unavailable snapshot is the source's to report, not a second report here
  })

  test("a placement refusal removes that member and its branch; the rest stay", async () => {
    const placement = fakePlacement()
    const refused = childId("ses_p", 3)
    placement.state.refused.add(refused)
    const rows = [...flat(60), { id: "ses_below", parentID: refused }]
    const w = world(rows, { placement })
    const result = await w.walk("ses_p")
    expect(idsOf(result)).toHaveLength(59)
    expect(idsOf(result)).not.toContain(refused)
    expect(w.reads).not.toContain(refused) // no branch below a refused member is read, and nothing bridges it
    expect(JSON.stringify(result)).not.toContain("ses_below")
  })
})

describe("K5 Family A: 2,000 raw children per parent", () => {
  test("exactly 2,000 at the selected Session triggers nothing; 2,001 is unavailable, with or without a hidden row crossing it", async () => {
    // B1 admits none of the children, so exactly the root's own limit is under test.
    const none = (id: string) => id === "ses_p"
    const at = world(flat(FAMILY_CHILD_LIMIT), { pre: none })
    expect(supplied(await at.walk("ses_p"))).toMatchObject({ descendants: [], more_eligible_unread: false })
    const atWithHidden = world(flat(FAMILY_CHILD_LIMIT, 1), { pre: none })
    expect(supplied(await atWithHidden.walk("ses_p")).descendants).toEqual([])
    for (const rows of [flat(FAMILY_CHILD_LIMIT + 1), flat(FAMILY_CHILD_LIMIT + 1, 1), flat(FAMILY_CHILD_LIMIT + 1, 1500), flat(2600)]) {
      const over = world(rows, { pre: none })
      expect(JSON.stringify(await over.walk("ses_p"))).toBe(UNAVAILABLE)
      expect(over.preChecks).toEqual([]) // no row of a withheld family is placed or pre-checked
      expect(over.reads).toEqual(["ses_p"])
    }
  })

  /** root -> mid -> `count` raw children of mid (leaves). */
  const nested = (count: number, excluded = 0): NativeRow[] => [{ id: "ses_p" }, { id: "mid", parentID: "ses_p" }, ...childRows("mid", count, excluded)]
  const leavesIneligible = (id: string) => !id.startsWith("mid_c")

  test("at a nested parent: 2,000 keeps the combined figures, 2,001 loses them for the parent and for every ancestor that reaches it", async () => {
    const ok = world(nested(FAMILY_CHILD_LIMIT), { pre: leavesIneligible })
    expect(idsOf(await ok.walk("ses_p"))).toEqual(["mid"])
    expect(idsOf(await ok.walk("mid"))).toEqual([])
    const over = world(nested(FAMILY_CHILD_LIMIT + 1, 1), { pre: leavesIneligible }) // the 2,001st row is hidden from the owner by the path check
    expect(JSON.stringify(await over.walk("ses_p"))).toBe(UNAVAILABLE) // the ancestor
    expect(JSON.stringify(await over.walk("mid"))).toBe(UNAVAILABLE) // the parent itself
  })

  test("an over-limit parent that the walk never reaches changes nothing, and is never read", async () => {
    const blocked = world(nested(FAMILY_CHILD_LIMIT + 1), { pre: id => id !== "mid" && leavesIneligible(id) })
    expect(supplied(await blocked.walk("ses_p")).descendants).toEqual([])
    expect(blocked.reads).toEqual(["ses_p"]) // `mid` was never pre-eligible, so no branch of it was read
    const refused = fakePlacement()
    refused.state.refused.add("mid")
    const unplaced = world(nested(FAMILY_CHILD_LIMIT + 1), { placement: refused, pre: leavesIneligible })
    expect(supplied(await unplaced.walk("ses_p")).descendants).toEqual([])
    expect(unplaced.reads).toEqual(["ses_p"])
  })
})

describe("K5 R_max: 20,000 raw rows in one walk, every parent at or below 2,000", () => {
  // Only the ten middle parents are members; their children are raw rows but not B1-eligible, so the row total is what is under test.
  const parentsOnly = (id: string) => !id.includes("_c")

  test("exactly 20,000 triggers nothing; 20,001 makes the combined answer unavailable, hidden rows counting as much as eligible ones", async () => {
    expect(TRAVERSAL_ROW_LIMIT).toBe(20_000)
    for (const hidden of [0, 7]) {
      const at = world(traversalRows(20_000, hidden), { pre: parentsOnly })
      const result = supplied(await at.walk(TRAVERSAL_ROOT))
      expect(result.descendants).toHaveLength(10)
      expect(at.reads).toHaveLength(11)
      const over = world(traversalRows(20_001, hidden), { pre: parentsOnly })
      expect(JSON.stringify(await over.walk(TRAVERSAL_ROOT))).toBe(UNAVAILABLE) // no prefix of the ten parents is released
      expect(over.finals).toEqual([])
      // The first middle parent holds exactly 2,000 rows here, which is not over C: it is read through, and the total is crossed only by the last.
      expect(over.reads).toHaveLength(11)
    }
  })
})

describe("N_max: 500 descendants read, and omission only with evidence", () => {
  test("exactly 500 members with nothing left claim no omission; one more that is eligible claims it", async () => {
    expect(TRAVERSAL_MEMBER_LIMIT).toBe(500)
    const exact = world(flat(500))
    const full = supplied(await exact.walk("ses_p"))
    expect(full.descendants).toHaveLength(500)
    expect(full.more_eligible_unread).toBe(false)
    expect(exact.reads).toHaveLength(501) // the selected Session and 500 descendants

    const over = world(flat(501))
    const cut = supplied(await over.walk("ses_p"))
    expect(cut.descendants).toHaveLength(500)
    expect(cut.descendants.map(member => member.id)).toEqual(Array.from({ length: 500 }, (_, index) => childId("ses_p", index)))
    expect(cut.more_eligible_unread).toBe(true) // the 501st exists, was pre-eligible and is eligible in the final snapshot
    expect(over.reads).toHaveLength(501) // never more than N_max + 1 reads
    expect(over.finals[0]).toHaveLength(502) // the final decision covers the unread member too
  })

  test("a 501st member that is not eligible claims nothing, whether it failed the pre-check or only the final snapshot", async () => {
    const last = childId("ses_p", 500)
    const failedPre = supplied(await world(flat(501), { pre: id => id !== last }).walk("ses_p"))
    expect(failedPre).toMatchObject({ more_eligible_unread: false })
    expect(failedPre.descendants).toHaveLength(500)
    const failedFinal = supplied(await world(flat(501), { pre: () => true, final: id => id !== last }).walk("ses_p"))
    expect(failedFinal).toMatchObject({ more_eligible_unread: false })
    expect(failedFinal.descendants).toHaveLength(500)
  })

  test("the bound counts descendants across levels, and members past it that were discovered are unread, not read", async () => {
    // Two children; the first has 600 children of its own. 2 + 498 are read, so 102 are left unread.
    const rows: NativeRow[] = [{ id: "ses_p" }, { id: "a", parentID: "ses_p", created: 1 }, { id: "b", parentID: "ses_p", created: 2 }, ...childRows("a", 600, 0, "a_")]
    const w = world(rows)
    const result = supplied(await w.walk("ses_p"))
    expect(result.descendants).toHaveLength(500)
    expect(result.more_eligible_unread).toBe(true)
    expect(w.reads).toHaveLength(501)
    expect(w.qualified).toHaveLength(501) // S and the 500 read; an unread member is never qualified
  })

  test("a read member lost to the final snapshot while N_max was binding makes the scope unavailable; not binding, it is dropped with its subtree", async () => {
    const lost = childId("ses_p", 10)
    expect(JSON.stringify(await world(flat(501), { final: id => id !== lost }).walk("ses_p"))).toBe(UNAVAILABLE)
    const exact = supplied(await world(flat(500), { final: id => id !== lost }).walk("ses_p")) // exactly 500: nothing was left, the bound did not bind
    expect(exact.descendants).toHaveLength(499)
    expect(exact.more_eligible_unread).toBe(false)

    const rows: NativeRow[] = [...flat(20), { id: "below", parentID: childId("ses_p", 5) }, { id: "below_too", parentID: "below" }]
    const w = world(rows, { final: id => id !== childId("ses_p", 5) }) // `below` and `below_too` are eligible themselves
    const dropped = idsOf(await w.walk("ses_p"))
    expect(dropped).toHaveLength(19)
    expect(dropped).not.toContain("below")
    expect(dropped).not.toContain("below_too") // no bridging an ineligible link, now or at the boundary
    expect(w.finals).toHaveLength(1)
  })
})

describe("K9: a second arrival at an ID", () => {
  const twoParents = (): NativeRow[] => [{ id: "ses_p" }, { id: "p1", parentID: "ses_p" }, { id: "p2", parentID: "ses_p" }, { id: "dup", parentID: "p1" }, { id: "dup", parentID: "p2" }]

  test("one ID under two parents is unavailable, and so is a cycle back to an ancestor or to the selected Session", async () => {
    expect(JSON.stringify(await world(twoParents()).walk("ses_p"))).toBe(UNAVAILABLE)
    const toSelected = world([{ id: "ses_p" }, { id: "a", parentID: "ses_p" }, { id: "ses_p", parentID: "a" }])
    expect(JSON.stringify(await toSelected.walk("ses_p"))).toBe(UNAVAILABLE)
    const toAncestor = world([{ id: "ses_p" }, { id: "a", parentID: "ses_p" }, { id: "b", parentID: "a" }, { id: "a", parentID: "b" }])
    expect(JSON.stringify(await toAncestor.walk("ses_p"))).toBe(UNAVAILABLE)
    expect(toAncestor.finals).toEqual([])
  })

  test("only an eligible arrival counts: a second arrival that is refused or ineligible neither joins nor disturbs the walk", async () => {
    const placement = fakePlacement()
    const calls: string[] = []
    placement.state.onCheck = ids => { calls.push(ids.join(",")) }
    // `dup` under p2 is refused by placement: the first arrival (under p1) stands, and p2's refusal is not a second arrival.
    const refusedOnce: TraversalRequest["eligibility"]["place"] = records => {
      const only = records.length === 1 && records[0]!.id === "dup" && records[0]!.parentID === "p2"
      return only ? { available: true, admitted: new Set() } : placement.check(records)
    }
    const w = world(twoParents(), { place: refusedOnce })
    expect(idsOf(await w.walk("ses_p"))).toEqual(["p1", "p2", "dup"])
    // Ineligible at B1 both times: it is never a member, so no arrival is counted either.
    const none = world(twoParents(), { pre: id => id !== "dup" })
    expect(idsOf(await none.walk("ses_p"))).toEqual(["p1", "p2"])
  })
})

describe("lifetime qualification (ADR-014 section 4)", () => {
  test("a known replacement at the selected Session is unavailable before anything is read", async () => {
    const w = world(familyRows(), { replaced: new Set([FAMILY.root]) })
    expect(JSON.stringify(await w.walk(FAMILY.root))).toBe(UNAVAILABLE)
    expect(w.reads).toEqual([])
  })

  test("a known replacement at any node the walk passes through makes the answer unavailable, for every ancestor that reaches it", async () => {
    const w = world(familyRows(), { replaced: new Set([FAMILY.kid]) })
    expect(JSON.stringify(await w.walk(FAMILY.root))).toBe(UNAVAILABLE)
    expect(JSON.stringify(await w.walk(FAMILY.kid))).toBe(UNAVAILABLE)
    expect(idsOf(await w.walk(FAMILY.reused))).toEqual([]) // a Session that does not pass through it is unaffected
    // Not reached, not consulted: the replacement of a member beyond N_max is no business of this walk.
    const beyond = world(flat(501), { replaced: new Set([childId("ses_p", 500)]) })
    expect(supplied(await beyond.walk("ses_p")).descendants).toHaveLength(500)
  })

  test("a replacement below a member that placement refuses is never consulted (no bridging)", async () => {
    const placement = fakePlacement()
    placement.state.refused.add(FAMILY.kid)
    const w = world(familyRows(), { placement, replaced: new Set([FAMILY.grandA]) })
    expect(idsOf(await w.walk(FAMILY.root))).toEqual([FAMILY.empty, FAMILY.reused])
    expect(w.qualified).not.toContain(FAMILY.grandA)
  })

  test("two Sessions under one qualified identity, or an identity that cannot be read, is a broken lifetime check: unavailable and reported", async () => {
    const same = world(flat(3), { qualify: () => ({ kind: "qualified", session: q("one") }) })
    expect(JSON.stringify(await same.walk("ses_p"))).toBe(UNAVAILABLE)
    expect(same.reports).toEqual(["Family traversal read failed (lifetime)"])
    for (const verdict of [{ kind: "qualified", session: "" }, { kind: "qualified" }, { kind: "something" }, null, "x"]) {
      const broken = world(flat(3), { qualify: () => verdict as unknown as LifetimeVerdict })
      expect(JSON.stringify(await broken.walk("ses_p"))).toBe(UNAVAILABLE)
      expect(broken.reports).toEqual(["Family traversal read failed (lifetime)"])
    }
  })
})

describe("the one final eligibility boundary", () => {
  test("it is asked once, over S and everything the walk produced, and only those IDs can be admitted", async () => {
    const w = world(familyRows())
    const request = w.request(FAMILY.root)
    let asked: readonly string[] = []
    const result = await traverseFamily({ ...request, eligibility: { ...request.eligibility, final: ids => { asked = ids; return new Set([...ids, "ses_stranger", "ses_cut"]) } } })
    expect(asked).toEqual([FAMILY.root, FAMILY.empty, FAMILY.reused, FAMILY.kid, FAMILY.grandA, FAMILY.grandB])
    // The answer cannot add a Session the walk did not produce: an ID joined from elsewhere never enters.
    expect(idsOf(result)).toEqual([FAMILY.empty, FAMILY.reused, FAMILY.kid, FAMILY.grandA, FAMILY.grandB])
  })

  test("the selected Session ineligible now is unavailable", async () => {
    expect(JSON.stringify(await world(familyRows(), { final: id => id !== FAMILY.root }).walk(FAMILY.root))).toBe(UNAVAILABLE)
  })

  test("a member ineligible now is dropped with its whole subtree, however eligible the subtree is", async () => {
    const w = world(familyRows(), { final: id => id !== FAMILY.kid })
    expect(idsOf(await w.walk(FAMILY.root))).toEqual([FAMILY.empty, FAMILY.reused])
    const asked = w.finals[0]!
    expect(asked).toContain(FAMILY.grandA) // the walk produced it; the final snapshot did not bridge through its parent
  })

  test("a pre-eligible but finally ineligible member supports nothing it was only pre-checked for", async () => {
    // `kid` passes the pre-check, so its children were read; the final snapshot takes both away.
    const w = world(familyRows(), { pre: () => true, final: id => ![FAMILY.kid, FAMILY.empty].includes(id as typeof FAMILY.kid) })
    expect(idsOf(await w.walk(FAMILY.root))).toEqual([FAMILY.reused])
    expect(w.reads).toContain(FAMILY.grandA)
  })
})

describe("one unavailable result, whatever the cause, and no private count in any output", () => {
  const parentsOnly = (id: string) => !id.includes("_c")
  const throws = (): never => { throw new Error("SECRET store text ses_p") }
  /** Each way to be unavailable, with the one report (if any) it may leave: only a failed read is reported, and only by stage. */
  const causes: Array<[string, () => { w: ReturnType<typeof world>; selected: string }, string | undefined]> = [
    ["over C", () => ({ w: world(flat(FAMILY_CHILD_LIMIT + 1)), selected: "ses_p" }), undefined],
    ["over R_max", () => ({ w: world(traversalRows(20_001), { pre: parentsOnly }), selected: TRAVERSAL_ROOT }), undefined],
    ["second arrival", () => ({ w: world([{ id: "ses_p" }, { id: "a", parentID: "ses_p" }, { id: "ses_p", parentID: "a" }]), selected: "ses_p" }), undefined],
    ["known replacement", () => ({ w: world(flat(3), { replaced: new Set(["ses_p"]) }), selected: "ses_p" }), undefined],
    ["selected Session ineligible now", () => ({ w: world(flat(3), { final: id => id !== "ses_p" }), selected: "ses_p" }), undefined],
    ["bound binding and a read member lost", () => ({ w: world(flat(501), { final: id => id !== childId("ses_p", 1) }), selected: "ses_p" }), undefined],
    ["placement unavailable", () => {
      const placement = fakePlacement()
      placement.state.unavailable = true
      return { w: world(flat(3), { placement }), selected: "ses_p" }
    }, undefined],
    ["host read fails", () => ({ w: world(flat(3), { failRead: new Set(["ses_p"]) }), selected: "ses_p" }), "Family traversal read failed (family)"],
    ["a later host read fails", () => ({ w: world(flat(3), { failRead: new Set([childId("ses_p", 1)]) }), selected: "ses_p" }), "Family traversal read failed (family)"],
    ["pre-check throws", () => ({ w: world(flat(3), { pre: throws }), selected: "ses_p" }), "Family traversal read failed (eligibility)"],
    ["final decision throws", () => ({ w: world(flat(3), { final: throws }), selected: "ses_p" }), "Family traversal read failed (eligibility)"],
    ["lifetime check throws", () => ({ w: world(flat(3), { qualify: throws }), selected: "ses_p" }), "Family traversal read failed (lifetime)"],
  ]

  test.each(causes)("%s gives the one unavailable result", async (name, make, report) => {
    const { w, selected } = make()
    const result = await w.walk(selected)
    expect(JSON.stringify(result), name).toBe(UNAVAILABLE)
    expect(Object.keys(result)).toEqual(["status"])
    expect(w.reports).toEqual(report === undefined ? [] : [report])
    expect(w.reports.join()).not.toMatch(/SECRET|ses_|\d/) // a decision leaves no log that tells one threshold from another, and a failure names no identity or count
  })

  test("a malformed answer from a reviewed read is a failed read, not a shorter family", async () => {
    const w = world(flat(3))
    const request = w.request("ses_p")
    const answers: unknown[] = [undefined, null, { kind: "family" }, { kind: "family", raw: 1, children: [{ id: "x" }] }, { kind: "family", raw: 2001, children: [] },
      { kind: "over-limit", raw: 5 }, { kind: "other", raw: 0 }]
    for (const answer of answers) {
      const result = await traverseFamily({ ...request, family: async () => answer as never })
      expect(JSON.stringify(result)).toBe(UNAVAILABLE)
    }
    const placement = await traverseFamily({ ...request, eligibility: { ...request.eligibility, place: () => ({ available: true }) as never } })
    expect(JSON.stringify(placement)).toBe(UNAVAILABLE)
    const preCheck = await traverseFamily({ ...request, eligibility: { ...request.eligibility, preCheck: () => undefined as never } })
    expect(JSON.stringify(preCheck)).toBe(UNAVAILABLE)
  })

  test("a supported result holds IDs, qualified identities and one boolean: no raw row count, record, time or reason", async () => {
    const result = await world(familyRows()).walk(FAMILY.root)
    const text = JSON.stringify(result)
    expect(Object.keys(supplied(result).descendants[0]!).sort()).toEqual(["id", "session"])
    expect(text).not.toMatch(/raw|count|record|created|title|reason|limit|\d{4,}/)
    expect(text).not.toContain(String(createdAt(FAMILY_CREATED.kid)))
  })
})

describe("disconnected until merged", () => {
  test("no production module or the package entry uses the walk, and the walk reaches no Store, host, database or tally of its own", async () => {
    const root = new URL("..", import.meta.url).pathname
    const files = [...new Bun.Glob("src/**/*.ts").scanSync(root), "server.ts"].filter(file => file !== "src/family-traversal.ts")
    expect(files.length).toBeGreaterThan(50)
    for (const file of files) expect(await Bun.file(root + file).text(), file).not.toMatch(/family-traversal/)
    const imports = [...(await Bun.file(root + "src/family-traversal.ts").text()).matchAll(/^import .* from "(.+)"$/gm)].map(match => match[1])
    expect(imports.sort()).toEqual(["./consolidated-statistics.js", "./native-family-inventory.js", "./session-catalog.js"])
  })
})

describe("per-query cancellation", () => {
  test("an aborted query starts no read and returns nothing", async () => {
    const controller = new AbortController()
    controller.abort(new Error("query ended"))
    const w = world(familyRows())
    await expect(w.walk(FAMILY.root, controller.signal)).rejects.toThrow("query ended")
    expect(w.reads).toEqual([])
    expect(w.qualified).toEqual([])
  })

  test("aborting during a native read stops the walk at once: the abort is thrown, nothing further starts, nothing is reported", async () => {
    const controller = new AbortController()
    const w = world(familyRows(), { onRead: parent => { if (parent === FAMILY.empty) controller.abort(new Error("query ended")) } })
    await expect(w.walk(FAMILY.root, controller.signal)).rejects.toThrow("query ended")
    expect(w.reads).toEqual([FAMILY.root, FAMILY.empty]) // the read in flight was not interrupted; its answer was discarded
    expect(w.preChecks).toEqual([[FAMILY.empty, FAMILY.reused, FAMILY.kid]]) // only the level that was complete before the abort; none for the next
    expect(w.finals).toEqual([])
    expect(w.reports).toEqual([])
  })

  test("a read that fails because the query ended is the abort, not an unavailable answer", async () => {
    const controller = new AbortController()
    const w = world(familyRows(), { failRead: new Set([FAMILY.root]), onRead: () => controller.abort(new Error("query ended")) })
    await expect(w.walk(FAMILY.root, controller.signal)).rejects.toThrow("query ended")
    expect(w.reports).toEqual([])
  })

  test.each(["pre-check", "final decision", "lifetime check", "placement"])("aborting inside the %s is thrown at the next boundary, and no later step runs", async step => {
    const controller = new AbortController()
    const end = () => controller.abort(new Error("query ended"))
    const w = world(familyRows())
    const request = w.request(FAMILY.root, controller.signal)
    const wired: TraversalRequest = step === "pre-check" ? { ...request, eligibility: { ...request.eligibility, preCheck: ids => { end(); return new Set(ids) } } }
      : step === "final decision" ? { ...request, eligibility: { ...request.eligibility, final: ids => { end(); return new Set(ids) } } }
      : step === "lifetime check" ? { ...request, qualify: id => { if (id === FAMILY.kid) end(); return { kind: "qualified", session: q(id) } } }
      : { ...request, eligibility: { ...request.eligibility, place: records => { end(); return { available: true, admitted: new Set(records.map(record => record.id as string)) } } } }
    await expect(traverseFamily(wired)).rejects.toThrow("query ended")
    expect(w.reports).toEqual([])
    if (step !== "final decision") expect(w.finals).toEqual([]) // the final decision is never reached after an abort
  })

  test("two queries are independent: ending one leaves the other, and nothing is kept between walks", async () => {
    const first = new AbortController()
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const w = world(familyRows(), { onRead: parent => parent === FAMILY.kid ? held : undefined })
    const a = w.walk(FAMILY.root, first.signal)
    const b = w.walk(FAMILY.root)
    first.abort(new Error("query ended"))
    release()
    await expect(a).rejects.toThrow("query ended")
    expect(idsOf(await b)).toEqual([FAMILY.empty, FAMILY.reused, FAMILY.kid, FAMILY.grandA, FAMILY.grandB])
    expect(idsOf(await w.walk(FAMILY.root))).toEqual(idsOf(await b))
  })

  test("a call that names no Session is a caller defect, not an answer", async () => {
    await expect(world(familyRows()).walk("")).rejects.toThrow(TypeError)
  })
})
