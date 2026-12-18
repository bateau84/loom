// Fixture-only browser proof for the family Timeline page (ARS-025 sections 2, 3, 4 and 6; DS-004): the real page and the real listener (which serves only
// the page), with every /catalog answer a SYNTHETIC body of tests/fixtures/ars025-family-timeline/, driven in a real Chrome by keyboard at 1280 and 320 CSS
// px (and a 160 px layout for doubled text). It reads no live data and uses no installed host, so it does not stand in for the installed proof.
//
// Run from the repository root, with the directory of a Playwright install (the one that holds node_modules/playwright-core):
//   LOOM_TIMELINE_BROWSER_DEPS=/path/to/dir bun tests/family-timeline-browser/qualify.ts
// LOOM_TIMELINE_BROWSER_CHROME names the browser executable (default: google-chrome); LOOM_TIMELINE_BROWSER_OUT, when set, is a directory for screenshots.
// It is not part of the default test run.
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { readFileSync } from "node:fs"
import { startDashboardListener } from "../../src/dashboard-listener.js"

if (!process.env.LOOM_TIMELINE_BROWSER_DEPS) throw new Error("Set LOOM_TIMELINE_BROWSER_DEPS to a directory with node_modules/playwright-core")
const require = createRequire(process.env.LOOM_TIMELINE_BROWSER_DEPS.replace(/\/?$/, "/") + "package.json")
const { chromium } = require("playwright-core")

const checks: Array<[string, boolean, string]> = []
const check = (name: string, ok: boolean, detail = "") => { checks.push([name, ok, detail]); console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " :: " + detail : "")) }

const ROOT = new URL("../fixtures/ars025-family-timeline/", import.meta.url)
const load = (rel: string): any => JSON.parse(readFileSync(new URL(rel, ROOT), "utf8"))
const X = "1".repeat(64)
const withHandle = (body: any, handle: string, title: string | null) => body.session ? { ...body, session: { handle, title } } : body

// What the fixture "server" answers right now; a check changes it between steps.
const state = { timeline: (_request: { handle: string; continuation?: string }): any => ({}), requests: [] as Array<{ handle: string; continuation?: string }> }
const own = (handle: string) => withHandle(load("timeline/valid/retained-family-unavailable-last-page.json"), handle, "Run tests")
const full = () => load("timeline/valid/retained-tracking-first-page.json")
const wholeTimeline = (request: { handle: string; continuation?: string }) => request.handle === X ? withHandle(full(), X, "Fix cache expiry") : own(request.handle)
state.timeline = wholeTimeline

const probe = createServer(); await new Promise<void>(r => probe.listen(0, "127.0.0.1", r)); const port = (probe.address() as { port: number }).port; await new Promise<void>(r => probe.close(() => r()))
const listener = await startDashboardListener(port, {})
if (!listener) throw new Error("the listener did not start")
const origin = `http://127.0.0.1:${port}`

const browser = await chromium.launch({ executablePath: process.env.LOOM_TIMELINE_BROWSER_CHROME ?? "google-chrome", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] })
const out = process.env.LOOM_TIMELINE_BROWSER_OUT

