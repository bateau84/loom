// Real-browser proof for the roots rail of ARS-025 section 2 (ARD-022 milestone 1) and DS-004 "Directory disclosures", "Root order and refresh" and "First milestone", on the real
// page and the real listener, in a real Chrome driven by keyboard at 1280 and 320 CSS px (and a 160 px layout for doubled text). Two parts:
//   A. a SYNTHETIC owner: every /catalog answer is a closed body built here (the rail groups, the Timeline), served through the browser's request interception;
//   B. the REAL owners: the real core setup closure and route table (`tests/helpers/route-assembly-world.ts`) behind the real listener, with no interception at all, so the bytes
//      the page reads are the bytes the production owners send (two Sessions of this instance's directory, one of another directory, scripted at the host's native API
//      and the placement rows only).
// It uses no live data and no installed host, so it is not installed-host acceptance and claims no history read parity. It is not part of the default test run.
//
// Run from the repository root, with the directory of a Playwright install (the one that holds node_modules/playwright-core):
//   LOOM_RAIL_BROWSER_DEPS=/path/to/dir bun tests/rail-groups-browser/qualify.ts
// LOOM_RAIL_BROWSER_CHROME names the browser executable (default: google-chrome on the PATH).
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { startDashboardListener } from "../../src/dashboard-listener.js"
import { openRouteAssembly } from "../helpers/route-assembly-world.js"
import { clickRail } from "../helpers/rail-browser.js"

if (!process.env.LOOM_RAIL_BROWSER_DEPS) throw new Error("Set LOOM_RAIL_BROWSER_DEPS to a directory with node_modules/playwright-core")
const require = createRequire(process.env.LOOM_RAIL_BROWSER_DEPS.replace(/\/?$/, "/") + "package.json")
const { chromium } = require("playwright-core")

const checks: Array<[string, boolean, string]> = []
const check = (name: string, ok: boolean, detail = "") => { checks.push([name, ok, detail]); console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " :: " + detail : "")) }

const hex = (c: string) => c.repeat(64)
const TOKENS = [hex("a"), hex("b"), hex("c")]
const dir = (n: number) => ({ kind: "directory", token: TOKENS[n]! })
const handle = (n: number) => hex(String(n))
const row = (n: number, group: unknown, title: string | null) => ({ handle: handle(n), title, group })
const STATUS = { state: "available", reason: null, element: null, found: null, consecutive_failures: 0, host: { version: "2.6.4", channel: "latest" } }
const NOT_HERE_TEXT = "The OpenCode instance serving this site can list this Session, but it can’t verify which Loom records belong to it. Choose another Session."

// ---- Part A: the synthetic owner ----
const ROWS = [row(1, dir(0), "A one"), row(2, dir(1), "B one"), row(3, dir(0), "A two"), row(4, { kind: "unknown" }, "U one")]
const timelineOf = (h: string) => ({ session: { handle: h, title: ROWS.find(r => r.handle === h)?.title ?? null }, scope: "retained", tracking: false, family: "links",
  occurrences: [{ occurrence: "fact", dated: true, tied: false, attribution: null, fact: { kind: "claim", recorded_at: "2026-12-18T10:00:00.000Z", agent: "reviewer", entry: "e1_".padEnd(40, "A"), excerpt: "Reviewed", truncated: false } }], continuation: null })
async function serveSynthetic(page: any) {
  await page.route("**/catalog/**", async (route: any) => {
    const path = new URL(route.request().url()).pathname
    const request = route.request().postDataJSON() ?? {}
    const body = path === "/catalog/sessions"
      ? (request.continuation === undefined
        ? { status: "ok", rows: ROWS, continuation: hex("f"), coverage: "more-available", empty: false }
        : { status: "ok", rows: [row(5, dir(2), "C one"), row(6, dir(0), "A three")], continuation: null, coverage: "end-reached", empty: false })
      : path === "/catalog/session/timeline" ? timelineOf(request.handle)
      : path === "/catalog/session/actions" ? { session: { handle: request.handle }, tracking: false, actions: [], continuation: null } : null
    // Actions answers its closed empty body. Any other read (statistics) fails here rather than answering "unavailable": the page would take that as a no-title observation of the Session and race the Timeline's title.
    await route.fulfill(body === null ? { status: 404, contentType: "application/json", body: "{}" } : { status: 200, contentType: "application/json", body: JSON.stringify(body) })
  })
  await page.route("**/dashboard/status", (route: any) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(STATUS) }))
}

