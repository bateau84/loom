import { test, expect } from "bun:test"
import { createHash } from "node:crypto"
import { createServer } from "node:net"
import { CATALOG_HEADER, startDashboardListener } from "../src/dashboard-listener.js"
import type { SessionTimelinePosition } from "../src/engineering-history.js"
import { entriesOf, FakeDom, FakeHistory, FakeNode, freePort, hex, json, linksIn, openTab, rowsOf, until, withinNode as within, withSite, type Intercept, type Sent, type Tab, titleOf, nameIn, named, NO_TITLE, TITLE_PREFIX } from "./helpers/fake-browser.js"
import { hostile, nativeInventory, type NativeRow } from "./helpers/fake-native-inventory.js"
import { activityFixture, STATISTICS, unread } from "./helpers/recorded-activity-fixtures.js"
import type { RouteSite } from "./helpers/route-site.js"

// The simulated browser (a small DOM built from the served markup, a history that fires popstate, and the real
// listener over a real catalog, Store and witness) lives in helpers/fake-browser.ts, shared with the Plan view tests.

test("the served page is inert, self-contained and allowed only by exact content hashes", async () => {
  await withSite(nativeInventory(rowsOf(2)), async origin => {
    const response = await fetch(`${origin}/`)
    const html = await response.text()
    const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!
    const style = /<style>([\s\S]*)<\/style>/.exec(html)![1]!
    const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`
    const policy = response.headers.get("content-security-policy")!
    expect(policy).toContain(`script-src ${hash(script)};`)
    expect(policy).toContain(`style-src ${hash(style)};`)
    for (const directive of ["default-src 'none'", "connect-src 'self'", "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'"]) expect(policy).toContain(directive)
    expect(policy).not.toContain("unsafe")
    expect(response.headers.get("cache-control")).toBe("no-store")
    // Everything outside the one script and style block is markup that cannot load or run anything.
    const markup = html.replace(script, "").replace(style, "")
    expect(markup).not.toMatch(/\son[a-z]+=|\ssrc=|\sstyle=|javascript:|https?:\/\/(?!www\.w3\.org)/i)
    // Server text can only become text; nothing is stored beyond history.state, and the address never changes.
    expect(script).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|caches\b|location\.(hash|search|href|assign|replace)|innerHTML|insertAdjacentHTML|outerHTML|eval\(|new Function|WebSocket|EventSource|sendBeacon|postMessage|console\.|Authorization|Bearer/)
    expect([...new Set([...script.matchAll(/history\.(\w+)/g)].map(match => match[1]))].sort()).toEqual(["back", "go", "pushState", "replaceState", "scrollRestoration", "state"])
    for (const call of script.matchAll(/history\.(?:push|replace)State\(([^)]*)\)/g)) expect(call[1]!.split(",").pop()!.trim()).toBe('""')
    expect(html).not.toContain("/pair/challenge")
    expect(html).not.toContain("Pair this tab")
    const tab = await openTab(origin)
    await until("first read", () => tab.dom.visible("view-list") && tab.dom.labels().length === 2)
  })
})

test("every control is a native button or link in reading order, with no web approval or credential field", async () => {
  await withSite(undefined, async origin => {
    const html = await (await fetch(`${origin}/`)).text()
    const markup = html.replace(/<script>[\s\S]*<\/script>/, "").replace(/<style>[\s\S]*<\/style>/, "")
    const buttons = [...markup.matchAll(/<button\b[^>]*>/g)].map(([tag]) => ({ id: /\bid="([^"]*)"/.exec(tag)![1], type: /\btype="([^"]*)"/.exec(tag)?.[1] }))
    expect(buttons).toEqual(["browse", "rail-refresh", "prev", "next", "activity-retry", "more-actions", "timeline-notice-action", "more", "journal-unavailable-retry", "restart", "retry-unavailable"].map(id => ({ id, type: "button" })))
    expect([...markup.matchAll(/<a\b[^>]*\bid="([^"]*)"/g)].map(match => match[1])).toEqual(["skip", "project", "return", "go-timeline", "go-plan", "back"])
    expect([...markup.matchAll(/\btabindex="([^"]*)"/g)].every(([, value]) => value === "-1")).toBe(true)
    expect(markup).not.toMatch(/<(input|select|textarea|form)\b|\brole="(?!status")/)
    // The native disclosures in the markup are the Session team, Related Actions and the skill-load records (all in the supporting column, which comes
    // first) and Coverage and limitations;
    // Plan panels and task details are built by the page.
    expect([...markup.matchAll(/<details\b[^>]*>/g)].map(([tag]) => /\bid="([^"]*)"/.exec(tag)![1])).toEqual(["team-block", "related", "stats", "coverage-limits"])
    expect(markup.indexOf('id="skip"')).toBeLessThan(markup.indexOf('<header id="masthead">'))
    expect(markup).toContain('aria-label="Project and Sessions"')
  })
})

test("opening the site goes straight to the Session list, each Session named by its exact title, with no pairing step", async () => {
  const inventory = nativeInventory([
    { id: hostile.id, title: hostile.title, archived: true },
    { id: "ses_child", title: "child", parentID: hostile.id },
    { id: "ses_unlinked", title: undefined },
    { id: "ses_foreign", title: "foreign", local: false },
  ])
  await withSite(inventory, async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 2)
    // The exact titles, the hostile one as text; the Session with none says so in the one fixed way, with no number. The rail lists roots only (ARS-025 section 2):
    // the child is a family note of its parent's Timeline, not a row.
    expect(tab.dom.labels()).toEqual([hostile.title, NO_TITLE])
    expect(tab.dom.links().map(link => nameIn(link)!.textContent)).toEqual([named(hostile.title), NO_TITLE])
    // Each link also says where it is among the choices, outside the title.
    expect(tab.dom.cues()).toEqual(["Sessions · row 1 on this page", "Sessions · row 2 on this page"])
    expect(tab.sent.map(request => request.path)).toEqual(["/catalog/sessions"])
    expect(tab.sent[0]!.body).toBe("{}")
    expect(tab.sent[0]!.headers).toEqual({ "Content-Type": "application/json", "X-Loom-Catalog": "1" })
    expect(tab.sent[0]!.init).toMatchObject({ method: "POST", credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer" })
    expect(tab.dom.views()).toEqual(["list"])
    // The native test rows carry no directory evidence, so they are one Unknown working directory section, closed on a fresh visit (DS-004 "Directory disclosures").
    expect(tab.dom.groupButtons().map(button => button.textContent)).toEqual(["Unknown working directory"])
    expect(tab.dom.groupButtons()[0]!.getAttribute("aria-expanded")).toBe("false")
    expect(tab.dom.visible("rail-group-1")).toBe(false)
    expect(tab.dom.get("sessions").getAttribute("aria-busy")).toBe("false")
    expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
    expect(tab.dom.text("list-status")).toBe("Loading Sessions…")
    expect(tab.dom.visible("list-status")).toBe(false)
    expect(tab.dom.text("coverage")).toContain("Showing 2 Sessions")
    expect(tab.dom.text("announce")).toBe(tab.dom.text("coverage"))
    expect(tab.dom.text("main")).toContain("Which Sessions you can find does not depend on which project started first. Which histories you can read here may differ.")
    // Opening the site does not steal focus from the skip link, and no native identifier, other Session's text or created element is present.
    expect(tab.dom.active).toBeUndefined()
    const text = tab.dom.all().join("\n")
    for (const leaked of [hostile.id, "ses_child", "ses_unlinked", "ses_foreign", "unlinked", "foreign"]) expect(text).not.toContain(leaked)
    expect(tab.dom.root.descendants().filter(node => ["img", "script", "style"].includes(node.tag))).toEqual([])
    expect(text).not.toMatch(/pair|disconnect|token|approve/i)
    expect(tab.dom.get("prev").hidden).toBe(true)
    expect(tab.dom.get("next").hidden).toBe(true)
  })
})

test("selecting a Session opens its journal in one request, with an honest empty state when nothing was verified; Back returns to the same link", async () => {
  const inventory = nativeInventory(rowsOf(4).map((row, i) => ({ ...row, title: `secret title ${i + 1}` })))
  await withSite(inventory, async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 4)
    tab.open("secret title 3")
    await until("session view", () => tab.dom.views()[0] === "session")
    expect(titleOf(tab.dom.get("h-session"))).toBe("secret title 3")
    // The heading names the Session by its exact title; the tab keeps one fixed name (ARS-022 P6), so no title reaches the tab or its history.
    expect(tab.dom.get("h-session").textContent).toBe("OpenCode title: secret title 3")
    expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
    expect(tab.active()).toBe("h-session")
    expect(tab.dom.text("view-session")).toContain("Loom has no records it can show for this Session")
    expect(tab.dom.text("view-session")).toContain(COVERAGE_NOTE)
    expect(tab.dom.text("view-session")).toContain("Which Sessions you can find does not depend on which project started first. Which histories you can read here may differ.")
    // Opening reads the journal, the Actions and the skill-load records, each by the one opaque handle; the catalog's select is not their authority.
    expect(tab.sent.slice(1).map(request => request.path).sort()).toEqual(["/catalog/session/actions", "/catalog/session/statistics", "/catalog/session/timeline"])
    expect(tab.count("/catalog/session")).toBe(0)
    for (const request of tab.sent.slice(1)) expect(JSON.parse(request.body)).toEqual({ handle: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(tab.dom.links().map(link => link.getAttribute("aria-current"))).toEqual([null, null, "true", null])
    // Only the selected link says Current, in text as well.
    expect(tab.dom.cues()).toEqual(["Sessions · row 1 on this page", "Sessions · row 2 on this page", "Sessions · row 3 on this page · Current", "Sessions · row 4 on this page"])
    expect(tab.dom.get("rail").classList.contains("collapsed")).toBe(true)
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("false")
    // The address never changes; state holds only opaque handles.
    const state = tab.history.state as Record<string, unknown>
    expect(state).toMatchObject({ view: "session", n: 1 })
    expect(JSON.stringify(tab.history.entries)).not.toMatch(/ses_|secret/)
    // Back to Sessions, via the page's own control, restores the list with focus on the link that opened it.
    tab.click("back")
    await until("restored list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 4 && tab.active() === "secret title 3")
    expect(tab.count("/catalog/sessions")).toBe(2)
    expect(tab.dom.links()[2]!.getAttribute("aria-current")).toBeNull()
    // The list is the rail: it is open again, and its aria-expanded agrees.
    expect(tab.dom.get("rail").classList.contains("collapsed")).toBe(false)
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
    // Forward restores the Session, rechecked with a fresh read.
    tab.history.forward()
    await until("forward session", () => tab.dom.views()[0] === "session" && tab.active() === "h-session")
    expect(tab.count("/catalog/session/timeline")).toBe(2)
    expect(titleOf(tab.dom.get("h-session"))).toBe("secret title 3")
    // Choosing another Session from the rail adds a destination and keeps one return path.
    tab.open("secret title 1")
    await until("second session", () => titleOf(tab.dom.get("h-session")) === "secret title 1")
    expect(tab.history.index).toBe(2)
    tab.history.back()
    await until("back to session 3", () => titleOf(tab.dom.get("h-session")) === "secret title 3")
  })
})

test("the fake browser honours the page's own stylesheet: a collapsed rail hides its Sessions at 320 px only", async () => {
  for (const [viewport, hidden] of [[320, true], [760, true], [761, false], [1280, false]] as const) {
    await withSite(nativeInventory(rowsOf(2)), async origin => {
      const tab = await openTab(origin, undefined, viewport)
      await until("list", () => tab.dom.labels().length === 2)
      expect(tab.dom.visible("browse")).toBe(viewport <= 760)
      tab.open("Session 1")
      await until("session", () => tab.dom.views()[0] === "session")
      expect(tab.dom.get("rail").classList.contains("collapsed")).toBe(true)
      expect(tab.dom.rendered(tab.dom.links()[0])).toBe(!hidden)
      // A hidden link cannot take focus, as in a real browser.
      tab.dom.links()[0]!.focus()
      expect(tab.dom.active === tab.dom.links()[0]).toBe(!hidden)
    })
  }
})

test("at 320 px Back to Sessions, browser Back and Forward reopen the rail and focus the Session that was opened", async () => {
  await withSite(nativeInventory(rowsOf(4)), async origin => {
    const tab = await openTab(origin, undefined, 320)
    await until("list", () => tab.dom.labels().length === 4)
    tab.open("Session 3")
    await until("session", () => tab.dom.views()[0] === "session")
    expect(tab.dom.rendered(tab.dom.links()[2])).toBe(false)
    // The page's own control.
    tab.click("back")
    await until("list again", () => tab.dom.views()[0] === "list" && tab.active() === "Session 3")
    expect(tab.dom.rendered(tab.dom.links()[2])).toBe(true)
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
    expect(tab.dom.get("rail").classList.contains("collapsed")).toBe(false)
    // Forward restores the detail and collapses; browser Back returns the same way.
    tab.history.forward()
    await until("forward", () => tab.dom.views()[0] === "session" && tab.active() === "h-session")
    expect(tab.dom.rendered(tab.dom.links()[2])).toBe(false)
    tab.history.back()
    await until("browser back", () => tab.dom.views()[0] === "list" && tab.active() === "Session 3")
    expect(tab.dom.rendered(tab.dom.links()[2])).toBe(true)
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
    // A reader who closed the list by hand still gets it back on return.
    tab.click("browse")
    expect(tab.dom.rendered(tab.dom.links()[2])).toBe(false)
    tab.open("Session 3")
  })
})

test("at 320 px a Session reached by browsing the rail still returns to the list with its link focused", async () => {
  await withSite(nativeInventory(rowsOf(3)), async origin => {
    const tab = await openTab(origin, undefined, 320)
    await until("list", () => tab.dom.labels().length === 3)
    tab.open("Session 1")
    await until("first", () => titleOf(tab.dom.get("h-session")) === "Session 1")
    tab.click("browse")
    expect(tab.dom.rendered(tab.dom.links()[1])).toBe(true)
    tab.open("Session 2")
    await until("second", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list" && tab.active() === "Session 2")
    expect(tab.dom.rendered(tab.dom.links()[1])).toBe(true)
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
  })
})

test("Back to Sessions after moving between Sessions lands on the list and leaves browser Back and Forward in order", async () => {
  await withSite(nativeInventory(rowsOf(60)), async origin => {
    const tab = await openTab(origin)
    await until("first page", () => tab.dom.labels().length === 50)
    tab.click("next")
    await until("second page", () => tab.dom.labels()[0] === "Session 51")
    tab.open("Session 52")
    await until("detail one", () => titleOf(tab.dom.get("h-session")) === "Session 52")
    tab.open("Session 55")
    await until("detail two", () => titleOf(tab.dom.get("h-session")) === "Session 55")
    const entries = tab.history.entries.length
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels()[0] === "Session 51")
    // The list the Session came from, not the previous detail, and its link has focus.
    expect(tab.dom.views()).toEqual(["list"])
    expect(tab.active()).toBe("Session 55")
    expect(tab.dom.get("prev").hidden).toBe(false)
    expect(tab.history.entries.length).toBe(entries + 1)
    expect(tab.history.index).toBe(entries)
    // Ordinary browser Back keeps its destinations: detail two, detail one, then the list.
    tab.history.back()
    await until("back to two", () => tab.dom.views()[0] === "session" && titleOf(tab.dom.get("h-session")) === "Session 55")
    tab.history.back()
    await until("back to one", () => tab.dom.views()[0] === "session" && titleOf(tab.dom.get("h-session")) === "Session 52")
    tab.history.back()
    await until("back to list", () => tab.dom.views()[0] === "list" && tab.active() === "Session 52")
    // Forward walks the same way, including the new list entry.
    for (const label of ["Session 52", "Session 55"]) {
      tab.history.forward()
      await until("forward to " + label, () => tab.dom.views()[0] === "session" && titleOf(tab.dom.get("h-session")) === label)
    }
    tab.history.forward()
    await until("forward to list", () => tab.dom.views()[0] === "list" && tab.active() === "Session 55")
    // From a detail that was reached straight from the list, Back to Sessions is the browser's own Back.
    tab.open("Session 54")
    await until("detail", () => titleOf(tab.dom.get("h-session")) === "Session 54")
    const before = tab.history.entries.length
    tab.click("back")
    await until("plain back", () => tab.dom.views()[0] === "list" && tab.active() === "Session 54")
    expect(tab.history.entries.length).toBe(before)
  })
})

test("browse control opens and closes the rail without changing the view (narrow layouts only)", async () => {
  await withSite(nativeInventory(rowsOf(2)), async origin => {
    const tab = await openTab(origin, undefined, 320)
    await until("list", () => tab.dom.labels().length === 2)
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
    tab.click("browse")
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("false")
    expect(tab.dom.get("rail").classList.contains("collapsed")).toBe(true)
    tab.click("browse")
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
    expect(tab.dom.views()).toEqual(["list"])
  })
})

test("a partial list offers More Sessions and Previous Sessions, and says it is partial", async () => {
  const inventory = nativeInventory(rowsOf(60))
  await withSite(inventory, async origin => {
    const tab = await openTab(origin)
    await until("first page", () => tab.dom.labels().length === 50)
    expect(tab.dom.text("coverage")).toContain("More Sessions are available. This list is partial.")
    expect(tab.dom.get("next").hidden).toBe(false)
    expect(tab.dom.get("prev").hidden).toBe(true)
    tab.click("next")
    await until("second page", () => tab.dom.labels().length === 10 && tab.dom.labels()[0] === "Session 51")
    expect(tab.dom.text("coverage")).toContain("read the list to its end")
    expect(tab.dom.get("next").hidden).toBe(true)
    expect(tab.dom.get("prev").hidden).toBe(false)
    // A page turn navigates to the list, not to a root: focus is on the first directory button.
    expect(tab.active()).toBe("Unknown working directory")
    // Previous Sessions returns to the first page by its private continuation trail.
    tab.click("prev")
    await until("first again", () => tab.dom.labels().length === 50 && tab.dom.labels()[0] === "Session 1")
    expect(tab.dom.get("prev").hidden).toBe(true)
    // Back and Forward re-read the same destinations.
    tab.history.back()
    await until("back to second page", () => tab.dom.labels()[0] === "Session 51")
    tab.history.back()
    await until("back to first page", () => tab.dom.labels()[0] === "Session 1" && tab.dom.labels().length === 50)
    expect(inventory.requests.filter(cursor => cursor === undefined).length).toBeGreaterThanOrEqual(3)
  })
})

test("a final page of the pinned host still has a next cursor; an empty trailing page is not reported as an empty project", async () => {
  await withSite(nativeInventory(rowsOf(30)), async origin => {
    const tab = await openTab(origin)
    await until("first page", () => tab.dom.labels().length === 30)
    expect(tab.dom.get("next").hidden).toBe(false)
    tab.click("next")
    await until("empty trailing page", () => tab.dom.text("coverage").startsWith("No more Sessions"))
    expect(tab.dom.labels()).toEqual([])
    expect(tab.dom.text("coverage")).not.toContain("No Sessions found in this project")
    expect(tab.dom.get("prev").hidden).toBe(false)
  })
})

test("sparse pages are not an empty project: zero rows with more to read says so and can continue", async () => {
  const rows: NativeRow[] = [...rowsOf(6 * 50, { local: false }).map((row, i) => ({ ...row, id: `ses_foreign_${i}` })), { id: "ses_found" }]
  await withSite(nativeInventory(rows), async origin => {
    const tab = await openTab(origin)
    await until("sparse answer", () => tab.dom.text("coverage").includes("found no Sessions yet"))
    expect(tab.dom.labels()).toEqual([])
    expect(tab.dom.text("coverage")).toContain("does not mean this project has none")
    expect(tab.dom.text("coverage")).not.toContain("No Sessions found in this project")
    expect(tab.dom.get("next").hidden).toBe(false)
    tab.click("next")
    await until("found", () => tab.dom.labels().length === 1)
  })
})

test("confirmed empty, unreadable and unreachable are different states, each with a way forward", async () => {
  const inventory = nativeInventory([])
  await withSite(inventory, async origin => {
    const tab = await openTab(origin)
    await until("empty", () => tab.dom.text("coverage").includes("No top-level Sessions to show"))
    expect(tab.dom.views()).toEqual(["list"])
    // The catalog cannot be read: not "no Sessions".
    inventory.state.fail = true
    tab.click("project")
    await until("unavailable", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.text("h-unavailable")).toBe("Catalog unavailable")
    expect(tab.dom.text("down-text")).toContain("does not mean there are no Sessions")
    expect(tab.dom.text("coverage")).toBe("")
    expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
    expect(tab.active()).toBe("h-unavailable")
    expect(tab.dom.text("announce")).toContain("Catalog unavailable")
    expect(tab.dom.all().join("\n")).not.toContain("secret")
    // Retry reads again and recovers once the owner can.
    inventory.state.fail = false
    inventory.state.rows = rowsOf(2)
    tab.click("retry-unavailable")
    await until("recovered", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 2)
    expect(tab.active()).toBe("h-list")
    // Loom itself unreachable.
    tab.setNetwork(false)
    tab.click("project")
    await until("unreachable", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.text("down-text")).toContain("couldn't be reached")
    expect(tab.dom.text("down-text")).toContain("Reopen " + origin + "/ from this computer while Loom is running.")
    tab.setNetwork(true)
    tab.click("retry-unavailable")
    await until("reachable again", () => tab.dom.views()[0] === "list")
  })
})

test("a disposed owner leaves the page unavailable, never empty", async () => {
  const inventory = nativeInventory(rowsOf(3))
  await withSite(inventory, async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 3)
    inventory.dispose()
    tab.open("Session 2")
    // The journal answers with the one unavailable answer: no facts, no reason, and a way back.
    await until("history unavailable after disposal", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-unavailable"))
    expect(tab.dom.visible("journal-view")).toBe(false)
    expect(tab.dom.visible("family")).toBe(false)
    tab.click("back")
    await until("catalog unavailable after leaving", () => tab.dom.views()[0] === "unavailable" && tab.count("/catalog/sessions") === 2)
    expect(tab.dom.labels()).toEqual([])
    tab.click("retry-unavailable")
    await until("still unavailable after retry", () => tab.count("/catalog/sessions") === 3 && tab.dom.views()[0] === "unavailable")
    expect(tab.dom.labels()).toEqual([])
  })
})

test("a stale handle shows no old data and offers the way back; a state from another page lifetime is never replayed", async () => {
  const inventory = nativeInventory(rowsOf(60))
  await withSite(inventory, async origin => {
    // The owner answers a handle it does not know (a restarted instance, a forged value) with the one unavailable answer.
    let stale = true
    const tab = await openTab(origin, path => stale && path === "/catalog/session/timeline"
      ? new Response(JSON.stringify({ status: "unavailable" }), { status: 200, headers: { "Content-Type": "application/json" } }) : unread(path))
    await until("list", () => tab.dom.labels().length === 50)
    tab.open("Session 2")
    await until("unavailable view", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-unavailable"))
    // The unavailable answer about the Session asked for cannot be told from "not admitted", so it is an observation of "no title" (ARS-022 P3).
    expect(titleOf(tab.dom.get("h-session"))).toBe("Title unavailable")
    expect(tab.dom.visible("journal-view")).toBe(false)
    expect(tab.dom.text("view-session")).toContain("History isn't available for this Session right now")
    expect(tab.active()).toBe("h-session")
    stale = false
    tab.click("back")
    await until("back at the list", () => tab.dom.views()[0] === "list" && tab.active() === "Session 2")
    // Going Forward re-reads the destination; once the owner stops knowing the handle the view is a changed one, never old data.
    stale = true
    tab.history.forward()
    await until("forward to the unavailable Session", () => tab.dom.views()[0] === "changed")
    expect(tab.dom.text("h-changed")).toBe("This view changed")
    expect(tab.dom.labels()).toEqual([])
    expect(tab.active()).toBe("h-changed")
    expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
    expect(tab.history.index).toBe(1)
    stale = false
    tab.click("restart")
    await until("fresh read", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 50)
    expect(tab.dom.labels()[0]).toBe("Session 1")
    expect(tab.active()).toBe("h-list")
    // A state from another page lifetime (reload, restored tab) is never replayed.
    const before = tab.sent.length
    tab.dom.window.dispatch("popstate", { state: { app: "loom-catalog", epoch: "0000000000000000", n: 1, view: "session", handle: "a".repeat(64), list: { cont: null, trail: [] } } })
    await until("foreign state", () => tab.dom.views()[0] === "changed")
    tab.dom.window.dispatch("popstate", { state: null })
    expect(tab.sent.length).toBe(before)
    expect(tab.dom.labels()).toEqual([])
  })
})

test("late answers for an abandoned selection are ignored", async () => {
  const inventory = nativeInventory(rowsOf(3))
  await withSite(inventory, async origin => {
    let held: ((response: Response) => void) | undefined
    let firstOpen = true
    const tab = await openTab(origin, (path, body) => {
      if (path !== "/catalog/session/timeline" || !firstOpen) return
      firstOpen = false
      return new Promise<Response>(resolve => { held = resolve; void body })
    })
    await until("list", () => tab.dom.labels().length === 3)
    tab.open("Session 1")
    await until("held", () => held !== undefined)
    tab.open("Session 3")
    await until("session 3", () => titleOf(tab.dom.get("h-session")) === "Session 3")
    held!(new Response(JSON.stringify({ session: { handle: "a".repeat(64), title: "Session 1" }, parent: null, children: [], facts: [], continuation: null }),
      { status: 200, headers: { "Content-Type": "application/json" } }))
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(titleOf(tab.dom.get("h-session"))).toBe("Session 3")
    expect(tab.history.index).toBe(1)
  })
})

test("double activation does not stack requests", async () => {
  await withSite(nativeInventory(rowsOf(60)), async origin => {
    const tab = await openTab(origin)
    await until("first page", () => tab.dom.labels().length === 50)
    tab.click("next")
    tab.click("next")
    await until("second page", () => tab.dom.labels().length === 10)
    expect(tab.count("/catalog/sessions")).toBe(2)
  })
})

test("unexpected, forged or hostile answers become a plain failure with no markup", async () => {
  const aHandle = "a".repeat(64)
  const page = (row: unknown) => ({ answer: { status: "ok", rows: [row], coverage: "end-reached", continuation: null } })
  const answers: Array<{ answer: unknown; status?: number }> = [
    // The retired label wire, a missing or extra key, and a title that fails the owner's own checks (ARS-022 P2): the page never repairs or shortens one.
    page({ handle: aHandle, label: "Session 1" }), page({ handle: aHandle }), page({ handle: aHandle, title: "ok", label: "Session 1" }), page({ handle: aHandle, title: "ok", id: "ses_x" }),
    page({ handle: aHandle, title: "a\nb" }), page({ handle: aHandle, title: "a\tb" }), page({ handle: aHandle, title: "a\u2028b" }), page({ handle: aHandle, title: "x".repeat(513) }),
    page({ handle: aHandle, title: "" }), page({ handle: aHandle, title: "\u200b \u3000" }), page({ handle: aHandle, title: "x\ud83d" }), page({ handle: aHandle, title: "\ude00" }),
    page({ handle: aHandle, title: 7 }), page({ handle: aHandle, title: ["a"] }), page({ handle: aHandle, title: undefined }),
    page({ handle: "not-a-handle", title: "Session 1" }),
    { answer: { status: "ok", rows: [], coverage: "everything", continuation: null } },
    { answer: { status: "ok", rows: [], coverage: "end-reached", continuation: "ses_native_cursor" } }, // not the owner key: 64 lowercase hexadecimal characters
    { answer: { status: "ok", rows: Array.from({ length: 70 }, (_, i) => ({ handle: "a".repeat(64), title: `Session ${i + 1}` })), coverage: "end-reached", continuation: null } },
    { answer: { rows: [] } },
    { answer: "text", status: 200 },
    { answer: {}, status: 500 },
  ]
  for (const { answer, status } of answers) {
    await withSite(nativeInventory(rowsOf(1)), async origin => {
      const tab = await openTab(origin, path => path === "/catalog/sessions"
        ? new Response(typeof answer === "string" ? answer : JSON.stringify(answer), { status: status ?? 200 }) : undefined)
      await until("failure", () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text")).toStartWith("Loom gave an unexpected answer (status ")
      expect(tab.dom.labels()).toEqual([])
      expect(tab.dom.all().join("\n")).not.toContain("<img")
    })
  }
  await withSite(nativeInventory(rowsOf(2)), async origin => {
    const tab = await openTab(origin, path => path === "/catalog/session/timeline"
      ? new Response(JSON.stringify({ session: { handle: "a".repeat(64), title: "<img src=x onerror=alert(1)>\n" }, parent: null, children: [], facts: [], continuation: null }), { status: 200 }) : undefined)
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("Session 1")
    await until("failure", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.all().join("\n")).not.toContain("<img")
  })
})

test("a failed selection read leaves the list in place with a named failure and focus on the link", async () => {
  await withSite(nativeInventory(rowsOf(2)), async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 2)
    tab.setNetwork(false)
    tab.open("Session 2")
    await until("notice", () => tab.dom.visible("list-status"))
    expect(tab.dom.text("list-status")).toContain("Couldn't open this Session.")
    expect(tab.active()).toBe("Session 2")
    expect(tab.dom.labels()).toEqual(["Session 1", "Session 2"])
    expect(tab.history.index).toBe(0)
  })
})

test("the catalog headers are the only route to data: the page never calls the listener without them", async () => {
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    for (const request of tab.sent) expect(request.headers[CATALOG_HEADER === "x-loom-catalog" ? "X-Loom-Catalog" : CATALOG_HEADER]).toBe("1")
  })
})

// ADR-005 section B on the page: the journal of one Session, read through the real route.
const headingsOf = (tab: Tab) => tab.dom.get("journal").children.filter(node => node.tag === "h2").map(node => node.textContent)
const ownTime = (iso: string) => new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(iso))
const dayOf = (iso: string) => new Intl.DateTimeFormat(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(new Date(iso))
// ADR-007 section 5's fixed coverage note, whose last four sentences are the fixed Dispatch passage of DS-004 "Isolated Part A".
const DISPATCH_START = "Tool call · Dispatch started"
const COVERAGE_NOTE = "Shows what Loom recorded for this Session in this project: tool calls, skill and review-lens loads, and the agents' own records, " +
  "newest first, at the times Loom recorded them. It does not say where each step ran. Loom's records can be incomplete: work it did not record, " +
  "records removed later, records it cannot read and some kinds of Loom records are not shown, and tool inputs, results and skill text are not kept. " +
  "Dispatch prompt unavailable. Return unavailable. Dispatch calls aren't linked to child Sessions. Host outcomes describe tool calls, not whether the assigned work succeeded."

/**
 * A crafted answer for the Session the page asked about (the page's own wire checks are under test). It is the fallback form
 * (`scope: "this-instance"`, facts of exactly kind, recorded time and agent), which a Session this instance no longer
 * serves really gets; the retained form is covered by the composed tests over the real owner.
 */
const crafted = (title: string, extra: Record<string, unknown> | ((request: { handle: string; continuation?: string }) => Record<string, unknown>)): Intercept => (path, body) => {
  if (path !== "/catalog/session/timeline") return
  const request = JSON.parse(body) as { handle: string; continuation?: string }
  // A witnessed body names no title (ARS-025 4.2): "title" is the Session's name in the test, not in the wire.
  void title
  const answer: Record<string, any> = { session: { handle: request.handle, title: null }, scope: "this-instance", tracking: false, parent: null, children: [], facts: [], continuation: null, ...(typeof extra === "function" ? extra(request) : extra) }
  // A witnessed fact carries its attribution, null without tracking: the tests that are not about it write the fact without.
  if (answer.scope === "this-instance" && Array.isArray(answer.facts)) answer.facts = answer.facts.map((fact: any) => fact && typeof fact === "object" && !("attribution" in fact) ? { ...fact, attribution: null } : fact)
  return json(answer)
}

/** A retained journal answer in the ARS-025 wire: `occurrences` as given, every other key as a plain first page has it. */
const occurrenceOf = (fact: unknown, over: Record<string, unknown> = {}) => ({ occurrence: "fact", dated: true, tied: false, attribution: null, fact, ...over })
const craftedRetained = (body: Record<string, unknown> | ((request: { handle: string; continuation?: string }) => Record<string, unknown>)): Intercept => (path, text) => {
  if (path !== "/catalog/session/timeline") return
  const request = JSON.parse(text) as { handle: string; continuation?: string }
  return json({ session: { handle: request.handle, title: "Session 1" }, scope: "retained", tracking: false, family: "links", occurrences: [], continuation: null, ...(typeof body === "function" ? body(request) : body) })
}

test("a Session's journal lists entries in recorded order with the configured agent, how each was known and a named time zone", async () => {
  await withSite(nativeInventory(rowsOf(2)), async (origin, site) => {
    site.record("ses_0", "reviewer"); site.record("ses_0", "coder.2", "result"); site.record("ses_0", "reviewer", "concern")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("Session 1")
    await until("journal", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 3)
    expect(tab.active()).toBe("h-session")
    expect([tab.dom.visible("journal-view"), tab.dom.visible("journal-empty"), tab.dom.visible("journal-unavailable"), tab.dom.visible("family")]).toEqual([true, false, false, false])
    const items = entriesOf(tab)
    // Newest first: each fact was recorded a second after the one before, so the last one recorded is the first one shown.
    expect(items.map(item => within(item, "span", "kind")!.textContent)).toEqual(["Concern", "Result", "Claim"])
    expect(items.map(item => /(reviewer|coder\.2)(Claim|Result|Concern)FACT-TEXT-SECRETReported by the agent, not independently checkedEntry details$/.test(item.textContent))).toEqual([true, true, true])
    expect(items.map(item => item.textContent.includes("coder.2"))).toEqual([false, true, false])
    for (const item of items) {
      const time = within(item, "time")!
      expect(time.getAttribute("datetime")).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
      expect(time.textContent).toBe(ownTime(time.getAttribute("datetime")!))
    }
    expect(headingsOf(tab)).toEqual([dayOf(within(items[0]!, "time")!.getAttribute("datetime")!)])
    expect(tab.dom.text("reading-note")).toContain(new Intl.DateTimeFormat().resolvedOptions().timeZone)
    expect(tab.dom.text("reading-note")).toContain("Times are when Loom recorded each entry")
    expect(tab.dom.text("view-session")).toContain(COVERAGE_NOTE)
    // The retained journal lists the start of each agent's text. No record ID, ledger position or native ID reaches any node of the page.
    const text = tab.dom.all().join("\n")
    expect(text).toContain("FACT-TEXT-SECRET")
    for (const leaked of ["ses_0", "ses_1", "record_id", "host_status"]) expect(text).not.toContain(leaked)
    expect(tab.dom.text("announce")).toBe("Session. 3 entries shown.")
    expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
  })
})

/** Focus is on a journal entry the reader can see now (an off-screen heading would be invisible focus). */
const onScreenEntry = (tab: Tab) => !!tab.dom.active && entriesOf(tab).includes(tab.dom.active) && tab.dom.rect(tab.dom.active).bottom > 0 && tab.dom.rect(tab.dom.active).top < tab.dom.viewportHeight
const faceOf = (node: FakeNode) => node.descendants().find(item => item.tag === "span" && item.className.startsWith("face"))!

test("who is in the journal: the five study portraits only for exactly those names, a neutral monogram for anyone else, and a team column that lists the agents Loom recorded entries for", async () => {
  await withSite(nativeInventory(rowsOf(2)), async (origin, site) => {
    for (const agent of ["general", "Coder", "reviewer", "critic", "critic"]) site.record("ses_0", agent)
    site.record("ses_0", "reviewer", "concern")
    // The team is the answer's recorded entries by agent (not the entries loaded), so a shared body is served with the names this journal uses.
    let tab: Tab
    tab = await openTab(origin, (path, text) => {
      if (path !== STATISTICS) return
      const body = activityFixture("valid/inclusive-recorded.json")
      body.session = { handle: JSON.parse(text).handle, title: titleOf(tab.dom.get("h-session")) }
      body.team.recorded = { entries: 6, by_agent: [{ agent: "general", entries: 1 }, { agent: "Coder", entries: 1 }, { agent: "reviewer", entries: 2 }, { agent: "critic", entries: 2 }] }
      return json(body)
    })
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("Session 1")
    await until("journal", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 6 && tab.dom.visible("team-body"))
    const faces = entriesOf(tab).map(faceOf)
    expect(faces.map(face => face.getAttribute("aria-hidden"))).toEqual(Array(6).fill("true")) // Decorative: the name is always written beside it.
    // Newest first: the reviewer's concern was recorded last, so it is shown first, and the first agent recorded is shown last.
    expect(faces.map(face => face.className)).toEqual(["face", "face mono", "face mono", "face", "face", "face"])
    expect(faces.map(face => face.className === "face" ? within(face, "use")!.getAttribute("href") : face.textContent)).toEqual(["#p-reviewer", "C", "C", "#p-reviewer", "#p-coder", "#p-general"])
    expect(tab.dom.visible("desk")).toBe(true)
    expect(tab.dom.get("columns").classList.contains("solo")).toBe(false)
    // (A monogram's letter is the first text of its item; a portrait has none.) Most entries first; equal counts in the order the answer gave.
    expect(tab.dom.get("team").descendants().filter(item => item.tag === "li").map(item => item.textContent)).toEqual(["reviewer2 entries", "Ccritic2 entries", "general1 entry", "Coder1 entry"])
    expect(tab.dom.text("team-block")).toContain("A portrait is not proof of a role or authority.")
    // A concern the agent reported is set apart, and says what it is in text; nothing else is.
    expect(entriesOf(tab).map(item => within(item, "div", "entry warn") !== undefined)).toEqual([true, false, false, false, false, false])
    // A Session with no loaded entries has no Related Actions, but its supporting column holds the team and the records as Loom answered them (here
    // the answer could not be read, so each says so and no number), never an empty column.
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list")
    tab.open("Session 2")
    await until("empty", () => tab.dom.visible("journal-empty"))
    expect(tab.dom.visible("related")).toBe(false)
    expect(tab.dom.visible("team-block")).toBe(true)
    expect(tab.dom.visible("stats")).toBe(true)
    expect(tab.dom.visible("desk")).toBe(true)
    expect(tab.dom.get("columns").classList.contains("solo")).toBe(false)
  }, { plans: true })
})

test("the coverage note is one closed disclosure directly after a concise visible qualification, with the fixed ADR-007 wording and the instance-only warning left visible", async () => {
  await withSite(nativeInventory(rowsOf(2)), async (origin, site) => {
    site.record("ses_0", "reviewer")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("Session 1")
    await until("journal", () => entriesOf(tab).length === 1)
    const disclosure = tab.dom.get("coverage-limits")
    expect(disclosure.tag).toBe("details")
    expect(disclosure.open).toBe(false)
    expect(within(disclosure, "summary")!.textContent).toBe("Coverage and limitations")
    expect(tab.dom.text("coverage-text")).toBe(COVERAGE_NOTE)
    // Order: the visible qualification, then the disclosure, then the entries. The qualification does not need opening.
    const order = tab.dom.root.descendants()
    const lead = order.find(item => item.className === "lead")!
    expect(lead.textContent).toBe("Loom's own records, newest first. Times are when Loom recorded each entry, not when the work ran. The records can be incomplete.")
    expect(tab.dom.visible("coverage-limits")).toBe(true)
    expect([lead, disclosure, tab.dom.get("journal")].map(item => order.indexOf(item))).toEqual([...[lead, disclosure, tab.dom.get("journal")].map(item => order.indexOf(item))].sort((a, b) => a - b))
    expect(order.indexOf(disclosure) - order.indexOf(lead)).toBeLessThan(3)
    // The scope line (finding a Session versus reading its history here) is outside the disclosure and always visible.
    const warning = within(tab.dom.get("view-session"), "p", "note")!
    expect(warning.textContent).toBe("Which Sessions you can find does not depend on which project started first. Which histories you can read here may differ.")
    expect(disclosure.contains(warning)).toBe(false)
    // Opening it is the native summary's own toggle, with no history entry.
    const before = tab.history.index
    within(disclosure, "summary")!.click()
    expect(disclosure.open).toBe(true)
    expect(tab.history.index).toBe(before)
  })
})

test("Coverage and limitations is each history entry's own: a fresh Session starts closed, and Back and Forward bring back what that entry had", async () => {
  await withSite(nativeInventory(rowsOf(3)), async (origin, site) => {
    site.record("ses_0", "reviewer"); site.record("ses_2", "coder")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 3)
    const limits = () => tab.dom.get("coverage-limits")
    const toggle = () => within(limits(), "summary")!.click() // The summary's own activation: what Enter and Space do.
    tab.open("Session 1")
    await until("session 1", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 1)
    expect(limits().open).toBe(false)
    toggle()
    expect(limits().open).toBe(true)
    // A fresh Session never inherits the open disclosure; opening and closing it there is that destination's own.
    tab.open("Session 3")
    await until("session 3", () => titleOf(tab.dom.get("h-session")) === "Session 3" && entriesOf(tab).length === 1)
    expect(limits().open).toBe(false)
    toggle(); expect(limits().open).toBe(true)
    toggle(); expect(limits().open).toBe(false)
    // Back to Session 1 restores it open (it was open when left); Forward restores Session 3 closed (it was closed when left).
    tab.history.back()
    await until("back", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 1)
    expect(limits().open).toBe(true)
    tab.history.forward()
    await until("forward", () => titleOf(tab.dom.get("h-session")) === "Session 3" && entriesOf(tab).length === 1)
    expect(limits().open).toBe(false)
    // Left open in Session 3 and brought back, it is open there too, and Session 1 still has its own state.
    toggle()
    tab.history.back()
    await until("back again", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 1)
    expect(limits().open).toBe(true)
    tab.history.forward()
    await until("forward again", () => titleOf(tab.dom.get("h-session")) === "Session 3" && entriesOf(tab).length === 1)
    expect(limits().open).toBe(true)
    // Through the list: a Session opened from it is fresh and closed, whatever the previous one had.
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list")
    tab.open("Session 1")
    await until("session 1 again", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 1)
    expect(limits().open).toBe(false)
  })
})

test("the page shows the owner's recorded order newest first, keeps one date together after a clock set-back, and marks every tied entry, also across a page", async () => {
  await withSite(nativeInventory(rowsOf(1)), async (origin, site) => {
    // 70 facts written newest-first (so insertion order is the reverse of time order). Entries 16 to 23 share one
    // time: shown newest first, the 46 newer entries come first and that group then straddles the 50-entry boundary, so the owner ends the first page before it.
    const stamp = (n: number) => new Date(Date.UTC(2026, 11, 10, 22, 0, 0) + (n < 16 ? n : n < 24 ? 16 : n - 7) * 1000 * 60 * 20).toISOString()
    for (let n = 69; n >= 0; n--) site.record("ses_0", "reviewer", "claim", stamp(n))
    const programmatic = () => {
      const events: Array<{ recorded_at: string; tied: boolean }> = []
      let after: SessionTimelinePosition | undefined
      for (let guard = 0; guard < 10; guard++) {
        const page = site.witness.timeline("ses_0", { ...(after ? { after } : {}), limit: 50 })
        if (page.status !== "available") throw new Error("unavailable")
        events.push(...page.events)
        if (!page.next_after) return events
        after = page.next_after
      }
      throw new Error("did not end")
    }
    const owned = programmatic()
    expect(owned.map(event => event.recorded_at)).toEqual([...owned.map(event => event.recorded_at)].sort().reverse())
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length > 0)
    const tiedOf = () => entriesOf(tab).map(item => item.className === "tie")
    const timesOf = () => entriesOf(tab).map(item => within(item, "time")!.getAttribute("datetime")!)
    // First page: the group is not started on it, so no entry on it is marked; the page is shorter than 50.
    expect(entriesOf(tab).length).toBe(46)
    expect(tiedOf().every(flag => flag === false)).toBe(true)
    expect(tab.dom.visible("more")).toBe(true)
    tab.click("more")
    await until("everything", () => entriesOf(tab).length === 70)
    expect(timesOf()).toEqual(owned.map(event => event.recorded_at))
    // Browser and owner agree on which entries are tied, across the page boundary.
    expect(tiedOf()).toEqual(owned.map(event => event.tied))
    expect(tiedOf().filter(Boolean)).toHaveLength(8)
    const marked = entriesOf(tab).filter(item => item.className === "tie")
    for (const item of marked) expect(item.textContent).toContain("Relative order unknown")
    expect(entriesOf(tab).filter(item => item.className !== "tie").every(item => !item.textContent.includes("Relative order unknown"))).toBe(true)
    // A date is never split: headings are in strictly decreasing local-date order, one per distinct date.
    const heading = (iso: string) => dayOf(iso)
    const expected = [...new Set(owned.map(event => heading(event.recorded_at)))]
    expect(headingsOf(tab)).toEqual(expected)
    expect(tab.dom.text("reading-note")).toContain("newest first")
    expect(tab.dom.text("reading-note")).not.toContain("in the order it recorded them")
  })
})

// DS-004 "Recovery and continuity": on Back or a named return the prior eligible reading range comes back, re-read and
// rechecked, with the invoking control focused; when it cannot be safely restored the view is the changed one.
const secs = (n: number) => new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + n * 1000).toISOString()
/** 120 facts for ses_0 with a tie group of four that would straddle the first page (newest first, the 48 newest are shown before it): three pages of 48, 50 and 22. */
const longJournal = (site: RouteSite) => {
  for (let i = 0; i < 120; i++) site.record("ses_0", i % 2 ? "reviewer" : "coder", "claim", secs(i < 68 ? i : i < 72 ? 68 : i - 3))
}
// A child Session is a dated family note of its parent's Timeline (ARS-025 section 3), sorted by its native creation time among the facts. Newest first, these children
// are created before every fact the tests record (2026-12-10), so a page of the Timeline counts only facts and the note ends the chain, as it did when the order was oldest first.
const BEFORE_FACTS = Date.UTC(2026, 11, 9)
const familyRows: NativeRow[] = [{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0", created: BEFORE_FACTS }]
const loadAll = async (tab: Tab) => {
  await until("first page", () => entriesOf(tab).length === 48)
  tab.click("more"); await until("second page", () => entriesOf(tab).length === 98)
  tab.click("more"); await until("third page", () => entriesOf(tab).length === 120)
}
const tieMarks = (tab: Tab) => entriesOf(tab).map(item => item.className === "tie")

test("a named return after several pages restores the whole range read, the tie marks and the invoking link, re-reading it", async () => {
  await withSite(nativeInventory(familyRows), async (origin, site) => {
    longJournal(site); site.record("ses_1", "worker", "claim", secs(5))
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await loadAll(tab)
    const before = { times: entriesOf(tab).map(item => within(item, "time")!.getAttribute("datetime")), ties: tieMarks(tab), headings: headingsOf(tab) }
    expect(before.ties.filter(Boolean)).toHaveLength(4)
    linksIn(tab, "children")[0]!.click()
    await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 2" && entriesOf(tab).length === 1)
    const sentBefore = tab.sent.length
    tab.click("return")
    await until("parent range restored", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 120)
    await until("focus on the invoking link", () => tab.dom.active === linksIn(tab, "children")[0])
    // Everything read before is back, in the same order, with the same tie qualification and dates.
    expect(entriesOf(tab).map(item => within(item, "time")!.getAttribute("datetime"))).toEqual(before.times)
    expect(tieMarks(tab)).toEqual(before.ties)
    expect(headingsOf(tab)).toEqual(before.headings)
    // It was re-read (the first page and both continuations), not replayed from memory, and the later-activity control is as it was.
    const reread = tab.sent.slice(sentBefore).filter(request => request.path === "/catalog/session/timeline").map(request => JSON.parse(request.body))
    expect(reread.map(body => body.continuation !== undefined)).toEqual([false, true, true])
    expect(tab.dom.visible("more")).toBe(false)
    // History names where the reading reached by the identity of its last occurrence, never by a count (ARS-025 section 6).
    const kept = tab.history.state as Record<string, unknown>
    expect(kept.reached).toBeUndefined()
    expect(kept.through).toMatch(/^(?:f:[A-Za-z0-9_-]{40,256}|n:[0-9a-f]{64})$/)
    expect(Object.values(kept).filter(value => typeof value === "number" && value >= 100)).toEqual([])
    // Browser Back to the parent from the child behaves the same way, with the range, after another visit.
    linksIn(tab, "children")[0]!.click()
    await until("child again", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    tab.history.back()
    await until("restored by browser Back", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 120)
  })
})

test("a named return restores what was read plus work committed meanwhile, in place and tie-marked; it is the changed view when the journal no longer verifies", async () => {
  await withSite(nativeInventory(familyRows), async (origin, site) => {
    longJournal(site); site.record("ses_1", "worker", "claim", secs(5))
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await loadAll(tab)
    // 1. Work committed newer than everything read is simply more of the same journal: the return is a fresh read, so it takes a new upper edge and the newest activity is on top.
    linksIn(tab, "children")[0]!.click()
    await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    site.record("ses_0", "late", "claim", secs(1000))
    tab.click("return")
    await until("restored with the newer work", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 121)
    expect(entriesOf(tab)[0]!.textContent).toContain("late")
    // 2. The owner's clock was set back and work committed inside the range already read. The return is a fresh read of
    //    that range: everything read before is back, the new work sits in place with the tie it creates marked, and
    //    nothing is skipped.
    const readBefore = entriesOf(tab).map(item => within(item, "time")!.getAttribute("datetime"))
    linksIn(tab, "children")[0]!.click()
    await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    site.record("ses_0", "architect", "concern", secs(20))
    tab.click("return")
    await until("restored with the new work in place", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 122)
    const restored = entriesOf(tab).map(item => within(item, "time")!.getAttribute("datetime"))
    expect(restored).toEqual([...readBefore, secs(20)].sort().reverse())
    const architect = entriesOf(tab).filter(item => item.textContent.includes("architect"))
    expect(architect).toHaveLength(1)
    expect(architect[0]!.className).toBe("tie")
    expect(entriesOf(tab).filter(item => within(item, "time")!.getAttribute("datetime") === secs(20)).every(item => item.className === "tie")).toBe(true)
    await until("focus on the invoking link", () => tab.dom.active === linksIn(tab, "children")[0])
    // 3. When the journal can no longer be read there is nothing safe to restore. (ADR-007: a row that changed into something unreadable
    //    is simply left out of the list, so a tampered row no longer makes the whole journal unavailable. What still does is a
    //    classification that is not admitted for the current schema.)
    linksIn(tab, "children")[0]!.click()
    await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    site.db.exec("CREATE TABLE schema_generation_probe(x)")
    tab.click("return")
    // The owner at this commit answers a first page it cannot give with the unavailable body: a return to it offers Back to Sessions (ARS-025 section 6).
    await until("history unavailable", () => tab.dom.visible("journal-unavailable"))
    expect(entriesOf(tab)).toEqual([])
    expect(tab.dom.visible("back")).toBe(true)
  })
})

test("a continuation over a range that changed while reading is the changed view, not a shorter page; one that did not change continues", async () => {
  await withSite(nativeInventory(rowsOf(1)), async (origin, site) => {
    for (let i = 0; i < 60; i++) site.record("ses_0", "reviewer", "claim", secs(i))
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 50)
    // Healthy: newer, unrelated work committed after the first page is above the chain's upper edge (ARS-025 section 3.3). It is left out, never shown and never a
    // reason for the changed view, so More still reaches the older rows that remain.
    site.record("ses_0", "coder", "result", secs(900))
    tab.click("more")
    await until("rest", () => entriesOf(tab).length === 60)
    expect(entriesOf(tab).some(item => item.textContent.includes("coder"))).toBe(false)
    expect(tab.dom.visible("more")).toBe(false)
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list")
    tab.open("Session 1")
    await until("first page again", () => entriesOf(tab).length === 50)
    // Changed: the clock was set back, and work committed inside the range read, before the continuation.
    site.record("ses_0", "architect", "concern", secs(25))
    tab.click("more")
    // The owner answers a continuation over a changed range with `{"status":"changed"}` (ARS-025 section 4): the Session's view says it changed in place, never a shorter page,
    // and nothing is shown or appended.
    await until("changed in place", () => tab.dom.text("announce") === "This view changed. Reload the current version.")
    expect(entriesOf(tab)).toEqual([])
    expect(tab.dom.visible("more")).toBe(false)
  })
})

test("a tie group that spans a page boundary is restored whole on a named return, also with work committed meanwhile", async () => {
  await withSite(nativeInventory(familyRows), async (origin, site) => {
    // 51 legitimate commits sharing one recorded time: the owner can only page them 50 then 1.
    for (let i = 0; i < 51; i++) site.record("ses_0", "coder", "claim", secs(7))
    site.record("ses_1", "worker", "claim", secs(1))
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 50)
    tab.click("more")
    await until("the whole group", () => entriesOf(tab).length === 51)
    expect(tab.dom.visible("more")).toBe(false)
    expect(tieMarks(tab).every(Boolean)).toBe(true)
    linksIn(tab, "children")[0]!.click()
    await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    tab.click("return")
    await until("all 51 restored", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 51)
    await until("focus on the invoking link", () => tab.dom.active === linksIn(tab, "children")[0])
    expect(tab.dom.visible("more")).toBe(false) // Nothing left to load: the read was not cut short.
    expect(tieMarks(tab).every(Boolean)).toBe(true)
    // Work committed meanwhile, equal to the group's time and earlier than it, is added without losing any of the 51.
    linksIn(tab, "children")[0]!.click()
    await until("child again", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    site.record("ses_0", "late", "claim", secs(7)); site.record("ses_0", "early", "claim", secs(2))
    tab.click("return")
    await until("everything again", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 53)
    expect(entriesOf(tab).filter(item => item.textContent.includes("coder"))).toHaveLength(51)
    expect(tieMarks(tab).filter(Boolean)).toHaveLength(52)
    expect(tab.dom.visible("more")).toBe(false)
  })
})

// DS-004: "restore the prior ... scroll position and initiating control". The reading position is its own thing: a
// usable anchor (the entry at the top of the viewport), restored after the data is back, not tied to where focus goes.
for (const { width, rowHeight } of [{ width: 1280, rowHeight: 80 }, { width: 320, rowHeight: 200 }]) {
  test(`ordinary Back and Forward return a long journal to the entry the reader was at, apart from focus (${width} px)`, async () => {
    await withSite(nativeInventory(rowsOf(2)), async (origin, site) => {
      for (let i = 0; i < 109; i++) site.record("ses_0", "reviewer")
      const tab = await openTab(origin, undefined, width)
      tab.dom.rowHeight = rowHeight
      await until("list", () => tab.dom.labels().length === 2)
      tab.open("Session 1")
      await until("first page", () => entriesOf(tab).length === 50)
      tab.click("more"); await until("second page", () => entriesOf(tab).length === 100)
      tab.click("more"); await until("third page", () => entriesOf(tab).length === 109)
      const topEntry = () => entriesOf(tab).findIndex(item => tab.dom.rect(item).bottom > 0)
      // The reader is deep in the journal, with focus on the heading far above.
      tab.dom.window.scrollTo(0, 400 + 80 * rowHeight - 120)
      const anchor = topEntry()
      const anchorTime = within(entriesOf(tab)[anchor]!, "time")!.getAttribute("datetime")
      expect(anchor).toBeGreaterThan(70)
      tab.history.back()
      await until("list", () => tab.dom.views()[0] === "list")
      tab.history.forward()
      await until("restored", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 109)
      // The same entry is back at the top of the viewport, deep in the journal: not the top of the page.
      expect(topEntry()).toBe(anchor)
      expect(within(entriesOf(tab)[topEntry()]!, "time")!.getAttribute("datetime")).toBe(anchorTime)
      expect(tab.dom.scrollY).toBeGreaterThan(400 + 60 * rowHeight)
      // Restoring the position did not move it for focus: focus is on an entry the reader can see (the heading is far above).
      expect(onScreenEntry(tab)).toBe(true)
    })
  })
}

// Navigation intent is decided by the traversal, not left behind on an entry: the invoking link is focused only on the
// way back from the journal it opened. The whole composed journey, in one tab, at two layouts.
for (const { width, rowHeight } of [{ width: 1280, rowHeight: 80 }, { width: 320, rowHeight: 200 }]) {
  test(`a composed journey keeps the reader's place through ordinary traversal, a named return and ordinary traversal again (${width} px)`, async () => {
    await withSite(nativeInventory(familyRows), async (origin, site) => {
      for (let i = 0; i < 109; i++) site.record("ses_0", "reviewer")
      for (let i = 0; i < 3; i++) site.record("ses_1", "worker")
      const tab = await openTab(origin, undefined, width)
      tab.dom.rowHeight = rowHeight
      await until("list", () => tab.dom.labels().length === 1)
      tab.open("Session 1")
      await until("first page", () => entriesOf(tab).length === 50)
      tab.click("more"); await until("second page", () => entriesOf(tab).length === 100)
      tab.click("more"); await until("third page", () => entriesOf(tab).length === 109)
      const link = () => linksIn(tab, "children")[0]!
      const topEntry = () => entriesOf(tab).findIndex(item => tab.dom.rect(item).bottom > 0)
      const ordinaryBackAndForward = async () => {
        tab.history.back()
        await until("list", () => tab.dom.views()[0] === "list")
        tab.history.forward()
        await until("journal restored", () => tab.dom.views()[0] === "session" && titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 109)
      }
      // 1. Ordinary Back and Forward keep the reader's place, with focus on the heading.
      tab.dom.window.scrollTo(0, 400 + 77 * rowHeight)
      const first = topEntry()
      expect(first).toBeGreaterThan(60)
      await ordinaryBackAndForward()
      expect(topEntry()).toBe(first)
      expect(onScreenEntry(tab)).toBe(true)
      // 2. Visit the child and return by name: the invoking link is focused and in view.
      tab.dom.window.scrollTo(0, 0)
      link().click()
      await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 2")
      tab.click("return")
      await until("named return", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 109)
      expect(tab.dom.active).toBe(link())
      expect(tab.dom.rect(link()).top).toBeGreaterThanOrEqual(0)
      // 3. Scroll to another deep entry and traverse ordinarily again: the place is kept, not the old link's.
      tab.dom.window.scrollTo(0, 400 + 84 * rowHeight)
      const second = topEntry()
      expect(second).toBeGreaterThan(first)
      await ordinaryBackAndForward()
      expect(topEntry()).toBe(second)
      expect(tab.dom.scrollY).toBeGreaterThan(400 + 70 * rowHeight)
      expect(onScreenEntry(tab)).toBe(true) // Focus did not take the reader to the link, or to the heading above.
      // 4. A genuine return from the child still shows the invoking link, after all of that.
      tab.dom.window.scrollTo(0, 0)
      link().click()
      await until("child again", () => titleOf(tab.dom.get("h-session")) === "Session 2")
      tab.history.back() // The browser's own Back from the child is a return too.
      await until("returned by Back", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 109)
      expect(tab.dom.active).toBe(link())
      expect(tab.dom.rect(link()).top).toBeGreaterThanOrEqual(0)
      // 5. Going Forward into the child again is not a return: focus is the child's heading.
      tab.history.forward()
      await until("child by Forward", () => titleOf(tab.dom.get("h-session")) === "Session 2")
      expect(tab.active()).toBe("h-session")
    })
  })
}

test("the reading anchor is an entry, so it survives a different layout, and falls back to the nearest entry in time when that entry is gone", async () => {
  await withSite(nativeInventory(rowsOf(1)), async (origin, site) => {
    for (let i = 0; i < 40; i++) site.record("ses_0", "reviewer")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("journal", () => entriesOf(tab).length === 40)
    const topEntry = () => entriesOf(tab).findIndex(item => tab.dom.rect(item).bottom > 0)
    tab.dom.window.scrollTo(0, 400 + 20 * 80)
    const anchor = topEntry()
    tab.history.back()
    await until("list", () => tab.dom.views()[0] === "list")
    tab.dom.rowHeight = 130 // The window was resized meanwhile: the same pixel offset would be a different entry.
    tab.history.forward()
    await until("restored", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 40)
    expect(topEntry()).toBe(anchor)
  })
  // The entry the reader was at is no longer there (a crafted answer with different times). Newest first: the first entry below its place that is no newer, and when
  // every entry is newer than the reader's anchor, the one nearest to it in time, which is the last one shown.
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const fact = (n: number) => ({ kind: "claim", recorded_at: secs(n), agent: "reviewer" })
    let later = false
    const tab = await openTab(origin, crafted("Session 1", () => ({ facts: Array.from({ length: 30 }, (_, i) => fact((later ? 1000 : 0) + 29 - i)) })))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("journal", () => entriesOf(tab).length === 30)
    tab.dom.window.scrollTo(0, 400 + 15 * 80)
    tab.history.back()
    await until("list", () => tab.dom.views()[0] === "list")
    later = true
    tab.history.forward()
    await until("restored", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 30)
    // Everything is newer than the anchor, so the entry nearest to it in time is the last one shown: near the end of the journal, not at its top.
    expect(tab.dom.scrollY).toBeGreaterThan(400 + 15 * 80)
  })
})