async function openPage(width: number, height = 800) {
  const context = await browser.newContext({ viewport: { width, height } })
  const page = await context.newPage()
  const problems: string[] = []
  page.on("console", (message: any) => { if (/content security policy|refused to/i.test(message.text())) problems.push(message.text()) })
  page.on("pageerror", (error: any) => problems.push("pageerror " + error.message))
  // Every catalog route is answered from the fixtures, at the network layer: the page's own fetch, headers and credentials are exactly what it sends.
  await page.route("**/catalog/**", async (route: any) => {
    const url = new URL(route.request().url())
    const request = route.request().postDataJSON() ?? {}
    const body = url.pathname === "/catalog/sessions" ? load("rail/valid/first-page.json")
      : url.pathname === "/catalog/session/timeline" ? (state.requests.push(request), state.timeline(request))
      : { status: "unavailable" }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) })
  })
  await page.goto(origin + "/")
  await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 2)
  return { context, page, problems }
}
const openSelf = async (page: any) => {
  await page.click("#sessions a:first-of-type .name")
  await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length > 0)
}
/** The index among the Timeline's child controls of the element with focus, or -1. */
const focusedChild = (page: any) => page.evaluate(() => [...document.querySelectorAll("#journal .child a")].indexOf(document.activeElement as Element))
/** Tabs forward until a child control with this index has focus (at most 120 presses), or false. */
async function tabToChild(page: any, index: number) {
  for (let i = 0; i < 120; i++) { await page.keyboard.press("Tab"); if ((await focusedChild(page)) === index) return true }
  return false
}
/** A set of layout facts: nothing scrolls sideways and nothing the reader must read or press is clipped. */
const layoutOf = (page: any) => page.evaluate(() => {
  const small = (selector: string) => [...document.querySelectorAll(selector)].filter(el => { const box = el.getBoundingClientRect(); return box.width > 0 && (box.width < 24 || box.height < 24) }).length
  const clipped = (selector: string) => [...document.querySelectorAll(selector)].filter(el => { const box = el.getBoundingClientRect(); return box.width > 0 && (el.scrollWidth > el.clientWidth + 1) }).length
  return { doc: document.documentElement.scrollWidth, win: window.innerWidth, clippedLinks: clipped("#journal .child a, #journal .events > li, #sessions a"),
    smallTargets: small("#journal .child a, #journal button, #sessions a, #back, #more"), }
})

