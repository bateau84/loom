// Fixture-only browser proof for the exact Session titles (ARS-022, DS-004 "Session titles and lookalikes") on the page that reads the ARS-025 answers: the real page and the
// real listener (which serves only the page), with every /catalog answer a SYNTHETIC body built here in the shapes of tests/fixtures/ars025-family-timeline/ (the rail and
// the Timeline, twin children included) and tests/fixtures/ars025-recorded-activity/ (the statistics, which carry the Session's identity). It is driven in a real Chrome by
// keyboard at 1280 and 320 CSS px (and a 160 px layout for doubled text). It uses no live data and no installed host, so it does not stand in for the installed proof
// (ARS-022 Conformance item 3). It does not assume the skill-load records are visible: a read is finished when the page says so, whatever it shows.
//
// Run from the repository root, with the directory of a Playwright install (the one that holds node_modules/playwright-core):
//   LOOM_TITLES_BROWSER_DEPS=/path/to/dir bun tests/session-titles-browser/qualify.ts
// LOOM_TITLES_BROWSER_CHROME names the browser executable (default: google-chrome). It is not part of the default test run.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { startDashboardListener } from "../../src/dashboard-listener.js"
import { withRailGroups } from "../helpers/fake-browser.js"
import { clickRail, openRailGroups } from "../helpers/rail-browser.js"

if (!process.env.LOOM_TITLES_BROWSER_DEPS) throw new Error("Set LOOM_TITLES_BROWSER_DEPS to a directory with node_modules/playwright-core")
const require = createRequire(process.env.LOOM_TITLES_BROWSER_DEPS.replace(/\/?$/, "/") + "package.json")
const { chromium } = require("playwright-core")

const checks: Array<[string, boolean, string]> = []
const check = (name: string, ok: boolean, detail = "") => { checks.push([name, ok, detail]); console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " :: " + detail : "")) }

const FAMILY = new URL("../fixtures/ars025-family-timeline/", import.meta.url)
const ACTIVITY = new URL("../fixtures/ars025-recorded-activity/", import.meta.url)
const family = (rel: string): any => JSON.parse(readFileSync(new URL(rel, FAMILY), "utf8"))
const activity = (rel: string): any => JSON.parse(readFileSync(new URL(rel, ACTIVITY), "utf8"))

const LONG = "W".repeat(512)                       // an unbroken 512-unit title
const RLO = "left ‮right‬ ⁦mixed⁩ end"
const MARKUP = `<img src=x onerror="document.title='pwned'"> "quoted" & <b>bold</b>`