// Ordinary Back and Forward (no invoking link) put the reader back where they were reading. When that place is deep, the Session heading is
// entirely above the viewport, so focus must go to an entry the reader can see and the place must not move; focus on the heading would be
// invisible (and, without preventScroll, would throw the reader to the top).
for (const { width, rowHeight } of [{ width: 1280, rowHeight: 80 }, { width: 320, rowHeight: 200 }]) {
  test(`ordinary deep Back and Forward leave focus on a visible entry and the reading place where it was (${width} px)`, async () => {
    await withSite(nativeInventory(rowsOf(2)), async (origin, site) => {
      for (let i = 0; i < 40; i++) { site.record("ses_0", "reviewer"); site.record("ses_1", "coder") }
      const tab = await openTab(origin, undefined, width)
      tab.dom.rowHeight = rowHeight
      await until("list", () => tab.dom.labels().length === 2)
      const visible = (node: FakeNode | undefined) => !!node && tab.dom.rect(node).bottom > 0 && tab.dom.rect(node).top < tab.dom.viewportHeight
      const topEntry = () => entriesOf(tab).findIndex(item => tab.dom.rect(item).bottom > 0)
      tab.open("Session 1")
      await until("session 1", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 40)
      tab.dom.window.scrollTo(0, 400 + 25 * rowHeight)
      const first = { scrollY: tab.dom.scrollY, top: topEntry() }
      expect(visible(tab.dom.get("h-session"))).toBe(false)
      const fromRail = (label: string) => { if (width <= 760) tab.click("browse"); tab.open(label) } // Activated in place: the reader leaves from this deep place.
      fromRail("Session 2")
      await until("session 2", () => titleOf(tab.dom.get("h-session")) === "Session 2" && entriesOf(tab).length === 40)
      tab.dom.window.scrollTo(0, 400 + 30 * rowHeight)
      const second = { scrollY: tab.dom.scrollY, top: topEntry() }
      tab.history.back()
      await until("back", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 40)
      expect({ scrollY: tab.dom.scrollY, top: topEntry() }).toEqual(first)
      expect(entriesOf(tab)).toContain(tab.dom.active!)
      expect(visible(tab.dom.active)).toBe(true)
      expect(tab.dom.scrollY).toBe(first.scrollY) // Focus did not move the place.
      tab.history.forward()
      await until("forward", () => titleOf(tab.dom.get("h-session")) === "Session 2" && entriesOf(tab).length === 40)
      expect({ scrollY: tab.dom.scrollY, top: topEntry() }).toEqual(second)
      expect(entriesOf(tab)).toContain(tab.dom.active!)
      expect(visible(tab.dom.active)).toBe(true)
      expect(tab.dom.scrollY).toBe(second.scrollY)
      // At the top the heading is on screen and is still where focus goes.
      tab.dom.window.scrollTo(0, 0)
      tab.history.back()
      await until("back to the top", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 40)
      tab.dom.window.scrollTo(0, 0)
      fromRail("Session 2")
      await until("session 2 again", () => titleOf(tab.dom.get("h-session")) === "Session 2")
      tab.history.back()
      await until("back at the top", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 40)
      expect(tab.dom.active).toBe(tab.dom.get("h-session"))
    })
  })
}