try {
  for (const width of [1280, 320]) {
    const tag = `[${width}px] `
    state.requests.length = 0
    state.timeline = wholeTimeline
    const { context, page, problems } = await openPage(width)
    await openSelf(page)
    // 1. The sequence: four entries and two notes, the dated ones in order, the undated note in its own last group.
    const shape = await page.evaluate(() => ({
      rows: [...document.querySelectorAll("#journal .events > li")].map(li => li.className || "entry"),
      groups: [...document.querySelectorAll("#journal h2")].map(h => h.textContent),
      cues: [...document.querySelectorAll("#journal .child a .cue")].map(c => c.textContent),
    }))
    check(tag + "the Timeline is one sequence of entries and Child Session notes, with Time unknown last", JSON.stringify(shape.rows) === JSON.stringify(["entry", "tie", "tie", "note", "entry", "note"]) && shape.groups.at(-1) === "Time unknown", JSON.stringify(shape))
    check(tag + "child controls are numbered by position", JSON.stringify(shape.cues) === JSON.stringify(["Open child Session · link 1", "Open child Session · link 2", "Open child Session · link 3"]))
    check(tag + "the old top grid of Parent and Child links is gone", await page.evaluate(() => ["family", "parent-row", "children-row"].every(id => !(document.getElementById(id) as HTMLElement | null) || getComputedStyle(document.getElementById(id)!).display === "none" || document.getElementById(id)!.hidden)))
    const layout = await layoutOf(page)
    check(tag + "no horizontal scrolling, no clipped link or entry, and every target at least 24 CSS px", layout.doc <= layout.win && layout.clippedLinks === 0 && layout.smallTargets === 0, JSON.stringify(layout))
    if (out) await page.screenshot({ path: `${out}/timeline-${width}.png`, fullPage: true })
    // 2. Keyboard: from each child control into the child's journal and back; focus is on the exact control and a fresh first page was read.
    for (const index of [0, 1, 2]) {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await page.evaluate(() => window.scrollTo(0, 0))
      const reached = await tabToChild(page, index)
      check(tag + `Tab reaches child control ${index + 1} in reading order`, reached)
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => !document.getElementById("return")!.hidden)
      const asked = state.requests.length
      const heading = await page.evaluate(() => document.activeElement?.id)
      check(tag + `Enter on control ${index + 1} opens the child's journal and focus goes to its heading`, heading === "h-session", String(heading))
      let found = false
      for (let i = 0; i < 80 && !found; i++) { await page.keyboard.press("Tab"); found = await page.evaluate(() => document.activeElement?.id === "return") }
      check(tag + "the named return is reachable by keyboard", found)
      await page.keyboard.press("Enter")
      await page.waitForFunction((i: number) => document.querySelectorAll("#journal .child a").length === 3 && [...document.querySelectorAll("#journal .child a")].indexOf(document.activeElement as Element) === i, index)
      const box = await page.evaluate(() => { const r = (document.activeElement as HTMLElement).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: window.innerHeight } })
      check(tag + `Back returns to child control ${index + 1} itself, in view, after reading a fresh first page`,
        state.requests.length > asked && state.requests.at(-1)!.continuation === undefined && box.top >= 0 && box.bottom <= box.height, JSON.stringify(box))
    }
    // 3. Stale return: the control is gone when the reader comes back.
    await tabToChild(page, 2)
    const lost = full(); lost.occurrences = lost.occurrences.slice(0, 3)
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => !document.getElementById("return")!.hidden)
    const before = state.timeline
    state.timeline = request => request.handle === X ? withHandle(lost, X, "Fix cache expiry") : own(request.handle)
    await page.click("#return")
    await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 3)
    const said = await page.evaluate(() => ({ announce: document.getElementById("announce")!.textContent, focused: [...document.querySelectorAll("#journal .child a")].indexOf(document.activeElement as Element), id: document.activeElement?.id }))
    check(tag + "a return whose control is gone says the view changed and lands on the nearest control", /This view changed/.test(said.announce ?? "") && said.focused === 0, JSON.stringify(said))
    state.timeline = before
    // 4. A page that is interrupted keeps its rows; Retry and its focus; then a changed page clears and Reload reads again.
    await context.close()

    const second = await openPage(width)
    state.requests.length = 0
    state.timeline = request => request.handle !== X ? own(request.handle)
      : request.continuation === undefined ? withHandle(load("timeline/valid/retained-tracking-page-1.json"), X, "Fix cache expiry") : load("timeline/valid/status-interrupted.json")
    await openSelf(second.page)
    await second.page.click("#more")
    await second.page.waitForFunction(() => !document.getElementById("timeline-notice")!.hidden)
    const kept = await second.page.evaluate(() => ({ rows: document.querySelectorAll("#journal .events > li").length, focus: document.activeElement?.id, action: document.getElementById("timeline-notice-action")!.textContent }))
    check(tag + "an interrupted later page keeps the rows and focuses Retry", kept.rows === 3 && kept.focus === "timeline-notice-action" && kept.action === "Retry", JSON.stringify(kept))
    state.timeline = request => request.handle !== X ? own(request.handle) : withHandle(request.continuation === undefined ? load("timeline/valid/retained-tracking-page-1.json") : load("timeline/valid/retained-tracking-page-2.json"), X, "Fix cache expiry")
    await second.page.keyboard.press("Enter") // The focused Retry.
    await second.page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 6)
    check(tag + "Retry from the keyboard reads the same continuation and appends", state.requests.slice(-2).every(request => request.continuation === "c_tl_2"))
    const noticeLayout = await layoutOf(second.page)
    check(tag + "the later page leaves no horizontal scroll", noticeLayout.doc <= noticeLayout.win, JSON.stringify(noticeLayout))
    check(tag + "no console or CSP error", second.problems.length === 0 && problems.length === 0, [...problems, ...second.problems].join(" | "))
    await second.context.close()
  }
  // 160 CSS px: doubled text at 320 (DS-004 check).
  {
    state.timeline = wholeTimeline
    const { context, page } = await openPage(160)
    await openSelf(page)
    const layout = await layoutOf(page)
    check("[160px] the Timeline and its child controls stay in one column with nothing clipped", layout.doc <= layout.win && layout.clippedLinks === 0, JSON.stringify(layout))
    if (out) await page.screenshot({ path: `${out}/timeline-160.png`, fullPage: true })
    await context.close()
  }
} finally {
  await browser.close()
  await listener.close()
}
const failed = checks.filter(([, ok]) => !ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
process.exit(failed.length === 0 ? 0 : 1)
