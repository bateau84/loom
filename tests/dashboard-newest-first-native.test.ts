import { test, expect, setSystemTime } from "bun:test"
import { Observer } from "../src/context.js"
import type { Actor } from "../src/model.js"
import { CATALOG_HEADER } from "../src/dashboard-listener.js"
import { entriesOf, json, openTab, until, withSite, withinNode as within, type Intercept, type Tab } from "./helpers/fake-browser.js"
import { nativeInventory } from "./helpers/fake-native-inventory.js"
import type { RouteSite } from "./helpers/route-site.js"

// ARS-025 section 3 (newest first), 3.1 (the five focus rules), 3.3 and 4.2 on the page: the real page script, the real listener and the real owner over a
// real Store and witness, so every order, tie and continuation here is the owner's own answer. Only the native Session reads and the browser are simulated.
// The shared migrated suites (dashboard-page, dashboard-entries, dashboard-timeline-fixtures) prove the ordinary newest-first behaviour; this file holds the
// cases that need an owner built to produce them: an instance-only run of equal times longer than a page, a search the owner answers `changed` more than
// once, and the two directions in which a call's start and finish can meet.

const iso = (seconds: number) => new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + seconds * 1000).toISOString()
const at = <T>(time: string, work: () => T): T => { setSystemTime(new Date(time)); try { return work() } finally { setSystemTime() } }
const actor = (session: string, agent = "coder"): Actor => ({ session_id: session, agent })
const sessions = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `ses_${i}` }))
const observers = new WeakMap<object, Observer>()
const observerOf = (site: RouteSite) => { if (!observers.has(site)) observers.set(site, new Observer(site.store)); return observers.get(site)! }
const hostEvent = (id: string, tool: string) => ({ sessionID: "ses_0", agent: "general", messageID: `message-${id}`, id, tool, input: { command: "INPUT-SECRET" } })
const begin = (site: RouteSite, id: string, tool: string, time: number) => at(iso(time), () => observerOf(site).before(hostEvent(id, tool) as never))
const finish = (site: RouteSite, id: string, tool: string, time: number) =>
  at(iso(time), () => observerOf(site).after({ ...hostEvent(id, tool), status: "completed", result: { content: "RESULT-SECRET" } } as never, true))
const claim = (site: RouteSite, time: number, statement: string) => at(iso(time), () => site.store.record(actor("ses_0"), undefined, { kind: "claim", statement }))
const kindsOf = (tab: Tab) => entriesOf(tab).map(item => within(item, "span", "kind")!.textContent)
const timelinePosts = (tab: Tab) => tab.sent.filter(request => request.path === "/catalog/session/timeline")
const firstPages = (tab: Tab) => timelinePosts(tab).filter(request => JSON.parse(request.body).continuation === undefined).length
const buttonsOf = (item: ReturnType<typeof entriesOf>[number]) => item.descendants().filter(node => node.tag === "button").map(node => node.textContent)
const phaseOf = (item: ReturnType<typeof entriesOf>[number], label: string) => item.descendants().find(node => node.tag === "button" && node.textContent === label)!

// An instance-only Session (ARS-025 section 4.2): the list still names it, but it has left this site's scope, so only what this instance witnessed is shown.
async function openWitnessed(origin: string, inventory: ReturnType<typeof nativeInventory>) {
  const tab = await openTab(origin)
  await until("list", () => tab.dom.labels().length === 1)
  inventory.state.rows[0]!.local = false
  tab.open("Session 1")
  await until("instance-only journal", () => tab.dom.visible("scope-note") && entriesOf(tab).length > 0)
  return tab
}