test("a named return keeps the invoking link visible and focused; a link already in view leaves the reading position where it was", async () => {
  await withSite(nativeInventory(familyRows), async (origin, site) => {
    for (let i = 0; i < 109; i++) site.record("ses_0", "reviewer")
    site.record("ses_1", "worker")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 50)
    tab.click("more"); await until("second page", () => entriesOf(tab).length === 100)
    tab.click("more"); await until("third page", () => entriesOf(tab).length === 109)
    const link = () => linksIn(tab, "children")[0]!
    const inView = () => tab.dom.rect(link()).top >= 0 && tab.dom.rect(link()).top < tab.dom.viewportHeight
    // The Child Session control sits with its note, in the Timeline: with it in view, leave and return, and the viewport is unchanged.
    tab.dom.window.scrollTo(0, tab.dom.scrollY + tab.dom.rect(link()).top - 100)
    expect(inView()).toBe(true)
    const place = tab.dom.scrollY
    link().click()
    await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    tab.click("return")
    await until("restored", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 109)
    expect(tab.dom.active).toBe(link())
    expect(inView()).toBe(true)
    expect(tab.dom.scrollY).toBe(place)
    // Far from it: the invoking link is still the focused control and is brought into view.
    tab.dom.window.scrollTo(0, 0)
    expect(inView()).toBe(false)
    link().click()
    await until("child again", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    tab.click("return")
    await until("restored again", () => titleOf(tab.dom.get("h-session")) === "Session 1" && entriesOf(tab).length === 109)
    expect(tab.dom.active).toBe(link())
    expect(inView()).toBe(true)
  })
})

