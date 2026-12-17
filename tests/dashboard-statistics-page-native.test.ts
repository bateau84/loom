import { test, expect, setSystemTime } from "bun:test"
import { Observer } from "../src/context.js"
import { CATALOG_HEADER } from "../src/dashboard-listener.js"
import type { Actor } from "../src/model.js"
import { entriesOf, FakeNode, json, openTab, until, withSite, withinNode as within, type Intercept, type Tab, titleOf, named, NO_TITLE } from "./helpers/fake-browser.js"
import { nativeInventory } from "./helpers/fake-native-inventory.js"
import type { WitnessedJournal } from "./helpers/witnessed-journal.js"

// ARS-020 on the page: the real page script, the real listener, the real Session journal owner and the real statistics projection over a
// real Store and ledger. Only the host's Session reads and the browser are simulated. Rows are written through the Store's own
// operations and the real observer. A case that changes an answer starts from the owner's real answer and changes one thing.

const STATISTICS = "/catalog/session/statistics"
const actor = (session: string, agent = "coder"): Actor => ({ session_id: session, agent })
const iso = (seconds: number) => new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + seconds * 1000).toISOString()
const at = <T>(time: string, work: () => T): T => { setSystemTime(new Date(time)); try { return work() } finally { setSystemTime() } }
const observers = new WeakMap<object, Observer>()
/** One tool call through the real observer, started at `time` and finished a second later. */
function call(site: WitnessedJournal, session: string, agent: string, id: string, tool = "bash", time = 0, status: "completed" | "error" = "completed") {
  if (!observers.has(site)) observers.set(site, new Observer(site.store))
  const observer = observers.get(site)!
  const event = { sessionID: session, agent, messageID: `message-${id}`, id, tool, input: { command: "INPUT-SECRET" } }
  at(iso(time), () => observer.before(event as never))
  at(iso(time + 1), () => observer.after({ ...event, status, ...(status === "completed" ? { result: { content: "RESULT-SECRET" } } : { error: { message: "ERROR-SECRET" } }) } as never, true))
}
type Scope = { action_id: string; node_id?: string } | undefined
/** A skill-load receipt as the plugin writes it: a skill-load-result observation under the Session's selected work. */
const load = (site: WitnessedJournal, session: string, agent: string, skill: string, time: number, scope?: Scope, present?: boolean) =>
  at(iso(time), () => site.store.observe(actor(session, agent), scope, { phase: "skill-load-result", skill_id: skill, ...(present === undefined ? {} : { registered_content_present: present }) }))
const action = (site: WitnessedJournal, session: string, title: string, tasks: string[]) => {
  const created = site.store.create(title, "GOAL-SECRET", actor(session))
  site.store.savePlan(created.id, 0, tasks.map(id => ({ id, kind: "task" as const, title: "Task " + id })), actor(session))
  return created
}

/** The fixed words ARS-020 says the page shows unchanged. */
const NOTES = [
  "Counts are Loom's records of completed native skill tool calls that returned skill text. A load is not proof that the skill was applied.",
  "Work is the Action and task selected in the Session when the call started.",
  "A child is OpenCode's creation-time child of the Session. It is not proof which call started it.",
  "Children this site cannot read, children beyond 50, and a child's own children are not included, and their number is not shown.",
]

/** `ses_p` (Session 1) with children `ses_a` (2, loads and calls), `ses_b` (3, calls and no load) and `ses_n` (4, nothing recorded). */
function family(site: WitnessedJournal) {
  const first = action(site, "ses_p", "Cache fix", ["t1", "t2"]), second = action(site, "ses_p", "Cache fix", ["t1"]) // Two Actions with one title.
  let time = 0
  for (let i = 0; i < 3; i++) call(site, "ses_p", i % 2 ? "reviewer" : "coder", `p${i}`, "bash", time += 2, i === 2 ? "error" : "completed")
  call(site, "ses_p", "coder", "s1", "skill", time += 2); call(site, "ses_p", "coder", "s2", "skill", time += 2); call(site, "ses_p", "coder", "s3", "skill", time += 2, "error")
  load(site, "ses_p", "coder", "systematic-debugging", time += 2, { action_id: first.id, node_id: "t1" }, true)
  load(site, "ses_p", "coder", "systematic-debugging", time += 2, { action_id: first.id, node_id: "t1" }, false)
  load(site, "ses_p", "coder", "systematic-debugging", time += 2, { action_id: second.id, node_id: "t1" }, true)
  load(site, "ses_p", "reviewer", "software-engineering", time += 2, { action_id: first.id }, undefined)
  load(site, "ses_p", "coder", "software-engineering", time += 2, undefined, true)
  call(site, "ses_a", "coder", "a1", "skill", time += 2); load(site, "ses_a", "coder", "test-driven-development", time += 2, undefined, true)
  call(site, "ses_b", "coder", "b1", "bash", time += 2)
  return { first, second }
}
const SESSIONS = [{ id: "ses_p" }, { id: "ses_a", parentID: "ses_p" }, { id: "ses_b", parentID: "ses_p" }, { id: "ses_n", parentID: "ses_p" }]

