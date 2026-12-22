// Fixture-only browser proof for entry detail on the Session page (ARS-025 section 4.4; DS-004 "Session titles and lookalikes", "Recovery and continuity"): the real page
// and the real listener (which serves only the page), with every /catalog answer a SYNTHETIC body served byte for byte, with no translation:
// tests/fixtures/ars025-entry-detail/ (the entry route), tests/fixtures/ars025-family-timeline/ (the rail, the family Timeline, and the route's changed and unavailable
// bodies). Driven in a real Chrome by keyboard at 1280 and 320 CSS px, and at 320 with the page's text doubled. It reads no live data and uses no installed host, so
// it does not stand in for the installed proof.
//
// Run from the repository root, with the directory of a Playwright install (the one that holds node_modules/playwright-core):
//   LOOM_TIMELINE_BROWSER_DEPS=/path/to/dir bun tests/entry-detail-browser/qualify.ts
// LOOM_TIMELINE_BROWSER_CHROME names the browser executable (default: google-chrome); LOOM_TIMELINE_BROWSER_OUT, when set, is a directory for screenshots.
// It is not part of the default test run.
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { startDashboardListener } from "../../src/dashboard-listener.js"
import { ENTRY_ROUTE, entryFiles, entryFixture, entryText, rowEntry, rowHandle, timelineRows, timelineWith } from "../helpers/entry-detail-fixtures.js"
import { clickRail } from "../helpers/rail-browser.js"
import { familyFixture, familyText, railOf } from "../helpers/recorded-activity-fixtures.js"

if (!process.env.LOOM_TIMELINE_BROWSER_DEPS) throw new Error("Set LOOM_TIMELINE_BROWSER_DEPS to a directory with node_modules/playwright-core")
const require = createRequire(process.env.LOOM_TIMELINE_BROWSER_DEPS.replace(/\/?$/, "/") + "package.json")
const { chromium } = require("playwright-core")

const checks: Array<[string, boolean, string]> = []
const check = (name: string, ok: boolean, detail = "") => { checks.push([name, ok, detail]); console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " :: " + detail : "")) }

const X = "1".repeat(64), CHILD = "c".repeat(64)
const TITLE = "Fix cache expiry"
const BEST = "Session attribution: best effort", PROVISIONAL = "Provisional · Session attribution not established"

type Answer = { status: number; body: string }
/** What the fixture "server" answers right now for the entry route; a check changes it between steps. */
const state = { entry: (_request: { handle: string; entry: string }): Answer => ({ status: 200, body: entryText("valid/claim-best-effort.json") }), asked: [] as Array<{ handle: string; entry: string }>,
  fixture: "valid/claim-best-effort.json", family: false, plans: false, rows: 0,
  /** Every request the page sent to a Session route since the page opened, in order: what a check says was or was not asked. */
  trace: [] as Array<{ path: string; handle: string; entry: string }>,
  /** When set, the entry route's answer is held until it settles: a reply that arrives after the reader has moved on. */
  hold: null as Promise<void> | null }