test("the page takes over scroll restoration so the saved reading position is the only one applied", async () => {
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    expect(tab.history.scrollRestoration).toBe("manual")
  })
})

test("when the range read before cannot be reached again the view is the changed one, not a shorter journal", async () => {
  // A retained Session whose first page no longer has a continuation where the reader had loaded more is the changed view (a witnessed chain is restored to the time it had
  // reached, and its end also ends that read: ARS-025 section 4.2, tests/dashboard-newest-first-native.test.ts).
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const fact = (n: number) => occurrenceOf({ kind: "claim", recorded_at: secs(n), agent: "reviewer", entry: String.fromCharCode(96 + n).repeat(40), excerpt: "x", truncated: false })
    let single = false
    const tab = await openTab(origin, craftedRetained(request => request.continuation === undefined
      ? { occurrences: [fact(3), fact(2)], continuation: single ? null : hex("d") } : { occurrences: [fact(1)], continuation: null }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 2)
    tab.click("more")
    await until("both pages", () => entriesOf(tab).length === 3)
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list")
    single = true
    tab.history.forward()
    await until("changed", () => tab.dom.views()[0] === "changed")
    expect(entriesOf(tab)).toEqual([])
  })
})

test("the page rejects an answer that is not newest first, so a date cannot be split or a tie hidden", async () => {
  const fact = (at: string) => ({ kind: "claim", recorded_at: at, agent: "reviewer", attribution: null })
  const backwards = [fact("2026-12-10T12:00:00.000Z"), fact("2026-12-10T12:00:05.000Z")]
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin, crafted("Session 1", { facts: backwards }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("failure", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.text("down-text")).toStartWith("Loom gave an unexpected answer (status ")
    expect(entriesOf(tab)).toEqual([])
  })
  // A later page that starts newer than what is already shown (the old order) is a changed view, never spliced in.
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin, crafted("Session 1", request => request.continuation === undefined
      ? { facts: [fact("2026-12-10T12:00:01.000Z")], continuation: hex("d") } : { facts: [fact("2026-12-10T12:00:05.000Z")] }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 1)
    tab.click("more")
    // The page sees that the next page does not continue what it holds: the chain ends and a fresh first page is offered (ARS-025 4.1).
    await until("changed notice", () => tab.dom.visible("timeline-notice"))
    expect(entriesOf(tab)).toEqual([])
    expect(tab.dom.text("timeline-notice-text")).toBe("This view changed. Reload the current version.")
  })
  // Equal times across a page boundary are still marked on both sides (the owner never produces this split except
  // for a group longer than a page, and the page does not depend on that).
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const same = "2026-12-10T12:00:05.000Z"
    const tab = await openTab(origin, crafted("Session 1", request => request.continuation === undefined
      ? { facts: [fact("2026-12-10T12:00:09.000Z"), fact(same), fact(same)], continuation: hex("d") } : { facts: [fact(same), fact("2026-12-10T12:00:00.000Z")] }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 3)
    expect(entriesOf(tab).map(item => item.className)).toEqual(["", "tie", "tie"])
    tab.click("more")
    await until("both pages", () => entriesOf(tab).length === 5)
    expect(entriesOf(tab).map(item => item.className)).toEqual(["", "tie", "tie", "tie", ""])
  })
})

