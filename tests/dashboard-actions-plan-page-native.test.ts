import { test, expect } from "bun:test"
import { entriesOf, FakeNode, hex, json, named, openTab, titleOf, until, withSite, withinNode as within, type Tab } from "./helpers/fake-browser.js"
import { ENTRY_HANDLE, ENTRY_ROUTE, entryFixture, rowEntry, rowHandle, timelineRows, timelineWith } from "./helpers/entry-detail-fixtures.js"
import { railOf, STATISTICS, unread } from "./helpers/recorded-activity-fixtures.js"
import { A1, A2, ACTIONS_ROUTE, BEST, C1, PLAN_ROUTE, PROVISIONAL, R, wireFiles, wireFixture, wireText, X } from "./helpers/actions-plan-fixtures.js"

// ARS-025 section 11 on the page (DS-004 "When a Session moves or is replaced", "Plan · what was intended"): the real page script and the real listener (which serves only
// the page), with every /catalog answer a SHARED FIXTURE (tests/fixtures/ars025-actions-plan/) served as its file is: no bridge, no owner, nothing restated. Nothing reads live
// data. The page's own Chrome proof is tests/actions-plan-browser/qualify.ts.

const RAIL_TITLE = "Investigate stale reads"
const UNEXPECTED = "Loom gave an unexpected answer (status 200)."
const NOT_A_STATEMENT = "That is not a statement that it has none."
const PLAN_DOWN = "the Plan isn't available right now. That is not a statement that it has no tasks."
const WITHHELD = "Progress isn't available for this Plan"
/** Words that would say why a control or an Action is not there. The page says none of them. */
const REASONS = /withheld|restricted|private|not allowed|not permitted|permission|hidden|removed|classified|denied|dropped|excluded|not linked|not admitted/i
const ACTIONS_UNAVAILABLE = "actions/valid/unavailable.json"
const PLAN_UNAVAILABLE = "plan/valid/unavailable.json"

type Reply = Response | Promise<Response>
type Config = {
  /** A fixture file, or the test's own reply for the Actions route. The other Sessions of the page (the reporter's) are answered unavailable. */
  actions: string | ((request: any, count: number) => Reply)
  /** The Plan fixture for each Action handle, or the test's own reply. An Action with none is answered unavailable. */
  plans?: Record<string, string> | ((request: any, count: number) => Reply)
  viewport?: number
  /** The reporter R's Timeline lists this many dated rows (each with its own sealed handle, `rowHandle(i)`); by default it lists the one row of the entry under test. */
  reporterRows?: number
}
const gate = () => { let release!: () => void; const open = new Promise<void>(resolve => { release = resolve }); return { open, release } }

/** A page whose rail lists the Session X and whose Timeline, entry and reporter are fixtures; the Actions and Plan routes answer as `config` says, and nothing else is asked of an owner. */
async function inPage<T>(config: Config, body: (tab: Tab) => Promise<T>) {
  let actionReads = 0, planReads = 0
  const claim = entryFixture("valid/claim-best-effort.json")
  return withSite(undefined, async origin => {
    const tab = await openTab(origin, (path, text) => {
      const request = text ? JSON.parse(text) : {}
      if (path === "/catalog/sessions") return json(railOf(X, RAIL_TITLE))
      if (path === "/catalog/session/timeline" && config.reporterRows && request.handle === R) return json(timelineRows(R, "Run tests", config.reporterRows))
      if (path === "/catalog/session/timeline") return json(timelineWith(request.handle, request.handle === X ? RAIL_TITLE : request.handle === hex("2") ? null : "Run tests", claim.entry))
      if (path === STATISTICS) return unread(path) // Not this test's subject: a read that failed, which says nothing about any title.
      if (path === ENTRY_ROUTE && config.reporterRows && request.handle === R) return json({ ...claim, session: { handle: R, title: "Run tests" }, entry: rowEntry(Number(String(request.entry)[1])) })
      if (path === ENTRY_ROUTE) return json({ ...claim, session: { handle: request.handle, title: request.handle === X ? RAIL_TITLE : "Run tests" } })
      if (path === ACTIONS_ROUTE) {
        actionReads++
        if (typeof config.actions === "function") return config.actions(request, actionReads)
        return json(wireText(request.handle === X ? config.actions : ACTIONS_UNAVAILABLE))
      }
      if (path === PLAN_ROUTE) {
        planReads++
        if (typeof config.plans === "function") return config.plans(request, planReads)
        return json(wireText(request.handle === X && config.plans?.[request.action] ? config.plans[request.action]! : PLAN_UNAVAILABLE))
      }
      return json({ status: "unavailable" })
    }, config.viewport, undefined, { bridge: false })
    await until("list", () => tab.dom.labels().length === 2)
    return body(tab)
  })
}

const state = (tab: Tab) => tab.history.state as Record<string, any>
const posted = (tab: Tab, path: string) => tab.sent.filter(request => request.path === path)
const openIt = async (tab: Tab, row = 0) => { tab.openRow(row); await until("session", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 1) }
const showingPlans = (tab: Tab) => tab.dom.views()[0] === "session" && tab.dom.visible("plan-view")
const showingTimeline = (tab: Tab) => tab.dom.views()[0] === "session" && tab.dom.visible("timeline-pane")
const goPlanAny = async (tab: Tab) => { tab.click("go-plan"); await until("the Plan view or its failure", () => tab.dom.views()[0] === "unavailable" || showingPlans(tab)) }
const goPlan = async (tab: Tab, panels: number) => { tab.click("go-plan"); await until("plans", () => showingPlans(tab) && tab.dom.get("plans").children.length === panels) }

