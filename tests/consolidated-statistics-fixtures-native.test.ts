import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { UNAVAILABLE_BODY } from "../src/session-journal.js"
import {
  consolidateStatistics, recordedActivity, type ConsolidatedStatistics, type Contributor, type EligibleFact, type QualifiedSession,
} from "../src/consolidated-statistics.js"

// ARS-025 sections 7 and 10 (as ruled at 433ced8): reference Recorded activity bodies in `tests/fixtures/ars025-recorded-activity/`. This file
// checks them against the calculation; the page tests read the same bytes (see the README there), and no route test does yet. The bodies were written by hand from the facts below. This
// test builds the same facts, runs the real calculation and wire projection, and requires identical bytes, key order included. Nothing here
// is generated from the code under test. The validator below is a test-local copy of the page's section 7 checks, not the page's own.

const directory = new URL("./fixtures/ars025-recorded-activity/", import.meta.url)
const read = (path: string) => readFileSync(new URL(path, directory), "utf8")
const fixture = (path: string): any => JSON.parse(read(path))

let serial = 0
type Label = "attributed" | "provisional"
type Work = { action_id: string; node_id?: string | null; title: string | null }
// Every identity the owner keeps private starts with `private-`, so a test can look for one by value in any fixture.
const base = (attribution: Label, agent: string) => ({ id: `private-fact-${++serial}`, agent, attribution })
const load = (attribution: Label, agent: string, skill: string, work?: Work, present: boolean | null = null): EligibleFact => ({
  ...base(attribution, agent), kind: "skill-loaded", skill, registered_content_present: present,
  action_id: work?.action_id ?? null, node_id: work?.node_id ?? null, action_title: work?.title ?? null,
})
const done = (attribution: Label, agent: string, tool: string, status: "completed" | "error" = "completed"): EligibleFact =>
  ({ ...base(attribution, agent), kind: "tool-finished", tool, status })
const other = (attribution: Label, agent: string): EligibleFact => ({ ...base(attribution, agent), kind: "other" })
const session = (key: string, ...facts: EligibleFact[]): Contributor => ({ session: key as QualifiedSession, facts })
const family = (tracking: boolean, root: Contributor, ...children: Contributor[]): ConsolidatedStatistics =>
  consolidateStatistics({ selected: root, descendants: { status: "supplied", contributors: children, more_eligible_unread: false }, budget: 1_000, tracking })
const ownOnly = (tracking: boolean, root: Contributor): ConsolidatedStatistics =>
  consolidateStatistics({ selected: root, descendants: { status: "unavailable" }, budget: 1_000, tracking })

const release = (action_id: string): Work => ({ action_id: `private-action-${action_id}`, node_id: "t1", title: "Release prep" })
/** The richer family of the hand-written bodies. See the README for the facts and the sums worked out by hand. */
const releaseFamily = () => ({
  root: session("private-session-root",
    load("attributed", "lead", "review", release("A1"), true), load("attributed", "lead", "review", release("A1"), false),
    load("provisional", "lead", "review", release("A1"), null), done("attributed", "lead", "skill"), done("provisional", "lead", "bash")),
  child: session("private-session-child",
    load("attributed", "worker", "plan"), load("provisional", "worker", "review", { action_id: "private-action-A2", title: "Release prep" }, true),
    done("provisional", "worker", "skill", "error"), other("attributed", "worker")),
})

