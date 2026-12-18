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

if (!process.env.LOOM_TIMELINE_BROWSER_DEPS) throw new Error("Set LOOM_TIMELINE_BROWSER_DEPS to a directory with node_modules/playwright-core")
const require = createRequire(process.env.LOOM_TIMELINE_BROWSER_DEPS.replace(/\/?$/, "/") + "package.json")
const { chromium } = require("playwright-core")

const checks: Array<[string, boolean, string]> = []
const check = (name: string, ok: boolean, detail = "") => { checks.push([name, ok, detail]); console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " :: " + detail : "")) }

const FAMILY = new URL("../fixtures/ars025-family-timeline/", import.meta.url)
const ACTIVITY = new URL("../fixtures/ars025-recorded-activity/", import.meta.url)
const family = (rel: string): any => JSON.parse(readFileSync(new URL(rel, FAMILY), "utf8"))
const activityText = (rel: string) => readFileSync(new URL(rel, ACTIVITY), "utf8")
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
    const body = url.pathname === "/catalog/sessions" ? { ...rail, rows: [{ handle: state.handle, title: state.title }, ...rail.rows.slice(1)] }
      : url.pathname === "/catalog/session/timeline" ? { ...family("timeline/valid/retained-family-unavailable-last-page.json"), session: { handle: request.handle, title: state.title } }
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
const read = (page: any) => page.waitForFunction(() => !/^Reading recorded activity/.test(document.getElementById("activity-state")!.textContent ?? "") && document.getElementById("stats-live")!.textContent !== "Reading recorded activity…")
const text = (page: any, id: string) => page.evaluate((target: string) => document.getElementById(target)!.textContent, id)
const shown = (page: any, id: string) => page.evaluate((target: string) => { const el = document.getElementById(target)!; return !el.hidden && el.getBoundingClientRect().height > 0 }, id)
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
    // 4. A failed read: Retry is a native button, reachable, it keeps focus while it reads, and focus falls back to the summary heading when it goes.
    {
      state.handle = X; state.title = "Release preparation"; state.gate = null
      state.statistics = () => ({ status: 503, body: JSON.stringify({ status: "down" }) })
      const { context, page } = await openPage(width, { double })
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
      await page.waitForFunction((n: number) => n > 0, state.asked - asked)
      check(tag + "Enter on Retry reads again, says so, and Retry keeps focus while it reads", (await text(page, "activity-state")) === "Reading recorded activity…" && (await focused(page)) === "activity-retry" && await page.evaluate(() => document.getElementById("activity-retry")!.getAttribute("aria-disabled") === "true"))
      await page.keyboard.press("Enter")
      check(tag + "pressing Retry while it reads sends nothing more", state.asked === asked + 1, `${state.asked - asked}`)
      state.gate = null; release()
      await page.waitForFunction(() => document.getElementById("activity-retry")!.hidden && document.getElementById("activity-figures")!.children.length === 4)
      check(tag + "when Retry works its control goes and focus moves to the Recorded activity heading", (await focused(page)) === "h-activity", String(await focused(page)))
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
      const after = await page.evaluate(() => ({ y: window.scrollY, top: document.getElementById("stats-summary")!.getBoundingClientRect().top, focus: document.activeElement?.id }))
      check(tag + "the late answer keeps focus on the summary, and the summary exactly where the reader saw it, in the window", after.focus === "stats-summary" && after.top >= 0 && after.top < 480 && Math.abs(after.top - at) <= 2, JSON.stringify({ at, ...after }))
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
process.exit(failed.length === 0 ? 0 : 1)
