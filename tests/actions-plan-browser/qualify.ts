// Fixture-only browser proof for Related Actions and the Plan view on the Session page (ARS-025 section 11; DS-004 "When a Session moves or is replaced", "Plan · what was
// intended"): the real page and the real listener (which serves only the page), with every /catalog answer a SYNTHETIC body served byte for byte, with no translation:
// tests/fixtures/ars025-actions-plan/ (the two routes), tests/fixtures/ars025-family-timeline/ (the rail) and tests/fixtures/ars025-entry-detail/ (the entry a task links to). Driven in a real
// Chrome by keyboard at 1280 and 320 CSS px, and at 320 with the page's text doubled. It reads no live data and uses no installed host, so it does not stand in for the installed proof.
//
// Run from the repository root, with the directory of a Playwright install (the one that holds node_modules/playwright-core):
//   LOOM_TIMELINE_BROWSER_DEPS=/path/to/dir bun tests/actions-plan-browser/qualify.ts
// LOOM_ACTIONS_PLAN_BROWSER_ONLY, when set to one of the widths below ("1280px", "320px", "320px, text doubled"), runs that one only (the doubled-text comparison then needs "320px" too, so it is skipped).
// LOOM_TIMELINE_BROWSER_CHROME names the browser executable (default: google-chrome); LOOM_TIMELINE_BROWSER_OUT, when set, is a directory for screenshots.
// It is not part of the default test run.
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { startDashboardListener } from "../../src/dashboard-listener.js"
import { A1, A2, ACTIONS_ROUTE, BEST, PLAN_ROUTE, PROVISIONAL, R, wireFiles, wireText, X } from "../helpers/actions-plan-fixtures.js"
import { clickRail } from "../helpers/rail-browser.js"
import { ENTRY_ROUTE, entryFixture, rowEntry, rowHandle, timelineRows, timelineWith } from "../helpers/entry-detail-fixtures.js"
import { railOf } from "../helpers/recorded-activity-fixtures.js"

if (!process.env.LOOM_TIMELINE_BROWSER_DEPS) throw new Error("Set LOOM_TIMELINE_BROWSER_DEPS to a directory with node_modules/playwright-core")
const require = createRequire(process.env.LOOM_TIMELINE_BROWSER_DEPS.replace(/\/?$/, "/") + "package.json")
const { chromium } = require("playwright-core")

const checks: Array<[string, boolean, string]> = []
const check = (name: string, ok: boolean, detail = "") => { checks.push([name, ok, detail]); console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " :: " + detail : "")) }

const TITLE = "Investigate stale reads"
const UNEXPECTED = "Loom gave an unexpected answer (status 200)."
const ACTIONS_UNAVAILABLE = "actions/valid/unavailable.json", PLAN_UNAVAILABLE = "plan/valid/unavailable.json"

/** What the fixture "server" answers right now: the file for the Actions route and, per Action handle, the file for the Plan route. */
const state = { actions: "actions/valid/tracked-mixed-ties.json", plans: {} as Record<string, string>, hold: null as Promise<void> | null,
  /** When set, the reporter R's Timeline lists this many dated rows (`rowHandle(i)`, each its own entry) instead of the one row of the entry under test. */
  reporterRows: 0,
  /** Every request the page sent to a Session route since the page opened, in order. */
  trace: [] as Array<{ path: string; body: any }> }
const asked = (path: string, mark = 0) => state.trace.slice(mark).filter(request => request.path === path)

const probe = createServer(); await new Promise<void>(r => probe.listen(0, "127.0.0.1", r)); const port = (probe.address() as { port: number }).port; await new Promise<void>(r => probe.close(() => r()))
const listener = await startDashboardListener(port, {})
if (!listener) throw new Error("the listener did not start")
const origin = `http://127.0.0.1:${port}`

const browser = await chromium.launch({ executablePath: process.env.LOOM_TIMELINE_BROWSER_CHROME ?? "google-chrome", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] })
const out = process.env.LOOM_TIMELINE_BROWSER_OUT

