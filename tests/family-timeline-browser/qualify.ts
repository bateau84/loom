// Fixture-only browser proof for the family Timeline page (ARS-025 sections 2, 3, 4 and 6; DS-004): the real page and the real listener (which serves only
// the page), with every /catalog answer a SYNTHETIC body of tests/fixtures/ars025-family-timeline/, driven in a real Chrome by keyboard, wheel and pointer in
// five presentations: 1280x800, 320x800, 320x800 with the text doubled, and the tall 320x2600 with and without it (CSS px). Doubled text is every font size the page's own stylesheet declares,
// doubled (the page sizes its text in px, so a browser's text-size setting would not scale it); the viewport size is not touched. It reads no live data
// and uses no installed host, so it does not stand in for the installed proof.
//
// Run from the repository root, with the directory of a Playwright install (the one that holds node_modules/playwright-core):
//   LOOM_TIMELINE_BROWSER_DEPS=/path/to/dir bun tests/family-timeline-browser/qualify.ts
// LOOM_TIMELINE_BROWSER_CHROME names the browser executable (default: google-chrome); LOOM_TIMELINE_BROWSER_OUT, when set, is a directory for screenshots.
// It is not part of the default test run.
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { inflateSync } from "node:zlib"
import { startDashboardListener } from "../../src/dashboard-listener.js"
import { withRailGroups } from "../helpers/fake-browser.js"
import { clickRail } from "../helpers/rail-browser.js"
import { openRouteAssembly } from "../helpers/route-assembly-world.js"

if (!process.env.LOOM_TIMELINE_BROWSER_DEPS) throw new Error("Set LOOM_TIMELINE_BROWSER_DEPS to a directory with node_modules/playwright-core")
const require = createRequire(process.env.LOOM_TIMELINE_BROWSER_DEPS.replace(/\/?$/, "/") + "package.json")
const { chromium } = require("playwright-core")

const checks: Array<[string, boolean, string]> = []
const check = (name: string, ok: boolean, detail = "") => { checks.push([name, ok, detail]); console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " :: " + detail : "")) }

const ROOT = new URL("../fixtures/ars025-family-timeline/", import.meta.url)
const load = (rel: string): any => JSON.parse(readFileSync(new URL(rel, ROOT), "utf8"))
const X = "1".repeat(64), Y = "2".repeat(64), C = "c".repeat(64), D = "d".repeat(64)
const TL2 = "a2".repeat(32)
const withHandle = (body: any, handle: string, title: string | null) => body.session ? { ...body, session: { handle, title } } : body

type Req = { handle: string; continuation?: string }
// What the fixture "server" answers right now; a check changes it between steps. "hold" returns a promise that a request waits for; "rail" the rail's file.
const state = {
  timeline: (_request: Req): any => ({}), requests: [] as Req[], hold: null as null | ((request: Req) => Promise<void> | undefined),
  rail: (): string | object => "rail/valid/first-page.json", railReads: 0,
}
const own = (handle: string) => withHandle(load("timeline/valid/retained-family-unavailable-last-page.json"), handle, "Run tests")
const full = () => load("timeline/valid/retained-tracking-first-page.json")
const wholeTimeline = (request: Req) => request.handle === X ? withHandle(full(), X, "Fix cache expiry") : own(request.handle)
const o3 = (handle: string, parent: string | null, children: string[], facts?: any[]) => ({ ...load("timeline/valid/o3-first-page.json"), session: { handle, title: null },
  parent: parent ? { handle: parent, title: null } : null, children: children.map(child => ({ handle: child, title: null })), continuation: null, ...(facts ? { facts } : {}) })
state.timeline = wholeTimeline
const gate = () => { let release!: () => void; const wait = new Promise<void>(resolve => { release = resolve }); return { wait, release } }

const probe = createServer(); await new Promise<void>(r => probe.listen(0, "127.0.0.1", r)); const port = (probe.address() as { port: number }).port; await new Promise<void>(r => probe.close(() => r()))
const listener = await startDashboardListener(port, {})
if (!listener) throw new Error("the listener did not start")
const origin = `http://127.0.0.1:${port}`

const browser = await chromium.launch({ executablePath: process.env.LOOM_TIMELINE_BROWSER_CHROME ?? "google-chrome", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] })
const out = process.env.LOOM_TIMELINE_BROWSER_OUT

/** Every font size the page's stylesheet declares, doubled. The viewport is not touched. */
const hashOf = (css: string) => "sha256-" + createHash("sha256").update(css).digest("base64")
const doubledCss = (css: string) => css
  .replace(/font-size:(\d+(?:\.\d+)?)px/g, (_m, n) => `font-size:${2 * Number(n)}px`)
  .replace(/font:([^;}]*?)(\d+(?:\.\d+)?)px/g, (_m, before, n) => `font:${before}${2 * Number(n)}px`)
  .replace(",3.2vw,44px)", ",6.4vw,88px)")
/** The page's stylesheet with doubled fonts, and the page's own Content-Security-Policy kept in force: only the stylesheet's hash is replaced by that of the doubled one. */
function doubledPage(html: string, headers: Record<string, string>) {
  const css = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!, next = doubledCss(css), [was, now] = [hashOf(css), hashOf(next)]
  const body = html.replace(css, () => next).replaceAll(was, now)
  return { body, headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, value.replaceAll(was, now)])) }
}

async function openPage(width: number, double: boolean, height: number) {
  const context = await browser.newContext({ viewport: { width, height } })
  const page = await context.newPage()
  const problems: string[] = []
  page.on("console", (message: any) => { if (/content security policy|refused to/i.test(message.text())) problems.push(message.text()) })
  page.on("pageerror", (error: any) => problems.push("pageerror " + error.message))
  if (double) await page.route(origin + "/", async (route: any) => { const response = await route.fetch(); const next = doubledPage(await response.text(), response.headers()); await route.fulfill({ response, headers: next.headers, body: next.body }) })
  // Every catalog route is answered from the fixtures, at the network layer: the page's own fetch, headers and credentials are exactly what it sends.
  await page.route("**/catalog/**", async (route: any) => {
    const url = new URL(route.request().url())
    const request = route.request().postDataJSON() ?? {}
    let body: any
    if (url.pathname === "/catalog/sessions") { state.railReads++; const rail = state.rail(); body = withRailGroups(typeof rail === "string" ? load(rail) : rail) }   // Each rail row now carries its `group` (ARS-025 section 2): the historic fixture files stay as they are and exactly their earlier {handle, title} rows are restated with the unknown group.
    else if (url.pathname === "/catalog/session/timeline") {
      state.requests.push(request)
      const wait = state.hold?.(request)
      if (wait) await wait
      body = state.timeline(request)
    } else body = { status: "unavailable" }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) })
  })
  await page.goto(origin + "/")
  await page.waitForFunction(() => document.querySelectorAll("#sessions a").length > 0)
  return { context, page, problems }
}
const openSelf = async (page: any) => {
  await clickRail(page, "#sessions a:first-of-type .name")
  try { await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length > 0 || !document.getElementById("family")!.hidden || !document.getElementById("timeline-notice")!.hidden) }
  catch { throw new Error("session did not open; requests=" + JSON.stringify(state.requests) + "; page=" + (await page.locator("body").innerText()).slice(0, 1200)) }
  const notice = await page.evaluate(() => document.getElementById("timeline-notice-text")?.textContent)
  if (notice) throw new Error("session did not open: " + notice)
}
/** The index among the Timeline's child controls of the element with focus, or -1. */
const focusedChild = (page: any) => page.evaluate(() => [...document.querySelectorAll("#journal .child a")].indexOf(document.activeElement as Element))
/** Tabs forward until a child control with this index has focus (at most 120 presses), or false. */
async function tabToChild(page: any, index: number) {
  for (let i = 0; i < 120; i++) { await page.keyboard.press("Tab"); if ((await focusedChild(page)) === index) return true }
  return false
}
/** The same, for the Family links list (the witnessed Timeline's own controls). */
async function tabToFamily(page: any, index: number) {
  for (let i = 0; i < 160; i++) {
    await page.keyboard.press("Tab")
    if (await page.evaluate((n: number) => [...document.querySelectorAll("#family-list a")].indexOf(document.activeElement as Element) === n, index)) return true
  }
  return false
}
/** What has focus, and whether the reader can see it: a box on screen. */
const focusOf = (page: any) => page.evaluate(() => {
  const a = document.activeElement as HTMLElement | null
  const r = a && a !== document.body ? a.getBoundingClientRect() : null
  return { id: a?.id ?? "", child: [...document.querySelectorAll("#journal .child a")].indexOf(a as Element), family: [...document.querySelectorAll("#family-list a")].indexOf(a as Element),
    entry: !!a?.closest?.("#journal .events > li"), body: a === document.body,
    onScreen: [...document.querySelectorAll("#view-session a[href], #view-session button, #view-session summary, #journal .events > li, #h-session")].filter(n => { const b = n.getBoundingClientRect(); return b.width > 0 && b.bottom > 0 && b.top < innerHeight }).length, tag: a?.tagName ?? "", top: r ? Math.round(r.top) : null,
    // The recorded-activity Retry, when shown and in the window: an independent read's control that can appear after the page has chosen where focus goes, so it is not one of the controls that choice could have named.
    lateRetry: [...document.querySelectorAll("#activity-retry")].filter(n => { const b = n.getBoundingClientRect(); return b.width > 0 && b.bottom > 0 && b.top < innerHeight }).length,
    visible: !!r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight, announce: document.getElementById("announce")!.textContent ?? "" }
})
const scrollOf = (page: any) => page.evaluate(() => Math.round(window.scrollY))
/** What the browser itself does when the page gets shorter under a reader: the scroll position cannot exceed the end of the document. Anything else that moves it is the page's doing. */
const clamped = (page: any, was: number) => page.evaluate((y: number) => Math.min(y, Math.round(document.documentElement.scrollHeight - innerHeight)), was)
const sessionShown = (page: any) => page.waitForFunction(() => !document.getElementById("view-session")!.hidden)
const entryCount = (page: any) => page.evaluate(() => document.querySelectorAll("#journal .events > li").length)
/** A set of layout facts: nothing scrolls sideways and nothing the reader must read or press is clipped. */
const layoutOf = (page: any) => page.evaluate(() => {
  const small = (selector: string) => [...document.querySelectorAll(selector)].filter(el => { const box = el.getBoundingClientRect(); return box.width > 0 && (box.width < 24 || box.height < 24) }).length
  const clipped = (selector: string) => [...document.querySelectorAll(selector)].filter(el => { const box = el.getBoundingClientRect(); return box.width > 0 && (el.scrollWidth > el.clientWidth + 1) }).length
  return { doc: document.documentElement.scrollWidth, win: window.innerWidth, clippedLinks: clipped("#journal .child a, #journal .events > li, #sessions a, #family-list a"),
    smallTargets: small("#journal .child a, #journal button, #sessions a, #back, #more, #family-list a"), body: parseFloat(getComputedStyle(document.body).fontSize) }
})
/** Presses Tab until the named return has focus, or false. */
async function tabToReturn(page: any) {
  for (let i = 0; i < 80; i++) { await page.keyboard.press("Tab"); if (await page.evaluate(() => document.activeElement?.id === "return")) return true }
  return false
}
const settle = (page: any) => page.waitForTimeout(450)

/** Decodes an 8-bit RGB or RGBA PNG (what a Chrome screenshot is) to raw pixels. */
function decodePng(png: Buffer) {
  let at = 8, w = 0, h = 0, colour = 0
  const parts: Buffer[] = []
  while (at < png.length) {
    const size = png.readUInt32BE(at), type = png.toString("ascii", at + 4, at + 8), data = png.subarray(at + 8, at + 8 + size)
    if (type === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); colour = data[9]! } else if (type === "IDAT") parts.push(data)
    at += 12 + size
  }
  const raw = inflateSync(Buffer.concat(parts)), bpp = colour === 6 ? 4 : 3, stride = w * bpp, out = Buffer.alloc(h * stride)
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)]!
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x]!, left = x >= bpp ? out[y * stride + x - bpp]! : 0, up = y > 0 ? out[(y - 1) * stride + x]! : 0, upLeft = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp]! : 0
      const paeth = () => { const p = left + up - upLeft, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - upLeft); return a <= b && a <= c ? left : b <= c ? up : upLeft }
      out[y * stride + x] = (value + (filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : paeth())) & 255
    }
  }
  return { w, h, bpp, data: out }
}
/**
 * The focus ring of the element with focus, as the reader sees it: the browser says it is focused and focus-visible and gives it an outline, the control is inside the window, and
 * the screen itself shows the page's ring colour (#ac470c) around it (pixels counted in a screenshot of its surroundings).
 */