const state = (tab: Tab) => tab.history.state as Record<string, any>
const posts = (tab: Tab) => tab.sent.filter(request => request.path === STATISTICS)
const panel = (tab: Tab) => tab.dom.get("stats")
/** The panel's text, one member at a time: the member items are the `member` list items of the nested hierarchy. */
const members = (tab: Tab) => tab.dom.get("stats-members").descendants().filter(node => node.tag === "li" && node.className === "member")
// A Session shown by name reads as its title; every other node reads as its text.
const textOf = (node: FakeNode) => titleOf(node)
/** The member's own text lines, without the members nested under it. */
const own = (item: FakeNode) => item.children.filter(child => child.tag !== "ul").map(textOf)
const rows = (item: FakeNode, title: string) => {
  const heading = item.descendants().find(node => node.tag === "p" && node.className === "tag" && node.textContent === title)
  return (heading?.parent?.descendants().filter(node => node.tag === "li") ?? []).map(textOf)
}
/** Opens the Session the rail lists under `label`. `shown` is what its heading says once it is open: its title, unless a read of it says it has none. */
async function openSession(tab: Tab, label: string, shown = label) {
  await until("list", () => tab.dom.labels().length > 0)
  tab.open(label)
  await until(`${label} journal`, () => tab.dom.views()[0] === "session" && titleOf(tab.dom.get("h-session")) === shown)
}
/** The summary's measure rows at the top of the Session: [name, value] pairs, none while it is reading or has nothing to count. */
const figures = (tab: Tab) => tab.dom.get("activity-figures").children.map(row => [row.children[0]!.textContent, row.children[1]!.textContent])
const loaded = (tab: Tab) => until("statistics", () => tab.dom.text("stats-status").startsWith("Read by this page"))
const mutate = (origin: string, route: string, change: (body: any) => any): Intercept => (path, body) => {
  if (path !== route) return
  return fetch(`${origin}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body })
    .then(async real => json(change(await real.json())))
}

test("the Session and its direct children are one hierarchy with separate breakdowns by skill, agent and work, read from the one gated route", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const tab = await openTab(origin)
    await openSession(tab, "Session 1")
    await loaded(tab)
    // One request for this Session, by its opaque handle, with the catalog gate.
    expect(posts(tab).length).toBe(1)
    expect(JSON.parse(posts(tab)[0]!.body)).toEqual({ handle: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(posts(tab)[0]!.headers).toEqual({ "Content-Type": "application/json", "X-Loom-Catalog": "1" })
    expect(panel(tab).hidden).toBe(false)
    expect(panel(tab).open).toBe(true) // The viewport here is wide: the supporting column is beside the journal.
    expect(tab.dom.text("stats-summary")).toBe("Skill-load records · 5 loads in this Session · 3 child Sessions")
    expect(tab.dom.text("stats-status")).toMatch(/^Read by this page at .+ \(.+\)\. It does not update while this page is open; open the Session again to read it again\.$/)
    // The hierarchy: the selected Session, with its children nested under it, in the host's order.
    const all = members(tab)
    expect(all.map(item => titleOf(item.children[1]!))).toEqual(["Session 1", "Session 2", "Session 3", "Session 4"])
    expect(all.map(item => item.children[0]!.textContent)).toEqual(["This Session", "Child Session", "Child Session", "Child Session"])
    const [selected, a, b, n] = all as [FakeNode, FakeNode, FakeNode, FakeNode]
    expect(selected.children.at(-1)!.className).toBe("kids")
    expect(selected.children.at(-1)!.children.length).toBe(3)
    expect(a.parent!.className).toBe("kids")
    // The Session's own numbers: loads, every recorded tool call and the skill tool calls apart from them.
    expect(own(selected).slice(0, 5)).toEqual(["This Session", "Session 1", "Skill loads recorded: 5", "Tool calls recorded: 6 (any tool)", "Skill tool calls: 2 completed, 1 ended in error"])
    // Three separate breakdowns. The first two are sums of the groups below them; the third has one row per recorded group.
    expect(rows(selected, "Skill loads by skill")).toEqual(["systematic-debugging3 loads", "software-engineering2 loads"])
    expect(rows(selected, "Skill loads by agent")).toEqual(["coder4 loads", "reviewer1 load"])
    // One row per recorded group. The two Actions titled "Cache fix" are ordered by an identity the page never sees, so the rows are compared as a set.
    const work = rows(selected, "Skill loads by work, one row per recorded group")
    expect([...work].sort()).toEqual([
      "No work shownSkill: software-engineering · Agent: coder1 loadWhen Loom checked the installed skill text: 1 included.",
      "Work: Cache fix · no task selectedSkill: software-engineering · Agent: reviewer1 loadWhen Loom checked the installed skill text: 1 not checked.",
      "Work: Cache fix · task t1Skill: systematic-debugging · Agent: coder1 loadWhen Loom checked the installed skill text: 1 included.",
      "Work: Cache fix · task t1Skill: systematic-debugging · Agent: coder2 loadsWhen Loom checked the installed skill text: 1 included, 1 not included.",
    ].sort())
    // Within the wire's order a group with no work follows the work of the same skill and agent, and skills come in alphabetical order.
    expect(work.map(row => row.split("Skill: ")[1]!.split(" · ")[0])).toEqual(["software-engineering", "software-engineering", "systematic-debugging", "systematic-debugging"])
    // The children are members of their own, and "no load" is a number while "nothing recorded" is not one.
    expect(own(a).slice(0, 5)).toEqual(["Child Session", "Session 2", "Skill loads recorded: 1", "Tool calls recorded: 1 (any tool)", "Skill tool calls: 1 completed, 0 ended in error"])
    expect(rows(a, "Skill loads by skill")).toEqual(["test-driven-development1 load"])
    expect(own(b)).toEqual(["Child Session", "Session 3", "Skill loads recorded: 0", "Tool calls recorded: 1 (any tool)", "Skill tool calls: 0 completed, 0 ended in error"])
    expect(rows(b, "Skill loads by skill")).toEqual([])
    expect(own(n)).toEqual(["Child Session", "Session 4", "Not counted: Loom recorded no tool calls for this Session"])
    expect(n.textContent).not.toContain("Skill loads recorded")
    // The fixed words, unchanged and visible, and no total over the Sessions.
    const body = tab.dom.text("stats-body")
    for (const note of NOTES) expect(body).toContain(note)
    expect(body).toContain("A row with no work shown is not a statement that none was selected")
    expect(panel(tab).textContent).not.toMatch(/total|recursive|full tree|grandchild|dispatch|duration|edited/i)
    // Nothing is hidden in an attribute or a tooltip, and nothing internal or secret is on the page.
    for (const node of panel(tab).descendants()) for (const name of node.attributes.keys()) expect(["class", "id", "href", "hidden", "open", "role"]).toContain(name)
    const text = tab.dom.all().join("\n")
    for (const leaked of ["ses_p", "ses_a", "INPUT-SECRET", "RESULT-SECRET", "ERROR-SECRET"]) expect(text).not.toContain(leaked)
    expect(panel(tab).textContent).not.toContain("GOAL-SECRET") // Related Actions shows an Action's goal; the records show only its title.
  }, { plans: true })
})

test("identical shown work stays in separate rows, and several rows with no shown work are never merged", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const tab = await openTab(origin, mutate(origin, STATISTICS, body => {
      // From the owner's real answer: add a second group with no work that looks like the first one.
      const mine = body.members[0]
      const unscoped = mine.groups.find((group: any) => group.work === null)
      mine.groups.push({ ...unscoped, content_check: { ...unscoped.content_check } })
      mine.skill_loads += unscoped.count
      return body
    }))
    await openSession(tab, "Session 1")
    await loaded(tab)
    const work = rows(members(tab)[0]!, "Skill loads by work, one row per recorded group")
    // The two Actions titled "Cache fix" are two rows with the same shown work; the two work-less rows are two rows.
    expect(work.filter(row => row.startsWith("Work: Cache fix · task t1Skill: systematic-debugging · Agent: coder")).length).toBe(2)
    expect(work.filter(row => row.startsWith("No work shown")).length).toBe(2)
    expect(rows(members(tab)[0]!, "Skill loads by skill")).toEqual(["software-engineering3 loads", "systematic-debugging3 loads"])
  }, { plans: true })
})

test("a count the answer does not give is shown as not counted, never as 0: an uncounted child, a child with nothing recorded, and a host that cannot read children", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const tab = await openTab(origin, mutate(origin, STATISTICS, body => {
      body.members[2] = { session: body.members[2].session, relation: "child", counted: false }
      body.members[3] = { session: body.members[3].session, relation: "child", counted: false }
      return body
    }))
    await openSession(tab, "Session 1")
    await loaded(tab)
    const [, a, b, n] = members(tab) as [FakeNode, FakeNode, FakeNode, FakeNode]
    expect(own(a)).toContain("Skill loads recorded: 1")
    for (const item of [b, n]) {
      expect(own(item).slice(0, 2)).toEqual(["Child Session", item === b ? "Session 3" : "Session 4"])
      expect(own(item)[2]).toBe("Not counted: this answer reached the most records Loom adds up at once, so no number is shown for this Session. That is not zero.")
      expect(item.textContent).not.toMatch(/Skill loads recorded|Tool calls recorded|: 0/)
    }
    expect(tab.dom.text("stats-summary")).toBe("Skill-load records · 5 loads in this Session · 3 child Sessions")
  }, { plans: true })
  // An unqualified host reads no children and says so; that is not a statement that there are none.
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const tab = await openTab(origin)
    await openSession(tab, "Session 1")
    await loaded(tab)
    expect(members(tab).length).toBe(1)
    expect(tab.dom.visible("stats-children")).toBe(true)
    expect(tab.dom.text("stats-children")).toBe("Loom can't read child Sessions from this host, so none are listed. That is not a statement that there are none.")
    expect(tab.dom.text("stats-summary")).toBe("Skill-load records · 5 loads in this Session")
  }, { plans: true, familyQualified: false })
  // A readable host with no child says so plainly, and a Session with nothing recorded is not counted.
  await withSite(nativeInventory([{ id: "ses_p" }]), async (origin) => {
    const tab = await openTab(origin)
    await openSession(tab, "Session 1")
    await loaded(tab)
    expect(own(members(tab)[0]!)).toEqual(["This Session", "Session 1", "Not counted: Loom recorded no tool calls for this Session"])
    expect(tab.dom.text("stats-children")).toBe("No direct child Session is counted here.")
    expect(tab.dom.text("stats-summary")).toBe("Skill-load records · not counted")
  })
})

test("unavailable, unreachable and malformed answers show one plain status with no numbers, and leave the journal usable", async () => {
  const unusable = (label: string, change: (body: any) => any, expected: RegExp) => ({ label, change, expected })
  const variants = [
    unusable("an extra key", body => ({ ...body, extra: 1 }), /unexpected answer/),
    unusable("another Session's handle", body => ({ ...body, session: { handle: "f".repeat(64), title: "Session 1" } }), /unexpected answer/),
    unusable("the retired label", body => ({ ...body, session: { handle: body.session.handle, label: "Session 1" } }), /unexpected answer/),
    unusable("a title with a line break", body => { body.members[1].session = { ...body.members[1].session, title: "Run\ntests" }; return body }, /unexpected answer/),
    unusable("a member title over 512 units", body => { body.members[1].session = { ...body.members[1].session, title: "x".repeat(513) }; return body }, /unexpected answer/),
    unusable("group counts that do not add up", body => { body.members[0].skill_loads += 1; return body }, /unexpected answer/),
    unusable("null although calls were recorded", body => { body.members[2].skill_loads = null; return body }, /unexpected answer/),
    unusable("zero although nothing was recorded", body => { body.members[3] = { ...body.members[3], skill_loads: 0 }; return body }, /unexpected answer/),
    unusable("a counted child after an uncounted one", body => { body.members[1] = { session: body.members[1].session, relation: "child", counted: false }; return body }, /unexpected answer/),
    unusable("a selected Session that is not counted", body => { body.members[0] = { session: body.members[0].session, relation: "selected", counted: false }; return body }, /unexpected answer/),
    unusable("a count that is text", body => { body.members[0].tool_calls_recorded = "6"; return body }, /unexpected answer/),
    unusable("a negative count", body => { body.members[1].tool_calls_recorded = -1; return body }, /unexpected answer/),
    unusable("skill calls beyond the calls recorded", body => { body.members[0].skill_tool_calls.completed = 99; return body }, /unexpected answer/),
    unusable("a content check that does not add up", body => { body.members[0].groups[0].content_check.included += 1; return body }, /unexpected answer/),
    unusable("a repeated child", body => { body.members[2].session = body.members[1].session; return body }, /unexpected answer/),
    unusable("a child that is not a child", body => { body.members[1].relation = "selected"; return body }, /unexpected answer/),
    unusable("an agent that is not a name", body => { body.members[0].groups[0].agent = "<img src=x onerror=alert(1)>"; return body }, /unexpected answer/),
  ]
  // One site serves every case (the answers differ per tab), so each variant stays its own case without paying for its own Store and listener.
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    for (const variant of variants) {
      const tab = await openTab(origin, mutate(origin, STATISTICS, variant.change))
      await openSession(tab, "Session 1")
      await until(`${variant.label}: status`, () => tab.dom.text("stats-status") !== "Reading skill-load records…")
      expect(tab.dom.text("stats-status"), variant.label).toMatch(variant.expected)
      expect(tab.dom.text("stats-status"), variant.label).toContain("so no skill-load records are shown")
      expect(tab.dom.visible("stats-body"), variant.label).toBe(false)
      expect(members(tab), variant.label).toEqual([])
      expect(tab.dom.text("stats-summary"), variant.label).toBe("Skill-load records · unexpected answer")
      expect(tab.dom.text("stats-live"), variant.label).toBe(tab.dom.text("stats-status"))
      // The summary at the top says the same in its own words and shows no number.
      expect(tab.dom.text("activity-state"), variant.label).toBe("Unexpected answer. No recorded activity is shown.")
      expect(figures(tab), variant.label).toEqual([])
      expect(tab.dom.visible("activity-figures"), variant.label).toBe(false)
      expect(tab.dom.visible("activity-read"), variant.label).toBe(false)
      // The journal is untouched: this is not the changed view.
      expect(tab.dom.views(), variant.label).toEqual(["session"])
      expect(tab.dom.visible("journal-view"), variant.label).toBe(true)
    }
    // Unavailable is the owner's own answer: a Session that is not admitted has no records, whatever this instance witnessed.
    const unavailable = await openTab(origin, (path) => path === STATISTICS ? json({ status: "unavailable" }) : undefined)
    // That answer is also an observation about the Session it was asked of: it carries no title (the one body cannot be told apart from "not admitted"),
    // so every name of the Session, the rail's too, now says Title unavailable. The journal itself stays usable.
    await openSession(unavailable, "Session 1", NO_TITLE)
    expect(unavailable.dom.labels()[0]).toBe(NO_TITLE)
    await until("unavailable", () => unavailable.dom.text("stats-status") !== "Reading skill-load records…")
    expect(unavailable.dom.text("stats-status")).toBe("Skill-load records aren't available for this Session right now. That is not a statement that it loaded no skills.")
    expect(unavailable.dom.text("stats-summary")).toBe("Skill-load records · not available")
    expect(unavailable.dom.text("stats-live")).toBe(unavailable.dom.text("stats-status"))
    expect(unavailable.dom.text("activity-state")).toBe("Recorded activity unavailable. That is not a statement that nothing was recorded.")
    expect(figures(unavailable)).toEqual([])
    expect(unavailable.dom.visible("stats-body")).toBe(false)
    expect(unavailable.dom.visible("journal-view")).toBe(true)
    // Unreachable: a named failure, the journal still shown.
    const unreachable = await openTab(origin, path => path === STATISTICS ? Promise.reject(new TypeError("Failed to fetch")) : undefined)
    await openSession(unreachable, "Session 1")
    await until("unreachable", () => unreachable.dom.text("stats-status") !== "Reading skill-load records…")
    expect(unreachable.dom.text("stats-status")).toMatch(/^Skill-load records couldn't be read\. Loom's local site couldn't be reached\./)
    expect(unreachable.dom.text("stats-summary")).toBe("Skill-load records · couldn't be read")
    expect(unreachable.dom.text("stats-live")).toBe(unreachable.dom.text("stats-status"))
    expect(unreachable.dom.text("activity-state")).toMatch(/^Couldn't read recorded activity\. Loom's local site couldn't be reached\./)
    expect(figures(unreachable)).toEqual([])
    expect(members(unreachable)).toEqual([])
    expect(unreachable.dom.views()).toEqual(["session"])
  }, { plans: true })
})

test("an answer for a Session that is no longer on screen is dropped, and the panel never shows another Session's numbers", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const held: Array<() => void> = []
    const tab = await openTab(origin, (path, body) => {
      if (path !== STATISTICS) return
      // The first read is held back until the reader has moved on; later reads are answered at once.
      if (held.length > 0 || posts(tab).length !== 1) return
      return new Promise<Response>(resolve => held.push(() => resolve(fetch(`${origin}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body }))))
    })
    await openSession(tab, "Session 1")
    expect(tab.dom.text("stats-status")).toBe("Reading skill-load records…")
    expect(tab.dom.text("stats-summary")).toBe("Skill-load records · reading")
    expect(tab.dom.visible("stats-body")).toBe(false)
    // Back to the list, then another Session, while the first answer is still outstanding.
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list")
    tab.open("Session 3")
    await until("Session 3", () => tab.dom.views()[0] === "session" && titleOf(tab.dom.get("h-session")) === "Session 3")
    await until("Session 3 records", () => tab.dom.text("stats-status").startsWith("Read by this page"))
    const shown = members(tab).map(textOf)
    const summary = figures(tab)
    expect(own(members(tab)[0]!).slice(0, 3)).toEqual(["This Session", "Session 3", "Skill loads recorded: 0"])
    expect(summary[0]).toEqual(["Skill loads recorded", "0"])
    // Now the first answer arrives. It is for Session 1 and is dropped.
    held.forEach(release => release())
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(members(tab).map(textOf)).toEqual(shown)
    expect(figures(tab)).toEqual(summary)
    expect(titleOf(tab.dom.get("h-session"))).toBe("Session 3")
    expect(tab.dom.text("stats-body")).not.toContain("systematic-debugging")
  }, { plans: true })
})

