// Fixture-only browser proof for recorded activity on the Session page (BR-012; ARS-025 section 7; DS-004 "Recorded activity across the family"): the real page and
// the real listener (which serves only the page), with every /catalog answer a SYNTHETIC body of tests/fixtures/ars025-family-timeline/ (the rail and the Timeline)
// or tests/fixtures/ars025-recorded-activity/ (the statistics, served byte for byte), driven in a real Chrome by keyboard at 1280 and 320 CSS px, and at 320 with
// the page's text doubled. It reads no live data and uses no installed host, so it does not stand in for the installed proof.
//
// Run from the repository root, with the directory of a Playwright install (the one that holds node_modules/playwright-core):
//   LOOM_TIMELINE_BROWSER_DEPS=/path/to/dir bun tests/recorded-activity-browser/qualify.ts
// LOOM_TIMELINE_BROWSER_CHROME names the browser executable (default: google-chrome); LOOM_TIMELINE_BROWSER_OUT, when set, is a directory for screenshots.
// It is not part of the default test run.
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { readdirSync, readFileSync } from "node:fs"
import { startDashboardListener } from "../../src/dashboard-listener.js"
import { withRailGroups } from "../helpers/fake-browser.js"
import { clickRail } from "../helpers/rail-browser.js"

if (!process.env.LOOM_TIMELINE_BROWSER_DEPS) throw new Error("Set LOOM_TIMELINE_BROWSER_DEPS to a directory with node_modules/playwright-core")
const require = createRequire(process.env.LOOM_TIMELINE_BROWSER_DEPS.replace(/\/?$/, "/") + "package.json")
const { chromium } = require("playwright-core")

const checks: Array<[string, boolean, string]> = []
const check = (name: string, ok: boolean, detail = "") => { checks.push([name, ok, detail]); console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " :: " + detail : "")) }

const FAMILY = new URL("../fixtures/ars025-family-timeline/", import.meta.url)
const ACTIVITY = new URL("../fixtures/ars025-recorded-activity/", import.meta.url)
const family = (rel: string): any => JSON.parse(readFileSync(new URL(rel, FAMILY), "utf8"))
const activityText = (rel: string) => readFileSync(new URL(rel, ACTIVITY), "utf8")
/** The changed answer of the statistics route is the Timeline's own body (ARS-025 section 7), served exactly as its fixture file has it. */
const changedText = () => readFileSync(new URL("timeline/valid/status-changed.json", FAMILY), "utf8")
const names = (directory: string) => readdirSync(new URL(directory + "/", ACTIVITY)).filter(name => name.endsWith(".json")).sort()
const X = "0123456789abcdef".repeat(4)