const free = async () => { const probe = createServer(); await new Promise<void>(r => probe.listen(0, "127.0.0.1", r)); const port = (probe.address() as { port: number }).port; await new Promise<void>(r => probe.close(() => r())); return port }
const port = await free()
const listener = await startDashboardListener(port, {})
if (!listener) throw new Error("the listener did not start")
const origin = `http://127.0.0.1:${port}`
const browser = await chromium.launch({ executablePath: process.env.LOOM_RAIL_BROWSER_CHROME ?? Bun.which("google-chrome") ?? "google-chrome", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] })

const buttonsText = (page: any) => page.$$eval("#sessions h2 button", (els: Element[]) => els.map(el => el.textContent))
const expanded = (page: any) => page.$$eval("#sessions h2 button", (els: Element[]) => els.map(el => el.getAttribute("aria-expanded")))
const shown = (page: any, selector: string) => page.$eval(selector, (el: HTMLElement) => { const box = el.getBoundingClientRect(); return getComputedStyle(el).display !== "none" && box.width > 0 && box.height > 0 })
const focused = (page: any) => page.evaluate(() => { const a = document.activeElement as HTMLElement | null; return a ? { tag: a.tagName, id: a.id, text: (a.textContent ?? "").trim().slice(0, 80), inList: !!a.closest("#sessions li"), button: !!a.closest("#sessions h2") } : null })
const tabTo = async (page: any, test: () => boolean | Promise<boolean> | string, tries = 30, shift = false) => {
  for (let i = 0; i < tries; i++) { await page.keyboard.press(shift ? "Shift+Tab" : "Tab"); if (await page.evaluate(test as any)) return true }
  return false
}
const noOverflow = (page: any) => page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth, clipped: [...document.querySelectorAll("#sessions a, #sessions button")].filter(a => a.scrollWidth > a.clientWidth + 1).length }))