test("a reply for the Session the reader left through a family link, with no list in between, is dropped by the owner fence", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const gate: Array<() => void> = []
    let first = true
    const tab = await openTab(origin, held(origin, gate, () => first ? !(first = false) : false))
    await openSession(tab, "Session 1")
    await until("first read held", () => gate.length === 1)
    // Session 2 is entered from Session 1's Child Sessions link; its own read is answered at once.
    familyLink(tab, "Session 2").focus()
    familyLink(tab, "Session 2").click()
    await until("Session 2", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    await loaded(tab)
    const shown = members(tab).map(textOf)
    expect(shown.length).toBe(1)
    release(gate) // Session 1's answer arrives now.
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(members(tab).map(textOf)).toEqual(shown)
    expect(own(members(tab)[0]!).slice(0, 3)).toEqual(["This Session", "Session 2", "Skill loads recorded: 1"])
    expect(tab.dom.text("stats-live")).toBe("Skill-load records: 1 load in this Session.")
    expect(figures(tab)[0]).toEqual(["Skill loads recorded", "1"]) // The summary is Session 2's, not the late Session 1 answer's 5.
  }, { plans: true })
})

test("the records arrive without moving focus or what was focused, and the page asks for them again whenever a Session is entered", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const gate: Array<() => void> = []
    const tab = await openTab(origin, (path, body) => {
      if (path !== STATISTICS) return
      return new Promise<Response>(resolve => gate.push(() => resolve(fetch(`${origin}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body }))))
    })
    await until("list", () => tab.dom.labels().length === 4)
    tab.open("Session 1")
    await until("journal", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-view"))
    // Focus is where the arrival put it, and the records are not there yet.
    expect(tab.active()).toBe("h-session")
    const heading = tab.dom.get("h-session")
    gate.splice(0).forEach(release => release())
    await loaded(tab)
    expect(tab.dom.active).toBe(heading)
    // The reader opens a child by its link; the child's records are still outstanding when focus lands on its heading, and their arrival does not move it.
    expect(posts(tab).length).toBe(1)
    const child = tab.dom.get("children").descendants().find(node => node.tag === "a")!
    child.focus()
    child.click()
    await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    const focused = tab.dom.active
    gate.splice(0).forEach(release => release())
    await loaded(tab)
    expect(tab.dom.active).toBe(focused)
    expect(posts(tab).length).toBe(2)
    expect(own(members(tab)[0]!).slice(0, 3)).toEqual(["This Session", "Session 2", "Skill loads recorded: 1"])
    // Back and Forward read the Session again, and each entry keeps whether the records were open.
    panel(tab).open = false
    tab.history.back()
    await until("back", () => titleOf(tab.dom.get("h-session")) === "Session 1")
    gate.splice(0).forEach(release => release())
    await loaded(tab)
    expect(posts(tab).length).toBe(3)
    expect(panel(tab).open).toBe(true)
    panel(tab).open = false
    tab.history.forward()
    await until("forward", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    gate.splice(0).forEach(release => release())
    await loaded(tab)
    expect(posts(tab).length).toBe(4)
    expect(panel(tab).open).toBe(false)
    tab.history.back()
    await until("back again", () => titleOf(tab.dom.get("h-session")) === "Session 1")
    gate.splice(0).forEach(release => release())
    await loaded(tab)
    expect(panel(tab).open).toBe(false)
  }, { plans: true })
})

const held = (origin: string, gate: Array<() => void>, only?: () => boolean): Intercept => (path, body) => {
  if (path !== STATISTICS || (only && !only())) return
  return new Promise<Response>(resolve => gate.push(() => resolve(fetch(`${origin}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body }))))
}
const release = (gate: Array<() => void>) => gate.splice(0).forEach(open => open())
const statsLink = (tab: Tab, label: string) => tab.dom.get("stats-members").descendants().find(node => node.tag === "a" && titleOf(node) === label)!
const familyLink = (tab: Tab, label: string) => tab.dom.get("children").descendants().find(node => node.tag === "a" && titleOf(node) === label)!

test("a child in the records opens its own journal, and the way back returns to the link in the records, not to the Child Sessions link", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const tab = await openTab(origin)
    await openSession(tab, "Session 1")
    await loaded(tab)
    const link = statsLink(tab, "Session 2")
    expect(members(tab)[0]!.children[1]!.descendants().some(node => node.tag === "a")).toBe(false) // The selected Session is not a link to itself.
    expect(link).not.toBe(familyLink(tab, "Session 2"))
    link.focus()
    link.click()
    await until("child journal", () => titleOf(tab.dom.get("h-session")) === "Session 2" && tab.dom.visible("journal-view"))
    expect(tab.dom.text("return")).toBe("Back to Session " + named("Session 1"))
    // The history entry we left names the control that was used, and it is not the Child Sessions link's name.
    const left = tab.history.entries[tab.history.index - 1] as Record<string, any>
    expect(left.focus).toMatch(/^stat:[a-f0-9]{64}$/)
    await loaded(tab)
    expect(own(members(tab)[0]!).slice(0, 3)).toEqual(["This Session", "Session 2", "Skill loads recorded: 1"])
    expect(tab.dom.text("stats-children")).toBe("No direct child Session is counted here.")
    tab.click("return")
    await until("returned", () => titleOf(tab.dom.get("h-session")) === "Session 1")
    await loaded(tab)
    // The panel's own link is focused, the one the reader used, below the breakdowns; the Child Sessions link is not.
    expect(tab.dom.active).toBe(statsLink(tab, "Session 2"))
    expect(tab.dom.active).not.toBe(familyLink(tab, "Session 2"))
    expect(panel(tab).open).toBe(true)
    // The Child Sessions link is still its own control with its own return.
    familyLink(tab, "Session 3").focus()
    familyLink(tab, "Session 3").click()
    await until("Session 3", () => titleOf(tab.dom.get("h-session")) === "Session 3")
    tab.history.back()
    await until("back", () => titleOf(tab.dom.get("h-session")) === "Session 1")
    await loaded(tab)
    expect(tab.dom.active).toBe(familyLink(tab, "Session 3"))
  }, { plans: true })
})