/** The page's own text sizes doubled (every font and font-size declaration), served under a CSP whose style hash is recomputed, so the policy is not bypassed. */
function doubled(html: string, csp: string) {
  const style = /<style>([\s\S]*)<\/style>/.exec(html)![1]!
  const bigger = style.replace(/(font(?:-size)?:)([^;}]*)/g, (_all, name: string, value: string) => name + value.replace(/(\d+(?:\.\d+)?)px/g, (_px, n: string) => `${Number(n) * 2}px`))
  const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`
  return { body: html.replace(style, bigger), csp: csp.replace(hash(style), hash(bigger)), changed: bigger !== style }
}

async function openPage(width: number, options: { double?: boolean; height?: number } = {}) {
  state.trace = []
  const claim = entryFixture("valid/claim-best-effort.json")
  const context = await browser.newContext({ viewport: { width, height: options.height ?? 800 } })
  const page = await context.newPage()
  const problems: string[] = []
  page.on("console", (message: any) => { if (/content security policy|refused to/i.test(message.text())) problems.push(message.text()) })
  page.on("pageerror", (error: any) => problems.push("pageerror " + error.message))
  if (options.double) await page.route(origin + "/", async (route: any) => {
    const response = await route.fetch()
    const doubledPage = doubled(await response.text(), response.headers()["content-security-policy"])
    if (!doubledPage.changed) problems.push("the text was not doubled")
    await route.fulfill({ response, body: doubledPage.body, headers: { ...response.headers(), "content-security-policy": doubledPage.csp } })
  })
  // Every catalog route is answered from the fixtures, at the network layer: the page's own fetch, headers and credentials are exactly what it sends.
  await page.route("**/catalog/**", async (route: any) => {
    const url = new URL(route.request().url())
    const request = route.request().postDataJSON() ?? {}
    if (url.pathname.startsWith("/catalog/session/")) state.trace.push({ path: url.pathname, body: request })
    const reply = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: typeof body === "string" ? body : JSON.stringify(body) })
    if (url.pathname === "/catalog/sessions") return reply(railOf(X, TITLE))
    if (url.pathname === "/catalog/session/timeline" && state.reporterRows && request.handle === R) return reply(timelineRows(R, "Run tests", state.reporterRows))
    if (url.pathname === "/catalog/session/timeline") return reply(timelineWith(request.handle, request.handle === X ? TITLE : "Run tests", claim.entry))
    if (url.pathname === ENTRY_ROUTE && state.reporterRows && request.handle === R) return reply({ ...claim, session: { handle: R, title: "Run tests" }, entry: rowEntry(Number(String(request.entry)[1])) })
    if (url.pathname === ENTRY_ROUTE) return reply({ ...claim, session: { handle: request.handle, title: request.handle === X ? TITLE : "Run tests" } })
    if (url.pathname === ACTIONS_ROUTE) return reply(wireText(request.handle === X ? state.actions : ACTIONS_UNAVAILABLE))
    if (url.pathname === PLAN_ROUTE) { if (state.hold) await state.hold; return reply(wireText(request.handle === X && state.plans[request.action] ? state.plans[request.action]! : PLAN_UNAVAILABLE)) }
    // Recorded activity is not this proof's subject: a read that failed, which says nothing about any title.
    if (url.pathname === "/catalog/session/statistics") return reply({ status: "unavailable-host" }, 503)
    return reply({ status: "unavailable" })
  })
  await page.goto(origin + "/")
  await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 2)
  return { context, page, problems }
}
const openSelf = async (page: any) => {
  await clickRail(page, "#sessions a:first-of-type .name")
  await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length > 0 && document.getElementById("related-summary") !== null)
}
const focused = (page: any) => page.evaluate(() => document.activeElement?.id || document.activeElement?.getAttribute("aria-controls") || document.activeElement?.tagName)
/** Tab until the focused element is `id` (or the control whose aria-controls is `id`). */
async function tabTo(page: any, id: string, presses = 250) {
  for (let i = 0; i < presses; i++) { await page.keyboard.press("Tab"); if ((await focused(page)) === id) return true }
  return false
}
/** Tab until the focused element is a link inside the element `id`. */
async function tabToAnchorIn(page: any, id: string, presses = 250) {
  for (let i = 0; i < presses; i++) { await page.keyboard.press("Tab"); if (await page.evaluate((target: string) => document.activeElement?.tagName === "A" && !!document.activeElement.closest("#" + target), id)) return true }
  return false
}
/** Tab until the focused element is the link inside `region` whose words are `words`. */
async function tabToLink(page: any, region: string, words: string, presses = 250) {
  for (let i = 0; i < presses; i++) { await page.keyboard.press("Tab"); if (await page.evaluate(([target, label]: string[]) => document.activeElement?.tagName === "A" && document.activeElement.textContent === label && !!document.activeElement.closest("#" + target), [region, words])) return true }
  return false
}
/** Layout facts of what this proof is about: nothing scrolls sideways, nothing sticks out of the window, and every control is a real target. */
const layoutOf = (page: any) => page.evaluate(() => {
  const parts = ["related", "related-note", "views", "plan-view", "open-status", "return"].map(id => document.getElementById(id)!).filter(el => !!el && !el.hidden && el.getBoundingClientRect().height > 0)
  const inside = parts.flatMap(part => [part, ...part.querySelectorAll("*")]) as HTMLElement[]
  const out = inside.filter(el => { const box = el.getBoundingClientRect(); return box.width > 0 && (box.right > window.innerWidth + 1 || box.left < -1) }).length
  const clipped = inside.filter(el => { const style = getComputedStyle(el); return el.getBoundingClientRect().width > 0 && el.scrollWidth > el.clientWidth + 1 && style.overflowX !== "visible" }).length
  const targets = parts.flatMap(part => [...part.querySelectorAll("summary, button, a")]).filter(el => !(el as HTMLElement).hidden && el.getBoundingClientRect().width > 0)
  const small = targets.filter(el => { const box = el.getBoundingClientRect(); return box.width < 24 || box.height < 24 }).length
  return { doc: document.documentElement.scrollWidth, win: window.innerWidth, out, clipped, small, targets: targets.length }
})
const layoutOk = (l: { doc: number; win: number; out: number; clipped: number; small: number }) => l.doc <= l.win && l.out === 0 && l.clipped === 0 && l.small === 0
/** The element is what has focus, is inside the window, and shows it (:focus-visible), as a keyboard reader sees it. */
const focusSeen = (page: any) => page.evaluate(() => {
  const el = document.activeElement as HTMLElement | null
  if (!el) return { ok: false, why: "no focus" }
  const box = el.getBoundingClientRect()
  const inside = box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight
  return { ok: inside && el.matches(":focus-visible"), why: JSON.stringify({ id: el.id || el.tagName, top: box.top, bottom: box.bottom, win: window.innerHeight, visible: el.matches(":focus-visible") }) }
})
const text = (page: any, id: string) => page.evaluate((target: string) => document.getElementById(target)!.textContent, id)
const shown = (page: any, id: string) => page.evaluate((target: string) => { const el = document.getElementById(target); return !!el && !el.hidden && el.getBoundingClientRect().height > 0 }, id)
const views = (page: any) => page.evaluate(() => ["list", "session", "changed", "unavailable"].filter(name => { const el = document.getElementById(name === "unavailable" ? "view-unavailable" : "view-" + name); return !!el && !el.hidden }))
/** What each Related Actions item says, line by line. */
const relatedLines = (page: any): Promise<string[][]> => page.evaluate(() => [...document.getElementById("related-list")!.children].map(item => [...item.children].map(child => child.textContent!)))
/** Each Plan panel: tag, heading, the labels beside it, whether its button says it is open, and the notes and links in its body. */
const panelsOf = (page: any): Promise<Array<{ tag: string; title: string; labels: string[]; open: boolean; withheld: number; statuses: number; links: number; tasks: number }>> => page.evaluate(() =>
  [...document.getElementById("plans")!.children].map(section => {
    const region = section.querySelector(".region")!
    return { tag: section.children[0]!.textContent!, title: section.querySelector("h3")!.textContent!, labels: [...section.children].filter(child => child.tagName === "SPAN").map(child => child.textContent!),
      open: section.querySelector("button")!.getAttribute("aria-expanded") === "true", withheld: [...region.querySelectorAll("p")].filter(p => p.textContent === "Progress isn't available for this Plan").length,
      statuses: region.querySelectorAll(".status").length, links: region.querySelectorAll("a").length, tasks: region.querySelectorAll(".task").length }
  }))
const sizes: Record<string, number[]> = {}

try {
  const widths: Array<[string, number, boolean]> = [["1280px", 1280, false], ["320px", 320, false], ["320px, text doubled", 320, true]]
  for (const [label, width, double] of widths) {
    if (process.env.LOOM_ACTIONS_PLAN_BROWSER_ONLY && process.env.LOOM_ACTIONS_PLAN_BROWSER_ONLY !== label) continue
    const tag = `[${label}] `
    // 1. Related Actions with a label for each tie, opened by keyboard; the Plan link by keyboard to a single Plan that opens directly, its heading carrying the label.
    {
      state.actions = "actions/valid/tracked-mixed-ties.json"; state.plans = { [A1]: "plan/valid/tracked-linked-task.json" }
      const { context, page, problems } = await openPage(width, { double })
      await openSelf(page)
      check(tag + "Tab reaches Related Actions, Enter opens the disclosure", (await tabTo(page, "related-summary")) && (await page.keyboard.press("Enter"), await page.evaluate(() => (document.getElementById("related") as HTMLDetailsElement).open)))
      const items = await relatedLines(page)
      check(tag + "each tie's label sits beside the tie's own words and the shared label after its Action's ties", JSON.stringify(items) === JSON.stringify([
        ["Fix cache expiry", "Goal: Stale reads stop after TTL", "State: active · Tied to this Session by:", `saved the Plan · ${BEST}`, `current selection · ${PROVISIONAL}`, "View Plan · Revision 3"],
        ["Regression coverage", "Goal: Cover the TTL path", `State: active · Tied to this Session by: recorded activity · ${PROVISIONAL}`, "No saved Plan"]]), JSON.stringify(items))
      const layout = await layoutOf(page)
      check(tag + "Related Actions keep the layout: no sideways scroll, nothing clipped, every target at least 24 CSS px", layoutOk(layout) && !problems.length, JSON.stringify(layout) + problems.join("; "))
      if (out) await page.screenshot({ path: `${out}/actions-labels-${label.replace(/[^0-9a-z]/g, "")}.png`, fullPage: true })
      const reached = await tabTo(page, "rl-0")
      const focus = await focusSeen(page)
      check(tag + "Tab reaches View Plan, in the window, with its focus ring", reached && focus.ok, focus.why)
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => !document.getElementById("plan-view")!.hidden && document.querySelectorAll("#plans .task").length === 3)
      const [only] = await panelsOf(page)
      check(tag + "one readable Plan opens directly; its heading names the Action and the revision and carries its label", (await text(page, "h-plan")) === "Plan" && JSON.stringify({ ...only, tasks: undefined }) === JSON.stringify({ tag: "Plan · Revision 3", title: "Fix cache expiry", labels: [BEST], open: true, withheld: 0, statuses: 2, links: 1 }), JSON.stringify(only))
      check(tag + "the Plan was asked of the viewed Session by its own handle and the Action's, nothing else", JSON.stringify(asked(PLAN_ROUTE).map(request => request.body)) === JSON.stringify([{ handle: X, action: A1 }]))
      const planLayout = await layoutOf(page)
      check(tag + "the Plan view keeps the layout", layoutOk(planLayout) && !problems.length, JSON.stringify(planLayout) + problems.join("; "))
      if (out) await page.screenshot({ path: `${out}/plan-single-${label.replace(/[^0-9a-z]/g, "")}.png`, fullPage: true })
      // The task whose report is matched has a native link, reached by keyboard; Enter opens the reporter's entry, by the reporter's handle and the entry's, with a named return to the Plan.
      const mark = state.trace.length
      check(tag + "Tab reaches the task's link, a native link inside the Plan", await tabToAnchorIn(page, "plans"))
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => document.getElementById("return") && !document.getElementById("return")!.hidden && document.querySelectorAll("#journal .events > li").length === 1)
      check(tag + "the task's link opens the reporter's Timeline and entry by exact handles, and says where it returns", JSON.stringify(asked("/catalog/session/timeline", mark).map(request => request.body)) === JSON.stringify([{ handle: R }]) && /^Back to the Plan in Session/.test(await text(page, "return")), JSON.stringify(state.trace.slice(mark)))
      check(tag + "Tab reaches the named return, and Enter shows the Plan again with its label", (await tabTo(page, "return")) && (await page.keyboard.press("Enter"), true))
      await page.waitForFunction(() => !document.getElementById("plan-view")!.hidden && document.querySelectorAll("#plans .task").length === 3)
      check(tag + "the return reads the Plan again: same label, same tasks", JSON.stringify((await panelsOf(page))[0]!.labels) === JSON.stringify([BEST]))
      await context.close()
    }
    // 2. Plans by Action: closed panels with their labels, opened by keyboard one at a time; withheld progress is a note, an absent control is nothing.
    {
      state.actions = "actions/valid/tracked-two-plans.json"; state.plans = { [A1]: "plan/valid/tracked-linked-task.json", [A2]: "plan/valid/tracked-provisional-withheld.json" }
      const { context, page, problems } = await openPage(width, { double })
      await openSelf(page)
      check(tag + "Tab reaches the Plan view link, Enter opens Plans by Action, focus on its heading", (await tabTo(page, "go-plan")) && (await page.keyboard.press("Enter"), true))
      await page.waitForFunction(() => !document.getElementById("plan-view")!.hidden && document.getElementById("plans")!.children.length === 2)
      check(tag + "focus is on the Plans heading", (await focused(page)) === "h-plan" && (await text(page, "h-plan")) === "Plans by Action")
      const closed = await panelsOf(page)
      check(tag + "both panels are closed and their headings carry their own labels", JSON.stringify(closed.map(({ title, labels, open }) => ({ title, labels, open }))) === JSON.stringify([
        { title: "Fix cache expiry", labels: [BEST], open: false }, { title: "Regression coverage", labels: [PROVISIONAL], open: false }]) && asked(PLAN_ROUTE).length === 0, JSON.stringify(closed))
      check(tag + "Tab reaches the first panel's button, Space opens it", (await tabTo(page, "pb-0")) && (await page.keyboard.press("Space"), true))
      await page.waitForFunction(() => document.querySelectorAll("#pb-0 .task").length === 3)
      check(tag + "Tab reaches the second panel's button, Enter opens it", (await tabTo(page, "pb-1")) && (await page.keyboard.press("Enter"), true))
      await page.waitForFunction(() => document.querySelectorAll("#pb-1 .task").length === 3)
      const [shownPlan, withheldPlan] = await panelsOf(page)
      check(tag + "progress shown: statuses and one control, no word of withholding", shownPlan!.withheld === 0 && shownPlan!.statuses === 2 && shownPlan!.links === 1 && shownPlan!.labels.join() === BEST, JSON.stringify(shownPlan))
      check(tag + "progress withheld: the one note, no status and no control, tasks still shown", withheldPlan!.withheld === 1 && withheldPlan!.statuses === 0 && withheldPlan!.links === 0 && withheldPlan!.tasks === 3 && withheldPlan!.labels.join() === PROVISIONAL, JSON.stringify(withheldPlan))
      check(tag + "each panel's Plan was asked once, by the viewed Session's handle and its own Action's", JSON.stringify(asked(PLAN_ROUTE).map(request => request.body)) === JSON.stringify([{ handle: X, action: A1 }, { handle: X, action: A2 }]))
      const layout = await layoutOf(page)
      check(tag + "Plans by Action keep the layout: no sideways scroll, nothing clipped, every target at least 24 CSS px", layoutOk(layout) && !problems.length, JSON.stringify(layout) + problems.join("; "))
      if (out) await page.screenshot({ path: `${out}/plans-by-action-${label.replace(/[^0-9a-z]/g, "")}.png`, fullPage: true })
      // Expanding a task is by its native disclosure; history is not touched, and closing a panel keeps its label.
      const before = await page.evaluate(() => history.length)
      await page.evaluate(() => { (document.querySelector("#pb-0 summary") as HTMLElement).focus() })
      await page.keyboard.press("Enter")
      check(tag + "a task's details open by keyboard and are not a destination", (await page.evaluate(() => (document.querySelector("#pb-0 details") as HTMLDetailsElement).open)) && (await page.evaluate(() => history.length)) === before)
      check(tag + "history entries hold no label", !/attribution|best-effort|provisional|tracking/i.test(await page.evaluate(() => JSON.stringify(history.state))), await page.evaluate(() => JSON.stringify(history.state)))
      await context.close()
    }
    // 3. Without tracking: the earlier line, no label, no link, and the same names.
    {
      state.actions = "actions/valid/untracked.json"; state.plans = { [A1]: "plan/valid/untracked.json" }
      const { context, page, problems } = await openPage(width, { double })
      await openSelf(page)
      await tabTo(page, "related-summary"); await page.keyboard.press("Enter")
      const items = await relatedLines(page)
      check(tag + "tracking off: the tie line is the earlier one, with no label", JSON.stringify(items) === JSON.stringify([["Fix cache expiry", "Goal: Stale reads stop after TTL", "State: active · Tied to this Session by: saved the Plan", "View Plan · Revision 3"]]), JSON.stringify(items))
      await tabTo(page, "rl-0"); await page.keyboard.press("Enter")
      await page.waitForFunction(() => !document.getElementById("plan-view")!.hidden && document.querySelectorAll("#plans .task").length === 3)
      const [plan] = await panelsOf(page)
      const words = await page.evaluate(() => ["related", "plan-view"].map(id => document.getElementById(id)!.textContent).join(" "))
      check(tag + "tracking off: the Plan has the same names, no label and no control", JSON.stringify({ ...plan, tasks: undefined }) === JSON.stringify({ tag: "Plan · Revision 3", title: "Fix cache expiry", labels: [], open: true, withheld: 0, statuses: 2, links: 0 }) && !/attribution|best effort|provisional/i.test(words), JSON.stringify(plan))
      check(tag + "tracking off keeps the layout", layoutOk(await layoutOf(page)) && !problems.length, problems.join("; "))
      await context.close()
    }
    // 4. Every invalid body, byte for byte: one plain unexpected answer, nothing of it shown.
    for (const file of wireFiles("actions/invalid")) {
      state.actions = file; state.plans = {}
      const { context, page, problems } = await openPage(width, { double })
      await clickRail(page, "#sessions a:first-of-type .name")
      await page.waitForFunction(() => !document.getElementById("view-unavailable")!.hidden)
      check(tag + `${file} is one plain unexpected answer, with nothing of the Actions shown`, (await text(page, "down-text")) === UNEXPECTED && !(await page.evaluate(() => document.body.textContent!)).includes("Fix cache expiry") && !problems.length)
      await context.close()
    }
    for (const file of wireFiles("plan/invalid")) {
      state.actions = "actions/valid/tracked-mixed-ties.json"; state.plans = { [A1]: file }
      const { context, page, problems } = await openPage(width, { double })
      await openSelf(page)
      await tabTo(page, "go-plan"); await page.keyboard.press("Enter")
      await page.waitForFunction(() => !document.getElementById("view-unavailable")!.hidden)
      check(tag + `${file} is one plain unexpected answer, with nothing of the Plan shown`, (await text(page, "down-text")) === UNEXPECTED && !(await page.evaluate(() => document.body.textContent!)).includes("Correct TTL") && !problems.length)
      await context.close()
    }
    // 5. A Plan that does not describe the association the list showed (another attribution of its Action, another revision) is the changed view, with Start again by keyboard.
    for (const [name, plan] of [["a Plan whose Action is tied differently", "plan/valid/tracked-a1-attribution-drift.json"], ["a Plan at another revision than the list offered", "plan/valid/tracked-a1-revision-drift.json"]] as const) {
      state.actions = "actions/valid/tracked-mixed-ties.json"; state.plans = { [A1]: plan }
      const { context, page, problems } = await openPage(width, { double })
      await openSelf(page)
      await tabTo(page, "go-plan"); await page.keyboard.press("Enter")
      await page.waitForFunction(() => !document.getElementById("view-changed")!.hidden)
      check(tag + `${name} is the changed view with Start again by keyboard, and none of it is shown`, (await tabTo(page, "restart")) && !(await page.evaluate(() => document.body.textContent!)).includes("Correct TTL") && !problems.length)
      await context.close()
    }
    // 5b. A tracking decision that differs between a Plan and its list is not an answer of the contract: one plain unexpected answer, not the changed view; so is a task link under tracking off.
    for (const [name, actions, plan] of [["a Plan read without tracking under a tracked list", "actions/valid/tracked-mixed-ties.json", "plan/valid/untracked.json"],
      ["a tracked Plan under an untracked list", "actions/valid/untracked.json", "plan/valid/tracked-linked-task.json"],
      ["a task link under tracking off (untracked list)", "actions/valid/untracked.json", "plan/invalid/untracked-task-link.json"],
      ["a tracked Plan whose state is unavailable, under an untracked list", "actions/valid/untracked.json", "plan/valid/tracked-state-unavailable.json"]] as const) {
      state.actions = actions; state.plans = { [A1]: plan }
      const { context, page, problems } = await openPage(width, { double })
      await openSelf(page)
      await tabTo(page, "go-plan"); await page.keyboard.press("Enter")
      await page.waitForFunction(() => !document.getElementById("view-unavailable")!.hidden)
      check(tag + `${name} is one plain unexpected answer, with nothing of the Plan shown`, (await text(page, "down-text")) === UNEXPECTED && !(await page.evaluate(() => document.body.textContent!)).includes("Correct TTL") && !problems.length)
      await context.close()
    }
    for (const [name, file, words] of [["the Plan route's unavailable body", PLAN_UNAVAILABLE, "the Plan isn't available right now. That is not a statement that it has no tasks."],
      ["a Plan state that is unavailable", "plan/valid/tracked-state-unavailable.json", "the Plan isn't available right now. That is not a statement that it has no tasks."]] as const) {
      state.actions = "actions/valid/tracked-mixed-ties.json"; state.plans = { [A1]: file }
      const { context, page, problems } = await openPage(width, { double })
      await openSelf(page)
      const before = await page.evaluate(() => [...document.querySelectorAll("#sessions .name")].map(el => el.textContent))
      await tabTo(page, "go-plan"); await page.keyboard.press("Enter")
      await page.waitForFunction(() => document.getElementById("open-status")!.textContent !== "")
      const after = await page.evaluate(() => ({ rail: [...document.querySelectorAll("#sessions .name")].map(el => el.textContent), heading: document.getElementById("h-session")!.textContent }))
      check(tag + `${name} is named in its own place, the Session stays on its Timeline, and no name changes`, (await text(page, "open-status")) === words && (await shown(page, "timeline-pane")) && JSON.stringify(after.rail) === JSON.stringify(before) && after.heading!.includes(TITLE) && layoutOk(await layoutOf(page)) && !problems.length, JSON.stringify(after))
      await context.close()
    }
    // 6. A Plan answer that arrives after the reader has gone back to the list changes nothing.
    {
      state.actions = "actions/valid/tracked-two-plans.json"; state.plans = { [A1]: "plan/valid/tracked-linked-task.json", [A2]: "plan/valid/tracked-provisional-withheld.json" }
      let release: () => void = () => {}
      state.hold = new Promise<void>(resolve => { release = resolve })
      const { context, page } = await openPage(width, { double })
      await openSelf(page)
      await tabTo(page, "go-plan"); await page.keyboard.press("Enter")
      await page.waitForFunction(() => document.getElementById("plans")!.children.length === 2)
      const rail = await page.evaluate(() => [...document.querySelectorAll("#sessions .name")].map(el => el.textContent))
      await tabTo(page, "pb-0"); await page.keyboard.press("Enter")
      await page.waitForFunction(() => document.getElementById("pb-0")!.textContent!.includes("Loading Plan"))
      await page.goBack(); await page.goBack()
      await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
      release(); state.hold = null
      await page.waitForTimeout(300)
      check(tag + "a late Plan answer after the reader left changes nothing: still the list, same names, no Plan shown", (await views(page))[0] === "list" && JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("#sessions .name")].map(el => el.textContent))) === JSON.stringify(rail) && !(await page.evaluate(() => document.body.textContent!)).includes("Correct TTL"))
      await context.close()
    }
    // 8. Coming back from a task's entry puts focus on the exact task link that was used, by the named return (by keyboard) and by the browser's Back. Two linked tasks of one
    // Plan go to two different entries of the reporter, so the first or the second may be the one used and neither may stand in for the other.
    for (const [way, back] of [["the named return, by keyboard", "return"], ["the browser's Back", "history"]] as const) {
      for (const index of [1, 0]) {
        state.actions = "actions/valid/tracked-mixed-ties.json"; state.plans = { [A1]: "plan/valid/tracked-two-linked-tasks.json" }; state.reporterRows = 2
        const { context, page, problems } = await openPage(width, { double })
        await openSelf(page)
        await tabTo(page, "go-plan"); await page.keyboard.press("Enter")
        await page.waitForFunction(() => document.querySelectorAll("#plans a").length === 2)
        const labels: string[] = await page.evaluate(() => [...document.querySelectorAll("#plans a")].map(link => link.textContent!))
        const used = labels[index]!, other = labels[1 - index]!
        const mark = state.trace.length
        check(tag + `[${way}, link ${index + 1}] the two links read differently, and Tab reaches the one to use`, used !== other && (await tabToLink(page, "plans", used)))
        await page.keyboard.press("Enter")
        await page.waitForFunction(() => document.getElementById("return") && !document.getElementById("return")!.hidden && document.querySelectorAll("#journal .events > li").length === 2)
        // The entry is read after the Timeline arrives: wait for that request (a bounded wait) instead of reading the log at once.
        for (let i = 0; i < 100 && asked(ENTRY_ROUTE, mark).length === 0; i++) await page.waitForTimeout(50)
        const entryAsked = asked(ENTRY_ROUTE, mark).map(request => request.body)
        check(tag + `[${way}, link ${index + 1}] it opened that task's own entry of the reporter, by exact handles`, JSON.stringify(entryAsked) === JSON.stringify([{ handle: R, entry: rowHandle(used.startsWith("Reopening") ? 0 : 1) }]), JSON.stringify(entryAsked))
        if (back === "return") { check(tag + `[${way}, link ${index + 1}] Tab reaches the named return`, await tabTo(page, "return")); await page.keyboard.press("Enter") } else await page.goBack()
        await page.waitForFunction(() => !document.getElementById("plan-view")!.hidden && document.querySelectorAll("#plans a").length === 2)
        await page.waitForFunction(() => document.activeElement && document.activeElement.tagName === "A")
        const seen = await page.evaluate(([a, b]: string[]) => { const el = document.activeElement as HTMLElement; const box = el.getBoundingClientRect()
          return { words: el.textContent, inPlans: !!el.closest("#plans"), onOther: el.textContent === b, inWindow: box.width > 0 && box.bottom > 0 && box.top < window.innerHeight, ring: el.matches(":focus-visible"), want: a } }, [used, other])
        check(tag + `[${way}, link ${index + 1}] focus is on the very link that was used, in the Plan, in the window, with its focus ring`, seen.words === used && seen.inPlans && !seen.onOther && seen.inWindow && seen.ring, JSON.stringify(seen))
        check(tag + `[${way}, link ${index + 1}] the Plan came back as it was: both links, the label, no problem`, (await panelsOf(page))[0]!.labels.join() === BEST && !problems.length, problems.join("; "))
        await context.close()
        state.reporterRows = 0
      }
    }
    // 7. The page's text really is doubled in the doubled view.
    {
      state.actions = "actions/valid/tracked-mixed-ties.json"; state.plans = {}
      const { context, page } = await openPage(width, { double })
      await openSelf(page)
      await tabTo(page, "related-summary"); await page.keyboard.press("Enter")
      sizes[label] = await page.evaluate(() => ["h-session", "rl-0"].map(id => parseFloat(getComputedStyle(document.getElementById(id)!).fontSize)))
      await context.close()
    }
  }
  const [plain, big] = [sizes["320px"]!, sizes["320px, text doubled"]!]
  if (plain && big) check("the doubled-text view really doubles the page's text (heading, View Plan link)", plain.every((size, i) => big[i] === size * 2), JSON.stringify({ plain, big }))
} finally {
  await browser.close()
  await listener.close()
}
const failed = checks.filter(([, passed]) => !passed)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
for (const [name, , detail] of failed) console.log("FAILED " + name + " :: " + detail)
process.exit(failed.length === 0 && checks.length > 0 ? 0 : 1)   // a run that checked nothing is not a pass