/** The valid bodies (`valid/<name>.json`) and the real calculation that must produce each, without its `session`. */
const scenarios: Record<string, () => ConsolidatedStatistics> = {
  "inclusive-tracking": () => { const { root, child } = releaseFamily(); return family(true, root, child) },
  "inclusive-recorded": () => { const { root, child } = releaseFamily(); return family(false, root, child) },
  "own-tracking": () => ownOnly(true, releaseFamily().root),
  "not-counted": () => family(true, session("private-session-root"), session("private-session-child")),
  "empty-provisional-partition": () => family(true, session("private-session-root", done("attributed", "lead", "bash"), other("attributed", "lead")), session("private-session-child")),
  "legacy-only-provisional": () => family(true, session("private-session-root", load("provisional", "lead", "review"), done("provisional", "lead", "skill"))),
  "tools-not-counted-team-counted": () => family(true, session("private-session-root", other("attributed", "lead")), session("private-session-child", other("provisional", "worker"))),
  // ARS-025 section 10, "Recorded activity, inclusive with tracking": two groups with one shown work, and a provisional recorded zero.
  "example-inclusive-tracking": () => family(true,
    session("private-session-root", load("attributed", "coder", "sql", { action_id: "private-action-C1", title: "Cache" }, true), done("attributed", "coder", "skill"), done("attributed", "coder", "bash"),
      done("provisional", "coder", "bash")),
    session("private-session-child", load("attributed", "coder", "sql", { action_id: "private-action-C2", title: "Cache" }, true), done("attributed", "coder", "skill"), done("attributed", "coder", "bash"),
      other("provisional", "coder"))),
  // Section 10, "Recorded activity, own figures without tracking": the labels are read nowhere.
  "example-own-recorded-not-counted": () => ownOnly(false, session("private-session-root", other("attributed", "coder"), other("provisional", "coder"), other("attributed", "coder"))),
  // The selected Session alone does not fit the budget: nothing is released, not even as own figures.
  // ARS-025 section 7: two recorded Actions with one title and one task name show equal work, `{"action":"Cache","task":"t1"}`, and stay two
  // rows. The task is released verbatim because the work is shown; a fourth group whose Action cannot be shown has `work: null`, and the task
  // recorded with it (`private-node-hidden`) is never released.
  "same-work-distinct-groups-recorded": () => family(false, session("private-session-root",
    load("attributed", "lead", "review", { action_id: "private-action-S1", node_id: "t1", title: "Cache" }, true),
    load("attributed", "lead", "review", { action_id: "private-action-S2", node_id: "t1", title: "Cache" }, false),
    load("provisional", "lead", "review", { action_id: "private-action-S1", node_id: "t2", title: "Cache" }, null),
    load("attributed", "lead", "review", { action_id: "private-action-S3", node_id: "private-node-hidden", title: null }, true)), session("private-session-child")),
  "unavailable": () => consolidateStatistics({ selected: session("private-session-root", other("attributed", "lead"), other("provisional", "lead")),
    descendants: { status: "supplied", contributors: [], more_eligible_unread: false }, budget: 1, tracking: true }),
}

const keys = (value: unknown): string[] => value && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => [key, ...keys(inner)]) : []
const FORBIDDEN_KEYS = ["id", "action_id", "node_id", "groups", "facts", "counted_sessions", "omission", "reason", "limit", "budget", "raw", "members", "parent", "children"]

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const exactly = (value: unknown, expected: string[]) => !!value && typeof value === "object" && !Array.isArray(value) && JSON.stringify(Object.keys(value)) === JSON.stringify(expected)