test("an instance-only reading is restored by the time of its last row and how many rows it held at that time, so a run of equal times longer than a page is read through, not cut", async () => {
  const inventory = nativeInventory(sessions(1))
  await withSite(inventory, async (origin, site) => {
    // 120 starts the witness recorded in one second (a run longer than two pages), 3 newer and 3 older ones. Newest first the run is the middle of the chain.
    site.witness.bound("ses_0", () => {
      for (let i = 0; i < 3; i++) begin(site, `old${i}`, "bash", -10 - i)
      for (let i = 0; i < 120; i++) begin(site, `tie${i}`, "bash", 0)
      for (let i = 0; i < 3; i++) begin(site, `new${i}`, "bash", 10 + i)
    })
    const tab = await openWitnessed(origin, inventory)
    const rowsAfterFirst = entriesOf(tab).length
    expect(rowsAfterFirst).toBe(3) // The owner ends the first page before a run of equal times it cannot take whole...
    // Read until the reader is inside the run, with more of it still to come.
    tab.click("more")
    await until("second page", () => entriesOf(tab).length === 53) // ...and splits the run, longer than a page, on the second: the reader is 50 rows into it...
    tab.click("more")
    await until("third page", () => entriesOf(tab).length === 103) // ...and 100 rows into it on the third.
    const deep = entriesOf(tab).length
    expect(tab.dom.visible("more")).toBe(true)
    expect(entriesOf(tab).filter(item => item.className === "tie").length).toBe(deep - 3) // The three newest are alone; every row of the run is marked as tied.
    // Twenty newer rows arrive, then the reader goes away and comes back. The first page is a new one and ends before the run again; the page reads on until it holds
    // the 100 rows of the run it had, and stops there: not at the first page that holds some of the run, and not at the end of the journal.
    site.witness.bound("ses_0", () => { for (let i = 0; i < 20; i++) begin(site, `late${i}`, "bash", 20 + i) })
    const before = timelinePosts(tab).length
    tab.history.back(); await until("list", () => tab.dom.views()[0] === "list")
    tab.history.forward()
    await until("restored", () => tab.dom.views()[0] === "session" && entriesOf(tab).length >= deep + 20)
    expect(timelinePosts(tab).length).toBeGreaterThan(before)
    expect(entriesOf(tab).length).toBe(123) // 23 newer rows and the 100 of the run: three pages, as the reader had read, not the fourth.
    expect(entriesOf(tab).filter(item => item.className === "tie").length).toBe(100)
    expect(tab.dom.visible("more")).toBe(true)
    expect(tab.dom.views()).toEqual(["session"])
  })
})

/** A first page of a retained journal with a continuation; the owner is real, so the intercept only decides when a continuation is answered `changed`. */
function changedUntil(limit: number) {
  const state = { sent: 0 }
  const intercept: Intercept = (path, body) => {
    if (path !== "/catalog/session/timeline" || JSON.parse(body).continuation === undefined || !armed.on) return
    if (state.sent < limit) { state.sent += 1; return json({ status: "changed" }) }
  }
  const armed = { on: false }
  return { state, armed, intercept }
}

test("a search the owner answers changed starts again from a fresh first page, at most twice, and then ends as the changed view", async () => {
  for (const [answered, outcome] of [[2, "session"], [3, "changed"]] as const) {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      for (let i = 0; i < 120; i++) claim(site, i, `Fact ${i}`)
      const probe = changedUntil(answered)
      const tab = await openTab(origin, probe.intercept)
      await until("list", () => tab.dom.labels().length === 1)
      tab.open("Session 1")
      await until("first page", () => entriesOf(tab).length === 50)
      tab.click("more"); await until("second page", () => entriesOf(tab).length === 100)
      tab.click("more"); await until("third page", () => entriesOf(tab).length === 120)
      tab.history.back(); await until("list", () => tab.dom.views()[0] === "list")
      const reads = firstPages(tab)
      probe.armed.on = true
      tab.history.forward()
      await until(outcome, () => tab.dom.views()[0] === outcome && (outcome === "changed" || entriesOf(tab).length === 120))
      // The restart is a new first page each time the continuation is answered changed; a third answer is the changed view, and no more is asked.
      expect(firstPages(tab) - reads, `${answered} answers`).toBe(1 + Math.min(answered, 2))
      expect(probe.state.sent).toBe(answered)
    })
  }
})