test("an ordinary browser Back restores the link in the records too, but only after the fresh read and only if the reader has not moved on", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const gate: Array<() => void> = []
    let hold = false
    const tab = await openTab(origin, held(origin, gate, () => hold))
    await openSession(tab, "Session 1")
    await loaded(tab)
    const open = async () => {
      statsLink(tab, "Session 3").focus()
      statsLink(tab, "Session 3").click()
      await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 3")
      await loaded(tab)
    }
    // 1. Held read: focus waits on the Session heading, then goes to the link when the records arrive.
    await open()
    hold = true
    tab.history.back()
    await until("back", () => titleOf(tab.dom.get("h-session")) === "Session 1")
    expect(tab.active()).toBe("h-session")
    expect(members(tab)).toEqual([])
    release(gate)
    await loaded(tab)
    expect(tab.dom.active).toBe(statsLink(tab, "Session 3"))
    // 2. The reader moves on before the answer: focus stays where they put it.
    hold = false
    await open()
    hold = true
    tab.history.back()
    await until("back again", () => titleOf(tab.dom.get("h-session")) === "Session 1")
    const moved = tab.dom.get("stats-summary")
    moved.focus()
    release(gate)
    await loaded(tab)
    expect(tab.dom.active).toBe(moved)
  }, { plans: true })
  // The link is no longer in the fresh answer: focus goes to the panel the reader came from, which is visible, not left on a heading.
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    let drop = false
    const tab = await openTab(origin, (path, body) => !drop ? undefined : mutate(origin, STATISTICS, answer => { answer.members.splice(2, 1); return answer })(path, body))
    await openSession(tab, "Session 1")
    await loaded(tab)
    statsLink(tab, "Session 3").focus()
    statsLink(tab, "Session 3").click()
    await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 3")
    await loaded(tab)
    drop = true
    tab.history.back()
    await until("back", () => titleOf(tab.dom.get("h-session")) === "Session 1")
    await loaded(tab)
    expect(members(tab).length).toBe(3)
    expect(tab.dom.active).toBe(tab.dom.get("stats-summary"))
  }, { plans: true })
  // The reader closed the disclosure before leaving, so the link is not on screen when they return: focus goes to its summary.
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const tab = await openTab(origin)
    await openSession(tab, "Session 1")
    await loaded(tab)
    statsLink(tab, "Session 3").focus()
    statsLink(tab, "Session 3").click()
    await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 3")
    tab.history.back()
    await until("back", () => titleOf(tab.dom.get("h-session")) === "Session 1")
    await loaded(tab)
    expect(tab.dom.active).toBe(statsLink(tab, "Session 3"))
    panel(tab).open = false // This history entry now has the records closed; going forward and back brings that back.
    tab.history.forward()
    await until("forward", () => titleOf(tab.dom.get("h-session")) === "Session 3")
    await loaded(tab)
    tab.history.back()
    await until("back again", () => titleOf(tab.dom.get("h-session")) === "Session 1")
    await loaded(tab)
    expect(panel(tab).open).toBe(false)
    expect(tab.dom.active).toBe(tab.dom.get("stats-summary"))
  }, { plans: true })
})

