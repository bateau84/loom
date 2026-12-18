import { describe, expect, test } from "bun:test"
import {
  consolidateStatistics, type ConsolidatedStatistics, type Contributor, type EligibleFact, type QualifiedSession, type StatisticsRequest,
} from "../src/consolidated-statistics.js"

// BR-012 / ADR-013 rule 7 "Tally": the pure consolidated calculation over eligible facts the caller supplies. No Store, no database, no
// native read: the facts are the input, and every expectation below is stated from the requirement, not copied from the code.

// The caller qualifies a Session identity (BR-013); the calculation only compares such keys.
const q = (key: string) => key as QualifiedSession

let serial = 0
const nextId = () => `fact-${++serial}`
const finished = (agent: string, tool = "bash", status: "completed" | "error" = "completed"): EligibleFact =>
  ({ id: nextId(), agent, kind: "tool-finished", status, tool })
type Work = { action_id: string; node_id?: string | null; title?: string | null }
type Loaded = Extract<EligibleFact, { kind: "skill-loaded" }>
const loaded = (agent: string, skill: string, work?: Work, present: boolean | null = null): Loaded => ({
  id: nextId(), agent, kind: "skill-loaded", skill, registered_content_present: present,
  action_id: work?.action_id ?? null, node_id: work?.node_id ?? null, action_title: work ? work.title ?? null : null,
})
const entry = (agent: string): EligibleFact => ({ id: nextId(), agent, kind: "other" })
const many = (count: number, make: () => EligibleFact) => Array.from({ length: count }, make)
const changed = (fact: EligibleFact): EligibleFact => ({ ...fact, agent: `${fact.agent}-changed` })
const session = (key: string, ...facts: (EligibleFact | EligibleFact[])[]): Contributor => ({ session: q(key), facts: facts.flat() })

const supplied = (descendants: Contributor[], more_eligible_unread = false) => ({ status: "supplied" as const, contributors: descendants, more_eligible_unread })
const consolidate = (selected: Contributor, descendants: Contributor[] = [], budget = 1_000, more_eligible_unread = false) =>
  consolidateStatistics({ selected, descendants: supplied(descendants, more_eligible_unread), budget })

function subtotal(result: ConsolidatedStatistics) {
  if (result.status !== "subtotal") throw new Error(`expected a subtotal, got ${result.status}`)
  return result
}
function counted(result: ConsolidatedStatistics) {
  const tools = result.status === "unavailable" ? undefined : result.figures.tools
  if (tools?.state !== "counted") throw new Error("expected counted tool and load figures")
  return tools
}

// The only compile-time claim: a bare string (a native ID) is not a qualified identity. Never executed.
export const bareStringIsNotAnIdentity = () =>
  // @ts-expect-error a plain string is not a QualifiedSession
  consolidateStatistics({ selected: { session: "native-id", facts: [] }, descendants: { status: "unavailable" }, budget: 1 })

