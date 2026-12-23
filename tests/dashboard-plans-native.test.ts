import { test, expect, setSystemTime } from "bun:test"
import { workReference } from "../src/collaboration.js"
import type { Action, Actor, PlanNode } from "../src/model.js"
import { UNAVAILABLE_BODY } from "../src/session-journal.js"
import { entriesOf, FakeNode, hex, json, linksIn, openTab, until, withSite, withinNode as within, type Tab, titleOf, named } from "./helpers/fake-browser.js"
import { nativeInventory, type NativeRow } from "./helpers/fake-native-inventory.js"
import type { RouteSite } from "./helpers/route-site.js"

// DS-004 "Plan · what was intended" and ADR-006 on the page (M2, t2-3): the real page script, the real listener, owner
// module and EngineeringHistory projection over a real Store and witness. Only the native Session list and the browser
// are simulated. Actions, Plans and reports are written through the Store's own operations, as the Loom tools do.

const actor = (session: string, agent = "planner"): Actor => ({ session_id: session, agent })
const node = (id: string, title: string, extra: Partial<PlanNode> = {}): PlanNode => ({ id, kind: "task", title, ...extra })
const at = <T>(iso: string, work: () => T): T => { setSystemTime(new Date(iso)); try { return work() } finally { setSystemTime() } }
const classify = (site: RouteSite, recordID: string) =>
  site.db.query("UPDATE ledger SET data=json_set(data,'$.data.semantic_v1',json('{}')) WHERE id=?").run(recordID)
const UNAVAILABLE = () => new Response(UNAVAILABLE_BODY, { status: 200, headers: { "Content-Type": "application/json" } })

const toggles = (tab: Tab) => tab.dom.get("plans").descendants().filter(item => item.tag === "button")
const taskNames = (tab: Tab) => tab.dom.get("plans").descendants().filter(item => item.className === "name text").map(item => item.textContent)
const panelTitles = (tab: Tab) => tab.dom.get("plans").descendants().filter(item => item.tag === "h3").map(item => item.textContent)
const relatedNames = (tab: Tab) => tab.dom.get("related-list").descendants().filter(item => item.className === "name text").map(item => item.textContent)
const posted = (tab: Tab, path: string) => tab.sent.filter(request => request.path === path)
const planPosts = (tab: Tab) => posted(tab, "/catalog/session/plan")
const state = (tab: Tab) => tab.history.state as Record<string, any>

async function openSession(tab: Tab, label: string, count: number) {
  await until("list", () => tab.dom.labels().length > 0)
  tab.open(label)
  await until(`${label} journal`, () => tab.dom.views()[0] === "session" && titleOf(tab.dom.get("h-session")) === label && (count < 0 || entriesOf(tab).length === count))
}
const showingPlans = (tab: Tab) => tab.dom.views()[0] === "session" && tab.dom.visible("plan-view")
const showingTimeline = (tab: Tab) => tab.dom.views()[0] === "session" && tab.dom.visible("timeline-pane")

// One Session, a hierarchy with every saved detail, an Action that has only a name, and a third that has no Plan.
function seedActions(site: RouteSite, session: string) {
  const a = at("2026-12-10T10:00:00.000Z", () => site.store.create("Fix cache: expiry (v2) <b>& CASE", "Make the TTL honest.\nSecond line", actor(session)))
  site.store.savePlan(a.id, 0, [
    node("m1", "Milestone — ÆØÅ \"quoted\" <i>x</i>", { kind: "phase" }),
    node("fix", "Correct TTL (v2)", { parent: "m1", depends_on: [], outcome: "TTL is honoured\nsecond line", context: "See ticket #12 <script>x</script>", criteria: ["a", "b"], agent: "coder", roles: ["implementation"], skills: ["golang-testing"] }),
    node("bare", "No details", { parent: "m1", depends_on: ["fix"] })], actor(session, "planner"))
  const b = at("2026-12-10T11:00:00.000Z", () => site.store.create("Regression coverage", "goal B", actor(session)))
  site.store.savePlan(b.id, 0, [node("b1", "Beta task"), node("b2", "Beta two")], actor(session, "other"))
  const c = at("2026-12-10T12:00:00.000Z", () => site.store.create("No plan yet", "goal C", actor(session)))
  site.store.record(actor(session, "reviewer"), { action_id: b.id }, { kind: "claim", statement: "REPORT-TEXT-SECRET" })
  site.store.record(actor(session, "reviewer"), { action_id: c.id }, { kind: "claim", statement: "REPORT-TEXT-SECRET" })
  return { a, b, c }
}

const byId = (tab: Tab, id: string) => tab.dom.root.descendants().find(item => item.id === id)!

test("an unplanned Session shows Timeline alone: no Plan control, no disabled tab, no Related Actions and no hint", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }, { id: "ses_1" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    site.record("ses_1", "coder")
    // ses_1 is tied to an Action only through a restricted (classified) row: nothing about it may reach the page.
    const hidden = site.store.create("RESTRICTED-ACTION-TITLE", "RESTRICTED-GOAL", actor("ses_9"))
    classify(site, site.store.record(actor("ses_1", "reviewer"), { action_id: hidden.id }, { kind: "claim", statement: "x" }).id)
    const tab = await openTab(origin)
    for (const label of ["Session 1", "Session 2"]) {
      await openSession(tab, label, 1)
      expect(tab.dom.visible("views")).toBe(false)
      expect(tab.dom.visible("related")).toBe(false)
      expect(tab.dom.visible("related-note")).toBe(false)
      expect(tab.dom.visible("plan-view")).toBe(false)
      expect(tab.dom.views()).toEqual(["session"])
      // Timeline alone: the journal pane is the only view and its heading is the view's name.
      expect(tab.dom.visible("timeline-pane")).toBe(true)
      expect(tab.dom.text("h-timeline")).toBe("Timeline")
      expect(state(tab)).toMatchObject({ view: "session", pane: "timeline", seen: [], hops: 0 })
      expect(tab.dom.all().join("\n")).not.toMatch(/RESTRICTED/)
    }
  }, { plans: true })
})

test("an Action without a saved Plan is listed and says so; Plan is not offered for it alone", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    site.store.create("Just a name", "A goal", actor("ses_0"))
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 1)
    expect(tab.dom.visible("views")).toBe(false)
    expect(tab.dom.visible("related")).toBe(true)
    expect(tab.dom.text("related-summary")).toBe("Related Actions · 1 Action")
    const related = tab.dom.get("related")
    expect(related.open).toBe(false) // Reading depth is the reader's: it opens on request.
    within(related, "summary")!.click()
    expect(relatedNames(tab)).toEqual(["Just a name"])
    const text = tab.dom.text("related-list")
    expect(text).toContain("Goal: A goal")
    expect(text).toContain("State: active · Tied to this Session by: current selection")
    expect(text).toContain("No saved Plan")
    expect(tab.dom.get("related-list").descendants().filter(item => item.tag === "a")).toHaveLength(0)
  }, { plans: true })
})