/** The page's check of section 7: closed key sets in order, the split decided by `tracking`, and every partition reconciling on its own. */
function unexpected(body: any): string | null {
  const check = (row: any) => exactly(row, ["included", "not_included", "not_checked"]) && Object.values(row).every(isCount)
  const sum = (rows: any[], field: string) => rows.reduce((total, row) => total + row[field], 0)
  const toolBlock = (block: any): string | null => {
    if (!exactly(block, ["tool_calls_recorded", "skill_tool_calls", "skill_loads", "by_skill", "by_agent", "by_work"])) return "tool block keys"
    if (!isCount(block.tool_calls_recorded) || !isCount(block.skill_loads) || !exactly(block.skill_tool_calls, ["completed", "error"])
      || !isCount(block.skill_tool_calls.completed) || !isCount(block.skill_tool_calls.error)) return "tool counts"
    for (const [name, rowKeys] of [["by_skill", ["skill", "count", "content_check"]], ["by_agent", ["agent", "count", "content_check"]],
      ["by_work", ["skill", "agent", "work", "count", "content_check"]]] as const) {
      const rows = block[name]
      if (!Array.isArray(rows)) return `${name} is not a list`
      for (const row of rows) {
        if (!exactly(row, [...rowKeys]) || !isCount(row.count) || !check(row.content_check)) return `${name} row`
        if (name === "by_work" && row.work !== null && !exactly(row.work, ["action", "task"])) return "by_work work"
        if (Object.values(row.content_check as Record<string, number>).reduce((a, b) => a + b, 0) !== row.count) return `${name} content check does not add up`
      }
      if (sum(rows, "count") !== block.skill_loads) return `${name} does not add up to skill_loads`
    }
    return null
  }
  const teamBlock = (block: any): string | null => {
    if (!exactly(block, ["entries", "by_agent"]) || !isCount(block.entries) || !Array.isArray(block.by_agent)) return "team block"
    if (!block.by_agent.every((row: any) => exactly(row, ["agent", "entries"]) && isCount(row.entries))) return "team row"
    return sum(block.by_agent, "entries") === block.entries ? null : "team does not add up to entries"
  }
  if (!exactly(body, ["session", "scope", "tracking", "tools", "team"])) return "body keys"
  if (!exactly(body.session, ["handle", "title"]) || !/^[0-9a-f]{64}$/.test(body.session.handle) || !(body.session.title === null || typeof body.session.title === "string")) return "session"
  if (body.scope !== "inclusive" && body.scope !== "own") return "scope"
  if (typeof body.tracking !== "boolean") return "tracking"
  for (const [name, figure, validate] of [["tools", body.tools, toolBlock], ["team", body.team, teamBlock]] as const) {
    if (exactly(figure, ["state"]) && figure.state === "not-counted") continue
    if (!exactly(figure, body.tracking ? ["state", "attributed", "provisional"] : ["state", "recorded"]) || figure.state !== "counted") return `${name} split`
    for (const block of body.tracking ? [figure.attributed, figure.provisional] : [figure.recorded]) {
      const reason = validate(block)
      if (reason) return `${name}: ${reason}`
    }
  }
  return null
}

const sessionIdentity = { handle: "0123456789abcdef".repeat(4), title: "Fix cache expiry" }

describe("reference Recorded activity fixtures (ARS-025 sections 7 and 10)", () => {
  test("the fixture directory holds exactly the bodies this test and the README account for", () => {
    expect(readdirSync(new URL("valid/", directory)).sort()).toEqual([...Object.keys(scenarios).map(name => `${name}.json`)].sort())
    expect(readdirSync(new URL("invalid/", directory)).sort()).toEqual(Object.keys(invalidReasons).map(name => `${name}.json`).sort())
  })

  for (const name of Object.keys(scenarios).filter(name => name !== "unavailable")) {
    test(`valid/${name}.json is exactly the body the calculation and projection give, key order included`, () => {
      const expected = fixture(`valid/${name}.json`)
      const produced = recordedActivity(scenarios[name]!())
      expect(produced).not.toBeNull()
      // The owner adds only the session identity, issued by its own handle table.
      expect(JSON.stringify({ session: expected.session, ...produced })).toBe(JSON.stringify(expected))
      expect(unexpected(expected)).toBeNull()
      expect(keys(expected).filter(key => FORBIDDEN_KEYS.includes(key))).toEqual([])
    })
  }

  test("no fixture contains a private identity by value: Session keys, fact IDs, recorded Action IDs, or the task of work that is not shown", () => {
    for (const name of readdirSync(new URL("valid/", directory))) expect(read(`valid/${name}`), name).not.toContain("private-")
    // The recorded tasks that ARE released appear, verbatim, only as `work.task` of shown work.
    const tasks = (value: unknown): string[] => value && typeof value === "object"
      ? Object.entries(value).flatMap(([key, inner]) => key === "work" && inner && typeof inner === "object" ? [String((inner as { task: unknown }).task)] : tasks(inner)) : []
    expect(tasks(fixture("valid/same-work-distinct-groups-recorded.json")).sort()).toEqual(["t1", "t1", "t2"])
  })

  test("same-work-distinct-groups-recorded keeps equal work as separate rows, and a row with work null has no task", () => {
    const rows = fixture("valid/same-work-distinct-groups-recorded.json").tools.recorded.by_work
    expect(rows).toHaveLength(4)
    expect(rows[0].work).toEqual({ action: "Cache", task: "t1" })
    expect(rows[2].work).toEqual({ action: "Cache", task: "t1" })
    expect(rows[3].work).toBeNull()
    expect(rows[0].content_check).not.toEqual(rows[2].content_check)
  })

  test("valid/unavailable.json is the one unavailable body, byte for byte, and the calculation gives no body of its own", () => {
    expect(scenarios["unavailable"]!()).toEqual({ status: "unavailable" })
    expect(recordedActivity(scenarios["unavailable"]!())).toBeNull()
    expect(read("valid/unavailable.json").trimEnd()).toBe(UNAVAILABLE_BODY)
  })

  test("the section 10 examples keep their meaning: lookalike groups stay two rows, a provisional zero is recorded, own without tracking is not counted", () => {
    const inclusive = fixture("valid/example-inclusive-tracking.json")
    expect(inclusive.tools.attributed.by_work).toHaveLength(2)
    // Equal rows, two recorded Actions: their recorded Action IDs are never sent, and neither recorded a task.
    expect(inclusive.tools.attributed.by_work[0]).toEqual(inclusive.tools.attributed.by_work[1])
    expect(inclusive.tools.attributed.by_work[0].work).toEqual({ action: "Cache", task: null })
    expect(inclusive.tools.provisional).toEqual({ tool_calls_recorded: 1, skill_tool_calls: { completed: 0, error: 0 }, skill_loads: 0, by_skill: [], by_agent: [], by_work: [] })
    const own = fixture("valid/example-own-recorded-not-counted.json")
    expect(own).toMatchObject({ scope: "own", tracking: false, tools: { state: "not-counted" }, team: { state: "counted", recorded: { entries: 3 } } })
    expect(Object.keys(own.team)).toEqual(["state", "recorded"])
  })

  test("the identity in every valid body is the closed {handle, title} pair, with a null title allowed", () => {
    for (const name of Object.keys(scenarios).filter(name => name !== "unavailable")) {
      const body = fixture(`valid/${name}.json`)
      expect(Object.keys(body.session)).toEqual(["handle", "title"])
      expect(body.session.handle).toMatch(/^[0-9a-f]{64}$/)
    }
    expect(fixture("valid/not-counted.json").session.title).toBeNull()
    expect(fixture("valid/example-inclusive-tracking.json").session).toEqual(sessionIdentity)
  })
})