/** No edge of the focus outline (3 px wide, 3 px outside the box) is cut by the window: all four flags, never `ring.ok` alone. */
const uncut = (ring: { clipped: Record<"top" | "bottom" | "left" | "right", boolean> }) => !ring.clipped.top && !ring.clipped.bottom && !ring.clipped.left && !ring.clipped.right
async function ringOfActive(page: any) {
  const info = await page.evaluate(() => {
    const e = document.activeElement as HTMLElement, cs = getComputedStyle(e), r = e.getBoundingClientRect()
    return { id: e.id, focusVisible: e.matches(":focus-visible"), style: cs.outlineStyle, width: parseFloat(cs.outlineWidth), offset: parseFloat(cs.outlineOffset), box: { x: r.left, y: r.top, w: r.width, h: r.height }, vw: innerWidth, vh: innerHeight }
  })
  const reach = info.width + info.offset   // the outline is drawn this far outside the control's box (DS-004: the whole indicator, not only the box, is on screen)
  const pad = Math.ceil(reach) + 3, box = info.box
  const clipped = { top: box.y - reach < -0.5, bottom: box.y + box.h + reach > info.vh + 0.5, left: box.x - reach < -0.5, right: box.x + box.w + reach > info.vw + 0.5 }
  // "onScreen" is the control's box (what a control the browser itself scrolled to, by Tab or a click, is held to); the cases the page itself moves focus to or keeps focus on at the window's
  // edge (Browse Sessions closing) also assert that no edge of the outline is cut: `clipped`.
  const onScreen = box.w > 0 && box.h > 0 && box.x >= 0 && box.y >= 0 && box.x + box.w <= info.vw && box.y + box.h <= info.vh + 0.5
  let ring = 0
  if (onScreen) {
    const x0 = Math.max(0, Math.floor(box.x - pad)), y0 = Math.max(0, Math.floor(box.y - pad)), x1 = Math.min(info.vw, Math.ceil(box.x + box.w + pad)), y1 = Math.min(info.vh, Math.ceil(box.y + box.h + pad))
    const shot = decodePng(await page.screenshot({ clip: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } }))
    for (let i = 0; i < shot.data.length; i += shot.bpp) if (Math.abs(shot.data[i]! - 172) < 30 && Math.abs(shot.data[i + 1]! - 71) < 30 && Math.abs(shot.data[i + 2]! - 12) < 30) ring++
  }
  return { ...info, reach, clipped, onScreen, ring, ok: info.focusVisible && info.style !== "none" && info.width >= 2 && onScreen && ring >= 20 }
}

type Mode = { width: number; height: number; double: boolean; tag: string }
const tops = (page: any) => page.evaluate(() => ({ heading: Math.round(document.getElementById("h-session")!.getBoundingClientRect().top), entry: Math.round((document.querySelectorAll("#journal .events > li")[0] as HTMLElement).getBoundingClientRect().top),
  y: Math.round(window.scrollY), rail: document.querySelectorAll("#sessions a").length, button: Math.round(document.getElementById("rail-refresh")!.getBoundingClientRect().top) }))
async function tabTo(page: any, id: string, limit = 60) {
  for (let i = 0; i < limit; i++) { await page.keyboard.press("Tab"); if (await page.evaluate((want: string) => document.activeElement?.id === want, id)) return true }
  return false
}

/**
 * Refresh Sessions. The button the reader pressed (with the keyboard, so its ring is the keyboard ring) stays inside the window with its ring really drawn, however many rows the
 * rail gains; and the reading pane, which the rows push away, is where it would have been without the refresh once the narrow rail is collapsed again.
 */
async function refreshCase({ width, height, double, tag }: Mode, problems: string[]) {
  const narrow = width < 700
  state.timeline = wholeTimeline; state.hold = null
  state.rail = () => "rail/valid/first-page.json"
  const refreshed = await openPage(width, double, height)
  const page = refreshed.page
  await openSelf(page)
  if (narrow) { await page.click("#browse"); await settle(page) }
  const before = await tops(page)
  state.rail = longRail
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0) })
  check(tag + "Tab reaches Refresh Sessions", await tabTo(page, "rail-refresh"))
  // The reader has scrolled a little (the button stays on screen) so that the reading place is where they put it, not the top of the page.
  if (narrow) await page.evaluate(() => window.scrollBy(0, Math.max(0, Math.min(200, Math.floor(document.getElementById("rail-refresh")!.getBoundingClientRect().top) - 10))))
  const atPress = await tops(page)
  await page.keyboard.press("Enter")
  await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 69)
  await settle(page)
  const after = await tops(page)
  const ring = await ringOfActive(page)
  check(tag + "Refresh Sessions stays focused and on screen, its focus ring drawn (computed outline and the ring colour in the screenshot)", ring.id === "rail-refresh" && ring.ok && uncut(ring), JSON.stringify(ring))
  check(tag + "the button did not move when the rail grew from 2 to 69 rows", before.rail === 2 && after.rail === 69 && Math.abs(after.button - atPress.button) <= 1 && Math.abs(after.y - atPress.y) <= 1, JSON.stringify({ atPress, after }))
  if (narrow) {
    await page.click("#browse")
    await page.waitForFunction(() => document.getElementById("rail")!.classList.contains("collapsed"))
    await settle(page)
    const collapsed = await tops(page)
    // The 67 rows the refresh added sat between the button and the reading pane; closing the list takes them away again and the heading is back on screen, not left thousands of pixels away.
    check(tag + "once the rail is collapsed again the Session's heading is on screen and the rail kept its 69 rows", collapsed.rail === 69 && collapsed.heading >= 0 && collapsed.heading < height, JSON.stringify({ atPress, collapsed }))
  } else {
    check(tag + "the reading pane did not move", Math.abs(after.heading - atPress.heading) <= 1 && Math.abs(after.entry - atPress.entry) <= 1, JSON.stringify({ atPress, after }))
  }
  check(tag + "no console or CSP error (Refresh)", refreshed.problems.length === 0 && problems.length === 0, refreshed.problems.join(" | "))
  await refreshed.context.close()
  state.rail = () => "rail/valid/first-page.json"
}

const WITNESS = "b1".repeat(32), RETAINED = "a2".repeat(32)
const o3Paged = (handle: string, parent: string | null, children: string[]) => ({ ...o3(handle, parent, children), continuation: WITNESS })
const o3Later = (handle: string) => ({ ...load("timeline/valid/o3-later-page.json"), session: { handle, title: null } })
const titleless = () => ({ ...load("timeline/valid/o3-first-page.json"), session: { handle: X, title: null } })
const seenKeys = (page: any) => page.evaluate(() => JSON.stringify(history.state))
const noCountsOrTimes = (json: string) => !/"loaded"|"reached"|\d{4}-\d\d-\d\dT|"t:|Fix cache expiry|Run tests/.test(json)

/** The return rules of ARS-025 section 6 (at 7e32cb6) and the reader's own input, each with the keyboard and with real delays. */
async function section6({ width, height, double, tag }: Mode, problems: string[]) {
  state.hold = null; state.rail = () => "rail/valid/first-page.json"
  const run = async (body: (page: any, context: any) => Promise<void>) => {
    const { context, page, problems: errs } = await openPage(width, double, height)
    try { await body(page, context) } finally { await context.close() }
    check(tag + "no console or CSP error (section 6 case)", errs.length === 0, errs.join(" | "))
  }
  const viaKeyboardReturn = async (page: any) => { check(tag + "the named return is reachable by keyboard", await tabToReturn(page)); await page.keyboard.press("Enter") }

  // 1. A witness return looks in the fresh first page only, even when the reader had paged on; history holds no time or count.
  state.timeline = request => request.handle === X ? (request.continuation === undefined ? o3Paged(X, Y, [C, D]) : o3Later(X)) : o3(request.handle, X, [])
  await run(async page => {
    await openSelf(page)
    await page.click("#more")
    await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 3)
    await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0) })
    await tabToFamily(page, 2)
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => !document.getElementById("return")!.hidden)
    const child = await seenKeys(page)
    state.requests.length = 0
    await viaKeyboardReturn(page)
    await page.waitForFunction(() => document.querySelectorAll("#family-list a").length === 3)
    await settle(page)
    const parent = await seenKeys(page), focus = await focusOf(page), ring = await ringOfActive(page), rows = await entryCount(page)
    check(tag + "a witness return asks for the fresh first page and no continuation, and shows that page", state.requests.length >= 1 && state.requests.every(request => request.continuation === undefined) && rows === 2, JSON.stringify({ asked: state.requests.map(r => r.continuation ?? "-"), rows }))
    check(tag + "the exact witness control has focus with its ring drawn", focus.family === 2 && ring.ok && uncut(ring), JSON.stringify({ focus, ring }))
    check(tag + "history keeps no title, time or count, in the child's entry or the parent's", noCountsOrTimes(child) && noCountsOrTimes(parent) && /"through":""/.test(parent), child + " || " + parent)
  })

  // 2a. A witness control and an origin that now answers retained: the search ends at that first page.
  let flip = false
  state.timeline = request => request.handle !== X ? o3(request.handle, X, []) : flip ? withHandle(load("timeline/valid/retained-tracking-page-1.json"), X, "Fix cache expiry") : o3(X, Y, [C, D])
  await run(async page => {
    await openSelf(page)
    await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0) })
    await tabToFamily(page, 1); await page.keyboard.press("Enter")
    await page.waitForFunction(() => !document.getElementById("return")!.hidden)
    flip = true; state.requests.length = 0
    await viaKeyboardReturn(page)
    await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 3)
    await settle(page)
    const focus = await focusOf(page)
    check(tag + "witness origin now retained: only the first page is read, the change is said, and the Timeline (not a neighbouring note) has focus", state.requests.length === 1 && state.requests[0]!.continuation === undefined && /This view changed/.test(focus.announce) && focus.id === "h-timeline" && focus.child === -1, JSON.stringify({ focus, asked: state.requests.length }))
  })
  // 2b. A retained control and an origin that now answers O3.
  let witnessed = false
  state.timeline = request => request.handle !== X ? own(request.handle) : witnessed ? o3Paged(X, Y, [C, D]) : wholeTimeline(request)
  await run(async page => {
    await openSelf(page)
    await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0) })
    await tabToChild(page, 1); await page.keyboard.press("Enter")
    await page.waitForFunction(() => !document.getElementById("return")!.hidden)
    witnessed = true; state.requests.length = 0
    await viaKeyboardReturn(page)
    await page.waitForFunction(() => document.querySelectorAll("#family-list a").length === 3)
    await settle(page)
    const focus = await focusOf(page), name = await page.evaluate(() => document.getElementById("h-session")!.textContent)
    check(tag + "retained origin now witnessed: only the first page is read, its own links are not focused as a substitute, and the missing title is observed",
      state.requests.length === 1 && state.requests[0]!.continuation === undefined && /This view changed/.test(focus.announce) && focus.id === "h-timeline" && focus.family === -1 && /Title unavailable/.test(name ?? "") && !/Fix cache expiry/.test(name ?? ""), JSON.stringify({ focus, name, asked: state.requests.length }))
  })

  // 3. A fallback during the search: the continuation is answered by the witnessed scope.
  let fallback = false, reloaded = false
  state.timeline = request => request.handle !== X ? own(request.handle) : request.continuation === undefined ? (reloaded ? o3(X, Y, [C]) : withHandle(load("timeline/valid/retained-tracking-page-1.json"), X, "Fix cache expiry"))
    : fallback ? titleless() : withHandle(load("timeline/valid/retained-tracking-page-2.json"), X, "Fix cache expiry")
  await run(async page => {
    await openSelf(page)
    await page.click("#more")
    await page.waitForFunction(() => document.querySelectorAll("#journal .child a").length === 3)
    await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0) })
    await tabToChild(page, 1); await page.keyboard.press("Enter")
    await page.waitForFunction(() => !document.getElementById("return")!.hidden)
    fallback = true; state.requests.length = 0
    await viaKeyboardReturn(page)
    await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 2 && document.getElementById("timeline-notice-action")!.textContent === "Reload Timeline")
    await settle(page)
    const focus = await focusOf(page), shape = await page.evaluate(() => ({ name: document.getElementById("h-session")!.textContent, links: document.querySelectorAll("#family-list a").length, notes: document.querySelectorAll("#journal .child a").length, view: !document.getElementById("view-session")!.hidden }))
    check(tag + "a fallback that switches scope is a usable fresh witnessed chain: the title observed, no link made up, Reload Timeline offered, the Timeline focused",
      JSON.stringify(state.requests.map(r => r.continuation ?? "-")) === JSON.stringify(["-", RETAINED]) && shape.view && shape.links === 0 && shape.notes === 0 && /Title unavailable/.test(shape.name ?? "") && !/Fix cache expiry/.test(shape.name ?? "") && /This view changed/.test(focus.announce) && focus.id === "h-timeline", JSON.stringify({ focus, shape }))
    reloaded = true
    await page.click("#timeline-notice-action")
    await page.waitForFunction(() => document.querySelectorAll("#family-list a").length === 2)
    const fresh = await focusOf(page)
    check(tag + "Reload Timeline reads a fresh first page and the links come", fresh.id === "h-timeline", JSON.stringify(fresh))
  })

  // 4. The boundary an entry has is the one it last showed: Back to the list and Forward again is not the changed view after a return found a shorter chain.
  let shorter = false
  state.timeline = request => { if (request.handle !== X) return own(request.handle); if (request.continuation === undefined) return withHandle(load("timeline/valid/retained-tracking-page-1.json"), X, "Fix cache expiry")
    const body = withHandle(load("timeline/valid/retained-tracking-page-2.json"), X, "Fix cache expiry"); return shorter ? { ...body, occurrences: body.occurrences.slice(0, 2) } : body }
  await run(async page => {
    await openSelf(page)
    await page.click("#more")
    await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 6)
    await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0) })
    await tabToChild(page, 1); await page.keyboard.press("Enter")
    await page.waitForFunction(() => !document.getElementById("return")!.hidden)
    shorter = true
    await viaKeyboardReturn(page)
    await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 5)
    await settle(page)
    await page.evaluate(() => history.back())
    await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
    await page.evaluate(() => history.forward())
    await page.waitForFunction(() => !document.getElementById("view-session")!.hidden || !document.getElementById("view-changed")!.hidden)
    await settle(page)
    const end = await page.evaluate(() => ({ session: !document.getElementById("view-session")!.hidden, changed: !document.getElementById("view-changed")!.hidden, rows: document.querySelectorAll("#journal .events > li").length, state: JSON.stringify(history.state) }))
    check(tag + "Back to the list and Forward after a return found a shorter chain shows that chain, not the changed view", end.session && !end.changed && end.rows === 5 && noCountsOrTimes(end.state), JSON.stringify(end))
  })

  // 5. Reload Timeline and Show later activity: the reader's own input ends the delayed focus and scroll.
  for (const input of ["none", "Tab"] as const) {
    let held: ReturnType<typeof gate> | undefined, holdReload = false
    reloaded = false
    state.timeline = request => request.handle !== X ? own(request.handle) : request.continuation === undefined ? (reloaded ? o3(X, Y, [C]) : withHandle(load("timeline/valid/retained-tracking-page-1.json"), X, "Fix cache expiry")) : titleless()
    state.hold = request => request.handle === X && held && (holdReload ? request.continuation === undefined : request.continuation !== undefined) ? held.wait : undefined
    await run(async page => {
      await openSelf(page)
      await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0) })
      // Show later activity, held: the answer is a witnessed body, and Reload Timeline is offered.
      held = gate(); holdReload = false
      await page.focus("#more"); await page.keyboard.press("Enter")
      for (let i = 0; i < 100 && !state.requests.some(r => r.continuation !== undefined); i++) await page.waitForTimeout(20)
      if (input === "Tab") await page.keyboard.press("Tab")
      const midFocus = await focusOf(page), midY = await scrollOf(page)
      held.release()
      await page.waitForFunction(() => document.getElementById("timeline-notice-action")!.textContent === "Reload Timeline")
      await settle(page)
      const noticeFocus = await focusOf(page), noticeY = await scrollOf(page)
      if (input === "none") check(tag + "Show later activity with no input: focus goes to Reload Timeline", noticeFocus.id === "timeline-notice-action" && noticeFocus.visible, JSON.stringify(noticeFocus))
      else check(tag + "Tab while Show later activity is held: focus is not pulled to Reload Timeline, and nothing scrolls", noticeFocus.id !== "timeline-notice-action" && noticeFocus.id !== "h-timeline" && noticeY === await clamped(page, midY), JSON.stringify({ midFocus: midFocus.id || midFocus.tag, noticeFocus, midY, noticeY, clamp: await clamped(page, midY) }))
      // Reload Timeline, held.
      reloaded = true; held = gate(); holdReload = true
      const target = await page.evaluate(() => { document.getElementById("timeline-notice-action")!.focus(); return document.activeElement?.id })
      await page.keyboard.press("Enter")
      for (let i = 0; i < 100 && state.requests.filter(r => r.continuation === undefined).length < 3; i++) await page.waitForTimeout(20)
      const holding = await focusOf(page)
      if (input === "Tab") await page.keyboard.press("Tab")
      const yBefore = await scrollOf(page)
      held.release()
      await page.waitForFunction(() => document.querySelectorAll("#family-list a").length === 2)
      await settle(page)
      const done = await focusOf(page), yAfter = await scrollOf(page)
      if (input === "none") {
        const ring = await ringOfActive(page)
        check(tag + "Reload Timeline with no input: focus stays on it while reading, then goes to the Timeline heading", target === "timeline-notice-action" && holding.id === "timeline-notice-action" && done.id === "h-timeline" && done.visible, JSON.stringify({ holding: holding.id, done }))
        check(tag + "...and that focus has a drawn ring when the heading is on screen", ring.ok || !ring.onScreen, JSON.stringify(ring))
      } else check(tag + "Tab while Reload Timeline is reading: focus is not pulled back to the Timeline heading and stays on a control the reader can see", done.id !== "h-timeline" && done.id !== "main" && done.visible, JSON.stringify({ done, yBefore, yAfter }))
    })
    state.hold = null
  }
}