test("Coverage and limitations kept open on the Timeline is still open after Plan and back by the link, and after browser Back, but not in another Session", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }, { id: "ses_1" }]), async (origin, site) => {
    site.record("ses_0", "coder"); site.record("ses_1", "coder")
    seedActions(site, "ses_0")
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 3)
    const limits = () => tab.dom.get("coverage-limits")
    within(limits(), "summary")!.click()
    expect(limits().open).toBe(true)
    tab.click("go-plan")
    await until("plans", () => showingPlans(tab))
    tab.click("go-timeline")
    await until("timeline again", () => showingTimeline(tab) && entriesOf(tab).length === 3)
    expect(limits().open).toBe(true)
    tab.history.back() // Plan entry
    await until("plan", () => showingPlans(tab))
    tab.history.back() // The first Timeline entry
    await until("first timeline", () => showingTimeline(tab) && entriesOf(tab).length === 3)
    expect(limits().open).toBe(true)
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list")
    tab.open("Session 2")
    await until("other session", () => titleOf(tab.dom.get("h-session")) === "Session 2" && entriesOf(tab).length === 1)
    expect(limits().open).toBe(false)
  }, { plans: true })
})

test("ordinary deep Back in a long Plan restores the place and leaves focus on a control the reader can see, not the heading above", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }, { id: "ses_1" }]), async (origin, site) => {
    site.record("ses_0", "coder"); site.record("ses_1", "coder")
    const a = site.store.create("Long Plan", "goal", actor("ses_0"))
    site.store.savePlan(a.id, 0, Array.from({ length: 60 }, (_, i) => node(`t${i}`, `Task ${i}`, { outcome: `Outcome ${i}` })), actor("ses_0", "planner"))
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 1)
    tab.click("go-plan")
    await until("plan", () => showingPlans(tab) && taskNames(tab).length === 60)
    tab.dom.window.scrollTo(0, 300 + 40 * 40)
    const place = tab.dom.scrollY
    expect(tab.dom.rect(tab.dom.get("h-plan")).bottom).toBeLessThan(0)
    tab.open("Session 2")
    await until("session 2", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    tab.history.back()
    await until("back to the plan", () => showingPlans(tab) && taskNames(tab).length === 60 && titleOf(tab.dom.get("h-session")) === "Session 1")
    expect(tab.dom.scrollY).toBe(place)
    const active = tab.dom.active!
    expect(active).toBeDefined()
    expect(active).not.toBe(tab.dom.get("h-plan"))
    expect(tab.dom.rect(active).bottom).toBeGreaterThan(0)
    expect(tab.dom.rect(active).top).toBeLessThan(tab.dom.viewportHeight)
  }, { plans: true })
})

const boxes = (tab: Tab) => tab.dom.get("plans").descendants().filter(item => item.className === "task")
const topTask = (tab: Tab) => boxes(tab).findIndex(item => tab.dom.rect(item).bottom > 0)

test("ordinary deep Forward to a Plan whose tasks have no details leaves focus on a task at the restored place, which is on screen", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    const a = site.store.create("Plain Plan", "goal", actor("ses_0"))
    site.store.savePlan(a.id, 0, Array.from({ length: 60 }, (_, i) => node(`t${i}`, `Task ${i}`)), actor("ses_0", "planner"))
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 1)
    tab.click("go-plan")
    await until("plan", () => showingPlans(tab) && taskNames(tab).length === 60)
    tab.dom.window.scrollTo(0, 300 + 40 * 40)
    const place = { scrollY: tab.dom.scrollY, task: topTask(tab) }
    expect(tab.dom.rect(tab.dom.get("h-plan")).bottom).toBeLessThan(0)
    tab.history.back() // The Timeline entry, then Forward: an ordinary traversal back into the deep Plan.
    await until("timeline", () => showingTimeline(tab))
    tab.history.forward()
    await until("plan again", () => showingPlans(tab) && taskNames(tab).length === 60)
    expect({ scrollY: tab.dom.scrollY, task: topTask(tab) }).toEqual(place)
    const active = tab.dom.active!
    expect(boxes(tab)).toContain(active) // A task box: programmatically focusable, so the focus ring paints on it, on screen.
    expect(active.getAttribute("tabindex")).toBe("-1")
    expect(tab.dom.rect(active).bottom).toBeGreaterThan(0)
    expect(tab.dom.rect(active).top).toBeLessThan(tab.dom.viewportHeight)
  }, { plans: true })
})

test("ordinary Back to a deep Plan keeps the same task at the top when the layout above it changed (the narrow rail collapsed)", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }, { id: "ses_1" }]), async (origin, site) => {
    site.record("ses_0", "coder"); site.record("ses_1", "coder")
    const a = site.store.create("Long Plan", "goal", actor("ses_0"))
    site.store.savePlan(a.id, 0, Array.from({ length: 60 }, (_, i) => node(`t${i}`, `Task ${i}`, { outcome: `Outcome ${i}` })), actor("ses_0", "planner"))
    const tab = await openTab(origin, undefined, 320)
    await openSession(tab, "Session 1", 1)
    tab.click("go-plan")
    await until("plan", () => showingPlans(tab) && taskNames(tab).length === 60)
    tab.dom.planBase = 300 + 640 // The expanded Browse Sessions list sits above the Plan while the reader is here.
    tab.click("browse")
    tab.dom.window.scrollTo(0, tab.dom.rect(boxes(tab)[15]!).top + tab.dom.scrollY)
    const task = topTask(tab)
    expect(task).toBe(15)
    tab.open("Session 2") // Left in place from the expanded rail.
    await until("session 2", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    tab.dom.planBase = 300 // The rail is collapsed when the Plan is shown again: 640 px less above it.
    tab.history.back()
    await until("back to the plan", () => showingPlans(tab) && taskNames(tab).length === 60 && titleOf(tab.dom.get("h-session")) === "Session 1")
    expect(topTask(tab)).toBe(task)
  }, { plans: true })
})