describe("what is counted and who contributes (BR-012)", () => {
  test("the verification example: seven at the root, four at the child; two dispatches do not double the reused child", () => {
    const grandchild = session("grandchild", loaded("worker", "review"), loaded("worker", "review"))
    const child = session("child", loaded("worker", "review"), loaded("worker", "plan"))
    const root = session("root", many(3, () => loaded("lead", "review")), finished("lead", "dispatch"), finished("lead", "dispatch"))
    // The reused child is reached by both dispatch calls, so the walk may supply it twice.
    const atRoot = subtotal(consolidate(root, [child, grandchild, child]))
    const tools = counted(atRoot)
    expect(tools.skill_loads).toBe(7)
    expect(tools.tool_calls_recorded).toBe(2)
    expect(atRoot.counted_sessions).toBe(3)
    const atChild = subtotal(consolidate(child, [grandchild]))
    expect(counted(atChild).skill_loads).toBe(4)
    expect(counted(atChild).tool_calls_recorded).toBe(0)
    expect(atChild.counted_sessions).toBe(2)
  })

  test("all four measures are inclusive and distinct: loads, every finished tool call, skill calls completed, skill calls in error", () => {
    const root = session("root", loaded("lead", "review"), finished("lead", "skill", "completed"), finished("lead", "bash"), finished("lead", "skill", "error"))
    const child = session("child", loaded("worker", "plan"), finished("worker", "skill", "completed"), finished("worker", "edit", "error"))
    const tools = counted(subtotal(consolidate(root, [child])))
    expect(tools.skill_loads).toBe(2)
    expect(tools.tool_calls_recorded).toBe(5)
    expect(tools.skill_tool_calls).toEqual({ completed: 2, error: 1 })
  })

  test("a finished skill call without a receipt is not a load; own and descendant counts are not nested totals", () => {
    const root = session("root", finished("lead", "skill"), finished("lead", "skill"))
    const tools = counted(subtotal(consolidate(root, [session("child", loaded("w", "plan"))])))
    expect(tools.skill_loads).toBe(1)
    expect(tools.skill_tool_calls.completed).toBe(2)
  })

  test("recorded zero, not counted and receipts without calls are three different answers", () => {
    // Finished calls and no receipt: a recorded zero, with the figures shown.
    const zero = counted(subtotal(consolidate(session("root", finished("lead")), [session("child")])))
    expect(zero.skill_loads).toBe(0)
    expect(zero.groups).toEqual([])
    expect(zero.tool_calls_recorded).toBe(1)
    // Neither finished calls nor receipts anywhere in the counted scope: not counted, never zero.
    const none = subtotal(consolidate(session("root", entry("lead")), [session("child", entry("worker"))]))
    expect(none.figures.tools).toEqual({ state: "not-counted" })
    expect(none.figures.team.state).toBe("counted")
    // A receipt with no finished call is still counted.
    const receiptOnly = counted(subtotal(consolidate(session("root"), [session("child", loaded("w", "plan"))])))
    expect(receiptOnly.skill_loads).toBe(1)
    expect(receiptOnly.tool_calls_recorded).toBe(0)
  })

  test("no counted facts at all gives not counted for both, never zero people, and no claim of absence", () => {
    const result = subtotal(consolidate(session("root"), [session("child")]))
    expect(result.figures).toEqual({ tools: { state: "not-counted" }, team: { state: "not-counted" } })
    expect(result.counted_sessions).toBe(2)
    expect(result.omission).toBe("not-established")
  })
})

describe("team: entries by acting agent (BR-012)", () => {
  test("every eligible entry counts across depths: two at the root and three below give five, plus a descendant-only agent", () => {
    const root = session("root", entry("lead"), loaded("lead", "review"))
    const child = session("child", entry("lead"), finished("lead"), finished("lead"), entry("scout"))
    const team = subtotal(consolidate(root, [child])).figures.team
    if (team.state !== "counted") throw new Error("team not counted")
    expect(team.by_agent).toEqual([{ agent: "lead", entries: 5 }, { agent: "scout", entries: 1 }])
    expect(team.entries).toBe(6)
  })

  test("agents are not unique people: an unrecognized stored agent is one unattributed group and nothing else is substituted", () => {
    const root = session("root", entry("lead"), entry("not a configured id!"), entry(""), entry("x".repeat(80)))
    const team = subtotal(consolidate(root)).figures.team
    if (team.state !== "counted") throw new Error("team not counted")
    expect(team.by_agent).toEqual([{ agent: "Agent", entries: 3 }, { agent: "lead", entries: 1 }])
  })

  test("team coverage is judged by entries, independently of tool and load figures", () => {
    const toolsOnlyRoot = subtotal(consolidate(session("root", finished("lead"))))
    expect(toolsOnlyRoot.figures.team).toEqual({ state: "counted", entries: 1, by_agent: [{ agent: "lead", entries: 1 }] })
  })
})