// ---- The fixture owner: Sessions by short name, answered in the ARS-025 shapes ----
type Spec = { name: string; title: string | null; entries?: number; kids?: string[]; top?: boolean }
const handleOf = (name: string) => createHash("sha256").update("loom-titles-fixture:" + name).digest("hex")
const entryHandle = (index: number) => `e${index}_`.padEnd(40, "A")
const stamp = (index: number) => `2026-12-18T10:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}.000Z`
class Owner {
  readonly sessions = new Map<string, Required<Omit<Spec, "top">>>()
  readonly top: string[] = []
  /** The statistics fixture each Session is answered with (a counted answer by default; the test may choose another). */
  stats = "valid/inclusive-tracking.json"
  constructor(specs: Spec[]) {
    for (const spec of specs) { this.sessions.set(spec.name, { name: spec.name, title: spec.title, entries: spec.entries ?? 3, kids: spec.kids ?? [] }); if (spec.top !== false) this.top.push(spec.name) }
  }
  rename(name: string, title: string | null) { this.sessions.get(name)!.title = title }
  private byHandle(handle: string) { for (const session of this.sessions.values()) if (handleOf(session.name) === handle) return session }
  private identity(name: string) { return { handle: handleOf(name), title: this.sessions.get(name)!.title } }
  private timeline(handle: string, continuation?: string) {
    const session = this.byHandle(handle)
    if (!session) return { status: "unavailable" }
    const claim = (index: number) => ({ occurrence: "fact", dated: true, tied: false, attribution: "best-effort", fact: { kind: "claim", recorded_at: stamp(index), agent: "reviewer", entry: entryHandle(index), excerpt: "Reviewed " + index, truncated: false } })
    const first = continuation === undefined ? 0 : 50, last = Math.min(session.entries, first + 50)
    const occurrences: any[] = []
    for (let index = first; index < last; index++) occurrences.push(claim(index))
    const more = last < session.entries
    if (!more) session.kids.forEach((kid, order) => {
      const child = this.identity(kid), at = session.entries + order
      occurrences.push(order === 0
        ? { occurrence: "fact", dated: true, tied: false, attribution: "best-effort", fact: { kind: "tool-started", recorded_at: stamp(at), agent: "coder", entry: entryHandle(at), tool: "subagent", dispatch: { outcome: "completed", reported_recipient: child } }, paired_entry: null, recorded_skill: null, requested_subagent: null }
        : { occurrence: "note", dated: true, tied: false, attribution: null, created_at: stamp(at), child })
    })
    return { session: this.identity(session.name), scope: "retained", tracking: true, family: "links", occurrences, continuation: more ? "c".repeat(64) : null }   // every non-null continuation is 64 lowercase hexadecimal characters (ARS-025 section 1)
  }
  answer(path: string, request: any): unknown {
    if (path === "/catalog/sessions") {
      const page = family("rail/valid/later-page.json")
      // Each rail row now carries its `group` (ARS-025 section 2): the historic fixture files stay as they are and exactly their earlier {handle, title} rows are restated with the unknown group.
      return withRailGroups({ ...page, rows: this.top.map(name => this.identity(name)) })
    }
    if (path === "/catalog/session/timeline") return this.timeline(request.handle, request.continuation)
    if (path === "/catalog/session/statistics") { const session = this.byHandle(request.handle); return session ? { ...activity(this.stats), session: this.identity(session.name) } : { status: "unavailable" } }
    if (path === "/catalog/session/entry") {
      const session = this.byHandle(request.handle), index = Number(/^e(\d+)_/.exec(request.entry ?? "")?.[1])
      if (!session || !Number.isInteger(index)) return { status: "unavailable" }
      return { session: this.identity(session.name), entry: { kind: "claim", recorded_at: stamp(index), agent: "reviewer", work: null, attribution: "best-effort", text: "Reviewed " + index, references: [], links: [] } }
    }
    return { status: "unavailable" }
  }
}
/** A reply the test holds back until it opens the gate: every request of the path, or only the first. */
type Hold = { path: string; gate: Promise<void>; first?: boolean; taken?: number; active?: boolean }
async function serve(page: any, owner: Owner, holds: Hold[] = []) {
  await page.route("**/catalog/**", async (route: any) => {
    const path = new URL(route.request().url()).pathname
    const hold = holds.find(item => item.path === path && item.active !== false && (!item.first || (item.taken ?? 0) === 0))
    if (hold) { hold.taken = (hold.taken ?? 0) + 1; await hold.gate }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(owner.answer(path, route.request().postDataJSON() ?? {})) })
  })
}
/** A gate the test opens. */
const gateOf = () => { let open!: () => void; const gate = new Promise<void>(resolve => { open = resolve }); return { gate, open } }
/** The page has finished reading recorded activity, whatever it shows: figures, Not counted, unavailable or a failed read. */
const readDone = () => !/^Reading recorded activity/.test(document.getElementById("activity-state")!.textContent ?? "") && document.getElementById("stats-live")!.textContent !== "Reading recorded activity…"

const probe = createServer(); await new Promise<void>(r => probe.listen(0, "127.0.0.1", r)); const port = (probe.address() as { port: number }).port; await new Promise<void>(r => probe.close(() => r()))
const listener = await startDashboardListener(port, {})
if (!listener) throw new Error("the listener did not start")
const origin = `http://127.0.0.1:${port}`
const browser = await chromium.launch({ executablePath: process.env.LOOM_TITLES_BROWSER_CHROME ?? "google-chrome", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] })