// A deep return (the reading place is far below the Session heading) with the records still being read. The journal has enough entries that
// the heading is wholly above the viewport; the fake browser lays entries out at a fixed height and puts everything else at the top.
async function deepReturn(origin: string, site: WitnessedJournal, gate: Array<() => void>, holdNext: { on: boolean }, width = 1280) {
  const tab = await openTab(origin, held(origin, gate, () => holdNext.on), width)
  tab.dom.rowHeight = width <= 760 ? 200 : 80
  await openSession(tab, "Session 1")
  await loaded(tab)
  const deep = 400 + 25 * tab.dom.rowHeight
  const visible = (node: FakeNode | undefined) => !!node && tab.dom.rect(node).bottom > 0 && tab.dom.rect(node).top < tab.dom.viewportHeight
  const link = statsLink(tab, "Session 2")
  link.focus() // (a browser focuses what is clicked; the fake's focus also scrolls to the top, so the reader goes deep after it)
  tab.dom.window.scrollTo(0, deep)
  expect(visible(tab.dom.get("h-session"))).toBe(false)
  const place = tab.dom.scrollY
  link.click()
  await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 2")
  await loaded(tab)
  holdNext.on = true
  tab.history.back()
  await until("back", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length > 40)
  return { tab, place, visible }
}
const crowd = (site: WitnessedJournal) => { for (let i = 0; i < 40; i++) site.record("ses_p", i % 2 ? "reviewer" : "coder") }

test("a deep held return keeps focus on a visible entry without moving the place, then an unchanged reader lands on the exact link in the records", async () => {
  for (const width of [1280, 320]) {
    await withSite(nativeInventory(SESSIONS), async (origin, site) => {
      crowd(site); family(site)
      const gate: Array<() => void> = [], hold = { on: false }
      const { tab, place, visible } = await deepReturn(origin, site, gate, hold, width)
      // While the records are read: focus is a journal entry the reader can see, the heading is far above, and the reading place is where it was.
      expect(entriesOf(tab)).toContain(tab.dom.active!)
      expect(visible(tab.dom.active), `${width}: interim focus visible`).toBe(true)
      expect(tab.dom.scrollY, `${width}: interim focus did not move the place`).toBe(place)
      expect(members(tab)).toEqual([])
      const interim = tab.dom.active
      // The reader has done nothing: the records arrive and focus goes to the link they used.
      hold.on = false; release(gate)
      await loaded(tab)
      expect(tab.dom.active).toBe(statsLink(tab, "Session 2"))
      expect(tab.dom.active).not.toBe(interim)
    }, { plans: true })
  }
})