/** The refreshed rail: both roots as they were (the Session read has had its title cleared by its unavailable statistics, so a rename would repaint the heading) and 67 more, the 69 a page can hold. */
const longRail = () => { const first = load("rail/valid/first-page.json"); return { ...first, rows: [{ ...first.rows[0], title: null }, ...first.rows.slice(1), ...Array.from({ length: 67 }, (_, i) => ({ handle: (i + 16).toString(16).padStart(64, "b"), title: `Another Session with a title that wraps ${i + 1}` }))] } }
const keyUntil = async (page: any, key: string, id: string, limit = 400) => { for (let i = 0; i < limit; i++) { if (await page.evaluate((want: string) => document.activeElement?.id === want, id)) return true; await page.keyboard.press(key) } return page.evaluate((want: string) => document.activeElement?.id === want, id) }

/** A control could not be reached the way a reader reaches it (visible, and what a pointer there hits); the trail says how it was tried. */
class Unreached extends Error {}
/** What is under the centre of the control's box, and whether that is the control (or inside it) with the whole box and its 6 px outline in the window. Nothing is scrolled for it. */
const hitTest = (page: any, selector: string) => page.evaluate((sel: string) => {
  const target = document.querySelector(sel) as HTMLElement, box = target.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2
  const inWindow = box.width > 0 && box.height > 0 && box.top >= 6 && box.bottom <= innerHeight - 6 && box.left >= 6 && box.right <= innerWidth - 6
  const point = x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight, under = point ? document.elementFromPoint(x, y) : null
  return { x, y, box: [Math.round(box.top), Math.round(box.bottom)], vh: innerHeight, inWindow, under: under ? (under.id || under.tagName) : null, ok: inWindow && !!under && target.contains(under) }
}, selector)
const activeOf = (page: any) => page.evaluate(() => { const a = document.activeElement as HTMLElement | null; return { id: a?.id || a?.tagName || "", child: [...document.querySelectorAll("#journal .child a")].indexOf(a as Element), y: Math.round(scrollY) } })
/** The page has stopped scrolling: its position is the same for three frames (the wait is on the state, not on a time). */
const scrollStill = (page: any) => page.waitForFunction(() => { const w = window as any, now = Math.round(scrollY); w.__still = now === w.__lastY ? (w.__still ?? 0) + 1 : 0; w.__lastY = now; return w.__still >= 3 }, undefined, { polling: "raf" })
/** A deliberate wheel (up when the control is above the window, down when below), a step at a time and never past the step that shows it, until a pointer at its centre would hit it with its
 *  whole outline in the window. Each step is confirmed to have reached the page as a wheel event. */
async function wheelUntilHit(page: any, selector: string, trail: string[]) {
  await page.evaluate(() => { const w = window as any; if (w.__wheels === undefined) { w.__wheels = 0; addEventListener("wheel", () => { w.__wheels++ }, { capture: true, passive: true }) } })
  const size = page.viewportSize()!
  await page.mouse.move(size.width / 2, size.height / 2)
  for (let step = 0; step < 80; step++) {
    const hit = await hitTest(page, selector)
    if (hit.ok) return
    const seen = await page.evaluate(() => (window as any).__wheels)
    const delta = hit.box[0] < 6 ? Math.max(-240, Math.min(-1, hit.box[0] - 30)) : Math.min(240, Math.max(1, hit.box[1] - (hit.vh - 30)))
    await page.mouse.wheel(0, delta)
    await page.waitForFunction((n: number) => (window as any).__wheels > n, seen)
    await scrollStill(page)
    trail.push(JSON.stringify({ how: "wheel", delta, for: selector, hit, now: await activeOf(page) }))
  }
  throw new Unreached(`no wheel brought ${selector} under the pointer`)
}
/** A real pointer click at the coordinates of a control that is visible, after a hit test says the point is the control. A control not visible is brought into view by the reader's wheel (never by the harness's scrolling), unless the route forbids it. */
async function pointerClick(page: any, selector: string, trail: string[], mayWheel: boolean) {
  let hit = await hitTest(page, selector)
  if (!hit.ok && mayWheel) { await wheelUntilHit(page, selector, trail); hit = await hitTest(page, selector) }
  trail.push(JSON.stringify({ how: "pointer click at the control's centre", selector, hit, now: await activeOf(page) }))
  if (!hit.ok) throw new Unreached(`${selector} is not what a pointer at its centre hits (under it: ${hit.under})`)
  await page.mouse.click(hit.x, hit.y)
}

/**
 * A reader deep in a Session goes up to Browse Sessions and closes it again, with the keyboard alone and with the pointer, with the list as it was (2 rows) and after Refresh Sessions
 * (69 rows): the same entry comes back at the same distance from the top of the window, with focus on the control they had, visible. DS-004 "Refresh Sessions".
 */
async function railTripCase({ width, height, double, tag }: Mode, problems: string[]) {
  if (width >= 700) return
  state.hold = null
  state.timeline = request => request.handle !== X ? own(request.handle) : withHandle(load(request.continuation === undefined ? "timeline/valid/retained-tracking-page-1.json" : "timeline/valid/retained-tracking-page-2.json"), X, "Fix cache expiry")
  const read = (page: any) => page.evaluate(() => {
    const rows = [...document.querySelectorAll("#journal .events > li")], at = rows.findIndex(row => row.getBoundingClientRect().bottom > 0), a = document.activeElement
    return { y: Math.round(window.scrollY), max: Math.round(document.documentElement.scrollHeight - innerHeight), entry: at, top: Math.round(at < 0 ? 0 : rows[at]!.getBoundingClientRect().top), child: [...document.querySelectorAll("#journal .child a")].indexOf(a as Element), active: a?.id ?? "",
      browseOut: document.getElementById("browse")!.getBoundingClientRect().bottom <= 0,
      collapsed: document.getElementById("rail")!.classList.contains("collapsed"), expanded: document.getElementById("browse")!.getAttribute("aria-expanded"), rows: document.querySelectorAll("#sessions a").length }
  })
  // "Deep" has to mean Browse Sessions is clearly out of view: the page keeps focus on a button the reader can still see, even partly (a refreshed list changes the page's height by a few
  // dozen px when it closes). In a window nearly as tall as the page, reaching the last child control scrolls only a little, so the reader is taken to the bottom of the page; the
  // check below asserts that Browse Sessions is out of view.
  const leaveBrowseBehind = async (page: any) => {
    await page.evaluate(() => { if (document.getElementById("browse")!.getBoundingClientRect().bottom > -100) window.scrollTo(0, document.documentElement.scrollHeight) })
    await settle(page)
  }
  for (const route of ["keyboard", "wheel then pointer", "Home then pointer"] as const) for (const refresh of [false, true]) {
    const label = `${tag}${route}, rail ${refresh ? "2 → 69" : "2 → 2"} rows: `
    state.rail = () => "rail/valid/first-page.json"
    const { context, page, problems: errs } = await openPage(width, double, height)
    const trail: string[] = []   // how each control was reached (method, what the pointer hit, what had focus), for a failure to be read from
    try {
      await openSelf(page)
      await page.click("#more")
      await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 6 && document.querySelectorAll("#journal .child a").length === 3)
      await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0) })
      check(label + "Tab reaches the last child control", await tabToChild(page, 2))
      await settle(page)
      await leaveBrowseBehind(page)
      const before = await read(page)
      check(label + "the reader is deep in the Session, with Browse Sessions out of view", before.y > 0 && before.entry >= 0 && before.child === 2 && before.browseOut, JSON.stringify(before))
      // Up to Browse Sessions and open it. By keyboard: Shift+Tab. By pointer, never with the harness scrolling for the reader: the real Home key (the page is then at its top, and
      // the place it keeps is the one before), or the reader's own wheel up (the place is then the new one, where the reader stopped), and then a click at the coordinates of the
      // button once a hit test says the point is the button.
      let place = before
      if (route === "keyboard") { check(label + "Shift+Tab reaches Browse Sessions", await keyUntil(page, "Shift+Tab", "browse")); trail.push(JSON.stringify({ how: "Shift+Tab", now: await activeOf(page) })); await page.keyboard.press("Enter") }
      else {
        if (route === "Home then pointer") { await page.keyboard.press("Home"); await page.waitForFunction(() => window.scrollY < 1); await scrollStill(page); trail.push(JSON.stringify({ how: "Home", now: await activeOf(page) })) }
        else {
          await wheelUntilHit(page, "#browse", trail); await scrollStill(page); await settle(page)
          place = await read(page)
          const wheels = trail.filter(step => step.includes('"how":"wheel"')).length
          check(label + "the reader's wheel took them up to Browse Sessions: the reading place is a new one, higher than where they were", wheels > 0 && place.y < before.y - 1 && place.entry >= 0, JSON.stringify({ wheels, before, place, trail }))
        }
        await pointerClick(page, "#browse", trail, false)
      }
      await page.waitForFunction(() => document.getElementById("browse")!.getAttribute("aria-expanded") === "true")
      await settle(page)
      const open = await read(page), openRing = await ringOfActive(page)
      check(label + "the list is open and focus is on Browse Sessions, on screen" + (route === "keyboard" ? " with its ring drawn" : ""), open.active === "browse" && !open.collapsed && openRing.onScreen && uncut(openRing) && (route !== "keyboard" || openRing.ok), JSON.stringify({ open, openRing, trail }))
      if (refresh) {
        state.rail = longRail
        if (route === "keyboard") { check(label + "Tab reaches Refresh Sessions", await keyUntil(page, "Tab", "rail-refresh")); trail.push(JSON.stringify({ how: "Tab", now: await activeOf(page) })); await page.keyboard.press("Enter") } else await pointerClick(page, "#rail-refresh", trail, true)
        await page.waitForFunction(() => document.querySelectorAll("#sessions a").length === 69)
        await settle(page)
        const ring = await ringOfActive(page)
        check(label + "Refresh Sessions keeps focus, on screen" + (route === "keyboard" ? " with its ring drawn" : ""), ring.id === "rail-refresh" && ring.onScreen && uncut(ring) && (route !== "keyboard" || ring.ok), JSON.stringify({ ring, trail }))
        // Back to Browse Sessions.
        if (route === "keyboard") check(label + "Shift+Tab reaches Browse Sessions again", await keyUntil(page, "Shift+Tab", "browse"))
      }
      if (route === "keyboard") await page.keyboard.press("Enter"); else await pointerClick(page, "#browse", trail, true)
      await page.waitForFunction(() => document.getElementById("browse")!.getAttribute("aria-expanded") === "false")
      await settle(page)
      const after = await read(page), ring = await ringOfActive(page)
      // When the refreshed list changes what is above the entry (the Session's title is cleared by the refresh, so the heading is shorter), the entry can be put back only by scrolling above the top of
      // the page: the place is then as near as the page allows, at its top. Only then, and only below the exact distance, is the entry not at the same distance.
      const atTopEdge = refresh && after.y === 0 && after.y + (after.top - place.top) < 0
      // The place kept is the one the reader was at when they pressed Browse Sessions: before they went up (keyboard, Home), or where their own wheel stopped.
      check(label + "after closing, the same entry is at the same distance from the top of the window (and, with the list as it was, the same scroll position)" + (route === "wheel then pointer" ? ", where the reader's wheel stopped (not where they were before)" : ""), after.collapsed && after.entry === place.entry && (Math.abs(after.top - place.top) <= 1 || atTopEdge) && (refresh || Math.abs(after.y - place.y) <= 1) && after.rows === (refresh ? 69 : 2), JSON.stringify({ before, place, after, atTopEdge, trail }))
      if (route === "wheel then pointer") {
        // The reader stopped where Browse Sessions shows with its whole outline, so it keeps focus (DS-004: a button keeps focus only with its whole indicator on screen).
        check(label + "Browse Sessions keeps focus, on screen with its whole outline", after.active === "browse" && ring.onScreen && uncut(ring), JSON.stringify({ after, ring, trail }))
      } else check(label + "focus is on the control the reader had, on screen" + (route === "keyboard" ? " with its ring drawn" : ""), after.child === 2 && ring.onScreen && uncut(ring) && (route !== "keyboard" || ring.ok), JSON.stringify({ after, ring, trail }))
    } catch (error) {
      if (!(error instanceof Unreached)) throw error
      check(label + "every control was reached the way a reader reaches it (visible, and what a pointer there hits)", false, JSON.stringify({ error: error.message, trail }))
    } finally { await context.close() }
    check(label + "no console or CSP error", errs.length === 0, errs.join(" | "))
  }

  // Switching Session while the list is open: the old Session's place is not pulled back to, in the new one or later.
  state.rail = () => "rail/valid/first-page.json"
  const { context, page, problems: errs } = await openPage(width, double, height)
  try {
    await openSelf(page)
    await page.click("#more")
    await page.waitForFunction(() => document.querySelectorAll("#journal .child a").length === 3)
    await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0) })
    await tabToChild(page, 2)
    await settle(page)
    await leaveBrowseBehind(page)
    const deep = await read(page)
    await page.click("#browse")
    await page.waitForFunction(() => document.getElementById("browse")!.getAttribute("aria-expanded") === "true")
    await page.evaluate(() => { const rows = [...document.querySelectorAll("#sessions a")] as HTMLElement[]; rows.find(row => !row.hasAttribute("aria-current"))!.click() })
    await page.waitForFunction(() => document.getElementById("rail")!.classList.contains("collapsed") && document.getElementById("h-session")!.textContent !== "")
    await settle(page)
    const other = await read(page)
    await page.click("#browse"); await page.waitForFunction(() => document.getElementById("browse")!.getAttribute("aria-expanded") === "true")
    await page.click("#browse"); await page.waitForFunction(() => document.getElementById("browse")!.getAttribute("aria-expanded") === "false")
    await settle(page)
    const again = await read(page)
    check(tag + "after switching Session with the list open, neither the new Session nor opening and closing the list again goes back to the old place", deep.y > 0 && other.child === -1 && other.active === "h-session" && Math.abs(again.y - other.y) <= 1 && deep.browseOut, JSON.stringify({ deep, other, again }))
  } finally { await context.close() }
  check(tag + "no console or CSP error (switch)", errs.length === 0, errs.join(" | "))
}

