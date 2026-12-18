import { describe, expect, test } from "bun:test"
import {
  consolidateStatistics, recordedActivity, type ConsolidatedStatistics, type Contributor, type EligibleFact, type QualifiedSession,
  type StatisticsFigures, type StatisticsRequest, type TeamCounts, type ToolCounts,
} from "../src/consolidated-statistics.js"

// BR-012 / ADR-013 rule 7 "Tally": the pure consolidated calculation over eligible facts the caller supplies. No Store, no database, no
// native read: the facts are the input, and every expectation below is stated from the requirement, not copied from the code.
//
// The first blocks run with tracking off, so the one `recorded` block is the unsplit figure they have always checked. The last blocks
// are ARS-025 section 7: attribution partitions inside one budget, and the wire body built from them.

// The caller qualifies a Session identity (BR-013); the calculation only compares such keys.
const q = (key: string) => key as QualifiedSession

let serial = 0
const nextId = () => `fact-${++serial}`
const finished = (agent: string, tool = "bash", status: "completed" | "error" = "completed"): EligibleFact =>
  ({ id: nextId(), agent, attribution: "attributed", kind: "tool-finished", status, tool })
type Work = { action_id: string; node_id?: string | null; title?: string | null }
type Loaded = Extract<EligibleFact, { kind: "skill-loaded" }>
const loaded = (agent: string, skill: string, work?: Work, present: boolean | null = null): Loaded => ({
  id: nextId(), agent, attribution: "attributed", kind: "skill-loaded", skill, registered_content_present: present,
  action_id: work?.action_id ?? null, node_id: work?.node_id ?? null, action_title: work ? work.title ?? null : null,
})
const entry = (agent: string): EligibleFact => ({ id: nextId(), agent, attribution: "attributed", kind: "other" })
/** The same fact, labelled as one whose Session attribution is not established. */
const provisional = <T extends EligibleFact>(fact: T): T => ({ ...fact, attribution: "provisional" })
const many = (count: number, make: () => EligibleFact) => Array.from({ length: count }, make)
const changed = (fact: EligibleFact): EligibleFact => ({ ...fact, agent: `${fact.agent}-changed` })
const session = (key: string, ...facts: (EligibleFact | EligibleFact[])[]): Contributor => ({ session: q(key), facts: facts.flat() })

const supplied = (descendants: Contributor[], more_eligible_unread = false) => ({ status: "supplied" as const, contributors: descendants, more_eligible_unread })
const consolidate = (selected: Contributor, descendants: Contributor[] = [], budget = 1_000, more_eligible_unread = false, tracking = false) =>
  consolidateStatistics({ selected, descendants: supplied(descendants, more_eligible_unread), budget, tracking })

function subtotal(result: ConsolidatedStatistics) {
  if (result.status !== "subtotal") throw new Error(`expected a subtotal, got ${result.status}`)
  return result
}
/** The unsplit (tracking off) tool and load counts. */
function counted(result: ConsolidatedStatistics) {
  const tools = result.status === "unavailable" ? undefined : result.figures.tools
  if (tools?.state !== "counted" || !("recorded" in tools)) throw new Error("expected counted, unsplit tool and load figures")
  return tools.recorded
}
/** The unsplit (tracking off) team counts. */
function teamOf(result: ConsolidatedStatistics) {
  const figures = result.status === "unavailable" ? undefined : result.figures.team
  if (figures?.state !== "counted" || !("recorded" in figures)) throw new Error("expected counted, unsplit team figures")
  return figures.recorded
}

// The only compile-time claim: a bare string (a native ID) is not a qualified identity. Never executed.
export const bareStringIsNotAnIdentity = () =>
  // @ts-expect-error a plain string is not a QualifiedSession
  consolidateStatistics({ selected: { session: "native-id", facts: [] }, descendants: { status: "unavailable" }, budget: 1, tracking: false })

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
    expect(result.figures).toEqual({ tracking: false, tools: { state: "not-counted" }, team: { state: "not-counted" } })
    expect(result.counted_sessions).toBe(2)
    expect(result.omission).toBe("not-established")
  })
})