test("deliberate input while the records are being read ends the return: no scroll, key, touch or pointer press is followed by a pull back to the link", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    crowd(site); family(site)
    const gate: Array<() => void> = [], hold = { on: false }
    const first = await deepReturn(origin, site, gate, hold)
    for (const input of ["wheel", "touchstart", "keydown", "pointerdown", "mousedown"]) {
      const { tab } = first
      // Each round: a held return, the reader scrolls on to another place with this kind of input, the records arrive.
      const interim = tab.dom.active
      expect(entriesOf(tab), input).toContain(interim!)
      tab.dom.window.dispatch(input, {})
      tab.dom.window.scrollTo(0, 400 + 8 * tab.dom.rowHeight)
      const moved = tab.dom.scrollY
      hold.on = false; release(gate)
      await loaded(tab)
      expect(tab.dom.active, `${input}: focus stays`).toBe(interim)
      expect(tab.dom.scrollY, `${input}: the reader's place stays`).toBe(moved)
      // Back to a deep held return for the next kind of input: open the child again and return.
      tab.dom.window.scrollTo(0, 400 + 25 * tab.dom.rowHeight)
      statsLink(tab, "Session 2").click()
      await until(`child (${input})`, () => titleOf(tab.dom.get("h-session")) === "Session 2")
      await loaded(tab)
      hold.on = true
      tab.history.back()
      await until(`back (${input})`, () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length > 40)
    }
    // The same return with no input is followed by the link: the cancellation above is the reader's, not a side effect of the dance.
    hold.on = false; release(gate)
    await loaded(first.tab)
    expect(first.tab.dom.active).toBe(statsLink(first.tab, "Session 2"))
  }, { plans: true })
})

test("navigating while the records of a return are still being read leaves focus to the new view and the old reply drops", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    crowd(site); family(site)
    const gate: Array<() => void> = [], hold = { on: false }
    const { tab } = await deepReturn(origin, site, gate, hold)
    familyLink(tab, "Session 3").click()
    await until("Session 3", () => titleOf(tab.dom.get("h-session")) === "Session 3")
    hold.on = false
    const here = tab.dom.active
    release(gate) // Session 1's reply arrives after the reader has gone to Session 3.
    await loaded(tab)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(tab.dom.active).toBe(here)
    expect(own(members(tab)[0]!).slice(0, 2)).toEqual(["This Session", "Session 3"])
  }, { plans: true })
})

test("a closed or open disclosure gets one live status outside it for reading, success and failure, and nothing here moves focus", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const html = await (await fetch(`${origin}/`)).text()
    const markup = html.replace(/<script>[\s\S]*<\/script>/, "").replace(/<style>[\s\S]*<\/style>/, "")
    // One polite status for the records, in the page's main area and not inside the disclosure; the status line in the body is not live.
    expect(/<details\b[^>]*id="stats"[\s\S]*?<\/details>/.exec(markup)![0]).not.toMatch(/role="status"|stats-live/)
    expect(markup).toMatch(/<p id="stats-live" class="sr" role="status"><\/p>/)
    const gate: Array<() => void> = []
    const tab = await openTab(origin, held(origin, gate))
    await until("list", () => tab.dom.labels().length > 0)
    const live = tab.dom.get("stats-live")
    expect(live.textContent).toBe("")
    const writes: string[] = []
    const native = Object.getOwnPropertyDescriptor(FakeNode.prototype, "textContent")!
    Object.defineProperty(live, "textContent", { get: () => native.get!.call(live), set: (value: string) => { writes.push(value); native.set!.call(live, value) }, configurable: true })
    tab.open("Session 1")
    await until("session", () => titleOf(tab.dom.get("h-session")) === "Session 1" && tab.dom.visible("journal-view"))
    // Pending: announced when the Session arrives, with the disclosure closed (a reader's disclosure state decides nothing here).
    panel(tab).open = false
    expect(live.textContent).toBe("Reading skill-load records…")
    expect(tab.active()).toBe("h-session")
    release(gate)
    await loaded(tab)
    expect(live.textContent).toBe("Skill-load records: 5 loads in this Session · 3 child Sessions.")
    expect(tab.dom.rendered(live)).toBe(true)
    expect(tab.active()).toBe("h-session")
    // Each update is set from empty, so the same words are announced again for the same Session.
    expect(writes).toEqual(["", "Reading skill-load records…", "", "Skill-load records: 5 loads in this Session · 3 child Sessions."])
  }, { plans: true })
  // Failure while closed: the same live status says why, and the summary agrees.
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const tab = await openTab(origin, path => path === STATISTICS ? json({ status: "unavailable" }) : undefined)
    await openSession(tab, "Session 1", NO_TITLE)
    panel(tab).open = false
    await until("unavailable", () => tab.dom.text("stats-live") !== "Reading skill-load records…")
    expect(tab.dom.text("stats-live")).toBe("Skill-load records aren't available for this Session right now. That is not a statement that it loaded no skills.")
    expect(tab.active()).toBe("h-session")
  }, { plans: true })
})

test("leaving for the Sessions list retires the records: a reply still outstanding paints nothing, and nothing of the Session stays", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const gate: Array<() => void> = []
    const tab = await openTab(origin, held(origin, gate))
    await openSession(tab, "Session 1")
    expect(tab.dom.text("stats-summary")).toBe("Skill-load records · reading")
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 4)
    // Retired the moment the list is shown: no panel, no live text, no member.
    expect(tab.dom.visible("stats")).toBe(false)
    expect(tab.dom.visible("activity")).toBe(false)
    expect(tab.dom.text("stats-live")).toBe("")
    release(gate)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(tab.dom.visible("activity")).toBe(false)
    expect(figures(tab)).toEqual([])
    expect(panel(tab).hidden).toBe(true)
    expect(tab.dom.get("stats-body").hidden).toBe(true)
    expect(members(tab)).toEqual([])
    expect(tab.dom.text("stats-live")).toBe("")
    expect(panel(tab).textContent).not.toContain("systematic-debugging") // (The hidden journal still holds its own entries; the records hold nothing.)
    // The same Session opened again is read afresh and shows its own answer once.
    tab.open("Session 1")
    await until("held", () => tab.dom.views()[0] === "session" && gate.length === 1)
    release(gate)
    await loaded(tab)
    expect(members(tab).length).toBe(4)
    // Browser Back to the list while a read is outstanding is the same: a later reply is dropped.
    tab.click("back")
    await until("list again", () => tab.dom.views()[0] === "list")
    tab.open("Session 1")
    await until("open", () => tab.dom.views()[0] === "session" && gate.length === 1) // (the heading still says Session 1 from before)
    tab.history.back()
    await until("list by history", () => tab.dom.views()[0] === "list")
    release(gate)
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(members(tab)).toEqual([])
    expect(panel(tab).hidden).toBe(true)
  }, { plans: true })
})

test("a Session the page no longer trusts leaves none of its records on the page", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    let bad = false
    const tab = await openTab(origin, path => bad && path === "/catalog/session/timeline" ? json({ status: "ok", surprise: true }) : undefined)
    await openSession(tab, "Session 1")
    await loaded(tab)
    tab.dom.get("children").descendants().find(node => node.tag === "a")!.click()
    await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    await loaded(tab)
    expect(members(tab).length).toBe(1)
    // Back re-reads Session 1; the journal answer is not the closed one, so the page is the changed view and keeps nothing of either Session.
    bad = true
    tab.history.back()
    await until("not trusted", () => tab.dom.views()[0] === "changed")
    expect(tab.dom.visible("stats")).toBe(false)
    expect(members(tab)).toEqual([])
    const text = tab.dom.all().join("\n")
    for (const leaked of ["systematic-debugging", "test-driven-development", "Skill loads recorded"]) expect(text).not.toContain(leaked)
  }, { plans: true })
})