/** What was sent about one Session since the trace had `mark` requests. */
const asking = (handle: string, mark = 0) => state.trace.slice(mark).filter(request => request.handle === handle)
const ACTION = "a".repeat(64)
/** The fixture's entry for whichever Session was asked: only its identity (handle and title) is set. */
const entryFor = (request: { handle: string }): Answer => ({ status: 200, body: JSON.stringify({ ...entryFixture("valid/claim-best-effort.json"), session: { handle: request.handle, title: "Run tests" } }) })
const CHANGED: Answer = { status: 200, body: familyText("timeline/valid/status-changed.json") }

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
    if (url.pathname.startsWith("/catalog/session/")) state.trace.push({ path: url.pathname, handle: request.handle, entry: request.entry })
    const reply = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: typeof body === "string" ? body : JSON.stringify(body) })
    if (url.pathname === "/catalog/sessions") return reply(railOf(X, TITLE))
    if (url.pathname === "/catalog/session/timeline") {
      if (state.family && request.handle === X) return reply(familyFixture("timeline/valid/retained-tracking-first-page.json"))
      if (state.rows && request.handle === X) return reply(timelineRows(X, TITLE, state.rows))
      return reply(timelineWith(request.handle, request.handle === X ? TITLE : "Run tests", entryFixture(state.fixture).entry))
    }
    if (url.pathname === ENTRY_ROUTE) { state.asked.push(request); const answer = state.entry(request); if (state.hold) await state.hold; return reply(answer.body, answer.status) }
    // One Action with a saved Plan, when a check needs the Plan view (the Plan routes are not this proof's subject; they only have to be a valid ARS-025 section 11 answer, untracked).
    if (state.plans && url.pathname === "/catalog/session/actions") return reply({ session: { handle: request.handle }, tracking: false, actions: [{ handle: ACTION, title: TITLE, goal: "Fix it", state: "active", ties: [{ tie: "plan-save", attribution: null }], plan: { state: "saved", revision: 1 } }], continuation: null })
    if (state.plans && url.pathname === "/catalog/session/plan") return reply({ session: { handle: request.handle }, tracking: false, action: { handle: ACTION, title: TITLE, attribution: null }, plan: { state: "saved", revision: 1, progress: "withheld", nodes: [{ id: "t1", kind: "task", title: "Repro" }] } })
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
  await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length > 0)
}
const focused = (page: any) => page.evaluate(() => document.activeElement?.id ?? document.activeElement?.tagName)
async function tabTo(page: any, id: string, presses = 200) {
  for (let i = 0; i < presses; i++) { await page.keyboard.press("Tab"); if ((await focused(page)) === id) return true }
  return false
}
/** Layout facts of the Timeline entry and the way back: nothing scrolls sideways, nothing sticks out of the window, and every control is a real target. */
const layoutOf = (page: any) => page.evaluate(() => {
  const parts = ["journal", "journal-changed", "timeline-notice"].map(id => document.getElementById(id)!).concat([...document.querySelectorAll(".actions")] as HTMLElement[]).filter(el => !el.hidden && el.getBoundingClientRect().height > 0)
  const inside = parts.flatMap(part => [part, ...part.querySelectorAll("*")]) as HTMLElement[]
  const out = inside.filter(el => { const box = el.getBoundingClientRect(); return box.width > 0 && (box.right > window.innerWidth + 1 || box.left < -1) }).length
  const clipped = inside.filter(el => { const style = getComputedStyle(el); return el.getBoundingClientRect().width > 0 && el.scrollWidth > el.clientWidth + 1 && style.overflowX !== "visible" }).length
  const targets = parts.flatMap(part => [...part.querySelectorAll("summary, button, a")]).filter(el => !(el as HTMLElement).hidden && el.getBoundingClientRect().width > 0)
  const small = targets.filter(el => { const box = el.getBoundingClientRect(); return box.width < 24 || box.height < 24 }).length
  return { doc: document.documentElement.scrollWidth, win: window.innerWidth, out, clipped, small, targets: targets.length }
})
const layoutOk = (l: { doc: number; win: number; out: number; clipped: number; small: number }) => l.doc <= l.win && l.out === 0 && l.clipped === 0 && l.small === 0
/** The element is what has focus, is inside the window, and shows it (:focus-visible), as a keyboard reader sees it. */
const focusSeen = (page: any, id: string) => page.evaluate((target: string) => {
  const el = document.activeElement as HTMLElement | null
  if (!el || el.id !== target) return { ok: false, why: "focus on " + (el?.id || el?.tagName) }
  const box = el.getBoundingClientRect()
  const inside = box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight
  return { ok: inside && el.matches(":focus-visible"), why: JSON.stringify({ top: box.top, bottom: box.bottom, win: window.innerHeight, visible: el.matches(":focus-visible") }) }
}, id)
const text = (page: any, id: string) => page.evaluate((target: string) => document.getElementById(target)!.textContent, id)
const shown = (page: any, id: string) => page.evaluate((target: string) => { const el = document.getElementById(target); return !!el && !el.hidden && el.getBoundingClientRect().height > 0 }, id)
const views = (page: any) => page.evaluate(() => ["list", "session", "changed", "unavailable"].filter(name => { const el = document.getElementById(name === "unavailable" ? "view-unavailable" : "view-" + name); return !!el && !el.hidden }))
/** Opens the entry by keyboard: Tab to its Entry details button, Enter. Returns whether the button was reached. */
async function openEntryByKeyboard(page: any) {
  const reached = await tabTo(page, "eb-0")
  await page.keyboard.press("Enter")
  return reached
}
const detailText = (page: any) => page.evaluate(() => {
  const button = document.getElementById("eb-0")!
  return document.getElementById(button.getAttribute("aria-controls")!)!.textContent!
})
const sizes: Record<string, number[]> = {}