test("a call whose finish is shown first keeps that finish's own control when its start arrives: focus follows the Finish details button into the call", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    // Newest first: 47 newer claims, a call that never finished, and the finishes of two calls whose starts are on the second page.
    for (let i = 0; i < 47; i++) claim(site, 200 + i, `Fact ${i}`)
    begin(site, "p1", "subagent", 100); begin(site, "p2", "subagent", 101); finish(site, "p1", "subagent", 102); finish(site, "p2", "subagent", 103); begin(site, "p3", "subagent", 104)
    for (let i = 0; i < 3; i++) claim(site, i, `Older ${i}`)
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 50)
    expect(kindsOf(tab).slice(-3)).toEqual(["Tool call · Dispatch started", "Tool finished", "Tool finished"])
    // The reader is in the second finish's own control (rule 2) when the older page arrives and removes its standalone row.
    const finishRow = entriesOf(tab)[48]!
    const control = phaseOf(finishRow, "Finish details")
    control.focus()
    tab.click("more")
    await until("older page", () => entriesOf(tab).length === 53)
    const call = entriesOf(tab)[48]!
    expect(kindsOf(tab)[48]).toBe("Tool call · Dispatch")
    expect(buttonsOf(call)).toEqual(["Start details", "Finish details"])
    expect(tab.dom.active).toBe(phaseOf(call, "Finish details"))
  })
})

test("with More focused and pages left, More keeps focus; otherwise the first new row takes it, a call whose start is new counting as one", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    for (let i = 0; i < 130; i++) claim(site, i, `Fact ${i}`)
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 50)
    tab.dom.get("more").focus()
    tab.click("more")
    await until("second page", () => entriesOf(tab).length === 100)
    expect(tab.dom.active).toBe(tab.dom.get("more")) // Rule 3: another page remains.
    tab.dom.get("more").focus()
    tab.click("more")
    await until("third page", () => entriesOf(tab).length === 130)
    expect(tab.dom.visible("more")).toBe(false)
    expect(tab.dom.active).toBe(entriesOf(tab)[100]) // Rule 4: the chain has ended, so the first new row.
  })
})

// A clock set-back records a finish at an earlier time than its start: newest first the start is met first and its row gains the finish when that page arrives.
// Fifty such calls make a page that holds nothing but absorbed finishes.
const setBack = (site: RouteSite, older: number) => {
  for (let i = 0; i < 50; i++) begin(site, `s${i}`, "subagent", 200 + i)
  for (let i = 0; i < 50; i++) finish(site, `s${i}`, "subagent", 100 + i)
  for (let i = 0; i < older; i++) claim(site, i, `Older ${i}`)
}