test("the Plan view keeps the Session's records on screen and Timeline reads them again", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const tab = await openTab(origin)
    await openSession(tab, "Session 1")
    await loaded(tab)
    expect(tab.dom.visible("go-plan")).toBe(true)
    tab.click("go-plan")
    await until("plan", () => tab.dom.visible("plan-view"))
    expect(tab.dom.visible("stats")).toBe(true)
    expect(members(tab).length).toBe(4)
    expect(posts(tab).length).toBe(1)
    tab.click("go-timeline")
    await until("timeline", () => tab.dom.visible("timeline-pane") && posts(tab).length === 2)
    await loaded(tab)
    expect(within(tab.dom.get("stats-body"), "ul")).toBeDefined()
  }, { plans: true })
})

// BR-012 own figures, staged: the top of the Session shows this Session's own measures from the same answer as the records below.
// There is no descendant figure or total (the answer cannot support one), and nothing here speaks for any Session below this one.
test("the top of the Session shows its own recorded measures, zero and not counted apart, with no total and no word about descendants", async () => {
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    const html = await (await fetch(`${origin}/`)).text()
    const markup = html.replace(/<script>[\s\S]*<\/script>/, "").replace(/<style>[\s\S]*<\/style>/, "")
    const section = /<section id="activity"[\s\S]*?<\/section>/.exec(markup)![0]
    // Plain text with no live region of its own (the records' one polite status is the only announcement), above the family links, the
    // views and both the journal and the supporting column.
    expect(section).not.toMatch(/role=|aria-live|stats-live/)
    for (const later of ['id="family"', 'id="views"', 'id="columns"']) expect(markup.indexOf('id="activity"')).toBeLessThan(markup.indexOf(later))
    expect(markup.indexOf('id="h-session"')).toBeLessThan(markup.indexOf('id="activity"'))
    const gate: Array<() => void> = []
    const tab = await openTab(origin, held(origin, gate))
    await until("list", () => tab.dom.labels().length === 4)
    expect(tab.dom.visible("activity")).toBe(false) // Not on the Sessions list.
    tab.open("Session 1")
    await until("session", () => tab.dom.views()[0] === "session" && titleOf(tab.dom.get("h-session")) === "Session 1")
    // Reading: a plain status, no figure, nothing invented.
    expect(tab.dom.visible("activity")).toBe(true)
    expect(tab.dom.text("activity-state")).toBe("Reading recorded activity…")
    expect(figures(tab)).toEqual([])
    expect(tab.dom.visible("activity-figures")).toBe(false)
    release(gate)
    await loaded(tab)
    expect(tab.dom.text("h-activity")).toBe("Recorded activity")
    expect(tab.dom.get("activity").children.map(node => node.textContent).slice(1, 2)).toEqual(["This Session"])
    // Exactly the selected Session's own four measures, equal to the ones in the records below, in a definition list.
    expect(figures(tab)).toEqual([["Skill loads recorded", "5"], ["Tool calls recorded (any tool)", "6"], ["Skill tool calls completed", "2"], ["Skill tool calls ended in error", "1"]])
    expect(own(members(tab)[0]!).slice(2, 5)).toEqual(["Skill loads recorded: 5", "Tool calls recorded: 6 (any tool)", "Skill tool calls: 2 completed, 1 ended in error"])
    expect(tab.dom.get("activity-figures").tag).toBe("dl")
    expect(tab.dom.visible("activity-state")).toBe(false) // Nothing to qualify when there is a load.
    expect(tab.dom.text("activity-read")).toMatch(/^Read by this page at .+ \(.+\)\. Not updated while this page is open\.$/)
    // Its words claim nothing about Sessions below: no descendant figure, subtotal, total or child name, and the child's numbers are not in it.
    const text = tab.dom.get("activity").textContent
    expect(text).not.toMatch(/Descendant|descendant|subtotal|total|Child|Session [2-9]/)
    expect(text).toContain("This Session's own records. Sessions below it are not included.")
    // The records below are untouched: the same hierarchy, children and breakdowns.
    expect(members(tab).map(item => titleOf(item.children[1]!))).toEqual(["Session 1", "Session 2", "Session 3", "Session 4"])
    // No role, live region or tab stop was added in the summary; the one polite status still carries the outcome once.
    for (const node of tab.dom.get("activity").descendants()) {
      expect(node.attributes.has("role") || node.attributes.has("aria-live") || node.attributes.has("tabindex")).toBe(false)
    }
    expect(tab.dom.text("stats-live")).toBe("Skill-load records: 5 loads in this Session · 3 child Sessions.")
  }, { plans: true })
  await withSite(nativeInventory(SESSIONS), async (origin, site) => {
    family(site)
    // Recorded zero: tool calls recorded and no load. It is a number, and it says what it means.
    const zero = await openTab(origin)
    await openSession(zero, "Session 3")
    await loaded(zero)
    expect(figures(zero)).toEqual([["Skill loads recorded", "0"], ["Tool calls recorded (any tool)", "1"], ["Skill tool calls completed", "0"], ["Skill tool calls ended in error", "0"]])
    expect(zero.dom.visible("activity-state")).toBe(true)
    expect(zero.dom.text("activity-state")).toBe("0 skill loads: Loom recorded tool calls for this Session but no successful skill load. Skill tool calls may still have run.")
    // Nothing recorded: not counted, never 0 and no measure rows.
    const none = await openTab(origin)
    await openSession(none, "Session 4")
    await loaded(none)
    expect(figures(none)).toEqual([])
    expect(none.dom.visible("activity-figures")).toBe(false)
    expect(none.dom.text("activity-state")).toBe("Not counted: Loom recorded no tool calls for this Session")
    expect(none.dom.get("activity").textContent).not.toMatch(/: 0|\b0\b/)
    expect(none.dom.visible("activity-read")).toBe(false)
    // A late answer after zero is not stale text: moving to another Session replaces it, and a Session with figures hides the zero line.
    const back = await openTab(origin)
    await openSession(back, "Session 3")
    await loaded(back)
    back.click("back")
    await until("list", () => back.dom.views()[0] === "list")
    back.open("Session 1")
    await until("Session 1", () => back.dom.views()[0] === "session" && titleOf(back.dom.get("h-session")) === "Session 1")
    await loaded(back)
    expect(back.dom.visible("activity-state")).toBe(false)
    expect(figures(back)[0]).toEqual(["Skill loads recorded", "5"])
  }, { plans: true })
})

