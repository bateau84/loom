// Fixture-only browser proof for the exact Session titles (ARS-022, DS-004 "Session titles and lookalikes"): the real page, listener and owner over
// SYNTHETIC Sessions, driven in a real Chrome by keyboard at 1280 and 320 CSS px (and a 160 px layout for doubled text). It uses no live data and no
// installed host, so it does not stand in for the installed proof (ARS-022 Conformance item 3).
//
// Run from the repository root, with the directory of a Playwright install (the one that holds node_modules/playwright-core):
//   LOOM_TITLES_BROWSER_DEPS=/path/to/dir bun tests/session-titles-browser/qualify.ts
// LOOM_TITLES_BROWSER_CHROME names the browser executable (default: google-chrome). It is not part of the default test run.
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { createSessionActions } from "../../src/session-actions.js"
import { startDashboardListener } from "../../src/dashboard-listener.js"
import { nativeInventory } from "../helpers/fake-native-inventory.js"
import { witnessedJournal } from "../helpers/witnessed-journal.js"

if (!process.env.LOOM_TITLES_BROWSER_DEPS) throw new Error("Set LOOM_TITLES_BROWSER_DEPS to a directory with node_modules/playwright-core")
const require = createRequire(process.env.LOOM_TITLES_BROWSER_DEPS.replace(/\/?$/, "/") + "package.json")
const { chromium } = require("playwright-core")

const checks: Array<[string, boolean, string]> = []
const check = (name: string, ok: boolean, detail = "") => { checks.push([name, ok, detail]); console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " :: " + detail : "")) }

const LONG = "W".repeat(512)                       // an unbroken 512-unit title
const RLO = "left \u202eright\u202c \u2066mixed\u2069 end"
const MARKUP = `<img src=x onerror="document.title='pwned'"> "quoted" & <b>bold</b>`
const rows = [
  { id: "ses_parent", title: "Fix cache expiry regression" },
  { id: "ses_run1", title: "Run tests", parentID: "ses_parent" },
  { id: "ses_run2", title: "Run tests", parentID: "ses_parent" },
  { id: "ses_none", title: undefined },
  { id: "ses_markup", title: MARKUP },
  { id: "ses_long", title: LONG },
  { id: "ses_rlo", title: RLO },
]
const inventory = nativeInventory(rows)
const site = witnessedJournal(inventory, { familyQualified: true })
for (const id of ["ses_parent", "ses_run1", "ses_run2", "ses_markup", "ses_long", "ses_rlo"]) for (let i = 0; i < 3; i++) site.record(id, "reviewer")
const actions = createSessionActions({ handles: inventory.handles, entries: inventory.entries, history: site.store.engineeringHistory, get: inventory.read, isLocal: inventory.isLocal, signal: inventory.signal, report: () => {} })
const probe = createServer(); await new Promise<void>(r => probe.listen(0, "127.0.0.1", r)); const port = (probe.address() as { port: number }).port; await new Promise<void>(r => probe.close(() => r()))
const listener = await startDashboardListener(port, { catalog: inventory.catalog, journal: site.journal, actions })
const origin = `http://127.0.0.1:${port}`