test("one saved Plan opens directly; several are separate collapsed panels that open independently and are never defaulted or merged", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    const { a, b } = seedActions(site, "ses_0")
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 3) // The recorded fact and the two reports the seed wrote: all of them are the Session's retained facts (ADR-007).
    expect(tab.dom.visible("views")).toBe(true)
    expect(tab.dom.get("go-timeline").getAttribute("aria-current")).toBe("page")
    expect(tab.dom.get("go-plan").getAttribute("aria-current")).toBeNull()
    expect(tab.dom.text("related-summary")).toBe("Related Actions · 3 Actions")
    expect(tab.history.index).toBe(1)
    // Switching views is a destination: one new history entry, the same Session, no request but the fresh reads.
    tab.click("go-plan")
    await until("plan view", () => showingPlans(tab) && toggles(tab).length === 2)
    expect(tab.history.index).toBe(2)
    expect(state(tab)).toMatchObject({ view: "session", pane: "plan", handle: state(tab).handle, seen: [], hops: 1 })
    expect(tab.dom.text("h-plan")).toBe("Plans by Action")
    expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
    expect(tab.active()).toBe("h-plan")
    expect(panelTitles(tab)).toEqual(["Fix cache: expiry (v2) <b>& CASE", "Regression coverage"]) // Verbatim; the Action without a Plan has no panel.
    expect(toggles(tab).map(item => item.getAttribute("aria-expanded"))).toEqual(["false", "false"])
    expect(planPosts(tab)).toHaveLength(0) // Nothing is chosen for the reader, so nothing is read for them.
    expect(tab.dom.get("go-plan").getAttribute("aria-current")).toBe("page")
    expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
    // Expanding is not a destination and reads only that Plan.
    toggles(tab)[1]!.focus()
    toggles(tab)[1]!.click()
    await until("second plan", () => taskNames(tab).length === 2)
    expect(tab.history.index).toBe(2)
    expect(taskNames(tab)).toEqual(["Beta task", "Beta two"])
    expect(toggles(tab).map(item => item.getAttribute("aria-expanded"))).toEqual(["false", "true"])
    expect(planPosts(tab)).toHaveLength(1)
    expect(JSON.parse(planPosts(tab)[0]!.body)).toEqual({ handle: state(tab).handle, action: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(tab.dom.active).toBe(toggles(tab)[1]) // Focus stays on the control that was used.
    toggles(tab)[0]!.focus()
    toggles(tab)[0]!.click()
    await until("first plan", () => taskNames(tab).length === 5)
    // The hierarchy, names and details are as saved. Text is inert: markup in a name is shown, never interpreted.
    expect(taskNames(tab)).toEqual(["Milestone — ÆØÅ \"quoted\" <i>x</i>", "Correct TTL (v2)", "No details", "Beta task", "Beta two"])
    const first = tab.dom.get("plans").children[0]!
    expect(first.descendants().some(item => ["i", "b", "script"].includes(item.tag))).toBe(false)
    const text = first.textContent
    expect(text).toContain("Revision 1 · saved by planner")
    expect(text).toContain("Depends on: Correct TTL (v2) (fix)")
    expect(text).toContain("Phase · m1")
    expect(text).toContain("Task · fix")
    // Details exist only where something was saved, and expand natively.
    const detailed = first.descendants().filter(item => item.tag === "details")
    expect(detailed).toHaveLength(1)
    expect(detailed[0]!.open).toBe(false)
    within(detailed[0]!, "summary")!.click()
    const saved = detailed[0]!.textContent
    for (const part of ["Outcome", "TTL is honoured\nsecond line", "Context", "See ticket #12 <script>x</script>", "Acceptance criteria", "Planned agent", "coder", "Planned roles", "implementation", "Planned skills", "golang-testing"]) expect(saved).toContain(part)
    // Another reader's view, not this one's: no Action ID, no goal prose copied into a Plan, no report text.
    const everything = tab.dom.all().join("\n")
    for (const leaked of [a.id, b.id, "ses_0"]) expect(everything).not.toContain(leaked)
    expect(tab.dom.text("plan-view")).not.toContain("REPORT-TEXT-SECRET") // The Timeline lists the agents' own text; a Plan never copies it.
    expect(JSON.stringify(tab.history.entries)).not.toMatch(/ses_|REPORT-TEXT|Fix cache/)
    // A single readable Plan is opened directly and says "Plan".
  }, { plans: true })
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    const action = site.store.create("Only plan", "goal", actor("ses_0"))
    site.store.savePlan(action.id, 0, [node("t", "Only task")], actor("ses_0"))
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 1)
    tab.click("go-plan")
    await until("direct", () => showingPlans(tab) && taskNames(tab).length === 1)
    expect(tab.dom.text("h-plan")).toBe("Plan")
    expect(toggles(tab).map(item => item.getAttribute("aria-expanded"))).toEqual(["true"])
    expect(planPosts(tab)).toHaveLength(1)
    expect(state(tab).seen).toEqual([[expect.stringMatching(/^[a-f0-9]{64}$/), 1, []]])
  }, { plans: true })
})

test("an empty saved Plan reads \"No tasks in this revision\"; reported completion is never shown as verified; a revised revision keeps the report's own", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    const empty = at("2026-12-10T09:00:00.000Z", () => site.store.create("Empty", "g", actor("ses_0")))
    site.store.savePlan(empty.id, 0, [], actor("ses_0"))
    const work = at("2026-12-10T10:00:00.000Z", () => site.store.create("Worked", "g", actor("ses_0")))
    site.store.savePlan(work.id, 0, [node("w", "The work"), node("o", "Open one")], actor("ses_0"))
    const report = at("2026-12-10T10:30:00.000Z", () => site.store.collaboration.complete(actor("ses_0", "coder"), { work_ref: workReference(work, site.store.plan(work.id), "w"), statement: "REPORT-TEXT-SECRET" }))
    expect(report.kind).toBe("completion")
    // The Plan is then revised: the old report keeps the revision it was made against.
    site.store.savePlan(work.id, 1, [node("w", "The work", { outcome: "now different" }), node("o", "Open one")], actor("ses_0"))
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 2) // The recorded fact and the completion report: both are retained facts (ADR-007).
    tab.click("go-plan")
    await until("two panels", () => showingPlans(tab) && toggles(tab).length === 2)
    toggles(tab)[0]!.click(); toggles(tab)[1]!.click()
    await until("both open", () => tab.dom.text("plans").includes("No tasks in this revision") && taskNames(tab).length === 2)
    const plans = tab.dom.get("plans")
    expect(plans.children[0]!.textContent).toContain("Revision 1 · saved by planner")
    expect(plans.children[0]!.textContent).toContain("No tasks in this revision")
    const text = plans.children[1]!.textContent
    expect(text).toContain("Revision 2 · saved by planner")
    const statuses = (box: FakeNode) => box.descendants().filter(item => item.className.startsWith("status")).map(item => item.textContent)
    expect(statuses(plans.children[1]!)).toEqual(["Needs reconfirmation", "Open"]) // The work changed after the report: not "Reported complete", never "verified".
    expect(text).toContain("Completion reported by coder, recorded")
    expect(text).toContain("against Plan revision 1")
    expect(text).toContain("Reported by the agent, not independently checked")
    expect(text).not.toMatch(/verified|Verified/)
    expect(text).not.toContain("REPORT-TEXT-SECRET")
    // A report that is still current reads "Reported complete", still not verification.
    const current = at("2026-12-10T11:00:00.000Z", () => site.store.collaboration.complete(actor("ses_0", "tester"), { work_ref: workReference(work, site.store.plan(work.id), "w"), statement: "done" }))
    expect(current.kind).toBe("completion")
    tab.click("go-timeline"); await until("timeline", () => showingTimeline(tab))
    tab.click("go-plan"); await until("plan again", () => showingPlans(tab) && toggles(tab).length === 2)
    toggles(tab)[1]!.click()
    await until("reopened", () => taskNames(tab).length === 2)
    const again = tab.dom.get("plans").children[1]!.textContent
    expect(statuses(tab.dom.get("plans").children[1]!)).toEqual(["Reported complete", "Open"])
    expect(again).toContain("Completion reported by tester")
    expect(again).toContain("against Plan revision 2")
    expect(again).not.toMatch(/verified|Verified/)
  }, { plans: true })
})