test("start first: a page that holds only finishes of calls already shown adds no row; focus goes to More while the chain continues, and to the call that took the first finish when it ends", async () => {
  for (const older of [5, 0]) {
    await withSite(nativeInventory(sessions(1)), async (origin, site) => {
      setBack(site, older)
      const tab = await openTab(origin)
      await until("list", () => tab.dom.labels().length === 1)
      tab.open("Session 1")
      await until("first page", () => entriesOf(tab).length === 50)
      expect(kindsOf(tab).every(kind => kind === "Tool call · Dispatch started")).toBe(true)
      expect(entriesOf(tab).map(buttonsOf)).toEqual(Array(50).fill(["Start details"]))
      tab.dom.get("more").focus()
      tab.click("more")
      if (older > 0) {
        // The second page is the 50 finishes and the five older claims arrive on a third: the second adds no row and More keeps the focus (rules 3 and 5).
        await until("finishes absorbed", () => entriesOf(tab).every(item => buttonsOf(item).length === 2))
        expect(entriesOf(tab)).toHaveLength(50)
        expect(tab.dom.visible("more")).toBe(true)
        expect(tab.dom.active).toBe(tab.dom.get("more"))
      } else {
        await until("finishes absorbed", () => entriesOf(tab).every(item => buttonsOf(item).length === 2))
        expect(entriesOf(tab)).toHaveLength(50)
        expect(tab.dom.visible("more")).toBe(false)
        // Terminal: the newest finish belongs to the newest start, the first row.
        expect(tab.dom.active).toBe(entriesOf(tab)[0]!)
      }
      expect(kindsOf(tab).every(kind => kind === "Tool call · Dispatch")).toBe(true)
    })
  }
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Focus is read when the page replaces the rows, and an interrupted exact search keeps its progress, its target and what is left of its restarts (ARS-025 sections 3.1 and 6).
// The real owner answers every request; the only injected answers are the closed `interrupted` body and a held request.

test("a finish the reader moved into while the older page was loading keeps the focus when its start arrives: the exact Finish details control, inside the call", async () => {
  await withSite(nativeInventory(sessions(1)), async (origin, site) => {
    for (let i = 0; i < 47; i++) claim(site, 200 + i, `Fact ${i}`)
    begin(site, "p1", "subagent", 100); begin(site, "p2", "subagent", 101); finish(site, "p1", "subagent", 102); finish(site, "p2", "subagent", 103); begin(site, "p3", "subagent", 104)
    for (let i = 0; i < 3; i++) claim(site, i, `Older ${i}`)
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    let asked = 0
    const hold: Intercept = (path, body) => {
      if (path !== "/catalog/session/timeline" || JSON.parse(body).continuation === undefined) return
      asked++
      return held.then(() => fetch(`${origin}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body }))
    }
    const tab = await openTab(origin, hold)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 50)
    tab.dom.get("more").focus()
    tab.click("more")
    await until("older page asked for", () => asked === 1)
    phaseOf(entriesOf(tab)[48]!, "Finish details").focus() // the reader moves into the standalone finish while the page is on its way
    release()
    await until("older page", () => entriesOf(tab).length === 53)
    const call = entriesOf(tab)[48]!
    expect(buttonsOf(call)).toEqual(["Start details", "Finish details"])
    expect(tab.dom.active).toBe(phaseOf(call, "Finish details"))
  })
})

/** The named steps decide how each continuation request is answered, in the order they are asked: it is passed on, answered with the one closed `interrupted` body, or passed on after the finish of a call that is still running was recorded. */
type Step = "pass" | "interrupt" | { finish: string }
function scripted(site: RouteSite, steps: Step[], hold?: { at: number; until: Promise<void>; origin: string }) {
  const asked: string[] = []
  let armed = false, fresh = 0
  const intercept: Intercept = (path, body) => {
    const request = JSON.parse(body) as { continuation?: string }
    if (armed && path === "/catalog/session/timeline" && request.continuation === undefined && fresh++ === hold?.at) {
      // A first page the search asks for again is held on its way, then answered by the real owner.
      return hold.until.then(() => fetch(`${hold.origin}${path}`, { method: "POST", headers: { Origin: hold.origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body }))
    }
    if (!armed || path !== "/catalog/session/timeline" || request.continuation === undefined) return
    const step = steps[asked.push(request.continuation) - 1] ?? "pass"
    if (step === "interrupt") return json({ status: "interrupted" })
    if (typeof step === "object") finish(site, step.finish, "subagent", 400 + asked.length)
  }
  return { asked, intercept, arm: () => { armed = true }, fresh: () => fresh }
}

for (const via of ["entry link", "named return"] as const) {
  for (const spent of [false, true]) {
    test(`an interrupted ${via} search keeps its pages and its target, resumes on the same continuation, and keeps the restarts it already used when the next answer is changed (${spent ? "the bound is spent" : "within the bound"})`, async () => {
      const inventory = nativeInventory([{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0", created: Date.UTC(2026, 11, 9) }])
      await withSite(inventory, async (origin, site) => {
        const old = begin(site, "old", "bash", 0); const ended = finish(site, "old", "bash", 1)
        expect(old).toBeTruthy()
        for (let i = 0; i < 120; i++) claim(site, 10 + i, `Fact ${i}`)
        at(iso(300), () => site.store.record(actor("ses_0", "reviewer"), undefined, { kind: "qa", statement: "QA cites the old call", verdict: "fail", evidence_ids: [(ended as { id: string }).id] }))
        for (const id of ["s1", "s2", "s3"]) begin(site, id, "subagent", 310 + Number(id[1]))
        // The three calls that are still running are in every page of the search that has read the head: each finish is a related addition, so the owner answers changed.
        const steps: Step[] = spent ? [{ finish: "s1" }, "interrupt", { finish: "s2" }, { finish: "s3" }] : [{ finish: "s1" }, "interrupt", { finish: "s2" }]
        const script = scripted(site, steps)
        const tab = await openTab(origin, script.intercept)
        await until("list", () => tab.dom.labels().length === 1)
        tab.open("Session 1")
        await until("first page", () => entriesOf(tab).length === 50)
        if (via === "entry link") {
          const qa = kindsOf(tab).indexOf("QA")
          within(entriesOf(tab)[qa]!, "button")!.click()
          await until("QA detail", () => tab.dom.get("journal").descendants().some(node => node.tag === "a" && node.textContent.startsWith("Tool finished")))
          script.arm()
          tab.dom.get("journal").descendants().find(node => node.tag === "a" && node.textContent.startsWith("Tool finished"))!.click()
        } else {
          tab.click("more"); await until("second page", () => entriesOf(tab).length === 100)
          tab.click("more"); await until("last page", () => !tab.dom.visible("more"))
          const link = tab.dom.get("journal").descendants().find(node => node.tag === "a" && node.textContent.includes("Open child Session"))!
          link.focus(); link.click()
          await until("child", () => tab.dom.visible("return"))
          script.arm()
          tab.click("return")
        }
        await until("interrupted", () => tab.dom.visible("timeline-notice") && /interrupted/.test(tab.dom.text("timeline-notice-text")))
        expect(entriesOf(tab).length).toBeGreaterThan(0) // the pages already read stay
        expect(tab.dom.text("timeline-notice-action")).toBe("Retry")
        expect(script.asked).toHaveLength(2)
        tab.dom.get("timeline-notice-action").focus(); tab.click("timeline-notice-action")
        if (!spent) {
          if (via === "entry link") await until("found", () => !!tab.dom.active && tab.dom.active.textContent === "Finish details" && tab.dom.active.getAttribute("aria-expanded") === "true")
          else await until("found", () => !!tab.dom.active && tab.dom.active.tag === "a" && tab.dom.active.textContent.includes("Open child Session"))
          expect(script.asked[2]).toBe(script.asked[1]) // Retry asked for the same continuation
          expect(tab.dom.visible("timeline-notice")).toBe(false)
        } else {
          await until("changed view", () => tab.dom.visible("timeline-notice") && /This view changed/.test(tab.dom.text("timeline-notice-text")))
          expect(script.asked[2]).toBe(script.asked[1])
          expect(script.asked).toHaveLength(4) // two restarts in all, the third changed answer ends it: no further request
          expect(entriesOf(tab)).toHaveLength(0)
          expect(tab.dom.text("timeline-notice-action")).toBe("Reload")
        }
      })
    })
  }
}

test("a restart is one request in flight: while the fresh first page is pending the changed chain is gone and More starts nothing, then the search finds its target", async () => {
  const inventory = nativeInventory([{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0", created: Date.UTC(2026, 11, 9) }])
  await withSite(inventory, async (origin, site) => {
    for (let i = 0; i < 120; i++) claim(site, 10 + i, `Fact ${i}`)
    for (const id of ["s1", "s2"]) begin(site, id, "subagent", 310 + Number(id[1]))
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    // Place 0 of the first pages asked for once armed is the return's own read, 1 is the restart the first changed answer causes, 2 is the restart after Retry: that one is held.
    const script = scripted(site, [{ finish: "s1" }, "interrupt", { finish: "s2" }], { at: 2, until: gate, origin })
    const tab = await openTab(origin, script.intercept)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 50)
    tab.click("more"); await until("second page", () => entriesOf(tab).length === 100)
    tab.click("more"); await until("last page", () => !tab.dom.visible("more"))
    const link = tab.dom.get("journal").descendants().find(node => node.tag === "a" && node.textContent.includes("Open child Session"))!
    link.focus(); link.click()
    await until("child", () => tab.dom.visible("return"))
    script.arm()
    tab.click("return")
    await until("interrupted", () => tab.dom.visible("timeline-notice") && /interrupted/.test(tab.dom.text("timeline-notice-text")))
    tab.dom.get("timeline-notice-action").focus(); tab.click("timeline-notice-action")
    await until("restart pending", () => script.fresh() === 3)
    expect(script.asked).toHaveLength(3)
    expect(entriesOf(tab)).toHaveLength(0)               // the changed chain's rows are gone at once
    expect(tab.dom.visible("journal-view")).toBe(false)  // and so is the continuation control that belonged to it
    tab.click("more"); tab.click("more")
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(script.asked).toHaveLength(3)                 // the obsolete cursor was asked for once
    expect(script.fresh()).toBe(3)                       // and no other first page was started
    release()
    await until("found", () => entriesOf(tab).length === 122)
    expect(script.fresh()).toBe(3)
    expect(script.asked.slice(3).every(token => token !== script.asked[1])).toBe(true)
  })
})