// Each invalid body breaks exactly one rule the page checks. All of them must be rejected, each for its own reason.
const invalidReasons: Record<string, string> = {
  "breakdown-sum-violation": "by_skill does not add up to skill_loads",
  "content-check-sum-violation": "by_work content check does not add up",
  "team-sum-violation": "team does not add up to entries",
  "extra-key": "body keys",
  "half-split": "tools split",
  "mixed-split": "tools split",
  "split-without-tracking": "tools split",
}
describe("invalid bodies to refuse as an unexpected answer (ARS-025 section 7), by a test-local copy of the page checks", () => {
  for (const [name, reason] of Object.entries(invalidReasons)) {
    test(`invalid/${name}.json is rejected: ${reason}`, () => {
      expect(unexpected(fixture(`invalid/${name}.json`))).toContain(reason)
    })
  }

  test("the page's check accepts every body the real calculation gives, tracking on or off, inclusive or own, so the fixtures are not the only valid ones", () => {
    const { root, child } = releaseFamily()
    const results = [family(true, root, child), family(false, root, child), ownOnly(true, root), ownOnly(false, root), family(true, session("private-session-root"), session("private-session-child"))]
    for (const result of results) {
      const produced = recordedActivity(result)!
      expect(unexpected({ session: sessionIdentity, ...produced })).toBeNull()
    }
  })

  test("the check really detects each rule: a valid body with one value altered is refused", () => {
    const valid = fixture("valid/inclusive-tracking.json")
    const alter = (change: (body: any) => void) => { const copy = structuredClone(valid); change(copy); return unexpected(copy) }
    expect(unexpected(valid)).toBeNull()
    expect(alter(body => { body.tools.attributed.skill_loads += 1 })).toContain("does not add up")
    expect(alter(body => { body.tools.provisional.by_agent[0].count += 1 })).not.toBeNull()
    expect(alter(body => { body.team.provisional.entries += 1 })).toContain("team does not add up")
    expect(alter(body => { body.session.handle = body.session.handle.toUpperCase() })).toBe("session")
    expect(alter(body => { body.session.title = 7 })).toBe("session")
    expect(alter(body => { body.scope = "family" })).toBe("scope")
    expect(alter(body => { delete body.tools.provisional })).toBe("tools split")
  })
})