test("a Plan revised since the list was read is the changed view, never a splice: on opening, on expanding and on Back", async () => {
  // On opening: one readable Plan is read straight after the list, and a revision saved between the two reads shows.
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    const only = site.store.create("Only", "g", actor("ses_0"))
    site.store.savePlan(only.id, 0, [node("t", "First revision task")], actor("ses_0"))
    let beforePlan: (() => void) | undefined
    const tab = await openTab(origin, path => { if (path === "/catalog/session/plan" && beforePlan) { const run = beforePlan; beforePlan = undefined; run() } })
    await openSession(tab, "Session 1", 1)
    beforePlan = () => site.store.savePlan(only.id, 1, [node("t", "Second revision task")], actor("ses_0"))
    tab.click("go-plan")
    await until("changed on open", () => tab.dom.views()[0] === "changed")
    expect(tab.dom.text("h-changed")).toBe("This view changed")
    expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
    expect(tab.active()).toBe("h-changed")
    expect(tab.history.index).toBe(1) // No Plan entry was made for a view that was never shown.
    expect(tab.dom.all().join("\n")).not.toMatch(/First revision task|Second revision task|(^|\n)Only(\n|$)/)
    tab.click("restart"); await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 1)
    tab.open("Session 1"); await until("session", () => tab.dom.views()[0] === "session")
    tab.click("go-plan"); await until("current revision", () => showingPlans(tab) && taskNames(tab).length === 1)
    expect(taskNames(tab)).toEqual(["Second revision task"])
    expect(tab.dom.text("plans")).toContain("Revision 2")
  }, { plans: true })
  // On expanding, and on Back: with several Plans nothing is read until a panel is opened.
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    const moving = at("2026-12-10T10:00:00.000Z", () => site.store.create("Moving", "g", actor("ses_0")))
    site.store.savePlan(moving.id, 0, [node("t", "First revision task")], actor("ses_0"))
    const other = at("2026-12-10T12:00:00.000Z", () => site.store.create("Other", "g", actor("ses_0")))
    site.store.savePlan(other.id, 0, [node("o", "Other task")], actor("ses_0"))
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 1)
    tab.click("go-plan"); await until("plans", () => showingPlans(tab) && toggles(tab).length === 2)
    expect(planPosts(tab)).toHaveLength(0)
    site.store.savePlan(moving.id, 1, [node("t", "Second revision task")], actor("ses_0"))
    toggles(tab)[0]!.click()
    await until("changed on expand", () => tab.dom.views()[0] === "changed")
    expect(tab.dom.all().join("\n")).not.toMatch(/First revision task|Second revision task|Other task|Moving/)
    tab.click("restart"); await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 1)
    tab.open("Session 1"); await until("session", () => tab.dom.views()[0] === "session")
    tab.click("go-plan"); await until("plans", () => showingPlans(tab) && toggles(tab).length === 2)
    toggles(tab)[0]!.click()
    await until("opened", () => taskNames(tab).includes("Second revision task"))
    expect(tab.dom.text("plans")).toContain("Revision 2")
    // The entry remembers which revision the reader had open. After the Plan moved on, Back to it is the changed view.
    expect(state(tab).seen).toEqual([[expect.stringMatching(/^[a-f0-9]{64}$/), 2, []]])
    tab.click("go-timeline"); await until("timeline", () => showingTimeline(tab))
    site.store.savePlan(moving.id, 2, [node("t", "Third revision task")], actor("ses_0"))
    tab.history.back()
    await until("back to plan is the changed view", () => tab.dom.views()[0] === "changed")
    expect(tab.dom.all().join("\n")).not.toMatch(/Second revision task|Third revision task/)
  }, { plans: true })
})

test("Related Actions and Plans that cannot be read are said plainly: the Timeline stays usable, nothing implies there are none", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    const action = site.store.create("Visible", "g", actor("ses_0"))
    site.store.savePlan(action.id, 0, [node("t", "A task")], actor("ses_0"))
    // The Actions answer is the one unavailable answer, as for a restricted, stale or ended owner.
    const down = await openTab(origin, path => path === "/catalog/session/actions" ? UNAVAILABLE() : undefined)
    await openSession(down, "Session 1", 1)
    expect(down.dom.visible("related-note")).toBe(true)
    expect(down.dom.text("related-note")).toBe("Related Actions and Plans aren't available for this Session right now. That is not a statement that it has none.")
    expect(down.dom.visible("views")).toBe(false)
    expect(down.dom.visible("related")).toBe(false)
    expect(entriesOf(down)).toHaveLength(1)
    expect(down.dom.all().join("\n")).not.toContain("Visible")
    // Unreachable is not the same as unavailable, and is also not "none".
    const gone = await openTab(origin, path => path === "/catalog/session/actions" ? Promise.reject(new TypeError("Failed to fetch")) : undefined)
    await openSession(gone, "Session 1", 1)
    expect(gone.dom.visible("related-note")).toBe(true)
    expect(gone.dom.text("related-note")).toMatch(/^Related Actions and Plans couldn't be read\. Loom's local site couldn't be reached\. Reopen http:\/\/127\.0\.0\.1:\d+\/ from this computer while Loom is running\.$/)
    expect(gone.dom.visible("views")).toBe(false)
    expect(entriesOf(gone)).toHaveLength(1)
  }, { plans: true })
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    const action = at("2026-12-10T10:00:00.000Z", () => site.store.create("Visible", "g", actor("ses_0")))
    site.store.savePlan(action.id, 0, [node("t", "A task")], actor("ses_0"))
    const a = at("2026-12-10T11:00:00.000Z", () => site.store.create("Second", "g", actor("ses_0")))
    site.store.savePlan(a.id, 0, [node("u", "Another task")], actor("ses_0"))
    let mode: "ok" | "down" | "unavailable" = "ok"
    const tab = await openTab(origin, path => {
      if (path !== "/catalog/session/plan" || mode === "ok") return
      return mode === "unavailable" ? UNAVAILABLE() : Promise.reject(new TypeError("Failed to fetch"))
    })
    await openSession(tab, "Session 1", 1)
    tab.click("go-plan"); await until("plans", () => showingPlans(tab) && toggles(tab).length === 2)
    // A Plan that cannot be disclosed now: that panel says so, closes, keeps focus, and says nothing about its tasks.
    mode = "unavailable"
    toggles(tab)[0]!.click()
    await until("notice", () => tab.dom.visible("plan-status"))
    expect(tab.dom.text("plan-status")).toBe("this Plan isn't available right now. That is not a statement that it has no tasks.")
    expect(toggles(tab).map(item => item.getAttribute("aria-expanded"))).toEqual(["false", "false"])
    expect(tab.dom.active).toBe(toggles(tab)[0])
    expect(taskNames(tab)).toEqual([])
    // Unreachable: a named failure with the way to reopen; the other Plan and the Timeline are unaffected.
    mode = "down"
    toggles(tab)[1]!.click()
    await until("network notice", () => tab.dom.text("plan-status").startsWith("Couldn't open this Plan."))
    expect(tab.dom.text("plan-status")).toContain("Reopen http://127.0.0.1:")
    expect(tab.dom.active).toBe(toggles(tab)[1])
    mode = "ok"
    toggles(tab)[1]!.click()
    await until("recovered", () => taskNames(tab).includes("Another task"))
    expect(tab.dom.visible("plan-status")).toBe(false)
    tab.click("go-timeline"); await until("timeline", () => showingTimeline(tab))
    expect(entriesOf(tab)).toHaveLength(1)
  }, { plans: true })
})

