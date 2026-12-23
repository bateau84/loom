// Real-browser proof for the roots rail of ARS-025 section 2 (ARD-022 milestone 1) and DS-004 "Directory disclosures", "Root order and refresh" and "First milestone", on the real
// page and the real listener, in a real Chrome driven by keyboard at 1280 and 320 CSS px (and a 160 px layout for doubled text). Each group is named by its own directory
// (BR-010 at 450a3c77; ARS-025 section 2 "Labels"; DS-004 draft 88ce2398); part D proves that display apart. Parts:
//   A. a SYNTHETIC owner: every /catalog answer is a closed body built here (the rail groups, the Timeline), served through the browser's request interception;
//   D. the directory display on the synthetic owner: shortening, parent context, hover, keyboard, Escape and touch disclosures, the description, text-safety, narrow and doubled
//      text, in-place resizing, paging continuity and the absence of any path outside the group display (the Timeline route is served the same way);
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
const PATHS = ["/home/ada/src/atlas", "/home/ada/src/beacon", "/home/ada/src/cairn"]
const dir = (n: number, path: string = PATHS[n]!) => ({ kind: "directory", token: TOKENS[n]!, path })
/** A heading is its path whole or its last folder (this part's paths are short enough that the full one is a substring), never anything else. */
const ownLabel = (text: string | null, path: string) => text === path || text === path.slice(path.lastIndexOf("/") + 1)
const labelsOf = (texts: Array<string | null>, paths: string[]) => texts.length === paths.length + 1 && paths.every((path, i) => ownLabel(texts[i]!, path)) && texts.at(-1) === "Unknown working directory"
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
    check(tag + "sections in first-occurrence order, each named by its own directory, the Unknown section last as its first row is", labelsOf(await buttonsText(page), [PATHS[0]!, PATHS[1]!]), JSON.stringify(await buttonsText(page)))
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
    check(tag + "Tab skips a closed list and lands on the next group button", (await focused(page))?.button === true && /beacon/.test((await focused(page))?.text ?? ""), JSON.stringify(await focused(page)))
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
    check(tag + "a closed group holding the current Session says so in its accessible name", /button "(\/home\/ada\/src\/)?beacon Contains current Session"/.test(aria), aria.slice(0, 300))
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
    check(tag + "Refresh Sessions keeps focus on its button and the same headings", (await focused(page))?.id === "rail-refresh" && labelsOf(await buttonsText(page), [PATHS[0]!, PATHS[1]!]))
    await page.click("#next")
    await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 2)
    const turned = await buttonsText(page)
    check(tag + "a page turn: the new group C and A are each named by their own directory, and focus is on the first directory button", turned.length === 2 && ownLabel(turned[0]!, PATHS[2]!) && ownLabel(turned[1]!, PATHS[0]!) && (await focused(page))?.button === true, JSON.stringify(turned))
    // No token anywhere the page keeps anything.
    const kept = await page.evaluate(async () => JSON.stringify({ html: document.documentElement.outerHTML, href: location.href, state: history.state, title: document.title, local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie, caches: await caches.keys(), idb: (await indexedDB.databases()).length }))
    check(tag + "no token in the DOM, address, history.state, title, storage, cookies, caches or IndexedDB", TOKENS.every(token => !kept.includes(token)))
    const placed = await page.evaluate(async () => JSON.stringify({ href: location.href, state: history.state, title: document.title, local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie, caches: await caches.keys(), idb: (await indexedDB.databases()).length,
      attributes: [...document.querySelectorAll("*")].flatMap(node => [...node.attributes].map(attribute => attribute.name + "=" + attribute.value)) }))
    check(tag + "no directory in the address, history.state, title, storage, cookies, caches, IndexedDB or any attribute value", !/\/home\/ada|atlas|beacon|cairn/.test(placed), placed.slice(0, 200))
    check(tag + "no token in any console message or page error, and no Content Security Policy violation", problems.every(text => TOKENS.every(token => !text.includes(token)) && !/content security policy|refused to|\/home\/ada/i.test(text)), problems.join(" | ").slice(0, 200))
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

  // ---- Part D: the directory display (BR-010 at 450a3c77; ARS-025 section 2 "Labels"; DS-004 draft 88ce2398 "Directory disclosures") ----
  {
    const CLIENT = "/home/ada/src/portal/client/main", SERVER = "/home/ada/src/portal/server/main", SHORT = "/srv/api", WORDY = "/home/ada/src/portal"
    const LONE = "/home/ada/projects/quarterly-reports/long/deep/tree/analysis", LONGNAME = "/home/ada/" + "x".repeat(90)
    const EVIL = "/work/<b>x</b> & \"q\" 'z'/ spaced  twice/" + String.fromCharCode(0x202e) + "evil" + String.fromCharCode(7) + "x"
    const EVIL_SHOWN = "\\u202Eevil\\u0007x"
    const group = (c: string, path: string) => ({ kind: "directory", token: hex(c), path })
    const DROWS = [row(1, group("a", CLIENT), "Client one"), row(2, group("b", SERVER), "Server one"), row(3, group("c", SHORT), "Short"), row(4, group("d", LONE), "Lone"), row(5, { kind: "unknown" }, "Unknown one"),
      row(6, group("e", EVIL), "Evil"), row(7, group("f", WORDY), "Portal"), row(9, group("0", LONGNAME), "Unbroken")]
    const PAGE_TWO = [row(8, group("b", SERVER), "Server two")]
    const FRAGMENTS = ["/home/ada", "portal", "quarterly", "xxxxxxxx", "/srv/api", "onerror", "<b>", "twice"]
    const serveDirectories = async (page: any, sentBodies?: string[]) => {
      await page.route("**/catalog/**", async (route: any) => {
        const path = new URL(route.request().url()).pathname
        const request = route.request().postDataJSON() ?? {}
        sentBodies?.push(route.request().postData() ?? "")
        const body = path === "/catalog/sessions"
          ? (request.continuation === undefined ? { status: "ok", rows: DROWS, continuation: hex("e"), coverage: "more-available", empty: false } : { status: "ok", rows: PAGE_TWO, continuation: null, coverage: "end-reached", empty: false })
          : path === "/catalog/session/timeline" ? timelineOf(request.handle)
          : path === "/catalog/session/actions" ? { session: { handle: request.handle }, tracking: false, actions: [], continuation: null } : null
        await route.fulfill(body === null ? { status: 404, contentType: "application/json", body: "{}" } : { status: 200, contentType: "application/json", body: JSON.stringify(body) })
      })
      await page.route("**/dashboard/status", (route: any) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(STATUS) }))
    }
    const line = (page: any, index: number) => page.evaluate((at: number) => {
      const head = document.querySelectorAll("#sessions h2")[at]!, node = head.querySelector(".path") as HTMLElement | null, button = head.querySelector("button")!.getBoundingClientRect()
      if (!node) return null
      const box = node.getBoundingClientRect(), style = getComputedStyle(node)
      return { shown: style.display !== "none" && box.width > 0 && box.height > 0, peek: node.classList.contains("peek"), text: node.textContent, left: box.left, right: box.right, top: box.top, bottom: box.bottom, btnTop: button.top, btnBottom: button.bottom, btnLeft: button.left, btnRight: button.right,
        id: node.id, describedBy: head.querySelector("button")!.getAttribute("aria-describedby"), hiddenFromReading: node.getAttribute("aria-hidden") }
    }, index)
    const stateOf = (page: any) => page.evaluate(() => ({ expanded: [...document.querySelectorAll("#sessions h2 button")].map(button => button.getAttribute("aria-expanded")), active: (document.activeElement as HTMLElement | null)?.closest("#sessions h2") ? [...document.querySelectorAll("#sessions h2")].indexOf(document.activeElement!.closest("h2")!) : -1,
      current: document.querySelectorAll("#sessions a[aria-current]").length, href: location.href, history: history.length }))
    const railEdges = (page: any) => page.$eval(".rail", (el: Element) => { const box = el.getBoundingClientRect(); return { left: box.left, right: box.right } })
    const holders = (page: any, fragments: string[]) => page.evaluate((needles: string[]) => {
      const out: string[] = []
      for (const node of document.querySelectorAll("*")) {
        if (node.tagName === "SCRIPT" || node.tagName === "STYLE") continue   // the page's own code and rules are not content
        for (const child of node.childNodes) if (child.nodeType === 3 && needles.some(needle => (child.textContent ?? "").includes(needle))) out.push(node.tagName.toLowerCase() + "<" + (node.parentElement?.className ?? "") + ">")
        for (const attribute of node.attributes) if (needles.some(needle => attribute.value.includes(needle))) out.push("attribute " + attribute.name)
      }
      return out
    }, fragments)

    // -- mouse and keyboard at desktop width --
    {
      const tag = "[D 1280px] "
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
      const page = await context.newPage()
      const problems: string[] = [], bodies: string[] = []
      page.on("console", (message: any) => problems.push("console " + message.text()))
      page.on("pageerror", (error: any) => problems.push("pageerror " + error.message))
      await serveDirectories(page, bodies)
      await page.goto(origin + "/")
      await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 8)
      const texts = await buttonsText(page)
      check(tag + "a long path shows its last folder, two alike endings take their parent folder, an unbroken name is shown whole and wraps, the Unknown group is fixed words, a hostile name is visible escapes",
        texts[0] === "client/main" && texts[1] === "server/main" && ownLabel(texts[2], SHORT) && texts[3] === "analysis" && texts[4] === "Unknown working directory" && texts[5] === EVIL_SHOWN && ownLabel(texts[6], WORDY) && texts[7] === "x".repeat(90), JSON.stringify(texts))
      // The accessible tree: the heading is the button's name; the whole path is its description, apart from name, state and cue. A whole heading and the Unknown group have no description.
      const cdp = await context.newCDPSession(page)
      await cdp.send("Accessibility.enable")
      const tree = (await cdp.send("Accessibility.getFullAXTree")).nodes as any[]
      const ax = (name: string) => tree.find(node => node.role?.value === "button" && node.name?.value === name)
      check(tag + "the heading button's accessible description is the whole path, its name is the heading only, and it states it is collapsed", ax("client/main")?.description?.value === CLIENT && ax("server/main")?.description?.value === SERVER && ax("analysis")?.description?.value === LONE
        && ax("client/main")?.properties?.some((p: any) => p.name === "expanded" && p.value?.value === false), JSON.stringify(["client/main", "server/main", "analysis"].map(name => ax(name)?.description?.value ?? null)))
      check(tag + "the Unknown group's button has no description; a heading that is whole has none either", !ax("Unknown working directory")?.description?.value && (texts[2] !== SHORT || !ax(SHORT)?.description?.value))
      const describedAt = await line(page, 0)
      check(tag + "the description names a page-made ID whose element holds exactly the path, is hidden from reading and is not shown until hover, focus or opening", describedAt?.describedBy === describedAt?.id && /^rail-path-\d+$/.test(describedAt?.id ?? "") && describedAt?.text === CLIENT && describedAt?.hiddenFromReading === "true" && describedAt?.shown === false)
      // Pointer.
      const first = await page.locator("#sessions h2 button").first().boundingBox()
      const before = await stateOf(page)
      await page.mouse.move(first.x + 20, first.y + first.height / 2)
      const hovered = await line(page, 0), edges = await railEdges(page), afterHover = await stateOf(page)
      check(tag + "hover shows the whole path beside the closed heading, below it and inside the rail, without opening the group, moving focus, selecting a Session or changing the address",
        hovered?.shown === true && hovered.peek && hovered.text === CLIENT && hovered.top >= hovered.btnBottom - 1 && hovered.left >= edges.left - 1 && hovered.right <= edges.right + 1 && afterHover.expanded[0] === "false" && afterHover.active === before.active && afterHover.current === 0 && afterHover.href === before.href && afterHover.history === before.history, JSON.stringify(hovered))
      await page.mouse.move(hovered!.left + 8, (hovered!.top + hovered!.bottom) / 2)
      check(tag + "the pointer can move onto the preview and it stays", (await line(page, 0))?.shown === true)
      await page.mouse.move(900, 600)
      check(tag + "it goes when the pointer leaves", (await line(page, 0))?.shown === false)
      // Keyboard.
      await page.focus("#rail-refresh")
      await page.keyboard.press("Tab")
      const focusedFirst = await line(page, 0)
      check(tag + "keyboard focus shows it too, focus stays on the button and nothing opens or is selected", focusedFirst?.shown === true && focusedFirst.peek && focusedFirst.text === CLIENT && (await stateOf(page)).active === 0 && (await stateOf(page)).expanded[0] === "false" && (await stateOf(page)).current === 0)
      const ring = await page.$eval("#sessions h2 button", (button: Element) => { const style = getComputedStyle(button); return { outline: style.outlineStyle, width: parseFloat(style.outlineWidth) } })
      check(tag + "the focus ring is visible and the preview does not cover the focused button", ring.outline !== "none" && ring.width >= 2 && focusedFirst!.top >= focusedFirst!.btnBottom - 1 && !(focusedFirst!.bottom < focusedFirst!.btnBottom && focusedFirst!.top < focusedFirst!.btnBottom), JSON.stringify(ring))
      await page.keyboard.press("Escape")
      check(tag + "Escape dismisses it without moving focus", (await line(page, 0))?.shown === false && (await stateOf(page)).active === 0)
      await page.mouse.move(first.x + 20, first.y + first.height / 2)
      check(tag + "it stays dismissed while hover and focus are still there", (await line(page, 0))?.shown === false)
      await page.mouse.move(900, 600)
      await page.keyboard.press("Tab")
      const second = await line(page, 1)
      check(tag + "Tab goes to the next heading (the preview is no Tab stop) and shows that group's own path; the first no longer shows", (await stateOf(page)).active === 1 && second?.shown === true && second.text === SERVER && (await line(page, 0))?.shown === false)
      await page.keyboard.press("Shift+Tab")
      check(tag + "after both left, coming back shows it again", (await line(page, 0))?.shown === true)
      // Opening: the path once, inline, before the links, instead of the preview.
      await page.keyboard.press("Enter")
      const opened = await line(page, 0)
      const firstLink = await page.$eval("#sessions h2:nth-of-type(1) + ul a", (a: Element) => a.getBoundingClientRect().top)
      const visibleCopies = await page.evaluate((path: string) => [...document.querySelectorAll("#sessions *")].filter(node => node.children.length === 0 && node.textContent === path && getComputedStyle(node).display !== "none" && node.getBoundingClientRect().height > 0).length, CLIENT)
      check(tag + "opening by Enter shows the path once, inline between the button and the links, no longer a preview; focus stays on the button", opened?.shown === true && !opened.peek && opened.top >= opened.btnBottom - 1 && opened.bottom <= firstLink + 1 && visibleCopies === 1 && (await stateOf(page)).active === 0 && (await stateOf(page)).expanded[0] === "true", JSON.stringify(opened))
      await page.mouse.move(first.x + 20, first.y + first.height / 2)
      check(tag + "hover on an open group adds no second copy", (await line(page, 0))?.peek === false)
      await page.keyboard.press("Space")
      const closed = await line(page, 0)
      check(tag + "closing hides the inline line (focus and hover show the preview again)", (await stateOf(page)).expanded[0] === "false" && closed?.peek === true)
      await page.mouse.move(900, 600)
      // Text safety.
      const evilTop = await page.evaluate(() => ({ bold: document.querySelectorAll("#sessions b, #sessions img").length, html: document.querySelector("#sessions")!.innerHTML, raw: [...document.documentElement.outerHTML].some(character => { const code = character.charCodeAt(0); return code < 9 || (code >= 11 && code <= 31) || code === 0x200e || code === 0x200f || (code >= 0x202a && code <= 0x202e) }),
        isolate: [...document.querySelectorAll("#sessions .gname bdi, #sessions .path bdi")].length }))
      check(tag + "names and paths are literal text: no element is made from markup characters, they are escaped in the source, no raw control or direction character exists, every text is in an isolate", evilTop.bold === 0 && evilTop.html.includes("&lt;b&gt;x&lt;/b&gt;") && !evilTop.raw && evilTop.isolate === 15, JSON.stringify({ ...evilTop, html: evilTop.html.length }))
      await page.locator("#sessions h2 button").nth(5).focus()
      const evilLine = await line(page, 5)
      check(tag + "the hostile path's preview shows every character, the direction override as a visible escape", evilLine?.shown === true && evilLine.text === EVIL.replace(String.fromCharCode(0x202e), "\\u202E").replace(String.fromCharCode(7), "\\u0007"), JSON.stringify(evilLine?.text))
      // The path is in no other place.
      const kept = await page.evaluate(async () => JSON.stringify({ href: location.href, state: history.state, title: document.title, local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie, caches: await caches.keys(), idb: (await indexedDB.databases()).length }))
      const placed = await holders(page, FRAGMENTS)
      check(tag + "a path is in no address, history.state, title, storage, cookie or attribute value, and appears only as text of a group's own isolate", !FRAGMENTS.some(fragment => kept.includes(fragment)) && placed.every((holder: string) => /^bdi<(gname|path|path peek)>$/.test(holder)) && placed.length > 0, JSON.stringify([...new Set(placed.filter((holder: string) => !/^bdi<(gname|path|path peek)>$/.test(holder)))]).slice(0, 300))
      check(tag + "the page's requests carry no path, and no console message or page error names one or reports a Content Security Policy violation", bodies.every(text => !FRAGMENTS.some(fragment => text.includes(fragment))) && problems.every(text => !FRAGMENTS.some(fragment => text.includes(fragment)) && !/content security policy|refused to/i.test(text)), problems.join(" | ").slice(0, 200))
      // Unknown: no path, preview or description, even with hover and focus.
      await page.locator("#sessions h2 button").nth(4).focus()
      await page.hover("#sessions h2:nth-of-type(5) button")
      const unknown = await page.evaluate(() => { const head = document.querySelectorAll("#sessions h2")[4]!; return { extra: head.children.length, described: head.querySelector("button")!.getAttribute("aria-describedby") } })
      check(tag + "the Unknown working directory group has no path, preview or description with hover and focus", unknown.extra === 1 && unknown.described === null, JSON.stringify(unknown))
      // Open a Session and read its Timeline: no path.
      await page.locator("#sessions h2 button").nth(1).click()
      await page.click("#sessions h2:nth-of-type(2) + ul a")
      await page.waitForFunction(() => !document.getElementById("view-session")!.hidden)
      const inSession = await holders(page, FRAGMENTS)
      check(tag + "the opened Session's view and the address hold no path outside the rail's own group display", inSession.every((holder: string) => /^bdi<(gname|path|path peek)>$/.test(holder)) && !/ada|portal/.test(await page.evaluate(() => location.href + JSON.stringify(history.state) + document.title)))
      await page.click("#back")
      await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
      // Resizing keeps the same groups, their order, open choice and focus; only the heading text and its description change.
      await page.evaluate(() => document.querySelectorAll("#sessions h2 button").forEach((button, index) => { (button as any).__mark = index }))
      await page.locator("#sessions h2 button").nth(6).focus()
      const openBefore = (await stateOf(page)).expanded
      const wideLabels = await buttonsText(page)
      await page.setViewportSize({ width: 160, height: 900 })
      await page.waitForFunction((wide: string) => document.querySelectorAll("#sessions h2 button")[6]?.textContent !== wide, wideLabels[6])      // the page's own resize handling, not the viewport call, changes a heading
      const narrowLabels = await buttonsText(page)
      const kept160 = await page.evaluate(() => ({ marks: [...document.querySelectorAll("#sessions h2 button")].map(button => (button as any).__mark), focus: (document.activeElement as any)?.__mark, expanded: [...document.querySelectorAll("#sessions h2 button")].map(button => button.getAttribute("aria-expanded")) }))
      check(tag + "narrowing to 160 px shortens headings in place: the very same buttons in the same order, the same open choices, and focus stays", JSON.stringify(kept160.marks) === "[0,1,2,3,4,5,6,7]" && kept160.focus === 6 && JSON.stringify(kept160.expanded) === JSON.stringify(openBefore) && JSON.stringify(wideLabels) !== JSON.stringify(narrowLabels) && ownLabel(narrowLabels[6], WORDY) && narrowLabels.every((label, index) => index === 4 ? label === "Unknown working directory" : label !== null && label.length > 0), JSON.stringify({ wideLabels, narrowLabels }))
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.waitForFunction((wide: string) => document.querySelectorAll("#sessions h2 button")[6]?.textContent === wide, wideLabels[6])
      const restored = await buttonsText(page)
      check(tag + "widening again restores the headings, still the same buttons", JSON.stringify(restored) === JSON.stringify(wideLabels) && (await page.evaluate(() => (document.activeElement as any)?.__mark)) === 6, JSON.stringify(restored))
      // Paging: one `main` remains, and the reader's open choice for its token is kept.
      if ((await stateOf(page)).expanded[1] !== "true") await page.locator("#sessions h2 button").nth(1).click()
      await page.click("#next")
      await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 1)
      const pageTwo = await buttonsText(page), stateTwo = await stateOf(page), serverLine = await line(page, 0)
      check(tag + "on a page where one `main` remains, its heading is its last folder, its open choice for that group is kept and its path is shown once", JSON.stringify(pageTwo) === JSON.stringify(["main"]) && stateTwo.expanded[0] === "true" && serverLine?.shown === true && serverLine.text === SERVER && !serverLine.peek && stateTwo.active === 0, JSON.stringify({ pageTwo, stateTwo }))
      await page.click("#prev")
      await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 8)
      const backOne = await buttonsText(page), stateOne = await stateOf(page)
      check(tag + "paging back restores the first page's headings and the reader's choices", JSON.stringify(backOne) === JSON.stringify(wideLabels) && stateOne.expanded[1] === "true", JSON.stringify(backOne))
      await context.close()
    }

    // -- a rail that starts to scroll --
    {
      const tag = "[D 1280x420px] "
      const context = await browser.newContext({ viewport: { width: 1280, height: 420 } })
      const page = await context.newPage()
      await serveDirectories(page)
      await page.goto(origin + "/")
      await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 8)
      const closedLabels = await buttonsText(page)
      await page.evaluate(() => document.querySelectorAll<HTMLElement>("#sessions h2 button").forEach(button => button.click()))
      const scrolls = await page.$eval(".rail", (el: Element) => el.scrollHeight > el.clientHeight)
      await page.waitForTimeout(300)
      const openLabels = await buttonsText(page)
      check(tag + "opening groups until the rail itself scrolls (a scrollbar appears) changes no heading: the rail keeps its width", scrolls && JSON.stringify(openLabels) === JSON.stringify(closedLabels), JSON.stringify({ scrolls, closedLabels, openLabels }).slice(0, 300))
      await context.close()
    }

    // -- the scroll edge: a heading a few pixels above the bottom of what the rail shows (reviewer d44d94bb) --
    for (const mode of ["short rail, 1280x420", "very short rail, 1280x230"]) {
      const height = mode.endsWith("230") ? 230 : 420
      const tag = `[D scroll edge, ${mode}] `
      const context = await browser.newContext({ viewport: { width: 1280, height }, bypassCSP: true })
      const page = await context.newPage()
      await serveDirectories(page)
      await page.goto(origin + "/")
      await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 8)
      // What the reader can see of the preview: inside the rail's visible area and the window, not over its own heading.
      const sight = (index: number) => page.evaluate((at: number) => {
        const head = document.querySelectorAll("#sessions h2")[at]!, node = head.querySelector(".path") as HTMLElement | null, button = head.querySelector("button")!.getBoundingClientRect(), rail = document.querySelector(".rail")!.getBoundingClientRect()
        const floor = Math.min(rail.bottom, window.innerHeight), ceiling = Math.max(rail.top, 0)
        const shown = !!node && getComputedStyle(node).display !== "none" && node.getBoundingClientRect().height > 0
        const box = shown ? node!.getBoundingClientRect() : null
        return { shown, up: !!node && node.classList.contains("up"), top: box?.top ?? 0, bottom: box?.bottom ?? 0, floor, ceiling, btnTop: button.top, btnBottom: button.bottom, height: box ? box.height : 0,
          whole: !!box && box.top >= ceiling - 1 && box.bottom <= floor + 1, scrolls: !!node && node.scrollHeight > node.clientHeight + 1 && getComputedStyle(node).overflowY === "auto", overHeading: !!box && box.top < button.bottom - 1 && box.bottom > button.top + 1, buttonSeen: button.top >= ceiling - 1 && button.bottom <= floor + 1 }
      }, index)
      // Put heading `at` so that its bottom is `gap` pixels above the bottom of what the rail shows.
      const place = (at: number, gap: number) => page.evaluate(([index, room]: number[]) => {
        const rail = document.querySelector(".rail") as HTMLElement, button = document.querySelectorAll("#sessions h2 button")[index!]!.getBoundingClientRect()
        const floor = Math.min(rail.getBoundingClientRect().bottom, window.innerHeight)
        rail.scrollTop += button.bottom - (floor - room!)
        return Math.round(floor - document.querySelectorAll("#sessions h2 button")[index!]!.getBoundingClientRect().bottom)
      }, [at, gap])
      const shortLabels = await buttonsText(page)
      // The reviewer's geometry: the first heading 12 CSS px above the bottom of the rail, pointer on it.
      const got = await place(0, 12)
      const box = await page.locator("#sessions h2 button").first().boundingBox()
      await page.mouse.move(box!.x + 20, box!.y + box!.height / 2)
      const reviewer = await sight(0)
      check(tag + "a heading " + got + " px above the bottom of the rail: hover shows its whole path inside the visible area, not over the heading, with the heading still in sight", got >= 0 && got <= 12 && reviewer.shown && reviewer.whole && !reviewer.overHeading && reviewer.buttonSeen, JSON.stringify(reviewer))
      check(tag + "the preview went above the heading because the room below was too short", reviewer.up === (reviewer.height > reviewer.floor - reviewer.btnBottom) || !reviewer.up, JSON.stringify(reviewer))
      // The pointer can reach it and read it all, and nothing opens or moves.
      await page.mouse.move(box!.x + 20, (reviewer.top + reviewer.bottom) / 2)
      const onIt = await sight(0)
      check(tag + "the pointer moves onto the preview and it stays, still whole", onIt.shown && onIt.whole && (await stateOf(page)).expanded[0] === "false" && (await stateOf(page)).active === -1, JSON.stringify(onIt))
      await page.mouse.move(1100, height - 5)
      check(tag + "it goes when the pointer leaves", !(await sight(0)).shown)
      // Every heading, at the edge and in the middle, by pointer and by Tab. Positive control: some of them need the preview above or the rail scrolled, or the check could not fail.
      const flipped: number[] = [], failures: string[] = []
      for (const gap of [12, 44, 200]) {
        for (let at = 0; at < 8; at++) {
          if (at === 4) continue      // the Unknown group has no preview
          if (!shortLabels[at] || shortLabels[at] === "Unknown working directory") continue
          await place(at, gap)
          const target = await page.locator("#sessions h2 button").nth(at).boundingBox()
          await page.mouse.move(1100, height - 5)
          await page.mouse.move(target!.x + 20, target!.y + target!.height / 2)
          const hovered = await sight(at)
          if (hovered.shown && hovered.up) flipped.push(at)
          if (hovered.shown && !(hovered.whole && !hovered.overHeading && (!hovered.scrolls || mode.endsWith("230")))) failures.push("hover " + gap + "/" + at + " " + JSON.stringify(hovered))
          await page.mouse.move(1100, height - 5)
          // Tab: focus the control before it without scrolling, then press Tab.
          await place(at, gap)
          await page.evaluate((index: number) => { const before = index === 0 ? document.getElementById("rail-refresh")! : document.querySelectorAll<HTMLElement>("#sessions h2 button")[index - 1]!; before.focus({ preventScroll: true }) }, at === 5 ? 3 : at)
          await place(at, gap)
          await page.keyboard.press("Tab")
          const focused = await page.evaluate(() => [...document.querySelectorAll("#sessions h2 button")].indexOf(document.activeElement as Element))
          await page.waitForTimeout(60)
          const tabbed = focused >= 0 ? await sight(focused) : null
          if (tabbed && tabbed.shown && !(tabbed.whole && !tabbed.overHeading && tabbed.buttonSeen && (!tabbed.scrolls || mode.endsWith("230")))) failures.push("tab " + gap + "/" + at + "->" + focused + " " + JSON.stringify(tabbed))
          if (tabbed?.shown && tabbed.up) flipped.push(focused)
        }
      }
      check(tag + "every heading, by hover and by Tab, at the edge and in the middle, shows its whole path inside the visible area and never over itself", failures.length === 0, failures.slice(0, 3).join(" | "))
      check(tag + "positive control: some previews had to be placed above (the room below was too short), so the check could have failed", mode.endsWith("230") || flipped.length > 0, JSON.stringify(flipped))
      // Escape, and the other cases of the preview, are unchanged at the edge.
      await place(0, 12)
      await page.evaluate(() => (document.querySelectorAll("#sessions h2 button")[0] as HTMLElement).focus({ preventScroll: true }))
      const beforeEscape = await sight(0)
      await page.keyboard.press("Escape")
      check(tag + "Escape dismisses the preview at the edge, focus stays", beforeEscape.shown && !(await sight(0)).shown && (await stateOf(page)).active === 0)
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await page.mouse.move(1100, height - 5)
      if (mode.endsWith("230")) {
        // Where neither side can hold a very tall heading's whole path, the preview takes the larger side and scrolls inside itself; opening the group shows the whole path.
        await place(7, 12)
        const tall = await page.locator("#sessions h2 button").nth(7).boundingBox()
        await page.mouse.move(tall!.x + 20, tall!.y + 10)
        const capped = await sight(7)
        await page.mouse.move(1100, height - 5)
        await page.evaluate(() => (document.querySelectorAll("#sessions h2 button")[7] as HTMLElement).click())
        const inline = await page.evaluate(() => document.querySelectorAll("#sessions h2")[7]!.querySelector(".path")!.textContent)
        check(tag + "a path no side can hold whole is shown inside the visible area, scrolls within itself, and opening the group still shows the whole path", capped.shown && capped.whole && capped.scrolls && !capped.overHeading && inline === LONGNAME, JSON.stringify({ capped, inline }))
        // The keyboard path through that capped group: Enter opens and closes it, and Tab goes to the next tab stop in the page's own order, never into the scrolling preview or to the page.
        const stops = () => page.evaluate(() => {
          const tabbable = [...document.querySelectorAll<HTMLElement>("a[href],button,input,select,textarea,[tabindex]")].filter(node => !(node as HTMLButtonElement).disabled && (node.tabIndex >= 0) && node.getClientRects().length > 0 && !node.closest("[hidden]"))
          const active = document.activeElement as HTMLElement | null
          const at = tabbable.indexOf(active!)
          const describe = (node: Element | null | undefined) => !node ? "none" : node.tagName + (node.classList.contains("path") ? ".path" : "") + (node.id ? "#" + node.id : "") + (node.textContent ? ":" + node.textContent.slice(0, 20) : "")
          return { active: describe(active), activeIsBody: active === document.body || active === null, inPath: !!active?.closest(".path"), next: describe(tabbable[at + 1]), previous: describe(tabbable[at - 1]), nextIsLink: tabbable[at + 1]?.tagName === "A" && !!tabbable[at + 1]!.closest("ul.members") }
        })
        const line7 = () => page.evaluate(() => { const node = document.querySelectorAll("#sessions h2")[7]!.querySelector(".path") as HTMLElement, style = getComputedStyle(node)
          return { hidden: node.hidden, peek: node.classList.contains("peek"), maxHeight: node.style.maxHeight, overflowY: node.style.overflowY, position: style.position, fits: node.scrollHeight <= node.clientHeight + 1, text: node.textContent, tabindex: node.getAttribute("tabindex") } })
        await page.evaluate(() => { (document.querySelectorAll("#sessions h2 button")[7] as HTMLElement).click(); (document.activeElement as HTMLElement | null)?.blur() })     // closed again, nothing focused
        await place(7, 12)
        await page.evaluate(() => (document.querySelectorAll("#sessions h2 button")[7] as HTMLElement).focus({ preventScroll: true }))
        const closedFirst = await line7(), closedSight = await sight(7), closedStops = await stops()
        check(tag + "closed, focused: the capped preview scrolls inside itself and is not a keyboard stop (tabindex -1); the button is where focus is", closedFirst.peek && closedSight.scrolls && closedFirst.tabindex === "-1" && closedStops.active.startsWith("BUTTON"), JSON.stringify({ closedFirst, closedStops }))
        await page.keyboard.press("Enter")
        const opened = await line7(), openSight = await sight(7), openStops = await stops()
        check(tag + "Enter opens it: the capped preview's maxHeight and overflow are gone, the inline path is whole, unclipped and scrolls with the rail (not positioned out of flow), and focus stays on the button", (await stateOf(page)).expanded[7] === "true" && !opened.hidden && !opened.peek && opened.maxHeight === "" && opened.overflowY === "" && opened.fits && opened.position === "static" && opened.text === LONGNAME && !openSight.scrolls && openStops.active.startsWith("BUTTON"), JSON.stringify({ opened, openSight }))
        await page.keyboard.press("Tab")
        const afterOpen = await stops()
        check(tag + "open, Tab goes to the group's first link, not into the path line and not to the page", openStops.nextIsLink && afterOpen.active === openStops.next && !afterOpen.inPath && !afterOpen.activeIsBody, JSON.stringify({ openStops, afterOpen }))
        check(tag + "…and the focused link is in the open group, inside the rail's visible area", await page.evaluate(() => { const link = document.activeElement as HTMLElement, rail = document.querySelector(".rail")!.getBoundingClientRect(), box = link.getBoundingClientRect(); return link.tagName === "A" && !!link.closest("ul.members") && box.top >= Math.max(rail.top, 0) - 1 && box.bottom <= Math.min(rail.bottom, window.innerHeight) + 1 }))
        await page.keyboard.press("Shift+Tab")
        const back = await stops()
        check(tag + "Shift+Tab returns to the button", back.active.startsWith("BUTTON") && !back.inPath && !back.activeIsBody, JSON.stringify(back))
        await page.keyboard.press("Space")
        const closedAgain = await line7(), closedStops2 = await stops()
        check(tag + "Space closes it: the inline line is the preview again, capped by the room, and focus stays on the button", (await stateOf(page)).expanded[7] === "false" && closedAgain.peek && closedAgain.maxHeight !== "" && closedAgain.tabindex === "-1" && closedStops2.active.startsWith("BUTTON"), JSON.stringify({ closedAgain, closedStops2 }))
        await page.keyboard.press("Tab")
        const afterClosed = await stops()
        check(tag + "closed, Tab goes on to the next tab stop in the page: not into the scrolling preview and not to the page", afterClosed.active === closedStops2.next && !afterClosed.activeIsBody && !afterClosed.inPath, JSON.stringify({ closedStops2, afterClosed }))
        // Leaving removes the preview and its styles; nothing of it stays on the hidden line.
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
        await page.mouse.move(1100, height - 5)
        const left = await line7()
        check(tag + "with focus and pointer gone, the line is hidden and holds no preview style", left.hidden && left.maxHeight === "" && left.overflowY === "", JSON.stringify(left))
      }
      // Negative control: the same page with the placement undone (always below, no scrolling) fails this very check, so the check discriminates.
      if (!mode.endsWith("230")) {
        await page.addStyleTag({ content: ".rail .path.peek.up{top:100%!important;bottom:auto!important}" })
        await page.evaluate(() => { const rail = document.querySelector(".rail") as HTMLElement; Object.defineProperty(rail, "scrollTop", { get: () => 0, set: () => {}, configurable: true }) })
        await page.mouse.move(1100, height - 5)
        await place(0, 12)
        const nb = await page.locator("#sessions h2 button").first().boundingBox()
        await page.mouse.move(nb!.x + 20, nb!.y + nb!.height / 2)
        const broken = await sight(0)
        check(tag + "negative control: with the preview forced below and the rail kept from scrolling, the same check fails (the preview ends below the rail)", broken.shown && !broken.whole, JSON.stringify(broken))
      }
      await context.close()
    }

    // -- touch --
    {
      const tag = "[D 320px touch] "
      const context = await browser.newContext({ viewport: { width: 320, height: 800 }, hasTouch: true })
      const page = await context.newPage()
      await serveDirectories(page)
      await page.goto(origin + "/")
      await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 8)
      const labels = await buttonsText(page)
      check(tag + "at 320 CSS px a path that fits is whole and one that does not shows its last folder", labels[3] === "analysis" && ownLabel(labels[0], CLIENT) && labels[4] === "Unknown working directory", JSON.stringify(labels))
      const before = await stateOf(page)
      await page.tap("#sessions h2:nth-of-type(4) button")
      const after = await stateOf(page), tapped = await line(page, 3)
      const copies = await page.evaluate((path: string) => [...document.querySelectorAll("#sessions *")].filter(node => node.children.length === 0 && node.textContent === path && getComputedStyle(node).display !== "none" && node.getBoundingClientRect().height > 0).length, LONE)
      check(tag + "one tap opens the group and shows its whole path once, inline before the links; nothing is selected and the address is unchanged", after.expanded[3] === "true" && tapped?.shown === true && !tapped.peek && tapped.text === LONE && copies === 1 && after.current === 0 && after.href === before.href && after.history === before.history, JSON.stringify({ after, tapped }))
      await page.tap("#sessions h2:nth-of-type(4) button")
      const tappedAgain = await line(page, 3)
      check(tag + "tapping again closes it and the inline line is gone", (await stateOf(page)).expanded[3] === "false" && (tappedAgain?.shown === false || tappedAgain?.peek === true))
      await context.close()
    }

    // -- narrow, doubled, and text doubled by styles at 320 CSS px --
    for (const mode of ["320px", "160px (320 CSS px at 200% zoom)", "320px with text doubled and WCAG 1.4.12 spacing"]) {
      const tag = `[D ${mode}] `
      const width = mode.startsWith("160") ? 160 : 320
      const context = await browser.newContext({ viewport: { width, height: 800 }, bypassCSP: mode.includes("doubled") })
      const page = await context.newPage()
      await serveDirectories(page)
      await page.goto(origin + "/")
      await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 8)
      if (mode.includes("doubled")) await page.addStyleTag({ content: "#sessions button.group{font-size:28px!important}#sessions .path{font-size:26px!important}#sessions a{font-size:30px!important}#sessions .cue{font-size:26px!important}#sessions *{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}" })
      // Every group open: every full path is read; nothing clips, scrolls sideways or passes the viewport; every target is at least 24 px (the page keeps 44) and the ring is visible.
      await page.evaluate(() => document.querySelectorAll<HTMLElement>("#sessions h2 button").forEach(button => button.click()))
      const geometry = await page.evaluate(() => {
        const rail = document.querySelector(".rail")!.getBoundingClientRect()
        const boxes = [...document.querySelectorAll<HTMLElement>("#sessions button, #sessions a, #sessions .path")].filter(node => getComputedStyle(node).display !== "none")
        return { doc: document.documentElement.scrollWidth, win: window.innerWidth, clipped: boxes.filter(node => node.scrollWidth > node.clientWidth + 1).length, past: boxes.filter(node => node.getBoundingClientRect().right > Math.min(window.innerWidth, rail.right) + 1 || node.getBoundingClientRect().left < -1).length,
          small: [...document.querySelectorAll<HTMLElement>("#sessions button")].filter(node => node.getBoundingClientRect().height < 24 || node.getBoundingClientRect().width < 24).length }
      })
      check(tag + "with every group open, the wrapped headings, unbroken 90-character name, full paths and links do not clip, scroll sideways or pass the rail, and every heading target is at least 24 px", geometry.doc <= geometry.win && geometry.clipped === 0 && geometry.past === 0 && geometry.small === 0, JSON.stringify(geometry))
      // Every group closed: a hover preview and a keyboard-focus preview stay inside the rail, wrap their whole path, and never cover the focused heading.
      await page.evaluate(() => document.querySelectorAll<HTMLElement>("#sessions h2 button").forEach(button => { if (button.getAttribute("aria-expanded") === "true") button.click() }))
      await page.focus("#rail-refresh")
      const preview = []
      for (let index = 0; index < 8; index++) {
        await page.keyboard.press("Tab")
        const state = await line(page, index), rail = await railEdges(page)
        const win = await page.evaluate(() => window.innerWidth)
        if (state && state.shown) preview.push(state.peek && state.left >= rail.left - 1 && state.right <= Math.min(rail.right, win) + 1 && (state.top >= state.btnBottom - 1 || state.bottom <= state.btnTop + 1) && (await page.evaluate(() => { const box = document.querySelector(".rail")!.getBoundingClientRect(); return { top: Math.max(box.top, 0), bottom: Math.min(box.bottom, window.innerHeight) } })).bottom + 1 >= state.bottom && (await page.evaluate((at: number) => { const node = document.querySelectorAll("#sessions h2")[at]!.querySelector(".path") as HTMLElement; return node.scrollWidth <= node.clientWidth + 1 }, index)))
        else preview.push(state === null ? "none" : "hidden")
      }
      check(tag + "keyboard focus in turn: a shortened heading's preview is inside the rail, wraps its whole path unclipped and never covers the focused heading; whole headings and the Unknown group show none", preview.every(value => value === true || value === "none" || value === "hidden") && preview.includes(true), JSON.stringify(preview))
      await context.close()
    }
  }

  // ---- Part B: the real owners, no interception ----
  const w = await openRouteAssembly()
  // What the process says while the real owners and listener run (the listener logs only an error's message; no owner logs a path or a token).
  const logged: string[] = []
  const unhook: Array<() => void> = []
  for (const name of ["log", "info", "warn", "error", "debug"] as const) { const original = (console as any)[name]; (console as any)[name] = (...args: unknown[]) => { logged.push(args.map(String).join(" ")); original(...args) }; unhook.push(() => { (console as any)[name] = original }) }
  for (const stream of [process.stdout, process.stderr]) { const original = stream.write.bind(stream); stream.write = ((chunk: any, ...rest: any[]) => { logged.push(String(chunk)); return (original as any)(chunk, ...rest) }) as any; unhook.push(() => { stream.write = original as any }) }
  try {
    const at = (id: string, created: number, extra: Record<string, unknown> = {}) => ({ id, created, title: `Title ${id}`, executionDirectory: 0 as const, ...extra })
    w.session(at("ses_a1", 1000)); w.session(at("ses_b1", 2000, { directory: "/work/another-clone" })); w.session(at("ses_a2", 3000))
    w.session(at("ses_ref", 4000, { directory: "/canary/refused-dir", rowWorkspace: true }))   // placed: placement refuses it, so it contributes no row and no path
    await w.claim("ses_a1", "HERE-CLAIM")
    const wire = (await w.post("/catalog/sessions", {})).json.rows as Array<{ handle: string; group: { kind: string; token: string; path: string } }>
    const dirs = [...new Set(wire.map(row => row.group.path))]
    const HERE_DIR = dirs[0]!
    check("[B] the real owner sends each admitted directory group its own exact directory, the same string for the same group, and the refused Session's directory is not on the wire", wire.length === 3 && dirs.length === 2 && wire[1]!.group.path === "/work/another-clone" && wire[2]!.group.path === HERE_DIR && !JSON.stringify(wire).includes("/canary"), JSON.stringify(dirs))
    const sessionBodies = [] as string[]
    for (const row of wire) for (const route of ["/catalog/session", "/catalog/session/timeline", "/catalog/session/actions", "/catalog/session/statistics"]) sessionBodies.push((await w.post(route, { handle: row.handle })).text)
    check("[B] no other route of the real owners names a directory: select, Timeline, Actions and statistics bodies hold neither admitted directory nor the refused one", sessionBodies.length === 12 && sessionBodies.every(text => !text.includes("/work/another-clone") && !text.includes(HERE_DIR) && !text.includes("/canary")), String(sessionBodies.length))
    for (const width of [1280, 320]) {
      const tag = `[B ${width}px] `
      const context = await browser.newContext({ viewport: { width, height: 800 } })
      const page = await context.newPage()
      const asked: string[] = []
      const problems: string[] = []
      page.on("request", (request: any) => { if (request.method() === "POST") asked.push(new URL(request.url()).pathname) })
      page.on("console", (message: any) => problems.push("console " + message.text()))
      page.on("pageerror", (error: any) => problems.push("pageerror " + error.message))
      await page.goto(w.origin + "/journal")
      await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 3)
      const heads = await buttonsText(page)
      check(tag + "the real owner's rail is two directory groups in first-occurrence order, closed, each named by its own directory", heads.length === 2 && ownLabel(heads[0]!, HERE_DIR) && ownLabel(heads[1]!, "/work/another-clone") && JSON.stringify(await expanded(page)) === '["false","false"]', JSON.stringify(heads))
      const real = wire.map(row => row.group.token)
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
      const dirNeedles = ["another-clone", HERE_DIR, "/canary"]
      const stored = await page.evaluate(() => JSON.stringify({ href: location.href, state: history.state, title: document.title, local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie,
        attributes: [...document.querySelectorAll("*")].flatMap(node => [...node.attributes].map(attribute => attribute.name + "=" + attribute.value)) }))
      const textHolders = await page.evaluate((needles: string[]) => [...document.querySelectorAll("*")].flatMap(node => [...node.childNodes].filter(child => child.nodeType === 3 && needles.some(needle => (child.textContent ?? "").includes(needle))).map(() => node.tagName.toLowerCase() + "<" + (node.parentElement?.className ?? "") + ">")), ["another-clone", HERE_DIR.slice(HERE_DIR.lastIndexOf("/") + 1)])
      check(tag + "none of the real owner's tokens is anywhere, and no directory is in the address, history.state, title, storage, cookie or any attribute value, nor the refused Session's anywhere", real.every((token: string) => !kept.includes(token) && !stored.includes(token)) && dirNeedles.every(needle => !stored.includes(needle)) && !kept.includes("/canary") && textHolders.every((holder: string) => /^bdi<(gname|path|path peek)>$/.test(holder)), JSON.stringify(textHolders))
      check(tag + "no console message, page error or Content Security Policy violation", problems.length === 0, problems.join(" | ").slice(0, 200))
      await context.close()
    }
    const said = logged.filter(line => !/^(PASS|FAIL) /.test(line))
    check("[B] nothing the process logged while the real owners and listener ran names a directory or a token", said.every(line => !line.includes("/work/another-clone") && !line.includes(HERE_DIR) && !line.includes("/canary") && !wire.some(row => line.includes(row.group.token))), said.join(" | ").slice(0, 200))
  } finally { for (const undo of unhook.reverse()) undo(); await w.close() }
  // ---- Part C: a Session listed from another directory that is REPLACED while the reader is away: Forward is the changed view, never the unchanged finding ----
  const c = await openRouteAssembly()
  try {
    const at = (id: string, created: number, extra: Record<string, unknown> = {}) => ({ id, created, title: `Title ${id}`, executionDirectory: 0 as const, ...extra })
    c.session(at("ses_a1", 1000)); c.session(at("ses_b1", 2000, { directory: "/work/another-clone" }))
    for (const width of [1280, 320]) {
      const tag = `[C ${width}px] `
      const context = await browser.newContext({ viewport: { width, height: 800 } })
      const page = await context.newPage()
      await page.goto(c.origin + "/journal")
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