test("a Session with nothing verified says so without claiming that nothing happened", async () => {
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("empty", () => tab.dom.visible("journal-empty"))
    expect(tab.dom.text("journal-empty")).toContain("Loom has no records it can show for this Session")
    expect(tab.dom.text("journal-empty")).toContain("That is not a statement that nothing happened here")
    expect(entriesOf(tab)).toEqual([])
    expect(tab.dom.visible("more")).toBe(false)
    expect(tab.dom.text("announce")).toBe("Session. No records to show for this Session.")
  })
})

test("entries group under one heading per local date and distinguish what Loom observed from what an agent reported", async () => {
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const kinds = ["tool-started", "tool-finished", "skill-loaded", "review-lens-loaded", "claim", "result", "concern", "assessment", "qa", "completion-reported", "reopened", "question", "answer"]
    const stamps = ["2026-12-10T12:00:00.000Z", "2026-12-10T12:05:00.000Z", "2026-12-12T12:00:00.000Z"]
    // Newest first: the owner's answer lists the 11 entries of the later date first, then the 2 of the earlier one.
    const facts = kinds.map((kind, index) => ({ kind, recorded_at: stamps[index < 2 ? index : 2]!, agent: index === 3 ? "Agent" : "x".repeat(64) })).reverse()
    const tab = await openTab(origin, crafted("Session 1", { facts }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("entries", () => entriesOf(tab).length === kinds.length)
    expect(headingsOf(tab)).toEqual([dayOf(stamps[2]!), dayOf(stamps[0]!)])
    const items = entriesOf(tab)
    expect(items.map(item => within(item, "span", "kind")!.textContent)).toEqual(["Tool started", "Tool finished", "Skill loaded", "Review lens loaded",
      "Claim", "Result", "Concern", "Assessment", "QA", "Completion reported", "Reopened", "Question", "Answer"].reverse())
    expect(items.map(item => within(item, "span", "qual")!.textContent)).toEqual([...Array(9).fill("Reported by the agent, not independently checked"), ...Array(4).fill("Observed by Loom")])
    // The fixed label is shown as is, and a 64-character configured ID is shown in full.
    expect(items[9]!.textContent).toContain("AgentReview lens loaded")
    expect(items[12]!.textContent).toContain("x".repeat(64) + "Tool started")
    // Each date group is its own ordered list under its heading, in the order the owner gave them.
    expect(tab.dom.get("journal").children.map(node => node.tag)).toEqual(["h2", "ol", "h2", "ol"])
    expect(tab.dom.get("journal").children.filter(node => node.tag === "ol").map(list => list.children.length)).toEqual([11, 2])
  })
})