const browser = await chromium.launch({ executablePath: process.env.LOOM_TITLES_BROWSER_CHROME ?? "google-chrome", headless: true, args: ["--no-sandbox"] })
try {
  for (const width of [1280, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 800 } })
    const page = await context.newPage()
    const csp: string[] = []
    page.on("console", (message: any) => { if (/content security policy|refused to/i.test(message.text())) csp.push(message.text()) })
    page.on("pageerror", (error: any) => csp.push("pageerror " + error.message))
    await page.goto(origin + "/")
    await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 7)
    const tag = `[${width}px] `
    // Names: exact text, inert, whole.
    const names = await page.$$eval("#sessions a .name", (els: Element[]) => els.map(el => el.textContent))
    check(tag + "rail names are the exact titles with the fixed prefix, and Title unavailable alone", JSON.stringify(names) === JSON.stringify(["OpenCode title: Fix cache expiry regression", "OpenCode title: Run tests", "OpenCode title: Run tests", "Title unavailable", "OpenCode title: " + MARKUP, "OpenCode title: " + LONG, "OpenCode title: " + RLO]), JSON.stringify(names).slice(0, 160))
    check(tag + "markup created no element and no script ran", (await page.$$eval("img, b", (els: Element[]) => els.length)) === 0 && (await page.title()) === "Sessions · Loom Ltd.")
    check(tag + "every title sits in its own bdi isolate", await page.$$eval("#sessions a .name bdi", (els: Element[]) => els.length === 6 && els.every(el => getComputedStyle(el).unicodeBidi === "isolate")))
    // The whole title wraps: no clipping or horizontal scroll, the long unbroken title included.
    const layout = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth,
      clipped: [...document.querySelectorAll("#sessions a")].filter(a => a.scrollWidth > a.clientWidth + 1).length }))
    check(tag + "no horizontal scrolling and no clipped link", layout.doc <= layout.win && layout.clipped === 0, JSON.stringify(layout))
    if (width === 320) {
      // Doubled text at 320 CSS px (DS-004 check) is, for layout, a 160 CSS px viewport: check the titles still wrap there (page overflow elsewhere, such
      // as the header, is not what this checks).
      const narrow = await browser.newContext({ viewport: { width: 160, height: 800 } })
      const small = await narrow.newPage()
      await small.goto(origin + "/")
      await small.waitForFunction(() => document.querySelectorAll("#sessions a").length === 7)
      const doubled = await small.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth,
        clipped: [...document.querySelectorAll("#sessions a")].filter(a => a.scrollWidth > a.clientWidth + 1).length,
        longest: Math.max(...[...document.querySelectorAll("#sessions a .name")].map(el => el.getBoundingClientRect().right)) }))
      check(tag + "text doubled (160 CSS px): no link clips its title and no name reaches past the viewport", doubled.clipped === 0 && doubled.longest <= doubled.win + 1, JSON.stringify(doubled))
      await narrow.close()
    }
    // Keyboard only: Tab to the first Session link, Enter opens it, focus lands on the heading.
    for (let i = 0; i < 12; i++) { await page.keyboard.press("Tab"); if (await page.evaluate(() => document.activeElement?.closest("#sessions"))) break }
    const focusedBefore = await page.evaluate(() => document.activeElement?.textContent)
    check(tag + "keyboard reaches a rail link whose accessible text has the title and its row cue", /OpenCode title: Fix cache expiry regression/.test(focusedBefore ?? "") && /Sessions · row 1 on this page/.test(focusedBefore ?? ""), String(focusedBefore).slice(0, 100))
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => document.getElementById("h-session")?.textContent?.includes("Fix cache"))
    check(tag + "Enter opened it and the heading has focus", await page.evaluate(() => document.activeElement?.id === "h-session"))
    check(tag + "the tab title stays fixed", (await page.title()) === "Sessions · Loom Ltd.")
    // The two children with one title: the family links are told apart by row, and the exact invoking link gets focus back.
    await page.waitForSelector("#children a")
    const kids = await page.$$eval("#children a", (els: Element[]) => els.map(el => el.textContent))
    check(tag + "identical titles are two links with different row cues", kids.length === 2 && kids[0] !== kids[1] && /Child Sessions · row 1/.test(kids[0]!) && /Child Sessions · row 2/.test(kids[1]!), JSON.stringify(kids))
    await page.focus("#children li:nth-child(2) a")
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => !document.getElementById("return")?.hidden)
    const backText = await page.$eval("#return", (el: Element) => el.textContent)
    check(tag + "the named return says Back to Session and then the parent's title", backText === "Back to Session OpenCode title: Fix cache expiry regression", backText ?? "")
    check(tag + "the heading names the child by its title and is focused", await page.evaluate(() => document.activeElement?.id === "h-session" && document.getElementById("h-session")!.textContent === "OpenCode title: Run tests"))
    await page.focus("#return")
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => document.getElementById("h-session")?.textContent?.includes("Fix cache") && !document.getElementById("children-row")?.hidden)
    const invoker = await page.evaluate(() => { const active = document.activeElement; return active ? [...document.querySelectorAll("#children a")].indexOf(active) : -2 })
    check(tag + "the return puts focus back on the exact invoking link (the second twin)", invoker === 1, "index " + invoker)
    // A rename in OpenCode shows in place on the next read, without moving focus or announcing a change of view.
    inventory.state.rows[0]!.title = "Fix cache expiry regression, round 2"
    await page.waitForSelector("#journal button.disclose")
    await page.focus("#journal button.disclose")
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => document.getElementById("h-session")?.textContent?.includes("round 2"))
    const afterRename = await page.evaluate(() => ({ focus: document.activeElement?.className, heading: document.getElementById("h-session")!.textContent, rail: document.querySelector("#sessions a .name")!.textContent,
      views: ["view-list", "view-session", "view-changed", "view-unavailable"].filter(id => !document.getElementById(id)!.hidden) }))
    check(tag + "a rename updates the heading and rail in place, focus stays on the entry button, and it is not 'This view changed'",
      /disclose/.test(afterRename.focus ?? "") && afterRename.heading.endsWith("round 2") && afterRename.rail.endsWith("round 2") && afterRename.views.join() === "view-session", JSON.stringify(afterRename))
    inventory.state.rows[0]!.title = "Fix cache expiry regression"
    // Nothing application-controlled holds a title.
    const retained = await page.evaluate(async () => ({
      href: location.href, state: JSON.stringify(history.state), title: document.title, local: localStorage.length, session: sessionStorage.length, cookie: document.cookie,
      caches: (await caches.keys()).length, idb: (await indexedDB.databases()).length,
    }))
    const dump = JSON.stringify(retained)
    check(tag + "address, history.state, document.title, storage, cookies, caches and IndexedDB hold no title", !/Fix cache|Run tests|round 2|WWWW|pwned/.test(dump) && retained.local === 0 && retained.session === 0 && retained.caches === 0 && retained.idb === 0 && retained.cookie === "", dump.slice(0, 200))
    check(tag + "no Content Security Policy violation and no page error", csp.length === 0, csp.join(" | ").slice(0, 200))
    // The hostile Sessions open as inert text too.
    await page.goto(origin + "/")
    await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 7)
    await page.click("#sessions li:nth-child(5) a")
    await page.waitForFunction(() => document.getElementById("h-session")?.textContent?.includes("quoted"))
    check(tag + "a markup title is only text in the heading", (await page.$eval("#h-session", (el: Element) => el.textContent)) === "OpenCode title: " + MARKUP && (await page.$$eval("#h-session img, #h-session b", (els: Element[]) => els.length)) === 0)
    await context.close()
  }
} finally { await browser.close(); await listener?.close(); inventory.dispose(); site.close() }
const failed = checks.filter(([, ok]) => !ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
process.exit(failed.length ? 1 : 0)