try {
  for (const width of [1280, 320]) {
    const tag = `[A ${width}px] `
    const context = await browser.newContext({ viewport: { width, height: 800 } })
    const page = await context.newPage()
    const problems: string[] = []
    page.on("console", (message: any) => problems.push("console " + message.text()))
    page.on("pageerror", (error: any) => problems.push("pageerror " + error.message))
    await serveSynthetic(page)
    await page.goto(origin + "/")
    await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 4)
    check(tag + "sections in first-occurrence order with neutral numbers, the Unknown section last as its first row is", JSON.stringify(await buttonsText(page)) === JSON.stringify(["Working directory 1", "Working directory 2", "Unknown working directory"]), JSON.stringify(await buttonsText(page)))
    check(tag + "every group starts closed and its links are not shown", JSON.stringify(await expanded(page)) === '["false","false","false"]' && !(await shown(page, "#rail-group-1")))
    const cues = () => page.$$eval("#sessions a .cue", (els: Element[]) => els.map(el => el.textContent))
    const before = JSON.stringify(await cues())
    check(tag + "row cues count the page in grouped reading order, closed groups included", before === JSON.stringify(["Sessions · row 1 on this page", "Sessions · row 2 on this page", "Sessions · row 3 on this page", "Sessions · row 4 on this page"]), before)
    // Keyboard: Tab reaches a group button; Enter opens just that group and keeps focus; Tab enters its first link; Shift+Tab leaves it; Space closes it.
    check(tag + "Tab reaches the first group button", await tabTo(page, () => !!document.activeElement?.closest("#sessions h2")))
    await page.keyboard.press("Enter")
    const afterEnter = await focused(page)
    check(tag + "Enter opens only its group and focus stays on the button", afterEnter?.button === true && JSON.stringify(await expanded(page)) === '["true","false","false"]' && await shown(page, "#rail-group-1"), JSON.stringify(afterEnter))
    await page.keyboard.press("Tab")
    const entered = await focused(page)
    check(tag + "Tab enters the first revealed link", entered?.inList === true && /A one/.test(entered.text), JSON.stringify(entered))
    await page.keyboard.press("Shift+Tab")
    await page.keyboard.press("Space")
    check(tag + "Space closes it and focus stays on the button", JSON.stringify(await expanded(page)) === '["false","false","false"]' && (await focused(page))?.button === true)
    await page.keyboard.press("Tab")
    check(tag + "Tab skips a closed list and lands on the next group button", (await focused(page))?.button === true && /Working directory 2/.test((await focused(page))?.text ?? ""), JSON.stringify(await focused(page)))
    check(tag + "toggling renumbers nothing", JSON.stringify(await cues()) === before)
    // Open a root: it is selected and the heading is focused; closing its group says so on the button, in its accessible name.
    await page.keyboard.press("Enter")                        // open group 2
    await page.keyboard.press("Tab")
    await page.keyboard.press("Enter")                        // open B one
    await page.waitForFunction(() => document.getElementById("h-session")?.textContent?.includes("B one"))
    check(tag + "Enter on a root opens it and focuses the heading", await page.evaluate(() => document.activeElement?.id === "h-session"))
    if (width === 320) await page.click("#browse")
    await page.click("#sessions h2:nth-of-type(2) button")
    const aria = await page.locator("#sessions").ariaSnapshot()
    check(tag + "a closed group holding the current Session says so in its accessible name", /button "Working directory 2 Contains current Session"/.test(aria), aria.slice(0, 300))
    check(tag + "only a visible selected link is Current, and none while its group is closed", (await page.$$eval("#sessions a[aria-current]", (els: Element[]) => els.filter(el => (el as HTMLElement).getClientRects().length > 0).length)) === 0)
    await page.click("#sessions h2:nth-of-type(2) button")
    check(tag + "opening it again removes the cue and shows Current on its link", !/Contains current Session/.test(await page.locator("#sessions").ariaSnapshot()) && (await page.$$eval("#sessions a[aria-current]", (els: Element[]) => els.length)) === 1)
    // Back to Sessions opens the group of the invoking root and focuses its link in view.
    await page.click("#sessions h2:nth-of-type(2) button")      // close group 2 again
    await page.click("#back")
    await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
    const back = await focused(page)
    check(tag + "Back to Sessions opens the invoking root's group and focuses that link, in view", back?.inList === true && /B one/.test(back.text) && await page.evaluate(() => { const box = document.activeElement!.getBoundingClientRect(); return box.top >= 0 && box.bottom <= window.innerHeight }), JSON.stringify(back))
    // Refresh Sessions keeps focus on the button, the numbers and the open groups; a page turn focuses the first directory button.
    await page.focus("#rail-refresh")
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => document.getElementById("rail-status")!.textContent === "Sessions refreshed.")
    check(tag + "Refresh Sessions keeps focus on its button and the same numbers", (await focused(page))?.id === "rail-refresh" && JSON.stringify(await buttonsText(page)) === JSON.stringify(["Working directory 1", "Working directory 2", "Unknown working directory"]))
    await page.click("#next")
    await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 2)
    check(tag + "a page turn: new group C is the next number, A keeps its number, and focus is on the first directory button", JSON.stringify(await buttonsText(page)) === JSON.stringify(["Working directory 3", "Working directory 1"]) && (await focused(page))?.button === true, JSON.stringify(await buttonsText(page)))
    // No token anywhere the page keeps anything.
    const kept = await page.evaluate(async () => JSON.stringify({ html: document.documentElement.outerHTML, href: location.href, state: history.state, title: document.title, local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie, caches: await caches.keys(), idb: (await indexedDB.databases()).length }))
    check(tag + "no token in the DOM, address, history.state, title, storage, cookies, caches or IndexedDB", TOKENS.every(token => !kept.includes(token)))
    check(tag + "no token in any console message or page error, and no Content Security Policy violation", problems.every(text => TOKENS.every(token => !text.includes(token)) && !/content security policy|refused to/i.test(text)), problems.join(" | ").slice(0, 200))
    const layout = await noOverflow(page)
    check(tag + "no horizontal scrolling and no clipped link or group button", layout.doc <= layout.win && layout.clipped === 0, JSON.stringify(layout))
    if (width === 320) {
      // Doubled text at 320 CSS px is, for layout, a 160 CSS px viewport.
      const narrow = await browser.newContext({ viewport: { width: 160, height: 800 } })
      const small = await narrow.newPage()
      await serveSynthetic(small)
      await small.goto(origin + "/")
      await small.waitForFunction(() => document.querySelectorAll("#sessions a").length === 4)
      await small.evaluate(() => document.querySelectorAll<HTMLElement>("#sessions h2 button").forEach(button => button.click()))
      const doubled = await small.evaluate(() => ({ clipped: [...document.querySelectorAll("#sessions a, #sessions button")].filter(a => a.scrollWidth > a.clientWidth + 1).length,
        reach: Math.max(...[...document.querySelectorAll("#sessions a, #sessions button")].map(el => el.getBoundingClientRect().right)), win: window.innerWidth,
        small: [...document.querySelectorAll("#sessions a, #sessions button")].filter(el => el.getBoundingClientRect().height < 43.5).length }))
      check(tag + "text doubled (160 CSS px): nothing clips, nothing reaches past the viewport, every target stays 44 px tall", doubled.clipped === 0 && doubled.reach <= doubled.win + 1 && doubled.small === 0, JSON.stringify(doubled))
      await narrow.close()
    }
    await context.close()
  }

  // ---- Part B: the real owners, no interception ----
  const w = await openRouteAssembly()
  try {
    const at = (id: string, created: number, extra: Record<string, unknown> = {}) => ({ id, created, title: `Title ${id}`, executionDirectory: 0 as const, ...extra })
    w.session(at("ses_a1", 1000)); w.session(at("ses_b1", 2000, { directory: "/work/another-clone" })); w.session(at("ses_a2", 3000))
    await w.claim("ses_a1", "HERE-CLAIM")
    for (const width of [1280, 320]) {
      const tag = `[B ${width}px] `
      const context = await browser.newContext({ viewport: { width, height: 800 } })
      const page = await context.newPage()
      const asked: string[] = []
      const problems: string[] = []
      page.on("request", (request: any) => { if (request.method() === "POST") asked.push(new URL(request.url()).pathname) })
      page.on("console", (message: any) => problems.push("console " + message.text()))
      page.on("pageerror", (error: any) => problems.push("pageerror " + error.message))
      await page.goto(w.origin + "/")
      await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 3)
      check(tag + "the real owner's rail is two directory groups in first-occurrence order, closed", JSON.stringify(await buttonsText(page)) === JSON.stringify(["Working directory 1", "Working directory 2"]) && JSON.stringify(await expanded(page)) === '["false","false"]', JSON.stringify(await buttonsText(page)))
      const real = await page.evaluate(async (base: string) => (await (await fetch(base + "/catalog/sessions", { method: "POST", headers: { "Content-Type": "application/json", "X-Loom-Catalog": "1" }, body: "{}" })).json()).rows.map((r: any) => r.group.token), w.origin)
      // Open a Session this instance serves: its history reads as before.
      await page.click("#sessions h2:nth-of-type(1) button")
      await page.click("#sessions li:nth-child(1) a")
      await page.waitForFunction(() => !!document.querySelector("#journal-view") && !document.getElementById("journal-view")!.hidden)
      check(tag + "a Session served here shows its Timeline", await shown(page, "#journal-view") && !(await shown(page, "#journal-unavailable")))
      // A Session served here keeps the browser's own order: Shift+Tab from its heading does not jump to Back to Sessions, which follows the history.
      await page.focus("#h-session")
      await page.keyboard.press("Shift+Tab")
      const localShift = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.id ?? "")
      check(tag + "a Session served here: Shift+Tab from its heading keeps the browser's order (not Back to Sessions)", localShift !== "back" && localShift !== "h-session", JSON.stringify(localShift))
      if (width === 320) await page.click("#browse")
      await page.click("#sessions h2:nth-of-type(2) button")
      const mark = asked.length
      await page.click("#sessions h2:nth-of-type(2) + ul li a")
      await page.waitForFunction(() => /History unavailable here/.test(document.getElementById("journal-unavailable-heading")?.textContent ?? "") && !document.getElementById("journal-unavailable")!.hidden)
      const unavailable = await page.evaluate(() => ({ heading: document.getElementById("journal-unavailable-heading")!.textContent, text: document.getElementById("journal-unavailable-text")!.textContent,
        retry: !document.getElementById("journal-unavailable-retry")!.hidden, focus: document.activeElement?.id, live: document.getElementById("announce")!.textContent,
        hiddenAll: ["journal-view", "journal-empty", "activity", "team-block", "stats", "related", "views", "family"].every(id => document.getElementById(id)!.hidden) }))
      check(tag + "a Session listed from another directory shows exactly 'History unavailable here' and the DS-004 text, with no Retry", unavailable.heading === "History unavailable here" && unavailable.text === NOT_HERE_TEXT && !unavailable.retry, JSON.stringify(unavailable))
      check(tag + "its heading has focus, the one polite announcement says it, and no Timeline, counts, team, family, Plan or Actions show", unavailable.focus === "h-session" && unavailable.live === "Session. History unavailable here." && unavailable.hiddenAll, JSON.stringify(unavailable))
      check(tag + "only the Timeline and Actions were asked for it: no recorded activity and no status read", JSON.stringify([...new Set(asked.slice(mark))].sort()) === JSON.stringify(["/catalog/session/actions", "/catalog/session/timeline"]), asked.slice(mark).join())
      // DS-004 "First milestone": from this heading, Shift+Tab reaches Back to Sessions (the heading has focus here).
      await page.keyboard.press("Shift+Tab")
      const shiftTab = await page.evaluate(() => { const a = document.activeElement as HTMLElement; return a ? (a.id || a.textContent?.trim().slice(0, 40)) : null })
      check(tag + "Shift+Tab from the heading of a Session whose history is unavailable here reaches Back to Sessions", shiftTab === "back", JSON.stringify(shiftTab))
      // The browser's Back retraces the actual previous destination (the Session served here, opened first), and Forward asks again and shows the same legitimate finding: it is
      // still the same Session, not "This view changed". The list is hidden again only once the read has been answered, so waiting for that waits for the answer.
      await page.goBack()
      await page.waitForFunction(() => document.getElementById("h-session")!.textContent!.includes("ses_a1") && !document.getElementById("view-session")!.hidden)
      await page.goForward()
      await page.waitForFunction(() => document.getElementById("view-list")!.hidden && (!document.getElementById("view-changed")!.hidden || (!document.getElementById("view-session")!.hidden && document.getElementById("h-session")!.textContent!.includes("ses_b1"))))
      const forwarded = await page.evaluate(() => ({ session: !document.getElementById("view-session")!.hidden, changedView: !document.getElementById("view-changed")!.hidden, changedBox: !document.getElementById("journal-changed")!.hidden,
        heading: document.getElementById("journal-unavailable-heading")!.textContent, shown: !document.getElementById("journal-unavailable")!.hidden, retry: !document.getElementById("journal-unavailable-retry")!.hidden, title: document.getElementById("h-session")!.textContent }))
      check(tag + "the browser's Forward shows 'History unavailable here' again for the unchanged Session, not 'This view changed'", forwarded.session && forwarded.shown && forwarded.heading === "History unavailable here" && !forwarded.changedView && !forwarded.changedBox && !forwarded.retry && /Title ses_b1/.test(forwarded.title ?? ""), JSON.stringify(forwarded))
      await page.click("#back")
      await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
      const returned = await focused(page)
      check(tag + "Back to Sessions focuses the root's own link in its open group", returned?.inList === true && /Title ses_b1/.test(returned.text), JSON.stringify(returned))
      const kept = await page.evaluate(async () => JSON.stringify({ html: document.documentElement.outerHTML, state: history.state, title: document.title, local: { ...localStorage }, session: { ...sessionStorage } }))
      check(tag + "none of the real owner's tokens, nor any directory, is in the DOM, history.state, title or storage", real.every((token: string) => !kept.includes(token)) && !/another-clone|\/work/.test(kept))
      check(tag + "no console message, page error or Content Security Policy violation", problems.length === 0, problems.join(" | ").slice(0, 200))
      await context.close()
    }
  } finally { await w.close() }
  // ---- Part C: a Session listed from another directory that is REPLACED while the reader is away: Forward is the changed view, never the unchanged finding ----
  const c = await openRouteAssembly()
  try {
    const at = (id: string, created: number, extra: Record<string, unknown> = {}) => ({ id, created, title: `Title ${id}`, executionDirectory: 0 as const, ...extra })
    c.session(at("ses_a1", 1000)); c.session(at("ses_b1", 2000, { directory: "/work/another-clone" }))
    for (const width of [1280, 320]) {
      const tag = `[C ${width}px] `
      const context = await browser.newContext({ viewport: { width, height: 800 } })
      const page = await context.newPage()
      await page.goto(c.origin + "/")
      await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 2)
      await clickRail(page, "#sessions h2:nth-of-type(2) + ul li a")
      await page.waitForFunction(() => !document.getElementById("journal-unavailable")!.hidden)
      await page.goBack()
      await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
      const backed = await focused(page)
      check(tag + "the browser's Back from a Session whose history is unavailable here focuses this root's own link in its open group", backed?.inList === true && /Title ses_b1/.test(backed.text) && (await expanded(page))[1] === "true", JSON.stringify(backed))
      c.session(at("ses_b1", 2000 + width, { directory: "/work/another-clone" }))   // the host re-creates the Session: the listed handle names an earlier lifetime
      await page.goForward()
      await page.waitForFunction(() => document.getElementById("view-list")!.hidden)
      await page.waitForFunction(() => !document.getElementById("view-changed")!.hidden || !document.getElementById("journal-changed")!.hidden || !document.getElementById("journal-unavailable")!.hidden)
      const after = await page.evaluate(() => ({ changedView: !document.getElementById("view-changed")!.hidden, changedBox: !document.getElementById("journal-changed")!.hidden, unavailable: !document.getElementById("view-session")!.hidden && !document.getElementById("journal-unavailable")!.hidden }))   // the panel inside a hidden view says nothing
      check(tag + "after the Session was replaced, Forward is 'This view changed' and never 'History unavailable here'", (after.changedView || after.changedBox) && !after.unavailable, JSON.stringify(after))
      await context.close()
    }
  } finally { await c.close() }
} finally {
  await browser.close()
  await listener.close()
}
const failed = checks.filter(([, ok]) => !ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
if (failed.length) { console.log("FAILED:\n" + failed.map(([name, , detail]) => "  " + name + (detail ? " :: " + detail : "")).join("\n")); process.exit(1) }