test("after the serving instance restarts, a stale Plan entry shows nothing of the old Plan; a fresh read starts clean", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    const action = site.store.create("Before restart", "g", actor("ses_0"))
    site.store.savePlan(action.id, 0, [node("t", "Old plan task")], actor("ses_0"))
    // After a restart every handle the page holds is unknown to the new owner: all reads are the one unavailable answer.
    let restarted = false
    const tab = await openTab(origin, path => restarted && path.startsWith("/catalog/session/") ? UNAVAILABLE() : undefined)
    await openSession(tab, "Session 1", 1)
    tab.click("go-plan"); await until("plan", () => showingPlans(tab) && taskNames(tab).length === 1)
    restarted = true
    tab.history.back()
    await until("changed", () => tab.dom.views()[0] === "changed")
    tab.history.forward()
    await until("still changed", () => tab.dom.views()[0] === "changed" && tab.dom.text("h-changed") === "This view changed")
    expect(tab.dom.all().join("\n")).not.toMatch(/Old plan task|Before restart/)
    expect(tab.dom.visible("views")).toBe(false)
    // A new tab on the same owner reads the stored Plan fresh: past work is shown, not replayed from the old page.
    restarted = false
    const fresh = await openTab(origin)
    await openSession(fresh, "Session 1", 1)
    fresh.click("go-plan"); await until("fresh plan", () => showingPlans(fresh) && taskNames(fresh).length === 1)
    expect(taskNames(fresh)).toEqual(["Old plan task"])
  }, { plans: true })
})

const withNodes = (extra: (plan: any) => void) => { const plan = { state: "saved", revision: 1, saved_by: "planner", progress: "shown", nodes: [{ id: "a", kind: "task", title: "A", progress: { state: "open" } }] }; extra(plan); return plan }
const hostile: Array<[string, (plan: any) => void]> = [
  ["an unknown node key", plan => { plan.nodes[0].extra = "x" }],
  ["a progress state outside the four", plan => { plan.nodes[0].progress.state = "verified" }],
  ["progress on a Plan whose progress is withheld", plan => { plan.progress = "withheld" }],
  ["a duplicate task id", plan => { plan.nodes.push({ id: "a", kind: "task", title: "B" }) }],
  ["a dependency on a task that is not in the revision", plan => { plan.nodes[0].depends_on = ["missing"] }],
  ["a parent of the same level", plan => { plan.nodes.push({ id: "b", kind: "task", title: "B", parent: "a" }) }],
  ["a revision that is not a positive integer", plan => { plan.revision = 0 }],
  ["a title that is not text", plan => { plan.nodes[0].title = 5 }],
  ["a saved_by that is not a configured agent ID", plan => { plan.saved_by = "<b>" }],
  ["a last report with an unknown kind", plan => { plan.nodes[0].progress.last_report = { kind: "approval", agent: "x" } }],
]
for (const [name, mutate] of hostile) {
  test(`the page accepts only the exact Plan answer: ${name} is one plain failure with nothing rendered`, async () => {
    await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
      site.record("ses_0", "coder")
      const action = site.store.create("Closed wire", "g", actor("ses_0"))
      site.store.savePlan(action.id, 0, [node("a", "A")], actor("ses_0"))
      const tab = await openTab(origin, (path, body) => {
        if (path !== "/catalog/session/plan") return
        const { handle, action: handleOfAction } = JSON.parse(body)
        return json({ session: { handle }, action: { handle: handleOfAction, title: "Closed wire" }, plan: withNodes(mutate) })
      })
      await openSession(tab, "Session 1", 1)
      tab.click("go-plan"); await until("opened or failed", () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text")).toBe("Loom gave an unexpected answer (status 200).")
      expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
      expect(tab.dom.get("plans").children).toHaveLength(0)
      expect(tab.dom.visible("views")).toBe(false)
    }, { plans: true })
  })
}

test("the page accepts only the exact Actions answer: extra keys, unknown ties and states, repeated handles and a foreign Session are one plain failure", async () => {
  const good = (handle: string) => ({ session: { handle }, continuation: null,
    actions: [{ handle: hex("a"), title: "T", goal: "G", state: "active", ties: ["activity"], plan: { state: "none" } }] })
  const cases: Array<[string, (body: any) => void]> = [
    ["an extra top-level key", body => { body.extra = 1 }],
    ["an Action with an extra key", body => { body.actions[0].extra = 1 }],
    ["an unknown tie", body => { body.actions[0].ties = ["guess"] }],
    ["ties out of the owner's order", body => { body.actions[0].ties = ["selection", "activity"] }],
    ["no tie at all", body => { body.actions[0].ties = [] }],
    ["an unknown state", body => { body.actions[0].state = "done" }],
    ["a Plan state with a revision it does not carry", body => { body.actions[0].plan = { state: "none", revision: 1 } }],
    ["a repeated Action handle", body => { body.actions.push({ ...body.actions[0] }) }],
    ["a handle that is not a handle", body => { body.actions[0].handle = "ses_0" }],
    ["a title the Plans routes never carry (they name a Session by handle alone)", body => { body.session.title = "Session 1" }],
    ["the retired label", body => { body.session.label = "Session 9" }],
    ["another Session's handle", body => { body.session.handle = hex("9") }],
  ]
  for (const [name, mutate] of cases) {
    await withSite(nativeInventory([{ id: "ses_0" }]), async origin => {
      const tab = await openTab(origin, (path, body) => {
        if (path !== "/catalog/session/actions") return
        const answer = good(JSON.parse(body).handle)
        mutate(answer)
        return json(answer)
      })
      await until("list", () => tab.dom.labels().length === 1)
      tab.open("Session 1")
      await until(name, () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text")).toBe("Loom gave an unexpected answer (status 200).")
      expect(tab.dom.get("related-list").children).toHaveLength(0)
    }, { plans: true })
  }
})

test("Show more Actions appends the next page, focuses its first Action and keeps the Plan control", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    for (let i = 0; i < 52; i++) {
      const action = at(`2026-12-10T10:${String(i).padStart(2, "0")}:00.000Z`, () => site.store.create(`Action ${i}`, "g", actor("ses_0")))
      site.store.record(actor("ses_0", "reviewer"), { action_id: action.id }, { kind: "claim", statement: "x" })
      if (i === 51) site.store.savePlan(action.id, 0, [node("t", "Late task")], actor("ses_0"))
    }
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", -1) // 53 retained facts (ADR-007); the first page ends before a tie group of equal recorded times, so its size is not fixed.
    expect(tab.dom.text("related-summary")).toBe("Related Actions · 50 Actions shown")
    expect(tab.dom.visible("views")).toBe(false) // The one Plan is on the next page: not offered until it is known, and not denied.
    within(tab.dom.get("related"), "summary")!.click()
    expect(tab.dom.visible("more-actions")).toBe(true)
    tab.click("more-actions")
    await until("second page", () => relatedNames(tab).length === 52)
    expect(tab.dom.text("related-summary")).toBe("Related Actions · 52 Actions")
    expect(tab.dom.visible("more-actions")).toBe(false)
    expect(tab.dom.active).toBe(tab.dom.get("related-list").children[50])
    expect(tab.dom.visible("views")).toBe(true)
    tab.click("go-plan")
    await until("plan", () => showingPlans(tab) && taskNames(tab).length === 1)
    expect(taskNames(tab)).toEqual(["Late task"])
  }, { plans: true })
})

