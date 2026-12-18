import { test, expect } from "bun:test"
import { entriesOf, FakeNode, hex, json, openTab, titleOf, until, withSite, type Intercept, type Tab } from "./helpers/fake-browser.js"
import { nativeInventory } from "./helpers/fake-native-inventory.js"
import { activityFiles, activityFixture, activityFor, activityText, familyFixture, railOf, shortTimeline, STATISTICS } from "./helpers/recorded-activity-fixtures.js"

// BR-012 / ARS-025 section 7 / DS-004 "Recorded activity across the family", on the page: the real page script and the real listener (which serves only the
// page), with the statistics answer a SHARED FIXTURE of tests/fixtures/ars025-recorded-activity/ served as its file is (no bridge, nothing restated). Where a
// test needs a Session the page chose at run time, only that Session's identity is set; every count and breakdown is the file's. Nothing reads live data.

const X = hex("1"), Y = hex("2")
const RAIL_TITLE = "Fix cache expiry"
const FAILURE = "Loom gave an unexpected answer (status "
const ATTRIBUTED = "Attributed · best effort", PROVISIONAL = "Provisional · Session attribution not established"
const SUBTOTAL = "Subtotal · counted Sessions only", OWN_ONLY = "This Session only · descendant coverage unknown"

type Reply = Response | Promise<Response>
/** A page whose rail lists the Session of `fixture` (its own handle) and whose statistics answer is `reply(request handle, number of requests so far)`. */
async function inSession<T>(fixture: string, body: (tab: Tab, sent: Array<{ handle: string }>) => Promise<T>, options: { viewport?: number; reply?: (handle: string, count: number) => Reply } = {}) {
  const wire = activityFixture(fixture)
  const handle: string = wire.session?.handle ?? X
  return withSite(undefined, async origin => {
    const sent: Array<{ handle: string }> = []
    const tab = await openTab(origin, (path, text) => {
      if (path === "/catalog/sessions") return json(railOf(handle, RAIL_TITLE))
      if (path === "/catalog/session/timeline") return json(shortTimeline(JSON.parse(text).handle, RAIL_TITLE))
      if (path === STATISTICS) { const request = JSON.parse(text) as { handle: string }; sent.push(request); return (options.reply ?? (() => json(activityText(fixture))))(request.handle, sent.length) }
      return json({ status: "unavailable" })
    }, options.viewport, undefined, { bridge: false })
    await until("list", () => tab.dom.labels().length === 2)
    return body(tab, sent)
  })
}
const openIt = async (tab: Tab) => { tab.open(RAIL_TITLE); await until("session", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-view")) }
const settled = (tab: Tab) => until("read", () => tab.dom.text("activity-state") !== "Reading recorded activity…" && tab.dom.text("stats-live") !== "Reading recorded activity…")

// --- What the page shows, as plain data ---
/** The top figures: [measure, qualification, the value or each partition's text]. */
const figures = (tab: Tab) => tab.dom.get("activity-figures").children.map(row => {
  const [term, value] = row.children as [FakeNode, FakeNode]
  return [term.children[0]!.textContent, term.children[1]!.textContent, value.children.length ? value.children.map(part => part.textContent) : [value.textContent]] as const
})
/** The team: each partition's heading and its rows (name, entries). */
const team = (tab: Tab) => tab.dom.get("team").children.map(part => ({ heading: part.children[0]!.textContent, rows: (part.children[1]?.children ?? []).map(item => [item.children[1]!.children[0]!.textContent, item.children[1]!.children[1]!.textContent]) }))
const lists = (tab: Tab) => tab.dom.get("stats-parts").children.map(part => ({
  heading: part.children[0]!.textContent,
  lists: (part.children[1]?.children ?? []).map(box => ({ title: box.children[0]!.textContent, rows: box.children[1]!.children.map(item => item.children.flatMap(line => line.className === "r1" ? line.children.map(part => part.textContent) : [line.textContent])) })),
}))
const rowsOf = (tab: Tab, part: number, title: RegExp) => lists(tab)[part]!.lists.find(list => title.test(list.title))!.rows
const everything = (tab: Tab) => tab.dom.all().join("\n")

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// The shared valid bodies

test("an inclusive tracked answer shows each measure, the team and every breakdown in its attributed and provisional partitions, never as one sum, each with its subtotal", async () => {
  await inSession("valid/inclusive-tracking.json", async (tab, sent) => {
    await openIt(tab); await settled(tab)
    expect(sent).toEqual([{ handle: expect.stringMatching(/^[a-f0-9]{64}$/) }])
    // The name of the Session is the one the statistics answer observed (ARS-022 P3): the request sent last decides.
    expect(titleOf(tab.dom.get("h-session"))).toBe("Release preparation")
    // The top: scope first, then the four measures, each beside its qualification and with BOTH labels, and never a figure for the Session alone.
    expect(tab.dom.text("activity-scope")).toBe("This Session and eligible descendants")
    expect(tab.dom.visible("activity-limit")).toBe(false)
    expect(figures(tab)).toEqual([
      ["Skill loads recorded", SUBTOTAL, [`${ATTRIBUTED}: 3`, `${PROVISIONAL}: 2`]],
      ["Finished tool calls (all tools)", SUBTOTAL, [`${ATTRIBUTED}: 1`, `${PROVISIONAL}: 2`]],
      ["Skill calls completed", SUBTOTAL, [`${ATTRIBUTED}: 1`, `${PROVISIONAL}: 0`]],
      ["Skill calls ended in error", SUBTOTAL, [`${ATTRIBUTED}: 0`, `${PROVISIONAL}: 1`]],
    ])
    expect(tab.dom.text("activity-read")).toMatch(/^Read by this page at .+ \(.+\)\. Not updated while this page is open\.$/)
    expect(tab.dom.visible("activity-state")).toBe(false) // Loads were recorded: nothing to explain.
    expect(tab.dom.visible("activity-retry")).toBe(false)
    // The team: recorded entries by agent from the answer, never the entries loaded, in each partition, most entries first and equal counts in supplied order.
    expect(team(tab)).toEqual([
      { heading: `${ATTRIBUTED}: 5 entries`, rows: [["lead", "3 entries"], ["worker", "2 entries"]] },
      { heading: `${PROVISIONAL}: 4 entries`, rows: [["lead", "2 entries"], ["worker", "2 entries"]] },
    ])
    expect(tab.dom.text("team-scope")).toBe(`This Session and eligible descendants · ${SUBTOTAL}`)
    // The closed summaries keep the scope and both labels; so does the speech.
    expect(tab.dom.text("team-summary")).toBe(`Session team · Recorded entries by agent · ${ATTRIBUTED}: 5 entries; ${PROVISIONAL}: 4 entries · ${SUBTOTAL}`)
    expect(tab.dom.text("stats-summary")).toBe(`Skill-load records · ${ATTRIBUTED}: 3 loads; ${PROVISIONAL}: 2 loads · ${SUBTOTAL}`)
    expect(tab.dom.text("stats-live")).toBe(`Recorded activity. This Session and eligible descendants. ${SUBTOTAL}. Skill loads recorded: ${ATTRIBUTED}: 3 loads; ${PROVISIONAL}: 2 loads. Team entries: ${ATTRIBUTED}: 5 entries; ${PROVISIONAL}: 4 entries.`)
    // The records: each partition on its own, by skill and by agent most loads first, by work in the supplied order, with every content count (zeros kept).
    expect(lists(tab).map(part => part.heading)).toEqual([`${ATTRIBUTED}: 3 loads`, `${PROVISIONAL}: 2 loads`])
    expect(rowsOf(tab, 0, /by skill/)).toEqual([
      ["review", "2 loads", "Skill content check · Included: 1 · Not included: 1 · Not checked: 0"],
      ["plan", "1 load", "Skill content check · Included: 0 · Not included: 0 · Not checked: 1"],
    ])
    expect(rowsOf(tab, 0, /by agent/)).toEqual([
      ["lead", "2 loads", "Skill content check · Included: 1 · Not included: 1 · Not checked: 0"],
      ["worker", "1 load", "Skill content check · Included: 0 · Not included: 0 · Not checked: 1"],
    ])
    expect(rowsOf(tab, 0, /by work/)).toEqual([
      ["No work shown", "Skill: plan · Agent: worker", "1 load", "Skill content check · Included: 0 · Not included: 0 · Not checked: 1"],
      ["Work: Release prep · task t1", "Skill: review · Agent: lead", "2 loads", "Skill content check · Included: 1 · Not included: 1 · Not checked: 0"],
    ])
    expect(rowsOf(tab, 1, /by work/).map(row => row[0])).toEqual(["Work: Release prep · task t1", "Work: Release prep · no task selected"])
    // Nothing identifies a Session, an Action or a fact except the one recorded task of shown work.
    expect(everything(tab)).not.toContain(activityFixture("valid/inclusive-tracking.json").session.handle)
    expect(tab.dom.text("stats-body")).toContain("A row with no work shown is not a statement that none was selected")
    expect(tab.dom.text("stats-body")).toContain("A load is not proof that the skill was applied")
  })
})

test("an inclusive untracked answer shows one figure per measure, one team list and one set of breakdowns, with no attribution label anywhere", async () => {
  await inSession("valid/inclusive-recorded.json", async tab => {
    await openIt(tab); await settled(tab)
    expect(figures(tab).map(row => [row[0], row[1], row[2]])).toEqual([
      ["Skill loads recorded", SUBTOTAL, ["5"]], ["Finished tool calls (all tools)", SUBTOTAL, ["3"]], ["Skill calls completed", SUBTOTAL, ["1"]], ["Skill calls ended in error", SUBTOTAL, ["1"]],
    ])
    expect(team(tab)).toEqual([{ heading: "Recorded: 9 entries", rows: [["lead", "5 entries"], ["worker", "4 entries"]] }])
    expect(lists(tab).map(part => part.heading)).toEqual(["Recorded: 5 loads"])
    expect(tab.dom.text("stats-summary")).toBe(`Skill-load records · 5 loads · ${SUBTOTAL}`)
    expect(tab.dom.text("team-summary")).toBe(`Session team · Recorded entries by agent · 9 entries · ${SUBTOTAL}`)
    expect(everything(tab)).not.toMatch(/Attributed · best effort|Provisional · Session attribution/)
  })
})

test("a recorded zero inside a counted state is a zero, in the partition that has no fact; it is never an absent figure or a not-counted one", async () => {
  await inSession("valid/empty-provisional-partition.json", async tab => {
    await openIt(tab); await settled(tab)
    const rows = figures(tab)
    expect(rows.map(row => row[2].at(-1))).toEqual([`${PROVISIONAL}: 0`, `${PROVISIONAL}: 0`, `${PROVISIONAL}: 0`, `${PROVISIONAL}: 0`])
    expect(rows[0]![2][0]).toBe(`${ATTRIBUTED}: 0`) // A counted tool call, and no successful load.
    expect(rows[1]![2][0]).toMatch(new RegExp(`^${ATTRIBUTED}: [1-9]`))
    expect(lists(tab)[1]!.heading).toBe(`${PROVISIONAL}: 0 loads`)
    expect(lists(tab)[1]!.lists).toEqual([]) // A proven zero has nothing to list.
    expect(team(tab)[1]!.heading).toBe(`${PROVISIONAL}: 0 entries`)
    for (const id of ["activity-state", "team-status", "stats-status"]) expect(tab.dom.text(id)).not.toContain("Not counted")
  })
  await inSession("valid/legacy-only-provisional.json", async tab => {
    await openIt(tab); await settled(tab)
    expect(figures(tab)[0]![2]).toEqual([`${ATTRIBUTED}: 0`, expect.stringMatching(new RegExp(`^${PROVISIONAL}: [1-9]`))])
    expect(lists(tab)[0]!.heading).toBe(`${ATTRIBUTED}: 0 loads`)
    expect(team(tab)[0]!.heading).toBe(`${ATTRIBUTED}: 0 entries`)
  })
})

test("a counted answer with finished tool calls and no successful load says 0 recorded loads in the counted scope, with the figures", async () => {
  const body = activityFixture("valid/inclusive-recorded.json")
  body.tools.recorded = { tool_calls_recorded: 3, skill_tool_calls: { completed: 1, error: 0 }, skill_loads: 0, by_skill: [], by_agent: [], by_work: [] }
  await inSession("valid/inclusive-recorded.json", async tab => {
    await openIt(tab); await settled(tab)
    expect(figures(tab)[0]).toEqual(["Skill loads recorded", SUBTOTAL, ["0"]])
    expect(figures(tab)[1]).toEqual(["Finished tool calls (all tools)", SUBTOTAL, ["3"]])
    expect(tab.dom.visible("activity-state")).toBe(true)
    expect(tab.dom.text("activity-state")).toBe("0 recorded loads in the counted scope: Loom counted finished tool calls but no successful skill load. Skill tool calls may still have run.")
    expect(tab.dom.text("stats-summary")).toBe(`Skill-load records · 0 loads · ${SUBTOTAL}`)
    expect(lists(tab)).toEqual([{ heading: "Recorded: 0 loads", lists: [] }])
  }, { reply: () => json(body) })
})

test("Not counted is a state, shown for tools and for the team apart, with no number and never zero", async () => {
  await inSession("valid/not-counted.json", async tab => {
    await openIt(tab); await settled(tab)
    expect(figures(tab)).toEqual([])
    expect(tab.dom.visible("activity-figures")).toBe(false)
    expect(tab.dom.text("activity-state")).toBe("Not counted: Loom counted no finished tool call and no skill-load receipt in this scope. That is not zero.")
    expect(tab.dom.text("team-status")).toBe("Not counted: Loom counted no journal entry in this scope. That is not zero people and not a statement that nobody worked here.")
    expect(tab.dom.text("stats-status")).toBe("Not counted: Loom counted no finished tool call and no skill-load receipt in this scope. That is not zero.")
    expect(tab.dom.visible("team-body")).toBe(false)
    expect(tab.dom.visible("stats-body")).toBe(false)
    expect(tab.dom.text("team-summary")).toBe("Session team · Not counted · this Session and eligible descendants")
    expect(tab.dom.visible("activity-read")).toBe(false)
    expect(tab.dom.get("desk").textContent + tab.dom.get("activity").textContent).not.toMatch(/\b0\b/)
    // A null title is the one fixed text, and the answer's null is an observation of "no title".
    expect(titleOf(tab.dom.get("h-session"))).toBe("Title unavailable")
  })
  // Tools are not counted while the team is: the two states are judged apart.
  await inSession("valid/tools-not-counted-team-counted.json", async tab => {
    await openIt(tab); await settled(tab)
    expect(tab.dom.text("activity-state")).toContain("Not counted: Loom counted no finished tool call")
    expect(figures(tab)).toEqual([])
    expect(team(tab).map(part => part.heading)).toEqual([expect.stringContaining(`${ATTRIBUTED}: `), expect.stringContaining(`${PROVISIONAL}: `)])
    expect(tab.dom.visible("team-body")).toBe(true)
    expect(tab.dom.visible("stats-body")).toBe(false)
  })
})

test("own figures say the combined figures are unavailable and are this Session only, in place of the inclusive scope, on every figure, the team and the records", async () => {
  await inSession("valid/own-tracking.json", async tab => {
    await openIt(tab); await settled(tab)
    expect(tab.dom.visible("activity-limit")).toBe(true)
    expect(tab.dom.text("activity-limit")).toBe("Combined figures unavailable")
    expect(tab.dom.text("activity-scope")).toBe(OWN_ONLY)
    expect(figures(tab).map(row => row[1])).toEqual([OWN_ONLY, OWN_ONLY, OWN_ONLY, OWN_ONLY])
    expect(figures(tab)[0]![2]).toEqual([`${ATTRIBUTED}: 2`, `${PROVISIONAL}: 1`])
    expect(tab.dom.text("team-scope")).toBe(OWN_ONLY)
    expect(tab.dom.text("team-summary")).toBe(`Session team · Recorded entries by agent · ${ATTRIBUTED}: 3 entries; ${PROVISIONAL}: 2 entries · ${OWN_ONLY}`)
    expect(tab.dom.text("stats-summary")).toBe(`Skill-load records · ${ATTRIBUTED}: 2 loads; ${PROVISIONAL}: 1 load · ${OWN_ONLY}`)
    expect(tab.dom.text("stats-live")).toContain(`Combined figures unavailable. ${OWN_ONLY}.`)
    // No descendant figure, no subtotal and no inclusive wording anywhere: what is unknown is not zero and is not shown at all.
    const text = everything(tab)
    expect(text).not.toContain(SUBTOTAL)
    expect(text).not.toContain("This Session and eligible descendants")
  })
  // Own figures without tracking: the same words, no attribution labels, and tools not counted stay Not counted.
  await inSession("valid/example-own-recorded-not-counted.json", async tab => {
    await openIt(tab); await settled(tab)
    expect(tab.dom.text("activity-limit")).toBe("Combined figures unavailable")
    expect(tab.dom.text("activity-scope")).toBe(OWN_ONLY)
    expect(tab.dom.text("activity-state")).toContain("Not counted")
    expect(figures(tab)).toEqual([])
    expect(team(tab)).toEqual([{ heading: "Recorded: 3 entries", rows: [["coder", "3 entries"]] }])
    expect(tab.dom.text("team-summary")).toBe(`Session team · Recorded entries by agent · 3 entries · ${OWN_ONLY}`)
    expect(everything(tab)).not.toMatch(/Attributed · best effort|Provisional · Session attribution/)
  })
})

test("lookalike groups stay separate rows: equal shown work under different recorded Actions is never merged, and 'No work shown' says it is not 'no work selected'", async () => {
  await inSession("valid/same-work-distinct-groups-recorded.json", async tab => {
    await openIt(tab); await settled(tab)
    const work = rowsOf(tab, 0, /by work/)
    expect(work.map(row => row.slice(0, 3))).toEqual([
      ["Work: Cache · task t1", "Skill: review · Agent: lead", "1 load"],
      ["Work: Cache · task t2", "Skill: review · Agent: lead", "1 load"],
      ["Work: Cache · task t1", "Skill: review · Agent: lead", "1 load"],
      ["No work shown", "Skill: review · Agent: lead", "1 load"],
    ])
    expect(work[0]![3]).toBe("Skill content check · Included: 1 · Not included: 0 · Not checked: 0")
    expect(work[2]![3]).toBe("Skill content check · Included: 0 · Not included: 1 · Not checked: 0") // The same words, a different group, a different check.
    // By skill and by agent are sums of the groups, with the content checks of the groups.
    expect(rowsOf(tab, 0, /by skill/)).toEqual([["review", "4 loads", "Skill content check · Included: 2 · Not included: 1 · Not checked: 1"]])
    expect(tab.dom.text("stats-body")).toContain("rows that look alike can be different work; they are not merged")
    // The recorded task of a row with no shown work is not in the answer and is nowhere on the page.
    expect(everything(tab)).not.toMatch(/private/i)
  })
  await inSession("valid/example-inclusive-tracking.json", async tab => {
    await openIt(tab); await settled(tab)
    // Two equal rows from two recorded Actions: two rows, with a provisional recorded zero beside them.
    const work = rowsOf(tab, 0, /by work/)
    expect(work).toHaveLength(2)
    expect(work[0]).toEqual(work[1])
    expect(work[0]![0]).toBe("Work: Cache · no task selected")
    expect(lists(tab)[1]!.heading).toBe(`${PROVISIONAL}: 0 loads`)
    expect(figures(tab)[1]![2]).toEqual([`${ATTRIBUTED}: 4`, `${PROVISIONAL}: 1`])
  })
})

test("rows are shown by descending count with equal counts in supplied order, and work groups keep the supplied order", async () => {
  const body = activityFixture("valid/inclusive-recorded.json")
  const check = (count: number) => ({ included: 0, not_included: 0, not_checked: count })
  const tools = body.tools.recorded
  tools.skill_loads = 6
  tools.by_skill = [{ skill: "b", count: 1, content_check: check(1) }, { skill: "a", count: 2, content_check: check(2) }, { skill: "c", count: 1, content_check: check(1) }, { skill: "d", count: 2, content_check: check(2) }]
  tools.by_agent = [{ agent: "x", count: 1, content_check: check(1) }, { agent: "y", count: 5, content_check: check(5) }]
  tools.by_work = [{ skill: "b", agent: "x", work: null, count: 1, content_check: check(1) }, { skill: "a", agent: "y", work: null, count: 5, content_check: check(5) }]
  body.team.recorded = { entries: 7, by_agent: [{ agent: "p", entries: 2 }, { agent: "q", entries: 3 }, { agent: "r", entries: 2 }] }
  await inSession("valid/inclusive-recorded.json", async tab => {
    await openIt(tab); await settled(tab)
    expect(rowsOf(tab, 0, /by skill/).map(row => row[0])).toEqual(["a", "d", "b", "c"]) // 2, 2 (a before d as supplied), then 1, 1 (b before c).
    expect(rowsOf(tab, 0, /by agent/).map(row => row[0])).toEqual(["y", "x"])
    expect(rowsOf(tab, 0, /by work/).map(row => row[1])).toEqual(["Skill: b · Agent: x", "Skill: a · Agent: y"]) // Never re-sorted.
    expect(team(tab)[0]!.rows.map(row => row[0])).toEqual(["q", "p", "r"])
  }, { reply: () => json(body) })
})

test("an unavailable answer is one plain status in all three places, with no number, and it is not 'nothing was recorded'", async () => {
  await inSession("valid/unavailable.json", async tab => {
    await openIt(tab); await until("unavailable", () => tab.dom.text("activity-state") !== "Reading recorded activity…")
    expect(tab.dom.text("activity-state")).toBe("Recorded activity unavailable. That is not a statement that nothing was recorded.")
    expect(tab.dom.text("team-status")).toBe("Team counts unavailable. That is not a statement that nobody worked in this Session.")
    expect(tab.dom.text("stats-status")).toBe("Recorded activity unavailable. That is not a statement that no skills were loaded.")
    expect(tab.dom.text("team-summary")).toBe("Session team · not available")
    expect(tab.dom.text("stats-summary")).toBe("Skill-load records · not available")
    expect(figures(tab)).toEqual([])
    expect(tab.dom.visible("activity-retry")).toBe(false) // Not a failed read: there is nothing to retry.
    expect(tab.dom.text("activity-scope")).toBe("")
    expect(tab.dom.get("activity").textContent + tab.dom.get("desk").textContent).not.toMatch(/\b[0-9]+\b/)
    // The unavailable answer about the Session on screen is an observation of "no title", and the journal stays usable.
    expect(titleOf(tab.dom.get("h-session"))).toBe("Title unavailable")
    expect(entriesOf(tab).length).toBe(1)
  })
})

test("every valid body is accepted and shows no raw identifier: no handle, no Action, no private task, and a task only as the one recorded task of shown work", async () => {
  for (const name of activityFiles("valid")) {
    await inSession(`valid/${name}`, async tab => {
      await openIt(tab); await settled(tab)
      expect(everything(tab), name).not.toContain(FAILURE)
      expect(tab.dom.text("activity-state"), name).not.toContain("Unexpected answer")
      const wire = activityFixture(`valid/${name}`)
      const text = everything(tab)
      if (wire.session) expect(text, name).not.toContain(wire.session.handle)
      expect(text, name).not.toMatch(/action_id|node_id|"?id"?:|[0-9a-f]{40,}/)
      // The only task identifiers on the page are the recorded tasks the body itself carries as work.task.
      const tasks = new Set<string>()
      const walk = (value: any) => { if (value && typeof value === "object") for (const [key, inner] of Object.entries(value)) { if (key === "task" && typeof inner === "string") tasks.add(inner); else walk(inner) } }
      walk(wire)
      const shown = [...text.matchAll(/ · task (\S+)/g)].map(match => match[1]!)
      for (const task of shown) expect([...tasks], name).toContain(task)
    })
  }
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// The shared invalid bodies

test("every invalid body is one plain 'Unexpected answer' in all three places, with no number, no breakdown and no title taken from it", async () => {
  for (const name of activityFiles("invalid")) {
    await inSession(`invalid/${name}`, async tab => {
      await openIt(tab); await until(name, () => tab.dom.text("activity-state") === "Unexpected answer. No recorded activity is shown.")
      expect(tab.dom.text("team-status"), name).toBe("Unexpected answer. No team counts are shown.")
      expect(tab.dom.text("stats-status"), name).toBe("Unexpected answer. No recorded activity is shown.")
      expect(tab.dom.text("team-summary"), name).toBe("Session team · unexpected answer")
      expect(tab.dom.text("stats-summary"), name).toBe("Skill-load records · unexpected answer")
      expect(figures(tab), name).toEqual([])
      expect(team(tab), name).toEqual([])
      expect(lists(tab), name).toEqual([])
      expect(tab.dom.visible("team-body"), name).toBe(false)
      expect(tab.dom.visible("stats-body"), name).toBe(false)
      expect(tab.dom.visible("activity-retry"), name).toBe(false) // The host answered: this is not a failed read.
      expect(tab.dom.get("activity").textContent + tab.dom.get("desk").textContent, name).not.toMatch(/\b[0-9]+\b/)
      // An answer that is not the closed wire observes nothing: the name stays the rail's.
      expect(titleOf(tab.dom.get("h-session")), name).toBe(RAIL_TITLE)
      expect(entriesOf(tab).length, name).toBe(1) // The journal is untouched.
    })
  }
})

test("a body the page cannot accept is refused for each rule broken, not only the shared ones: order, a zero that is not counted, a wrong handle, a task that is not a node ID", async () => {
  const refuse = async (label: string, change: (body: any) => void, fixture = "valid/inclusive-tracking.json") => {
    const body = activityFixture(fixture); change(body)
    await inSession(fixture, async tab => {
      await openIt(tab); await until(label, () => tab.dom.text("activity-state") === "Unexpected answer. No recorded activity is shown.")
      expect(figures(tab), label).toEqual([])
    }, { reply: () => json(body) })
  }
  await refuse("keys out of order", body => { const { scope, ...rest } = body; Object.keys(body).forEach(key => delete body[key]); Object.assign(body, rest, { scope }) })
  await refuse("a session of another handle", body => { body.session.handle = "f".repeat(64) })
  await refuse("an unknown scope", body => { body.scope = "family" })
  await refuse("a non-boolean tracking", body => { body.tracking = "yes" })
  await refuse("a counted tools figure with nothing counted", body => {
    for (const key of ["attributed", "provisional"]) Object.assign(body.tools[key], { tool_calls_recorded: 0, skill_loads: 0, by_skill: [], by_agent: [], by_work: [] })
  })
  await refuse("a counted team with no entry", body => { for (const key of ["attributed", "provisional"]) body.team[key] = { entries: 0, by_agent: [] } })
  await refuse("a task that is not a node ID", body => { body.tools.attributed.by_work[1].work.task = "not a node id" })
  await refuse("a negative count", body => { body.tools.attributed.skill_tool_calls.error = -1 })
  await refuse("a fractional count", body => { body.team.attributed.entries = 5.5 })
  await refuse("an agent that is not a name", body => { body.team.attributed.by_agent[0].agent = "a b" })
  await refuse("a title that fails the owner's own checks", body => { body.session.title = "x\ny" })
  await refuse("the retired members answer", body => { body.members = []; body.children_read = true })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Loading, failure and Retry

/** The statistics replies a test releases itself. */
function gate() {
  const waiting: Array<(reply: Reply) => void> = []
  const reply = () => new Promise<Response>(resolve => waiting.push(answer => resolve(answer as Response)))
  return { waiting, reply, release: (answer: Reply) => waiting.splice(0).forEach(open => open(answer)) }
}

test("while recorded activity is read, all three places say so and show no number; then the answer replaces them, and the status is announced once and never takes focus", async () => {
  const held = gate()
  await inSession("valid/inclusive-tracking.json", async tab => {
    await openIt(tab)
    await until("held", () => held.waiting.length === 1)
    expect(tab.dom.text("activity-state")).toBe("Reading recorded activity…")
    expect(tab.dom.visible("activity")).toBe(true)
    expect(figures(tab)).toEqual([])
    expect(tab.dom.text("team-status")).toBe("Reading recorded activity…")
    expect(tab.dom.text("stats-status")).toBe("Reading recorded activity…")
    expect(tab.dom.text("team-summary")).toBe("Session team · reading")
    expect(tab.dom.text("stats-summary")).toBe("Skill-load records · reading")
    expect(tab.dom.text("stats-live")).toBe("Reading recorded activity…")
    expect(tab.dom.visible("activity-retry")).toBe(false)
    expect(tab.active()).toBe("h-session")
    const writes: string[] = []
    const live = tab.dom.get("stats-live"), native = Object.getOwnPropertyDescriptor(FakeNode.prototype, "textContent")!
    Object.defineProperty(live, "textContent", { get: () => native.get!.call(live), set: (value: string) => { writes.push(value); native.set!.call(live, value) }, configurable: true })
    held.release(json(activityText("valid/inclusive-tracking.json")))
    await settled(tab)
    expect(figures(tab).length).toBe(4)
    expect(tab.active()).toBe("h-session")
    // Set again from empty, so the same words are announced again; the live status is outside every disclosure.
    expect(writes).toEqual(["", expect.stringMatching(/^Recorded activity\. This Session and eligible descendants\./)])
    expect(tab.dom.rendered(live)).toBe(true)
    for (const id of ["team-block", "stats"]) expect(tab.dom.get(id).descendants()).not.toContain(live)
  }, { reply: held.reply })
})

test("a failed read says it could not be read, in all three places, with Retry; Retry reads again in place, keeps focus while it reads and falls back to the summary heading when it goes", async () => {
  let mode: "fail" | "hold" | "ok" | "http" = "fail"
  const held = gate()
  await inSession("valid/inclusive-tracking.json", async (tab, sent) => {
    await openIt(tab)
    await until("failed", () => tab.dom.visible("activity-retry"))
    expect(tab.dom.text("activity-state")).toMatch(/^Couldn't read recorded activity\. Loom's local site couldn't be reached\./)
    expect(tab.dom.text("team-status")).toMatch(/^Couldn't read team counts\./)
    expect(tab.dom.text("stats-status")).toMatch(/^Couldn't read recorded activity\./)
    expect(tab.dom.text("team-summary")).toBe("Session team · couldn't be read")
    expect(tab.dom.text("stats-summary")).toBe("Skill-load records · couldn't be read")
    expect(figures(tab)).toEqual([])
    expect(tab.dom.get("activity-retry").tag).toBe("button")
    expect(tab.dom.get("activity-retry").getAttribute("aria-disabled")).toBe("false")
    expect(tab.dom.text("stats-live")).toMatch(/^Couldn't read recorded activity\./)
    expect(sent.length).toBe(1)
    // Retry by keyboard (Enter on a focused button is its click): the old words go at once, the control stays and keeps focus, and a second press does nothing.
    tab.dom.get("activity-retry").focus()
    mode = "hold"
    tab.click("activity-retry")
    await until("reading again", () => held.waiting.length === 1)
    expect(tab.dom.text("activity-state")).toBe("Reading recorded activity…")
    expect(tab.dom.visible("activity-retry")).toBe(true)
    expect(tab.dom.get("activity-retry").getAttribute("aria-disabled")).toBe("true")
    expect(tab.active()).toBe("activity-retry")
    tab.click("activity-retry")
    expect(sent.length).toBe(2)
    // It fails again: still a failed read, Retry still focused and enabled.
    held.release(Promise.reject(new TypeError("Failed to fetch")) as unknown as Response)
    await until("failed again", () => tab.dom.text("activity-state").startsWith("Couldn't read") && tab.dom.get("activity-retry").getAttribute("aria-disabled") === "false")
    expect(tab.active()).toBe("activity-retry")
    // A host that answers with a failing status is a failed read too (not an unexpected answer), and Retry stays.
    mode = "http"
    tab.click("activity-retry")
    await until("status", () => /Loom answered with status 500/.test(tab.dom.text("activity-state")))
    expect(tab.dom.text("activity-state")).toMatch(/^Couldn't read recorded activity\. Loom answered with status 500\./)
    expect(tab.active()).toBe("activity-retry")
    expect(tab.dom.visible("activity-retry")).toBe(true)
    // It works: the figures replace the words, the control is gone, and focus (still on it) goes to the summary's heading.
    mode = "ok"
    tab.click("activity-retry")
    await until("read", () => figures(tab).length === 4)
    expect(tab.dom.visible("activity-retry")).toBe(false)
    expect(tab.active()).toBe("h-activity")
    expect(tab.dom.text("team-summary")).toContain("Recorded entries by agent")
    expect(sent.length).toBe(4)
    expect(new Set(sent.map(request => request.handle)).size).toBe(1) // Always the Session on screen, by its one handle.
    expect(tab.dom.get("h-activity").getAttribute("tabindex")).toBe("-1")
  }, { reply: () => mode === "fail" ? Promise.reject(new TypeError("Failed to fetch")) as unknown as Response : mode === "hold" ? held.reply() : mode === "http" ? json({ status: "oops" }, 500) : json(activityText("valid/inclusive-tracking.json")) })
})

test("a Retry the reader has moved away from does not pull focus back, and a Retry for a Session the reader left changes nothing", async () => {
  let mode: "fail" | "hold" | "ok" = "fail"
  const held = gate()
  await inSession("valid/inclusive-tracking.json", async tab => {
    await openIt(tab)
    await until("failed", () => tab.dom.visible("activity-retry"))
    tab.dom.get("activity-retry").focus()
    mode = "hold"
    tab.click("activity-retry")
    await until("reading again", () => held.waiting.length === 1)
    tab.dom.get("team-summary").focus() // The reader moves on while it reads.
    held.release(json(activityText("valid/inclusive-tracking.json")))
    await until("read", () => figures(tab).length === 4)
    expect(tab.active()).toBe("team-summary")
    // Second Session: fail, retry, leave for the list, and only then let the retry answer.
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list")
    mode = "fail"
    await openIt(tab)
    await until("failed", () => tab.dom.visible("activity-retry"))
    mode = "hold"
    tab.click("activity-retry")
    await until("reading", () => held.waiting.length === 1)
    tab.click("back")
    await until("list again", () => tab.dom.views()[0] === "list")
    mode = "ok"
    held.release(json(activityText("valid/inclusive-tracking.json")))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(tab.dom.visible("activity")).toBe(false)
    expect(figures(tab)).toEqual([])
    expect(tab.dom.text("stats-live")).toBe("")
    expect(tab.dom.views()).toEqual(["list"])
  }, { reply: () => mode === "fail" ? Promise.reject(new TypeError("Failed to fetch")) as unknown as Response : mode === "hold" ? held.reply() : json(activityText("valid/inclusive-tracking.json")) })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Navigation, late retirement and continuity

test("leaving for the Sessions list retires recorded activity everywhere: a reply still outstanding paints nothing, and nothing of the Session stays", async () => {
  const held = gate()
  await inSession("valid/inclusive-tracking.json", async tab => {
    await openIt(tab)
    await until("held", () => held.waiting.length === 1)
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list")
    for (const id of ["activity", "team-block", "stats"]) expect(tab.dom.visible(id), id).toBe(false)
    expect(tab.dom.text("stats-live")).toBe("")
    held.release(json(activityText("valid/inclusive-tracking.json")))
    await new Promise(resolve => setTimeout(resolve, 50))
    for (const id of ["activity", "team-block", "stats"]) expect(tab.dom.visible(id), id).toBe(false)
    expect(figures(tab)).toEqual([]); expect(team(tab)).toEqual([]); expect(lists(tab)).toEqual([])
    expect(tab.dom.text("stats-live")).toBe("")
    // The same Session entered again is read afresh and shows its own answer once.
    await openIt(tab)
    await until("held", () => held.waiting.length === 1)
    held.release(json(activityText("valid/inclusive-tracking.json")))
    await settled(tab)
    expect(figures(tab).length).toBe(4)
    // Browser Back to the list while a read is outstanding is the same.
    tab.click("back"); await until("list", () => tab.dom.views()[0] === "list")
    await openIt(tab); await until("held", () => held.waiting.length === 1)
    tab.history.back(); await until("by history", () => tab.dom.views()[0] === "list")
    held.release(json(activityText("valid/inclusive-tracking.json")))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(figures(tab)).toEqual([]); expect(tab.dom.visible("stats")).toBe(false)
  }, { reply: held.reply })
})

test("an answer for a Session that is no longer on screen is dropped: the panels never show another Session's numbers", async () => {
  const held = gate()
  await withSite(undefined, async origin => {
    const sent: string[] = []
    const tab = await openTab(origin, (path, text) => {
      if (path === "/catalog/sessions") return json({ ...familyFixture("rail/valid/first-page.json"), rows: [{ handle: X, title: "First" }, { handle: Y, title: "Second" }] })
      if (path === "/catalog/session/timeline") return json(shortTimeline(JSON.parse(text).handle, JSON.parse(text).handle === X ? "First" : "Second"))
      if (path === STATISTICS) { const handle = JSON.parse(text).handle as string; sent.push(handle); return held.reply().then(() => json(handle === X ? activityFor("valid/inclusive-tracking.json", X, "First") : activityFor("valid/own-tracking.json", Y, "Second"))) }
      return json({ status: "unavailable" })
    }, undefined, undefined, { bridge: false })
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("First"); await until("first", () => tab.dom.views()[0] === "session" && sent.length === 1)
    tab.click("back"); await until("list", () => tab.dom.views()[0] === "list")
    tab.open("Second"); await until("second", () => tab.dom.views()[0] === "session" && sent.length === 2 && titleOf(tab.dom.get("h-session")) === "Second")
    expect(sent).toEqual([X, Y])
    // Both replies are late, the first's last: the page shows the Second Session's own figures and never the First's.
    const releases = held.waiting.splice(0)
    releases[1]!(json({}) as unknown as Response)
    await until("second shown", () => figures(tab).length === 4)
    expect(tab.dom.text("activity-scope")).toBe(OWN_ONLY)
    const second = everything(tab)
    releases[0]!(json({}) as unknown as Response)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(everything(tab)).toBe(second)
    expect(figures(tab)[0]![2]).toEqual([`${ATTRIBUTED}: 2`, `${PROVISIONAL}: 1`])
    expect(tab.dom.text("activity-limit")).toBe("Combined figures unavailable")
  })
})

test("a Session the page no longer trusts leaves none of its recorded activity on the page", async () => {
  let bad = false
  await withSite(undefined, async origin => {
    const tab = await openTab(origin, (path, text) => {
      if (path === "/catalog/sessions") return json(railOf(activityFixture("valid/inclusive-tracking.json").session.handle, RAIL_TITLE))
      if (path === "/catalog/session/timeline") return bad ? json({ status: "ok", surprise: true }) : json(shortTimeline(JSON.parse(text).handle, RAIL_TITLE))
      if (path === STATISTICS) return json(activityText("valid/inclusive-tracking.json"))
      return json({ status: "unavailable" })
    }, undefined, undefined, { bridge: false })
    await until("list", () => tab.dom.labels().length === 2)
    await openIt(tab); await settled(tab)
    expect(figures(tab).length).toBe(4)
    tab.click("back"); await until("list", () => tab.dom.views()[0] === "list")
    bad = true
    tab.history.forward()
    await until("not trusted", () => tab.dom.views()[0] === "changed")
    for (const id of ["activity", "team-block", "stats"]) expect(tab.dom.visible(id), id).toBe(false)
    expect(figures(tab)).toEqual([]); expect(team(tab)).toEqual([]); expect(lists(tab)).toEqual([])
    expect(tab.dom.text("stats-live")).toBe("")
  })
})

test("the disclosures are native, operated from their summaries without moving focus, and what each history entry had open comes back after Back and Forward", async () => {
  await inSession("valid/inclusive-tracking.json", async tab => {
    await openIt(tab); await settled(tab)
    expect(tab.dom.get("team-block").tag).toBe("details")
    expect(tab.dom.get("stats").tag).toBe("details")
    // Beside the journal: both are open on arrival.
    expect(tab.dom.get("team-block").open).toBe(true)
    expect(tab.dom.get("stats").open).toBe(true)
    tab.dom.get("team-summary").focus()
    tab.click("team-summary") // Enter or Space on a focused summary.
    expect(tab.dom.get("team-block").open).toBe(false)
    expect(tab.active()).toBe("team-summary")
    // The closed summary still carries the scope and both labels.
    expect(tab.dom.text("team-summary")).toContain(ATTRIBUTED)
    expect(tab.dom.text("team-summary")).toContain(PROVISIONAL)
    expect(tab.dom.text("team-summary")).toContain(SUBTOTAL)
    tab.click("back"); await until("list", () => tab.dom.views()[0] === "list")
    tab.history.forward()
    await until("restored", () => tab.dom.views()[0] === "session" && figures(tab).length === 4)
    expect(tab.dom.get("team-block").open).toBe(false) // This entry's own state came back: the team closed, the records as they were.
    expect(tab.dom.get("stats").open).toBe(true)
    // A fresh arrival takes the default again; it is not this entry's.
    tab.click("back"); await until("list2", () => tab.dom.views()[0] === "list")
    await openIt(tab); await settled(tab)
    expect(tab.dom.get("team-block").open).toBe(true)
  })
})

test("the answer arriving never moves focus or what was focused, whether the disclosures are open or closed", async () => {
  const held = gate()
  await inSession("valid/inclusive-tracking.json", async tab => {
    await openIt(tab)
    await until("held", () => held.waiting.length === 1)
    tab.dom.get("stats-summary").focus()
    tab.dom.get("stats").open = false
    held.release(json(activityText("valid/inclusive-tracking.json")))
    await settled(tab)
    expect(tab.active()).toBe("stats-summary")
    expect(tab.dom.get("stats").open).toBe(false)
    expect(tab.dom.text("stats-summary")).toBe(`Skill-load records · ${ATTRIBUTED}: 3 loads; ${PROVISIONAL}: 2 loads · ${SUBTOTAL}`)
    expect(tab.dom.text("stats-live")).toContain("Skill loads recorded")
  }, { reply: held.reply })
})

test("later Timeline pages do not change the team or the records: they are the answer's, not a count of the entries loaded, and they are not read again", async () => {
  await withSite(undefined, async origin => {
    let statistics = 0
    const tab = await openTab(origin, (path, text) => {
      if (path === "/catalog/sessions") return json(railOf(X, RAIL_TITLE))
      if (path === "/catalog/session/timeline") { const request = JSON.parse(text); return json({ ...familyFixture(request.continuation === undefined ? "timeline/valid/retained-tracking-page-1.json" : "timeline/valid/retained-tracking-page-2.json") }) }
      if (path === STATISTICS) { statistics++; return json(activityFor("valid/inclusive-tracking.json", X, RAIL_TITLE)) }
      return json({ status: "unavailable" })
    }, undefined, undefined, { bridge: false })
    await until("list", () => tab.dom.labels().length === 2)
    await openIt(tab); await settled(tab)
    const before = [JSON.stringify(team(tab)), JSON.stringify(lists(tab)), tab.dom.text("team-summary"), tab.dom.text("activity-scope"), JSON.stringify(figures(tab))]
    const entries = entriesOf(tab).length
    tab.click("more")
    await until("later page", () => entriesOf(tab).length > entries)
    expect([JSON.stringify(team(tab)), JSON.stringify(lists(tab)), tab.dom.text("team-summary"), tab.dom.text("activity-scope"), JSON.stringify(figures(tab))]).toEqual(before)
    expect(statistics).toBe(1)
    // The team is entries by agent counted by Loom across every page, so it names agents whatever the pages loaded name (here "worker" never appears in an entry).
    expect(team(tab)[0]!.rows.map(row => row[0])).toEqual(["lead", "worker"])
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Markup and wording

test("the markup keeps recorded activity plain: a heading, no live region of its own, one polite status outside the disclosures, native buttons and disclosures only", async () => {
  await withSite(undefined, async origin => {
    const html = await (await fetch(`${origin}/`)).text()
    const markup = html.replace(/<script>[\s\S]*<\/script>/, "").replace(/<style>[\s\S]*<\/style>/, "")
    const section = /<section id="activity"[\s\S]*?<\/section>/.exec(markup)![0]
    expect(section).not.toMatch(/role=|aria-live|stats-live/)
    expect(section).toMatch(/<h2 id="h-activity" tabindex="-1">Recorded activity<\/h2>/)
    for (const later of ['id="family"', 'id="views"', 'id="columns"']) expect(markup.indexOf('id="activity"')).toBeLessThan(markup.indexOf(later))
    for (const id of ["team-block", "stats"]) expect(new RegExp(`<details\\b[^>]*id="${id}"[\\s\\S]*?</details>`).exec(markup)![0]).not.toMatch(/role="status"|stats-live/)
    expect(markup).toMatch(/<p id="stats-live" class="sr" role="status"><\/p>/)
    // Team, Related Actions and the records in that order in the supporting column.
    expect([markup.indexOf('id="team-block"'), markup.indexOf('id="related"'), markup.indexOf('id="stats"')].every((at, index, all) => at > 0 && (index === 0 || at > all[index - 1]!))).toBe(true)
    // The old own-only wording and the child hierarchy are gone.
    expect(markup).not.toMatch(/Sessions below it are not included|stats-members|stats-children|Agents in loaded entries|loaded entr/)
    expect(markup).toContain("Entries, not people.")
  })
})