describe("breakdowns reconcile to the load count (ARS-020 groups, combined)", () => {
  const sameTitle = (action_id: string, node_id: string | null = null): Work => ({ action_id, node_id, title: "Same title" })

  test("skill, agent and work rollups and the finest groups each add up to the loads; content checks add up per row", () => {
    const root = session("root",
      loaded("lead", "review", sameTitle("A1", "t1"), true), loaded("lead", "review", sameTitle("A1", "t1"), false), loaded("lead", "plan", undefined, null))
    const child = session("child",
      loaded("lead", "review", sameTitle("A1", "t1"), true), loaded("worker", "review", sameTitle("A2"), true), loaded("worker", "plan", { action_id: "A3", title: null }))
    const tools = counted(subtotal(consolidate(root, [child])))
    expect(tools.skill_loads).toBe(6)
    for (const rows of [tools.groups, tools.by_skill, tools.by_agent, tools.by_work]) {
      expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(6)
      for (const row of rows) expect(row.content_check.included + row.content_check.not_included + row.content_check.not_checked).toBe(row.count)
    }
    expect(tools.by_skill.map(row => [row.skill, row.count])).toEqual([["plan", 2], ["review", 4]])
    expect(tools.by_agent.map(row => [row.agent, row.count])).toEqual([["lead", 4], ["worker", 2]])
  })

  test("a group combines only facts with the same recorded identity, across Sessions; equal displayed titles stay apart", () => {
    const root = session("root", loaded("lead", "review", sameTitle("A1", "t1")))
    const child = session("child", loaded("lead", "review", sameTitle("A1", "t1")), loaded("lead", "review", sameTitle("A2", "t1")), loaded("lead", "review", sameTitle("A1", "t2")))
    const groups = counted(subtotal(consolidate(root, [child]))).groups
    expect(groups.map(g => [g.action_id, g.node_id, g.count])).toEqual([["A1", "t1", 2], ["A1", "t2", 1], ["A2", "t1", 1]])
    expect(groups.every(g => g.work?.action === "Same title")).toBe(true)
  })

  test("work: unscoped, unshown Action and shown Action are three groups; unshown work is null and orders last", () => {
    const root = session("root", loaded("lead", "review"), loaded("lead", "review", { action_id: "HIDDEN", title: null }), loaded("lead", "review", { action_id: "A1", title: "Shown" }))
    const groups = counted(subtotal(consolidate(root))).groups
    expect(groups.map(g => [g.action_id, g.work])).toEqual([["A1", { action: "Shown", task: null }], [null, null], ["HIDDEN", null]])
    const byWork = counted(subtotal(consolidate(root))).by_work
    expect(byWork.map(row => [row.action_id, row.count])).toEqual([["A1", 1], [null, 1], ["HIDDEN", 1]])
  })

  test("content checks: included, not included and not checked are separate and never inferred", () => {
    const root = session("root", ...many(2, () => loaded("lead", "review", undefined, true)), loaded("lead", "review", undefined, false),
      ...many(3, () => loaded("lead", "review", undefined, null)))
    const tools = counted(subtotal(consolidate(root)))
    const expected = { included: 2, not_included: 1, not_checked: 3 }
    expect(tools.groups[0]?.content_check).toEqual(expected)
    expect(tools.by_skill[0]?.content_check).toEqual(expected)
    expect(tools.by_agent[0]?.content_check).toEqual(expected)
    expect(tools.by_work[0]?.content_check).toEqual(expected)
  })

  test("group order is fixed and does not depend on the order facts are supplied", () => {
    const facts = [loaded("b", "z"), loaded("a", "z"), loaded("b", "a"), loaded("a", "a")]
    const expected = counted(subtotal(consolidate(session("root", facts)))).groups.map(g => [g.skill, g.agent])
    expect(expected).toEqual([["a", "a"], ["a", "b"], ["z", "a"], ["z", "b"]])
    expect(counted(subtotal(consolidate(session("root", [...facts].reverse())))).groups.map(g => [g.skill, g.agent])).toEqual(expected)
  })
})