test("every new control is a native link, button or summary with a name, a state and no positive tab stop; nothing is hover-only", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    seedActions(site, "ses_0")
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 3)
    tab.click("go-plan"); await until("plans", () => showingPlans(tab) && toggles(tab).length === 2)
    toggles(tab)[0]!.click(); await until("opened", () => taskNames(tab).length === 3)
    for (const item of tab.dom.root.descendants()) {
      expect(["-1", null]).toContain(item.getAttribute("tabindex"))
      expect(item.attributes.has("onclick") || item.attributes.has("onmouseover") || item.attributes.has("onfocus")).toBe(false)
    }
    for (const button of toggles(tab)) {
      expect(button.getAttribute("type")).toBe("button")
      const region = byId(tab, button.getAttribute("aria-controls")!)
      expect(region.hidden).toBe(button.getAttribute("aria-expanded") === "false")
    }
    // Each Plan link in Related Actions is named by its visible text plus the Action's own name.
    const link = tab.dom.get("related-list").descendants().find(item => item.tag === "a")!
    const [own, title] = link.getAttribute("aria-labelledby")!.split(" ")
    expect(own).toBe(link.id)
    expect(byId(tab, title!).textContent).toBe("Fix cache: expiry (v2) <b>& CASE")
    // Reading order: views, Related Actions, then the one view that is showing.
    const order = ["views", "related", "plan-view"].map(id => tab.dom.root.descendants().indexOf(tab.dom.get(id)))
    expect(order).toEqual([...order].sort((x, y) => x - y))
  }, { plans: true })
})

// The composed regression (t2-3 criterion 2): the real page script against the real listener, owner module,
// projection, Store and witness, through view switches mixed with M1 Back and Forward, a named return and reading
// position, with focus and position asserted on every leg, at both layouts.
for (const { width, rowHeight } of [{ width: 1280, rowHeight: 80 }, { width: 320, rowHeight: 200 }]) {
  test(`a composed journey through views, Back and Forward, a child's views and its named return keeps the whole Session, focus and place (${width} px)`, async () => {
    const rows: NativeRow[] = [{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0", created: Date.UTC(2026, 11, 9) }] // A family note, created before every fact: newest first it ends the chain (ARS-025 section 3).
    await withSite(nativeInventory(rows), async (origin, site) => {
      for (let i = 0; i < 107; i++) site.record("ses_0", "reviewer") // With the seed's two reports (retained facts of the same agent): 109.
      site.record("ses_1", "debugger")
      const { a, b } = seedActions(site, "ses_0")
      const child = site.store.create("Child work", "g", actor("ses_1"))
      site.store.savePlan(child.id, 0, [node("c1", "Child task")], actor("ses_1"))
      const tab = await openTab(origin, undefined, width)
      tab.dom.rowHeight = rowHeight
      const topEntry = () => entriesOf(tab).findIndex(item => tab.dom.rect(item).bottom > 0)
      const stamp = (index: number) => within(entriesOf(tab)[index]!, "time")!.getAttribute("datetime")
      const inView = (node: FakeNode) => { const top = tab.dom.rect(node).top; return top >= 0 && top <= tab.dom.viewportHeight - 40 }

      // Leg 1: list → Session 1, Timeline by default; read the whole journal and settle deep in it.
      await openSession(tab, "Session 1", 50)
      expect(tab.active()).toBe("h-session")
      expect(tab.dom.get("go-timeline").getAttribute("aria-current")).toBe("page")
      tab.click("more"); await until("page 2", () => entriesOf(tab).length === 100)
      tab.click("more"); await until("page 3", () => entriesOf(tab).length === 109)
      tab.dom.window.scrollTo(0, 400 + 80 * rowHeight - 120)
      const anchor = topEntry(), anchorTime = stamp(anchor)
      expect(anchor).toBeGreaterThan(70)
      const timelineReads = posted(tab, "/catalog/session/timeline").length

      // Leg 2: Timeline → Plan by link. A new destination, same Session, focus on the destination heading.
      tab.click("go-plan")
      await until("plan view", () => showingPlans(tab) && toggles(tab).length === 2)
      expect(tab.history.index).toBe(2)
      expect(tab.active()).toBe("h-plan")
      expect(entriesOf(tab)).toHaveLength(109) // The whole Timeline is still the Session's, only not showing.
      expect(posted(tab, "/catalog/session/timeline")).toHaveLength(timelineReads)

      // Leg 3: inspect both Plans independently; neither is a destination, and one closes without the other.
      toggles(tab)[0]!.focus(); toggles(tab)[0]!.click(); await until("A", () => taskNames(tab).length === 3)
      toggles(tab)[1]!.focus(); toggles(tab)[1]!.click(); await until("B", () => taskNames(tab).length === 5)
      expect(tab.history.index).toBe(2)
      expect(tab.dom.active).toBe(toggles(tab)[1])
      toggles(tab)[0]!.click()
      expect(taskNames(tab)).toEqual(["Beta task", "Beta two"])
      expect(state(tab).seen).toEqual([[expect.stringMatching(/^[a-f0-9]{64}$/), 1, []]])

      // Leg 4: Plan → Timeline by link. The Timeline is read again (all three pages), and it is the same 109 entries, the same entry at the top, and focus on an entry that is on screen (the heading is far above it).
      tab.click("go-timeline")
      await until("timeline", () => showingTimeline(tab))
      expect(tab.history.index).toBe(3)
      expect(entriesOf(tab)).toHaveLength(109)
      expect(topEntry()).toBe(anchor)
      expect(stamp(topEntry())).toBe(anchorTime)
      expect(entriesOf(tab)).toContain(tab.dom.active!)
      expect(inView(tab.dom.active!)).toBe(true)
      expect(topEntry()).toBe(anchor) // Focus did not move the place.
      expect(tab.dom.visible("more")).toBe(false)
      expect(posted(tab, "/catalog/session/timeline")).toHaveLength(timelineReads + 3)

      // Leg 5: browser Back to the Plan entry: re-read, the Plan that was open is open again, the other still closed, and
      // focus is on the link that was used to leave it.
      tab.history.back()
      await until("plan entry", () => showingPlans(tab) && taskNames(tab).length === 2)
      expect(toggles(tab).map(item => item.getAttribute("aria-expanded"))).toEqual(["false", "true"])
      expect(tab.dom.active).toBe(tab.dom.get("go-timeline"))
      expect(entriesOf(tab)).toHaveLength(109)

      // Leg 6: Back again, to the Timeline entry: the whole range, the Plan link focused and brought into view.
      tab.history.back()
      await until("timeline entry", () => showingTimeline(tab) && entriesOf(tab).length === 109)
      expect(tab.history.index).toBe(1)
      expect(tab.dom.active).toBe(tab.dom.get("go-plan"))
      expect(inView(tab.dom.get("go-plan"))).toBe(true)
      expect(tab.dom.visible("more")).toBe(false)

      // Leg 7: Forward is ordinary traversal: the Plan entry, focus on its heading, the Plan that was open still open.
      tab.history.forward()
      await until("forward to plan", () => showingPlans(tab) && taskNames(tab).length === 2)
      expect(tab.active()).toBe("h-plan")
      expect(toggles(tab).map(item => item.getAttribute("aria-expanded"))).toEqual(["false", "true"])
      // ...and the Timeline link from here is a new destination that replaces what was ahead, with the reading place intact.
      tab.click("go-timeline")
      await until("timeline again", () => showingTimeline(tab))
      expect(tab.history.index).toBe(3)
      expect(tab.history.entries).toHaveLength(4)

      // Leg 8: open the child from the Timeline: its own journal, its own Plan view, and one named return from either.
      linksIn(tab, "children")[0]!.click()
      await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 2" && entriesOf(tab).length === 1)
      expect(tab.dom.text("return")).toBe("Back to Session " + named("Session 1"))
      expect(tab.dom.visible("views")).toBe(true) // The child has its own Action and Plan; the parent's are not the child's.
      tab.click("go-plan")
      await until("child plan", () => showingPlans(tab) && taskNames(tab).length === 1)
      expect(taskNames(tab)).toEqual(["Child task"])
      expect(tab.dom.text("h-plan")).toBe("Plan")
      expect(tab.dom.text("return")).toBe("Back to Session " + named("Session 1"))
      expect(state(tab)).toMatchObject({ hops: 1, pane: "plan" })
      const depth = tab.history.index

      // Leg 9: the named return leaves the child's views at once and lands on the parent's Timeline, link focused, whole.
      tab.click("return")
      await until("returned", () => titleOf(tab.dom.get("h-session")) === "Session 1" && showingTimeline(tab) && entriesOf(tab).length === 109)
      expect(tab.history.index).toBe(depth - 2)
      await until("child link focused", () => tab.dom.active === linksIn(tab, "children")[0])
      expect(inView(linksIn(tab, "children")[0]!)).toBe(true)
      expect(tab.dom.visible("more")).toBe(false)

      // Leg 10: Forward twice goes back through the child's Timeline and Plan view, ordinary traversal each time.
      tab.history.forward()
      await until("child timeline", () => titleOf(tab.dom.get("h-session")) === "Session 2" && showingTimeline(tab) && tab.active() === "h-session")
      tab.history.forward()
      await until("child plan again", () => showingPlans(tab) && taskNames(tab).length === 1 && tab.active() === "h-plan")
      expect(tab.dom.text("return")).toBe("Back to Session " + named("Session 1"))

      // Leg 11: Back to Sessions from a Plan view is a new list destination; the Session it left is focused in the list.
      tab.click("back")
      await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 1)
      expect(tab.active()).toBe("rail-refresh") // The child is a family note, not a rail row: the list's refresh control takes focus.

      const everything = tab.dom.all().join("\n")
      for (const leaked of ["ses_0", "ses_1", a.id, b.id, child.id, "REPORT-TEXT-SECRET", "parentID"]) expect(everything).not.toContain(leaked)
      expect(JSON.stringify(tab.history.entries)).not.toMatch(/ses_|REPORT-TEXT|Fix cache|Child work|Beta/)
      // Every request is a POST of opaque handles only, to a gated route.
      for (const request of tab.sent) {
        expect(["/catalog/sessions", "/catalog/session/timeline", "/catalog/session/actions", "/catalog/session/plan", "/catalog/session/statistics"]).toContain(request.path)
        expect(Object.keys(JSON.parse(request.body)).every(key => ["continuation", "handle", "action"].includes(key))).toBe(true)
      }
    }, { plans: true, familyQualified: true })
  })
}

test("the Timeline is the same whether or not Plans are served: Plan view adds no key, no entry and no order change to a journal", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    for (let i = 0; i < 3; i++) site.record("ses_0", "reviewer")
    seedActions(site, "ses_0")
    const withActions = await openTab(origin)
    await openSession(withActions, "Session 1", 5) // Three recorded facts and the seed's two reports.
    const kinds = entriesOf(withActions).map(item => item.textContent)
    const bare = await (async () => {
      const tab = await openTab(origin, path => path === "/catalog/session/actions" ? UNAVAILABLE() : undefined)
      await openSession(tab, "Session 1", 5)
      return entriesOf(tab).map(item => item.textContent)
    })()
    expect(kinds).toEqual(bare)
    expect(kinds).toHaveLength(5)
  }, { plans: true })
})