// What the fixture "server" answers right now; a check changes it between steps. `gate` holds statistics replies until released.
type Answer = { status: number; body: string }
const state = {
  handle: X, title: "Release preparation",
  statistics: (_request: { handle: string }): Answer => ({ status: 200, body: activityText("valid/inclusive-tracking.json") }),
  gate: null as null | Promise<void>, asked: 0,
}
const ok = (name: string): Answer => ({ status: 200, body: activityText(name) })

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
  const context = await browser.newContext({ viewport: { width, height: options.height ?? 800 } })
  const page = await context.newPage()
  const problems: string[] = []
  page.on("console", (message: any) => { if (/content security policy|refused to/i.test(message.text())) problems.push(message.text()) })
  page.on("pageerror", (error: any) => problems.push("pageerror " + error.message))
  if (options.double) await page.route(origin + "/", async (route: any) => {
    const response = await route.fetch()
    const page = doubled(await response.text(), response.headers()["content-security-policy"])
    if (!page.changed) problems.push("the text was not doubled")
    await route.fulfill({ response, body: page.body, headers: { ...response.headers(), "content-security-policy": page.csp } })
  })
  // Every catalog route is answered from the fixtures, at the network layer: the page's own fetch, headers and credentials are exactly what it sends.
  await page.route("**/catalog/**", async (route: any) => {
    const url = new URL(route.request().url())
    const request = route.request().postDataJSON() ?? {}
    if (url.pathname === "/catalog/session/statistics") {
      state.asked++
      if (state.gate) await state.gate
      const answer = state.statistics(request)
      return route.fulfill({ status: answer.status, contentType: "application/json", body: answer.body })
    }
    const rail = family("rail/valid/first-page.json")
    const body = url.pathname === "/catalog/sessions" ? withRailGroups({ ...rail, rows: [{ handle: state.handle, title: state.title }, ...rail.rows.slice(1)] })   // each rail row carries its `group`; the fixture files stay as they are
      : url.pathname === "/catalog/session/timeline" ? { ...family("timeline/valid/retained-family-unavailable-last-page.json"), session: { handle: request.handle, title: state.title } }
      : { status: "unavailable" }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) })
  })
  await page.goto(origin + "/")
  await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 2)
  return { context, page, problems }
}
const openSelf = async (page: any) => {
  await clickRail(page, "#sessions a:first-of-type .name")
  await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length > 0)
}
const read = (page: any) => page.waitForFunction(() => !/^Reading recorded activity/.test(document.getElementById("activity-state")!.textContent ?? "") && document.getElementById("stats-live")!.textContent !== "Reading recorded activity…")
const text = (page: any, id: string) => page.evaluate((target: string) => document.getElementById(target)!.textContent, id)
const shown = (page: any, id: string) => page.evaluate((target: string) => { const el = document.getElementById(target)!; return !el.hidden && el.getBoundingClientRect().height > 0 }, id)
/** Waits until the page has asked for one more read than `before`. The count is the harness's own (its route handler counts), so it is polled here: a page-side wait on a number read once would never see it change. */
const askedMore = async (before: number) => {
  const start = Date.now()
  while (state.asked <= before) { if (Date.now() - start > 30000) throw new Error("the page asked for no read within 30 s"); await new Promise(resolve => setTimeout(resolve, 20)) }
}
const focused = (page: any) => page.evaluate(() => document.activeElement?.id ?? document.activeElement?.tagName)
async function tabTo(page: any, id: string, presses = 160) {
  for (let i = 0; i < presses; i++) { await page.keyboard.press("Tab"); if ((await focused(page)) === id) return true }
  return false
}
/** Layout facts of the recorded-activity parts: nothing scrolls sideways, nothing sticks out of the window, and every control and summary is a real target. */
const layoutOf = (page: any) => page.evaluate(() => {
  const parts = ["activity", "team-block", "stats"].map(id => document.getElementById(id)!).filter(el => !el.hidden)
  const inside = parts.flatMap(part => [part, ...part.querySelectorAll("*")]) as HTMLElement[]
  const out = inside.filter(el => { const box = el.getBoundingClientRect(); return box.width > 0 && (box.right > window.innerWidth + 1 || box.left < -1) }).length
  const clipped = inside.filter(el => { const style = getComputedStyle(el); return el.getBoundingClientRect().width > 0 && el.scrollWidth > el.clientWidth + 1 && style.overflowX !== "visible" }).length
  const targets = parts.flatMap(part => [...part.querySelectorAll("summary, button, a")]).filter(el => !(el as HTMLElement).hidden && el.getBoundingClientRect().width > 0)
  const small = targets.filter(el => { const box = el.getBoundingClientRect(); return box.width < 24 || box.height < 24 }).length
  return { doc: document.documentElement.scrollWidth, win: window.innerWidth, out, clipped, small, targets: targets.length }
})
const layoutOk = (l: { doc: number; win: number; out: number; clipped: number; small: number }) => l.doc <= l.win && l.out === 0 && l.clipped === 0 && l.small === 0
const FAIL = "Couldn't read recorded activity"
/** Every place the page keeps a Session's recorded activity, shown or hidden: all of it is empty (or the fixed words) once the Session is left. */
const leftovers = (page: any) => page.evaluate(() => {
  const text = (id: string) => document.getElementById(id)!.textContent
  const kids = (id: string) => document.getElementById(id)!.children.length
  return JSON.stringify({ figures: kids("activity-figures"), scope: text("activity-scope"), state: text("activity-state"), read: text("activity-read"), live: text("stats-live"),
    limitShown: !document.getElementById("activity-limit")!.hidden, retryShown: !document.getElementById("activity-retry")!.hidden,
    team: [text("team-summary"), text("team-status"), text("team-scope"), kids("team")], records: [text("stats-summary"), text("stats-status"), text("stats-scope"), kids("stats-parts")],
    sections: ["activity", "team-block", "stats"].map(id => document.getElementById(id)!.hidden) })
})
const LEFT_EMPTY = JSON.stringify({ figures: 0, scope: "", state: "", read: "", live: "", limitShown: false, retryShown: false, team: ["Session team", "", "", 0], records: ["Skill-load records", "", "", 0], sections: [true, true, true] })
/** The box of an element is wholly or partly inside the window, and it is what has focus, as a keyboard reader sees it (:focus-visible). */
const focusSeen = (page: any, id: string) => page.evaluate((target: string) => {
  const el = document.activeElement as HTMLElement | null
  if (!el || el.id !== target) return { ok: false, why: "focus on " + (el?.id || el?.tagName) }
  const box = el.getBoundingClientRect()
  const inside = box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight
  return { ok: inside && el.matches(":focus-visible"), why: JSON.stringify({ top: box.top, bottom: box.bottom, win: window.innerHeight, visible: el.matches(":focus-visible") }) }
}, id)
/** The focus outline is 3 px wide and drawn 3 px outside its control (the page's ":focus-visible"): 6 px beyond the box on every side. */
const RING = 6
/**
 * Where a control the reader is on may be after an answer lands above it, in a window `windowHeight` high (DS-004). A control that fits, with its whole outline, stays exactly where the
 * reader saw it (within 2 px) when its whole outline is on screen there; when it cannot stay (the answer made it taller than the room beneath it, or it was not wholly shown), it moves
 * only as far as puts its whole outline on screen: its outline's edge on the window's. A control taller than the window (with its outline) is not reset: it stays where it was and
 * some of it, with the outline along it, is in the window.
 */