/**
 * Browse Sessions closing with the button at the window's edge (DS-004: a focus indicator cut by the window's edge is no indicator). The reader's place is put back exactly (the same
 * entry at the same distance from the top). If the button's whole outline (its box and the 6 px the outline is drawn outside it) is on screen it keeps focus; if the window's top edge
 * cuts it, focus goes without moving the place to the control the reader had in the pane when they can see it, else to an entry or the heading they can see, with its whole outline on screen.
 */
async function browseEdgeCase({ width, height, double, tag }: Mode) {
  if (width >= 700) return
  state.hold = null
  state.rail = () => "rail/valid/first-page.json"
  state.timeline = request => request.handle !== X ? own(request.handle) : withHandle(load(request.continuation === undefined ? "timeline/valid/retained-tracking-page-1.json" : "timeline/valid/retained-tracking-page-2.json"), X, "Fix cache expiry")
  const read = (page: any) => page.evaluate(() => {
    const rows = [...document.querySelectorAll("#journal .events > li")], at = rows.findIndex(row => row.getBoundingClientRect().bottom > 0), a = document.activeElement as HTMLElement
    const browse = document.getElementById("browse")!.getBoundingClientRect()
    return { y: Math.round(window.scrollY), entry: at, top: Math.round(at < 0 ? 0 : rows[at]!.getBoundingClientRect().top), active: a?.id ?? "", tag: a?.tagName ?? "", inPane: !!a && document.getElementById("view-session")!.contains(a),
      child: [...document.querySelectorAll("#journal .child a")].indexOf(a), browse: { top: Math.round(browse.top * 10) / 10, bottom: Math.round(browse.bottom * 10) / 10 }, vh: innerHeight,
      expanded: document.getElementById("browse")!.getAttribute("aria-expanded") }
  })
  for (const edge of ["partly", "wholly"] as const) {
    const label = `${tag}Browse Sessions ${edge} in the window when the list closes: `
    const { context, page, problems: errs } = await openPage(width, double, height)
    try {
      await openSelf(page)
      await page.click("#more")
      await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 6 && document.querySelectorAll("#journal .child a").length === 3)
      await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0) })
      check(label + "Tab reaches the last child control", await tabToChild(page, 2))
      await settle(page)
      // The reader reads with the button cut by the top edge of the window (20 px of it above the edge), or with it wholly shown at the top of the page.
      await page.evaluate((cut: boolean) => { const top = document.getElementById("browse")!.getBoundingClientRect().top; window.scrollTo(0, cut ? window.scrollY + top + 20 : 0) }, edge === "partly")
      await settle(page)
      const before = await read(page)
      const shown = before.browse.top >= 6 && before.browse.bottom <= before.vh - 6
      check(label + "the reader's window shows the button " + edge + " (its top edge " + before.browse.top + ", its bottom edge " + before.browse.bottom + ") and an entry",
        before.entry >= 0 && (edge === "partly" ? before.browse.top < 0 && before.browse.bottom > 0 : shown), JSON.stringify(before))
      check(label + "Shift+Tab reaches Browse Sessions", await keyUntil(page, "Shift+Tab", "browse"))
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => document.getElementById("browse")!.getAttribute("aria-expanded") === "true")
      await settle(page)
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => document.getElementById("browse")!.getAttribute("aria-expanded") === "false")
      await settle(page)
      const after = await read(page), ring = await ringOfActive(page)
      check(label + "after closing, the same entry is at the same distance from the top of the window, and the page is where it was",
        after.expanded === "false" && after.entry === before.entry && Math.abs(after.top - before.top) <= 1 && Math.abs(after.y - before.y) <= 1, JSON.stringify({ before, after }))
      if (edge === "partly") {
        check(label + "the button is still cut by the window's edge, so this is the case under test (its outline's top edge " + (after.browse.top - ring.reach) + ")", after.browse.top - ring.reach < 0 && after.browse.bottom > 0, JSON.stringify(after.browse))
        check(label + "focus left the button for a control of the pane, with its whole outline on screen and drawn (no edge of it cut)",
          after.active !== "browse" && after.inPane && ring.ok && uncut(ring), JSON.stringify({ after, ring }))
      } else {
        check(label + "the button keeps focus, its whole outline on screen and drawn (no edge of it cut)", after.active === "browse" && ring.ok && uncut(ring), JSON.stringify({ after, ring }))
      }
    } finally { await context.close() }
    check(label + "no console or CSP error", errs.length === 0, errs.join(" | "))
  }
}