/** What each Related Actions item says, line by line, in reading order. */
const related = (tab: Tab) => tab.dom.get("related-list").children.map(item => item.children.map(child => child.textContent))
/** One Plan panel: its tag line, its heading, the labels beside the heading, its button and what it shows. */
const panels = (tab: Tab) => tab.dom.get("plans").children.map(section => ({
  tag: section.children[0]!.textContent, title: within(section, "h3")!.textContent,
  labels: section.children.filter(child => child.tag === "span").map(child => child.textContent),
  toggle: within(section, "button")!, open: within(section, "button")!.getAttribute("aria-expanded") === "true",
  region: section.descendants().find(node => node.className === "region")!,
}))
const taskBoxes = (tab: Tab) => tab.dom.get("plans").descendants().filter(node => node.className === "task")
const anchorsIn = (node: FakeNode) => node.descendants().filter(item => item.tag === "a")
const taskNames = (tab: Tab) => taskBoxes(tab).map(box => within(box, "p", "name text")!.textContent)
/** The text of everything this proof is about: Related Actions and its note, the Plan view and its notices. (The Timeline's own coverage wording and entries are not this subject's.) */
const pageText = (tab: Tab) => ["related", "related-note", "views", "plan-view", "open-status"].map(id => tab.dom.get(id).textContent).join("\n")

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Related Actions: per-tie labels

test("every valid Actions body is accepted and no body opens with another request than the closed one", async () => {
  for (const file of wireFiles("actions/valid").filter(name => !name.endsWith("unavailable.json"))) {
    await inPage({ actions: file }, async tab => {
      await openIt(tab)
      expect(tab.dom.views(), file).toEqual(["session"])
      expect(tab.dom.get("related-list").children.length, file).toBe(wireFixture(file).actions.length)
      expect(posted(tab, ACTIONS_ROUTE).map(request => request.body), file).toEqual([JSON.stringify({ handle: X })])
    })
  }
})

test("each tie shows its own label beside the tie's words, and ties that agree share one label, in visible text in reading order", async () => {
  await inPage({ actions: "actions/valid/tracked-mixed-ties.json" }, async tab => {
    await openIt(tab)
    expect(related(tab)).toEqual([
      ["Fix cache expiry", "Goal: Stale reads stop after TTL", "State: active · Tied to this Session by:", `saved the Plan · ${BEST}`, `current selection · ${PROVISIONAL}`, "View Plan · Revision 3"],
      ["Regression coverage", "Goal: Cover the TTL path", `State: active · Tied to this Session by: recorded activity · ${PROVISIONAL}`, "No saved Plan"],
    ])
    // The label is text in the list's own order, never a tooltip or an attribute; each is inside the line that names its tie.
    const labels = tab.dom.get("related-list").descendants().filter(node => node.className === "qual inline")
    expect(labels.map(node => node.textContent)).toEqual([BEST, PROVISIONAL, PROVISIONAL])
    expect(labels.every(node => node.tag === "span" && node.getAttribute("title") === null && node.getAttribute("tabindex") === null)).toBe(true)
  })
  await inPage({ actions: "actions/valid/tracked-shared-labels.json" }, async tab => {
    await openIt(tab)
    expect(related(tab)).toEqual([
      ["Fix cache expiry", "Goal: Stale reads stop after TTL", `State: paused · Tied to this Session by: recorded activity, saved the Plan, current selection · ${BEST}`, "View Plan · Revision 3"],
      ["Regression coverage", "Goal: Cover the TTL path", `State: completed · Tied to this Session by: recorded activity, current selection · ${PROVISIONAL}`, "Plan unavailable"],
      ["Retire the old cache", "Goal: Remove the legacy layer", `State: cancelled · Tied to this Session by: current selection · ${BEST}`, "No saved Plan"],
    ])
  })
})

test("without tracking the tie line is the earlier one: no label anywhere, and the page says nothing of attribution", async () => {
  await inPage({ actions: "actions/valid/untracked.json" }, async tab => {
    await openIt(tab)
    expect(related(tab)).toEqual([["Fix cache expiry", "Goal: Stale reads stop after TTL", "State: active · Tied to this Session by: saved the Plan", "View Plan · Revision 3"]])
    expect(tab.dom.get("related-list").descendants().filter(node => node.className.includes("qual"))).toEqual([])
    expect(pageText(tab)).not.toMatch(/attribution|best effort|provisional/i)
  })
})