test("a Child Session control opens that Session's own journal with a named return that restores the originating control", async () => {
  const rows: NativeRow[] = [{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0", created: BEFORE_FACTS }, { id: "ses_2", fork: true }, { id: "ses_3" }]
  await withSite(nativeInventory(rows), async (origin, site) => {
    for (const id of ["ses_0", "ses_1", "ses_2", "ses_3"]) site.record(id, "agent-" + id.slice(-1))
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 3)
    tab.open("Session 1")
    await until("parent journal", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 1)
    // The family is part of the Timeline: no separate grid of Parent and Child links.
    expect([tab.dom.visible("family"), tab.dom.visible("return")]).toEqual([false, false])
    expect(linksIn(tab, "children").map(titleOf)).toEqual(["Session 2"]) // A fork root and the unrelated Session are not children (a fork among a parent's children would fail the family read).
    // Open the child: its own journal and a return named for where the reader came from. A child's journal names no Parent link.
    linksIn(tab, "children")[0]!.click()
    await until("child journal", () => titleOf(tab.dom.get("h-session")) === "Session 2" && entriesOf(tab).length === 1)
    expect(tab.active()).toBe("h-session")
    expect(entriesOf(tab)[0]!.textContent).toContain("agent-1")
    expect(linksIn(tab, "parent")).toEqual([])
    expect([tab.dom.visible("family"), tab.dom.visible("return")]).toEqual([false, true])
    // The return names where it leads in two parts: fixed words, then the Session's title on its own line.
    expect(tab.dom.text("return")).toBe("Back to Session " + named("Session 1"))
    expect(titleOf(tab.dom.get("return"))).toBe("Session 1")
    expect(tab.history.index).toBe(2)
    expect(JSON.parse(tab.sent.at(-1)!.body)).toEqual({ handle: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(tab.dom.links().map(link => link.getAttribute("aria-current"))).toEqual([null, null, null]) // The child is a family note, not a rail row: the rail marks nothing.
    // The return goes to the originating journal and puts focus back on the control that opened the child.
    tab.click("return")
    await until("returned", () => titleOf(tab.dom.get("h-session")) === "Session 1" && tab.dom.views()[0] === "session")
    await until("focus restored", () => tab.dom.active === linksIn(tab, "children")[0])
    expect(tab.history.index).toBe(1)
    expect(tab.dom.visible("return")).toBe(false)
    // Forward goes to the child again; Back from it returns to the same control.
    tab.history.forward()
    await until("forward to child", () => titleOf(tab.dom.get("h-session")) === "Session 2" && tab.active() === "h-session")
    tab.history.back()
    await until("back to the parent's control", () => titleOf(tab.dom.get("h-session")) === "Session 1" && tab.dom.active === linksIn(tab, "children")[0])
    linksIn(tab, "children")[0]!.click()
    await until("child again", () => titleOf(tab.dom.get("h-session")) === "Session 2")
    // Back to Sessions from a Session reached through a link lands on the list as a new destination and keeps Back and Forward in order.
    const index = tab.history.index
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 3)
    expect([tab.history.index, tab.history.entries.length]).toEqual([index + 1, index + 2]) // A new destination replaces what was ahead.
    expect(tab.active()).toBe("rail-refresh") // The child is a family note, not a rail row, so there is no row to focus: the list's own refresh control takes it.
    const text = tab.dom.all().join("\n")
    for (const leaked of ["ses_0", "ses_1", "ses_2", "ses_3", "parentID", "fork"]) expect(text).not.toContain(leaked)
    expect(JSON.stringify(tab.history.entries)).not.toMatch(/ses_/)
  })
})

test("a Child Session control may open a Session the list does not show, which the rail does not mark and from which the way back is still safe", async () => {
  // The child is a local Session the catalog list does not reach on its first page (ADR-007: a linked Session must be admitted in the same request).
  const fillers = Array.from({ length: 55 }, (_, i): NativeRow => ({ id: `ses_f${i}` }))
  await withSite(nativeInventory([{ id: "ses_0" }, ...fillers, { id: "ses_elsewhere", parentID: "ses_0" }]), async (origin, site) => {
    site.record("ses_0", "coder"); site.record("ses_elsewhere", "architect")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 50)
    expect(tab.dom.labels()).not.toContain("Session 57")
    tab.open("Session 1")
    await until("journal", () => entriesOf(tab).length === 1)
    expect(linksIn(tab, "children").map(titleOf)).toEqual(["Session 57"])
    linksIn(tab, "children")[0]!.click()
    await until("outside the list", () => titleOf(tab.dom.get("h-session")) === "Session 57" && entriesOf(tab).length === 1)
    expect(entriesOf(tab)[0]!.textContent).toContain("architect")
    expect(tab.dom.links().map(link => link.getAttribute("aria-current")).every(current => current === null)).toBe(true) // The rail marks nothing.
    expect(linksIn(tab, "children")).toEqual([]) // The child names no Parent link; the way back is the named return.
    // With no link for it in the list, Back to Sessions says the view changed and lands on Refresh Sessions, never a neighbouring Session (DS-004 "Root order and refresh").
    tab.click("back")
    await until("refresh focused", () => tab.dom.views()[0] === "list" && tab.active() === "rail-refresh")
    expect(tab.dom.get("announce").textContent).toContain("This view changed")
    // Browser Back and Forward re-read the Session that is not in the list.
    tab.history.back()
    await until("back to it", () => titleOf(tab.dom.get("h-session")) === "Session 57")
    tab.history.back()
    await until("back to child", () => titleOf(tab.dom.get("h-session")) === "Session 1")
  })
})

test("every control in the journal is a native link or button in reading order, with no positive tab stops", async () => {
  const rows: NativeRow[] = [{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0", created: BEFORE_FACTS }, { id: "ses_2", parentID: "ses_0", created: BEFORE_FACTS }]
  await withSite(nativeInventory(rows), async (origin, site) => {
    for (let i = 0; i < 60; i++) site.record("ses_0")
    site.record("ses_1"); site.record("ses_2")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("journal and records", () => entriesOf(tab).length === 50 && tab.dom.text("stats-status") !== "Reading recorded activity…")
    const session = tab.dom.get("view-session")
    const controls = session.descendants().filter(node => node.tag === "a" || node.tag === "button").filter(node => tab.dom.rendered(node))
    // The entries and the way back. Recorded activity has no control of its own while it reads well (Retry appears only for a read that failed), and the
    // Child Session controls come with their notes in the Timeline, at the end of it, and are not on the first page.
    expect(controls.map(node => node.tag + ":" + (node.id || node.textContent))).toEqual([
      ...Array.from({ length: 50 }, (_, i) => `button:eb-${i}`), "button:more", "a:back"])
    for (const control of controls) {
      expect(control.getAttribute("tabindex")).toBeNull()
      expect(control.getAttribute("role")).toBeNull()
      expect(control.getAttribute("aria-label") ?? control.textContent).toBeTruthy()
      if (control.tag === "a") expect(control.getAttribute("href")).toBe("/")
    }
    // Entries are never tab stops; they only receive programmatic focus after more are added.
    expect(entriesOf(tab).every(item => item.getAttribute("tabindex") === "-1")).toBe(true)
    expect(tab.dom.root.descendants().every(node => !/^[1-9]/.test(node.getAttribute("tabindex") ?? ""))).toBe(true)
    // The section is a named navigation and ordered list under dated headings, so order and attribution survive without styles.
    expect(tab.dom.get("journal").children.map(node => node.tag)).toEqual(["h2", "ol"])
  })
})

test("older activity is appended with focus on its first entry, and a failure or a changed view is named without losing what was read", async () => {
  await withSite(nativeInventory(rowsOf(1)), async (origin, site) => {
    // The 50 shown first are the newest ones, which are the last 50 recorded.
    for (let i = 0; i < 120; i++) site.record("ses_0", i < 70 ? "older-agent" : "newer-agent")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 50)
    expect(tab.dom.visible("more")).toBe(true)
    expect(tab.dom.text("announce")).toBe("Session. 50 entries shown. More activity is available.")
    tab.setNetwork(false)
    tab.click("more")
    await until("failure", () => tab.dom.visible("open-status"))
    expect(tab.dom.text("open-status")).toContain("Couldn't load older activity.")
    expect(entriesOf(tab)).toHaveLength(50)
    expect(tab.dom.active).toBe(tab.dom.get("more"))
    tab.setNetwork(true)
    tab.click("more")
    await until("second page", () => entriesOf(tab).length === 100)
    expect(tab.dom.visible("open-status")).toBe(false)
    expect(tab.dom.active).toBe(tab.dom.get("more"))
    expect(entriesOf(tab)[49]!.textContent).toContain("newer-agent")
    expect(entriesOf(tab)[50]!.textContent).toContain("older-agent")
    expect(tab.dom.text("announce")).toBe("50 older entries added. More activity is available.")
    tab.click("more")
    await until("last page", () => entriesOf(tab).length === 120)
    expect(tab.dom.visible("more")).toBe(false)
    expect(tab.dom.active).toBe(entriesOf(tab)[100])
    expect(tab.dom.text("announce")).toBe("20 older entries added.")
    // Leaving and coming back re-reads the whole range that was read (all three pages), not just the first.
    tab.click("back")
    await until("list again", () => tab.dom.views()[0] === "list")
    tab.history.forward()
    await until("restored", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 120)
    tab.click("back")
    await until("list once more", () => tab.dom.views()[0] === "list")
    tab.history.forward()
    await until("restored again", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 120)
    // A tab that has only read the first page has only that page to restore.
    tab.click("project")
    await until("fresh list", () => tab.dom.views()[0] === "list")
    tab.open("Session 1")
    await until("first page only", () => entriesOf(tab).length === 50)
    // The owner stops answering a continuation: the view is a changed one, not a silent truncation.
    tab.setNetwork(true)
    const sent = tab.sent.length
    const gone = await openTab(origin, (path, body) => path === "/catalog/session/timeline" && JSON.parse(body).continuation ? json({ status: "unavailable" }) : undefined)
    await until("list in second tab", () => gone.dom.labels().length === 1)
    gone.open("Session 1")
    await until("first page in second tab", () => entriesOf(gone).length === 50)
    gone.click("more")
    // The owner answers the unavailable body: the chain ends and History unavailable replaces the rows (ARS-025 4.1).
    await until("history unavailable", () => gone.dom.visible("journal-unavailable"))
    expect(entriesOf(gone)).toEqual([])
    expect(sent).toBeGreaterThan(0)
  })
})

test("the page accepts only the exact journal answer: every other shape is one plain failure with nothing rendered", async () => {
  const good = { session: { handle: hex("a"), title: null }, scope: "this-instance", tracking: false, parent: null, children: [],
    facts: [{ kind: "claim", recorded_at: "2026-12-10T12:00:00.000Z", agent: "reviewer", attribution: null }], continuation: null }
  const fact = good.facts[0]!
  const bad: Array<[string, unknown]> = [
    ["extra top-level key", { ...good, record_id: "x" }], ["missing key", { session: good.session, scope: "this-instance", parent: null, children: [], facts: [] }],
    ["a title in a witnessed body", { ...good, session: { handle: hex("a"), title: "Session 1" } }], ["attribution that tracking does not allow", { ...good, facts: [{ ...fact, attribution: "best-effort" }] }],
    ["the retired label", { ...good, session: { handle: hex("a"), label: "Session 1" } }], ["a title with a line break", { ...good, session: { handle: hex("a"), title: "Session\n1" } }],
    ["short handle", { ...good, session: { handle: "abc", title: "Session 1" } }],
    ["extra link key", { ...good, parent: { handle: hex("b"), title: "Session 2", id: "ses_x" } }], ["a parent title that is not text", { ...good, parent: { handle: hex("b"), title: { text: "<b>x</b>" } } }],
    ["a child title over 512 units", { ...good, children: [{ handle: hex("b"), title: "x".repeat(513) }] }],
    ["children not an array", { ...good, children: "Session 2" }], ["children over bound", { ...good, children: Array.from({ length: 51 }, () => ({ handle: hex("c"), title: "Session 3" })) }],
    ["facts over bound", { ...good, facts: Array.from({ length: 51 }, () => fact) }], ["extra fact key", { ...good, facts: [{ ...fact, record_id: "x" }] }],
    ["missing fact key", { ...good, facts: [{ kind: "claim", recorded_at: fact.recorded_at, agent: "reviewer" }] }], ["unknown kind", { ...good, facts: [{ ...fact, kind: "tool-finished:error" }] }],
    ["prototype kind", { ...good, facts: [{ ...fact, kind: "constructor" }] }], ["agent with space", { ...good, facts: [{ ...fact, agent: "bad agent" }] }],
    ["agent over 64", { ...good, facts: [{ ...fact, agent: "x".repeat(65) }] }], ["markup agent", { ...good, facts: [{ ...fact, agent: "<img src=x onerror=alert(1)>" }] }],
    ["not an ISO time", { ...good, facts: [{ ...fact, recorded_at: "yesterday" }] }], ["non-UTC time", { ...good, facts: [{ ...fact, recorded_at: "2026-12-10T12:00:00+01:00" }] }],
    ["invalid date", { ...good, facts: [{ ...fact, recorded_at: "2026-13-45T25:61:61.000Z" }] }], ["a continuation with a space", { ...good, continuation: "not a handle" }], ["a continuation over 256 characters", { ...good, continuation: "d".repeat(257) }],
    ["array body", []], ["text body", "ses_secret"],
  ]
  // Every case answers for the Session that was asked about, except the two that are about the Session link itself.
  const ownSession = new Set(["the retired label", "a title with a line break", "short handle"])
  for (const [name, body] of bad) {
    await withSite(nativeInventory(rowsOf(1)), async origin => {
      const tab = await openTab(origin, (path, request) => path !== "/catalog/session/timeline" ? undefined
        : json(ownSession.has(name) || Array.isArray(body) || typeof body !== "object" ? body
          : { ...(body as { session: object }), session: { ...(body as { session: object }).session, handle: JSON.parse(request).handle } }))
      await until("list", () => tab.dom.labels().length === 1)
      tab.open("Session 1")
      await until("failure: " + name, () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text"), name).toStartWith("Loom gave an unexpected answer (status ")
      expect(entriesOf(tab), name).toEqual([])
      expect(tab.dom.all().join("\n"), name).not.toMatch(/<img|ses_secret|onerror/)
    })
  }
  // The same exactness holds for a later page, and a handle other than the one asked about is never displayed.
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin, crafted("Session 1", request => request.continuation === undefined
      ? { facts: [fact], continuation: hex("d") } : { session: { handle: hex("e"), title: null }, facts: [fact] }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 1)
    tab.click("more")
    // A page that names another Session is not the answer to the request: the changed view, and nothing of the other handle is shown.
    await until("changed on a different Session", () => tab.dom.views()[0] === "changed")
    expect(entriesOf(tab)).toEqual([])
  })
})

// ARS-023 A2 and ARS-025 section 3: a retained tool call carries `dispatch`, null or (on an exact `subagent` start only) the closed object. Anything else is the one plain failure.
test("the page accepts only the exact dispatch wire of a retained tool call, and shows an outcome line only for an accepted dispatch start", async () => {
  const entry = (letter: string) => letter.repeat(40)
  const start = { kind: "tool-started", recorded_at: "2026-12-10T12:00:00.000Z", agent: "general", entry: entry("a"), tool: "subagent", dispatch: { outcome: "completed", reported_recipient: null } }
  const finished = { kind: "tool-finished", recorded_at: "2026-12-10T12:00:01.000Z", agent: "general", entry: entry("b"), tool: "subagent", status: "completed", dispatch: null }
  const retained = (...facts: unknown[]) => ({ occurrences: facts.map(fact => {
    const raw = fact as { kind?: string; tool?: string }
    const toolPhase = raw.kind === "tool-started" || raw.kind === "tool-finished"
    return occurrenceOf(fact, toolPhase ? {
      paired_entry: null,
      recorded_skill: null,
      ...(raw.tool === "subagent" ? { requested_subagent: null } : {}),
    } : {})
  }) })
  const answer = async (body: Record<string, unknown>) => withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin, craftedRetained(body))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("answer", () => tab.dom.views()[0] === "unavailable" || tab.dom.views()[0] === "session" && (entriesOf(tab).length > 0 || tab.dom.visible("journal-empty")))
    return { views: tab.dom.views()[0], lines: entriesOf(tab).map(item => within(item, "div", "what")?.textContent ?? ""), kinds: entriesOf(tab).map(item => within(item, "span", "kind")!.textContent) }
  })
  // The accepted forms: every outcome of a dispatch start, a null outcome as "unknown", and a finish or another tool's start with `dispatch: null`.
  for (const [outcome, line] of [["completed", "completed"], ["error", "error"], [null, "unknown"]] as const) {
    // Newest first: the other tool's start (12:00:02), the finish (12:00:01) and then the dispatch start (12:00:00).
    const read = await answer(retained({ ...start, entry: entry("c"), recorded_at: "2026-12-10T12:00:02.000Z", tool: "bash", dispatch: null }, finished, { ...start, dispatch: { outcome, reported_recipient: null } }))
    expect(read.views, String(outcome)).toBe("session")
    expect(read.kinds, String(outcome)).toEqual(["Tool started", "Tool finished", DISPATCH_START])
    expect(read.lines, String(outcome)).toEqual(["Tool: bash", "Tool: subagent · Host outcome: completed", "Tool: subagentHost outcome: " + line])
  }
  const recipient = { handle: hex("b"), title: "Session 2" }
  const bad: Array<[string, unknown[]]> = [
    ["a tool start with no dispatch key", [{ ...start, dispatch: undefined }]],
    ["a tool finish with no dispatch key", [{ ...finished, dispatch: undefined }]],
    ["a subagent start with a null dispatch", [{ ...start, dispatch: null }]],
    ["a dispatch on another tool's start", [{ ...start, tool: "bash" }]],
    ["a dispatch on a differently spelled start", [{ ...start, tool: "Subagent" }]],
    ["a dispatch on a finish", [{ ...finished, dispatch: { outcome: "completed", reported_recipient: null } }]],
    ["a dispatch on another kind", [{ kind: "claim", recorded_at: start.recorded_at, agent: "general", entry: entry("d"), excerpt: "x", truncated: false, dispatch: null }]],
    ["an outcome that is a status of another word", [{ ...start, dispatch: { outcome: "running", reported_recipient: null } }]],
    ["an outcome spelled unknown on the wire", [{ ...start, dispatch: { outcome: "unknown", reported_recipient: null } }]],
    ["a missing outcome", [{ ...start, dispatch: { reported_recipient: null } }]],
    ["a missing reported recipient", [{ ...start, dispatch: { outcome: "completed" } }]],
    ["a recipient with a short handle", [{ ...start, dispatch: { outcome: "completed", reported_recipient: { handle: "a".repeat(32), title: "Session 2" } } }]],
    ["a recipient with an extra key", [{ ...start, dispatch: { outcome: "completed", reported_recipient: { ...recipient, id: "ses_x" } } }]],
    ["an extra key", [{ ...start, dispatch: { outcome: "completed", reported_recipient: null, reason: "x" } }]],
    ["a dispatch that is not an object", [{ ...start, dispatch: "completed" }]], ["a dispatch that is an array", [{ ...start, dispatch: [] }]],
  ]
  for (const [name, facts] of bad) expect((await answer(retained(...facts))).views, name).toBe("unavailable")
  const missingOuter = [
    ["missing paired_entry", "paired_entry"],
    ["missing recorded_skill", "recorded_skill"],
    ["missing requested_subagent", "requested_subagent"],
  ] as const
  for (const [name, field] of missingOuter) {
    const fact = { ...start }
    const valid = { occurrence: "fact", dated: true, tied: false, attribution: null, fact,
      paired_entry: null, recorded_skill: null, requested_subagent: null }
    delete (valid as Record<string, unknown>)[field]
    expect((await answer({ occurrences: [valid] })).views, name).toBe("unavailable")
  }
  // The required outer pair fields accept explicit nulls for independent, unpaired tool phases.
  expect((await answer(retained({ ...start, tool: "bash", dispatch: null }))).views, "unpaired tool start with explicit null pair fields").toBe("session")
  // A reported recipient is a Session identity admitted in the answer; it is a control only while the answer carries family navigation.
  expect((await answer(retained({ ...start, dispatch: { outcome: "completed", reported_recipient: recipient } }))).views).toBe("session")
  expect((await answer({ ...retained({ ...start, dispatch: { outcome: "completed", reported_recipient: recipient } }), family: "unavailable" })).views).toBe("unavailable")
  // The witness fallback has no outcome and takes no `dispatch` key (ARS-023 A3 P7).
  expect((await answer({ scope: "this-instance", facts: [{ kind: "tool-started", recorded_at: start.recorded_at, agent: "general", dispatch: null }] })).views).toBe("unavailable")
})