/** Real core, owner, listener and Chrome: fixture-only coverage cannot exercise owner-produced page splits. */
async function realOwnerPairCase() {
  const owner = await openRouteAssembly({ skills: [{ id: "alpha", name: "alpha", description: "fixture skill", content: "Alpha body" }] })
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  const entryReads: Array<{ handle: string; entry: string }> = []
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/catalog/session/entry" && request.method() === "POST") entryReads.push(request.postDataJSON())
  })
  const id = "ses_paired_browser"
  const tool = async (callId: string, name: string, status: "completed" | "error" = "completed", input: unknown = { command: "true" }) =>
    owner.call(id, "reviewer", callId, name, input, status)
  try {
    owner.session({ id, created: 1000, title: "Title paired_browser" })
    owner.session({ id: "ses_pair_child", parentID: id, created: 1_900_000_000_000, title: "Title pair child" })
    for (let i = 0; i < 20; i++) {
      await tool("ordinary-" + i, "shell")
      await Bun.sleep(5)
    }
    await tool("failed-skill", "skill", "error", { id: "alpha" })
    await Bun.sleep(5)
    await tool("historical-subagent", "subagent", "completed", { description: "No requested agent was captured." })
    await Bun.sleep(5)
    await tool("new-named-subagent-error", "subagent", "error", { agent: "investigator", description: "Named request that failed." })
    await Bun.sleep(5)
    await owner.claim(id, "An independently recorded event before the page boundary.")
    await Bun.sleep(5)
    const ordinary = { sessionID: id, agent: "reviewer", messageID: "overlap-message", id: "ordinary-boundary",
      tool: "ordinary-boundary", input: { command: "echo ordinary" } }
    const failed = { sessionID: id, agent: "reviewer", messageID: "overlap-message", id: "error-boundary",
      tool: "error-boundary", input: { command: "echo error" } }
    await owner.f.hooks.get("execute.before")(ordinary)
    await Bun.sleep(5)
    await owner.f.hooks.get("execute.before")(failed)
    await Bun.sleep(5)
    await owner.claim(id, "An interleaved event separates the overlapping tool phases.")
    await Bun.sleep(5)
    await owner.f.hooks.get("execute.after")({ ...ordinary, status: "completed", result: { content: "done" } })
    await Bun.sleep(5)
    await owner.f.hooks.get("execute.after")({ ...failed, status: "error", error: { message: "not retained in the Timeline" } })
    for (let i = 0; i < 25; i++) {
      await tool("later-" + i, i === 24 ? "read" : "shell")
      await Bun.sleep(5)
    }
    const loneRequestedStart = { sessionID: id, agent: "reviewer", messageID: "lone-subagent-message", id: "lone-named-subagent",
      tool: "subagent", input: { agent: "researcher", description: "Start-only named request." } }
    await owner.f.hooks.get("execute.before")(loneRequestedStart)
    const observations = owner.observationRows(id)
    const observationId = (callId: string, phase: string) => {
      const row = observations.find(candidate => {
        const record = JSON.parse(candidate.data)
        return record.data.call_id === callId && record.data.phase === phase
      })
      if (!row) throw new Error("Missing real observation for " + callId + " " + phase)
      return row.id
    }
    await owner.f.invoke("record", { operation: "add", kind: "claim", statement: "Citation to both tool phases.",
      evidence_ids: [observationId("ordinary-boundary", "started"), observationId("ordinary-boundary", "finished")] }, id, "author")

    const catalog = (await owner.post("/catalog/sessions", {})).json
    const session = catalog.rows.find((row: { title: string | null }) => row.title === "Title paired_browser")
    const firstBody = (await owner.post("/catalog/session/timeline", { handle: session.handle })).json
    const secondBody = (await owner.post("/catalog/session/timeline", { handle: session.handle, continuation: firstBody.continuation })).json
    const thirdBody = (await owner.post("/catalog/session/timeline", { handle: session.handle, continuation: secondBody.continuation })).json
    const findPhase = (body: any, name: string, kind: string) => body.occurrences.find((item: any) =>
      item.occurrence === "fact" && item.fact.kind === kind && item.fact.tool === name)
    const ordinaryStart = findPhase(firstBody, "ordinary-boundary", "tool-started")
    const errorStart = findPhase(firstBody, "error-boundary", "tool-started")
    const ordinaryFinish = findPhase(secondBody, "ordinary-boundary", "tool-finished")
    const errorFinish = findPhase(secondBody, "error-boundary", "tool-finished")
    const failedSkillStart = findPhase(firstBody, "skill", "tool-started")
    const failedSkillFinish = findPhase(firstBody, "skill", "tool-finished")
    const namedSubagentStart = firstBody.occurrences.find((item: any) => item.occurrence === "fact" &&
      item.fact.kind === "tool-started" && item.fact.tool === "subagent" && item.requested_subagent === "investigator")
    const namedSubagentFinish = firstBody.occurrences.find((item: any) => item.occurrence === "fact" &&
      item.fact.kind === "tool-finished" && item.fact.tool === "subagent" && item.requested_subagent === "investigator")
    const historicalSubagent = firstBody.occurrences.find((item: any) => item.occurrence === "fact" &&
      item.fact.kind === "tool-started" && item.fact.tool === "subagent" && item.requested_subagent === null)
    const loneSubagent = thirdBody.occurrences.find((item: any) => item.occurrence === "fact" &&
      item.fact.kind === "tool-started" && item.fact.tool === "subagent" && item.requested_subagent === "researcher")
    check("[real owner] page boundary contains both overlapping starts and both finishes on the continuation",
      firstBody.continuation !== null && !!ordinaryStart && !!errorStart && !!ordinaryFinish && !!errorFinish &&
      ordinaryFinish.paired_entry === ordinaryStart.fact.entry && errorFinish.paired_entry === errorStart.fact.entry &&
      ordinaryFinish.fact.status === "completed" && errorFinish.fact.status === "error", JSON.stringify({
        first: firstBody.occurrences.length, second: secondBody.occurrences.length, continuation: !!firstBody.continuation,
        ordinary: !!ordinaryStart && !!ordinaryFinish, error: !!errorStart && !!errorFinish,
      }))
    check("[real owner] failed skill phases on the first page remain paired with no invented skill label",
      !!failedSkillStart && !!failedSkillFinish && failedSkillFinish.paired_entry === failedSkillStart.fact.entry &&
      failedSkillFinish.fact.status === "error" && failedSkillStart.recorded_skill === null && failedSkillFinish.recorded_skill === null,
      JSON.stringify({ start: !!failedSkillStart, finish: !!failedSkillFinish, status: failedSkillFinish?.fact.status,
        startSkill: failedSkillStart?.recorded_skill, finishSkill: failedSkillFinish?.recorded_skill }))
    check("[real owner] new requested role is distinct from its caller; an unnamed earlier call remains unavailable",
      !!namedSubagentStart && !!namedSubagentFinish && namedSubagentStart.fact.agent === "reviewer" &&
      namedSubagentStart.requested_subagent === "investigator" && namedSubagentFinish.requested_subagent === "investigator" &&
      !!historicalSubagent && historicalSubagent.requested_subagent === null, JSON.stringify({
        named: !!namedSubagentStart && !!namedSubagentFinish, caller: namedSubagentStart?.fact.agent,
        requested: namedSubagentStart?.requested_subagent, historical: historicalSubagent?.requested_subagent,
      }))
    check("[real owner] family note and paging keep the owner occurrence count unchanged",
      firstBody.occurrences.length === 50 && secondBody.occurrences.length === 50 && thirdBody.occurrences.length === 5 &&
      !!firstBody.continuation && !!secondBody.continuation && thirdBody.continuation === null &&
      !!loneSubagent &&
      thirdBody.occurrences.filter((item: any) => item.occurrence === "note").length === 1,
      JSON.stringify({ pages: [firstBody.occurrences.length, secondBody.occurrences.length, thirdBody.occurrences.length],
        loneRequested: loneSubagent?.requested_subagent, notes: thirdBody.occurrences.filter((item: any) => item.occurrence === "note").length }))

    await page.goto(owner.origin + "/journal")
    await page.waitForFunction(() => document.querySelectorAll("#sessions a").length > 0)
    await clickRail(page, "#sessions a:first-of-type .name")
    try { await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length > 0 && !document.getElementById("more")!.hidden || !document.getElementById("timeline-notice")!.hidden) }
    catch { throw new Error("real-owner first page not shown: " + (await page.locator("body").innerText()).slice(0, 1200)) }
    const before = await page.evaluate((names: string[]) => {
      const rows = [...document.querySelectorAll("#journal .events > li")]
      const find = (name: string) => rows.find(row => row.textContent?.includes("Tool: " + name))
      const ordinary = find(names[0]!), error = find(names[1]!)
      return { rows: rows.length, phases: document.querySelectorAll("#journal .phase-result").length, ordinaryStart: !!ordinary, errorStart: !!error,
        ordinaryButtons: ordinary?.querySelectorAll(".phase-details button").length,
        errorButtons: error?.querySelectorAll(".phase-details button").length,
        skillHeadline: [...rows].find(row => row.textContent?.includes("Tool: skill · Skill name unavailable"))?.textContent,
        skillWarn: [...rows].some(row => !!row.querySelector(".entry.warn") && row.textContent?.includes("Tool: skill · Skill name unavailable")),
        namedRole: [...rows].find(row => row.textContent?.includes("Requested subagent: investigator"))?.textContent,
        namedCaller: [...rows].find(row => row.textContent?.includes("Requested subagent: investigator"))?.querySelector(".actor")?.textContent,
        namedRoleCount: [...rows].find(row => row.textContent?.includes("Requested subagent: investigator"))?.querySelectorAll(".requested-subagent").length,
        historicalRole: [...rows].find(row => row.textContent?.includes("Requested subagent unavailable"))?.textContent,
        requestedLinks: [...rows].filter(row => row.querySelector(".requested-subagent a")).length,
        calls: [...rows].filter(row => row.querySelector(".phase-result")).length,
        ordinaryTop: ordinary?.getBoundingClientRect().top }
    }, ["ordinary-boundary", "error-boundary"])
    check("[real owner] first page presents both overlapping starts and keeps the failed skill name unknown",
      firstBody.occurrences.length === 50 && before.rows < firstBody.occurrences.length && before.ordinaryStart && before.errorStart && before.ordinaryButtons === 1 && before.errorButtons === 1 &&
      !!before.skillHeadline && before.skillWarn && !!before.namedRole && before.namedCaller === "Caller: reviewer" &&
      before.namedRoleCount === 1 && !!before.historicalRole && before.requestedLinks === 0 && before.calls === 23, JSON.stringify(before))
    await page.locator("#more").focus()
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => document.querySelectorAll("#journal .phase-result").length === 49 && !document.getElementById("more")!.hidden)
    const after = await page.evaluate((names: string[]) => {
      const rows = [...document.querySelectorAll("#journal .events > li")]
      const find = (name: string) => rows.find(row => row.textContent?.includes("Tool: " + name))
      const ordinary = find(names[0]!), error = find(names[1]!)
      return { rows: rows.length, phases: document.querySelectorAll("#journal .phase-result").length,
        ordinary: ordinary?.querySelector(".phase-result")?.textContent, error: error?.querySelector(".phase-result")?.textContent,
        ordinaryTimes: [...(ordinary?.querySelectorAll(".phase-time-label") ?? [])].map(label => label.textContent),
        ordinaryButtons: ordinary?.querySelectorAll(".phase-details button").length, errorButtons: error?.querySelectorAll(".phase-details button").length,
        focusedMore: document.activeElement?.id === "more", ordinaryTop: ordinary?.getBoundingClientRect().top }
    }, ["ordinary-boundary", "error-boundary"])
    check("[real owner] continuation groups ordinary/error calls and leaves focus on the still-available continuation",
      after.rows === before.rows + 24 && after.phases === before.phases + 26 && /Host outcome: completed/.test(after.ordinary ?? "") &&
      /Host outcome: error/.test(after.error ?? "") && JSON.stringify(after.ordinaryTimes) === JSON.stringify(["Started", "Finished"]) &&
      after.ordinaryButtons === 2 && after.errorButtons === 2 && after.focusedMore, JSON.stringify({ before, after }))

    await page.locator("#more").focus()
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => document.getElementById("more")!.hidden && document.querySelectorAll("#journal .phase-result").length === 50 &&
      document.querySelectorAll("#journal .events > li.note").length === 1)
    const finalCounts = await page.evaluate(() => {
      const rows = [...document.querySelectorAll("#journal .events > li")]
      const readKind = rows.find(row => row.textContent?.includes("Tool: read"))?.querySelector(".kind")
      return { rows: rows.length, calls: document.querySelectorAll("#journal .phase-result").length,
        familyNotes: document.querySelectorAll("#journal .events > li.note").length, moreHidden: document.getElementById("more")!.hidden,
        read: readKind ? { heading: readKind.textContent, transform: getComputedStyle(readKind).textTransform } : null }
    })
    check("[real owner] role labels add no calls or family notes to the complete history",
      finalCounts.rows === 55 && finalCounts.calls === 50 && finalCounts.familyNotes === 1 && finalCounts.moreHidden &&
      finalCounts.read?.heading === "Tool call · read" && finalCounts.read.transform === "none", JSON.stringify(finalCounts))
    const loneRequestView = await page.evaluate(() => {
      const row = [...document.querySelectorAll("#journal .events > li")].find(item => item.textContent?.includes("Requested subagent: researcher"))
      return { requested: row?.querySelector(".requested-subagent")?.textContent,
        caller: row?.querySelector(".actor")?.textContent,
        times: [...(row?.querySelectorAll(".phase-time-label") ?? [])].map(label => label.textContent),
        details: row?.querySelectorAll(".phase-details button").length,
        phaseResult: !!row?.querySelector(".phase-result"),
        running: /running/i.test(row?.textContent ?? "") }
    })
    check("[real owner] a named start-only phase uses its own role without inventing a finish or recipient",
      loneRequestView.requested === "Requested subagent: researcher" && loneRequestView.caller === "Caller: reviewer" &&
      JSON.stringify(loneRequestView.times) === JSON.stringify(["Started"]) && loneRequestView.details === 1 &&
      !loneRequestView.phaseResult && !loneRequestView.running, JSON.stringify(loneRequestView))

    const ordinaryRow = page.locator("#journal .events > li").filter({ hasText: "Tool: ordinary-boundary" }).first()
    const ordinaryButtons = ordinaryRow.locator(".phase-details button")
    await ordinaryButtons.nth(0).focus()
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => [...document.querySelectorAll("#journal .phase-details button")].some(button =>
      button.textContent === "Start details" && button.getAttribute("aria-expanded") === "true"))
    await ordinaryButtons.nth(1).focus()
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => [...document.querySelectorAll("#journal .phase-details button")].some(button =>
      button.textContent === "Finish details" && button.getAttribute("aria-expanded") === "true"))
    await page.waitForFunction(() => document.querySelectorAll("#journal .phase-detail h3").length === 2)
    const phaseEvidence = await page.evaluate((reads: Array<{ handle: string; entry: string }>) => ({
      buttons: [...document.querySelectorAll("#journal .events > li")].find(row => row.textContent?.includes("Tool: ordinary-boundary"))
        ?.querySelectorAll(".phase-details button").length,
      labels: [...document.querySelectorAll("#journal .phase-detail h3")].map(node => node.textContent),
      focused: document.activeElement?.getAttribute("aria-label"),
      entryIds: reads.slice(-2).map(read => read.entry),
    }), entryReads)
    check("[real owner] independent Start details and Finish details read only their exact phase entries",
      phaseEvidence.buttons === 2 && phaseEvidence.labels.length === 2 &&
      phaseEvidence.entryIds.includes(ordinaryStart.fact.entry) && phaseEvidence.entryIds.includes(ordinaryFinish.fact.entry) &&
      /Finish details · Tool: ordinary-boundary · Recorded/.test(phaseEvidence.focused ?? ""), JSON.stringify(phaseEvidence))

    const namedRow = page.locator("#journal .events > li").filter({ hasText: "Requested subagent: investigator" }).first()
    const namedButtons = namedRow.locator(".phase-details button")
    const namedNames = await namedButtons.evaluateAll((buttons: HTMLButtonElement[]) => buttons.map(button => ({
      text: button.textContent, name: button.getAttribute("aria-label"),
    })))
    await namedButtons.nth(0).focus()
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => [...document.querySelectorAll("#journal .phase-details button")].some(button =>
      button.textContent === "Start details" && button.getAttribute("aria-expanded") === "true" &&
      button.closest("li")?.textContent?.includes("Requested subagent: investigator")))
    await namedButtons.nth(1).focus()
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => [...document.querySelectorAll("#journal .phase-details button")].some(button =>
      button.textContent === "Finish details" && button.getAttribute("aria-expanded") === "true" &&
      button.closest("li")?.textContent?.includes("Requested subagent: investigator")))
    await page.waitForFunction(() => document.querySelectorAll("#journal .phase-detail .phase-caller").length === 2)
    const namedEvidence = await page.evaluate((reads: Array<{ handle: string; entry: string }>) => ({
      names: [...document.querySelectorAll("#journal .events > li")].filter(row => row.textContent?.includes("Requested subagent: investigator"))
        .map(row => row.querySelector(".requested-subagent")?.textContent),
      phaseNames: [...document.querySelectorAll("#journal .phase-detail .requested-subagent")].map(node => node.textContent),
      callers: [...document.querySelectorAll("#journal .phase-detail .phase-caller")].map(node => node.textContent),
      start: [...document.querySelectorAll("#journal .phase-details button")].find(button => button.textContent === "Start details" &&
        button.closest("li")?.textContent?.includes("Requested subagent: investigator"))?.getAttribute("aria-expanded"),
      finish: [...document.querySelectorAll("#journal .phase-details button")].find(button => button.textContent === "Finish details" &&
        button.closest("li")?.textContent?.includes("Requested subagent: investigator"))?.getAttribute("aria-expanded"),
      entries: reads.slice(-2).map(read => read.entry),
      navigationState: JSON.stringify(history.state),
      href: location.href,
    }), entryReads)
    check("[real owner] the grouped card names the requested role once while phase details retain caller and exact entry",
      namedNames.length === 2 && namedNames.every(entry => entry.name?.includes("Tool: subagent · Recorded") && entry.name?.includes(entry.text ?? "")) &&
      namedEvidence.names.length === 1 && namedEvidence.names[0] === "Requested subagent: investigator" && namedEvidence.phaseNames.length === 0 &&
      namedEvidence.callers.length === 2 && namedEvidence.callers.every(caller => caller === "Caller: reviewer") &&
      namedEvidence.start === "true" && namedEvidence.finish === "true" &&
      namedEvidence.entries.includes(namedSubagentStart.fact.entry) && namedEvidence.entries.includes(namedSubagentFinish.fact.entry) &&
      !namedEvidence.navigationState.includes("investigator") && !namedEvidence.href.includes("investigator"),
      JSON.stringify({ namedNames, namedEvidence }))
    const citationRow = page.locator("#journal .events > li").filter({ hasText: "Citation to both tool phases." }).first()
    await citationRow.locator("button.disclose").focus()
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => [...document.querySelectorAll("#journal .events > li")].some(row =>
      row.textContent?.includes("Citation to both tool phases.") && row.querySelectorAll(".detail a").length === 2))
    for (const [index, phaseLabel, entry] of [
      [0, "Start details · Tool: ordinary-boundary · Recorded", ordinaryStart.fact.entry],
      [1, "Finish details · Tool: ordinary-boundary · Recorded", ordinaryFinish.fact.entry],
    ] as const) {
      const citation = citationRow.locator(".detail a").nth(index)
      await citation.focus()
      await page.keyboard.press("Enter")
      await page.waitForFunction((prefix: string) => (document.activeElement as HTMLElement | null)?.getAttribute("aria-label")?.startsWith(prefix) === true, phaseLabel)
      const landed = await page.evaluate((reads: Array<{ entry: string }>) => ({
        entry: reads.at(-1)?.entry,
        active: document.activeElement?.getAttribute("aria-label"),
        controls: document.activeElement?.getAttribute("aria-controls"),
        rows: document.querySelectorAll("#journal .events > li").length,
      }), entryReads)
      check(`[real owner] citation to ${index === 0 ? "start" : "finish"} opens and focuses only that exact phase`,
        landed.entry === entry && landed.active?.startsWith(phaseLabel) === true && landed.controls === "en-" + entry && landed.rows > 0,
        JSON.stringify(landed))
      await page.click("#return")
      await page.waitForFunction(() => [...document.querySelectorAll("#journal .events > li")].some(row =>
        row.textContent?.includes("Citation to both tool phases.") && row.querySelectorAll(".detail a").length === 2))
      const returnedToCitation = await page.evaluate((linkIndex: number) => {
        const row = [...document.querySelectorAll("#journal .events > li")].find(item => item.textContent?.includes("Citation to both tool phases."))
        return !!row && document.activeElement === row.querySelectorAll(".detail a")[linkIndex]
      }, index)
      check(`[real owner] returning from ${index === 0 ? "start" : "finish"} preserves its exact invoking citation link`, returnedToCitation)
    }
    for (const double of [false, true]) {
      const narrow = await context.newPage()
      await narrow.setViewportSize({ width: 320, height: 800 })
      if (double) await narrow.route(owner.origin + "/journal", async (route: any) => {
        const response = await route.fetch()
        const adjusted = doubledPage(await response.text(), response.headers())
        await route.fulfill({ response, headers: adjusted.headers, body: adjusted.body })
      })
      await narrow.goto(owner.origin + "/journal")
      await narrow.waitForFunction(() => document.querySelectorAll("#sessions a").length > 0)
      await clickRail(narrow, "#sessions a:first-of-type .name")
      await narrow.waitForFunction(() => document.querySelectorAll("#journal .events > li").length > 0 && !document.getElementById("more")!.hidden)
      while (await narrow.locator("#more").isVisible()) {
        await narrow.locator("#more").focus()
        await narrow.keyboard.press("Enter")
        await narrow.waitForFunction(() => document.getElementById("more")!.hidden ||
          document.querySelector("#announce")?.textContent?.includes("later entries added"))
        if (await narrow.locator("#more").isHidden()) break
      }
      const roleRow = narrow.locator("#journal .events > li").filter({ hasText: "Requested subagent: investigator" }).first()
      const controls = roleRow.locator(".phase-details button")
      await controls.nth(0).focus()
      await narrow.keyboard.press("Enter")
      await controls.nth(1).focus()
      await narrow.keyboard.press("Enter")
      await narrow.waitForFunction(() => {
        const row = [...document.querySelectorAll("#journal .events > li")].find(item => item.textContent?.includes("Requested subagent: investigator"))
        return !!row && row.querySelectorAll(".phase-detail .phase-caller").length === 2 &&
          [...row.querySelectorAll(".phase-details button")].every(button => button.getAttribute("aria-expanded") === "true")
      })
      const narrowView = await narrow.evaluate(() => {
        const roleRow = [...document.querySelectorAll("#journal .events > li")].find(row => row.textContent?.includes("Requested subagent: investigator"))
        return { width: document.documentElement.scrollWidth, viewport: innerWidth,
        overflow: [...document.querySelectorAll("body *")].filter(node => {
          const rect = node.getBoundingClientRect()
          return rect.width > 0 && (rect.right > innerWidth + 1 || rect.left < -1 || node.scrollWidth > node.clientWidth + 1)
        }).slice(0, 12).map(node => ({ tag: node.tagName, id: (node as HTMLElement).id, className: (node as HTMLElement).className,
          right: Math.round(node.getBoundingClientRect().right), scroll: node.scrollWidth, client: node.clientWidth,
          text: node.textContent?.slice(0, 80) })),
        names: [...document.querySelectorAll("#journal .events > li")].filter(row => row.textContent?.includes("Requested subagent: investigator"))
          .map(row => row.querySelector(".requested-subagent")?.textContent),
        phaseNames: [...document.querySelectorAll("#journal .phase-detail .requested-subagent")].map(node => node.textContent),
        callers: [...document.querySelectorAll("#journal .phase-detail .phase-caller")].map(node => node.textContent),
        buttons: [...(roleRow?.querySelectorAll(".phase-details button") ?? [])].map(button => {
          const rect = button.getBoundingClientRect()
          return { label: button.textContent, width: rect.width, height: rect.height }
        }),
        outcome: [...document.querySelectorAll("#journal .phase-result")].find(node => node.closest("li")?.textContent?.includes("Requested subagent: investigator"))?.textContent,
        }
      })
      check("[real owner] 320px" + (double ? " doubled-text" : "") + " retains caller, requested role, outcome and both phase controls without overflow",
        narrowView.width === narrowView.viewport && narrowView.names.length === 1 &&
        narrowView.names[0] === "Requested subagent: investigator" && narrowView.phaseNames.length === 0 &&
        narrowView.callers.length === 2 && narrowView.callers.every(caller => caller === "Caller: reviewer") &&
        /Host outcome: error/.test(narrowView.outcome ?? "") &&
        narrowView.buttons.some(button => button.label === "Start details" && button.width >= 24 && button.height >= 24) &&
        narrowView.buttons.some(button => button.label === "Finish details" && button.width >= 24 && button.height >= 24),
        JSON.stringify(narrowView))
      await narrow.close()
    }
    await page.goBack()
    await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
    await page.goForward()
    await page.waitForFunction(() => !document.getElementById("view-session")!.hidden &&
      [...document.querySelectorAll("#journal .phase-detail h3")].filter(node => /^(Start|Finish) phase/.test(node.textContent ?? "")).length === 4)
    const returnedPair = await page.evaluate(() => ({
      labels: [...document.querySelectorAll("#journal .phase-detail h3")].map(node => node.textContent),
      requested: [...document.querySelectorAll("#journal .events > li")].filter(row => row.textContent?.includes("Requested subagent: investigator"))
        .map(row => row.querySelector(".requested-subagent")?.textContent),
      phaseCount: document.querySelectorAll("#journal .phase-result").length,
    }))
    check("[real owner] Back and Forward restore the same two-phase disclosure on its start row",
      returnedPair.labels.length === 4 && returnedPair.requested.length === 1 &&
      returnedPair.requested[0] === "Requested subagent: investigator" && returnedPair.phaseCount >= 50, JSON.stringify(returnedPair))
  } finally {
    await context.close()
    await owner.close()
  }
}