const placeKept = (at: number, now: { top: number; bottom: number }, windowHeight: number) => {
  const height = now.bottom - now.top
  if (height + 2 * RING > windowHeight) return now.bottom > 0 && now.top < windowHeight && Math.abs(now.top - at) <= 2
  const outlined = now.top >= RING - 1 && now.bottom <= windowHeight - RING + 1
  const canStay = at >= RING && at + height <= windowHeight - RING
  if (canStay) return outlined && Math.abs(now.top - at) <= 2
  return outlined && (at + height > windowHeight - RING ? Math.abs(now.bottom - (windowHeight - RING)) <= 1 : Math.abs(now.top - RING) <= 1)
}
const sizes: Record<string, number[]> = {}

try {
  const views: Array<[string, number, boolean]> = [["1280px", 1280, false], ["320px", 320, false], ["320px, text doubled", 320, true]]
  for (const [label, width, double] of views) {
    const tag = `[${label}] `
    // 1. Every valid body, byte for byte: it is accepted, shows no raw identifier, and the layout holds.
    for (const name of names("valid")) {
      const wire = JSON.parse(activityText(`valid/${name}`))
      state.handle = wire.session?.handle ?? X; state.title = wire.session?.title ?? "Release preparation"
      state.statistics = () => ok(`valid/${name}`); state.gate = null
      const { context, page, problems } = await openPage(width, { double })
      await openSelf(page); await read(page)
      const page_ = await page.evaluate(() => document.getElementById("desk")!.textContent! + document.getElementById("activity")!.textContent!)
      const layout = await layoutOf(page)
      check(tag + `valid/${name} is accepted`, !/Unexpected answer/.test(page_) && !problems.length, problems.join("; "))
      check(tag + `valid/${name} shows no handle and no Action or fact identifier`, !page_.includes(state.handle) && !/action_id|node_id|[0-9a-f]{40,}/.test(page_))
      check(tag + `valid/${name} keeps the layout: no sideways scroll, nothing clipped, every target at least 24 CSS px`, layoutOk(layout), JSON.stringify(layout))
      if (out && ["inclusive-tracking.json", "own-tracking.json", "not-counted.json"].includes(name)) await page.screenshot({ path: `${out}/recorded-${name.replace(".json", "")}-${label.replace(/[^0-9a-z]/g, "")}.png`, fullPage: true })
      const readTime = await page.evaluate(() => { const el = document.getElementById("activity-read")!; return { shown: !el.hidden && el.getBoundingClientRect().height > 0, text: el.textContent } })
      const counted = wire.tools?.state === "counted" || wire.team?.state === "counted"
      check(tag + `valid/${name} shows the read time exactly when something was counted (tools or team)`, readTime.shown === counted && (!counted || /^Read by this page at .+ \(.+\)\. Not updated while this page is open\.$/.test(readTime.text ?? "")), JSON.stringify({ counted, ...readTime }))
      await page.click("#back")
      await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
      check(tag + `valid/${name}: leaving it empties every figure, scope, read time, summary and partition, shown or hidden`, (await leftovers(page)) === LEFT_EMPTY, await leftovers(page))
      await context.close()
    }
    // 2. Every invalid body: one plain "Unexpected answer", no number, no breakdown, nothing counted, and the name stays the rail's.
    for (const name of names("invalid")) {
      state.handle = X; state.title = "Release preparation"
      state.statistics = () => ok(`invalid/${name}`); state.gate = null
      const { context, page, problems } = await openPage(width, { double })
      await openSelf(page); await read(page)
      const seen = await page.evaluate(() => ({
        state: document.getElementById("activity-state")!.textContent, team: document.getElementById("team-status")!.textContent, stats: document.getElementById("stats-status")!.textContent,
        figures: document.getElementById("activity-figures")!.children.length, parts: document.getElementById("team")!.children.length + document.getElementById("stats-parts")!.children.length,
        retry: !document.getElementById("activity-retry")!.hidden, heading: document.getElementById("h-session")!.textContent,
      }))
      check(tag + `invalid/${name} is one plain Unexpected answer, with no figure, no breakdown and no Retry`,
        seen.state === "Unexpected answer. No recorded activity is shown." && /^Unexpected answer/.test(seen.team) && /^Unexpected answer/.test(seen.stats) && seen.figures === 0 && seen.parts === 0 && !seen.retry && !/\d/.test(seen.state ?? "") && !problems.length, JSON.stringify(seen))
      await context.close()
    }
    // 3. Keyboard: the disclosures are native summaries; Enter and Space operate them and focus stays on the summary.
    {
      state.handle = X; state.title = "Release preparation"; state.statistics = () => ok("valid/inclusive-tracking.json"); state.gate = null
      const { context, page } = await openPage(width, { double })
      await openSelf(page); await read(page)
      sizes[label] = await page.evaluate(() => ["h-activity", "stats-summary", "team-summary"].map(id => parseFloat(getComputedStyle(document.getElementById(id)!).fontSize)))
      for (const [id, summary] of [["team-block", "team-summary"], ["stats", "stats-summary"]] as const) {
        const reached = await tabTo(page, summary)
        check(tag + `Tab reaches the ${summary} summary`, reached, String(await focused(page)))
        const open = () => page.evaluate((target: string) => (document.getElementById(target) as HTMLDetailsElement).open, id)
        const before = await open()
        await page.keyboard.press("Enter")
        check(tag + `Enter on ${summary} toggles it and keeps focus on it`, (await open()) === !before && (await focused(page)) === summary)
        await page.keyboard.press("Space")
        check(tag + `Space on ${summary} toggles it back and keeps focus on it`, (await open()) === before && (await focused(page)) === summary)
        const closedWords = await text(page, summary)
        check(tag + `${summary} carries the scope and both partition labels when closed`, /Attributed · best effort/.test(closedWords) && /Provisional · Session attribution not established/.test(closedWords) && /Subtotal · counted Sessions only/.test(closedWords), closedWords)
      }
      await context.close()
    }
    // 4. A failed read: Retry is a native button, reachable, it keeps focus while it reads, and focus falls back to the summary heading when it goes. The
    // window is 480 px high (the text doubled at 320 makes the figures taller than the window), so the figures that arrive can push the heading far out of view.
    {
      state.handle = X; state.title = "Release preparation"; state.gate = null
      state.statistics = () => ({ status: 503, body: JSON.stringify({ status: "down" }) })
      const { context, page } = await openPage(width, { double, height: 480 })
      await openSelf(page)
      await page.waitForFunction(() => !document.getElementById("activity-retry")!.hidden)
      check(tag + "a failed read says so and offers Retry, with no number", new RegExp("^" + FAIL).test(await text(page, "activity-state")) && (await text(page, "activity-figures")) === "")
      const layout = await layoutOf(page)
      check(tag + "the failed-read state keeps the layout, and Retry is a real target", layoutOk(layout) && layout.targets >= 1, JSON.stringify(layout))
      check(tag + "Tab reaches Retry", await tabTo(page, "activity-retry"))
      let release: () => void = () => {}
      state.gate = new Promise<void>(r => { release = r })
      state.statistics = () => ok("valid/inclusive-tracking.json")
      const asked = state.asked
      await page.keyboard.press("Enter")
      await askedMore(asked)
      check(tag + "Enter on Retry reads again, says so, and Retry keeps focus while it reads", (await text(page, "activity-state")) === "Reading recorded activity…" && (await focused(page)) === "activity-retry" && await page.evaluate(() => document.getElementById("activity-retry")!.getAttribute("aria-disabled") === "true"))
      await page.keyboard.press("Enter")
      check(tag + "pressing Retry while it reads sends nothing more", state.asked === asked + 1, `${state.asked - asked}`)
      state.gate = null; release()
      await page.waitForFunction(() => document.getElementById("activity-retry")!.hidden && document.getElementById("activity-figures")!.children.length === 4)
      const seen = await focusSeen(page, "h-activity")
      check(tag + "when Retry works its control goes and focus moves to the Recorded activity heading, which is in the window and shows focus", seen.ok, seen.why)
      if (out) await page.screenshot({ path: `${out}/retry-success-${label.replace(/[^0-9a-z]/g, "")}.png` })
      await context.close()
    }
    // 4b. A reader who moved on while Retry read is not given focus and is not moved: the control they are on stays where they saw it, or moves only as far as its whole outline needs; one
    // taller than the window (second window height) is not reset. The control that fits is in a window 480 px high; the oversized case needs one shorter than the summary and its outline.
    for (const windowHeight of [480, 130]) {
      state.handle = X; state.title = "Release preparation"; state.gate = null
      state.statistics = () => ({ status: 503, body: JSON.stringify({ status: "down" }) })
      const { context, page } = await openPage(width, { double, height: windowHeight })
      await openSelf(page)
      await page.waitForFunction(() => !document.getElementById("activity-retry")!.hidden)
      await tabTo(page, "activity-retry")
      let release: () => void = () => {}
      state.gate = new Promise<void>(r => { release = r })
      state.statistics = () => ok("valid/inclusive-tracking.json")
      const asked = state.asked
      await page.keyboard.press("Enter")
      await askedMore(asked)
      await page.keyboard.press("Tab") // The reader moves on, to the next control, while the answer is outstanding.
      const on = await focused(page)
      const at = await page.evaluate(() => (document.activeElement as HTMLElement).getBoundingClientRect().top)
      state.gate = null; release()
      await page.waitForFunction(() => document.getElementById("activity-retry")!.hidden && document.getElementById("activity-figures")!.children.length === 4)
      const now = await page.evaluate(() => {
        const element = document.activeElement as HTMLElement, box = element.getBoundingClientRect(), style = getComputedStyle(element), reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
        return { id: element.id || element.tagName, top: box.top, bottom: box.bottom, focusVisible: element.matches(":focus-visible"), outline: style.outlineStyle, reach,
          clipped: { top: box.top - reach < -1, bottom: box.bottom + reach > innerHeight + 1, left: box.left - reach < -1, right: box.right + reach > innerWidth + 1 } }
      })
      const oversized = now.bottom - now.top + 2 * RING > windowHeight
      // The indicator the reader sees. A control that fits has every edge of its outline in the window. One taller than the window shows the start of the control (its top and the outline along its
      // top and sides) and a good part of it, with the outline drawn (focus-visible, a solid outline 6 px out); only its far edge is past the window.
      const shown = Math.min(now.bottom, windowHeight) - Math.max(now.top, 0)
      const indicator = now.focusVisible && now.outline === "solid" && now.reach === RING && (oversized ? !now.clipped.top && !now.clipped.left && !now.clipped.right && shown >= 24 : !now.clipped.top && !now.clipped.bottom && !now.clipped.left && !now.clipped.right)
      check(tag + `a reader who moved on keeps their focus and its place when the answer arrives (${windowHeight} px window: ${oversized ? "a control taller than the window with its outline is not reset" : "exactly, or only as far as its whole outline needs"}); its indicator is ${oversized ? "drawn along the start of it" : "whole"}; focus is not taken to the heading`, now.id === on && on !== "h-activity" && placeKept(at, now, windowHeight) && indicator, JSON.stringify({ on, at, now, windowHeight, oversized, shown, indicator }))
      if (width === 1280) check(tag + `the ${windowHeight} px window is ${windowHeight === 130 ? "shorter" : "taller"} than the summary with its outline, so the ${windowHeight === 130 ? "oversized" : "fitting"} branch is the one under test`, oversized === (windowHeight === 130), JSON.stringify({ height: now.bottom - now.top, oversized }))
      await context.close()
    }
    // 4c. The changed answer: This view changed in the panel, with no figure, breakdown, Team count or Retry; read once; the way back stays and works by keyboard.
    {
      state.handle = X; state.title = "Release preparation"; state.gate = null
      state.statistics = () => ({ status: 200, body: changedText() })
      const asked = state.asked
      const { context, page, problems } = await openPage(width, { double, height: 480 })
      await openSelf(page)
      await page.waitForFunction(() => /^This view changed/.test(document.getElementById("activity-state")!.textContent ?? ""))
      const seen = await page.evaluate(() => {
        const text = (id: string) => document.getElementById(id)!.textContent
        const shown = (id: string) => { const el = document.getElementById(id)!; return !el.hidden && el.getBoundingClientRect().height > 0 }
        return { state: text("activity-state"), team: text("team-status"), records: text("stats-status"), teamSummary: text("team-summary"), statsSummary: text("stats-summary"),
          figures: document.getElementById("activity-figures")!.children.length, parts: document.getElementById("team")!.children.length + document.getElementById("stats-parts")!.children.length,
          retry: shown("activity-retry"), read: shown("activity-read"), limit: shown("activity-limit"), teamBody: shown("team-body"), statsBody: shown("stats-body"), scope: text("activity-scope"),
          heading: text("h-session"), entries: document.querySelectorAll("#journal .events > li").length, back: shown("back"), digits: /\b[0-9]+\b/.test(text("activity")! .replace(/Recorded activity/, "") + text("team-block")! + text("stats")!) }
      })
      check(tag + "a changed answer says This view changed in the panel, the team and the records, with no figure, breakdown, Team count, scope, read time or Retry",
        /^This view changed\. /.test(seen.state ?? "") && /^This view changed\./.test(seen.team ?? "") && /^This view changed\./.test(seen.records ?? "") && seen.teamSummary === "Session team · this view changed" && seen.statsSummary === "Skill-load records · this view changed" &&
        seen.figures === 0 && seen.parts === 0 && !seen.retry && !seen.read && !seen.limit && !seen.teamBody && !seen.statsBody && seen.scope === "", JSON.stringify(seen))
      check(tag + "a changed answer is title-neutral and clears no other panel: the heading keeps its name and the journal is whole", seen.heading === "OpenCode title: Release preparation" && seen.entries > 0, JSON.stringify({ heading: seen.heading, entries: seen.entries }))
      const layout = await layoutOf(page)
      check(tag + "the changed state keeps the layout: no sideways scroll, nothing clipped, every target at least 24 CSS px", layoutOk(layout) && !problems.length, JSON.stringify(layout) + problems.join("; "))
      await page.waitForTimeout(300)
      check(tag + "a changed answer is read once: the handle is not posted again", state.asked === asked + 1, String(state.asked - asked))
      if (out) await page.screenshot({ path: `${out}/changed-${label.replace(/[^0-9a-z]/g, "")}.png`, fullPage: true })
      check(tag + "Back to Sessions is reachable by keyboard and returns to the list, with nothing of the panel left", await tabTo(page, "back"))
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
      check(tag + "leaving the changed state empties the panel, shown or hidden", (await leftovers(page)) === LEFT_EMPTY, await leftovers(page))
      await context.close()
    }
    // 5. A late reply neither moves focus nor the reading place, and a reply for a Session the reader has left paints nothing.
    {
      state.handle = X; state.title = "Release preparation"; state.statistics = () => ok("valid/inclusive-tracking.json")
      let release: () => void = () => {}
      state.gate = new Promise<void>(r => { release = r })
      const { context, page } = await openPage(width, { double, height: 480 })
      await openSelf(page)
      check(tag + "while the answer is outstanding the page says it is reading and shows no number", (await text(page, "activity-state")) === "Reading recorded activity…" && (await text(page, "activity-figures")) === "")
      await tabTo(page, "stats-summary")
      const at = await page.evaluate(() => document.getElementById("stats-summary")!.getBoundingClientRect().top)
      state.gate = null; release()
      await read(page)
      const after = await page.evaluate(() => { const box = document.getElementById("stats-summary")!.getBoundingClientRect(); return { y: window.scrollY, top: box.top, bottom: box.bottom, focus: document.activeElement?.id } })
      check(tag + "the late answer keeps focus on the summary, and the summary exactly where the reader saw it (or only as far as keeps it wholly in the window), in the window", after.focus === "stats-summary" && placeKept(at, after, 480), JSON.stringify({ at, ...after }))
      await context.close()

      let late: () => void = () => {}
      state.gate = new Promise<void>(r => { late = r })
      const gone = await openPage(width, { double })
      await openSelf(gone.page)
      await gone.page.click("#back")
      await gone.page.waitForFunction(() => document.getElementById("view-list") && !document.getElementById("view-list")!.hidden)
      state.gate = null; late()
      await gone.page.waitForTimeout(300)
      const left = await gone.page.evaluate(() => ({ hidden: ["activity", "team-block", "stats"].every(id => document.getElementById(id)!.hidden), figures: document.getElementById("activity-figures")!.children.length, live: document.getElementById("stats-live")!.textContent, parts: document.getElementById("team")!.children.length + document.getElementById("stats-parts")!.children.length }))
      check(tag + "an answer that arrives after the reader left paints nothing and leaves nothing of the Session", left.hidden && left.figures === 0 && left.live === "" && left.parts === 0, JSON.stringify(left))
      check(tag + "no console or policy error on any of those pages", gone.problems.length === 0, gone.problems.join("; "))
      await gone.context.close()
    }
  }
  const [plain, big] = [sizes["320px"]!, sizes["320px, text doubled"]!]
  check("the doubled-text view really doubles the page's text (heading, records summary, team summary)", plain.every((size, i) => big[i] === size * 2), JSON.stringify({ plain, big }))
} finally {
  await browser.close()
  await listener.close()
}
const failed = checks.filter(([, passed]) => !passed)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
for (const [name, , detail] of failed) console.log("FAILED " + name + " :: " + detail)
process.exit(failed.length === 0 && checks.length > 0 ? 0 : 1)   // a run that checked nothing is not a pass