try {
  const widths: Array<[string, number, boolean]> = [["1280px", 1280, false], ["320px", 320, false], ["320px, text doubled", 320, true]]
  for (const [label, width, double] of widths) {
    const tag = `[${label}] `
    // 1. Every valid body, byte for byte, opened by keyboard: accepted, its attribution in the Timeline's words, links only where the owner gave one, no handle, the layout holds.
    for (const name of entryFiles("valid")) {
      const wire = entryFixture(`valid/${name}`)
      state.fixture = `valid/${name}`; state.family = false; state.asked = []
      state.entry = () => ({ status: 200, body: entryText(`valid/${name}`) })
      const { context, page, problems } = await openPage(width, { double })
      await openSelf(page)
      const reached = await openEntryByKeyboard(page)
      await page.waitForFunction(() => {
        const button = document.getElementById("eb-0")!
        const detail = document.getElementById(button.getAttribute("aria-controls")!)!
        return button.getAttribute("aria-expanded") === "true" && !detail.hidden && !detail.getAttribute("aria-busy")
      })
      const detail = await detailText(page)
      const links = await page.evaluate(() => {
        const button = document.getElementById("eb-0")!
        return document.getElementById(button.getAttribute("aria-controls")!)!.querySelectorAll("a").length
      })
      const expectedLinks = (wire.entry.links?.length ?? 0) + (wire.entry.question ? 1 : 0) + (wire.entry.start ? 1 : 0) + (wire.entry.finish ? 1 : 0)
      check(tag + `valid/${name}: Tab reaches Entry details, Enter opens it, and focus stays on the button`, reached && (await focused(page)) === "eb-0")
      check(tag + `valid/${name}: shows ${wire.entry.attribution ?? "no"} attribution exactly`, detail.includes(BEST) === (wire.entry.attribution === "best-effort") && detail.includes(PROVISIONAL) === (wire.entry.attribution === "provisional"), detail.slice(0, 160))
      check(tag + `valid/${name}: a withheld link is no control and says no reason`, links === expectedLinks && !/withheld|restricted|private|not allowed|permission|hidden|denied/i.test(detail), `${links} links, ${expectedLinks} expected`)
      check(tag + `valid/${name}: shows no handle`, !(await page.evaluate(() => document.body.textContent!)).match(/e[0-9]_A{10}|[0-9a-f]{64}/))
      const layout = await layoutOf(page)
      check(tag + `valid/${name}: keeps the layout: no sideways scroll, nothing clipped, every target at least 24 CSS px`, layoutOk(layout) && !problems.length, JSON.stringify(layout) + problems.join("; "))
      if (out && ["claim-best-effort.json", "answer-question-withheld.json"].includes(name)) await page.screenshot({ path: `${out}/entry-${name.replace(".json", "")}-${label.replace(/[^0-9a-z]/g, "")}.png`, fullPage: true })
      // Enter and Space close and open it again; focus stays on the button, and the entry is read once more only when it opens.
      await page.keyboard.press("Space")
      const closed = await page.evaluate(() => document.getElementById("eb-0")!.getAttribute("aria-expanded"))
      check(tag + `valid/${name}: Space closes it and keeps focus on the button`, closed === "false" && (await focused(page)) === "eb-0")
      await context.close()
    }
    // 2. A link in the entry is a native link, reached by keyboard, and Enter on it follows it to a destination with a named return.
    {
      state.fixture = "valid/claim-best-effort.json"; state.family = false; state.asked = []
      state.entry = () => ({ status: 200, body: entryText("valid/claim-best-effort.json") })
      const { context, page } = await openPage(width, { double })
      await openSelf(page)
      await openEntryByKeyboard(page)
      await page.waitForFunction(() => {
        const button = document.getElementById("eb-0")!
        return document.getElementById(button.getAttribute("aria-controls")!)!.querySelectorAll("a").length === 1
      })
      await page.keyboard.press("Tab")
      const onLink = await page.evaluate(() => {
        const button = document.getElementById("eb-0")!
        const detail = document.getElementById(button.getAttribute("aria-controls")!)!
        return document.activeElement?.tagName === "A" && detail.contains(document.activeElement)
      })
      check(tag + "the one cited record is a native link, the next Tab stop after Entry details", onLink)
      await context.close()
    }
    // 3. Every invalid body: one plain unexpected answer, nothing of it shown, and the way on is a native button.
    for (const name of entryFiles("invalid")) {
      state.fixture = `invalid/${name}`; state.family = false; state.asked = []
      state.entry = () => ({ status: 200, body: entryText(`invalid/${name}`) })
      const { context, page, problems } = await openPage(width, { double })
      await openSelf(page)
      await openEntryByKeyboard(page)
      await page.waitForFunction(() => !document.getElementById("view-unavailable")!.hidden)
      const seen = { text: await text(page, "down-text"), body: await page.evaluate(() => document.body.textContent!) }
      check(tag + `invalid/${name} is one plain unexpected answer, with nothing of the entry shown`, seen.text === "Loom gave an unexpected answer (status 200)." && !/Cache fixed/.test(seen.body) && !problems.length, seen.text)
      await context.close()
    }
    // 4. The changed answer, opened by keyboard: This view changed in place; focus is on the Session heading, in the window; the name and the way back stay; nothing is read again.
    {
      state.fixture = "valid/claim-best-effort.json"; state.family = false; state.asked = []
      state.entry = () => ({ status: 200, body: familyText("timeline/valid/status-changed.json") })
      const { context, page, problems } = await openPage(width, { double, height: 480 })
      await openSelf(page)
      const before = await page.evaluate(() => document.getElementById("h-session")!.textContent)
      await openEntryByKeyboard(page)
      await page.waitForFunction(() => !document.getElementById("journal-changed")!.hidden)
      const seen = await page.evaluate(() => ({ announce: document.getElementById("announce")!.textContent, heading: document.getElementById("h-session")!.textContent,
        journal: document.getElementById("journal")!.children.length, journalView: !document.getElementById("journal-view")!.hidden, text: document.getElementById("journal-changed")!.textContent,
        rail: [...document.querySelectorAll("#sessions a")].map(a => a.textContent), state: document.getElementById("activity-state")!.textContent }))
      check(tag + "a changed entry answer says This view changed in place and announces it", seen.announce === "This view changed." && /This view changed/.test(seen.text ?? "") && !seen.journalView && seen.journal === 0, JSON.stringify(seen))
      check(tag + "a changed entry answer is title-neutral: the heading and the rail keep their name", seen.heading === before && (seen.rail as string[]).some(item => item.includes(TITLE)), JSON.stringify({ before, heading: seen.heading, rail: seen.rail }))
      check(tag + "recorded activity says This view changed too, and no Retry is offered", /^This view changed\./.test(seen.state ?? "") && !(await shown(page, "activity-retry")))
      const focus = await focusSeen(page, "h-session")
      check(tag + "focus goes to the Session heading, which is in the window and shows focus", focus.ok, focus.why)
      const layout = await layoutOf(page)
      check(tag + "the changed state keeps the layout: no sideways scroll, nothing clipped, every target at least 24 CSS px", layoutOk(layout) && !problems.length, JSON.stringify(layout) + problems.join("; "))
      await page.waitForTimeout(300)
      check(tag + "a changed entry answer is read once: the handle is not posted again", state.asked.length === 1, String(state.asked.length))
      if (out) await page.screenshot({ path: `${out}/entry-changed-${label.replace(/[^0-9a-z]/g, "")}.png`, fullPage: true })
      check(tag + "Back to Sessions is reachable by keyboard and returns to the list", await tabTo(page, "back"))
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
      check(tag + "after Back to Sessions nothing of the changed Session or its entry is left", !(await page.evaluate(() => document.body.textContent!)).includes("Cache fixed after the TTL change") && (await views(page))[0] === "list")
      await context.close()
    }
    // 5. The changed answer in a child opened from its parent: the named return stays, is reachable by keyboard and leads back to the parent.
    {
      state.fixture = "valid/claim-best-effort.json"; state.family = true; state.asked = []
      state.entry = () => ({ status: 200, body: familyText("timeline/valid/status-changed.json") })
      const { context, page } = await openPage(width, { double, height: 480 })
      await clickRail(page, "#sessions a:first-of-type .name")
      await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length > 0 && /Reported recipient/.test(document.getElementById("journal")!.textContent ?? ""))
      await page.evaluate(() => { const control = [...document.querySelectorAll("#journal a")].find(a => /Open child Session/.test(a.textContent ?? "")) as HTMLElement; control.focus() })
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => document.getElementById("return") && !document.getElementById("return")!.hidden && document.querySelectorAll("#journal .events > li").length === 1)
      await openEntryByKeyboard(page)
      await page.waitForFunction(() => !document.getElementById("journal-changed")!.hidden)
      check(tag + "a changed answer for a child keeps both the named return and Back to Sessions, and the entry route was asked of the child", (await shown(page, "return")) && (await shown(page, "back")) && state.asked.length === 1 && state.asked[0]!.handle === CHILD, JSON.stringify(state.asked))
      check(tag + "the named return says where it leads", /^Back to Session/.test(await text(page, "return")), await text(page, "return"))
      check(tag + "Tab reaches the named return", await tabTo(page, "return"))
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => document.getElementById("journal-changed")!.hidden && !document.getElementById("journal-view")!.hidden && /Reported recipient/.test(document.getElementById("journal")!.textContent ?? ""))
      check(tag + "the named return reads the parent again and shows its Timeline", (await shown(page, "journal-view")) && !(await shown(page, "journal-changed")))
      await context.close()
    }
    // 6. The unavailable answer keeps the page's existing handling: the page says it can no longer be trusted, with a native way to start again.
    {
      state.fixture = "valid/claim-best-effort.json"; state.family = false; state.asked = []
      state.entry = () => ({ status: 200, body: familyText("timeline/valid/status-unavailable.json") })
      const { context, page } = await openPage(width, { double })
      await openSelf(page)
      await openEntryByKeyboard(page)
      await page.waitForFunction(() => !document.getElementById("view-changed")!.hidden)
      const restartReached = await tabTo(page, "restart")
      const changedText = await text(page, "changed-text")
      const restartLabel = await text(page, "restart")
      check(tag + "an unavailable entry answer is the page's existing state, with Start again reachable by keyboard",
        restartReached && restartLabel === "Start again", JSON.stringify({ restartReached, restartLabel, changedText, active: await focused(page) }))
      await context.close()
    }
    // 5b. An answer that links to its own Session is refused before it can name anyone, also when it arrives after the reader closed the entry; the same answer
    // without the link does name the Session (so the refusal is the link's, not the delay's).
    for (const fixture of ["invalid/question-names-its-own-session.json", "valid/answer-question-withheld.json"]) {
      state.fixture = fixture; state.family = false; state.plans = false; state.rows = 0; state.asked = [] // The Timeline lists the entry the answer is for.
      state.entry = request => ({ status: 200, body: JSON.stringify({ ...entryFixture(fixture), session: { handle: request.handle, title: "Renamed" } }) })
      let release: () => void = () => {}
      state.hold = new Promise<void>(resolve => { release = resolve })
      const { context, page } = await openPage(width, { double })
      await openSelf(page)
      const before = await page.evaluate(() => document.getElementById("h-session")!.textContent)
      await openEntryByKeyboard(page)
      while (state.asked.length < 1) await page.waitForTimeout(20)
      await page.keyboard.press("Space") // Closed while the answer is outstanding.
      release(); state.hold = null
      await page.waitForTimeout(400)
      const seen = await page.evaluate(() => ({ heading: document.getElementById("h-session")!.textContent, rail: [...document.querySelectorAll("#sessions a")].map(a => a.textContent), body: document.body.textContent,
        expanded: document.getElementById("eb-0")?.getAttribute("aria-expanded") }))
      const names = (seen.body ?? "").includes("Renamed") || (seen.rail as string[]).some(item => item.includes("Renamed")) || seen.heading !== before
      check(tag + `a delayed ${fixture.split("/")[0]} answer ${fixture.startsWith("invalid") ? "that links to its own Session names no one: heading, rail and page keep their name" : "without that link does name the Session"}`, fixture.startsWith("invalid") ? !names && (await views(page))[0] === "session" && seen.expanded === "false" : names, JSON.stringify({ before, heading: seen.heading, rail: seen.rail }))
      await context.close()
    }
    state.hold = null
    // 6. Back to a child whose open entry now answers changed: the browser's own Back and Forward, then the Timeline's changed view, with the named return and Back
    // to Sessions, not the page-level state with Start again alone.
    {
      state.fixture = "valid/claim-best-effort.json"; state.family = true; state.plans = false; state.asked = []
      state.entry = entryFor
      const { context, page, problems } = await openPage(width, { double, height: 480 })
      await clickRail(page, "#sessions a:first-of-type .name")
      await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length > 0 && /Reported recipient/.test(document.getElementById("journal")!.textContent ?? ""))
      await page.evaluate(() => { const control = [...document.querySelectorAll("#journal a")].find(a => /Open child Session/.test(a.textContent ?? "")) as HTMLElement; control.focus() })
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => document.getElementById("return") && !document.getElementById("return")!.hidden && document.querySelectorAll("#journal .events > li").length === 1)
      const child = await page.evaluate(() => document.getElementById("h-session")!.textContent)
      await openEntryByKeyboard(page)
      await page.waitForFunction(() => {
        const button = document.getElementById("eb-0")!
        const detail = document.getElementById(button.getAttribute("aria-controls")!)!
        return !detail.hidden && !detail.getAttribute("aria-busy")
      })
      await page.goBack()
      await page.waitForFunction(() => /Reported recipient/.test(document.getElementById("journal")!.textContent ?? "") && document.querySelectorAll("#journal .events > li").length > 1)
      state.entry = () => CHANGED
      const asked = state.asked.length
      await page.goForward()
      await page.waitForFunction(() => !document.getElementById("journal-changed")!.hidden)
      const seen = await page.evaluate(() => ({ announce: document.getElementById("announce")!.textContent, heading: document.getElementById("h-session")!.textContent,
        journal: document.getElementById("journal")!.children.length, pageLevel: !document.getElementById("view-changed")!.hidden, state: document.getElementById("activity-state")!.textContent }))
      check(tag + "Forward to a child whose open entry answers changed shows the Timeline's changed view in the Session view, not the page-level state", !seen.pageLevel && seen.journal === 0 && /This view changed/.test(seen.announce ?? ""), JSON.stringify(seen))
      check(tag + "the changed view is title-neutral (the child keeps its name) and recorded activity says it too", seen.heading === child && /^This view changed\./.test(seen.state ?? ""), JSON.stringify({ child, ...seen }))
      check(tag + "the changed view keeps the named return and Back to Sessions", (await shown(page, "return")) && (await shown(page, "back")) && !(await shown(page, "restart")) && /^Back to Session/.test(await text(page, "return")), await text(page, "return"))
      const focus = await focusSeen(page, "h-session")
      check(tag + "focus is on the Session heading, in the window, showing focus", focus.ok, focus.why)
      await page.waitForTimeout(300)
      const mark = state.trace.length
      check(tag + "the entry was asked once more on Forward and not again", state.asked.length === asked + 1, String(state.asked.length - asked))
      const layout = await layoutOf(page)
      check(tag + "the redisplayed changed view keeps the layout: no sideways scroll, nothing clipped, every target at least 24 CSS px", layoutOk(layout) && !problems.length, JSON.stringify(layout) + problems.join("; "))
      if (out) await page.screenshot({ path: `${out}/entry-changed-on-forward-${label.replace(/[^0-9a-z]/g, "")}.png`, fullPage: true })
      check(tag + "Tab reaches the named return and Enter leads to the parent read again", (await tabTo(page, "return")) && (await (async () => { await page.keyboard.press("Enter"); await page.waitForFunction(() => document.getElementById("journal-changed")!.hidden && /Reported recipient/.test(document.getElementById("journal")!.textContent ?? "")); return true })()))
      // Nothing more is asked about the child: its return, the parent's own read, and Forward to the child show the same changed view with the same ways back, from no
      // request about the child, even though the owner would now answer the entry validly.
      state.entry = entryFor
      await page.goForward()
      await page.waitForFunction(() => !document.getElementById("journal-changed")!.hidden)
      await page.waitForTimeout(300)
      check(tag + "after the entry said changed, return, Back and Forward send no request about the child, and the parent is still read", asking(CHILD, mark).length === 0 && asking(X, mark).length > 0, JSON.stringify(state.trace.slice(mark).map(request => request.path.split("/").pop() + ":" + (request.handle === CHILD ? "child" : "parent"))))
      check(tag + "Forward to the superseded child is the changed view with its named return and Back to Sessions, and focus on the heading", (await shown(page, "return")) && (await shown(page, "back")) && !(await shown(page, "restart")) && (await focusSeen(page, "h-session")).ok)
      await context.close()
    }
    // 6b. An unavailable answer in the same redisplay is not the changed view: the page-level state, with Start again reachable.
    {
      state.fixture = "valid/claim-best-effort.json"; state.family = true; state.plans = false; state.asked = []
      state.entry = entryFor
      const { context, page } = await openPage(width, { double, height: 480 })
      await clickRail(page, "#sessions a:first-of-type .name")
      await page.waitForFunction(() => /Reported recipient/.test(document.getElementById("journal")!.textContent ?? ""))
      await page.evaluate(() => { const control = [...document.querySelectorAll("#journal a")].find(a => /Open child Session/.test(a.textContent ?? "")) as HTMLElement; control.focus() })
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => document.getElementById("return") && !document.getElementById("return")!.hidden && document.querySelectorAll("#journal .events > li").length === 1)
      await openEntryByKeyboard(page)
      await page.waitForFunction(() => {
        const button = document.getElementById("eb-0")!
        const detail = document.getElementById(button.getAttribute("aria-controls")!)!
        return !detail.hidden && !detail.getAttribute("aria-busy")
      })
      await page.goBack()
      await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length > 1)
      state.entry = () => ({ status: 200, body: familyText("timeline/valid/status-unavailable.json") })
      await page.goForward()
      await page.waitForFunction(() => !document.getElementById("view-changed")!.hidden)
      const startAgainReachable = await tabTo(page, "restart")
      const timelineChanged = await shown(page, "journal-changed")
      check(tag + "an unavailable entry answer on Forward is the page-level state, with Start again reachable by keyboard and the Session's changed view not shown",
        startAgainReachable && !timelineChanged, JSON.stringify({ startAgainReachable, timelineChanged, views: await views(page), restart: await shown(page, "restart") }))
      await context.close()
    }
    // 6c. Plan to Timeline with the open entry now changed: the Timeline's changed view in the Timeline pane, Back to Sessions by keyboard, no entry asked again.
    {
      state.fixture = "valid/claim-best-effort.json"; state.family = false; state.plans = true; state.asked = []
      state.entry = (request) => entryFor(request)
      const { context, page, problems } = await openPage(width, { double, height: 480 })
      await openSelf(page)
      await openEntryByKeyboard(page)
      await page.waitForFunction(() => {
        const button = document.getElementById("eb-0")!
        const detail = document.getElementById(button.getAttribute("aria-controls")!)!
        return !detail.hidden && !detail.getAttribute("aria-busy")
      })
      check(tag + "Tab reaches Plan and Enter opens the Plan view", (await tabTo(page, "go-plan")) && await (async () => { await page.keyboard.press("Enter"); await page.waitForFunction(() => !document.getElementById("plan-view")!.hidden); return true })())
      state.entry = () => CHANGED
      const asked = state.asked.length
      check(tag + "Tab reaches Timeline and Enter chooses it", await tabTo(page, "go-timeline"))
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => !document.getElementById("journal-changed")!.hidden)
      const seen = await page.evaluate(() => ({ heading: document.getElementById("h-session")!.textContent, pageLevel: !document.getElementById("view-changed")!.hidden, journal: document.getElementById("journal")!.children.length,
        plan: !document.getElementById("plan-view")!.hidden, state: document.getElementById("activity-state")!.textContent, announce: document.getElementById("announce")!.textContent }))
      check(tag + "Plan to Timeline with a changed entry shows the Timeline's changed view in place of the Plan, not the page-level state", !seen.pageLevel && !seen.plan && seen.journal === 0 && /This view changed/.test(seen.announce ?? ""), JSON.stringify(seen))
      check(tag + "the changed view is title-neutral and recorded activity says it too", seen.heading === "OpenCode title: " + TITLE && /^This view changed\./.test(seen.state ?? ""), JSON.stringify(seen))
      const focus = await focusSeen(page, "h-timeline")
      check(tag + "focus is on the Timeline heading, in the window, showing focus", focus.ok, focus.why)
      await page.waitForTimeout(300)
      check(tag + "the entry was asked once more on the switch and not again", state.asked.length === asked + 1, String(state.asked.length - asked))
      const layout = await layoutOf(page)
      check(tag + "the changed view after a Plan switch keeps the layout", layoutOk(layout) && !problems.length, JSON.stringify(layout) + problems.join("; "))
      if (out) await page.screenshot({ path: `${out}/entry-changed-after-plan-${label.replace(/[^0-9a-z]/g, "")}.png`, fullPage: true })
      const mark = state.trace.length
      check(tag + "no Plan is offered any more: no Plan view link, no Related Actions, no Plan link reachable by Tab", !(await shown(page, "go-plan")) && !(await shown(page, "related")) && !(await tabTo(page, "go-plan", 40)))
      // Back and Forward redisplay the same changed view, in place of the Plan the history entry used to hold, from no request about the Session.
      await page.goBack()
      await page.waitForFunction(() => !document.getElementById("journal-changed")!.hidden)
      await page.waitForTimeout(200)
      check(tag + "Back from the changed view is still the changed view, never the Plan", !(await shown(page, "plan-view")) && (await shown(page, "journal-changed")))
      await page.goForward()
      await page.waitForFunction(() => !document.getElementById("journal-changed")!.hidden)
      await page.waitForTimeout(300)
      check(tag + "Back and Forward after the entry said changed send no request about the Session", asking(X, mark).length === 0, JSON.stringify(state.trace.slice(mark)))
      check(tag + "Back to Sessions is reachable by keyboard and returns to the list", await tabTo(page, "back"))
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
      // Opened again from the list it is the same changed view, still from no request about it.
      await clickRail(page, "#sessions a:first-of-type .name")
      await page.waitForFunction(() => !document.getElementById("journal-changed")!.hidden)
      await page.waitForTimeout(300)
      check(tag + "opening the superseded Session again from the list is the changed view with Back to Sessions, from no request about it", asking(X, mark).length === 0 && (await shown(page, "back")) && !(await shown(page, "restart")) && !(await shown(page, "go-plan")), JSON.stringify(state.trace.slice(mark)))
      await context.close()
    }
    // 6d. Six entries open, restored with Forward, and the first one read says changed: the reads still queued are never sent.
    {
      state.fixture = "valid/claim-best-effort.json"; state.family = false; state.plans = false; state.rows = 6; state.asked = []
      state.entry = request => { const index = [0, 1, 2, 3, 4, 5].find(i => rowHandle(i) === request.entry)!; return { status: 200, body: JSON.stringify({ session: { handle: request.handle, title: TITLE }, entry: rowEntry(index) }) } }
      const { context, page, problems } = await openPage(width, { double, height: 480 })
      await openSelf(page)
      await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 6)
      for (let index = 0; index < 6; index++) {
        await tabTo(page, "eb-" + index)
        await page.keyboard.press("Enter")
        await page.waitForFunction((i: number) => {
          const button = document.getElementById("eb-" + i)!
          const detail = document.getElementById(button.getAttribute("aria-controls")!)!
          return button.getAttribute("aria-expanded") === "true" && !detail.hidden && !detail.getAttribute("aria-busy")
        }, index)
      }
      await page.goBack()
      await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
      state.entry = () => CHANGED
      const mark = state.trace.length
      await page.goForward()
      await page.waitForFunction(() => !document.getElementById("journal-changed")!.hidden)
      await page.waitForTimeout(500)
      const sent = state.trace.slice(mark).filter(request => request.path === ENTRY_ROUTE && request.handle === X).length
      check(tag + "six open entries restored: four are asked (the pool), the two queued behind them are never sent, and the changed view is shown", sent === 4 && (await shown(page, "back")) && !(await shown(page, "restart")), String(sent))
      check(tag + "the changed view after a queued restore keeps the Session's name and the layout", (await page.evaluate(() => document.getElementById("h-session")!.textContent))!.includes(TITLE) && layoutOk(await layoutOf(page)) && !problems.length, problems.join("; "))
      await context.close()
      state.rows = 0
    }
    // 7. The page's text really is doubled in the doubled view.
    {
      state.fixture = "valid/claim-best-effort.json"; state.family = false
      const { context, page } = await openPage(width, { double })
      await openSelf(page)
      sizes[label] = await page.evaluate(() => ["h-session", "eb-0"].map(id => parseFloat(getComputedStyle(document.getElementById(id)!).fontSize)))
      await context.close()
    }
  }
  const [plain, big] = [sizes["320px"]!, sizes["320px, text doubled"]!]
  check("the doubled-text view really doubles the page's text (heading, Entry details button)", plain.every((size, i) => big[i] === size * 2), JSON.stringify({ plain, big }))
} finally {
  await browser.close()
  await listener.close()
}
const failed = checks.filter(([, passed]) => !passed)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
for (const [name, , detail] of failed) console.log("FAILED " + name + " :: " + detail)
process.exit(failed.length === 0 && checks.length > 0 ? 0 : 1)   // a run that checked nothing is not a pass