// E2E-002 correction (concerns b28bf92b, 82f5f3d1): Back and Forward bring back the task details the reader had
// expanded, per Plan revision, within the restored panels, but only after the revision is read again and found to be
// the same. Positions are kept, never text, and nothing is replayed for a revision that moved or can no longer be read.
const detailsOf = (tab: Tab) => tab.dom.get("plans").children.map(panel => panel.descendants().filter(item => item.tag === "details").map(item => item.open))
const openPanels = (tab: Tab) => toggles(tab).map(item => item.getAttribute("aria-expanded") === "true")
const tick = () => new Promise(resolve => setTimeout(resolve, 5))
const openDetail = async (tab: Tab, panel: number, nth: number) => {
  const details = tab.dom.get("plans").children[panel]!.descendants().filter(item => item.tag === "details")[nth]!
  within(details, "summary")!.click()
  await until("toggle observed", () => JSON.stringify(state(tab).seen).includes("[") && details.open)
  await tick(); await tick()
}
const TASK_TEXT = ["ALPHA-THREE-OUTCOME", "BETA-TWO-CONTEXT", "ALPHA-ONE-OUTCOME"]

function seedTwoPlans(site: RouteSite) {
  const a = at("2026-12-10T10:00:00.000Z", () => site.store.create("Alpha plan", "goal A", actor("ses_0")))
  site.store.savePlan(a.id, 0, [node("a1", "Alpha one", { outcome: "ALPHA-ONE-OUTCOME" }), node("a2", "Alpha two"), node("a3", "Alpha three", { outcome: "ALPHA-THREE-OUTCOME", criteria: ["c"] })], actor("ses_0"))
  const b = at("2026-12-10T11:00:00.000Z", () => site.store.create("Beta plan", "goal B", actor("ses_0")))
  site.store.savePlan(b.id, 0, [node("b1", "Beta one"), node("b2", "Beta two", { context: "BETA-TWO-CONTEXT" })], actor("ses_0"))
  return { a, b }
}