describe("deduplication and identity", () => {
  test("a Session supplied more than once, and a fact supplied more than once, count once", () => {
    const shared = session("shared", loaded("w", "plan"), finished("w"))
    const repeatedFact = loaded("lead", "review")
    const root = session("root", repeatedFact, repeatedFact)
    const result = subtotal(consolidate(root, [shared, shared, session("shared", ...shared.facts)]))
    const tools = counted(result)
    expect(tools.skill_loads).toBe(2)
    expect(tools.tool_calls_recorded).toBe(1)
    expect(result.counted_sessions).toBe(2)
    expect(subtotal(consolidate(root, [root])).counted_sessions).toBe(1)
  })

  test("a field outside the contract on one copy of a repeated fact does not make the copies differ", () => {
    const own = entry("lead"), childs = entry("worker")
    const noisy = (fact: EligibleFact): EligibleFact => Object.assign({ ...fact }, { prompt: "PROMPT-SECRET" })
    const result = subtotal(consolidate(session("root", own, noisy(own)), [session("child", noisy(childs)), session("child", childs)]))
    expect(result.figures.team).toMatchObject({ entries: 2 })
    expect(result.counted_sessions).toBe(2)
  })

  test("identity is the qualified key alone: two generations of one native ID are two Sessions, one generation is one", () => {
    const first = session("native-7#generation-1", loaded("w", "plan"))
    const second = session("native-7#generation-2", loaded("w", "plan"))
    const result = subtotal(consolidate(session("root"), [first, second]))
    expect(counted(result).skill_loads).toBe(2)
    expect(result.counted_sessions).toBe(3)
    // Keys are compared exactly: nothing is case-folded, trimmed or otherwise treated as the same Session.
    const lookalikes = subtotal(consolidate(session("Native-7#G1", loaded("w", "plan")), [session("native-7#g1", loaded("w", "plan")), session("native-7#g1 ", loaded("w", "plan"))]))
    expect(counted(lookalikes).skill_loads).toBe(3)
    expect(lookalikes.counted_sessions).toBe(3)
  })

  test("a conflicting repeat of one fact, or one fact under two Sessions, makes the combined answer unavailable and falls to selected-only", () => {
    const own = loaded("lead", "review")
    const clash = { ...loaded("w", "plan"), id: "dup" }
    const root = session("root", own)
    const conflicting = [session("a", clash), session("a", changed(clash))]
    const underTwo = [session("a", clash), session("b", clash)]
    const againstSelected = [session("root", changed(own))]
    // One Session supplied twice with different fact sets was not read at one boundary.
    const differentSets = [session("a", clash), session("a", clash, finished("w"))]
    for (const descendants of [conflicting, underTwo, againstSelected, differentSets]) {
      const result = consolidate(root, descendants)
      expect(result.status).toBe("selected-only")
      if (result.status === "selected-only") expect(counted(result).skill_loads).toBe(1)
    }
  })

  test("one Action recorded with two different titles in one read is inconsistent, not merged", () => {
    const root = session("root", loaded("lead", "review", { action_id: "A1", title: "One" }))
    const result = consolidate(root, [session("c", loaded("lead", "review", { action_id: "A1", title: "Other" }))])
    expect(result.status).toBe("selected-only")
  })

  test("an inconsistency inside the selected Session leaves nothing to show", () => {
    const fact = loaded("lead", "review")
    expect(consolidate(session("root", fact, changed(fact)))).toEqual({ status: "unavailable" })
    expect(consolidateStatistics({ selected: session("root", fact, changed(fact)), descendants: { status: "unavailable" }, budget: 9 })).toEqual({ status: "unavailable" })
  })
})