try {
  for (const mode of [{ width: 1280, height: 800, double: false, tag: "[1280x800] " }, { width: 320, height: 800, double: false, tag: "[320x800] " }, { width: 320, height: 800, double: true, tag: "[320x800, text doubled] " },
    { width: 320, height: 2600, double: false, tag: "[320x2600] " }, { width: 320, height: 2600, double: true, tag: "[320x2600, text doubled] " }]) {
    const { width, height, double, tag } = mode
    state.requests.length = 0; state.hold = null; state.rail = () => "rail/valid/first-page.json"
    state.timeline = wholeTimeline
    const { context, page, problems } = await openPage(width, double, height)
    await openSelf(page)
    const size = (await layoutOf(page)).body
    check(tag + "the text is " + (double ? "doubled (body 32 px)" : "at its own size (body 16 px)"), size === (double ? 32 : 16), String(size))

    // A split raw pair is regrouped only after the real continuation is read;
    // its finish remains independently inspectable from the start-position row.
    state.timeline = request => request.handle !== X ? own(request.handle) : withHandle(load("timeline/valid/retained-paired-skill.json"), X, "Fix cache expiry")
    const paired = await openPage(width, double, height)
    await openSelf(paired.page)
    await paired.page.waitForFunction(() => document.querySelectorAll("#journal .phase-result").length === 1)
    const pairView = await paired.page.evaluate(() => ({
      skill: [...document.querySelectorAll("#journal .events > li")].find(li => li.querySelector(".phase-result"))?.querySelector(".kind")?.textContent,
      skillTransform: getComputedStyle([...document.querySelectorAll("#journal .events > li")].find(li => li.querySelector(".phase-result"))
        ?.querySelector(".kind") as Element).textTransform,
      calls: document.querySelectorAll("#journal .phase-result").length,
      finishes: [...document.querySelectorAll("#journal .kind")].filter(n => n.textContent === "Tool finished").length,
      noteRemains: !!document.querySelector("#journal .note"),
      chronology: document.querySelector(".phase-result")?.textContent,
      phaseTimes: [...(document.querySelector(".phase-result")?.closest("li")?.querySelectorAll(".phase-time-label") ?? [])].map(label => label.textContent),
      finishDate: document.querySelector(".phase-result")?.closest("li")?.querySelector(".phase-date")?.textContent,
      detailButtons: [...document.querySelectorAll("#journal .events > li")].find(li => li.querySelector(".phase-result"))?.querySelectorAll("button.disclose").length,
      phaseOnlyButtons: document.querySelectorAll("#journal .phase-entry").length,
    }))
    check(tag + "paired phases make one skill headline at the start position, retain finish chronology and its own entry control",
      pairView.skill === "Skill requested: review-skill" && pairView.calls === 1 && pairView.finishes === 0 && pairView.noteRemains &&
      /Host outcome: completed/.test(pairView.chronology ?? "") && /Relative order unknown/.test(pairView.chronology ?? "") &&
      pairView.skillTransform === "none" && JSON.stringify(pairView.phaseTimes) === JSON.stringify(["Started", "Finished"]) && !!pairView.finishDate &&
      pairView.detailButtons === 2 && pairView.phaseOnlyButtons === 0, JSON.stringify(pairView))
    await paired.context.close()
    if (width >= 700) {
      const labelMismatch = load("timeline/valid/retained-paired-skill.json")
      labelMismatch.occurrences[0].recorded_skill = "other-recorded-name"
      state.timeline = request => request.handle !== X ? own(request.handle) : withHandle(labelMismatch, X, "Fix cache expiry")
      const changedLabels = await openPage(width, double, height)
      await clickRail(changedLabels.page, "#sessions a:first-of-type .name")
      await changedLabels.page.waitForFunction(() => !document.getElementById("view-changed")!.hidden)
      const inconsistentLabels = await changedLabels.page.evaluate(() => ({
        changed: document.querySelector("#view-changed h1")?.textContent,
        rows: document.querySelectorAll("#view-session #journal .events > li").length,
      }))
      check(tag + "unequal skill labels make the owner page changed rather than displaying a contradictory pair",
        inconsistentLabels.changed === "This view changed" && inconsistentLabels.rows === 0, JSON.stringify(inconsistentLabels))
      await changedLabels.context.close()

      const ordinary = load("timeline/valid/retained-tracking-first-page.json")
      const missing = load("timeline/invalid/retained-subagent-missing-requested-name.json")
      const misplaced = JSON.parse(JSON.stringify(ordinary))
      misplaced.occurrences.find((item: any) => item.fact?.kind === "claim").requested_subagent = null
      const invalidName = JSON.parse(JSON.stringify(ordinary))
      invalidName.occurrences.find((item: any) => item.fact?.tool === "subagent").requested_subagent = "bad role"
      const inconsistentPair = JSON.parse(JSON.stringify(ordinary))
      const start = inconsistentPair.occurrences.find((item: any) => item.fact?.kind === "tool-started" && item.fact.tool === "subagent")
      const finish = inconsistentPair.occurrences.find((item: any) => item.fact?.kind === "tool-finished" && item.fact.tool === "subagent")
      start.requested_subagent = "investigator"
      finish.requested_subagent = null
      finish.paired_entry = start.fact.entry
      const skillPair = load("timeline/valid/retained-paired-skill.json")
      const unequalSkills = JSON.parse(JSON.stringify(skillPair))
      unequalSkills.occurrences[0].recorded_skill = "other-skill"
      const skillLabelWrongTool = JSON.parse(JSON.stringify(skillPair))
      skillLabelWrongTool.occurrences[0].fact.tool = "shell"
      skillLabelWrongTool.occurrences[2].fact.tool = "shell"
      const skillLabelOnError = JSON.parse(JSON.stringify(skillPair))
      skillLabelOnError.occurrences[0].fact.status = "error"
      const malformedReadFirstPage = JSON.parse(JSON.stringify(ordinary))
      malformedReadFirstPage.continuation = "a".repeat(64)
      const malformedReadFinish = malformedReadFirstPage.occurrences.find((item: any) =>
        item.fact?.kind === "tool-finished" && item.fact.tool === "subagent")
      malformedReadFinish.fact.tool = "read"
      delete malformedReadFinish.requested_subagent
      malformedReadFinish.recorded_skill = "review-skill"
      const firstContinuationPage = load("timeline/valid/retained-tracking-page-1.json")
      const malformedLaterPage = load("timeline/valid/retained-tracking-page-2.json")
      malformedLaterPage.continuation = "b".repeat(64)
      const malformedSkillError = malformedLaterPage.occurrences.find((item: any) => item.fact?.kind === "tool-finished")
      malformedSkillError.fact.tool = "skill"
      malformedSkillError.fact.status = "error"
      delete malformedSkillError.requested_subagent
      malformedSkillError.recorded_skill = "review-skill"
      const labelledSkillOnNonterminalPage = load("timeline/valid/retained-paired-skill.json")
      labelledSkillOnNonterminalPage.continuation = "c".repeat(64)
      labelledSkillOnNonterminalPage.occurrences = [labelledSkillOnNonterminalPage.occurrences[0]]
      const dispatchMismatch = JSON.parse(JSON.stringify(ordinary))
      const dispatchStart = dispatchMismatch.occurrences.find((item: any) => item.fact?.kind === "tool-started" && item.fact.tool === "subagent")
      const dispatchFinish = dispatchMismatch.occurrences.find((item: any) => item.fact?.kind === "tool-finished" && item.fact.tool === "subagent")
      dispatchFinish.paired_entry = dispatchStart.fact.entry
      dispatchFinish.fact.status = "error"
      dispatchStart.fact.dispatch.outcome = "completed"
      const malformedCases = [
        ["missing required field", missing, false],
        ["misplaced field", misplaced, false],
        ["invalid requested name", invalidName, false],
        ["pair-inconsistent requested name", inconsistentPair, true],
        ["unequal paired skill labels", unequalSkills, true],
        ["skill label on another tool", skillLabelWrongTool, false],
        ["skill label on an error finish", skillLabelOnError, false],
        ["dispatch outcome inconsistent with finish", dispatchMismatch, true],
      ] as const
      for (const [caseName, malformed, changed] of malformedCases) {
        state.timeline = request => request.handle !== X ? own(request.handle) : withHandle(malformed, X, "Fix cache expiry")
        const rejected = await openPage(width, double, height)
        await clickRail(rejected.page, "#sessions a:first-of-type .name")
        await rejected.page.waitForFunction(() => !document.getElementById("view-changed")!.hidden ||
          !document.getElementById("view-unavailable")!.hidden)
        const rejection = await rejected.page.evaluate(() => ({
          changed: !document.getElementById("view-changed")!.hidden,
          heading: document.querySelector("#view-changed h1")?.textContent,
          message: document.getElementById("down-text")?.textContent || document.getElementById("changed-text")?.textContent,
          visibleRows: [...document.querySelectorAll("#view-session #journal .events > li")].filter(row => row.getBoundingClientRect().height > 0).length,
        }))
        check(tag + "the closed decoder rejects " + caseName + " without displaying timeline rows",
          (changed ? rejection.changed && rejection.heading === "This view changed" :
            !rejection.changed &&
            /unexpected answer/.test(rejection.message ?? "")) && rejection.visibleRows === 0, JSON.stringify(rejection))
        await rejected.context.close()
      }
      state.requests.length = 0
      state.timeline = request => request.handle !== X ? own(request.handle) : withHandle(malformedReadFirstPage, X, "Fix cache expiry")
      const rejectedReadFirstPage = await openPage(width, double, height)
      await clickRail(rejectedReadFirstPage.page, "#sessions a:first-of-type .name")
      await rejectedReadFirstPage.page.waitForFunction(() => !document.getElementById("view-unavailable")!.hidden ||
        !document.getElementById("view-session")!.hidden)
      const firstPageRejection = await rejectedReadFirstPage.page.evaluate(() => ({
        down: !document.getElementById("view-unavailable")!.hidden,
        message: document.getElementById("down-text")?.textContent,
        rows: document.querySelectorAll("#view-session #journal .events > li").length,
      }))
      const firstRequests = state.requests.filter(request => request.handle === X)
      check(tag + "a complete malformed first nonterminal page is rejected before any Timeline row renders",
        firstPageRejection.down && /unexpected answer/.test(firstPageRejection.message ?? "") && firstPageRejection.rows === 0 &&
        firstRequests.length === 1 && firstRequests[0]?.continuation === undefined && malformedReadFirstPage.occurrences.length > 1 &&
        malformedReadFirstPage.continuation !== null, JSON.stringify({ ...firstPageRejection, requests: firstRequests }))
      await rejectedReadFirstPage.context.close()

      state.requests.length = 0
      state.timeline = request => request.handle !== X ? own(request.handle)
        : request.continuation === undefined
          ? withHandle(firstContinuationPage, X, "Fix cache expiry")
          : request.continuation === firstContinuationPage.continuation
            ? withHandle(malformedLaterPage, X, "Fix cache expiry")
            : own(request.handle)
      const rejectedSkillErrorLater = await openPage(width, double, height)
      await clickRail(rejectedSkillErrorLater.page, "#sessions a:first-of-type .name")
      await rejectedSkillErrorLater.page.waitForFunction(() => !document.getElementById("view-session")!.hidden &&
        !document.getElementById("more")!.hidden)
      const firstRows = await rejectedSkillErrorLater.page.locator("#view-session #journal .events > li").count()
      await rejectedSkillErrorLater.page.click("#more")
      await rejectedSkillErrorLater.page.waitForFunction((initialRows: number) => !document.getElementById("view-unavailable")!.hidden ||
        document.querySelectorAll("#view-session #journal .events > li").length > initialRows, firstRows)
      const laterPageRejection = await rejectedSkillErrorLater.page.evaluate(() => ({
        down: !document.getElementById("view-unavailable")!.hidden,
        message: document.getElementById("down-text")?.textContent,
        rows: document.querySelectorAll("#view-session #journal .events > li").length,
      }))
      const laterRequests = state.requests.filter(request => request.handle === X)
      check(tag + "a malformed later nonterminal page is rejected on its saved continuation request",
        laterPageRejection.down && /unexpected answer/.test(laterPageRejection.message ?? "") && laterPageRejection.rows === 0 &&
        laterRequests.length === 2 && laterRequests[0]?.continuation === undefined &&
        laterRequests[1]?.continuation === firstContinuationPage.continuation && malformedLaterPage.continuation !== null &&
        malformedSkillError.requested_subagent === undefined,
        JSON.stringify({ ...laterPageRejection, requests: laterRequests }))
      await rejectedSkillErrorLater.context.close()

      state.timeline = request => request.handle !== X ? own(request.handle) : withHandle(labelledSkillOnNonterminalPage, X, "Fix cache expiry")
      const acceptedPartialLabel = await openPage(width, double, height)
      await clickRail(acceptedPartialLabel.page, "#sessions a:first-of-type .name")
      await acceptedPartialLabel.page.waitForFunction(() => !document.getElementById("view-session")!.hidden)
      const partialLabel = await acceptedPartialLabel.page.evaluate(() => ({
        changed: !document.getElementById("view-changed")!.hidden,
        requested: [...document.querySelectorAll("#journal .kind")].map(node => node.textContent),
      }))
      check(tag + "a lone completed labelled skill remains valid on a nonterminal page",
        !partialLabel.changed && partialLabel.requested.includes("Skill requested: review-skill"), JSON.stringify(partialLabel))
      await acceptedPartialLabel.context.close()
    }
    state.timeline = wholeTimeline

    // 1. The sequence: four entries and two notes, the dated ones in order, the undated note in its own last group.
    const shape = await page.evaluate(() => ({
      rows: [...document.querySelectorAll("#journal .events > li")].map(li => li.className || "entry"),
      groups: [...document.querySelectorAll("#journal h2")].map(h => h.textContent),
      cues: [...document.querySelectorAll("#journal .child a .cue")].map(c => c.textContent),
    }))
    check(tag + "the Timeline is one sequence of entries and Child Session notes, with Time unknown last", JSON.stringify(shape.rows) === JSON.stringify(["entry", "tie", "tie", "note", "entry", "note"]) && shape.groups.at(-1) === "Time unknown", JSON.stringify(shape))
    check(tag + "child controls are numbered by position", JSON.stringify(shape.cues) === JSON.stringify(["Open child Session · link 1", "Open child Session · link 2", "Open child Session · link 3"]))
    const layout = await layoutOf(page)
    check(tag + "no horizontal scrolling, no clipped link or entry, and every target at least 24 CSS px", layout.doc <= layout.win && layout.clippedLinks === 0 && layout.smallTargets === 0, JSON.stringify(layout))
    if (out) await page.screenshot({ path: `${out}/timeline-${width}${double ? "-doubled" : ""}.png`, fullPage: true })

    // 2. Keyboard: from each child control into the child's journal and back; focus is on the exact control and a fresh first page was read. The named return sits
    // above the heading; history holds no count and no title.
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
      if (index === 0) {
        const place = await page.evaluate(() => { const r = document.getElementById("return")!.getBoundingClientRect(), h = document.getElementById("h-session")!.getBoundingClientRect()
          return { order: !!(document.getElementById("return")!.compareDocumentPosition(document.getElementById("h-session")) & Node.DOCUMENT_POSITION_FOLLOWING), returnBottom: Math.round(r.bottom), headingTop: Math.round(h.top), height: Math.round(r.height) } })
        check(tag + "the named return is above the Session heading, in order and on screen, at least 44 CSS px high", place.order && place.returnBottom <= place.headingTop + 1 && place.height >= 44, JSON.stringify(place))
        const kept = await page.evaluate(() => JSON.stringify(history.state))
        check(tag + "history holds handles, the view and keys: no count, no title", !/reached|"loaded"|"t:/.test(kept) && /"through":"(?:f:|n:)?[^"]*"/.test(kept) && !/Fix cache expiry|Run tests/.test(kept), kept)
      }
      let found = await tabToReturn(page)
      check(tag + "the named return is reachable by keyboard", found)
      await page.keyboard.press("Enter")
      await page.waitForFunction((i: number) => document.querySelectorAll("#journal .child a").length === 3 && [...document.querySelectorAll("#journal .child a")].indexOf(document.activeElement as Element) === i, index)
      const box = await page.evaluate(() => { const r = (document.activeElement as HTMLElement).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: window.innerHeight, y: scrollY, doc: document.documentElement.scrollHeight } })
      check(tag + `Back returns to child control ${index + 1} itself, in view, after reading a fresh first page`,
        state.requests.length > asked && state.requests.at(-1)!.continuation === undefined && box.top >= 0 && box.bottom <= box.height + 1, JSON.stringify(box)) // 1 px: layout is fractional, and the focused control is brought to the edge of the window
      if (index === 0) {
        const kept = await page.evaluate(() => JSON.stringify(history.state))
        check(tag + "the return key in history is the control's identity: handles and the call's entry, no title or count of rows", /"rk":\{"parent":"1{64}","control":"recipient","entry":"e1_A+","child":"c{64}","outcome":"completed","attribution":"best-effort","hint":0\}/.test(kept) && !/reached|Fix cache expiry|Run tests/.test(kept), kept)
      }
    }

    // 3. A held return, then reader input. The control run first: with no input, focus goes to the invoking control, in view.
    const toChild = async (index: number) => {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await page.evaluate(() => window.scrollTo(0, 0))
      await tabToChild(page, index)
      await page.evaluate(() => (document.querySelectorAll("#journal .child a")[0] as HTMLElement)) // (the control keeps its focus)
      await page.keyboard.press("Enter")
      await page.waitForFunction(() => !document.getElementById("return")!.hidden)
    }
    const heldReturn = async () => {
      const held = gate()
      state.hold = request => request.handle === X ? held.wait : undefined
      const asked = state.requests.length
      await page.click("#return")
      await page.waitForFunction(n => true, asked)
      for (let i = 0; i < 100 && state.requests.length <= asked; i++) await page.waitForTimeout(20)
      return held
    }
    await toChild(1)
    const saved = await scrollOf(page)
    let held = await heldReturn()
    held.release(); state.hold = null
    await page.waitForFunction(() => document.querySelectorAll("#journal .child a").length === 3)
    await settle(page)
    const control = await focusOf(page)
    const restored = await scrollOf(page)
    check(tag + "control run: with no input a held return ends on the invoking control, in view", control.child === 1 && control.visible, JSON.stringify({ control, restored, saved }))
    // A restoration is observable only when it scrolls somewhere. Recorded activity is read after the Session is shown, and the page holds the reader's place while it appears, so a window
    // taller than the page ends a restoration at a small, unrelated offset: when the saved place is the top of the page and the invoking control is in the window from there, nothing was
    // restored and that offset is the hold's own, which the runs below must not be compared against.
    const nothingToRestore = saved === 0 && restored + control.top < height

    for (const input of ["Tab key", "wheel"]) {
      await toChild(1)
      held = await heldReturn()
      const during = await focusOf(page)
      if (input === "Tab key") await page.keyboard.press("Tab")
      else {
        // The real wheel event, confirmed to have reached the page before the response is released.
        await page.evaluate(() => { (window as any).__wheel = 0; window.addEventListener("wheel", () => { (window as any).__wheel++ }, { capture: true, passive: true }) })
        await page.mouse.move(width / 2, 300)
        await page.mouse.wheel(0, 200)
        await page.waitForFunction(() => (window as any).__wheel > 0)
      }
      const before = await focusOf(page)
      const scrollBefore = await scrollOf(page)
      held.release(); state.hold = null
      await page.waitForFunction(() => document.querySelectorAll("#journal .child a").length === 3)
      await settle(page)
      const after = await focusOf(page)
      const scrollAfter = await scrollOf(page)
      const later = await (async () => { await settle(page); return { y: await scrollOf(page), focus: await focusOf(page) } })()
      check(tag + `${input} during a held return: focus is not pulled to the invoking control`, after.child !== 1 && later.focus.child !== 1, JSON.stringify({ during: during.id, before: before.id || before.tag, after }))
      check(tag + `${input} during a held return: visible focus is kept (the control the reader chose, else an entry or heading in view)`,
        after.visible && (after.id === before.id && before.id !== "" || after.entry || after.id === "h-session" || after.tag === "A" || after.tag === "BUTTON" || after.tag === "SUMMARY" ||
          (after.id === "main" && after.onScreen - after.lateRetry === 0)), // the main region only when no entry, heading or control is on screen (the reader has scrolled past all of them; a Retry that appeared after the choice does not count)
        JSON.stringify({ before, after }))
      check(tag + `${input} during a held return: the place is not scrolled back to the restored position, and does not move after the response`,
        later.y === scrollAfter && (restored === 0 || nothingToRestore || scrollAfter !== restored), JSON.stringify({ scrollBefore, scrollAfter, later: later.y, restored, saved, nothingToRestore }))
    }

    // 4. A control that is gone: a note has no entry, so the Timeline takes focus (the heading when there is no view switch), never a neighbouring child.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.evaluate(() => window.scrollTo(0, 0))
    await tabToChild(page, 2)
    const lost = full(); lost.occurrences = lost.occurrences.slice(0, 3)
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => !document.getElementById("return")!.hidden)
    const before = state.timeline
    state.timeline = request => request.handle === X ? withHandle(lost, X, "Fix cache expiry") : own(request.handle)
    await page.click("#return")
    await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 3)
    await settle(page)
    const said = await focusOf(page)
    check(tag + "a lost note says the view changed and focuses the Timeline, never a neighbouring child", /This view changed/.test(said.announce) && said.id === "h-timeline" && said.child === -1, JSON.stringify(said))
    state.timeline = before
    // The call stays but no longer reports that recipient: focus goes to a control of that same entry.
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await tabToChild(page, 0).catch(() => false)
    const stillThere = full()
    await page.keyboard.press("Enter").catch(() => undefined)
    await page.waitForFunction(() => !document.getElementById("return")!.hidden).catch(() => undefined)
    const callOnly = full(); callOnly.occurrences = [{ ...callOnly.occurrences[0], fact: { ...callOnly.occurrences[0].fact, dispatch: { outcome: "completed", reported_recipient: null } } }, ...callOnly.occurrences.slice(1, 3)]
    state.timeline = request => request.handle === X ? withHandle(callOnly, X, "Fix cache expiry") : own(request.handle)
    if (!(await page.evaluate(() => document.getElementById("return")!.hidden))) await page.click("#return")
    await page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 3 && document.querySelectorAll("#journal .child a").length === 0)
    await settle(page)
    const sameEntry = await focusOf(page)
    check(tag + "a call that no longer reports that recipient: the view changed, and focus is a control of the same entry", /This view changed/.test(sameEntry.announce) && sameEntry.id === "eb-0" && sameEntry.visible, JSON.stringify({ sameEntry, stillThere: !!stillThere }))
    state.timeline = wholeTimeline

    // 5. An interrupted reread of the parent keeps the rows and offers Retry for the same continuation; the search resumes and finds the control.
    let interrupt = false
    state.timeline = request => request.handle !== X ? own(request.handle)
      : request.continuation === undefined ? withHandle(load("timeline/valid/retained-tracking-page-1.json"), X, "Fix cache expiry")
      : interrupt ? load("timeline/valid/status-interrupted.json") : withHandle(load("timeline/valid/retained-tracking-page-2.json"), X, "Fix cache expiry")
    await context.close()
    const second = await openPage(width, double, height)
    await openSelf(second.page)
    await second.page.click("#more")
    await second.page.waitForFunction(() => document.querySelectorAll("#journal .child a").length === 3)
    await second.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await second.page.evaluate(() => window.scrollTo(0, 0))
    await tabToChild(second.page, 1)
    await second.page.keyboard.press("Enter")
    await second.page.waitForFunction(() => !document.getElementById("return")!.hidden)
    interrupt = true; state.requests.length = 0
    await second.page.click("#return")
    await second.page.waitForFunction(() => !document.getElementById("timeline-notice")!.hidden)
    await settle(second.page)
    const kept = await second.page.evaluate(() => ({ view: !document.getElementById("view-session")!.hidden, unavailable: !document.getElementById("view-unavailable")!.hidden,
      rows: document.querySelectorAll("#journal .events > li").length, text: document.getElementById("timeline-notice-text")!.textContent, action: document.getElementById("timeline-notice-action")!.textContent,
      more: !document.getElementById("more")!.hidden }))
    check(tag + "an interrupted parent reread keeps the rows and offers Retry, not a catalog failure", kept.view && !kept.unavailable && kept.rows === 3 && kept.action === "Retry" && /interrupted/.test(kept.text ?? "") && kept.more, JSON.stringify(kept))
    interrupt = false
    await second.page.click("#timeline-notice-action")
    await second.page.waitForFunction(() => document.querySelectorAll("#journal .events > li").length === 6)
    await settle(second.page)
    const resumed = await focusOf(second.page)
    check(tag + "Retry asks for the same continuation again and the search finds the control",
      state.requests.slice(-2).every(request => request.continuation === TL2) && resumed.child === 1 && resumed.visible, JSON.stringify({ resumed, asked: state.requests.map(r => (r.continuation ?? "-").slice(0, 4)) }))
    const noticeLayout = await layoutOf(second.page)
    check(tag + "the later page leaves no horizontal scroll", noticeLayout.doc <= noticeLayout.win, JSON.stringify(noticeLayout))
    await second.context.close()

    // 6. A root that is gone from the rail: Back to Sessions announces the change and focuses Refresh Sessions.
    state.timeline = wholeTimeline; state.hold = null; state.railReads = 0
    state.rail = () => state.railReads <= 1 ? "rail/valid/first-page.json" : "rail/valid/later-page.json"
    const third = await openPage(width, double, height)
    await openSelf(third.page)
    await third.page.click("#back")
    await third.page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
    await settle(third.page)
    const root = await focusOf(third.page)
    check(tag + "a lost root says the view changed and focuses Refresh Sessions, with no change of place to a neighbour", /This view changed/.test(root.announce) && root.id === "rail-refresh" && root.visible, JSON.stringify(root))
    await third.context.close()

    // 7. Refresh Sessions: the button stays on screen with a focus ring that is really drawn, and the reading place survives the rail collapsing again (narrow).
    await refreshCase(mode, problems)

    // 8. The instance-only (O3) Timeline: compact Family links after the entries, a named return above the heading, the exact control back, a lost control to the Timeline.
    let kids = [C, D]
    state.rail = () => "rail/valid/first-page.json"
    state.timeline = request => request.handle === X ? o3(X, Y, kids) : request.handle === Y ? o3(Y, null, [X]) : o3(request.handle, X, [])
    const fifth = await openPage(width, double, height)
    await openSelf(fifth.page)
    const family = await fifth.page.evaluate(() => {
      const nodes = [...document.querySelectorAll("#family-list a")] as HTMLElement[]
      const at = (id: string) => document.getElementById(id)!.getBoundingClientRect().top
      return { heading: document.getElementById("h-family")!.textContent, cues: nodes.map(a => a.querySelector(".cue")!.textContent), names: nodes.map(a => a.querySelector(".name")!.textContent),
        heights: nodes.map(a => Math.round(a.getBoundingClientRect().height)), below: at("family") > at("more"), inPane: !!document.getElementById("family")!.closest("#timeline-pane"),
        grid: ["parent-row", "children-row"].some(id => !!document.getElementById(id)), notes: document.getElementById("family")!.textContent!.includes("Family relationship only. These links don't identify a dispatch.") }
    })
    check(tag + "Family links · time unknown: compact list after the entries and paging control, parent first, 44 px targets, no header grid",
      family.heading === "Family links · time unknown" && JSON.stringify(family.cues) === JSON.stringify(["Open parent Session", "Open child Session · link 1", "Open child Session · link 2"]) &&
      family.below && family.inPane && !family.grid && family.notes && family.heights.every((h: number) => h >= 44) && family.names.every((n: string | null) => n === "Title unavailable"), JSON.stringify(family))
    const familyLayout = await layoutOf(fifth.page)
    check(tag + "the Family links wrap with no horizontal scrolling or clipping", familyLayout.doc <= familyLayout.win && familyLayout.clippedLinks === 0 && familyLayout.smallTargets === 0, JSON.stringify(familyLayout))
    if (out) await fifth.page.screenshot({ path: `${out}/family-${width}${double ? "-doubled" : ""}.png`, fullPage: true })
    await fifth.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    check(tag + "Tab reaches Open child Session · link 2 in reading order", await tabToFamily(fifth.page, 2))
    await fifth.page.keyboard.press("Enter")
    await fifth.page.waitForFunction(() => !document.getElementById("return")!.hidden)
    const named = await fifth.page.evaluate(() => { const r = document.getElementById("return")!.getBoundingClientRect(), h = document.getElementById("h-session")!.getBoundingClientRect(); return { above: r.bottom <= h.top + 1, family: !document.getElementById("family")!.hidden } })
    check(tag + "the child's own parent is the named return, so no second link to it; the return is above the heading", named.above && !named.family, JSON.stringify(named))
    const rk = await fifth.page.evaluate(() => { const back = history.length; return back })
    state.requests.length = 0
    await fifth.page.click("#return")
    await fifth.page.waitForFunction(() => document.querySelectorAll("#family-list a").length === 3)
    await settle(fifth.page)
    const back = await focusOf(fifth.page)
    check(tag + "the return reads a fresh first page and focuses the exact witness control used", back.family === 2 && back.visible && state.requests.every(request => request.continuation === undefined) && rk > 0, JSON.stringify(back))
    // The control used goes while the reader is away: the Timeline takes focus, never a neighbouring child.
    await tabToFamily(fifth.page, 2).catch(() => false)
    await fifth.page.keyboard.press("Enter")
    await fifth.page.waitForFunction(() => !document.getElementById("return")!.hidden)
    kids = [C]
    await fifth.page.click("#return")
    await fifth.page.waitForFunction(() => document.querySelectorAll("#family-list a").length === 2)
    await settle(fifth.page)
    const gone = await focusOf(fifth.page)
    check(tag + "a witness control that is gone: the view changed, focus on the Timeline, not a neighbouring child", /This view changed/.test(gone.announce) && gone.id === "h-timeline" && gone.family === -1, JSON.stringify(gone))
    // With no displayed events the list is still reachable.
    kids = [C, D]
    state.timeline = request => request.handle === X ? o3(X, Y, kids, []) : o3(request.handle, X, [])
    await fifth.page.click("#back")
    await fifth.page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
    await clickRail(fifth.page, "#sessions a:first-of-type .name")
    await fifth.page.waitForFunction(() => !document.getElementById("journal-empty")!.hidden && !document.getElementById("family")!.hidden)
    const empty = await fifth.page.evaluate(() => ({ events: document.querySelectorAll("#journal .events > li").length, links: document.querySelectorAll("#family-list a").length, empty: !document.getElementById("journal-empty")!.hidden }))
    check(tag + "with no displayed events the Family links are still reachable", empty.events === 0 && empty.links === 3 && empty.empty, JSON.stringify(empty))
    check(tag + "no console or CSP error", second.problems.length === 0 && problems.length === 0 && third.problems.length === 0 && fifth.problems.length === 0, [...problems, ...second.problems, ...third.problems, ...fifth.problems].join(" | "))
    await fifth.context.close()

    // 9. The return rules of ARS-025 section 6 and the reader's own input.
    await section6(mode, problems)

    // 10. Browse Sessions at a narrow width: the reading place and focus come back.
    await railTripCase(mode, problems)
    await browseEdgeCase(mode)
  }
  await realOwnerPairCase()
} finally {
  await browser.close()
  await listener.close()
}
const failed = checks.filter(([, ok]) => !ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
process.exit(failed.length === 0 && checks.length > 0 ? 0 : 1)   // a run that checked nothing is not a pass
