// Real-browser proof for the newest-first Timeline (ARS-025 sections 3, 3.1, 3.3, 4.2 and 6): the real page, the real listener and the REAL owners (the core setup closure and route
// table of `tests/helpers/route-assembly-world.ts`), in a real Chrome driven by keyboard at 1280 and 320 CSS px. No answer is synthetic and nothing is intercepted except to run
// a real owner write at a chosen moment (a request is held, the write is made through the host's own hooks, then the request is let through): the bytes the page reads are the
// bytes the production owners send. It reads no live data and uses no installed host, so it is not installed-host acceptance and not independent review.
//
// Run from the repository root, with the directory of a Playwright install (the one that holds node_modules/playwright-core):
//   LOOM_TIMELINE_BROWSER_DEPS=/path/to/dir bun tests/newest-first-browser/qualify.ts
// LOOM_TIMELINE_BROWSER_CHROME names the browser executable (default: google-chrome on the PATH). It is not part of the default test run.
import { createRequire } from "node:module"
import { setSystemTime } from "bun:test"
import { openRouteAssembly, type RouteAssembly } from "../helpers/route-assembly-world.js"
import { openRailGroups } from "../helpers/rail-browser.js"

if (!process.env.LOOM_TIMELINE_BROWSER_DEPS) throw new Error("Set LOOM_TIMELINE_BROWSER_DEPS to a directory with node_modules/playwright-core")
const require = createRequire(process.env.LOOM_TIMELINE_BROWSER_DEPS.replace(/\/?$/, "/") + "package.json")
const { chromium } = require("playwright-core")

const checks: Array<[string, boolean, string]> = []
const check = (name: string, ok: boolean, detail = "") => { checks.push([name, ok, detail]); console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " :: " + detail : "")) }

const T0 = Date.UTC(2026, 11, 10, 12)
const at = async <T>(ms: number, work: () => Promise<T>): Promise<T> => { setSystemTime(new Date(ms)); try { return await work() } finally { setSystemTime() } }
const claimAt = (c: RouteAssembly, session: string, ms: number, text: string) => at(ms, () => c.claim(session, text))
const hostEvent = (session: string, id: string) => ({ sessionID: session, agent: "general", messageID: `m-${id}`, id, tool: "subagent", input: { description: "work" } })
const begin = (c: RouteAssembly, session: string, id: string, ms: number) => at(ms, () => c.f.hooks.get("execute.before")(hostEvent(session, id)))
const end = (c: RouteAssembly, session: string, id: string, ms: number) =>
  at(ms, () => c.f.hooks.get("execute.after")({ ...hostEvent(session, id), status: "completed", result: { content: "done" } }))
const root = (id: string, title: string, created: number, extra: Record<string, unknown> = {}) => ({ id, created, title, executionDirectory: 0 as const, ...extra })

const browser = await chromium.launch({ executablePath: process.env.LOOM_TIMELINE_BROWSER_CHROME ?? Bun.which("google-chrome") ?? "google-chrome", headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] })

const ROWS = "#journal .events > li:not(.note)"
const rowsOf = (page: any) => page.$$eval(ROWS, (els: Element[]) => els.map(el => ({
  kind: el.querySelector("span.kind")?.textContent ?? "", what: (el.querySelector(".what")?.textContent ?? "").trim(), result: el.querySelector(".phase-result")?.textContent ?? "", tie: el.classList.contains("tie"),
  time: el.querySelector("time")?.getAttribute("datetime") ?? "", buttons: [...el.querySelectorAll("button")].map(button => button.textContent) })))
const texts = async (page: any) => (await rowsOf(page)).map((row: any) => row.what.replace(/^Statement:?/, "").trim())
const count = async (page: any) => (await rowsOf(page)).length
const waitRows = (page: any, n: number) => page.waitForFunction((args: any) => document.querySelectorAll(args.selector).length === args.n, { selector: ROWS, n })
const view = (page: any) => page.evaluate(() => ["view-list", "view-session", "view-changed", "view-unavailable"].filter(id => { const el = document.getElementById(id); return el && !el.hidden })[0]?.slice(5) ?? "none")
const active = (page: any) => page.evaluate((selector: string) => {
  const a = document.activeElement as HTMLElement | null
  const rows = [...document.querySelectorAll(selector)]
  const row = a ? a.closest("li") : null
  return a ? { tag: a.tagName, id: a.id, text: (a.textContent ?? "").trim().slice(0, 60), row: row ? rows.indexOf(row) : -1, isRow: rows.indexOf(a) } : null
}, ROWS)
const listed = (title: string) => `#sessions a:has-text("${title}")`
const open = async (page: any, width: number, origin: string, title: string) => {
  await page.goto(origin + "/journal")
  await page.waitForFunction(() => document.querySelectorAll("#sessions a").length > 0)
  await openRailGroups(page)
  await page.click(listed(title))
  await page.waitForFunction(() => !document.getElementById("view-session")!.hidden)
}
const moreVisible = (page: any) => page.evaluate(() => !document.getElementById("more")!.hidden)
const press = (page: any, key = "Enter") => page.keyboard.press(key)
const clickMore = async (page: any) => { await page.focus("#more"); await press(page) }
const noticeText = (page: any) => page.evaluate(() => document.getElementById("timeline-notice")!.hidden ? "" : document.getElementById("timeline-notice-text")!.textContent)
const descending = (times: string[]) => times.every((time, index) => index === 0 || times[index - 1]! >= time)