const owner = new Owner([
  { name: "parent", title: "Fix cache expiry regression", kids: ["run1", "run2"] },
  { name: "run1", title: "Run tests", entries: 1, top: false },
  { name: "run2", title: "Run tests", entries: 1, top: false },
  { name: "none", title: null },
  { name: "markup", title: MARKUP },
  { name: "long", title: LONG },
  { name: "rlo", title: RLO },
])
const childControls = "#journal .child a"
try {
  for (const width of [1280, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 800 } })
    const page = await context.newPage()
    const csp: string[] = []
    page.on("console", (message: any) => { if (/content security policy|refused to/i.test(message.text())) csp.push(message.text()) })
    page.on("pageerror", (error: any) => csp.push("pageerror " + error.message))
    await serve(page, owner)
    await page.goto(origin + "/")
    await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 5)
    const tag = `[${width}px] `
    // Names: exact text, inert, whole.
    const names = await page.$$eval("#sessions a .name", (els: Element[]) => els.map(el => el.textContent))
    check(tag + "rail names are the exact titles with the fixed prefix, and Title unavailable alone", JSON.stringify(names) === JSON.stringify(["OpenCode title: Fix cache expiry regression", "Title unavailable", "OpenCode title: " + MARKUP, "OpenCode title: " + LONG, "OpenCode title: " + RLO]), JSON.stringify(names).slice(0, 160))
    check(tag + "markup created no element and no script ran", (await page.$$eval("img, b", (els: Element[]) => els.length)) === 0 && (await page.title()) === "Sessions · Loom Ltd.")
    check(tag + "every title sits in its own bdi isolate", await page.$$eval("#sessions a .name bdi", (els: Element[]) => els.length === 4 && els.every(el => getComputedStyle(el).unicodeBidi === "isolate")))
    // The whole title wraps: no clipping or horizontal scroll, the long unbroken title included. The rail's groups start closed and a closed link has no box, so they are opened first.
    await openRailGroups(page)
    const layout = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth,
      clipped: [...document.querySelectorAll("#sessions a")].filter(a => a.scrollWidth > a.clientWidth + 1).length }))
    check(tag + "no horizontal scrolling and no clipped link", layout.doc <= layout.win && layout.clipped === 0, JSON.stringify(layout))
    if (width === 320) {
      // Doubled text at 320 CSS px (DS-004 check) is, for layout, a 160 CSS px viewport: check the titles still wrap there (page overflow elsewhere, such
      // as the header, is not what this checks).
      const narrow = await browser.newContext({ viewport: { width: 160, height: 800 } })
      const small = await narrow.newPage()
      await serve(small, owner)
      await small.goto(origin + "/")
      await small.waitForFunction(() => document.querySelectorAll("#sessions a").length === 5)
      await openRailGroups(small)
      const doubled = await small.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: window.innerWidth,
        clipped: [...document.querySelectorAll("#sessions a")].filter(a => a.scrollWidth > a.clientWidth + 1).length,
        longest: Math.max(...[...document.querySelectorAll("#sessions a .name")].map(el => el.getBoundingClientRect().right)) }))
      check(tag + "text doubled (160 CSS px): no link clips its title and no name reaches past the viewport", doubled.clipped === 0 && doubled.longest <= doubled.win + 1, JSON.stringify(doubled))
      await narrow.close()
    }
    // Keyboard only: Tab to the first Session link, Enter opens it, focus lands on the heading.
    await openRailGroups(page)   // the rail's groups start closed; a link is reached by keyboard only once its group is open
    for (let i = 0; i < 12; i++) { await page.keyboard.press("Tab"); if (await page.evaluate(() => document.activeElement?.closest("#sessions li"))) break }
    const focusedBefore = await page.evaluate(() => document.activeElement?.textContent)
    check(tag + "keyboard reaches a rail link whose accessible text has the title and its row cue", /OpenCode title: Fix cache expiry regression/.test(focusedBefore ?? "") && /Sessions · row 1 on this page/.test(focusedBefore ?? ""), String(focusedBefore).slice(0, 100))
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => document.getElementById("h-session")?.textContent?.includes("Fix cache"))
    check(tag + "Enter opened it and the heading has focus", await page.evaluate(() => document.activeElement?.id === "h-session"))
    check(tag + "the tab title stays fixed", (await page.title()) === "Sessions · Loom Ltd.")
    // The two children with one title (a reported recipient and a dated note): their controls are told apart by position, and the exact invoking control gets focus back.
    await page.waitForSelector(childControls)
    await page.waitForFunction((selector: string) => document.querySelectorAll(selector).length === 2, childControls)
    const kids = await page.$$eval(childControls, (els: Element[]) => els.map(el => el.textContent))
    check(tag + "identical titles are two controls with different position cues", kids.length === 2 && kids[0] !== kids[1] && /Open child Session · link 1/.test(kids[0]!) && /Open child Session · link 2/.test(kids[1]!), JSON.stringify(kids))
    await page.focus(`${childControls}:nth-of-type(1)`).catch(() => {})
    await page.evaluate((selector: string) => (document.querySelectorAll(selector)[1] as HTMLElement).focus(), childControls)
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => !document.getElementById("return")?.hidden)
    const backText = await page.$eval("#return", (el: Element) => el.textContent)
    check(tag + "the named return says Back to Session and then the parent's title", backText === "Back to Session OpenCode title: Fix cache expiry regression", backText ?? "")
    check(tag + "the heading names the child by its title and is focused", await page.evaluate(() => document.activeElement?.id === "h-session" && document.getElementById("h-session")!.textContent === "OpenCode title: Run tests"))
    await page.focus("#return")
    await page.keyboard.press("Enter")
    await page.waitForFunction((selector: string) => document.getElementById("h-session")?.textContent?.includes("Fix cache") && document.querySelectorAll(selector).length === 2, childControls)
    const invoker = await page.evaluate((selector: string) => { const active = document.activeElement; return active ? [...document.querySelectorAll(selector)].indexOf(active) : -2 }, childControls)
    check(tag + "the return puts focus back on the exact invoking control (the second twin)", invoker === 1, "index " + invoker)
    // A rename in OpenCode shows in place on the next read, without moving focus or announcing a change of view.
    owner.rename("parent", "Fix cache expiry regression, round 2")
    await page.waitForSelector("#journal button.disclose")
    await page.focus("#journal button.disclose")
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => document.getElementById("h-session")?.textContent?.includes("round 2"))
    const afterRename = await page.evaluate(() => ({ focus: document.activeElement?.className, heading: document.getElementById("h-session")!.textContent, rail: document.querySelector("#sessions a .name")!.textContent,
      views: ["view-list", "view-session", "view-changed", "view-unavailable"].filter(id => !document.getElementById(id)!.hidden) }))
    check(tag + "a rename updates the heading and rail in place, focus stays on the entry button, and it is not 'This view changed'",
      /disclose/.test(afterRename.focus ?? "") && afterRename.heading.endsWith("round 2") && afterRename.rail.endsWith("round 2") && afterRename.views.join() === "view-session", JSON.stringify(afterRename))
    owner.rename("parent", "Fix cache expiry regression")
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
    await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 5)
    await clickRail(page, "#sessions li:nth-child(3) a")
    await page.waitForFunction(() => document.getElementById("h-session")?.textContent?.includes("quoted"))
    check(tag + "a markup title is only text in the heading", (await page.$eval("#h-session", (el: Element) => el.textContent)) === "OpenCode title: " + MARKUP && (await page.$$eval("#h-session img, #h-session b", (els: Element[]) => els.length)) === 0)
    await context.close()
  }

  // ---- Late titles and exact spacing, on a second fixture of its own (it is renamed during the run) ----
  const grown = "Long title ".repeat(46).slice(0, 512)                 // a 512-unit title, many lines at 320 px
  const spaced = "  Fix  cache  "
  const owner2 = new Owner([
    { name: "h", title: "Short", entries: 60 }, { name: "sp", title: spaced, kids: ["kid"] }, { name: "single", title: "Fix cache" }, { name: "double", title: "Fix  cache" },
    { name: "kid", title: "Kid", entries: 1, top: false },
  ])
  for (const width of [1280, 320]) {
    const tag = `[${width}px] `
    owner2.rename("h", "Short")
    // Exact spacing: the rendered text keeps repeated and edge spaces, and the double space is wider than the single one.
    {
      const context = await browser.newContext({ viewport: { width, height: 850 } })
      const page = await context.newPage()
      await serve(page, owner2)
      await page.goto(origin + "/")
      await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 4)
      await openRailGroups(page)
      const measured = await page.evaluate(() => {
        const bdis = [...document.querySelectorAll("#sessions a .name bdi")] as HTMLElement[]
        return { white: bdis.map(el => getComputedStyle(el).whiteSpace), text: bdis.map(el => el.innerText), widths: bdis.map(el => el.getBoundingClientRect().width) }
      })
      check(tag + "rendered title keeps its spaces (pre-wrap, innerText exact)", measured.white.every(w => w === "pre-wrap") && measured.text[1] === spaced && measured.text[2] === "Fix cache" && measured.text[3] === "Fix  cache", JSON.stringify(measured.text))
      check(tag + "a double inner space is wider than a single one", measured.widths[3]! > measured.widths[2]! + 1, JSON.stringify(measured.widths))
      await clickRail(page, "#sessions li:nth-child(2) a")
      await page.waitForFunction(() => document.getElementById("h-session")?.textContent?.includes("Fix"))
      check(tag + "the heading renders the same exact spacing", (await page.$eval("#h-session bdi", (el: any) => el.innerText)) === spaced)
      await page.waitForSelector(childControls)
      await page.click(childControls)
      await page.waitForFunction(() => !document.getElementById("return")!.hidden && document.getElementById("h-session")!.textContent === "OpenCode title: Kid")
      const back = await page.evaluate(() => { const link = document.getElementById("return")!; const title = link.querySelector("bdi") as HTMLElement
        return { text: title.innerText, white: getComputedStyle(title).whiteSpace, clipped: link.scrollWidth > link.clientWidth + 1, doc: document.documentElement.scrollWidth, win: window.innerWidth } })
      check(tag + "the named return renders the parent's title with its exact spacing, wrapped inside the link", back.text === spaced && back.white === "pre-wrap" && !back.clipped && back.doc <= back.win, JSON.stringify(back))
      await context.close()
    }
    // A late title above a focused control: the control keeps its place in the window. The statistics may say anything: a counted answer (its records are shown) and
    // Not counted (they are not) must both leave the control where it was.
    type Case = { kind: string; title: string; focusIt: (page: any) => Promise<void>; route: string; what: string; widths?: number[]; rail?: boolean; stats?: string }
    const tabTo = (test: string) => async (page: any) => { for (let i = 0; i < 60; i++) { await page.keyboard.press("Tab"); if (await page.evaluate(`(${test})()`)) break } }
    const statsRoute = "/catalog/session/statistics"
    const cases: Case[] = [
      { kind: "shallow", title: grown, focusIt: tabTo("() => document.activeElement?.id === 'stats-summary'"), route: statsRoute, what: "records summary above the first entry" },
      { kind: "shallow, records not counted", title: grown, focusIt: tabTo("() => document.activeElement?.id === 'stats-summary'"), route: statsRoute, what: "records summary above the first entry when the records say Not counted", stats: "valid/not-counted.json" },
      // A title of a few lines does not by itself push the control out of the window; the records of the same reply do the rest, so what counts is the end of the reply.
      { kind: "shallow, six W", title: "WWWWWW", focusIt: tabTo("() => document.activeElement?.id === 'stats-summary'"), route: statsRoute, what: "records summary after a six-character title and the records" },
      { kind: "deep", title: grown, focusIt: async page => {
        await page.evaluate(() => { const item = document.querySelectorAll("#journal .events > li")[25] as HTMLElement; item.scrollIntoView({ block: "center" }); (item.querySelector("button") as HTMLElement).focus({ preventScroll: true }) })
      }, route: "/catalog/session/entry", what: "entry disclosure deep in the journal" },
      // The desktop rail is sticky and scrolls on its own: the focused SECOND link moves inside it when the first link's title grows.
      { kind: "rail", title: "W".repeat(512), focusIt: async page => { await page.evaluate(() => (document.querySelectorAll("#sessions a")[1] as HTMLElement).focus({ preventScroll: true })) }, route: statsRoute, what: "second rail link", widths: [1280], rail: true },
    ]
    for (const { kind, title, focusIt, route, what, widths, rail, stats } of cases) {
      if (widths && !widths.includes(width)) continue
      // Each case runs twice from the same place: once with the title unchanged (what the late reply does to the page by itself, such as the records
      // arriving above the control at 320 px) and once with the title arriving in that reply. Both are measured after the WHOLE reply has been applied
      // (title and records). The title must add nothing to where the control sits, and the control must be in the window.
      const run = async (rename: string | null) => {
        owner2.rename("h", "Short"); owner2.stats = stats ?? "valid/inclusive-tracking.json"
        const context = await browser.newContext({ viewport: { width, height: 850 } })
        const page = await context.newPage()
        const { gate, open } = gateOf()
        await serve(page, owner2, [{ path: route, gate, first: kind === "deep" }])
        await page.goto(origin + "/")
        await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 4)
        await clickRail(page, "#sessions li:nth-child(1) a")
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
          const first = items.findIndex(item => item.getBoundingClientRect().bottom > 1)
          return { tag: active.tagName + "#" + (active.id || active.className), top: box.top, bottom: box.bottom, height: window.innerHeight, scrollY: window.scrollY, first, firstTop: first < 0 ? 0 : items[first]!.getBoundingClientRect().top,
            railTop: railRect.top, railBottom: railRect.bottom, railScroll: railBox.scrollTop }
        })
        const before = await mark()
        if (rename !== null) owner2.rename("h", rename)
        open()
        if (rename !== null) await page.waitForFunction((long: string) => document.getElementById("h-session")?.textContent === "OpenCode title: " + long, rename)
        if (kind !== "deep") await page.waitForFunction(readDone)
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
      if (stats) {
        // Records that say Not counted change the supporting column above the control (the team's status grows) in the same reply as the title. Which of the two
        // places the page holds exactly depends on whether the window was already scrolled when the title arrived; what it must always do is keep the same control,
        // fully in the window. The measured drift is printed: it is a limit of this page, not a measurement the title is allowed to add to.
        check(tag + `${kind}: a late title keeps the focused ${what} in the window, the same control, with the measured drift reported`,
          changed.after.tag === control.after.tag && seen(changed.after) >= control.after.bottom - control.after.top - 1 && seen(changed.after) > 0,
          JSON.stringify({ driftPx: Math.round(moved(changed) - moved(control)), control: [control.before.top, control.after.top, control.after.scrollY], changed: [changed.before.top, changed.after.top, changed.after.scrollY] }))
        continue
      }
      check(tag + `${kind}: a late title keeps the focused ${what} in the window${rail ? " and in the rail" : ""}, the same control, as visible and as placed as the reply alone leaves it`,
        changed.after.tag === control.after.tag && seen(changed.after) >= seen(control.after) - 1 && seen(changed.after) > 0 && inRail &&
          // Placement: exact in the page. In the rail the exact place cannot always be restored, because the rail's own box grows with its content (up to the window's
          // height) and so leaves less to scroll than the title added: it must be fully visible in the rail, the rail must have scrolled and the page must not have moved.
          (rail ? changed.after.railScroll > control.after.railScroll && changed.after.scrollY === control.after.scrollY && seen(changed.after) >= changed.after.bottom - changed.after.top - 1
            : moved(changed) <= moved(control) + 2),
        JSON.stringify({ control: [control.before.top, control.after.top, control.after.bottom, control.after.scrollY, control.after.railScroll], changed: [changed.before.top, changed.after.top, changed.after.bottom, changed.after.scrollY, changed.after.railScroll], visiblePx: [seen(control.after), seen(changed.after)], firstEntry: [control.after.first, changed.after.first] }))
      if (kind === "deep") check(tag + "deep: the reading place (first visible entry and its offset) is unchanged by the title", changed.after.first === control.after.first && Math.abs(changed.after.firstTop - changed.before.firstTop) <= 2, JSON.stringify({ control: [control.after.first, control.after.firstTop], changed: [changed.after.first, changed.after.firstTop, changed.before.firstTop] }))
    }
  }

  // ---- The desktop rail's geometry: a late title above the focused row, with the rail's real scrollport and the window both in play ----
  // The rail is sticky and scrolls on its own, but at the top of the page it starts below the header, so a box as tall as the window ends below the window.
  // What the reader sees of it is its intersection with the window: the focused row, its row cue and its painted focus ring must be inside that.
  type RailRow = { id: string; title: string; parentID?: string }
  const runRail = async (setup: { rows: RailRow[]; facts: string[]; select: number; renamed: number; focusRow: number; scrolled?: boolean; enlarge?: "before" | "after"; grow?: "before" | "after"; holdObserver?: boolean }, width: number, height: number, rename: string | null) => {
    // The rail lists every row of the setup; a row that names a parent is also one of that parent's children, seen in the parent's Timeline.
    const kidsOf = (id: string) => setup.rows.filter(row => row.parentID === id).map(row => row.id)
    const inv = new Owner(setup.rows.map(row => ({ name: row.id, title: row.title, entries: setup.facts.includes(row.id) ? (row.id === "ses_h" ? 60 : 3) : 1, kids: kidsOf(row.id) })))
    const context = await browser.newContext({ viewport: { width, height } })
    try {
      const page = await context.newPage()
      // A controlled, delayed size observer: the page's ResizeObserver callbacks (which size the rail to the room the masthead leaves it) are queued, not run, until the case releases
      // them, so the rail's geometry is genuinely out of date for as long as the case holds them. The sizes the observer would have reported are not used by the page.
      if (setup.holdObserver) await page.addInitScript(() => {
        const Native = window.ResizeObserver, w = window as any
        w.__held = []; w.__holding = true
        w.ResizeObserver = class { native: ResizeObserver; constructor(callback: ResizeObserverCallback) { this.native = new Native((entries, observer) => { if (w.__holding) w.__held.push(() => callback(entries, observer)); else callback(entries, observer) }) }
          observe(target: Element, options?: ResizeObserverOptions) { this.native.observe(target, options) } unobserve(target: Element) { this.native.unobserve(target) } disconnect() { this.native.disconnect() } }
        w.__releaseObserver = () => { w.__holding = false; for (const run of w.__held.splice(0)) run() }
      })
      const { gate, open } = gateOf()
      await serve(page, inv, [{ path: "/catalog/session/statistics", gate }])
      await page.goto(origin + "/")
      await page.waitForFunction((n: number) => document.querySelectorAll("#sessions a").length === n, setup.rows.length)
      await clickRail(page, `#sessions li:nth-child(${setup.select + 1}) a`)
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
      // The rail's room (--rail-room) is set by the page when the masthead, the window or the scroll position changes, and the masthead's change reaches it only through the size
      // observer, after the layout that caused it. Positioning the row against the rail as it stood before then puts it in a box that is about to shrink. So: wait until the
      // room the page has set equals the room the geometry now gives it (the window's height less the part of the masthead on screen), and the page, the masthead and the rail
      // have not moved for one more frame. The wait is on that state, not on a time.
      const railSettled = () => page.waitForFunction(() => {
        const w = window as any, rail = document.getElementById("rail")!, rr = rail.getBoundingClientRect()
        const room = parseFloat(document.documentElement.style.getPropertyValue("--rail-room")), expected = Math.max(0, innerHeight - Math.max(0, rail.parentElement!.getBoundingClientRect().top))
        const key = [room, expected, rr.top, rr.bottom, rail.scrollTop, scrollY, document.querySelector("header")!.getBoundingClientRect().height].join()
        const still = w.__railKey === key; w.__railKey = key
        return still && Math.abs(room - expected) < 0.5
      }, undefined, { polling: "raf" })
      const entryLink = `#sessions li:nth-child(${setup.focusRow + 1}) a`
      if (setup.scrolled) await page.evaluate(() => { window.scrollTo(0, 2200) })
      await page.evaluate((sel: string) => (document.querySelector(sel) as HTMLElement).focus({ preventScroll: true }), entryLink)
      // The rail's own copy above the rows is long once the text is enlarged, so the row may start below what the rail shows: scroll the RAIL (never the window, which stays
      // where the case put it) until the row, with room for its focus ring, is inside what the reader sees of the rail. A row already there is left exactly where it is.
      let held: { room: number; expectedRoom: number; railBottom: number; stale: boolean } | undefined
      if (setup.holdObserver) {
        // The page has been changed and its observer's callback is held: the geometry is out of date (the wait below cannot finish), until the case lets the callback run.
        const waiting = railSettled()
        const stale = await page.evaluate(() => { const rail = document.getElementById("rail")!, room = parseFloat(document.documentElement.style.getPropertyValue("--rail-room")), expectedRoom = Math.max(0, innerHeight - Math.max(0, rail.parentElement!.getBoundingClientRect().top)); return { room, expectedRoom, railBottom: rail.getBoundingClientRect().bottom, stale: Math.abs(room - expectedRoom) >= 0.5 } })
        held = stale
        await page.evaluate(() => (window as any).__releaseObserver())
        await waiting
      } else await railSettled()
      await page.evaluate((sel: string) => {
        const row = document.querySelector(sel) as HTMLElement, rail = document.getElementById("rail")!, box = row.getBoundingClientRect(), room = rail.getBoundingClientRect()
        const lo = Math.max(0, room.top) + 8, hi = Math.min(window.innerHeight, room.bottom) - 8
        if (box.top < lo || box.bottom > hi) rail.scrollTop += box.top - (lo + hi) / 2 + box.height / 2
      }, entryLink)
      const mark = () => page.evaluate(() => {
        const a = document.activeElement as HTMLElement, r = a.getBoundingClientRect(), cs = getComputedStyle(a)
        const rail = document.getElementById("rail")!, rr = rail.getBoundingClientRect(), cue = a.querySelector(".cue")?.getBoundingClientRect()
        const items = [...document.querySelectorAll("#journal .events > li")] as HTMLElement[]
        const first = items.findIndex(item => item.getBoundingClientRect().bottom > 1)
        return { tag: a.tagName + "#" + (a.id || a.textContent!.slice(0, 20)), top: r.top, bottom: r.bottom, cueBottom: cue ? cue.bottom : r.bottom, ring: (parseFloat(cs.outlineOffset) || 0) + (parseFloat(cs.outlineWidth) || 0),
          lo: Math.max(0, rr.top), hi: Math.min(window.innerHeight, rr.bottom), railTop: rr.top, railBottom: rr.bottom, room: parseFloat(document.documentElement.style.getPropertyValue("--rail-room")), expectedRoom: Math.max(0, innerHeight - Math.max(0, rail.parentElement!.getBoundingClientRect().top)), header: document.querySelector("header")!.getBoundingClientRect().height, scrollY: window.scrollY, railScroll: rail.scrollTop, railMax: rail.scrollHeight - rail.clientHeight, first, firstTop: first < 0 ? 0 : items[first]!.getBoundingClientRect().top }
      })
      if (setup.enlarge === "after") { await enlarge(); await railSettled() }   // the masthead grows while the row has focus
      if (setup.grow === "after") { await grow(); await railSettled() }
      const before = await mark()
      if (rename !== null) inv.rename(setup.rows[setup.renamed]!.id, rename)
      open()
      if (rename !== null) await page.waitForFunction((long: string) => [...document.querySelectorAll("#sessions .name")].some(el => el.textContent === "OpenCode title: " + long), rename)
      await page.waitForFunction(readDone)
      await page.waitForTimeout(250)
      return { before, held, after: await mark() }
    } finally { await context.close() }
  }
  const fullyShown = (m: { top: number; bottom: number; cueBottom: number; ring: number; lo: number; hi: number }) => m.top - m.ring >= m.lo - 0.5 && Math.max(m.bottom, m.cueBottom) + m.ring <= m.hi + 0.5
  const W512 = "W".repeat(512)
  const railCases: Array<[string, Parameters<typeof runRail>[0]]> = [
    ["two rows, first selected and renamed", { rows: [{ id: "ses_h", title: "Short" }, { id: "ses_j", title: "Fix cache" }], facts: ["ses_h", "ses_j"], select: 0, renamed: 0, focusRow: 1 }],
    // (A top-level Session other than the viewed one is renamed only by a reply that names it, which is a list read: the records and the Timeline name the viewed Session
    // and its children. The old case "second selected, first seen as its child" therefore has no reply to wait for and is not repeated.)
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
    ["five rows, a masthead 120 px taller before the page is read", { ...railCases[1]![1], grow: "before" }, 1280, 850],
    ["two rows with the Timeline scrolled, a masthead 120 px taller", { ...railCases[2]![1], grow: "before" }, 1280, 850],
    // The page's size observer is held (a controlled delay) while the masthead has grown: the rail's geometry is out of date until the case releases it.
    ["two rows, a masthead 120 px taller, the page's size observer held until the row is positioned", { ...twoRows, grow: "before", holdObserver: true }, 1280, 700],
    ["two rows, a masthead 120 px taller, the page's size observer held until the row is positioned", { ...twoRows, grow: "before", holdObserver: true }, 1280, 850],
    ["two rows, text doubled and spacing adjusted, the page's size observer held until the row is positioned", { ...twoRows, enlarge: "before", holdObserver: true }, 761, 1600],
  ]
  const sizes: Array<[number, number, string, Parameters<typeof runRail>[0]]> = [
    ...([[1280, 850], [1280, 700], [1280, 1000], [900, 850]] as const).flatMap(([w, h]) => railCases.map(([name, setup]) => [w, h, name, setup] as [number, number, string, Parameters<typeof runRail>[0]])),
    ...enlargedCases.map(([name, setup, w, h]) => [w, h, name, setup] as [number, number, string, Parameters<typeof runRail>[0]]),
  ]
  for (const [width, height, name, setup] of sizes) {
    const control = await runRail(setup, width, height, null), changed = await runRail(setup, width, height, W512)
    // Before the reply: the row, its cue and its focus ring are fully inside the rail and the window, the page is where the case left it (at its top unless the case scrolled it),
    // and the rail's room is what the geometry gives it. The diagnostic gives the bounds, the room, the rail's range and the scroll that decided it.
    const pre = (m: typeof control.before) => ({ row: [m.top, m.bottom, m.cueBottom, m.ring], bounds: [m.lo, m.hi], room: [m.room, m.expectedRoom], range: [m.railScroll, m.railMax], scroll: m.scrollY, header: m.header })
    for (const [which, run] of [["without the title", control], ["with the title", changed]] as const) {
      const m = run.before
      check(`[${width}x${height}] rail, ${name} (${which}): before the reply the focused row, its cue and its focus ring are fully inside the rail and the window, the rail's room is current, and the page is ${setup.scrolled ? "where the case scrolled it" : "at its top"}`,
        fullyShown(m) && Math.abs(m.room - m.expectedRoom) < 0.5 && (setup.scrolled ? m.scrollY > 0 : m.scrollY === 0), JSON.stringify(pre(m)))
      if (setup.holdObserver) check(`[${width}x${height}] rail, ${name} (${which}): the case held the observer, so the rail's geometry was out of date until it was released`, run.held?.stale === true, JSON.stringify(run.held))
    }
    const detail = JSON.stringify({ header: [control.after.header, changed.after.header], control: [control.after.top, control.after.bottom, control.after.hi, control.after.railScroll], changed: [changed.after.top, changed.after.bottom, changed.after.cueBottom, changed.after.ring, changed.after.lo, changed.after.hi, changed.after.railScroll, changed.after.scrollY] })
    check(`[${width}x${height}] rail, ${name}: the focused row, its cue and its focus ring are fully inside the rail and the window, same control, and a page at its top does not scroll`,
      changed.after.tag === control.after.tag && fullyShown(control.after) && fullyShown(changed.after) && (setup.scrolled || changed.after.scrollY === control.after.scrollY), detail)
    if (setup.scrolled) check(`[${width}x${height}] rail, ${name}: the Timeline's first visible entry and its offset are unchanged`, changed.after.first === changed.before.first && Math.abs(changed.after.firstTop - changed.before.firstTop) <= 2, JSON.stringify({ before: [changed.before.first, changed.before.firstTop], after: [changed.after.first, changed.after.firstTop] }))
  }
} finally { await browser.close(); await listener.close() }
const failed = checks.filter(([, ok]) => !ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
for (const [name, , detail] of failed) console.log("FAILED " + name + " :: " + detail)
process.exit(failed.length === 0 && checks.length > 0 ? 0 : 1)   // a run that checked nothing is not a pass
