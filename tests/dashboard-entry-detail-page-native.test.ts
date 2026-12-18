import { test, expect, setSystemTime } from "bun:test"
import { entriesOf, FakeNode, hex, json, openTab, titleOf, until, withSite, withinNode as within, NO_TITLE, type Tab } from "./helpers/fake-browser.js"
import { nativeInventory } from "./helpers/fake-native-inventory.js"
import { ENTRY_HANDLE, ENTRY_ROUTE, entryFiles, entryFixture, entryText, timelineWith } from "./helpers/entry-detail-fixtures.js"
import { CHANGED, familyFixture, familyText, railOf, STATISTICS, unread } from "./helpers/recorded-activity-fixtures.js"

// ARS-025 section 4.4 on the page (DS-004 "Session titles and lookalikes", "Recovery and continuity"): the real page script and the real listener (which serves only the
// page), with every /catalog answer a SHARED FIXTURE (tests/fixtures/ars025-entry-detail/ and the family Timeline's own changed and unavailable bodies) served as its
// file is: no bridge, no owner, nothing restated. Nothing reads live data. The page's own Chrome proof is tests/entry-detail-browser/qualify.ts.

const X = hex("1"), C = hex("c")
const RAIL_TITLE = "Fix cache expiry"
const BEST = "Session attribution: best effort", PROVISIONAL = "Provisional · Session attribution not established"
const UNEXPECTED = "Loom gave an unexpected answer (status 200)."
const CHANGED_VIEW = "This view changed"

type Reply = Response | Promise<Response>
type Options = { viewport?: number; reply?: (request: { handle: string; entry: string }, count: number) => Reply; child?: boolean }

/**
 * A page whose rail lists the Session X and whose Timeline lists the one entry `fixture` answers. `reply` decides the entry route (default: the fixture's own bytes).
 * With `child`, X's Timeline is the family fixture's (a reported recipient c) and the child c lists the entry, so the named return and Back are the page's own.
 */
async function inEntry<T>(fixture: string, body: (tab: Tab, asked: Array<{ handle: string; entry: string }>) => Promise<T>, options: Options = {}) {
  const wire = entryFixture(fixture)
  const asked: Array<{ handle: string; entry: string }> = []
  return withSite(undefined, async origin => {
    const tab = await openTab(origin, (path, text) => {
      const request = text ? JSON.parse(text) : {}
      if (path === "/catalog/sessions") return json(railOf(X, RAIL_TITLE))
      if (path === "/catalog/session/timeline") {
        if (options.child && request.handle === X) return json(familyFixture("timeline/valid/retained-tracking-first-page.json"))
        return json(timelineWith(request.handle, request.handle === X ? RAIL_TITLE : "Run tests", wire.entry))
      }
      if (path === STATISTICS) return unread(path) // Not this test's subject: a read that failed, which says nothing about any title.
      if (path === ENTRY_ROUTE) { asked.push(request); return (options.reply ?? (() => json(entryText(fixture))))(request, asked.length) }
      return json({ status: "unavailable" })
    }, options.viewport, undefined, { bridge: false })
    await until("list", () => tab.dom.labels().length === 2)
    return body(tab, asked)
  })
}

const state = (tab: Tab) => tab.history.state as Record<string, any>
const detailOf = (tab: Tab) => within(entriesOf(tab)[0]!, "div", "detail")!
const buttonOf = (tab: Tab) => within(entriesOf(tab)[0]!, "button")!
const anchorsIn = (node: FakeNode) => node.descendants().filter(item => item.tag === "a")
const openIt = async (tab: Tab, label = RAIL_TITLE) => { tab.open(label); await until("session", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 1) }
const openEntry = async (tab: Tab) => {
  buttonOf(tab).focus(); buttonOf(tab).click()
  await until("entry", () => buttonOf(tab).getAttribute("aria-expanded") === "true" && !detailOf(tab).hidden && detailOf(tab).getAttribute("aria-busy") === null)
  return detailOf(tab).textContent
}
const nothing = (ms = 40) => new Promise(resolve => setTimeout(resolve, ms))
/** Words that would say why a link is not there. The page says none of them. */
const REASONS = /withheld|restricted|private|not allowed|not permitted|permission|hidden|removed|classified|denied/i

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// The shared valid bodies