// A search the page runs (an entry link or a named return) reads continuations. Each continuation request is answered by the real owner, after the step for its place in the
// sequence: "pass" asks it as it is; "interrupt" answers the one closed wire body the owner sends when it could not decide ({"status":"interrupted"}, the only injected answer);
// { finish } first records, through the host's own hooks, the finish of a call that is still running inside what the search has read, so the real owner answers "changed".
type Step = "pass" | "interrupt" | { finish: string }
// "fresh" counts the first-page requests made after the search was armed and may hold one of them (by its place in that count) until its promise settles.
type Fresh = { count: number; holdAt?: number; held?: Promise<void> }
async function armSearch(page: any, c: RouteAssembly, session: string, steps: Step[], fresh?: Fresh) {
  const tokens: string[] = []
  await page.route("**/catalog/session/timeline", async (route: any) => {
    const body = route.request().postDataJSON()
    if (body?.continuation === undefined) {
      if (fresh) { const n = fresh.count++; if (n === fresh.holdAt) await fresh.held }
      return route.continue()
    }
    const n = tokens.push(body.continuation) - 1
    const step = steps[n] ?? "pass"
    if (step === "interrupt") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ status: "interrupted" }) })
    if (typeof step === "object") await end(c, session, step.finish, T0 + 400000 + n * 1000)
    return route.continue()
  })
  return tokens
}
const noticeVisible = (page: any) => page.waitForFunction(() => !document.getElementById("timeline-notice")!.hidden)
const retry = async (page: any) => { await page.focus("#timeline-notice-action"); await press(page) }

async function scenario(name: string, width: number, body: (tag: string, page: any, problems: string[]) => Promise<void>) {
  const tag = `[${name} ${width}px] `
  const context = await browser.newContext({ viewport: { width, height: 800 } })
  const page = await context.newPage()
  const problems: string[] = []
  page.on("console", (message: any) => { if (message.type() === "error" || message.type() === "warning") problems.push("console " + message.text()) })
  page.on("pageerror", (error: any) => problems.push("pageerror " + error.message))
  try { await body(tag, page, problems) } catch (error) { check(tag + "ran to the end", false, String(error) + (process.env.QUAL_STACK ? " " + String((error as Error).stack).split("\n").filter(line => line.includes("qualify.ts")).join(" | ") : "")) }
  check(tag + "no console error, page error or Content Security Policy violation", problems.length === 0, problems.join(" | ").slice(0, 200))
  await context.close()
}