// The summary is above the journal and the Plan and arrives after the Session is shown, so it changes the height above what is being read.
// A browser may anchor scrolling itself, or not (it can be turned off, and an engine may not do it for a Plan); the page holds the
// place on its own. The fake layout models the section's height only for these tests; without the page's hold the place moves.
for (const { width, rowHeight } of [{ width: 1280, rowHeight: 80 }, { width: 320, rowHeight: 200 }]) {
  const seed = (site: WitnessedJournal) => {
    call(site, "ses_p", "coder", "c1", "bash", 0)
    call(site, "ses_p", "coder", "c2", "skill", 2)
    load(site, "ses_p", "coder", "software-engineering", 4, undefined, true)
    for (let i = 0; i < 70; i++) site.record("ses_p", "reviewer")
    action(site, "ses_p", "Long plan", Array.from({ length: 40 }, (_, i) => `t${i}`))
  }
  const enter = async (origin: string, gate: Array<() => void>) => {
    const tab = await openTab(origin, held(origin, gate), width)
    tab.dom.rowHeight = rowHeight
    tab.dom.modelActivity = true
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("journal", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-view") && entriesOf(tab).length > 0)
    expect(tab.dom.text("activity-state")).toBe("Reading recorded activity…")
    expect(gate.length).toBe(1)
    return tab
  }
  test(`the summary arriving late does not move the Timeline entry being read (${width} px)`, async () => {
    await withSite(nativeInventory([{ id: "ses_p" }]), async (origin, site) => {
      seed(site)
      const gate: Array<() => void> = []
      const tab = await enter(origin, gate)
      const topEntry = () => entriesOf(tab).findIndex(item => tab.dom.rect(item).bottom > 0)
      tab.click("more")
      await until("later page", () => entriesOf(tab).length > 50)
      // Deep in the Timeline, with the summary still reading: it grows by four rows and a line when the answer arrives.
      tab.dom.window.scrollTo(0, 400 + 120 + 55 * rowHeight - 30)
      const index = topEntry(), offset = tab.dom.rect(entriesOf(tab)[index]!).top
      expect(index).toBeGreaterThan(40)
      release(gate)
      await loaded(tab)
      expect(figures(tab).length).toBe(4)
      expect(topEntry()).toBe(index)
      expect(tab.dom.rect(entriesOf(tab)[index]!).top).toBe(offset)
      expect(tab.dom.scrollY).toBeGreaterThan(400 + 120 + 55 * rowHeight - 30) // The page moved with the growth: the place is the entry, not the pixel.
    }, { plans: true })
  })
  test(`the summary arriving late does not move the Plan task being read, without help from the engine (${width} px)`, async () => {
    await withSite(nativeInventory([{ id: "ses_p" }]), async (origin, site) => {
      seed(site)
      const gate: Array<() => void> = []
      const tab = await enter(origin, gate)
      // The Plan is chosen while the summary is still being read; its read is not the summary's, which stays outstanding.
      tab.click("go-plan")
      const boxes = () => tab.dom.get("plans").descendants().filter(node => node.className === "task")
      await until("plan", () => tab.dom.visible("plan-view") && boxes().length === 40)
      expect(gate.length).toBe(1)
      expect(posts(tab).length).toBe(1)
      tab.dom.window.scrollTo(0, tab.dom.rect(boxes()[20]!).top + tab.dom.scrollY - 10)
      const reached = tab.dom.scrollY
      const first = () => boxes().findIndex(box => tab.dom.rect(box).bottom > 0)
      const task = first(), where = tab.dom.rect(boxes()[task]!).top
      expect(task).toBeGreaterThan(15)
      release(gate)
      await loaded(tab)
      expect(figures(tab).length).toBe(4)
      expect(first()).toBe(task)
      expect(tab.dom.rect(boxes()[task]!).top).toBe(where)
      expect(tab.dom.scrollY).toBeGreaterThan(reached) // The page moved with the growth: the place is the task, not the pixel.
    }, { plans: true })
  })
  // Still above every entry or task: the reader is waiting at the summary, no anchor is visible, and the viewport must not follow an
  // unseen one down when the answer grows the summary (the first figures stay where they were awaited).
  test(`the summary arriving late leaves a reader still above the Timeline where they were, with its first figures in view (${width} px)`, async () => {
    await withSite(nativeInventory([{ id: "ses_p" }]), async (origin, site) => {
      seed(site)
      const gate: Array<() => void> = []
      const tab = await enter(origin, gate)
      tab.dom.journalBase = 1800 // The first entry starts below the first screen.
      tab.dom.window.scrollTo(0, 400)
      const place = tab.dom.scrollY
      expect(tab.dom.rect(entriesOf(tab)[0]!).top).toBeGreaterThanOrEqual(tab.dom.viewportHeight) // No entry is on screen.
      release(gate)
      await loaded(tab)
      expect(figures(tab).length).toBe(4)
      expect(tab.dom.scrollY).toBe(place)
      expect(tab.dom.rect(entriesOf(tab)[0]!).top).toBeGreaterThanOrEqual(tab.dom.viewportHeight) // Still not pulled to an unseen entry.
    }, { plans: true })
  })
  test(`the summary arriving late leaves a reader still above the Plan where they were, with its first figures in view (${width} px)`, async () => {
    await withSite(nativeInventory([{ id: "ses_p" }]), async (origin, site) => {
      seed(site)
      const gate: Array<() => void> = []
      const tab = await enter(origin, gate)
      tab.click("go-plan")
      const boxes = () => tab.dom.get("plans").descendants().filter(node => node.className === "task")
      await until("plan", () => tab.dom.visible("plan-view") && boxes().length === 40)
      tab.dom.planBase = 1800 // The first task starts below the first screen.
      tab.dom.window.scrollTo(0, 400)
      const place = tab.dom.scrollY
      expect(tab.dom.rect(boxes()[0]!).top).toBeGreaterThanOrEqual(tab.dom.viewportHeight)
      release(gate)
      await loaded(tab)
      expect(figures(tab).length).toBe(4)
      expect(tab.dom.scrollY).toBe(place)
    }, { plans: true })
  })
  // The first entry has just come into view at the bottom of the window: it is a visible anchor and is held.
  test(`an entry or task that has just come into view at the bottom of the window is still held (${width} px)`, async () => {
    for (const pane of ["timeline", "plan"] as const) {
      await withSite(nativeInventory([{ id: "ses_p" }]), async (origin, site) => {
        seed(site)
        const gate: Array<() => void> = []
        const tab = await enter(origin, gate)
        const boxes = () => tab.dom.get("plans").descendants().filter(node => node.className === "task")
        if (pane === "plan") { tab.click("go-plan"); await until("plan", () => tab.dom.visible("plan-view") && boxes().length === 40) }
        const first = () => pane === "plan" ? boxes()[0]! : entriesOf(tab)[0]!
        if (pane === "plan") tab.dom.planBase = 1800; else tab.dom.journalBase = 1800
        tab.dom.window.scrollTo(0, tab.dom.rect(first()).top + tab.dom.scrollY - (tab.dom.viewportHeight - 60))
        const where = tab.dom.rect(first()).top
        expect(where, pane).toBeGreaterThan(0); expect(where, pane).toBeLessThan(tab.dom.viewportHeight)
        release(gate)
        await loaded(tab)
        expect(tab.dom.rect(first()).top, pane).toBe(where)
      }, { plans: true })
    }
  })
}