for (const width of [1280, 320]) {
  test(`Back and Forward restore the expanded task details of each open Plan, only for the revision still eligible (${width} px)`, async () => {
    await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
      for (let i = 0; i < 60; i++) site.record("ses_0", "reviewer")
      const { a } = seedTwoPlans(site)
      let planUnavailable = false
      const tab = await openTab(origin, path => planUnavailable && path === "/catalog/session/plan" ? UNAVAILABLE() : undefined, width)
      await openSession(tab, "Session 1", 50)
      tab.click("go-plan"); await until("plans", () => showingPlans(tab) && toggles(tab).length === 2)
      toggles(tab)[0]!.focus(); toggles(tab)[0]!.click(); await until("A", () => taskNames(tab).length === 3)
      toggles(tab)[1]!.focus(); toggles(tab)[1]!.click(); await until("B", () => taskNames(tab).length === 5)
      // Expand Alpha three (not Alpha one) and Beta two: positions 2 and 1 of their revisions.
      await openDetail(tab, 0, 1); await openDetail(tab, 1, 0)
      expect(detailsOf(tab)).toEqual([[false, true], [true]])
      expect(state(tab).seen).toEqual([[expect.stringMatching(/^[a-f0-9]{64}$/), 1, [2]], [expect.stringMatching(/^[a-f0-9]{64}$/), 1, [1]]])
      expect(JSON.stringify(tab.history.entries)).not.toMatch(/ALPHA|BETA|Alpha|Beta/) // Positions only; no text or title is kept.

      // Leg 1: Plan → Timeline (link) → Back. Both panels, the same details, and focus on the link that left the Plan view.
      tab.click("go-timeline"); await until("timeline", () => showingTimeline(tab))
      tab.history.back()
      await until("plan entry", () => showingPlans(tab) && taskNames(tab).length === 5)
      expect(openPanels(tab)).toEqual([true, true])
      expect(detailsOf(tab)).toEqual([[false, true], [true]])
      expect(tab.dom.active).toBe(tab.dom.get("go-timeline"))
      expect(state(tab).seen.map((entry: any[]) => entry[2])).toEqual([[2], [1]])

      // Leg 2: Back to the Timeline entry and Forward again: ordinary traversal, same panels, same details, heading focus.
      tab.history.back(); await until("timeline entry", () => showingTimeline(tab) && entriesOf(tab).length === 50)
      tab.history.forward(); await until("forward", () => showingPlans(tab) && taskNames(tab).length === 5)
      expect(detailsOf(tab)).toEqual([[false, true], [true]])
      expect(tab.active()).toBe("h-plan")

      // Leg 3: collapsing a task and a panel is remembered too: nothing is reopened that the reader had closed.
      within(tab.dom.get("plans").children[1]!.descendants().find(item => item.tag === "details")!, "summary")!.click()
      await tick(); await tick()
      toggles(tab)[0]!.focus(); toggles(tab)[0]!.click()
      await tick(); await tick()
      expect(state(tab).seen).toEqual([[expect.stringMatching(/^[a-f0-9]{64}$/), 1, []]])
      tab.click("go-timeline"); await until("timeline 2", () => showingTimeline(tab))
      tab.history.back(); await until("plan 2", () => showingPlans(tab) && taskNames(tab).length === 2)
      expect(openPanels(tab)).toEqual([false, true])
      expect(detailsOf(tab)[1]).toEqual([false])
      // Re-open Alpha and its Alpha three details for the invalidation legs.
      toggles(tab)[0]!.focus(); toggles(tab)[0]!.click(); await until("A again", () => taskNames(tab).length === 5)
      await openDetail(tab, 0, 1)
      expect(detailsOf(tab)).toEqual([[false, true], [false]])

      // Leg 4: Alpha is revised while the reader is away. The revision they had open is gone: the changed view, and not a
      // word of either Plan or its details is shown again, however the old entry is reached.
      tab.click("go-timeline"); await until("timeline 3", () => showingTimeline(tab))
      site.store.savePlan(a.id, 1, [node("a1", "Alpha one revised", { outcome: "ALPHA-NEW-OUTCOME" }), node("a2", "Alpha two"), node("a3", "Alpha three", { outcome: "ALPHA-THREE-OUTCOME" })], actor("ses_0"))
      tab.history.back()
      await until("changed", () => tab.dom.views()[0] === "changed")
      expect(tab.dom.text("h-changed")).toBe("This view changed")
      expect(tab.active()).toBe("h-changed")
      const shown = tab.dom.all().join("\n")
      for (const text of [...TASK_TEXT, "ALPHA-NEW-OUTCOME", "Alpha", "Beta"]) expect(shown).not.toContain(text)
      expect(tab.dom.get("plans").children).toHaveLength(0)
      tab.click("restart"); await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 1)

      // Leg 5: only the Plans that were open decide. With just Beta open, Alpha's revision moving does not touch Beta's
      // restored panel and details; a Plan that cannot be read at all on Back is the changed view with nothing replayed.
      tab.open("Session 1"); await until("session", () => tab.dom.views()[0] === "session")
      tab.click("go-plan"); await until("plans", () => showingPlans(tab) && toggles(tab).length === 2)
      toggles(tab)[1]!.focus(); toggles(tab)[1]!.click(); await until("B", () => taskNames(tab).length === 2)
      await openDetail(tab, 1, 0)
      tab.click("go-timeline"); await until("timeline 4", () => showingTimeline(tab))
      site.store.savePlan(a.id, 2, [node("a1", "Alpha again")], actor("ses_0"))
      tab.history.back()
      await until("beta restored", () => showingPlans(tab) && taskNames(tab).length === 2)
      expect(taskNames(tab)).toEqual(["Beta one", "Beta two"])
      expect(openPanels(tab)).toEqual([false, true])
      expect(detailsOf(tab)[1]).toEqual([true])
      expect(tab.dom.text("plans")).toContain("BETA-TWO-CONTEXT")
      expect(tab.dom.text("plans")).not.toMatch(/ALPHA|Alpha (one|two|three|again)/) // Alpha is only a closed panel named by its Action.
      tab.click("go-timeline"); await until("timeline 5", () => showingTimeline(tab))
      planUnavailable = true
      tab.history.back()
      await until("unavailable is changed", () => tab.dom.views()[0] === "changed")
      expect(tab.dom.all().join("\n")).not.toMatch(/BETA|Beta|Alpha/)
    }, { plans: true })
  })
}

test("journal and report times are both labelled as when Loom recorded them, never when this OpenCode instance did or when the work ran", async () => {
  await withSite(nativeInventory([{ id: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder")
    // A report recorded long before this serving instance started (a retained report from another process).
    const action = at("2025-01-02T03:04:05.000Z", () => site.store.create("Retained", "g", actor("ses_0")))
    site.store.savePlan(action.id, 0, [node("t", "Old work")], actor("ses_0"))
    at("2025-01-02T03:10:00.000Z", () => site.store.collaboration.complete(actor("ses_0", "coder"), { work_ref: workReference(action, site.store.plan(action.id), "t"), statement: "done" }))
    const tab = await openTab(origin)
    await openSession(tab, "Session 1", 2) // The recorded fact and the retained report.
    expect(tab.dom.text("reading-note")).toContain("Times are when Loom recorded each entry")
    expect(tab.dom.text("reading-note")).toContain("They are not when the work ran")
    expect(tab.dom.text("reading-note")).not.toMatch(/this OpenCode instance/)
    tab.click("go-plan"); await until("plan", () => showingPlans(tab) && taskNames(tab).length === 1)
    const note = tab.dom.text("plan-time")
    expect(note).toMatch(/^Times are when Loom recorded each report, shown in your time zone \(.+\)\.$/)
    expect(note).not.toMatch(/OpenCode|instance/)
    expect(tab.dom.text("plans")).toMatch(/Completion reported by coder, recorded .*2025/)
    expect(tab.dom.text("plan-view")).not.toMatch(/this OpenCode instance/)
  }, { plans: true })
})