try {
  for (const width of [1280, 320]) {
    // ---- 1. Repeated unrelated head appends while paging, then a deep return that takes a new upper edge ----
    {
      const c = await openRouteAssembly()
      try {
        c.session(root("ses_1", "Alpha", T0 - 1e6))
        for (let i = 0; i < 130; i++) await claimAt(c, "ses_1", T0 + i * 1000, `R-${i}`)
        await scenario("1 head appends", width, async (tag, page) => {
          await open(page, width, c.origin, "Alpha")
          await waitRows(page, 50)
          const first = await rowsOf(page)
          check(tag + "the first page is the 50 newest, newest first", first[0].what.includes("R-129") && first[49].what.includes("R-80") && descending(first.map((row: any) => row.time)), JSON.stringify(first.slice(0, 2).map((row: any) => row.what)))
          check(tag + "the page says newest first and offers older activity", /newest first/.test(await page.textContent("#coverage-text")) && (await page.textContent("#more")) === "Show older activity", await page.textContent("#more"))
          for (let i = 0; i < 3; i++) await claimAt(c, "ses_1", T0 + 200000 + i * 1000, `H-${i}`) // unrelated work newer than the page the reader has
          await clickMore(page); await waitRows(page, 100)
          let all = await texts(page)
          check(tag + "an unrelated head append is not the changed view: the next page is the next older 50, nothing of the new work, no gap or repeat",
            all.slice(50).every((text: string, index: number) => text.includes(`R-${79 - index}`)) && !all.some((text: string) => text.includes("H-")) && (await noticeText(page)) === "" && (await view(page)) === "session")
          check(tag + "More keeps focus while older pages remain", (await active(page))?.id === "more", JSON.stringify(await active(page)))
          for (let i = 3; i < 5; i++) await claimAt(c, "ses_1", T0 + 200000 + i * 1000, `H-${i}`)
          await clickMore(page); await waitRows(page, 130)
          all = await texts(page)
          check(tag + "the journal read is contiguous R-129 down to R-0, once each, the end of the chain has no More", all.every((text: string, index: number) => text.includes(`R-${129 - index}`)) && !(await moreVisible(page)))
          const focus = await active(page)
          check(tag + "at the end of the chain focus goes to the first new row (R-29)", focus?.isRow === 100, JSON.stringify(focus))
          check(tag + "the announcement says older entries were added", /older entries added/.test(await page.textContent("#announce")), await page.textContent("#announce"))
          await page.goBack(); await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
          await page.goForward(); await waitRows(page, 135)
          const back = await texts(page)
          check(tag + "Back and Forward read through to the same last row with the five head appends on top: a new upper edge, no changed view",
            back.slice(0, 5).every((text: string, index: number) => text.includes(`H-${4 - index}`)) && back.slice(5).every((text: string, index: number) => text.includes(`R-${129 - index}`)) && (await view(page)) === "session", JSON.stringify(back.slice(0, 6)))
        })
      } finally { await c.close() }
    }

    // ---- 2. A related append is the changed view; Reload says the outcome ----
    {
      const c = await openRouteAssembly()
      try {
        c.session(root("ses_2", "Beta", T0 - 1e6))
        for (let i = 0; i < 60; i++) await claimAt(c, "ses_2", T0 + i * 1000, `B-${i}`)
        await begin(c, "ses_2", "u1", T0 + 100000)
        await scenario("2 related append", width, async (tag, page) => {
          await open(page, width, c.origin, "Beta")
          await waitRows(page, 50)
          const head = (await rowsOf(page))[0]
          check(tag + "an unfinished dispatch start is the newest row and its outcome is unknown", head.kind === "Tool call · Dispatch started" && /Host outcome: unknown/.test(head.what), JSON.stringify(head))
          await end(c, "ses_2", "u1", T0 + 101000) // its finish, recorded after the page was shown: related to what was read
          await clickMore(page)
          await page.waitForFunction(() => !document.getElementById("timeline-notice")!.hidden)
          check(tag + "the older page is the changed notice, nothing appended, no entry kept on screen", (await noticeText(page)) === "This view changed. Reload the current version." && (await count(page)) === 0)
          await page.click("#timeline-notice-action")
          await page.waitForFunction((selector: string) => document.querySelectorAll(selector).length === 49 && document.getElementById("timeline-notice")!.hidden, ROWS)
          const fresh = (await rowsOf(page))[0]
          check(tag + "Reload reads a fresh first page, where the call says its outcome", fresh.kind === "Tool call · Dispatch" && /Host outcome: completed/.test(fresh.result) && fresh.buttons.join() === "Start details,Finish details", JSON.stringify(fresh))
        })
      } finally { await c.close() }
    }

    // ---- 3. A search the owner answers changed starts again, at most twice ----
    for (const limit of [2, 3]) {
      const c = await openRouteAssembly()
      try {
        c.session(root("ses_3", "Gamma", T0 - 1e6))
        for (let i = 0; i < 130; i++) await claimAt(c, "ses_3", T0 + i * 1000, `G-${i}`)
        for (let i = 0; i < 3; i++) await begin(c, "ses_3", `s${i}`, T0 + 200000 + i * 1000)
        await scenario(`3 restart x${limit}`, width, async (tag, page) => {
          await open(page, width, c.origin, "Gamma")
          await waitRows(page, 50)
          await clickMore(page); await waitRows(page, 100)
          await clickMore(page); await waitRows(page, 133)
          await page.goBack(); await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
          let finished = 0, firstPages = 0
          page.on("request", (request: any) => { if (request.url().endsWith("/catalog/session/timeline") && request.postDataJSON()?.continuation === undefined) firstPages++ })
          await page.route("**/catalog/session/timeline", async (route: any) => {
            if (route.request().postDataJSON()?.continuation !== undefined && finished < limit) { await end(c, "ses_3", `s${finished}`, T0 + 300000 + finished * 1000); finished++ } // a real owner write inside the consumed range
            await route.continue()
          })
          await page.goForward()
          if (limit === 2) {
            await page.waitForFunction(() => !document.getElementById("view-session")!.hidden)
            while (finished < limit || firstPages < 3) await new Promise(resolve => setTimeout(resolve, 50))
            await page.waitForFunction(() => document.querySelectorAll("#journal .events > li:not(.note)").length === 133 && !document.getElementById("view-session")!.hidden)
            check(tag + "two changed answers restart twice and the third read reaches the depth the reader had", (await view(page)) === "session" && firstPages === 3 && finished === 2, `firstPages=${firstPages} finished=${finished}`)
          } else {
            await page.waitForFunction(() => !document.getElementById("view-changed")!.hidden || !document.getElementById("timeline-notice")!.hidden)
            check(tag + "a third changed answer ends the search as the changed view, after two restarts and no third", firstPages === 3 && finished === 3 && ((await view(page)) === "changed" || (await noticeText(page)) !== ""), `firstPages=${firstPages} finished=${finished} view=${await view(page)}`)
          }
        })
      } finally { await c.close() }
    }

    // ---- 4. A run of 100 equal times in an instance-only (O3) answer is restored by time and count after newer activity ----
    {
      const c = await openRouteAssembly()
      try {
        c.session(root("ses_4", "Delta", T0 - 1e6))
        for (let i = 0; i < 3; i++) await claimAt(c, "ses_4", T0 + i * 1000, `old-${i}`)
        for (let i = 0; i < 120; i++) await claimAt(c, "ses_4", T0 + 50000, `tie-${i}`)
        for (let i = 0; i < 3; i++) await claimAt(c, "ses_4", T0 + 100000 + i * 1000, `new-${i}`)
        await scenario("4 O3 tie", width, async (tag, page) => {
          await page.goto(c.origin + "/journal")
          await page.waitForFunction(() => document.querySelectorAll("#sessions a").length > 0)
          c.session(root("ses_4", "Delta", T0 - 1e6, { moved: true })) // it leaves this instance's scope after the list was read: the owner answers what this instance witnessed
          await openRailGroups(page)
          await page.click(listed("Delta"))
          await page.waitForFunction(() => !document.getElementById("scope-note")!.hidden)
          await waitRows(page, 3)
          await clickMore(page); await waitRows(page, 53)
          await clickMore(page); await waitRows(page, 103)
          const deep = await rowsOf(page)
          check(tag + "the instance-only chain is newest first and its run of equal times is tied from row 4 on", deep.slice(0, 3).every((row: any) => !row.tie) && deep.slice(3).every((row: any) => row.tie) && descending(deep.map((row: any) => row.time)))
          c.session(root("ses_4", "Delta", T0 - 1e6)) // while it is here the owner takes new records; then it leaves again
          for (let i = 0; i < 20; i++) await claimAt(c, "ses_4", T0 + 200000 + i * 1000, `late-${i}`)
          c.session(root("ses_4", "Delta", T0 - 1e6, { moved: true }))
          await page.goBack(); await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
          await page.goForward(); await waitRows(page, 123)
          const restored = await rowsOf(page)
          check(tag + "Back and Forward after newer work restore the 100 rows of the run the reader had, under 23 newer rows: not cut at the first page, not read to the end",
            restored.length === 123 && restored.filter((row: any) => row.tie).length === 100 && (await moreVisible(page)) && (await view(page)) === "session", `rows=${restored.length} ties=${restored.filter((row: any) => row.tie).length}`)
        })
      } finally { await c.close() }
    }

    // ---- 5. An exact link and return after paging, with unrelated work recorded meanwhile ----
    {
      const c = await openRouteAssembly()
      try {
        c.session(root("ses_p", "Parent", T0 - 5e6))
        c.session({ id: "ses_k", created: T0 - 4e6, parentID: "ses_p", title: "Kid" })
        for (let i = 0; i < 130; i++) await claimAt(c, "ses_p", T0 + i * 1000, `P-${i}`)
        await claimAt(c, "ses_k", T0 + 1000, "kid claim")
        await scenario("5 link and return", width, async (tag, page) => {
          await open(page, width, c.origin, "Parent")
          await waitRows(page, 50)
          await clickMore(page); await waitRows(page, 100)
          await clickMore(page); await waitRows(page, 130)
          const link = page.locator("#journal a", { hasText: "Open child Session" }).first()
          check(tag + "the child's creation note is the oldest dated item, reached only by reading to the end", (await link.count()) === 1 && !(await moreVisible(page)))
          await link.focus(); await press(page)
          await page.waitForFunction(() => !document.getElementById("return")!.hidden)
          check(tag + "the child opens with a named return", /Back to Session/.test(await page.textContent("#return")), await page.textContent("#return"))
          await claimAt(c, "ses_p", T0 + 300000, "P-new") // unrelated work while away
          await page.focus("#return"); await press(page)
          await page.waitForFunction((selector: string) => document.querySelectorAll(selector).length === 131, ROWS)
          const focus = await page.evaluate(() => { const a = document.activeElement as HTMLElement; return { link: a.tagName === "A" && /Open child Session/.test(a.textContent ?? ""), last: !!a.closest("li") && a.closest("li") === document.querySelector("#journal .events")!.lastElementChild!.closest("li") } })
          const back = await texts(page)
          check(tag + "the return reads to the control by its identity and focuses that very link, with the new row on top and nothing changed",
            focus.link && back[0].includes("P-new") && back[1].includes("P-129") && (await view(page)) === "session" && (await noticeText(page)) === "", JSON.stringify(focus))
        })
      } finally { await c.close() }
    }

    // ---- 6. Both directions of a call's pair, and focus rules 2, 3 and 5 ----
    {
      const c = await openRouteAssembly()
      try {
        c.session(root("ses_f", "FinishFirst", T0 - 1e6)); c.session(root("ses_s", "StartFirstMore", T0 - 1e6)); c.session(root("ses_e", "StartFirstEnd", T0 - 1e6))
        // Finish first: 47 newer claims; a call that never finished and two whose finishes end the first page; the starts of those two begin the second.
        for (let i = 0; i < 47; i++) await claimAt(c, "ses_f", T0 + 200000 + i * 1000, `F-${i}`)
        await begin(c, "ses_f", "p1", T0 + 100000); await begin(c, "ses_f", "p2", T0 + 101000); await end(c, "ses_f", "p1", T0 + 102000); await end(c, "ses_f", "p2", T0 + 103000); await begin(c, "ses_f", "p3", T0 + 104000)
        for (let i = 0; i < 3; i++) await claimAt(c, "ses_f", T0 + i * 1000, `Older-${i}`)
        // Start first (a clock set-back): 50 calls whose finishes are recorded at an earlier time than their starts, so a page holds only finishes.
        for (const session of ["ses_s", "ses_e"]) {
          for (let i = 0; i < 50; i++) await begin(c, session, `a${i}`, T0 + 200000 + i * 1000)
          for (let i = 0; i < 50; i++) await end(c, session, `a${i}`, T0 + 100000 + i * 1000)
        }
        for (let i = 0; i < 5; i++) await claimAt(c, "ses_s", T0 + i * 1000, `Older-${i}`)
        await scenario("6a finish first", width, async (tag, page) => {
          await open(page, width, c.origin, "FinishFirst")
          await waitRows(page, 50)
          const before = await rowsOf(page)
          check(tag + "before its start is read, a finish is a row of its own with its own words", before.slice(-3).map((row: any) => row.kind).join() === "Tool call · Dispatch started,Tool finished,Tool finished" && before[49].buttons.join() === "Finish details")
          await page.evaluate(() => (document.querySelectorAll("#journal .events > li:not(.note)")[48]!.querySelector("button") as HTMLElement).focus()) // inside the second finish's own control
          await page.evaluate(() => document.getElementById("more")!.click())
          await waitRows(page, 53)
          const call = (await rowsOf(page))[48]
          const focus = await active(page)
          check(tag + "rule 2: the older page absorbs that finish into its call and focus follows to that call's Finish details control", call.kind === "Tool call · Dispatch" && call.buttons.join() === "Start details,Finish details" && focus?.text === "Finish details" && focus?.row === 48, JSON.stringify(focus))
        })
        await scenario("6b start first, chain continues", width, async (tag, page) => {
          await open(page, width, c.origin, "StartFirstMore")
          await waitRows(page, 50)
          const before = await rowsOf(page)
          check(tag + "the later start is met first: 50 calls whose outcome is unknown", before.every((row: any) => row.kind === "Tool call · Dispatch started" && row.buttons.join() === "Start details"))
          await clickMore(page)
          await page.waitForFunction((selector: string) => [...document.querySelectorAll(selector)].every(row => row.querySelectorAll("button").length === 2), ROWS)
          check(tag + "a page of only finishes adds no row, each finish joins its call's row, and More keeps the focus (rules 3 and 5)", (await count(page)) === 50 && (await moreVisible(page)) && (await active(page))?.id === "more", JSON.stringify(await active(page)))
          await clickMore(page); await waitRows(page, 55)
          check(tag + "the last page's first new row takes the focus", (await active(page))?.isRow === 50, JSON.stringify(await active(page)))
        })
        await scenario("6c start first, chain ends", width, async (tag, page) => {
          await open(page, width, c.origin, "StartFirstEnd")
          await waitRows(page, 50)
          await clickMore(page)
          await page.waitForFunction((selector: string) => [...document.querySelectorAll(selector)].every(row => row.querySelectorAll("button").length === 2), ROWS)
          check(tag + "when the chain ends, focus goes to the call that took the page's first finish (rule 5), and no More remains", (await count(page)) === 50 && !(await moreVisible(page)) && (await active(page))?.isRow === 0, JSON.stringify(await active(page)))
        })
      } finally { await c.close() }
    }

    // ---- 7. Focus is read when the page replaces the rows, not when it was asked for ----
    {
      const c = await openRouteAssembly()
      try {
        c.session(root("ses_g", "Pending", T0 - 1e6))
        for (let i = 0; i < 47; i++) await claimAt(c, "ses_g", T0 + 200000 + i * 1000, `F-${i}`)
        await begin(c, "ses_g", "p1", T0 + 100000); await begin(c, "ses_g", "p2", T0 + 101000); await end(c, "ses_g", "p1", T0 + 102000); await end(c, "ses_g", "p2", T0 + 103000); await begin(c, "ses_g", "p3", T0 + 104000)
        for (let i = 0; i < 3; i++) await claimAt(c, "ses_g", T0 + i * 1000, `Older-${i}`)
        await scenario("7 pending focus", width, async (tag, page) => {
          await open(page, width, c.origin, "Pending")
          await waitRows(page, 50)
          // The older page is held on its way, the reader presses More and then Shift+Tab into the last row, which is a finish that stands alone until its start arrives.
          let release!: () => void
          const held = new Promise<void>(resolve => { release = resolve })
          let heldRequests = 0
          await page.route("**/catalog/session/timeline", async (route: any) => {
            if (route.request().postDataJSON()?.continuation === undefined) return route.continue()
            heldRequests++
            await held
            await route.continue()
          })
          await page.focus("#more"); await press(page)
          await page.waitForFunction(() => document.getElementById("more")!.getAttribute("aria-disabled") === "true")
          await page.keyboard.press("Shift+Tab")
          const during = await active(page)
          check(tag + "while the older page is on its way, Shift+Tab from More lands on the last row's own Finish details control", during?.text === "Finish details" && during?.row === 49 && heldRequests === 1, JSON.stringify(during))
          release()
          await waitRows(page, 53)
          const call = (await rowsOf(page))[49]
          const after = await active(page)
          check(tag + "the older page regroups that finish into its call and focus is on the call's Finish details control, not More (rule 2 at the render that replaced the rows)",
            call.kind === "Tool call · Dispatch" && call.buttons.join() === "Start details,Finish details" && after?.text === "Finish details" && after?.row === 49, JSON.stringify(after))
          // The reader who stays on More keeps it while pages remain (rule 3), as before.
          await page.unroute("**/catalog/session/timeline")
        })
      } finally { await c.close() }
    }

    // ---- 8. An interrupted exact search keeps its progress and its target, and keeps what is left of its restarts when the next continuation is changed ----
    // The target sits on the last page; three calls that are still running sit at the head, inside what every page of the search has read, so each of their finishes is a related
    // addition. A search may start again from a fresh first page twice (ARS-025 section 6), however many times it was interrupted in between.
    for (const via of ["entry link", "named return"] as const) {
      for (const variant of ["within the bound", "bound spent"] as const) {
        const c = await openRouteAssembly()
        try {
          c.session(root("ses_x", "Exact", T0 - 5e6))
          c.session({ id: "ses_kid", created: T0 - 4e6, parentID: "ses_x", title: "Kid" })
          await claimAt(c, "ses_kid", T0 + 1000, "kid claim")
          let finishId = ""
          if (via === "entry link") {
            await at(T0, () => c.call("ses_x", "author", "old", "shell"))
            finishId = (c.observationRows("ses_x") as Array<{ id: string; data: string }>).map(row => ({ id: row.id, data: JSON.parse(row.data) })).find(row => row.data.data?.phase === "finished" || row.data.phase === "finished")?.id ?? ""
          }
          for (let i = 0; i < 120; i++) await claimAt(c, "ses_x", T0 + 10000 + i * 1000, `X-${i}`)
          if (via === "entry link") await at(T0 + 300000, () => c.f.invoke("record", { operation: "add", kind: "qa", statement: "QA cites the old call", verdict: "fail", evidence_ids: [finishId] }, "ses_x", "author"))
          for (const id of ["s1", "s2", "s3"]) await begin(c, "ses_x", id, T0 + 310000 + Number(id[1]) * 1000)
          await scenario(`8 ${via} ${variant}`, width, async (tag, page) => {
            await open(page, width, c.origin, "Exact")
            await waitRows(page, 50)
            const steps: Step[] = variant === "within the bound"
              ? [{ finish: "s1" }, "interrupt", { finish: "s2" }]       // changed, then interrupted, then changed on Retry: two restarts in all
              : [{ finish: "s1" }, "interrupt", { finish: "s2" }, { finish: "s3" }]   // a third changed answer: the bound is spent
            let tokens: string[]
            if (via === "entry link") {
              // The QA is the newest dated row after the three running calls; its detail names the old call's finish, deep in the chain.
              await page.locator(`${ROWS}:nth-child(1)`).first().waitFor()
              const qa = (await rowsOf(page)).findIndex((row: any) => row.kind === "QA")
              await page.evaluate((index: number) => (document.querySelectorAll("#journal .events > li:not(.note)")[index]!.querySelector("button") as HTMLElement).click(), qa)
              await page.waitForSelector("#journal .detail a")
              tokens = await armSearch(page, c, "ses_x", steps)
              await page.focus("#journal .detail a"); await press(page)
            } else {
              // Read the whole chain, leave through the child's note and come back: the return reads the chain again to find that very note.
              await clickMore(page); await waitRows(page, 100)
              await clickMore(page); await waitRows(page, 123)
              const link = page.locator("#journal a", { hasText: "Open child Session" }).first()
              await link.focus(); await press(page)
              await page.waitForFunction(() => !document.getElementById("return")!.hidden)
              tokens = await armSearch(page, c, "ses_x", steps)
              await page.focus("#return"); await press(page)
            }
            await noticeVisible(page)
            const shown = await count(page)
            check(tag + "an interrupted search keeps the pages already read, says so, offers Retry and has not opened or lost its target", /interrupted/.test(await noticeText(page)) && await page.textContent("#timeline-notice-action") === "Retry" && shown > 0 && tokens.length === 2, `notice=${await noticeText(page)} rows=${shown} tokens=${tokens.length}`)
            await retry(page)
            if (variant === "within the bound") {
              await page.waitForFunction((target: string) => {
                const a = document.activeElement as HTMLElement | null
                return target === "entry" ? a?.tagName === "BUTTON" && a.textContent === "Finish details" && a.getAttribute("aria-expanded") === "true" : a?.tagName === "A" && /Open child Session/.test(a.textContent ?? "")
              }, via === "entry link" ? "entry" : "note")
              check(tag + "Retry asked for the same continuation, and a changed answer after it started again: the exact target is found, opened and focused", tokens[2] === tokens[1] && (await noticeText(page)) === "" && (await view(page)) === "session", `same=${tokens[2] === tokens[1]} tokens=${tokens.length}`)
              if (via === "entry link") {
                const focus = await active(page)
                check(tag + "the entry that arrived is the old call's finish, inside its call", focus?.text === "Finish details" && (await rowsOf(page))[focus!.row].kind === "Tool call · shell", JSON.stringify(focus))
              }
            } else {
              await page.waitForFunction(() => /This view changed/.test(document.getElementById("timeline-notice-text")!.textContent ?? "") && !document.getElementById("timeline-notice")!.hidden)
              check(tag + "the restarts used before the interruption still count: a third changed answer ends the search as the changed view, with no further request and no target shown",
                tokens[2] === tokens[1] && tokens.length === 4 && (await count(page)) === 0 && (await page.textContent("#timeline-notice-action")) === "Reload", `same=${tokens[2] === tokens[1]} tokens=${tokens.length} rows=${await count(page)}`)
            }
          })
        } finally { await c.close() }
      }
    }

    // ---- 9. A restart is one request in flight, charged when it is issued, and nothing of the changed chain can ask again ----
    // A named return is interrupted, Retry asks the same cursor, the owner answers changed (a real finish was recorded), and the fresh first page is held on its way.
    // The reviewer's failure: More stayed enabled with the 50 superseded rows on screen, and each press started another fresh read from the same obsolete cursor.
    for (const control of ["two activations", "cancelled by Back"] as const) {
      const c = await openRouteAssembly()
      try {
        c.session(root("ses_x", "Exact", T0 - 5e6))
        c.session({ id: "ses_kid", created: T0 - 4e6, parentID: "ses_x", title: "Kid" })
        await claimAt(c, "ses_kid", T0 + 1000, "kid claim")
        for (let i = 0; i < 120; i++) await claimAt(c, "ses_x", T0 + 10000 + i * 1000, `X-${i}`)
        for (const id of ["s1", "s2"]) await begin(c, "ses_x", id, T0 + 310000 + Number(id[1]) * 1000)
        await scenario(`9 pending restart, ${control}`, width, async (tag, page) => {
          await open(page, width, c.origin, "Exact")
          await waitRows(page, 50)
          await clickMore(page); await waitRows(page, 100)
          await clickMore(page); await waitRows(page, 122)
          await page.locator("#journal a", { hasText: "Open child Session" }).first().focus(); await press(page)
          await page.waitForFunction(() => !document.getElementById("return")!.hidden)
          let release!: () => void
          const fresh: Fresh = { count: 0, holdAt: 2, held: new Promise<void>(resolve => { release = resolve }) }
          const tokens = await armSearch(page, c, "ses_x", [{ finish: "s1" }, "interrupt", { finish: "s2" }], fresh)
          await page.focus("#return"); await press(page)
          await noticeVisible(page)                       // interrupted: the first restart was used by the first changed answer
          await retry(page)                               // the same cursor; the owner answers changed; the second restart's first page is held
          await page.waitForFunction(() => document.getElementById("journal-view")!.hidden && document.querySelectorAll("#journal .events > li:not(.note)").length === 0)
          // "More" is reachable only inside the journal view, which is not shown while there is no chain.
          const pending = { fresh: fresh.count, tokens: tokens.length, rows: await count(page), more: await page.evaluate(() => !document.getElementById("journal-view")!.hidden && !document.getElementById("more")!.hidden) }
          check(tag + "while the restart is pending the changed chain is gone: no rows, no continuation control, one fresh first page asked for, and the obsolete cursor was asked for once", pending.rows === 0 && !pending.more && pending.fresh === 3 && pending.tokens === 3 && tokens[2] === tokens[1], JSON.stringify(pending))
          if (control === "two activations") {
            // Whatever the reader can still do to the page's continuation, nothing reaches the owner.
            await page.evaluate(() => { const more = document.getElementById("more")!; more.click(); more.click() })
            await page.focus("#more", { timeout: 300 }).catch(() => undefined); await page.keyboard.press("Enter"); await page.keyboard.press("Enter")
            await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)))
            check(tag + "two activations of More while the restart is pending start nothing: still one fresh first page and the obsolete cursor asked for once", fresh.count === 3 && tokens.length === 3, `fresh=${fresh.count} tokens=${tokens.length}`)
            release()
            // The reader pressed keys meanwhile, so the page keeps their place and does not move focus to the found note (ARS-025 section 3.1 rule 1).
            await waitRows(page, 122)
            const found = await page.evaluate(() => !!document.querySelector("#journal a[href], #journal button") && [...document.querySelectorAll("#journal a")].some(a => /Open child Session/.test(a.textContent ?? "")))
            check(tag + "the held first page arrives: the search finds the note through the one continuation chain it has left, the obsolete cursor is not asked again, and no notice remains", found && fresh.count === 3 && tokens.length > 3 && tokens.slice(3).every(token => token !== tokens[1]) && (await noticeText(page)) === "", `found=${found} fresh=${fresh.count} tokens=${tokens.length}`)
          } else {
            // The return was a step Back to Exact; one more Back leaves it for the list while the restart is pending: its answer is dropped, and nothing more is asked.
            await page.goBack()
            await page.waitForFunction(() => !document.getElementById("view-list")!.hidden)
            release()
            await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 600)))
            check(tag + "Back while the restart is pending shows the list, and the released first page changes nothing: no Session view, no notice, no further request", (await view(page)) === "list" && (await page.evaluate(() => document.getElementById("journal-view")!.hidden)) && fresh.count === 3 && tokens.length === 3 && (await noticeText(page)) === "", `view=${await view(page)} fresh=${fresh.count} tokens=${tokens.length}`)
          }
        })
      } finally { await c.close() }
    }
  }
} finally {
  await browser.close()
}
const failed = checks.filter(([, ok]) => !ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
if (failed.length) { console.log("FAILED:\n" + failed.map(([name, , detail]) => "  " + name + (detail ? " :: " + detail : "")).join("\n")); process.exit(1) }
