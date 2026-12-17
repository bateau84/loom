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
const actions = createSessionActions({ handles: inventory.handles, entries: inventory.entries, history: site.store.engineeringHistory, get: inventory.read, isLocal: inventory.isLocal, placement: inventory.placement.check, signal: inventory.signal, report: () => {} })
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

  // ---- Late titles and exact spacing, on a second fixture of its own (it is renamed during the run) ----
  const grown = "Long title ".repeat(46).slice(0, 512)                 // a 512-unit title, many lines at 320 px
  const spaced = "  Fix  cache  "
  const rows2 = [{ id: "ses_h", title: "Short" }, { id: "ses_sp", title: spaced }, { id: "ses_single", title: "Fix cache" }, { id: "ses_double", title: "Fix  cache" }, { id: "ses_kid", title: "Kid", parentID: "ses_sp" }]
  const inventory2 = nativeInventory(rows2)
  const site2 = witnessedJournal(inventory2, { familyQualified: true })
  for (let i = 0; i < 60; i++) site2.record("ses_h", "reviewer")
  for (const id of ["ses_sp", "ses_single", "ses_double", "ses_kid"]) site2.record(id, "reviewer")
  const probe2 = createServer(); await new Promise<void>(r => probe2.listen(0, "127.0.0.1", r)); const port2 = (probe2.address() as { port: number }).port; await new Promise<void>(r => probe2.close(() => r()))
  const listener2 = await startDashboardListener(port2, { catalog: inventory2.catalog, journal: site2.journal })
  const origin2 = `http://127.0.0.1:${port2}`
  try {
    for (const width of [1280, 320]) {
      const tag = `[${width}px] `
      inventory2.state.rows[0]!.title = "Short"
      // Exact spacing: the rendered text keeps repeated and edge spaces, and the double space is wider than the single one.
      {
        const context = await browser.newContext({ viewport: { width, height: 850 } })
        const page = await context.newPage()
        await page.goto(origin2 + "/")
        await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 5)
        const measured = await page.evaluate(() => {
          const bdis = [...document.querySelectorAll("#sessions a .name bdi")] as HTMLElement[]
          return { white: bdis.map(el => getComputedStyle(el).whiteSpace), text: bdis.map(el => el.innerText), widths: bdis.map(el => el.getBoundingClientRect().width) }
        })
        check(tag + "rendered title keeps its spaces (pre-wrap, innerText exact)", measured.white.every(w => w === "pre-wrap") && measured.text[1] === spaced && measured.text[2] === "Fix cache" && measured.text[3] === "Fix  cache", JSON.stringify(measured.text))
        check(tag + "a double inner space is wider than a single one", measured.widths[3]! > measured.widths[2]! + 1, JSON.stringify(measured.widths))
        await page.click("#sessions li:nth-child(2) a")
        await page.waitForFunction(() => document.getElementById("h-session")?.textContent?.includes("Fix"))
        check(tag + "the heading renders the same exact spacing", (await page.$eval("#h-session bdi", (el: any) => el.innerText)) === spaced)
        await page.waitForSelector("#children a")
        await page.click("#children a")
        await page.waitForFunction(() => !document.getElementById("return")!.hidden && document.getElementById("h-session")!.textContent === "OpenCode title: Kid")
        const back = await page.evaluate(() => { const link = document.getElementById("return")!; const title = link.querySelector("bdi") as HTMLElement
          return { text: title.innerText, white: getComputedStyle(title).whiteSpace, clipped: link.scrollWidth > link.clientWidth + 1, doc: document.documentElement.scrollWidth, win: window.innerWidth } })
        check(tag + "the named return renders the parent's title with its exact spacing, wrapped inside the link", back.text === spaced && back.white === "pre-wrap" && !back.clipped && back.doc <= back.win, JSON.stringify(back))
        await context.close()
      }
      // A late title above a focused control: the control keeps its place in the window.
      type Case = { kind: string; title: string; focusIt: (page: any) => Promise<void>; route: string; what: string; widths?: number[]; rail?: boolean }
      const tabTo = (test: string) => async (page: any) => { for (let i = 0; i < 60; i++) { await page.keyboard.press("Tab"); if (await page.evaluate(`(${test})()`)) break } }
      const cases: Case[] = [
        { kind: "shallow", title: grown, focusIt: tabTo("() => document.activeElement?.id === 'stats-summary'"), route: "**/catalog/session/statistics", what: "records summary above the first entry" },
        // A title of a few lines does not by itself push the control out of the window; the records of the same reply do the rest, so what counts is the end of the reply.
        { kind: "shallow, six W", title: "WWWWWW", focusIt: tabTo("() => document.activeElement?.id === 'stats-summary'"), route: "**/catalog/session/statistics", what: "records summary after a six-character title and the records" },
        { kind: "deep", title: grown, focusIt: async page => {
          await page.evaluate(() => { const item = document.querySelectorAll("#journal .events > li")[25] as HTMLElement; item.scrollIntoView({ block: "center" }); (item.querySelector("button") as HTMLElement).focus({ preventScroll: true }) })
        }, route: "**/catalog/session/entry", what: "entry disclosure deep in the journal" },
        // The desktop rail is sticky and scrolls on its own: the focused SECOND link moves inside it when the first link's title grows.
        { kind: "rail", title: "W".repeat(512), focusIt: tabTo("() => document.activeElement === document.querySelectorAll('#sessions a')[1]"), route: "**/catalog/session/statistics", what: "second rail link", widths: [1280], rail: true },
      ]
      for (const { kind, title, focusIt, route, what, widths, rail } of cases) {
        if (widths && !widths.includes(width)) continue
        // Each case runs twice from the same place: once with the title unchanged (what the late reply does to the page by itself, such as the records
        // arriving above the control at 320 px, which is the existing own-statistics behavior) and once with the title arriving in that reply. Both are measured
        // after the WHOLE reply has been applied (title and records). The title must add nothing to where the control sits, and the control must be in the window.
        const run = async (rename: string | null) => {
          inventory2.state.rows[0]!.title = "Short"
          const context = await browser.newContext({ viewport: { width, height: 850 } })
          const page = await context.newPage()
          let open!: () => void
          const gate = new Promise<void>(r => { open = r })
          let held = 0
          await page.route(route, async (request: any) => { if (kind !== "deep" || held++ === 0) await gate; await request.continue() })
          await page.goto(origin2 + "/")
          await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 5)
          await page.click("#sessions li:nth-child(1) a")
          await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 50)
          await page.waitForFunction(() => document.getElementById("h-session")?.textContent === "OpenCode title: Short")
          await focusIt(page)
          if (kind === "deep") { await page.keyboard.press("Enter"); await page.waitForTimeout(100) } // the entry read is now held
          const mark = () => page.evaluate(() => {
            const active = document.activeElement as HTMLElement
            const box = active.getBoundingClientRect()
            const railBox = document.getElementById("rail")!
            const railRect = railBox.getBoundingClientRect()
            const items = [...document.querySelectorAll("#journal .events > li")] as HTMLElement[]
            const first = items.findIndex(item => item.getBoundingClientRect().bottom > 0)
            return { tag: active.tagName + "#" + (active.id || active.className), top: box.top, bottom: box.bottom, height: window.innerHeight, scrollY: window.scrollY, first, firstTop: first < 0 ? 0 : items[first]!.getBoundingClientRect().top,
              railTop: railRect.top, railBottom: railRect.bottom, railScroll: railBox.scrollTop }
          })
          const before = await mark()
          if (rename !== null) inventory2.state.rows[0]!.title = rename
          open()
          if (rename !== null) await page.waitForFunction((long: string) => document.getElementById("h-session")?.textContent === "OpenCode title: " + long, rename)
          if (kind !== "deep") await page.waitForFunction(() => !document.getElementById("stats-body")!.hidden)
          else await page.waitForFunction(() => !!document.querySelector("#journal .detail:not([hidden]):not([aria-busy])"))
          await page.waitForTimeout(200)
          const after = await mark()
          await context.close()
          return { before, after }
        }
        const control = await run(null), changed = await run(title)
        const seen = (m: { top: number; bottom: number; height: number }) => Math.max(0, Math.min(m.bottom, m.height) - Math.max(m.top, 0))
        // "Displacement" is how far the control moved in the window across the reply. The title may add none to what the reply does by itself.
        const moved = (r: { before: { top: number }; after: { top: number } }) => Math.abs(r.after.top - r.before.top)
        const inRail = !rail || (changed.after.top >= changed.after.railTop - 1 && changed.after.bottom <= changed.after.railBottom + 1)
        check(tag + `${kind}: a late title keeps the focused ${what} in the window${rail ? " and in the rail" : ""}, the same control, as visible and as placed as the reply alone leaves it`,
          changed.after.tag === control.after.tag && seen(changed.after) >= seen(control.after) - 1 && seen(changed.after) > 0 && inRail &&
            // Placement: exact in the page. In the rail the exact place cannot always be restored, because the rail's own box grows with its content (up to the window's
            // height) and so leaves less to scroll than the title added: it must be fully visible in the rail, the rail must have scrolled and the page must not have moved.
            (rail ? changed.after.railScroll > control.after.railScroll && changed.after.scrollY === control.after.scrollY && seen(changed.after) >= changed.after.bottom - changed.after.top - 1
              : moved(changed) <= moved(control) + 2),
          JSON.stringify({ control: [control.before.top, control.after.top, control.after.bottom, control.after.scrollY, control.after.railScroll], changed: [changed.before.top, changed.after.top, changed.after.bottom, changed.after.scrollY, changed.after.railScroll], visiblePx: [seen(control.after), seen(changed.after)], firstEntryTop: [control.after.firstTop, changed.after.firstTop], height: changed.after.height }))
        if (kind === "deep") check(tag + "deep: the reading place (first visible entry and its offset) is unchanged by the title", changed.after.first === control.after.first && Math.abs(changed.after.firstTop - changed.before.firstTop) <= 2, JSON.stringify({ control: [control.after.first, control.after.firstTop], changed: [changed.after.first, changed.after.firstTop] }))
      }
    }
  } finally { await listener2?.close(); inventory2.dispose(); site2.close() }

  // ---- The desktop rail's geometry: a late title above the focused row, with the rail's real scrollport and the window both in play ----
  // The rail is sticky and scrolls on its own, but at the top of the page it starts below the header, so a box as tall as the window ends below the window.
  // What the reader sees of it is its intersection with the window: the focused row, its row cue and its painted focus ring must be inside that.
  const runRail = async (setup: { rows: any[]; facts: string[]; select: number; renamed: number; focusRow: number; scrolled?: boolean; enlarge?: "before" | "after"; grow?: "before" | "after" }, width: number, height: number, rename: string | null) => {
    const inv = nativeInventory(setup.rows.map(row => ({ ...row })))
    const st = witnessedJournal(inv, { familyQualified: true })
    for (const id of setup.facts) for (let i = 0; i < (id === "ses_h" ? 60 : 3); i++) st.record(id, "reviewer")
    const probe3 = createServer(); await new Promise<void>(r => probe3.listen(0, "127.0.0.1", r)); const port3 = (probe3.address() as { port: number }).port; await new Promise<void>(r => probe3.close(() => r()))
    const lst = await startDashboardListener(port3, { catalog: inv.catalog, journal: st.journal })
    const org = `http://127.0.0.1:${port3}`
    const context = await browser.newContext({ viewport: { width, height } })
    try {
      const page = await context.newPage()
      let open!: () => void
      const gate = new Promise<void>(r => { open = r })
      await page.route("**/catalog/session/statistics", async (request: any) => { await gate; await request.continue() })
      await page.goto(org + "/")
      await page.waitForFunction((n: number) => document.querySelectorAll("#sessions a").length === n, setup.rows.length)
      await page.click(`#sessions li:nth-child(${setup.select + 1}) a`)
      await page.waitForFunction(() => document.getElementById("view-session")!.hidden === false && document.querySelectorAll("#journal .events > li").length > 0)
      // Enlarged text and adjusted spacing, as a reader's own settings would (WCAG 1.4.4 and 1.4.12): every font size doubled, line height 1.5, letter spacing .12em, word
      // spacing .16em, set through the CSSOM (the page's policy refuses an injected style element) and kept up for elements the page adds later. The masthead then wraps and grows.
      const enlarge = () => page.evaluate(() => {
        const double = (node: Element) => { const own = getComputedStyle(node), parent = node.parentElement ? getComputedStyle(node.parentElement) : undefined
          if (!parent || own.fontSize !== parent.fontSize) (node as HTMLElement).style.fontSize = parseFloat(own.fontSize) * 2 + "px"
          ;(node as HTMLElement).style.lineHeight = "1.5" }
        document.documentElement.style.letterSpacing = ".12em"; document.documentElement.style.wordSpacing = ".16em"
        document.querySelectorAll("body *").forEach(double)
        // Spacing is adjusted too: the masthead's own padding and the gaps between its items double with its text, so it wraps and grows.
        const head = document.querySelector("header") as HTMLElement, hs = getComputedStyle(head)
        head.style.padding = parseFloat(hs.paddingTop) * 2 + "px " + parseFloat(hs.paddingLeft) * 2 + "px"; head.style.rowGap = parseFloat(hs.rowGap) * 2 + "px"; head.style.columnGap = parseFloat(hs.columnGap) * 2 + "px"
        new MutationObserver(records => { for (const record of records) record.addedNodes.forEach(added => { if (added instanceof Element) { double(added); added.querySelectorAll("*").forEach(double) } }) }).observe(document.body, { childList: true, subtree: true })
      })
      // A taller masthead by itself (it wraps or has more to show): its padding grows, the way a layout change would make it taller.
      const grow = () => page.evaluate(() => { (document.querySelector("header") as HTMLElement).style.padding = "60px 3%" })
      if (setup.enlarge === "before") await enlarge()
      if (setup.grow === "before") await grow()
      const entryLink = `#sessions li:nth-child(${setup.focusRow + 1}) a`
      if (setup.scrolled) await page.evaluate(() => { window.scrollTo(0, 2200) })
      await page.evaluate((sel: string) => (document.querySelector(sel) as HTMLElement).focus({ preventScroll: true }), entryLink)
      const mark = () => page.evaluate(() => {
        const a = document.activeElement as HTMLElement, r = a.getBoundingClientRect(), cs = getComputedStyle(a)
        const rail = document.getElementById("rail")!, rr = rail.getBoundingClientRect(), cue = a.querySelector(".cue")?.getBoundingClientRect()
        const items = [...document.querySelectorAll("#journal .events > li")] as HTMLElement[]
        const first = items.findIndex(item => item.getBoundingClientRect().bottom > 0)
        return { tag: a.tagName + "#" + (a.id || a.textContent!.slice(0, 20)), top: r.top, bottom: r.bottom, cueBottom: cue ? cue.bottom : r.bottom, ring: (parseFloat(cs.outlineOffset) || 0) + (parseFloat(cs.outlineWidth) || 0),
          lo: Math.max(0, rr.top), hi: Math.min(window.innerHeight, rr.bottom), railTop: rr.top, railBottom: rr.bottom, header: document.querySelector("header")!.getBoundingClientRect().height, scrollY: window.scrollY, railScroll: rail.scrollTop, railMax: rail.scrollHeight - rail.clientHeight, first, firstTop: first < 0 ? 0 : items[first]!.getBoundingClientRect().top }
      })
      if (setup.enlarge === "after") { await enlarge(); await page.waitForTimeout(250) }   // the masthead grows while the row has focus
      if (setup.grow === "after") { await grow(); await page.waitForTimeout(250) }
      const before = await mark()
      if (rename !== null) inv.state.rows[setup.renamed]!.title = rename
      open()
      if (rename !== null) await page.waitForFunction((long: string) => [...document.querySelectorAll("#sessions .name")].some(el => el.textContent === "OpenCode title: " + long), rename)
      await page.waitForFunction(() => !document.getElementById("stats-body")!.hidden)
      await page.waitForTimeout(250)
      return { before, after: await mark() }
    } finally { await context.close(); await lst?.close(); inv.dispose(); st.close() }
  }
  const fullyShown = (m: { top: number; bottom: number; cueBottom: number; ring: number; lo: number; hi: number }) => m.top - m.ring >= m.lo - 0.5 && Math.max(m.bottom, m.cueBottom) + m.ring <= m.hi + 0.5
  const W512 = "W".repeat(512)
  const railCases: Array<[string, Parameters<typeof runRail>[0]]> = [
    ["two rows, first selected and renamed", { rows: [{ id: "ses_h", title: "Short" }, { id: "ses_j", title: "Fix cache" }], facts: ["ses_h", "ses_j"], select: 0, renamed: 0, focusRow: 1 }],
    ["two rows, second selected, first seen as its child and renamed", { rows: [{ id: "ses_h", title: "Short", parentID: "ses_j" }, { id: "ses_j", title: "Fix cache" }], facts: ["ses_h", "ses_j"], select: 1, renamed: 0, focusRow: 1 }],
    ["five rows, first selected and renamed", { rows: [{ id: "ses_h", title: "Short" }, { id: "ses_a", title: "A" }, { id: "ses_b", title: "B" }, { id: "ses_c", title: "C" }, { id: "ses_d", title: "D" }], facts: ["ses_h", "ses_a"], select: 0, renamed: 0, focusRow: 1 }],
    ["two rows, Timeline scrolled to an entry", { rows: [{ id: "ses_h", title: "Short" }, { id: "ses_j", title: "Fix cache" }], facts: ["ses_h", "ses_j"], select: 0, renamed: 0, focusRow: 1, scrolled: true }],
  ]
  const twoRows = railCases[0]![1]
  const enlargedCases: Array<[string, Parameters<typeof runRail>[0], number, number]> = [
    ["two rows, text doubled and spacing adjusted before the page is read", { ...twoRows, enlarge: "before" }, 761, 1600],
    ["two rows, a masthead 120 px taller before the page is read", { ...twoRows, grow: "before" }, 761, 1600],
    ["two rows, a masthead 120 px taller before the page is read", { ...twoRows, grow: "before" }, 1280, 850],
    ["two rows, a masthead 120 px taller before the page is read", { ...twoRows, grow: "before" }, 1280, 700],
    ["two rows, the masthead grows 120 px while the row has focus", { ...twoRows, grow: "after" }, 1280, 850],
    ["two rows, the masthead grows 120 px while the row has focus", { ...twoRows, grow: "after" }, 761, 1600],
    ["five rows, a masthead 120 px taller before the page is read", { ...railCases[2]![1], grow: "before" }, 1280, 850],
    ["two rows with the Timeline scrolled, a masthead 120 px taller", { ...railCases[3]![1], grow: "before" }, 1280, 850],
  ]
  const sizes: Array<[number, number, string, Parameters<typeof runRail>[0]]> = [
    ...([[1280, 850], [1280, 700], [1280, 1000], [900, 850]] as const).flatMap(([w, h]) => railCases.map(([name, setup]) => [w, h, name, setup] as [number, number, string, Parameters<typeof runRail>[0]])),
    ...enlargedCases.map(([name, setup, w, h]) => [w, h, name, setup] as [number, number, string, Parameters<typeof runRail>[0]]),
  ]
  {
    for (const [width, height, name, setup] of sizes) {
      const control = await runRail(setup, width, height, null), changed = await runRail(setup, width, height, W512)
      const detail = JSON.stringify({ header: [control.after.header, changed.after.header], control: [control.after.top, control.after.bottom, control.after.hi, control.after.railScroll], changed: [changed.after.top, changed.after.bottom, changed.after.cueBottom, changed.after.ring, changed.after.lo, changed.after.hi, changed.after.railScroll, changed.after.railMax, changed.after.scrollY] })
      check(`[${width}x${height}] rail, ${name}: the focused row, its cue and its focus ring are fully inside the rail and the window, same control, and a page at its top does not scroll`,
        changed.after.tag === control.after.tag && fullyShown(control.after) && fullyShown(changed.after) && (setup.scrolled || changed.after.scrollY === control.after.scrollY), detail)
      if (setup.scrolled) check(`[${width}x${height}] rail, ${name}: the Timeline's first visible entry and its offset are unchanged`, changed.after.first === changed.before.first && Math.abs(changed.after.firstTop - changed.before.firstTop) <= 2, JSON.stringify({ before: [changed.before.first, changed.before.firstTop], after: [changed.after.first, changed.after.firstTop] }))
    }
  }
} finally { await browser.close(); await listener?.close(); inventory.dispose(); site.close() }
const failed = checks.filter(([, ok]) => !ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
process.exit(failed.length ? 1 : 0)