describe("team: entries by acting agent (BR-012)", () => {
  test("every eligible entry counts across depths: two at the root and three below give five, plus a descendant-only agent", () => {
    const root = session("root", entry("lead"), loaded("lead", "review"))
    const child = session("child", entry("lead"), finished("lead"), finished("lead"), entry("scout"))
    const counts = teamOf(subtotal(consolidate(root, [child])))
    expect(counts.by_agent).toEqual([{ agent: "lead", entries: 5 }, { agent: "scout", entries: 1 }])
    expect(counts.entries).toBe(6)
  })

  test("agents are not unique people: an unrecognized stored agent is one unattributed group and nothing else is substituted", () => {
    const root = session("root", entry("lead"), entry("not a configured id!"), entry(""), entry("x".repeat(80)))
    expect(teamOf(subtotal(consolidate(root))).by_agent).toEqual([{ agent: "Agent", entries: 3 }, { agent: "lead", entries: 1 }])
  })

  test("team coverage is judged by entries, independently of tool and load figures", () => {
    const toolsOnlyRoot = subtotal(consolidate(session("root", finished("lead"))))
    expect(toolsOnlyRoot.figures.team).toEqual({ state: "counted", recorded: { entries: 1, by_agent: [{ agent: "lead", entries: 1 }] } })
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

  test("a group combines only facts with the same recorded identity, across Sessions; equal displayed titles stay apart in the private order", () => {
    // Three recorded identities show one work. Their rows carry no identity, so each is told apart here by its own content check, and the
    // order (recorded Action, then recorded task) is observed through those checks.
    const root = session("root", loaded("lead", "review", sameTitle("A1", "t1"), true))
    const child = session("child", loaded("lead", "review", sameTitle("A1", "t1"), false), loaded("lead", "review", sameTitle("A2", "t1"), true), loaded("lead", "review", sameTitle("A1", "t2"), false))
    const tools = counted(subtotal(consolidate(root, [child])))
    const shown = (task: string) => ({ action: "Same title", task })
    const row = (task: string, count: number, included: number, not_included: number) =>
      ({ skill: "review", agent: "lead", work: shown(task), count, content_check: { included, not_included, not_checked: 0 } })
    // The recorded task is released verbatim as work.task (ARS-025 section 7); the Action ID is not, so A1/t1 and A2/t1 are equal-looking rows.
    expect(tools.groups).toEqual([row("t1", 2, 1, 1), row("t2", 1, 0, 1), row("t1", 1, 1, 0)])
    expect(tools.by_work).toEqual(tools.groups.map(({ work, count, content_check }) => ({ work, count, content_check })))
    // The same facts supplied the other way round give the same rows in the same order.
    const reversed = counted(subtotal(consolidate(session("root", [...child.facts].reverse()), [session("child", [...root.facts].reverse())])))
    expect(reversed.groups).toEqual(tools.groups)
  })

  test("work: unscoped, unshown Action and shown Action are three groups; unshown work is null and orders last", () => {
    const root = session("root", loaded("lead", "review", undefined, true), loaded("lead", "review", { action_id: "HIDDEN", title: null }, false), loaded("lead", "review", { action_id: "A1", title: "Shown" }, null))
    const tools = counted(subtotal(consolidate(root)))
    const row = (work: { action: string; task: string | null } | null, included: number, not_included: number, not_checked: number) =>
      ({ skill: "review", agent: "lead", work, count: 1, content_check: { included, not_included, not_checked } })
    // Shown work first (the receipt recorded no task, so task is null); the two rows that show no work follow, unscoped before the Action
    // that cannot be shown. Nothing released says which, and a recorded task of a row with no work is never released.
    expect(tools.groups).toEqual([row({ action: "Shown", task: null }, 0, 0, 1), row(null, 1, 0, 0), row(null, 0, 1, 0)])
    expect(tools.by_work.map(({ work, count, content_check }) => ({ work, count, content_check }))).toEqual(tools.groups.map(({ work, count, content_check }) => ({ work, count, content_check })))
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
    expect(teamOf(result).entries).toBe(2)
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
    expect(consolidateStatistics({ selected: session("root", fact, changed(fact)), descendants: { status: "unavailable" }, budget: 9, tracking: false })).toEqual({ status: "unavailable" })
  })
})

describe("the eligible counting budget (ADR-013 rule 7)", () => {
  const entries = (count: number, agent = "w") => many(count, () => entry(agent))

  test("exactly filled with nothing left is a subtotal with no omission claimed", () => {
    const result = subtotal(consolidate(session("root", entries(2)), [session("a", entries(3)), session("b", entries(5))], 10))
    expect(result.omission).toBe("not-established")
    expect(result.counted_sessions).toBe(3)
    expect(teamOf(result).entries).toBe(10)
  })

  test("one entry over: the whole Session that crosses is left out, never half of it, and an omission is established", () => {
    const result = subtotal(consolidate(session("root", entries(2)), [session("a", entries(3)), session("b", entries(5))], 9))
    expect(result.omission).toBe("established")
    expect(result.counted_sessions).toBe(2)
    expect(teamOf(result).entries).toBe(5)
  })

  test("after the budget is exhausted nothing later counts, even something that would fit; the counted Sessions are a prefix", () => {
    const result = subtotal(consolidate(session("root", entries(2)), [session("big", entries(9)), session("small", entries(1))], 10))
    expect(result.counted_sessions).toBe(1)
    expect(result.omission).toBe("established")
    expect(teamOf(result).entries).toBe(2)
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
    expect(teamOf(result).entries).toBe(5)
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
    expect(teamOf(subtotal(full)).entries).toBe(5)
    expect(truncatedAtBudgetPlusOne).toEqual(full)
  })

  test("the selected Session alone must fit; otherwise nothing is released, not even as selected-only", () => {
    expect(teamOf(subtotal(consolidate(session("root", entries(4)), [], 4))).entries).toBe(4)
    expect(consolidate(session("root", entries(5)), [session("a", entries(0))], 4)).toEqual({ status: "unavailable" })
    expect(consolidateStatistics({ selected: session("root", entries(5)), descendants: { status: "unavailable" }, budget: 4, tracking: false })).toEqual({ status: "unavailable" })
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
    const own = consolidateStatistics({ selected: root, descendants: { status: "unavailable" }, budget: 100, tracking: false })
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
    ({ selected: session("root"), descendants: supplied([]), budget: 10, tracking: false, ...patch })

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
    ["an empty fact identity", { selected: session("r", { id: "", agent: "a", attribution: "attributed", kind: "other" }) }],
    ["a non-text agent", { selected: session("r", { id: "x", agent: 7 as never, attribution: "attributed", kind: "other" }) }],
    ["an unknown fact kind", { selected: session("r", { id: "x", agent: "a", attribution: "attributed", kind: "claim" as never }) }],
    ["an unknown tool status", { selected: session("r", { id: "x", agent: "a", attribution: "attributed", kind: "tool-finished", tool: "bash", status: "started" as never }) }],
    ["a load with a title but no Action", { selected: session("r", { ...loaded("a", "s"), action_title: "Orphan" }) }],
    ["a load whose content flag is not recorded as true, false or null", { selected: session("r", { ...loaded("a", "s"), registered_content_present: "yes" as never }) }],
    ["a malformed descendant", { descendants: supplied([{ session: q("d"), facts: [{ id: "y" } as never] }]) }],
    ["a tracking flag that is not true or false", { tracking: "yes" as never }],
    ["a missing tracking flag", { tracking: undefined as never }],
    ["a fact with no attribution", { selected: session("r", { id: "x", agent: "a", kind: "other" } as never) }],
    ["a different fact, which is never eligible and so never labelled", { selected: session("r", { ...entry("a"), attribution: "different" as never }) }],
    ["the wire's own label instead of the tally's", { selected: session("r", { ...entry("a"), attribution: "best-effort" as never }) }],
    ["a bad label on a descendant fact, even with tracking off", { descendants: supplied([session("d", { ...entry("a"), attribution: null as never })]) }],
  ] as [string, Partial<StatisticsRequest>][])("%s is a caller error", (_name, patch) => {
    expect(() => consolidateStatistics(request(patch))).toThrow(TypeError)
  })

  test("the malformed cases above are rejected for their own reason: their well-formed counterpart is accepted", () => {
    const wellFormed = request({ selected: session("r", entry("a"), loaded("a", "s"), finished("a")), descendants: supplied([session("d", provisional(entry("a")))]) })
    expect(consolidateStatistics(wellFormed).status).toBe("subtotal")
    expect(consolidateStatistics({ ...wellFormed, tracking: true }).status).toBe("subtotal")
  })
})

// ARS-025 section 7: attribution partitions inside ONE budget. Contributors, facts, consistency and the budget are decided over every
// fact whatever its label; only then are the counted facts split. Expectations are worked out by hand from the facts.
describe("attribution partitions inside one shared budget (ARS-025 section 7)", () => {
  const tracked = (selected: Contributor, descendants: Contributor[] = [], budget = 1_000, more_eligible_unread = false) =>
    consolidate(selected, descendants, budget, more_eligible_unread, true)
  const splitOf = <T>(figure: { state: "not-counted" } | ({ state: "counted" } & ({ attributed: T; provisional: T } | { recorded: T }))) => {
    if (figure.state !== "counted" || !("attributed" in figure)) throw new Error("expected a counted, split figure")
    return { attributed: figure.attributed, provisional: figure.provisional }
  }
  const figuresOf = (result: ConsolidatedStatistics): StatisticsFigures => { if (result.status === "unavailable") throw new Error("unavailable"); return result.figures }
  const toolParts = (result: ConsolidatedStatistics) => splitOf<ToolCounts>(figuresOf(result).tools)
  const teamParts = (result: ConsolidatedStatistics) => splitOf<TeamCounts>(figuresOf(result).team)
  const zeros = (): ToolCounts => ({ tool_calls_recorded: 0, skill_tool_calls: { completed: 0, error: 0 }, skill_loads: 0, groups: [], by_skill: [], by_agent: [], by_work: [] })
  const check = (included: number, not_included: number, not_checked: number) => ({ included, not_included, not_checked })
  const unscoped = { work: null }

  // The family used for the hand-worked expectations. Root: two loads of one skill (one matched, one not established), a matched finished
  // skill call and a finished bash call that is not established. Child: a not-established load and skill call in error, a matched entry.
  const family = () => {
    const root = session("root", loaded("lead", "review"), provisional(loaded("lead", "review")), finished("lead", "skill"), provisional(finished("lead", "bash")))
    const child = session("child", provisional(loaded("worker", "plan")), provisional(finished("worker", "skill", "error")), entry("worker"))
    return { root, child }
  }
  // More work for the sums: a grandchild whose two loads share one recorded Action and task, one matched and included, one not established.
  const grandchild = () => session("grand", loaded("worker", "review", { action_id: "A1", node_id: "t1", title: "Shown" }, true),
    provisional(loaded("worker", "review", { action_id: "A1", node_id: "t1", title: "Shown" }, false)))

  test("each counted fact is tallied in the partition it carries, across the selected Session and its descendants", () => {
    const { root, child } = family()
    const result = subtotal(tracked(root, [child]))
    expect(result.figures.tracking).toBe(true)
    expect(toolParts(result)).toEqual({
      // matched: root load, root skill call, child entry
      attributed: { tool_calls_recorded: 1, skill_tool_calls: { completed: 1, error: 0 }, skill_loads: 1,
        groups: [{ skill: "review", agent: "lead", ...unscoped, count: 1, content_check: check(0, 0, 1) }],
        by_skill: [{ skill: "review", count: 1, content_check: check(0, 0, 1) }], by_agent: [{ agent: "lead", count: 1, content_check: check(0, 0, 1) }],
        by_work: [{ ...unscoped, count: 1, content_check: check(0, 0, 1) }] },
      // not established: root load, root bash call, child load, child skill call in error
      provisional: { tool_calls_recorded: 2, skill_tool_calls: { completed: 0, error: 1 }, skill_loads: 2,
        groups: [{ skill: "plan", agent: "worker", ...unscoped, count: 1, content_check: check(0, 0, 1) },
          { skill: "review", agent: "lead", ...unscoped, count: 1, content_check: check(0, 0, 1) }],
        by_skill: [{ skill: "plan", count: 1, content_check: check(0, 0, 1) }, { skill: "review", count: 1, content_check: check(0, 0, 1) }],
        by_agent: [{ agent: "lead", count: 1, content_check: check(0, 0, 1) }, { agent: "worker", count: 1, content_check: check(0, 0, 1) }],
        by_work: [{ ...unscoped, count: 2, content_check: check(0, 0, 2) }] },
    })
    expect(teamParts(result)).toEqual({
      attributed: { entries: 3, by_agent: [{ agent: "lead", entries: 2 }, { agent: "worker", entries: 1 }] },
      provisional: { entries: 4, by_agent: [{ agent: "lead", entries: 2 }, { agent: "worker", entries: 2 }] },
    })
  })

  test("the partitions add up to the unsplit figures of the same facts, measure by measure and group by group", () => {
    const { root, child } = family()
    const split = subtotal(tracked(root, [child, grandchild()])), whole = subtotal(consolidate(root, [child, grandchild()]))
    const { attributed, provisional: prov } = toolParts(split), recorded = counted(whole)
    expect(attributed.tool_calls_recorded + prov.tool_calls_recorded).toBe(recorded.tool_calls_recorded)
    expect(attributed.skill_tool_calls.completed + prov.skill_tool_calls.completed).toBe(recorded.skill_tool_calls.completed)
    expect(attributed.skill_tool_calls.error + prov.skill_tool_calls.error).toBe(recorded.skill_tool_calls.error)
    expect(attributed.skill_loads + prov.skill_loads).toBe(recorded.skill_loads)
    // A group, rollup row or team row is summed by its own identity (the recorded one, which the component still holds).
    const added = <T extends { count: number; content_check: { included: number; not_included: number; not_checked: number } }>(key: (row: T) => string, a: T[], b: T[]) => {
      const totals = new Map<string, number[]>()
      for (const row of [...a, ...b]) {
        const sum = totals.get(key(row)) ?? [0, 0, 0, 0]
        totals.set(key(row), [sum[0]! + row.count, sum[1]! + row.content_check.included, sum[2]! + row.content_check.not_included, sum[3]! + row.content_check.not_checked])
      }
      return [...totals].sort(([x], [y]) => x < y ? -1 : 1)
    }
    const alone = <T extends { count: number; content_check: { included: number; not_included: number; not_checked: number } }>(key: (row: T) => string, rows: T[]) => added(key, rows, [])
    expect(added(row => row.skill, attributed.by_skill, prov.by_skill)).toEqual(alone(row => row.skill, recorded.by_skill))
    expect(added(row => row.agent, attributed.by_agent, prov.by_agent)).toEqual(alone(row => row.agent, recorded.by_agent))
    // Rows carry no identity, so rows that show the same work add up together on both sides of each comparison.
    expect(added(row => JSON.stringify([row.skill, row.agent, row.work]), attributed.groups, prov.groups))
      .toEqual(alone(row => JSON.stringify([row.skill, row.agent, row.work]), recorded.groups))
    expect(added(row => JSON.stringify(row.work), attributed.by_work, prov.by_work)).toEqual(alone(row => JSON.stringify(row.work), recorded.by_work))
    const teams = teamParts(split)
    expect(teams.attributed.entries + teams.provisional.entries).toBe(teamOf(whole).entries)
    const entriesOf = (rows: { agent: string; entries: number }[]) => rows.map(row => [row.agent, row.entries] as [string, number])
    const merged = new Map<string, number>()
    for (const row of [...teams.attributed.by_agent, ...teams.provisional.by_agent]) merged.set(row.agent, (merged.get(row.agent) ?? 0) + row.entries)
    expect([...merged].sort(([x], [y]) => x < y ? -1 : 1)).toEqual(entriesOf(teamOf(whole).by_agent))
    expect(split.counted_sessions).toBe(whole.counted_sessions)
    expect(split.omission).toBe(whole.omission)
  })

  test("each partition reconciles on its own: every breakdown to its loads, content checks to their rows, team to its entries", () => {
    const { root, child } = family()
    const result = subtotal(tracked(root, [child, grandchild()]))
    for (const part of Object.values(toolParts(result))) for (const rows of [part.groups, part.by_skill, part.by_agent, part.by_work]) {
      expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(part.skill_loads)
      for (const row of rows) expect(row.content_check.included + row.content_check.not_included + row.content_check.not_checked).toBe(row.count)
    }
    for (const part of Object.values(teamParts(result))) expect(part.by_agent.reduce((sum, row) => sum + row.entries, 0)).toBe(part.entries)
  })

  test("the budget is decided once over all facts: a Session that fits only one partition's share is left out of both", () => {
    // The child has two matched and two not-established entries. Each partition alone would take it (1 + 2 of 5 each), but all four
    // together do not fit after the two at the root, so the whole Session is out of BOTH partitions.
    const root = session("root", entry("lead"), provisional(entry("lead")))
    const child = session("child", entry("worker"), entry("worker"), provisional(entry("worker")), provisional(entry("worker")))
    const out = subtotal(tracked(root, [child], 5))
    expect(out.counted_sessions).toBe(1)
    expect(out.omission).toBe("established")
    expect(teamParts(out)).toEqual({ attributed: { entries: 1, by_agent: [{ agent: "lead", entries: 1 }] }, provisional: { entries: 1, by_agent: [{ agent: "lead", entries: 1 }] } })
    // With room for all six, the same Session is counted in both, whole.
    const within = subtotal(tracked(root, [child], 6))
    expect(within.counted_sessions).toBe(2)
    expect(within.omission).toBe("not-established")
    expect(teamParts(within)).toEqual({
      attributed: { entries: 3, by_agent: [{ agent: "lead", entries: 1 }, { agent: "worker", entries: 2 }] },
      provisional: { entries: 3, by_agent: [{ agent: "lead", entries: 1 }, { agent: "worker", entries: 2 }] },
    })
  })

  test("the label never changes who is counted or what is omitted: the same budget gives the same Sessions with tracking on, off or relabelled", () => {
    const { root, child } = family()
    const later = session("later", ...many(4, () => provisional(entry("lead"))))
    const relabel = (contributor: Contributor, attribution: "attributed" | "provisional") => session(contributor.session, contributor.facts.map(fact => ({ ...fact, attribution })))
    for (const budget of [6, 7, 8, 10, 11, 12]) {
      const on = tracked(root, [child, later], budget)
      for (const other of [consolidate(root, [child, later], budget), tracked(relabel(root, "attributed"), [child, later].map(c => relabel(c, "attributed")), budget),
        tracked(relabel(root, "provisional"), [child, later].map(c => relabel(c, "provisional")), budget)]) {
        expect(other.status).toBe(on.status)
        if (on.status === "subtotal" && other.status === "subtotal") { expect(other.counted_sessions).toBe(on.counted_sessions); expect(other.omission).toBe(on.omission) }
      }
    }
    // Budget 7 is exactly root (4) + child (3): the later Session of four does not fit and is the evidence of an omission.
    expect(subtotal(tracked(root, [child, later], 7))).toMatchObject({ counted_sessions: 2, omission: "established" })
    expect(subtotal(tracked(root, [child, later], 11))).toMatchObject({ counted_sessions: 3, omission: "not-established" })
  })

  test("a proven empty partition is a recorded zero, distinct from an unsupported split and never absent", () => {
    // Every counted fact is matched: the provisional partition is proven empty, not unknown, not "not counted", not missing.
    const root = session("root", finished("lead"), entry("lead"))
    const result = subtotal(tracked(root))
    expect(figuresOf(result).tools).toEqual({ state: "counted", attributed: { ...zeros(), tool_calls_recorded: 1 }, provisional: zeros() })
    expect(figuresOf(result).team).toEqual({ state: "counted",
      attributed: { entries: 2, by_agent: [{ agent: "lead", entries: 2 }] }, provisional: { entries: 0, by_agent: [] } })
    expect(Object.keys(figuresOf(result).tools)).toEqual(["state", "attributed", "provisional"])
    // The unsupported split (tracking off) is a different shape: one recorded block, with no attributed or provisional key at all.
    const unsplit = subtotal(consolidate(root))
    expect(figuresOf(unsplit).tools).toEqual({ state: "counted", recorded: { ...zeros(), tool_calls_recorded: 1 } })
    expect(Object.keys(figuresOf(unsplit).tools)).toEqual(["state", "recorded"])
  })

  test("eligible unmarked facts are provisional, never dropped: a family of only legacy facts is entirely provisional", () => {
    const root = session("root", provisional(loaded("lead", "review")), provisional(finished("lead", "skill")), provisional(entry("lead")))
    const result = subtotal(tracked(root, [session("child", provisional(entry("worker")))]))
    expect(toolParts(result).attributed).toEqual(zeros())
    expect(toolParts(result).provisional).toMatchObject({ tool_calls_recorded: 1, skill_loads: 1, skill_tool_calls: { completed: 1, error: 0 } })
    expect(teamParts(result).attributed).toEqual({ entries: 0, by_agent: [] })
    expect(teamParts(result).provisional.entries).toBe(4)
  })

  test("state is decided over the whole counted scope, never per partition", () => {
    // Finished calls exist only in the provisional partition: tools are counted, and the matched partition shows recorded zeros.
    const onlyProvisional = subtotal(tracked(session("root", entry("lead")), [session("child", provisional(finished("worker")))]))
    expect(figuresOf(onlyProvisional).tools.state).toBe("counted")
    expect(toolParts(onlyProvisional).attributed).toEqual(zeros())
    expect(toolParts(onlyProvisional).provisional.tool_calls_recorded).toBe(1)
    // Neither a finished call nor a receipt anywhere, in either partition: not counted, with no partition keys, while the team is counted.
    const entriesOnly = subtotal(tracked(session("root", entry("lead")), [session("child", provisional(entry("worker")))]))
    expect(figuresOf(entriesOnly).tools).toEqual({ state: "not-counted" })
    expect(teamParts(entriesOnly).provisional.entries).toBe(1)
    // No fact at all: both not counted, never zero.
    expect(subtotal(tracked(session("root"), [session("child")])).figures).toEqual({ tracking: true, tools: { state: "not-counted" }, team: { state: "not-counted" } })
  })

  test("tracking off sends one recorded block and reads no label: the labels cannot show in the answer", () => {
    const { root, child } = family()
    const off = subtotal(consolidate(root, [child]))
    expect(figuresOf(off).tracking).toBe(false)
    expect(JSON.stringify(off)).not.toMatch(/attributed|provisional|best-effort|"tracking":true/)
    // Every label gives the same answer: relabelling all facts either way changes nothing.
    const all = (label: "attributed" | "provisional") => consolidate(
      session("root", root.facts.map(fact => ({ ...fact, attribution: label }))), [session("child", child.facts.map(fact => ({ ...fact, attribution: label })))])
    expect(all("attributed")).toEqual(off)
    expect(all("provisional")).toEqual(off)
  })

  test("deduplication is label-aware: a repeat of one fact counts once, in its partition", () => {
    const sameFact = provisional(loaded("lead", "review")), childFact = entry("worker")
    // The root repeats its fact, and the child is supplied twice with its own fact: each fact and Session counts once.
    const result = subtotal(tracked(session("root", sameFact, sameFact), [session("a", childFact), session("a", childFact)]))
    expect(result.counted_sessions).toBe(2)
    expect(toolParts(result).provisional.skill_loads).toBe(1)
    expect(toolParts(result).attributed.skill_loads).toBe(0)
    expect(teamParts(result)).toEqual({ attributed: { entries: 1, by_agent: [{ agent: "worker", entries: 1 }] }, provisional: { entries: 1, by_agent: [{ agent: "lead", entries: 1 }] } })
  })

  test("a fact carrying two labels is not one consistent read: the combined answer falls to selected-only", () => {
    const own = loaded("lead", "review")
    const twice = loaded("w", "plan")
    const relabelledAgain = { ...twice, attribution: "provisional" as const }
    const root = session("root", own)
    for (const descendants of [
      [session("a", twice, relabelledAgain)], // one Session, one fact, two labels
      [session("a", twice), session("a", relabelledAgain)], // one Session supplied twice with the fact labelled differently
      [session("a", twice), session("b", relabelledAgain)], // one fact under two Sessions, labelled differently
      [session("root", provisional(own))], // the selected Session again, with its fact relabelled
    ]) {
      const result = tracked(root, descendants)
      expect(result.status).toBe("selected-only")
      // The own figures are still split from the selected Session's own facts alone.
      expect(toolParts(result).attributed.skill_loads).toBe(1)
      expect(toolParts(result).provisional.skill_loads).toBe(0)
    }
    // A label conflict inside the selected Session leaves nothing to show.
    expect(tracked(session("root", own, provisional(own)))).toEqual({ status: "unavailable" })
  })

  test("selected-only and unavailable keep the split rules: own figures split the same way, and unavailable stays unavailable", () => {
    const { root } = family()
    const own = consolidateStatistics({ selected: root, descendants: { status: "unavailable" }, budget: 100, tracking: true })
    expect(own.status).toBe("selected-only")
    expect(toolParts(own).attributed).toMatchObject({ tool_calls_recorded: 1, skill_loads: 1 })
    expect(toolParts(own).provisional).toMatchObject({ tool_calls_recorded: 1, skill_loads: 1 })
    expect(teamParts(own)).toEqual({ attributed: { entries: 2, by_agent: [{ agent: "lead", entries: 2 }] }, provisional: { entries: 2, by_agent: [{ agent: "lead", entries: 2 }] } })
    expect(tracked(session("root", entry("lead"), provisional(entry("lead"))), [], 1)).toEqual({ status: "unavailable" })
  })
})

describe("the wire body (ARS-025 section 7)", () => {
  const tracked = (selected: Contributor, descendants: Contributor[] = []) => consolidate(selected, descendants, 1_000, false, true)
  const forbiddenKeys = ["id", "session", "action_id", "node_id", "groups", "facts", "counted_sessions", "omission", "reason", "limit", "budget", "raw"]
  const keys = (value: unknown): string[] => value && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => [key, ...keys(inner)]) : []
  const wireTools = (result: ConsolidatedStatistics) => {
    const tools = recordedActivity(result)?.tools
    if (tools?.state !== "counted" || !("recorded" in tools)) throw new Error("expected counted, unsplit tool figures")
    return tools.recorded
  }

  test("scope follows the component status, and unavailable has no body of its own", () => {
    const root = session("root", entry("lead"))
    expect(recordedActivity(tracked(root))?.scope).toBe("inclusive")
    expect(recordedActivity(consolidateStatistics({ selected: root, descendants: { status: "unavailable" }, budget: 9, tracking: true }))?.scope).toBe("own")
    expect(recordedActivity(consolidate(session("root", entry("lead"), entry("lead")), [], 1))).toBeNull()
  })

  test("tracking comes from the request, and with it off the body has recorded blocks only", () => {
    const root = session("root", entry("lead"), loaded("lead", "review"))
    expect(recordedActivity(tracked(root))).toMatchObject({ tracking: true, tools: { state: "counted", attributed: {}, provisional: {} } })
    const off = recordedActivity(consolidate(root))!
    expect(off.tracking).toBe(false)
    expect(Object.keys(off.tools)).toEqual(["state", "recorded"])
    expect(Object.keys(off.team)).toEqual(["state", "recorded"])
  })

  test("by_work is the finest groups, one row per group, never the work-only rollup and never merged by shown label", () => {
    // Two recorded Actions share a shown title, and a third Action may not be shown: three groups, three rows.
    const same = (action_id: string): Work => ({ action_id, node_id: null, title: "Cache" })
    const root = session("root", loaded("coder", "sql", same("A1"), true), loaded("coder", "sql", same("A2"), true), loaded("coder", "sql", { action_id: "A3", title: null }, null))
    const rows = wireTools(consolidate(root)).by_work
    expect(rows).toEqual([
      { skill: "sql", agent: "coder", work: { action: "Cache", task: null }, count: 1, content_check: { included: 1, not_included: 0, not_checked: 0 } },
      { skill: "sql", agent: "coder", work: { action: "Cache", task: null }, count: 1, content_check: { included: 1, not_included: 0, not_checked: 0 } },
      { skill: "sql", agent: "coder", work: null, count: 1, content_check: { included: 0, not_included: 0, not_checked: 1 } },
    ])
    // The work-only rollup (work, count, content_check) has no skill or agent and is not what is sent.
    expect(rows.every(row => "skill" in row && "agent" in row)).toBe(true)
    expect(wireTools(consolidate(root)).by_work.reduce((sum, row) => sum + row.count, 0)).toBe(wireTools(consolidate(root)).skill_loads)
  })

  test("rows keep the component's order and key order: nothing is re-sorted, and every object has exactly the wire's keys", () => {
    const root = session("root", loaded("a", "alpha"), loaded("b", "beta"), loaded("b", "beta"), loaded("c", "gamma"), loaded("c", "gamma"), entry("c"), entry("a"))
    const body = recordedActivity(consolidate(root))!
    const tools = wireTools(consolidate(root))
    // By name, as the component gives them, not by descending count.
    expect(tools.by_skill.map(row => [row.skill, row.count])).toEqual([["alpha", 1], ["beta", 2], ["gamma", 2]])
    expect(tools.by_agent.map(row => [row.agent, row.count])).toEqual([["a", 1], ["b", 2], ["c", 2]])
    if (body.team.state !== "counted" || !("recorded" in body.team)) throw new Error("expected counted, unsplit team figures")
    expect(body.team.recorded.by_agent.map(row => [row.agent, row.entries])).toEqual([["a", 2], ["b", 2], ["c", 3]])
    expect(Object.keys(body)).toEqual(["scope", "tracking", "tools", "team"])
    expect(Object.keys(tools)).toEqual(["tool_calls_recorded", "skill_tool_calls", "skill_loads", "by_skill", "by_agent", "by_work"])
    expect(Object.keys(tools.skill_tool_calls)).toEqual(["completed", "error"])
    expect(Object.keys(tools.by_skill[0]!)).toEqual(["skill", "count", "content_check"])
    expect(Object.keys(tools.by_agent[0]!)).toEqual(["agent", "count", "content_check"])
    expect(Object.keys(tools.by_work[0]!)).toEqual(["skill", "agent", "work", "count", "content_check"])
    expect(Object.keys(tools.by_work[0]!.content_check)).toEqual(["included", "not_included", "not_checked"])
    expect(Object.keys(body.team.recorded)).toEqual(["entries", "by_agent"])
    expect(Object.keys(body.team.recorded.by_agent[0]!)).toEqual(["agent", "entries"])
  })

  test("the body is rebuilt, not aliased: it does not change the component's figures and later changes to it do not reach them", () => {
    const result = tracked(session("root", loaded("a", "alpha"), loaded("b", "beta"), loaded("b", "beta")))
    const before = JSON.stringify(result)
    const body = recordedActivity(result)!
    if (body.tools.state !== "counted" || !("attributed" in body.tools)) throw new Error("expected split tools")
    body.tools.attributed.by_skill.length = 0
    body.tools.attributed.skill_tool_calls.error = 99
    expect(JSON.stringify(result)).toBe(before)
  })
})

// Value-level non-disclosure (ARS-025 section 7 at 433ced8). Every private value below contains CANARY and no shown label does, so a private
// value copied into ANY key or value of an answer is found by value, not by the shape of the key sets. The one permitted release is a
// recorded task node ID, verbatim, as `work.task` inside a non-null `work`. Everything else is private: Session keys, fact identities,
// recorded Action IDs, and the task of a group that shows no work. Several groups share one shown label but differ in recorded identity.
describe("private identities never reach a serialized answer, by value", () => {
  const withId = <T extends EligibleFact>(fact: T, id: string): T => ({ ...fact, id })
  const work = (action: string, node: string | null) => ({ action_id: action, node_id: node, title: "Same label" })
  const family = () => ({
    root: session("CANARY-session-root",
      // Two recorded Actions with one title and one task name: equal work on the wire, so two equal rows.
      withId(loaded("lead", "review", work("CANARY-action-1", "CANARY-node-shared"), true), "CANARY-fact-1"),
      withId(loaded("lead", "review", work("CANARY-action-2", "CANARY-node-shared"), true), "CANARY-fact-2"),
      // An Action that cannot be shown: its row has no work, and neither recorded identity is released.
      withId(provisional(loaded("lead", "review", { action_id: "CANARY-action-hidden", node_id: "CANARY-node-hidden", title: null }, null)), "CANARY-fact-3"),
      withId(finished("lead", "skill"), "CANARY-fact-4")),
    child: session("CANARY-session-child",
      // The same recorded Action as the first, with another task: a third row with its own task.
      withId(loaded("lead", "review", work("CANARY-action-1", "CANARY-node-3"), true), "CANARY-fact-5"),
      withId(provisional(entry("worker")), "CANARY-fact-6")),
    hidden: session("CANARY-session-hidden", ...many(30, () => provisional(entry("lead"))).map((fact, n) => withId(fact, `CANARY-fact-hidden-${n}`))),
  })
  /** Every key and every string or number value at any depth, with its path. */
  const leaves = (value: unknown, path = ""): [string, string][] => value && typeof value === "object"
    ? Object.entries(value).flatMap(([key, inner]) => [[`${path}.${key}`, key] as [string, string], ...leaves(inner, `${path}.${Array.isArray(value) ? "[]" : key}`)])
    : [[path, typeof value === "string" ? value : JSON.stringify(value)]]
  const answers = () => {
    const { root, child, hidden } = family()
    const all: [string, ConsolidatedStatistics][] = []
    for (const tracking of [true, false]) {
      all.push([`wide, tracking ${tracking}`, consolidate(root, [child, hidden], 1_000, false, tracking)])
      // The hidden Session crosses the budget: an omission is established, and it must not be visible either.
      all.push([`tight, tracking ${tracking}`, consolidate(root, [child, hidden], 8, false, tracking)])
      all.push([`own, tracking ${tracking}`, consolidateStatistics({ selected: root, descendants: { status: "unavailable" }, budget: 1_000, tracking })])
    }
    return all
  }
  /** The only canary a body may carry: a shown work's task, verbatim. */
  const released = new Set(["CANARY-node-shared", "CANARY-node-3"])

  test("no figure or body contains a Session key, fact identity or Action ID, or the task of work that is not shown; a shown task is released verbatim", () => {
    for (const [name, result] of answers()) {
      if (result.status === "unavailable") throw new Error(`${name}: unavailable`)
      for (const [what, value] of [["figures", result.figures], ["body", recordedActivity(result)]] as const) {
        const found = leaves(value).filter(([, text]) => text.includes("CANARY"))
        // Whatever carries a canary is a `task` inside a `work`, holding a recorded task of shown work, and nothing else.
        for (const [path, text] of found) {
          expect(path, `${name}: ${what}: ${text}`).toMatch(/\.work\.task$/)
          expect(released.has(text), `${name}: ${what}: ${text}`).toBe(true)
        }
        expect(found.length, `${name}: ${what}`).toBeGreaterThan(0)
        for (const never of ["CANARY-session", "CANARY-fact", "CANARY-action", "CANARY-node-hidden"]) expect(JSON.stringify(value), `${name}: ${what}`).not.toContain(never)
      }
      const body = JSON.stringify(recordedActivity(result))
      for (const hint of ["counted_sessions", "omission", "established", "action_id", "node_id"]) expect(body, `${name}: ${hint}`).not.toContain(hint)
    }
    // The tight budget really left the hidden Session out, so the omission above was real and still not visible.
    expect(subtotal(answers().find(([name]) => name === "tight, tracking true")![1])).toMatchObject({ counted_sessions: 2, omission: "established" })
  })

  test("distinct recorded work with equal shown work stays distinct rows; work that is not shown is null with neither identity", () => {
    const { root, child } = family()
    const body = recordedActivity(consolidate(root, [child], 1_000, false, true))!
    if (body.tools.state !== "counted" || !("attributed" in body.tools)) throw new Error("expected split tools")
    const shown = (task: string) => ({ skill: "review", agent: "lead", work: { action: "Same label", task }, count: 1, content_check: { included: 1, not_included: 0, not_checked: 0 } })
    // Recorded order: Action 1 with task "3", Action 1 with the shared task, Action 2 with the shared task. The last two are equal rows.
    expect(body.tools.attributed.by_work).toEqual([shown("CANARY-node-3"), shown("CANARY-node-shared"), shown("CANARY-node-shared")])
    expect(body.tools.attributed.skill_loads).toBe(3)
    expect(body.tools.provisional.by_work).toEqual([{ skill: "review", agent: "lead", work: null, count: 1, content_check: { included: 0, not_included: 0, not_checked: 1 } }])
  })

  test("renaming every private identity that is not released leaves the answer unchanged; the recorded task is the only identity that is carried through", () => {
    const { root, child } = family()
    const first = recordedActivity(consolidate(root, [child], 1_000, false, true))
    const rename = (contributor: Contributor, suffix: string, nodes = false): Contributor => session(`${contributor.session}${suffix}`, contributor.facts.map(fact => ({ ...fact, id: `${fact.id}${suffix}`,
      ...("action_id" in fact && fact.action_id !== null ? { action_id: `${fact.action_id}${suffix}` } : {}), ...(nodes && "node_id" in fact && fact.node_id !== null ? { node_id: `${fact.node_id}${suffix}` } : {}) })))
    // Appending to every Session key, fact ID and Action ID keeps their relative order and which facts share one, so the body is unchanged.
    expect(recordedActivity(consolidate(rename(root, "-x"), [rename(child, "-x")], 1_000, false, true))).toEqual(first)
    // Renaming the recorded tasks changes exactly the released task text and nothing else.
    const renamed = JSON.stringify(recordedActivity(consolidate(rename(root, "-x", true), [rename(child, "-x", true)], 1_000, false, true)))
    expect(renamed).toBe(JSON.stringify(first).replaceAll("CANARY-node-shared", "CANARY-node-shared-x").replaceAll("CANARY-node-3", "CANARY-node-3-x"))
  })

  test("an Action ID that reads like a shown label is still never sent; only the Action's title is", () => {
    const body = recordedActivity(consolidate(session("r", loaded("lead", "review", { action_id: "Fix cache expiry", node_id: null, title: "Release prep" }, true)), [], 1_000, false, false))!
    expect(JSON.stringify(body)).not.toContain("Fix cache expiry")
    expect(JSON.stringify(body)).toContain("Release prep")
  })
})