test("the unavailable Actions body is the one quiet note, says nothing of attribution, and is not a statement that there are none", async () => {
  await inPage({ actions: ACTIONS_UNAVAILABLE }, async tab => {
    await openIt(tab)
    expect(tab.dom.text("related-note")).toBe("Related Actions and Plans aren't available for this Session right now. " + NOT_A_STATEMENT)
    expect(tab.dom.visible("related")).toBe(false)
    expect(tab.dom.visible("views")).toBe(false)
    expect(pageText(tab)).not.toMatch(/attribution/i)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Plan: the label beside the heading, and names that do not change

test("one readable Plan opens directly and its heading carries the Action's label; the closed panels of Plans by Action carry theirs", async () => {
  await inPage({ actions: "actions/valid/tracked-mixed-ties.json", plans: { [A1]: "plan/valid/tracked-linked-task.json" } }, async tab => {
    await openIt(tab)
    await goPlan(tab, 1)
    await until("the Plan", () => taskNames(tab).length === 3)
    expect(tab.dom.text("h-plan")).toBe("Plan")
    expect(panels(tab).map(({ tag, title, labels, open }) => ({ tag, title, labels, open }))).toEqual([{ tag: "Plan · Revision 3", title: "Fix cache expiry", labels: [BEST], open: true }])
    expect(posted(tab, PLAN_ROUTE).map(request => request.body)).toEqual([JSON.stringify({ handle: X, action: A1 })])
  })
  await inPage({ actions: "actions/valid/tracked-two-plans.json", plans: { [A1]: "plan/valid/tracked-linked-task.json", [A2]: "plan/valid/tracked-provisional-withheld.json" } }, async tab => {
    await openIt(tab)
    await goPlan(tab, 2)
    expect(tab.dom.text("h-plan")).toBe("Plans by Action")
    // Both panels are closed and nothing was read for them, yet each heading already names how well its Action is tied: the Action's attribution is the best of its ties.
    expect(panels(tab).map(({ title, labels, open }) => ({ title, labels, open }))).toEqual([
      { title: "Fix cache expiry", labels: [BEST], open: false }, { title: "Regression coverage", labels: [PROVISIONAL], open: false }])
    expect(posted(tab, PLAN_ROUTE)).toEqual([])
    // Each opens on its own and keeps its label; closing one leaves the other.
    panels(tab)[1]!.toggle.click()
    await until("B", () => taskNames(tab).length === 3)
    panels(tab)[0]!.toggle.click()
    await until("A", () => taskNames(tab).length === 6)
    expect(panels(tab).map(({ labels, open }) => ({ labels, open }))).toEqual([{ labels: [BEST], open: true }, { labels: [PROVISIONAL], open: true }])
    panels(tab)[0]!.toggle.click()
    expect(panels(tab).map(({ labels, open }) => ({ labels, open }))).toEqual([{ labels: [BEST], open: false }, { labels: [PROVISIONAL], open: true }])
    expect(posted(tab, PLAN_ROUTE).map(request => request.body)).toEqual([JSON.stringify({ handle: X, action: A2 }), JSON.stringify({ handle: X, action: A1 })])
  })
})

test("without tracking the Plan has no label, and every exact name, control and expansion is the same as with it", async () => {
  const run = (actions: string, plan: string) => inPage({ actions, plans: { [A1]: plan } }, async tab => {
    await openIt(tab)
    const item = tab.dom.get("related-list").children[0]!
    const link = within(item, "a")!
    const before = { link: link.textContent, labelledby: link.getAttribute("aria-labelledby"), name: within(item, "p", "name text")!.textContent }
    tab.click("go-plan")
    await until("the Plan", () => showingPlans(tab) && taskNames(tab).length === 3)
    const [panel] = panels(tab)
    const summary = taskBoxes(tab).flatMap(box => box.descendants().filter(node => node.tag === "summary")).map(node => node.textContent)
    // Expanding a task is not a destination; the entry remembers the task position only, never a label or a word of the Plan.
    const details = taskBoxes(tab).map(box => within(box, "details")).filter((node): node is FakeNode => !!node)
    const index = tab.history.index
    details[0]!.open = true
    details[0]!.dispatch("toggle")
    const kept = JSON.stringify(state(tab))
    return { before, heading: tab.dom.text("h-plan"), panel: { tag: panel!.tag, title: panel!.title, toggle: panel!.toggle.textContent, controls: panel!.toggle.getAttribute("aria-controls"), expanded: panel!.toggle.getAttribute("aria-expanded") },
      tasks: taskNames(tab), summary, seen: state(tab).seen, index, same: tab.history.index === index, kept, labelled: pageText(tab).match(/attribution/gi)?.length ?? 0 }
  })
  const tracked = await run("actions/valid/tracked-first-page.json", "plan/valid/tracked-linked-task.json")
  const plain = await run("actions/valid/untracked.json", "plan/valid/untracked.json")
  expect(tracked.labelled).toBeGreaterThan(0)
  expect(plain.labelled).toBe(0)
  const { labelled: _a, kept: keptTracked, ...a } = tracked
  const { labelled: _b, kept: keptPlain, ...b } = plain
  expect(a).toEqual(b)
  expect(a.before).toEqual({ link: "View Plan · Revision 3", labelledby: "rl-0 rt-0", name: "Fix cache expiry" })
  expect(a.panel).toEqual({ tag: "Plan · Revision 3", title: "Fix cache expiry", toggle: "View plan · Revision 3", controls: "pb-0", expanded: "true" })
  expect(a.summary).toEqual(["Task details"])
  expect(a.seen).toEqual([[A1, 3, [2]]])
  expect(a.same).toBe(true)
  for (const kept of [keptTracked, keptPlain]) expect(kept).not.toMatch(/attribution|best|provisional|tracking/i)
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Withheld progress is not an absent control

test("withheld progress says so once and shows no status and no control; an absent control says nothing and still shows its report", async () => {
  await inPage({ actions: "actions/valid/tracked-two-plans.json", plans: { [A1]: "plan/valid/tracked-linked-task.json", [A2]: "plan/valid/tracked-provisional-withheld.json" } }, async tab => {
    await openIt(tab)
    await goPlan(tab, 2)
    panels(tab)[1]!.toggle.click()
    await until("withheld", () => taskNames(tab).length === 3)
    const [, withheld] = panels(tab)
    expect(withheld!.region.descendants().filter(node => node.textContent === WITHHELD)).toHaveLength(1)
    expect(taskNames(tab)).toEqual(["Cache correctness", "Cover the TTL path", "Cover expiry at the edge"])
    expect(withheld!.region.descendants().filter(node => node.className.includes("status"))).toEqual([])
    expect(anchorsIn(withheld!.region)).toEqual([])
    expect(withheld!.region.textContent).not.toMatch(REASONS)
    panels(tab)[0]!.toggle.click()
    await until("shown", () => taskNames(tab).length === 6)
    const [shown] = panels(tab)
    // Progress is shown there: no word of it being withheld, and its Plan still says the Plan is that Session's, in the heading, with its own label.
    expect(shown!.region.descendants().filter(node => node.textContent === WITHHELD)).toEqual([])
    const [phase, repro, fix] = taskBoxes(tab).slice(0, 3)
    expect(phase!.textContent).not.toMatch(/reported/i)
    expect(anchorsIn(repro!)).toEqual([])                                                   // no entry key: the report is shown, without a control
    expect(repro!.textContent).toMatch(/^Task · repro.*Open.*Reopening reported by reviewer, recorded .*against Plan revision 2.*Reported by the agent, not independently checked/s)
    expect(repro!.textContent).not.toMatch(REASONS)
    expect(anchorsIn(fix!)).toHaveLength(1)                                                 // its report is matched to R's entry
    expect(fix!.textContent).toMatch(/Needs reconfirmation.*Completion reported by coder, recorded .*against Plan revision 2/s)
  })
})

test("with no tracking no task is linked and no report is hidden: every report is text, none is a control, and nothing says why", async () => {
  await inPage({ actions: "actions/valid/untracked.json", plans: { [A1]: "plan/valid/untracked.json" } }, async tab => {
    await openIt(tab)
    await goPlan(tab, 1)
    await until("the Plan", () => taskNames(tab).length === 3)
    expect(anchorsIn(tab.dom.get("plans"))).toEqual([])
    expect(taskBoxes(tab).map(box => box.textContent).join("\n")).toMatch(/Completion reported by coder.*Reopening reported by reviewer|Reopening reported by reviewer.*Completion reported by coder/s)
    expect(pageText(tab)).not.toMatch(REASONS)
    expect(pageText(tab)).not.toContain(WITHHELD)
    expect(pageText(tab)).not.toMatch(/attribution/i)
  })
})

test("an empty saved Plan says so beside its label, apart from a Plan that is withheld or has no saved Plan", async () => {
  await inPage({ actions: "actions/valid/tracked-mixed-ties.json", plans: { [A1]: "plan/valid/tracked-empty.json" } }, async tab => {
    await openIt(tab)
    await goPlan(tab, 1)
    await until("empty", () => panels(tab)[0]!.region.textContent.includes("No tasks in this revision"))
    expect(panels(tab)[0]!.labels).toEqual([BEST])
    expect(panels(tab)[0]!.region.textContent).not.toContain(WITHHELD)
    expect(related(tab)[1]).toContain("No saved Plan")
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// A linked task: exact handles, the named return and a stale link

test("a linked task opens its reporter's entry by the reporter's handle and the entry's own, and returns to the Plan with its labels read again", async () => {
  for (const file of ["plan/valid/tracked-linked-task.json", "plan/valid/tracked-link-to-viewed-session.json"]) {
    const viewed = file.includes("viewed")
    await inPage({ actions: "actions/valid/tracked-mixed-ties.json", plans: { [A1]: file } }, async tab => {
      await openIt(tab)
      await goPlan(tab, 1)
      await until("the Plan", () => taskNames(tab).length === 3)
      const [link] = anchorsIn(tab.dom.get("plans"))
      const timelineReads = posted(tab, "/catalog/session/timeline").length
      link!.click()
      await until("the reporter's entry", () => tab.dom.visible("return") && tab.dom.visible("timeline-pane") && entriesOf(tab).length === 1 && posted(tab, ENTRY_ROUTE).length === 1)
      // The Session named by the task's link is the reporter's own handle (the viewed Session's, where the reporter is the viewed Session); the entry is the sealed one.
      const reads = posted(tab, "/catalog/session/timeline").slice(timelineReads).map(request => request.body)
      expect(reads, file).toEqual([JSON.stringify({ handle: viewed ? X : R })])
      expect(posted(tab, ENTRY_ROUTE).map(request => request.body), file).toEqual([JSON.stringify({ handle: viewed ? X : R, entry: ENTRY_HANDLE })])
      expect(tab.dom.text("return"), file).toBe(viewed ? "Back to the Plan" : "Back to the Plan in Session " + named(RAIL_TITLE))
      tab.history.back()
      await until("the Plan again", () => showingPlans(tab) && taskNames(tab).length === 3 && panels(tab).length === 1)
      expect(panels(tab)[0]!.labels, file).toEqual([BEST])
      expect(anchorsIn(tab.dom.get("plans")), file).toHaveLength(1)
    })
  }
})

test("coming back from a task's entry, by Back or by the named return, puts focus on the exact task link that was used, never on another link of the Plan", async () => {
  const reporterLinks = (tab: Tab, region = "plans") => anchorsIn(tab.dom.get(region))
  // Two linked tasks of one Plan, to two different entries of the reporter: the first or the second may have been the one used.
  const expectedEntry = (label: string) => label.startsWith("Reopening") ? rowHandle(0) : rowHandle(1)
  for (const way of ["history", "return"] as const) {
    for (const index of [1, 0]) {
      await inPage({ actions: "actions/valid/tracked-mixed-ties.json", plans: { [A1]: "plan/valid/tracked-two-linked-tasks.json" }, reporterRows: 2 }, async tab => {
        await openIt(tab)
        await goPlan(tab, 1)
        await until("the Plan", () => reporterLinks(tab).length === 2)
        const used = reporterLinks(tab)[index]!, label = used.textContent
        expect(new Set(reporterLinks(tab).map(link => link.textContent)).size, "the two links read differently").toBe(2)
        used.click()
        await until("the reporter's entry", () => tab.dom.visible("return") && posted(tab, ENTRY_ROUTE).length === 1)
        expect(JSON.parse(posted(tab, ENTRY_ROUTE)[0]!.body).entry, `${way} ${index}`).toBe(expectedEntry(label))
        if (way === "history") tab.history.back(); else tab.click("return")
        await until("the Plan again", () => showingPlans(tab) && reporterLinks(tab).length === 2)
        await until("focus", () => tab.dom.active !== null)
        const [first, second] = reporterLinks(tab)
        // The Plan was read again, so the links are new nodes: the one that has focus is the one in the same place, with the same words, and no other.
        expect(tab.dom.active === (index === 0 ? first : second), `${way} ${index}: focus is on the link that was used`).toBe(true)
        expect(tab.dom.active!.textContent, `${way} ${index}`).toBe(label)
        expect(tab.dom.active === (index === 0 ? second : first)).toBe(false)
      })
    }
  }
  // In Plans by Action the same, inside the panel that was open: the link of the second task of the first Plan, with the other Plan's panel closed.
  await inPage({ actions: "actions/valid/tracked-two-plans.json", plans: { [A1]: "plan/valid/tracked-two-linked-tasks.json", [A2]: "plan/valid/tracked-provisional-withheld.json" }, reporterRows: 2 }, async tab => {
    await openIt(tab)
    await goPlan(tab, 2)
    panels(tab)[0]!.toggle.click()
    await until("the first Plan", () => reporterLinks(tab).length === 2)
    const used = reporterLinks(tab)[1]!, label = used.textContent
    used.click()
    await until("the reporter's entry", () => tab.dom.visible("return") && posted(tab, ENTRY_ROUTE).length === 1)
    tab.history.back()
    await until("Plans by Action again", () => showingPlans(tab) && reporterLinks(tab).length === 2)
    await until("focus", () => tab.dom.active !== null)
    expect(panels(tab).map(panel => panel.open)).toEqual([true, false])
    expect(tab.dom.active === reporterLinks(tab)[1]).toBe(true)
    expect(tab.dom.active!.textContent).toBe(label)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// The closed wire

test("the page accepts only the exact Actions answer: every extra, missing, mistyped or reordered key is one plain failure with nothing rendered", async () => {
  for (const file of wireFiles("actions/invalid")) {
    await inPage({ actions: file }, async tab => {
      tab.openRow(0)
      await until(file, () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text"), file).toBe(UNEXPECTED)
      expect(tab.dom.get("related-list").children, file).toHaveLength(0)
      expect(posted(tab, PLAN_ROUTE), file).toEqual([])
      expect(pageText(tab), file).not.toMatch(/Fix cache expiry|Session attribution/)
    })
  }
})

test("the page accepts only the exact Plan answer: every extra, missing, mistyped or reordered key is one plain failure with nothing rendered", async () => {
  for (const file of wireFiles("plan/invalid")) {
    await inPage({ actions: "actions/valid/tracked-mixed-ties.json", plans: { [A1]: file } }, async tab => {
      await openIt(tab)
      tab.click("go-plan")
      await until(file, () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text"), file).toBe(UNEXPECTED)
      expect(tab.dom.get("plans").children, file).toHaveLength(0)
      expect(pageText(tab), file).not.toMatch(/Correct TTL|Session attribution/)
    })
  }
})

test("a Plan body that links a task while tracking is off is not an answer: one plain failure, no task and no link shown, whether or not the list was tracked", async () => {
  // Without tracking no task is linked (ARS-025 section 11.3); a body that links one is refused whole, and its report is not shown without the link either.
  const refused = "plan/invalid/untracked-task-link.json"
  expect(wireFixture(refused).tracking).toBe(false)
  expect(JSON.stringify(wireFixture(refused).plan.nodes)).toContain('"entry":{"session"')
  for (const actions of ["actions/valid/untracked.json", "actions/valid/tracked-mixed-ties.json"]) {
    await inPage({ actions, plans: { [A1]: refused } }, async tab => {
      await openIt(tab)
      await goPlanAny(tab)
      await until(actions, () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text"), actions).toBe(UNEXPECTED)
      expect(tab.dom.get("plans").children, actions).toHaveLength(0)
      expect(anchorsIn(tab.dom.get("plans")), actions).toHaveLength(0)
      expect(pageText(tab), actions).not.toMatch(/Correct TTL|reported by coder/)
      expect(posted(tab, ENTRY_ROUTE), actions).toEqual([])
    })
  }
  // The same Plan without the link is the valid untracked one: its report is shown, with no control.
  await inPage({ actions: "actions/valid/untracked.json", plans: { [A1]: "plan/valid/untracked.json" } }, async tab => {
    await openIt(tab)
    await goPlanAny(tab)
    await until("the Plan", () => taskNames(tab).length === 3)
    expect(anchorsIn(tab.dom.get("plans"))).toHaveLength(0)
    expect(tab.dom.get("plans").textContent).toContain("Completion reported by coder")
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Exact handles

test("the Session is the request's own handle and nothing else: an answer for another Session, Action or list is refused, and a continuation goes back unchanged with its own handle", async () => {
  // The list names Session X; asked about Session 2, it is not that Session's answer.
  await inPage({ actions: () => json(wireText("actions/valid/tracked-mixed-ties.json")) }, async tab => {
    tab.openRow(1)
    await until("another Session", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.text("down-text")).toBe(UNEXPECTED)
    expect(posted(tab, ACTIONS_ROUTE).map(request => request.body)).toEqual([JSON.stringify({ handle: hex("2") })])
  })
  // A Plan that names another Action than the one asked for is not that Plan.
  await inPage({ actions: "actions/valid/tracked-mixed-ties.json", plans: { [A1]: "plan/valid/tracked-provisional-withheld.json" } }, async tab => {
    await openIt(tab)
    tab.click("go-plan")
    await until("another Action", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.text("down-text")).toBe(UNEXPECTED)
  })
  // A Plan that names another Session than the list's: Session 2's list is the fixture's with that Session's own identity (only the handle is set), its Plan is still X's.
  await inPage({ actions: request => json({ ...wireFixture("actions/valid/tracked-mixed-ties.json"), session: { handle: request.handle } }), plans: () => json(wireText("plan/valid/tracked-linked-task.json")) }, async tab => {
    await openIt(tab, 1)
    tab.click("go-plan")
    await until("another Session's Plan", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.text("down-text")).toBe(UNEXPECTED)
    expect(posted(tab, PLAN_ROUTE).map(request => request.body)).toEqual([JSON.stringify({ handle: hex("2"), action: A1 })])
  })
  // The continuation of a list is the owner's opaque token, posted back as it is, with the Session's own handle, and its page joins the list.
  await inPage({ actions: (request, count) => json(wireText(count === 1 ? "actions/valid/tracked-first-page.json" : "actions/valid/tracked-later-page.json")) }, async tab => {
    await openIt(tab)
    expect(related(tab).map(item => item[0])).toEqual(["Fix cache expiry"])
    tab.dom.get("related").open = true
    expect(tab.dom.visible("more-actions")).toBe(true)
    tab.click("more-actions")
    await until("the later page", () => related(tab).length === 2)
    expect(posted(tab, ACTIONS_ROUTE).map(request => request.body)).toEqual([JSON.stringify({ handle: X }), JSON.stringify({ handle: X, continuation: C1 })])
    expect(related(tab)[1]).toEqual(["Retire the old cache", "Goal: Remove the legacy layer", `State: active · Tied to this Session by: recorded activity, current selection · ${PROVISIONAL}`, "No saved Plan"])
    expect(tab.dom.visible("more-actions")).toBe(false)
    expect(tab.dom.text("related-summary")).toBe("Related Actions · 2 Actions")
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// A different read is a different view

test("a Plan whose Action is tied differently from the list, or at another revision, is the changed view, never spliced in; starting again reads the list afresh", async () => {
  const cases: Array<[string, string]> = [
    ["a Plan whose Action is tied differently from the list", "plan/valid/tracked-a1-attribution-drift.json"],
    ["a Plan at another revision than the list offered", "plan/valid/tracked-a1-revision-drift.json"],
  ]
  for (const [name, plan] of cases) {
    await inPage({ actions: "actions/valid/tracked-mixed-ties.json", plans: { [A1]: plan } }, async tab => {
      await openIt(tab)
      tab.click("go-plan")
      await until(name, () => tab.dom.views()[0] === "changed")
      expect(pageText(tab), name).not.toMatch(/Correct TTL|Session attribution/)
      // Start again is a new read, not a repeat of the old one: the list and then the Session's own Actions are asked for again, from the first page.
      const reads = posted(tab, ACTIONS_ROUTE).length
      tab.click("restart")
      await until(name + ": the list", () => tab.dom.views()[0] === "list")
      await openIt(tab)
      expect(posted(tab, ACTIONS_ROUTE).slice(reads).map(request => request.body), name).toEqual([JSON.stringify({ handle: X })])
    })
  }
})

test("a tracking decision that differs between a Plan and its list, or between pages of one list, is not an answer of the contract: one plain failure, nothing of it shown", async () => {
  for (const [name, config] of [
    ["a Plan read without tracking under a tracked list", { actions: "actions/valid/tracked-mixed-ties.json", plans: { [A1]: "plan/valid/untracked.json" } }],
    ["a tracked Plan under an untracked list", { actions: "actions/valid/untracked.json", plans: { [A1]: "plan/valid/tracked-linked-task.json" } }],
    // The tracking decision is read before the Plan's own state: a tracked answer that says its Plan is unavailable is still not an answer for an untracked list (ARS-025 section 11.4).
    ["a tracked Plan whose state is unavailable, under an untracked list", { actions: "actions/valid/untracked.json", plans: { [A1]: "plan/valid/tracked-state-unavailable.json" } }],
  ] as Array<[string, Config]>) {
    await inPage(config, async tab => {
      await openIt(tab)
      tab.click("go-plan")
      await until(name, () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text"), name).toBe(UNEXPECTED)
      expect(pageText(tab), name).not.toMatch(/Correct TTL|Session attribution/)
    })
  }
  // A later page that decides tracking differently from the page before it is not one list.
  await inPage({ actions: (_request, count) => json(wireText(count === 1 ? "actions/valid/tracked-first-page.json" : "actions/valid/untracked-later-page.json")) }, async tab => {
    await openIt(tab)
    tab.dom.get("related").open = true
    tab.click("more-actions")
    await until("unexpected", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.text("down-text")).toBe(UNEXPECTED)
  })
  // The same when the list is read again as far as the reader had read it (a view, Back): the page that continues the first one must decide tracking as it did.
  await inPage({ actions: (_request, count) => json(wireText(["actions/valid/tracked-first-page.json", "actions/valid/tracked-later-page.json", "actions/valid/tracked-first-page.json", "actions/valid/untracked-later-page.json"][count - 1]!)) }, async tab => {
    await openIt(tab)
    tab.dom.get("related").open = true
    tab.click("more-actions")
    await until("the later page", () => related(tab).length === 2)
    tab.click("go-plan")
    await until("unexpected", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.text("down-text")).toBe(UNEXPECTED)
    expect(posted(tab, ACTIONS_ROUTE).map(request => request.body)).toEqual([JSON.stringify({ handle: X }), JSON.stringify({ handle: X, continuation: C1 }), JSON.stringify({ handle: X }), JSON.stringify({ handle: X, continuation: C1 })])
    expect(posted(tab, PLAN_ROUTE)).toEqual([])
  })
})

test("the unavailable Plan body of any list is the one quiet note, and a nested unavailable state of the same tracking keeps it", async () => {
  // Controls for the tracking check: the top-level unavailable body has no tracking to compare, and an untracked list can be answered by a state that agrees with it.
  for (const [actions, file] of [["actions/valid/untracked.json", PLAN_UNAVAILABLE], ["actions/valid/tracked-mixed-ties.json", PLAN_UNAVAILABLE], ["actions/valid/tracked-mixed-ties.json", "plan/valid/tracked-state-unavailable.json"]] as const) {
    await inPage({ actions, plans: { [A1]: file } }, async tab => {
      await openIt(tab)
      tab.click("go-plan")
      await until(actions + " " + file, () => tab.dom.text("open-status") === PLAN_DOWN)
      expect(showingTimeline(tab)).toBe(true)
    })
  }
})

test("a Plan state that cannot be given is named in its own place, without saying the Plan has no tasks, and the Session stays usable", async () => {
  for (const file of ["plan/valid/tracked-state-unavailable.json", PLAN_UNAVAILABLE]) {
    await inPage({ actions: "actions/valid/tracked-mixed-ties.json", plans: { [A1]: file } }, async tab => {
      await openIt(tab)
      tab.click("go-plan")
      await until(file, () => tab.dom.text("open-status") === PLAN_DOWN)
      expect(showingTimeline(tab)).toBe(true)
      expect(tab.dom.get("plans").children).toHaveLength(0)
      expect(related(tab)[0]).toContain(`saved the Plan · ${BEST}`)
    })
  }
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// ARS-022 P3: these routes name no Session by title, so no answer of them is a title observation

test("neither route observes a title, whatever it answers, the unavailable body included", async () => {
  const names = (tab: Tab) => ({ rail: tab.dom.labels(), heading: titleOf(tab.dom.get("h-session")) })
  await inPage({ actions: "actions/valid/tracked-two-plans.json", plans: { [A1]: "plan/valid/tracked-linked-task.json", [A2]: PLAN_UNAVAILABLE } }, async tab => {
    await openIt(tab)
    const before = names(tab)
    expect(before.heading).toBe(RAIL_TITLE)
    await goPlan(tab, 2)
    panels(tab)[0]!.toggle.click()
    await until("a Plan", () => taskNames(tab).length === 3)
    panels(tab)[1]!.toggle.click()                                  // its answer is the unavailable body
    await until("unavailable", () => tab.dom.text("plan-status") !== "")
    expect(tab.dom.text("plan-status")).toBe("this Plan isn't available right now. That is not a statement that it has no tasks.")
    expect(names(tab)).toEqual(before)
    tab.history.back()
    await until("timeline", () => showingTimeline(tab))
    expect(names(tab)).toEqual(before)
  })
  // The Actions route's unavailable body: the Session keeps its name in the rail and its heading.
  await inPage({ actions: ACTIONS_UNAVAILABLE }, async tab => {
    const rail = tab.dom.labels()
    await openIt(tab)
    expect(names(tab)).toEqual({ rail, heading: RAIL_TITLE })
    expect(rail[0]).toBe(RAIL_TITLE)
  })
  // A refused body leaves no name either: nothing of a malformed answer reaches the rail on the way back.
  await inPage({ actions: "actions/invalid/session-carries-title.json" }, async tab => {
    tab.openRow(0)
    await until("refused", () => tab.dom.views()[0] === "unavailable")
    expect(pageText(tab)).not.toContain("Fix cache expiry")
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Prior transitions and stale replies

test("views, Back and Forward read the Session again: labels and expansions come back from fresh answers, and the history entry holds no label", async () => {
  await inPage({ actions: "actions/valid/tracked-two-plans.json", plans: { [A1]: "plan/valid/tracked-linked-task.json", [A2]: "plan/valid/tracked-provisional-withheld.json" } }, async tab => {
    await openIt(tab)
    const actionReads = () => posted(tab, ACTIONS_ROUTE).length
    await goPlan(tab, 2)
    panels(tab)[0]!.toggle.click()
    await until("A", () => taskNames(tab).length === 3)
    const [details] = taskBoxes(tab).map(box => within(box, "details")).filter((node): node is FakeNode => !!node)
    details!.open = true
    details!.dispatch("toggle")
    expect(state(tab).seen).toEqual([[A1, 3, [2]]])
    expect(JSON.stringify(state(tab))).not.toMatch(/attribution|best|provisional|tracking|Fix cache/i)
    // Plan → Timeline by link: the Related Actions are read again and still say what each tie is.
    const reads = actionReads()
    tab.click("go-timeline")
    await until("timeline", () => showingTimeline(tab) && actionReads() === reads + 1)
    expect(related(tab)[0]).toContain(`saved the Plan · ${BEST}`)
    // Back to the Plan: read again, the Plan that was open is open again with its details, the other is still closed, and the labels are those of the fresh answers.
    tab.history.back()
    await until("plan entry", () => showingPlans(tab) && taskNames(tab).length === 3)
    expect(panels(tab).map(({ labels, open }) => ({ labels, open }))).toEqual([{ labels: [BEST], open: true }, { labels: [PROVISIONAL], open: false }])
    expect(taskBoxes(tab).map(box => within(box, "details")).filter((node): node is FakeNode => !!node)[0]!.open).toBe(true)
    expect(tab.dom.active).toBe(tab.dom.get("go-timeline"))
    tab.history.forward()
    await until("forward", () => showingTimeline(tab))
    expect(related(tab).map(item => item[0])).toEqual(["Fix cache expiry", "Regression coverage"])
    // The Action link of the list opens exactly that Action's Plan, in the Plans by Action view, and focuses its button.
    tab.dom.get("related").open = true
    const second = tab.dom.get("related-list").children[1]!
    within(second, "a")!.click()
    await until("action link", () => showingPlans(tab) && panels(tab).length === 2 && panels(tab)[1]!.open && taskNames(tab).length === 3)
    expect(panels(tab).map(({ labels, open }) => ({ labels, open }))).toEqual([{ labels: [BEST], open: false }, { labels: [PROVISIONAL], open: true }])
    expect(tab.dom.active).toBe(panels(tab)[1]!.toggle)
  })
})

test("a reply that arrives after the reader has moved on changes nothing: not the view, not a name, not focus", async () => {
  // A Plan read still waiting when the reader leaves the Session for the list.
  {
    const held = gate()
    await inPage({ actions: "actions/valid/tracked-two-plans.json", plans: async () => { await held.open; return json(wireText("plan/valid/tracked-linked-task.json")) } }, async tab => {
      await openIt(tab)
      await goPlan(tab, 2)
      const rail = tab.dom.labels()
      panels(tab)[0]!.toggle.click()
      await until("asked", () => posted(tab, PLAN_ROUTE).length === 1)
      tab.history.back(); tab.history.back()
      await until("list", () => tab.dom.views()[0] === "list")
      held.release()
      await new Promise(resolve => setTimeout(resolve, 60))
      expect(tab.dom.views()).toEqual(["list"])
      expect(tab.dom.labels()).toEqual(rail)
      expect(pageText(tab)).not.toContain("Correct TTL")
    })
  }
  // A Plan read still waiting when its own panel is closed again stays closed.
  {
    const held = gate()
    await inPage({ actions: "actions/valid/tracked-two-plans.json", plans: async () => { await held.open; return json(wireText("plan/valid/tracked-linked-task.json")) } }, async tab => {
      await openIt(tab)
      await goPlan(tab, 2)
      panels(tab)[0]!.toggle.click()
      await until("asked", () => posted(tab, PLAN_ROUTE).length === 1)
      panels(tab)[0]!.toggle.click()
      held.release()
      await new Promise(resolve => setTimeout(resolve, 60))
      expect(panels(tab).map(({ open, labels }) => ({ open, labels }))).toEqual([{ open: false, labels: [BEST] }, { open: false, labels: [PROVISIONAL] }])
      expect(taskNames(tab)).toEqual([])
      expect(state(tab).seen).toEqual([])
    })
  }
  // A list still waiting when the reader opens another Session: the late list is not shown under the other Session, and no name moves.
  {
    const held = gate()
    await inPage({ actions: async request => { if (request.handle === X) await held.open; return json(wireText(request.handle === X ? "actions/valid/tracked-mixed-ties.json" : ACTIONS_UNAVAILABLE)) } }, async tab => {
      const rail = tab.dom.labels()
      tab.openRow(0)
      await until("asked", () => posted(tab, ACTIONS_ROUTE).length === 1)
      tab.openRow(1)
      await until("the other Session", () => tab.dom.views()[0] === "session" && tab.dom.text("related-note") !== "")
      held.release()
      await new Promise(resolve => setTimeout(resolve, 60))
      expect(tab.dom.views()).toEqual(["session"])
      expect(tab.dom.get("related-list").children).toHaveLength(0)
      expect(tab.dom.visible("views")).toBe(false)
      expect(pageText(tab)).not.toContain("Session attribution")
      expect(tab.dom.labels()).toEqual(rail)
    })
  }
  // A page of Actions still waiting when the reader goes back to the list is not added to anything.
  {
    const held = gate()
    await inPage({ actions: async (_request, count) => { if (count === 2) await held.open; return json(wireText(count === 1 ? "actions/valid/tracked-first-page.json" : "actions/valid/tracked-later-page.json")) } }, async tab => {
      await openIt(tab)
      tab.dom.get("related").open = true
      tab.click("more-actions")
      await until("asked", () => posted(tab, ACTIONS_ROUTE).length === 2)
      tab.history.back()
      await until("list", () => tab.dom.views()[0] === "list")
      held.release()
      await new Promise(resolve => setTimeout(resolve, 60))
      expect(tab.dom.views()).toEqual(["list"])
      expect(tab.dom.get("related-list").children).toHaveLength(1)   // the page that was read before the reader left; the late one was added to nothing
      expect(tab.dom.text("related-summary")).toBe("Related Actions · 1 Action shown")
    })
  }
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Keyboard and narrow widths (the real keyboard and layout are the Chrome proof's; here the structure it relies on)

for (const width of [1280, 320]) {
  test(`every control is a native link, button or disclosure in reading order, and the labels are text that no keyboard stops on (${width} px)`, async () => {
    await inPage({ actions: "actions/valid/tracked-two-plans.json", plans: { [A1]: "plan/valid/tracked-linked-task.json", [A2]: "plan/valid/tracked-provisional-withheld.json" }, viewport: width }, async tab => {
      await openIt(tab)
      await goPlan(tab, 2)
      panels(tab).forEach(panel => panel.toggle.click())
      await until("both", () => taskNames(tab).length === 6)
      const all = tab.dom.root.descendants()
      const tabbable = all.filter(node => node.getAttribute("tabindex") !== null && node.getAttribute("tabindex") !== "-1")
      expect(tabbable.filter(node => Number(node.getAttribute("tabindex")) > 0)).toEqual([])
      const labels = all.filter(node => node.className.split(" ").includes("qual") && [BEST, PROVISIONAL].includes(node.textContent))
      expect(labels.length).toBeGreaterThanOrEqual(4)
      expect(labels.every(node => node.tag === "span" && node.getAttribute("tabindex") === null && !["a", "button", "summary"].includes(node.parent!.tag))).toBe(true)
      const controls = [...tab.dom.get("related-list").descendants(), ...tab.dom.get("plans").descendants()].filter(node => ["a", "button", "summary"].includes(node.tag))
      expect(controls.length).toBeGreaterThan(0)
      // The Plan heading's label comes after the heading and before its button, so it is read in the order it is seen.
      const section = tab.dom.get("plans").children[0]!
      expect(section.children.map(child => child.tag)).toEqual(["p", "h3", "span", "button", "div"])
    })
  })
}