describe("the eligible counting budget (ADR-013 rule 7)", () => {
  const entries = (count: number, agent = "w") => many(count, () => entry(agent))

  test("exactly filled with nothing left is a subtotal with no omission claimed", () => {
    const result = subtotal(consolidate(session("root", entries(2)), [session("a", entries(3)), session("b", entries(5))], 10))
    expect(result.omission).toBe("not-established")
    expect(result.counted_sessions).toBe(3)
    expect(result.figures.team).toMatchObject({ state: "counted", entries: 10 })
  })

  test("one entry over: the whole Session that crosses is left out, never half of it, and an omission is established", () => {
    const result = subtotal(consolidate(session("root", entries(2)), [session("a", entries(3)), session("b", entries(5))], 9))
    expect(result.omission).toBe("established")
    expect(result.counted_sessions).toBe(2)
    expect(result.figures.team).toMatchObject({ state: "counted", entries: 5 })
  })

  test("after the budget is exhausted nothing later counts, even something that would fit; the counted Sessions are a prefix", () => {
    const result = subtotal(consolidate(session("root", entries(2)), [session("big", entries(9)), session("small", entries(1))], 10))
    expect(result.counted_sessions).toBe(1)
    expect(result.omission).toBe("established")
    expect(result.figures.team).toMatchObject({ entries: 2 })
  })

  test("a Session with no eligible entry claims no omission, even after an exactly filled budget", () => {
    const result = subtotal(consolidate(session("root", entries(4)), [session("empty"), session("also-empty")], 4))
    expect(result.omission).toBe("not-established")
    expect(result.counted_sessions).toBe(3)
  })

  test("one more entry after an exactly filled budget is the evidence of an omission", () => {
    const result = subtotal(consolidate(session("root", entries(4)), [session("a", entries(1))], 4))
    expect(result.omission).toBe("established")
    expect(result.counted_sessions).toBe(1)
  })

  test("duplicates spend the budget once", () => {
    const shared = session("shared", entries(3))
    const result = subtotal(consolidate(session("root", entries(2)), [shared, shared], 5))
    expect(result.omission).toBe("not-established")
    expect(result.figures.team).toMatchObject({ entries: 5 })
  })

  test("the budget is shared by team, tools and loads, and every fact kind spends it", () => {
    const root = session("root", loaded("l", "s"), finished("l"), entry("l"))
    expect(subtotal(consolidate(root, [], 3)).omission).toBe("not-established")
    expect(consolidate(root, [], 2)).toEqual({ status: "unavailable" })
  })

  test("the answer needs at most budget + 1 supplied entries: supplying more changes nothing", () => {
    const root = session("root", entries(2))
    const rest = [session("a", entries(3)), session("b", entries(4)), session("c", entries(6)), session("d", entries(1))]
    const full = consolidate(root, rest, 8)
    // Entries 1..9 are all that is needed to see that entry 9 exists: root 2 + a 3 + b 4.
    const truncatedAtBudgetPlusOne = consolidate(root, [rest[0]!, rest[1]!], 8)
    expect(subtotal(full).counted_sessions).toBe(2)
    expect(subtotal(full).omission).toBe("established")
    expect(subtotal(full).figures.team).toMatchObject({ entries: 5 })
    expect(truncatedAtBudgetPlusOne).toEqual(full)
  })

  test("the selected Session alone must fit; otherwise nothing is released, not even as selected-only", () => {
    expect(subtotal(consolidate(session("root", entries(4)), [], 4)).figures.team).toMatchObject({ entries: 4 })
    expect(consolidate(session("root", entries(5)), [session("a", entries(0))], 4)).toEqual({ status: "unavailable" })
    expect(consolidateStatistics({ selected: session("root", entries(5)), descendants: { status: "unavailable" }, budget: 4 })).toEqual({ status: "unavailable" })
  })

  test("a budget of zero counts only Sessions with no eligible entries", () => {
    expect(subtotal(consolidate(session("root"), [session("a")], 0)).counted_sessions).toBe(2)
    expect(consolidate(session("root", entries(1)), [], 0)).toEqual({ status: "unavailable" })
  })
})