test("every valid body is accepted and shows its attribution in the Timeline's words: best effort, provisional, or nothing when the owner does not track", async () => {
  const expected: Record<string, "best-effort" | "provisional" | null> = {}
  for (const name of entryFiles("valid")) expected[name] = entryFixture(`valid/${name}`).entry.attribution
  expect(new Set(Object.values(expected))).toEqual(new Set(["best-effort", "provisional", null])) // The set covers all three values.
  for (const name of entryFiles("valid")) {
    await inEntry(`valid/${name}`, async (tab, asked) => {
      await openIt(tab)
      const text = await openEntry(tab)
      expect(asked, name).toEqual([{ handle: X, entry: ENTRY_HANDLE }]) // Exactly the closed request, once.
      const seen = [text.includes(BEST), text.includes(PROVISIONAL)]
      expect(seen, name).toEqual([expected[name] === "best-effort", expected[name] === "provisional"])
      // The attribution is part of the entry's own detail, after the fixed line, and nothing in the page shows a handle.
      expect(text.startsWith("Loom's record of this step (some stored fields are not shown)"), name).toBe(true)
      expect(tab.dom.all().join("\n"), name).not.toMatch(/e[0-9]_A{10}|[0-9a-f]{64}/)
      expect(tab.dom.views()[0], name).toBe("session")
    })
  }
})