test("a failed read of a link's destination keeps the reader on the journal with the link focused", async () => {
  const rows: NativeRow[] = [{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0", created: BEFORE_FACTS }]
  await withSite(nativeInventory(rows), async (origin, site) => {
    site.record("ses_0"); site.record("ses_1")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("journal", () => entriesOf(tab).length === 1 && linksIn(tab, "children").length === 1)
    const link = linksIn(tab, "children")[0]!
    tab.setNetwork(false)
    link.click()
    await until("notice", () => tab.dom.visible("open-status"))
    expect(tab.dom.text("open-status")).toContain("Couldn't open this Session.")
    expect(titleOf(tab.dom.get("h-session"))).toBe("Session 1")
    expect(tab.dom.active).toBe(link)
    expect(tab.history.index).toBe(1)
    tab.setNetwork(true)
    link.click()
    await until("opens after the failure", () => titleOf(tab.dom.get("h-session")) === "Session 2" && tab.dom.visible("open-status") === false)
  })
})

test("at 320 px the journal, its family links and long agent names stay in the one column, and the way back reopens the list", async () => {
  const rows: NativeRow[] = [{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0", created: BEFORE_FACTS }]
  await withSite(nativeInventory(rows), async (origin, site) => {
    site.record("ses_0", "x".repeat(64)); site.record("ses_1", "a-configured-agent")
    const tab = await openTab(origin, undefined, 320)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("journal", () => entriesOf(tab).length === 1)
    expect(tab.dom.rendered(tab.dom.links()[0])).toBe(false) // The rail is behind Browse Sessions.
    expect(tab.dom.rendered(linksIn(tab, "children")[0])).toBe(true)
    expect(entriesOf(tab)[0]!.textContent).toContain("x".repeat(64)) // Never truncated.
    linksIn(tab, "children")[0]!.click()
    await until("child", () => titleOf(tab.dom.get("h-session")) === "Session 2" && tab.dom.visible("return"))
    expect(tab.dom.rendered(tab.dom.get("return"))).toBe(true)
    tab.click("back")
    // The rail is open again; the child is no row of it, so no group is opened for it (only the group holding the invoking root is).
    await until("list", () => tab.dom.views()[0] === "list" && tab.dom.rendered(tab.dom.groupButtons()[0]!))
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
    // The stylesheet itself: one column for entries, wrapping long names, no horizontal page scroll.
    const style = /<style>([\s\S]*?)<\/style>/.exec(tab.html)![1]!
    expect(style).toMatch(/@media\(max-width:760px\)\{[^@]*\.events>li\{grid-template-columns:36px minmax\(0,1fr\)/)
    expect(style).toMatch(/main\{[^}]*overflow-wrap:anywhere/)
    expect(style).not.toMatch(/overflow-x/)
    expect(style).toMatch(/\.child a\{[^}]*min-height:44px/)
    expect(style).toMatch(/:focus-visible\{outline:3px solid/)
  })
})

test("a first-load unavailable catalog explains itself from the compatibility status: each ARS-026 section 4.1 row, its Retry control, and the version text", async () => {
  // ARS-026 section 4.1 (section 7 item 5). The rail is the unavailable body with no earlier answer to keep, so the page posts /dashboard/status and
  // shows the row for its state and reason, then the version text. The status is served here by an intercept, exactly as section 3 shapes it.
  const status = (state: string, reason: string | null = null, element: string | null = null, found: string | null = null, failures = 0, version: unknown = "2.6.4") =>
    ({ state, reason, element, found, consecutive_failures: failures, host: { version, channel: "latest" } })
  const rows: [ReturnType<typeof status>, string, boolean][] = [
    [status("starting"), "Loom is still checking this OpenCode instance. Retry in a moment.", true],
    [status("unsupported", "platform", "platform"), "The dashboard reads OpenCode's database only on Linux.", false],
    [status("unsupported", "owner-placed", "owner-workspace"), "This OpenCode instance is running inside a workspace. The dashboard serves only instances outside a workspace.", false],
    [status("unsupported", "unsupported-launch", "launch"), "The dashboard works when OpenCode is started with opencode --standalone. This OpenCode process was started another way, for example as a background service.", false],
    [status("unsupported", "unsupported-config", "XDG_DATA_HOME"), "The dashboard reads only OpenCode's default database location, and XDG_DATA_HOME changes it here.", false],
    [status("unsupported", "data-directory", "data-directory"), "OpenCode's data directory is reached through a symbolic link, so Loom can't confirm which database file OpenCode uses.", false],
    ...(["database-not-held", "database-ambiguous", "proc-unreadable"].map(reason => [status("unsupported", reason, "database-binding"),
      `Loom couldn't confirm which database file OpenCode 2.6.4 is using (${reason}). The dashboard stays off for this OpenCode process. Restarting OpenCode may help if the database was moved or replaced.`, false] as [ReturnType<typeof status>, string, boolean])),
    ...(["sqlite-library", "loaded-code-unreadable"].map(reason => [status("unsupported", reason, "loaded-code"),
      `This OpenCode process has loaded native code that Loom can't rule out as a second copy of SQLite (${reason}), so reading its database might not be safe. The dashboard stays off for this OpenCode process.`, false] as [ReturnType<typeof status>, string, boolean])),
    [status("latched", "engine-version", "sqlite_version", "3.53.3"), "OpenCode 2.6.4 runs SQLite 3.53.3. The dashboard needs SQLite 3.53.4 or later.", false],
    [status("latched", "engine-version", "sqlite_version", null), "OpenCode 2.6.4 runs SQLite of an unknown version. The dashboard needs SQLite 3.53.4 or later.", false],
    [status("latched", "post-close-locks", "engine-controls"), "The dashboard stopped reading OpenCode's database to keep it safe (post-close-locks). Restart OpenCode to try again.", false],
    // 7fdf0f6: schema's found never says why the column failed, so the wording is neutral: a missing column, an empty or overlong declared type (all found null)
    // read the same, and a column with a readable declared type (id TEXT but not the primary key) names it.
    [status("degraded", "schema", "session_v2.workspace_id", "INTEGER", 1), "OpenCode 2.6.4's database isn't in the form the dashboard reads (session_v2.workspace_id isn't declared the way the dashboard reads it; its declared type is INTEGER). The dashboard stays off for this OpenCode until Loom supports the change.", false],
    [status("degraded", "schema", "session_v2.id", "TEXT", 1), "OpenCode 2.6.4's database isn't in the form the dashboard reads (session_v2.id isn't declared the way the dashboard reads it; its declared type is TEXT). The dashboard stays off for this OpenCode until Loom supports the change.", false],
    [status("degraded", "schema", "session_v2.directory", null, 1), "OpenCode 2.6.4's database isn't in the form the dashboard reads (session_v2.directory isn't declared the way the dashboard reads it). The dashboard stays off for this OpenCode until Loom supports the change.", false],
    [status("degraded", "workspace-table", "workspace.id", null, 1), "OpenCode 2.6.4's database isn't in the form the dashboard reads (workspace.id is missing). The dashboard stays off for this OpenCode until Loom supports the change.", false],
    [status("degraded", "placement-column", "session_v2.workspace_ref", null, 1), "OpenCode 2.6.4's database isn't in the form the dashboard reads (session_v2.workspace_ref is new). The dashboard stays off for this OpenCode until Loom supports the change.", false],
    ...(["migration-table:migration", "row-shape:session_v2-row", "journal-mode:journal-mode"].map(pair => { const [reason, element] = pair.split(":") as [string, string]; return [status("degraded", reason, element, null, 1),
      `OpenCode 2.6.4's database isn't in the form the dashboard reads (${element}). The dashboard stays off for this OpenCode until Loom supports the change.`, false] as [ReturnType<typeof status>, string, boolean] })),
    [status("degraded", "busy", null, null, 2), "Loom couldn't read OpenCode's database just now (busy). Retry.", true],
    [status("degraded", "busy", null, null, 3), "Loom hasn't been able to read OpenCode's database for the last 3 tries (busy). Retry; if it keeps failing, restart OpenCode.", true],
    [status("degraded", "contradiction", "session_v2-agreement", null, 7), "Loom hasn't been able to read OpenCode's database for the last 7 tries (contradiction). Retry; if it keeps failing, restart OpenCode.", true],
    [status("available"), "This OpenCode instance isn't providing its Session catalog right now. That does not mean there are no Sessions. Retry.", true],
    [status("stopped"), "This OpenCode instance is shutting down.", false],
    // Section 3 rejects a hostile version; the page treats any value that is not a label as unreported, and it never reaches the DOM.
    [status("latched", "engine-version", "sqlite_version", "3.53.3", 0, "<img src=x onerror=alert(1)>"), "OpenCode this version runs SQLite 3.53.3. The dashboard needs SQLite 3.53.4 or later.", false],
  ]
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    for (const [given, text, retry] of rows) {
      const tab = await openTab(origin, path => path === "/catalog/sessions" ? json({ status: "unavailable" }) : path === "/dashboard/status" ? json(given) : undefined)
      await until(`unavailable (${given.state} ${given.reason})`, () => tab.dom.views()[0] === "unavailable" && tab.count("/dashboard/status") === 1)
      const suffix = typeof given.host.version === "string" && /^[0-9A-Za-z.+_-]{1,64}$/.test(given.host.version) ? " OpenCode " + given.host.version : " OpenCode did not report its version"
      expect([given.state, given.reason, tab.dom.text("down-text")]).toEqual([given.state, given.reason, text + suffix])
      expect([given.state, given.reason, tab.dom.visible("retry-unavailable")]).toEqual([given.state, given.reason, retry])
      // 2842980: an access reason is headed "Dashboard unavailable"; the `available` row is the catalog's own and keeps "Catalog unavailable".
      expect([given.state, given.reason, tab.dom.text("h-unavailable")]).toEqual([given.state, given.reason, given.state === "available" ? "Catalog unavailable" : "Dashboard unavailable"])
      expect(tab.dom.all().join("\n")).not.toMatch(/<img|onerror|"state"/)
    }
    // 2842980: a status request with no HTTP answer is "Loom isn't answering. Retry."; any other answer than the closed object is "Loom couldn't say
    // why this isn't available right now. Retry." Both have a Retry and the heading "Dashboard unavailable".
    for (const [name, answer, text] of [
      ["network", () => Promise.reject(new TypeError("Failed to fetch")), "Loom isn't answering. Retry."],
      ["status 500", () => new Response("no", { status: 500 }), "Loom couldn't say why this isn't available right now. Retry."],
      ["the unavailable body", () => json({ status: "unavailable" }), "Loom couldn't say why this isn't available right now. Retry."],
      ["an extra key", () => json({ ...status("available"), extra: 1 }), "Loom couldn't say why this isn't available right now. Retry."],
    ] as const) {
      const tab = await openTab(origin, path => path === "/catalog/sessions" ? json({ status: "unavailable" }) : path === "/dashboard/status" ? answer() : undefined)
      await until("no status", () => tab.dom.views()[0] === "unavailable" && tab.count("/dashboard/status") === 1)
      expect([name, tab.dom.text("down-text"), tab.dom.text("h-unavailable"), tab.dom.visible("retry-unavailable")]).toEqual([name, text, "Dashboard unavailable", true])
    }
    // Any other failure of the rail itself keeps the view's own heading.
    const tab = await openTab(origin, path => path === "/catalog/sessions" ? new Response("no", { status: 500 }) : undefined)
    await until("rail failure", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.text("h-unavailable")).toBe("Catalog unavailable")
  })
})

test("the old restart advice is gone from the page", async () => {
  await withSite(undefined, async origin => {
    const html = await (await fetch(`${origin}/`)).text()
    expect(html).not.toContain("reopen this page after Loom has restarted")
    expect(html).not.toMatch(/after Loom has restarted/i)
  })
})