describe("coverage is never complete and an omission needs evidence (BR-012 Coverage)", () => {
  test("a supported tally is always the qualified subtotal, even when no limit was reached", () => {
    const result = subtotal(consolidate(session("root", finished("lead")), [session("child", finished("lead"))]))
    expect(result.status).toBe("subtotal")
    expect(result.omission).toBe("not-established")
    expect(Object.keys(result).sort()).toEqual(["counted_sessions", "figures", "omission", "status"])
    expect(JSON.stringify(result)).not.toMatch(/\bcomplete\b|\btotal\b|\bfamily\b/i)
  })

  test("evidence that an eligible descendant was left unread establishes an omission; its absence does not", () => {
    const root = session("root", finished("lead"))
    expect(subtotal(consolidate(root, [], 10, true)).omission).toBe("established")
    expect(subtotal(consolidate(root, [], 10, false)).omission).toBe("not-established")
  })

  test("an unsupported descendant read releases only the selected Session's figures, labelled selected-only, with no prefix", () => {
    const root = session("root", finished("lead"), loaded("lead", "review"))
    const own = consolidateStatistics({ selected: root, descendants: { status: "unavailable" }, budget: 100 })
    expect(own.status).toBe("selected-only")
    expect(Object.keys(own).sort()).toEqual(["figures", "status"])
    expect(own).toEqual({ status: "selected-only", figures: subtotal(consolidate(root)).figures })
  })

  test("the answer carries no Session identity, fact identity or count of what was not counted", () => {
    const root = session("secret-session-key", finished("lead"))
    const hidden = session("other-secret-key", ...many(50, () => entry("lead")))
    const serialized = JSON.stringify(consolidate(root, [hidden], 5))
    expect(serialized).not.toContain("secret")
    expect(serialized).not.toContain("fact-")
    expect(serialized).not.toContain("50")
  })
})

describe("input contract", () => {
  const request = (patch: Partial<StatisticsRequest>): StatisticsRequest =>
    ({ selected: session("root"), descendants: supplied([]), budget: 10, ...patch })

  test("facts are read, never changed: frozen input is accepted and fields outside the contract never reach the answer", () => {
    const withExtra: EligibleFact = Object.assign(loaded("lead", "review"), { prompt: "PROMPT-SECRET", result: "RESULT-SECRET" })
    const input = Object.freeze(request({ selected: Object.freeze({ session: q("root"), facts: Object.freeze([withExtra]) }) }))
    expect(JSON.stringify(consolidateStatistics(input))).not.toContain("SECRET")
  })

  test("the answer does not depend on the order facts are supplied inside a Session", () => {
    const facts = [loaded("a", "s1", { action_id: "A", title: "T" }), loaded("b", "s2"), finished("a", "skill"), finished("b", "skill", "error"), entry("c")]
    const rotate = (list: EligibleFact[], by: number) => [...list.slice(by), ...list.slice(0, by)]
    const expected = consolidate(session("root", facts))
    for (let by = 1; by < facts.length; by++) expect(consolidate(session("root", rotate(facts, by)))).toEqual(expected)
    expect(consolidate(session("root", [...facts].reverse()))).toEqual(expected)
  })

  test.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])("a budget of %p is a caller error, not an answer", budget => {
    expect(() => consolidateStatistics(request({ budget }))).toThrow(TypeError)
  })

  test.each([
    ["an empty Session key", { selected: { session: q(""), facts: [] } }],
    ["facts that are not a list", { selected: { session: q("r"), facts: undefined as never } }],
    ["an empty fact identity", { selected: session("r", { id: "", agent: "a", kind: "other" }) }],
    ["a non-text agent", { selected: session("r", { id: "x", agent: 7 as never, kind: "other" }) }],
    ["an unknown fact kind", { selected: session("r", { id: "x", agent: "a", kind: "claim" as never }) }],
    ["an unknown tool status", { selected: session("r", { id: "x", agent: "a", kind: "tool-finished", tool: "bash", status: "started" as never }) }],
    ["a load with a title but no Action", { selected: session("r", { ...loaded("a", "s"), action_title: "Orphan" }) }],
    ["a load whose content flag is not recorded as true, false or null", { selected: session("r", { ...loaded("a", "s"), registered_content_present: "yes" as never }) }],
    ["a malformed descendant", { descendants: supplied([{ session: q("d"), facts: [{ id: "y" } as never] }]) }],
  ] as [string, Partial<StatisticsRequest>][])("%s is a caller error", (_name, patch) => {
    expect(() => consolidateStatistics(request(patch))).toThrow(TypeError)
  })
})