test("a claim cites a record of the same Session as one link, and the attribution does not change what the entry says", async () => {
  await inEntry("valid/claim-best-effort.json", async tab => {
    await openIt(tab)
    const text = await openEntry(tab)
    expect(text).toContain("Cache fixed after the TTL change")
    expect(text).toContain("Work: Fix cache expiry › Repro (t1) · Plan revision 2")
    expect(anchorsIn(detailOf(tab)).map(anchor => anchor.textContent)).toHaveLength(1)
    expect(text).toContain("Only cited records from this Session are linked here.")
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Withheld controls

test("a withheld link shows the entry's activity without a control and without a reason", async () => {
  // A citation that did not pass is left out of links: the claim and its reference stay, with no link and no word about why.
  await inEntry("valid/claim-provisional.json", async tab => {
    await openIt(tab)
    const text = await openEntry(tab)
    expect(text).toContain("Tests pass")
    expect(anchorsIn(detailOf(tab))).toEqual([])
    expect(text).not.toMatch(REASONS)
  })
  // A start whose finish link is withheld says nothing about a finish; the fixed words about the kept fingerprint stay.
  await inEntry("valid/tool-started-finish-withheld.json", async tab => {
    await openIt(tab)
    const text = await openEntry(tab)
    expect(text).toContain("Tool: subagent")
    expect(text).toContain("Loom kept a fingerprint of the input, not the input.")
    expect(text).not.toContain("Its finish")
    expect(anchorsIn(detailOf(tab))).toEqual([])
    expect(text).not.toMatch(REASONS)
  })
  // A matched finish whose start link is withheld still says Loom matched it, shows the host status, and offers no control.
  await inEntry("valid/tool-finished-start-withheld.json", async tab => {
    await openIt(tab)
    const text = await openEntry(tab)
    expect(text).toContain("Host status: completed")
    expect(text).toContain("Loom matched this to its start when it recorded it.")
    expect(text).not.toContain("Its start")
    expect(anchorsIn(detailOf(tab))).toEqual([])
    expect(text).toContain(PROVISIONAL)
    expect(text).not.toMatch(REASONS)
  })
  // An answer whose question link is withheld loses its copied choice with it (ARS-025 rule 3); its own reason stays, and the fixed words of ADR-007 do not change.
  await inEntry("valid/answer-question-withheld.json", async tab => {
    await openIt(tab)
    const text = await openEntry(tab)
    expect(text).toContain("The chosen option is shown with its question.")
    expect(text).toContain("TTL fits our clock")
    expect(text).not.toContain("The question this answers")
    expect(anchorsIn(detailOf(tab))).toEqual([])
    expect(text).not.toMatch(REASONS)
  })
})

test("a question in another Session is a link by that Session's own handle, and only that link", async () => {
  await inEntry("valid/answer-question-other-session.json", async tab => {
    await openIt(tab)
    const text = await openEntry(tab)
    expect(text).toContain("The question this answers: ")
    const anchors = anchorsIn(detailOf(tab))
    expect(anchors).toHaveLength(1)
    expect(anchors[0]!.textContent).toMatch(/^Question · /)
    expect(text).toContain(BEST)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// The two other bodies of the route

test("the changed and unavailable bodies are the Timeline's own, byte for byte", () => {
  expect(familyText(CHANGED)).toBe(JSON.stringify({ status: "changed" }, null, 2) + "\n")
  expect(familyText("timeline/valid/status-unavailable.json")).toBe(JSON.stringify({ status: "unavailable" }, null, 2) + "\n")
  expect(entryFiles("valid")).not.toContain("changed.json")
})

test("a changed answer says This view changed in place, keeps the Session's name and the way back, shows nothing of the journal, and does not post the handle again", async () => {
  await inEntry("valid/claim-best-effort.json", async (tab, asked) => {
    await openIt(tab)
    const before = [tab.count("/catalog/session/timeline"), tab.count("/catalog/session/actions"), tab.count("/catalog/session/statistics")]
    buttonOf(tab).focus(); buttonOf(tab).click()
    await until("changed", () => tab.dom.visible("journal-changed"))
    expect(tab.dom.text("announce")).toBe(CHANGED_VIEW + ".")
    expect(tab.dom.get("journal-changed").textContent).toContain(CHANGED_VIEW)
    expect(tab.dom.get("journal-changed").textContent).toContain("Go back to find its current version.")
    // Nothing of the Timeline stays on the page, shown or hidden: no row, no detail, no family list, no notice, no Retry.
    expect([tab.dom.visible("journal-view"), tab.dom.visible("journal-empty"), tab.dom.visible("journal-unavailable"), tab.dom.visible("timeline-notice")]).toEqual([false, false, false, false])
    expect(tab.dom.get("journal").children.length).toBe(0)
    expect(tab.dom.all().join("\n")).not.toContain("Cache fixed after the TTL change")
    // Title-neutral: the body names nobody, so the heading and the rail keep the name they had.
    expect(titleOf(tab.dom.get("h-session"))).toBe(RAIL_TITLE)
    expect(tab.dom.labels()).toContain(RAIL_TITLE)
    // The one way back is the Session view's own: Back to Sessions; there is no named return at a root. Focus is on the heading and can be seen.
    expect(tab.dom.visible("back")).toBe(true)
    expect(tab.dom.visible("return")).toBe(false)
    expect(tab.dom.active).toBe(tab.dom.get("h-session"))
    // Recorded activity says it too, with no figure and no Retry, and nothing is read again for this handle.
    expect(tab.dom.text("activity-state")).toMatch(/^This view changed\. Recorded activity can't be shown/)
    expect(tab.dom.visible("activity-retry")).toBe(false)
    await nothing()
    expect(asked).toHaveLength(1)
    expect([tab.count("/catalog/session/timeline"), tab.count("/catalog/session/actions"), tab.count("/catalog/session/statistics")]).toEqual(before)
    // The history entry no longer remembers the entry that was open, so Back and Forward do not ask for it.
    expect(state(tab).open).toEqual([])
    // Back to Sessions works.
    tab.click("back"); await until("list", () => tab.dom.views()[0] === "list")
  }, { reply: () => json(familyText(CHANGED)) })
})

test("a changed answer is neutral for titles: an unavailable one clears the name everywhere it wins, and the reader who has left is neither moved nor refocused", async () => {
  // The reader opens an entry in X, then leaves for the other root. The entry answer arrives afterwards.
  for (const [body, name] of [[familyText(CHANGED), "changed"], [familyText("timeline/valid/status-unavailable.json"), "unavailable"]] as const) {
    let release: () => void = () => {}
    const held = new Promise<void>(resolve => { release = resolve })
    await inEntry("valid/claim-best-effort.json", async (tab, asked) => {
      await openIt(tab)
      buttonOf(tab).focus(); buttonOf(tab).click()
      await until("asked", () => asked.length === 1)
      // Another root is chosen while the entry is still being read.
      const other = tab.dom.links().find(node => titleOf(node) !== RAIL_TITLE)!
      other.click()
      await until("other", () => titleOf(tab.dom.get("h-session")) !== RAIL_TITLE)
      const heading = tab.dom.get("h-session")
      const focus = tab.dom.active
      release()
      await nothing(60)
      // The reply for a Session the reader left changes neither the view they are in nor where focus is.
      expect(tab.dom.views()[0], name).toBe("session")
      expect(tab.dom.active, name).toBe(focus)
      expect(tab.dom.get("h-session"), name).toBe(heading)
      expect(tab.dom.visible("journal-changed"), name).toBe(false)
      // changed observes nothing: X keeps its name in the rail. unavailable is a "no title" observation for X: the name is gone wherever X is still shown.
      expect(tab.dom.labels().includes(RAIL_TITLE), name).toBe(name === "changed")
      if (name === "unavailable") expect(tab.dom.labels()).toContain(NO_TITLE)
    }, { reply: async () => { await held; return json(body) } })
  }
})

test("an unavailable answer keeps the page's existing handling of an entry that cannot be read, takes no title and offers no named detail", async () => {
  await inEntry("valid/claim-best-effort.json", async tab => {
    await openIt(tab)
    buttonOf(tab).focus(); buttonOf(tab).click()
    await until("not trusted", () => tab.dom.views()[0] === "changed")
    expect(tab.dom.text("changed-text")).toContain("Start again")
    expect(tab.dom.all().join("\n")).not.toContain("Cache fixed after the TTL change")
  }, { reply: () => json(familyText("timeline/valid/status-unavailable.json")) })
})

test("a changed answer in a child reached from its parent leaves the named return, which leads to the parent read again", async () => {
  await inEntry("valid/claim-best-effort.json", async (tab, asked) => {
    tab.open(RAIL_TITLE); await until("parent", () => tab.dom.views()[0] === "session" && tab.dom.get("journal").textContent.includes("Reported recipient"))
    const control = tab.dom.get("journal").descendants().find(node => node.tag === "a" && node.textContent.includes("Open child Session"))!
    control.focus(); control.click()
    await until("child", () => titleOf(tab.dom.get("h-session")) !== RAIL_TITLE && entriesOf(tab).length === 1)
    expect(tab.dom.visible("return")).toBe(true)
    buttonOf(tab).focus(); buttonOf(tab).click()
    await until("changed", () => tab.dom.visible("journal-changed"))
    expect(asked).toHaveLength(1)
    expect(asked[0]!.handle).toBe(C)
    // Both ways back stay, are named for where they lead, and the Session's own name is as before.
    expect([tab.dom.visible("return"), tab.dom.visible("back")]).toEqual([true, true])
    expect(tab.dom.text("return")).toContain("Back to Session")
    expect(tab.dom.active).toBe(tab.dom.get("h-session"))
    tab.click("return")
    await until("parent again", () => titleOf(tab.dom.get("h-session")) === RAIL_TITLE && tab.dom.visible("journal-view"))
    expect(tab.dom.visible("journal-changed")).toBe(false)
  }, { child: true, reply: () => json(familyText(CHANGED)) })
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Malformed replies

test("every invalid body is one plain unexpected answer: nothing of it is shown", async () => {
  for (const name of entryFiles("invalid")) {
    await inEntry(`invalid/${name}`, async tab => {
      await openIt(tab)
      buttonOf(tab).focus(); buttonOf(tab).click()
      await until(name, () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text"), name).toBe(UNEXPECTED)
      expect(tab.dom.all().join("\n"), name).not.toContain("Cache fixed")
    })
  }
})

test("only exactly {\"status\":\"changed\"} and {\"status\":\"unavailable\"} are status answers: an extra key, another case or another status is an unexpected answer, and interrupted is not an entry answer", async () => {
  const bodies: unknown[] = [{ status: "changed", handle: X }, { status: "changed", title: null }, { status: "CHANGED" }, { status: "changed", session: { handle: X, title: null } },
    { state: "changed" }, { status: "interrupted" }, { status: "gone" }, { status: "unavailable", session: { handle: X, title: null } }, { status: "ok" }, [], "changed", null]
  for (const body of bodies) {
    await inEntry("valid/claim-best-effort.json", async (tab, asked) => {
      await openIt(tab)
      buttonOf(tab).focus(); buttonOf(tab).click()
      await until(JSON.stringify(body), () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text"), JSON.stringify(body)).toBe(UNEXPECTED)
      expect(asked).toHaveLength(1)
    }, { reply: () => json(body) })
  }
})

test("an answer for another entry, another Session or another agent is not accepted, with or without an attribution", async () => {
  const wire = entryFixture("valid/claim-best-effort.json")
  const changes: Array<(body: any) => void> = [
    body => { body.session.handle = C }, body => { body.entry.kind = "result" }, body => { body.entry.agent = "reviewer" }, body => { body.entry.recorded_at = "2026-12-18T10:02:00.000Z" },
  ]
  for (const change of changes) {
    const body = structuredClone(wire); change(body)
    await inEntry("valid/claim-best-effort.json", async tab => {
      await openIt(tab)
      buttonOf(tab).focus(); buttonOf(tab).click()
      await until("refused", () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text")).toBe(UNEXPECTED)
    }, { reply: () => json(body) })
  }
})

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// A changed answer while the Session is redisplayed (Back, Forward, Plan to Timeline): ARS-025 section 4.4 keeps the named return or Back to Sessions

/** Where the reader stands, as plain data: which view, whether the Timeline's changed state is shown, the ways back, the name, and what the history entry remembers. */
const standing = (tab: Tab) => ({
  view: tab.dom.views()[0], changedState: tab.dom.visible("journal-changed"), journal: tab.dom.get("journal").children.length, back: tab.dom.visible("back"), named: tab.dom.visible("return"),
  startAgain: tab.dom.visible("restart"), heading: titleOf(tab.dom.get("h-session")), open: state(tab).open, pane: state(tab).pane,
})
const focusShown = (tab: Tab) => { const active = tab.dom.active; if (!active) return false; const box = tab.dom.rect(active); return box.top >= 0 && box.top < tab.dom.viewportHeight }
const CHANGED_BODY = () => json(familyText(CHANGED))

/** Parent X (the family fixture) to its reported recipient c, with the entry open in c; the entry route answers from `mode` so a test can change it between reads. */
async function inChild<T>(body: (tab: Tab, asked: Array<{ handle: string; entry: string }>, mode: { reply: (request: { handle: string }) => Reply }) => Promise<T>, viewport = 1280) {
  // The fixture answers for whichever Session was asked: only its identity is set (handle and title), as the page's other fixture tests do.
  const mode = { reply: (request: { handle: string }): Reply => json({ ...entryFixture("valid/claim-best-effort.json"), session: { handle: request.handle, title: "Run tests" } }) }
  return inEntry("valid/claim-best-effort.json", (tab, asked) => body(tab, asked, mode), { child: true, viewport, reply: request => mode.reply(request) })
}
async function openChildWithEntry(tab: Tab) {
  tab.open(RAIL_TITLE); await until("parent", () => tab.dom.views()[0] === "session" && tab.dom.get("journal").textContent.includes("Reported recipient"))
  const control = tab.dom.get("journal").descendants().find(node => node.tag === "a" && node.textContent.includes("Open child Session"))!
  control.focus(); control.click()
  await until("child", () => titleOf(tab.dom.get("h-session")) !== RAIL_TITLE && entriesOf(tab).length === 1)
  await openEntry(tab)
}

for (const viewport of [1280, 320]) {
  test(`Back to a child whose open entry now answers changed is the Timeline's changed view with the named return and Back to Sessions, not Start again alone (${viewport} px)`, async () => {
    await inChild(async (tab, asked, mode) => {
      await openChildWithEntry(tab)
      const child = titleOf(tab.dom.get("h-session"))
      expect(asked).toHaveLength(1)
      tab.history.back()
      await until("parent", () => titleOf(tab.dom.get("h-session")) === RAIL_TITLE && tab.dom.get("journal").textContent.includes("Reported recipient"))
      mode.reply = CHANGED_BODY
      tab.history.forward()
      await until("changed view", () => tab.dom.visible("journal-changed"))
      await nothing(60)
      // The Session stays a Session view: the page-level "Start again" state is not what the reader gets.
      expect(standing(tab)).toEqual({ view: "session", changedState: true, journal: 0, back: true, named: true, startAgain: false, heading: child, open: [], pane: "timeline" })
      expect(tab.dom.text("return")).toMatch(/^Back to Session/)
      // Title-neutral (the body names nobody: the child keeps the name its Timeline gave), and the entry was asked about once more and not again.
      expect(asked.map(request => request.handle)).toEqual([C, C])
      expect(tab.dom.text("announce")).toBe("Session. " + CHANGED_VIEW + ".")
      // Recorded activity says the same and was not read again for the superseded handle; focus is on the heading, visible.
      expect(tab.dom.text("activity-state")).toMatch(/^This view changed\./)
      expect(tab.dom.active).toBe(tab.dom.get("h-session"))
      expect(focusShown(tab)).toBe(true)
      // The history entry no longer remembers the entry that was open: Back and Forward read the Session again and do not ask for the entry. Nothing says
      // it changed, because the Timeline itself still answers; the entry simply is not open.
      const before = asked.length
      tab.history.back(); await until("parent again", () => titleOf(tab.dom.get("h-session")) === RAIL_TITLE && tab.dom.get("journal").textContent.includes("Reported recipient"))
      tab.history.forward(); await until("child again", () => titleOf(tab.dom.get("h-session")) === child && tab.dom.visible("journal-view") && entriesOf(tab).length === 1)
      await nothing(60)
      expect(asked.length).toBe(before)
      expect(buttonOf(tab).getAttribute("aria-expanded")).toBe("false")
      expect(tab.dom.visible("journal-changed")).toBe(false)
      // The named return reads the parent again.
      tab.click("return")
      await until("parent", () => titleOf(tab.dom.get("h-session")) === RAIL_TITLE && tab.dom.visible("journal-view") && !tab.dom.visible("journal-changed"))
    }, viewport)
  })
}

test("an unavailable entry answer during the same redisplay keeps the page-level state, so the two answers are told apart", async () => {
  await inChild(async (tab, _asked, mode) => {
    await openChildWithEntry(tab)
    tab.history.back()
    await until("parent", () => titleOf(tab.dom.get("h-session")) === RAIL_TITLE && tab.dom.get("journal").textContent.includes("Reported recipient"))
    mode.reply = () => json(familyText("timeline/valid/status-unavailable.json"))
    tab.history.forward()
    await until("page-level state", () => tab.dom.views()[0] === "changed")
    expect(tab.dom.visible("journal-changed")).toBe(false)
    expect(tab.dom.text("changed-text")).toContain("Start again")
  })
})

test("a reader who has left before a redisplayed entry answers changed is not moved, refocused or shown the changed view; the answer is neutral for titles", async () => {
  await inChild(async (tab, asked, mode) => {
    await openChildWithEntry(tab)
    tab.history.back()
    await until("parent", () => titleOf(tab.dom.get("h-session")) === RAIL_TITLE && tab.dom.get("journal").textContent.includes("Reported recipient"))
    let release: () => void = () => {}
    const held = new Promise<void>(resolve => { release = resolve })
    mode.reply = async () => { await held; return CHANGED_BODY() }
    tab.history.forward()
    await until("asked", () => asked.length === 2)
    // The reader leaves for the parent while the entry is being read again. Leaving is waited for by the parent's own read starting, so the held answer is
    // released only after the page has taken the newer destination.
    const reads = tab.count("/catalog/session/timeline")
    tab.history.back()
    await until("leaving", () => tab.count("/catalog/session/timeline") > reads)
    release()
    await until("parent", () => titleOf(tab.dom.get("h-session")) === RAIL_TITLE && tab.dom.get("journal").textContent.includes("Reported recipient"))
    await nothing(80)
    // The parent is shown with the invoking control focused; the stale answer neither put the child's changed view on the page nor took focus.
    expect(standing(tab)).toMatchObject({ view: "session", changedState: false, named: false, heading: RAIL_TITLE })
    expect(tab.dom.active?.tag).toBe("a")
    expect(tab.dom.active?.textContent).toContain("Open child Session")
    expect(tab.dom.labels()).toContain(RAIL_TITLE)
  })
})

test("a changed answer for an entry the reader closed before it arrived is dropped; opening it again asks again and shows the changed view", async () => {
  await inEntry("valid/claim-best-effort.json", async (tab, asked) => {
    await openIt(tab)
    buttonOf(tab).focus(); buttonOf(tab).click()
    await until("asked", () => asked.length === 1)
    buttonOf(tab).click() // Closed while the answer is outstanding.
    expect(buttonOf(tab).getAttribute("aria-expanded")).toBe("false")
    release()
    await nothing(60)
    expect(standing(tab)).toMatchObject({ changedState: false, view: "session" })
    expect(tab.dom.get("journal").children.length).toBeGreaterThan(0)
    expect(buttonOf(tab).getAttribute("aria-expanded")).toBe("false")
    buttonOf(tab).focus(); buttonOf(tab).click()
    await until("changed", () => tab.dom.visible("journal-changed"))
    expect(asked).toHaveLength(2)
  }, { reply: (_request, count) => count === 1 ? held.then(CHANGED_BODY) : CHANGED_BODY() })
})
let release: () => void = () => {}
const held = new Promise<void>(resolve => { release = resolve })

// Plan to Timeline reads the Session and its opened entries again; this is the real owner's Session, Plan and entry, with only the entry route's second answer replaced
// by the Timeline's own changed body.
test("Plan to Timeline whose open entry now answers changed shows the Timeline's changed view with Back to Sessions, no repost, neutral title and visible focus; the Plan is still one choice away", async () => {
  const iso = (seconds: number) => new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + seconds * 1000).toISOString()
  const actor = (session: string, agent = "coder") => ({ session_id: session, agent })
  for (const viewport of [1280, 320]) {
    await withSite(nativeInventory(Array.from({ length: 2 }, (_, i) => ({ id: `ses_${i}` }))), async (origin, site) => {
      setSystemTime(new Date(iso(0)))
      try { site.store.record(actor("ses_0") as never, undefined, { kind: "claim", statement: "Cache fixed" }) } finally { setSystemTime() }
      const action = site.store.create("Fix cache expiry", "g", actor("ses_0") as never)
      site.store.savePlan(action.id, 0, [{ id: "t1", kind: "task", title: "Repro" }], actor("ses_0", "planner") as never)
      let flipped = false, asked = 0
      const tab = await openTab(origin, (path, text) => {
        if (path !== ENTRY_ROUTE) return
        asked++
        if (!flipped) return
        void text
        return CHANGED_BODY()
      }, viewport)
      await until("list", () => tab.dom.labels().length > 0)
      tab.open("Session 1"); await until("journal", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 1)
      await openEntry(tab)
      expect(asked).toBe(1)
      tab.click("go-plan"); await until("plan", () => tab.dom.visible("plan-view") && tab.dom.get("plans").descendants().some(node => node.tag === "button"))
      flipped = true
      tab.dom.get("go-timeline").focus(); tab.click("go-timeline")
      await until("changed view", () => tab.dom.visible("journal-changed"))
      await nothing(60)
      expect(asked).toBe(2) // Read again once, not again after it said changed.
      expect(standing(tab)).toMatchObject({ view: "session", changedState: true, journal: 0, back: true, startAgain: false, heading: "Session 1", open: [], pane: "timeline" })
      expect(tab.dom.labels()).toContain("Session 1")
      expect(tab.dom.visible("timeline-pane")).toBe(true)
      expect(tab.dom.visible("plan-view")).toBe(false)
      expect(tab.dom.text("announce")).toBe("Session. " + CHANGED_VIEW + ".") // Said even though a switch to Timeline would otherwise only say Timeline.
      expect(tab.dom.active).toBe(tab.dom.get("h-timeline"))
      expect(focusShown(tab)).toBe(true)
      expect(tab.dom.text("activity-state")).toMatch(/^This view changed\./)
      expect(tab.dom.all().join("\n")).not.toContain("Cache fixed")
      // Back to Sessions works by its own control.
      tab.click("back"); await until("list", () => tab.dom.views()[0] === "list")
    }, { plans: true })
  }
})
