import { test, expect } from "bun:test"
import { CATALOG_HEADER } from "../src/dashboard-listener.js"
import { cueIn, entriesOf, json, linksIn, named, nameIn, NO_TITLE, openTab as openSharedTab, titleOf, until, withinNode, withSite, type Intercept, type Tab } from "./helpers/fake-browser.js"
import { nativeInventory, type NativeRow } from "./helpers/fake-native-inventory.js"
import { activityFixture } from "./helpers/recorded-activity-fixtures.js"

// ARS-022 "Conformance verification", item 2: the page against the real listener, owner and Store, with a fetch whose completions the TEST
// releases in a chosen order. Each ordering case is built so that an implementation using arrival order, first answer wins, or one title state
// per route fails it. A request's number is its place in the order the page SENT its requests, which the gates below count as they pass.
//
// The routes are the production composition of ARS-025 section 12 (tracking off), served with NO restating of the owner's answers (`bridge: false`). The rail lists
// roots only (section 2): a child has no rail row, and is named by its family note in its parent's Timeline (section 3) and, while open, by its own heading.
const openTab = (origin: string, intercept?: Intercept, viewport = 1280, transform?: (script: string) => string) => openSharedTab(origin, intercept, viewport, transform, { bridge: false })

type Held = { n: number; path: string; body: string; resolve: (answer: Response | Promise<Response>) => void }
/** Lets the page finish what a completed reply started (rendering, the next step of its own state machine): a few turns of the event loop, after the reply was read. */
const flush = async () => { for (let turn = 0; turn < 4; turn++) await new Promise(resolve => setTimeout(resolve, 0)) }
/** Completes a request with `answer` and returns once the page has read it and settled; a reply the page never reads is a test failure, not a pause. */
const complete = async (request: Held, answer: Response) => { request.resolve(answer); await until("the page read the reply", () => answer.bodyUsed); await flush() }
const TIMELINE = "/catalog/session/timeline", ENTRY = "/catalog/session/entry", STATISTICS = "/catalog/session/statistics", CATALOG = "/catalog/sessions"
const headers = (origin: string) => ({ Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" })

/** The owner's own statistics answer (the old wire: only its Session identity is read) as the ARS-025 section 7 wire, with a shared fixture's figures. */
const recorded = (path: string, body: any) => path === STATISTICS && body && body.session ? { ...activityFixture("valid/inclusive-recorded.json"), session: body.session } : body

/** A fetch the test controls: requests the predicate selects are held until released (answered from the real owner, changed, or failed). */
function gates(origin: string) {
  let count = 0
  let wants: (path: string, body: any, n: number) => boolean = () => false
  const held: Held[] = []
  /** Sessions the owner would not admit: their recorded activity is the subject-unavailable body (ARS-025 section 7), as for any Session outside this site's scope. */
  const outside = new Set<string>()
  const intercept: Intercept = (path, body) => {
    const n = ++count // Every request passes through here in the order the page sent it: this is its number.
    if (!wants(path, JSON.parse(body), n)) return path === STATISTICS ? real({ n, path, body, resolve: () => {} }).then(answer => json(answer)) : undefined
    return new Promise<Response>(resolve => held.push({ n, path, body, resolve }))
  }
  const real = async (request: Held) => request.path === STATISTICS && outside.has(JSON.parse(request.body).handle) ? { status: "unavailable" }
    : recorded(request.path, await (await fetch(`${origin}${request.path}`, { method: "POST", headers: headers(origin), body: request.body })).json())
  return {
    intercept, held, outside,
    hold: (predicate: (path: string, body: any, n: number) => boolean) => { wants = predicate },
    /** Completes a held request with the owner's real answer, changed by `change`. */
    answer: async (request: Held, change?: (body: any) => any) => { const body = await real(request); await complete(request, json(change ? change(body) : body)) },
    say: async (request: Held, body: unknown, status = 200) => { await complete(request, json(body, status)) },
    fail: async (request: Held) => { request.resolve(Promise.reject(new TypeError("Failed to fetch"))); await flush() },
  }
}
type Gates = ReturnType<typeof gates>
/** The handles the owner issued for a list of Sessions, in row order (read outside the tab, so it adds no request to it). */
async function handlesOf(origin: string): Promise<string[]> {
  const page = await (await fetch(`${origin}${CATALOG}`, { method: "POST", headers: headers(origin), body: "{}" })).json() as { rows: Array<{ handle: string }> }
  return page.rows.map(row => row.handle)
}
const titled = (title: string | null) => (body: any) => ({ ...body, session: { ...body.session, title } })
/** The Session on screen: its rail link (the first) and its heading. (Recorded activity names no Session, so it carries no name of its own.) */
const namesOfOpen = (tab: Tab) => [titleOf(tab.dom.links()[0]!), titleOf(tab.dom.get("h-session"))]
/** The disclosure button of the nth entry of the journal on screen: opening it reads that entry. */
const openEntry = (tab: Tab, index: number) => withinNode(entriesOf(tab)[index]!, "button")!.click()
const moreOf = (path: string, body: any) => path === TIMELINE && body.continuation !== undefined

async function withOpenSession<T>(rows: NativeRow[], body: (tab: Tab, control: Gates, origin: string) => Promise<T>, options: { transform?: (script: string) => string } = {}) {
  return withSite(nativeInventory(rows), async (origin, site) => {
    for (let i = 0; i < 60; i++) site.record("ses_h", "reviewer")
    const control = gates(origin)
    const tab = await openTab(origin, control.intercept, 1280, options.transform)
    await until("list", () => tab.dom.labels().length === rows.length)
    tab.open("Old")
    await until("session and records", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 50 && tab.dom.visible("stats-body"))
    return body(tab, control, origin)
  })
}
const H: NativeRow = { id: "ses_h", title: "Old" }

test("reversed completion after a null title: the older answer's name cannot come back, on any mounted name", async () => {
  await withOpenSession([H, { id: "ses_j", title: "Jay" }], async (tab, control) => {
    expect(namesOfOpen(tab)).toEqual(["Old", "Old"])
    control.hold((path, body) => moreOf(path, body) || path === ENTRY)
    tab.click("more")                // r1: the next page of the journal, sent first
    openEntry(tab, 0)                // r2: an entry's detail, sent second
    await until("both in flight", () => control.held.length === 2)
    const [r1, r2] = control.held as [Held, Held]
    expect(r1.n).toBeLessThan(r2.n)
    await control.answer(r2, titled(null))                  // r2 completes first: no title
    expect(namesOfOpen(tab)).toEqual([NO_TITLE, NO_TITLE])
    await control.answer(r1, titled("Old"))                 // r1 completes second, still saying "Old"
    expect(namesOfOpen(tab)).toEqual([NO_TITLE, NO_TITLE])
    expect(tab.dom.all().join("\n")).not.toContain(named("Old"))
  })
})

test("reversed completion after an unavailable answer about the Session: Title unavailable stays, even when the older answer completes after the reader left and came back", async () => {
  await withOpenSession([H], async (tab, control) => {
    control.hold(moreOf)
    tab.click("more")                                       // r1 is in flight when the reader leaves ...
    await until("r1 in flight", () => control.held.length === 1)
    const r1 = control.held[0]!
    tab.history.back()
    await until("the list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 1)
    control.hold(path => path === STATISTICS)               // ... and comes back: the records of the new visit are a later request than r1.
    tab.history.forward()
    await until("records requested", () => control.held.length === 2)
    await control.say(control.held[1]!, { status: "unavailable" }) // The one unavailable body about this Session: no title.
    expect(namesOfOpen(tab).slice(0, 2)).toEqual([NO_TITLE, NO_TITLE])
    await control.answer(r1, titled("Old"))                 // r1 is older than every read of this visit: it cannot bring "Old" back.
    expect(namesOfOpen(tab).slice(0, 2)).toEqual([NO_TITLE, NO_TITLE])
    expect(tab.dom.views()).toEqual(["session"])
  })
})

test("reversed completion after a rename: the newer title stays, and the same pair completing in order shows the newer title too", async () => {
  for (const order of ["reversed", "in order"] as const) {
    await withOpenSession([H], async (tab, control) => {
      control.hold((path, body) => moreOf(path, body) || path === ENTRY)
      tab.click("more")
      openEntry(tab, 0)
      await until("both in flight", () => control.held.length === 2)
      const [r1, r2] = control.held as [Held, Held]
      for (const [request, title] of order === "reversed" ? [[r2, "New"], [r1, "Old"]] as const : [[r1, "Old"], [r2, "New"]] as const) await control.answer(request, titled(title))
      expect(namesOfOpen(tab), order).toEqual(["New", "New"])
      // A rename alone is not "This view changed": the same Session, the same view.
      expect(tab.dom.views(), order).toEqual(["session"])
    })
  }
})

// The routes that name the Session on screen, in both roles (sent first, sent second). Each builds its own request and says how its answer names H.
// (The parent, child and member positions name another Session; they have their own cases below.)
type Source = { name: string; send: (tab: Tab) => void; matches: (path: string, body: any) => boolean; says: (title: string | null) => (body: any) => any }
const journalSession: Source = { name: "journal session", send: tab => tab.click("more"), matches: moreOf, says: titled }
const entrySession: Source = { name: "entry session", send: tab => openEntry(tab, 0), matches: path => path === ENTRY, says: titled }
// The records are asked for when a Session is entered, so they are only ever the older request of a pair here.
const records: Source = { name: "records session", send: () => {}, matches: path => path === STATISTICS, says: titled }

const pairs: Array<[Source, Source]> = [[journalSession, entrySession], [entrySession, journalSession], [records, journalSession], [records, entrySession]]
// One test per pair and completion order, so each is quick and a failure names its case.
for (const [older, newer] of pairs) {
  for (const completion of ["newer first", "older first"] as const) {
    const label = `${older.name} (older) against ${newer.name} (newer), ${completion}`
    test(`across routes the request sent last decides: ${label}`, async () => {
      await withSite(nativeInventory([H]), async (origin, site) => {
        for (let i = 0; i < 60; i++) site.record("ses_h", "reviewer")
        const control = gates(origin)
        if (older === records) control.hold(older.matches) // Asked on entering the Session: held from the start.
        const tab = await openTab(origin, control.intercept)
        await until("list", () => tab.dom.labels().length === 1)
        tab.open("Old")
        await until("session", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 50)
        if (older === records) await until("records in flight", () => control.held.length === 1)
        else { control.hold(older.matches); older.send(tab); await until("older in flight", () => control.held.length === 1) }
        control.hold(newer.matches)
        newer.send(tab)
        await until("newer in flight", () => control.held.length === 2)
        const [first, second] = control.held as [Held, Held]
        expect(first.n, label).toBeLessThan(second.n)
        const answers: Array<[Held, Source, string | null]> = [[first, older, "Old"], [second, newer, null]]
        for (const [request, source, title] of completion === "newer first" ? [answers[1]!, answers[0]!] : answers) await control.answer(request, source.says(title))
        // Only the request sent later decides: a null title, whichever completed last.
        expect(titleOf(tab.dom.links()[0]!), label).toBe(NO_TITLE)
        expect(titleOf(tab.dom.get("h-session")), label).toBe(NO_TITLE)
        expect(tab.dom.views(), label).toEqual(["session"])
      })
    })
  }
}

// ARS-025 section 2: the rail lists roots only, so a child has no rail row and a catalog page can never name it. A child is named by its family note in its parent's
// Timeline (section 3) and, while it is open, by its own heading. The older and the newer request below are therefore the child's own journal (sent when the reader
// opens it from the note, and left in flight when the reader goes back to the list) and the parent's Timeline read again (sent when the reader opens the parent anew):
// the pair that still names the same child at two different times.
test("a child's name follows the request sent last on its family note, whichever answer arrives last", async () => {
  const rows: NativeRow[] = [{ id: "ses_s", title: "Parent" }, { id: "ses_c", title: "Kid", parentID: "ses_s", created: Date.UTC(2026, 11, 9) }]
  for (const completion of ["newer first", "older first"] as const) {
    await withSite(nativeInventory(rows), async (origin, site) => {
      site.record("ses_s", "reviewer")
      site.record("ses_c", "coder")
      const control = gates(origin)
      const tab = await openTab(origin, control.intercept)
      await until("list", () => tab.dom.labels().length === 1)
      expect(tab.dom.labels()).toEqual(["Parent"])  // The child has no rail row.
      tab.open("Parent")
      await until("session", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 1 && tab.dom.visible("stats-body") && linksIn(tab, "children").length === 1)
      expect(titleOf(linksIn(tab, "children")[0]!)).toBe("Kid")
      control.hold(path => path === TIMELINE)
      linksIn(tab, "children")[0]!.click()       // The older request: the child's own journal, which names the child "Kid". It is in flight when the reader leaves.
      await until("older in flight", () => control.held.length === 1)
      tab.history.back()
      await until("the list", () => tab.dom.views()[0] === "list")
      tab.open("Parent")                         // The newer request: the parent's Timeline read again, whose note names the child with no title.
      await until("newer in flight", () => control.held.length === 2)
      const [older, newer] = control.held as [Held, Held]
      expect(older.n).toBeLessThan(newer.n)
      const untitled = (body: any) => ({ ...body, occurrences: body.occurrences.map((item: any) => item.occurrence === "note" ? { ...item, child: { ...item.child, title: null } } : item) })
      for (const [request, change] of completion === "newer first" ? [[newer, untitled], [older, undefined]] as const : [[older, undefined], [newer, untitled]] as const) await control.answer(request, change)
      // Only the request sent last decides, whichever completed last; the abandoned navigation did not bring "Kid" back, nor take the reader to the child.
      await until("the parent", () => tab.dom.views()[0] === "session" && titleOf(tab.dom.get("h-session")) === "Parent" && linksIn(tab, "children").length === 1)
      expect(titleOf(linksIn(tab, "children")[0]!), completion).toBe(NO_TITLE)
      expect(tab.dom.labels(), completion).toEqual(["Parent"])
    })
  }
})

// ARS-025 section 3 removes the `parent` key of a retained Timeline, so no journal answer names another root any more; the older observation of a rail Session is now
// its own journal answer (section 1: a retained Timeline observes every identity it carries, the viewed Session's included). A witnessed (O3) page's `parent` link, the
// only other place that names a parent, always carries a missing title (section 4.2); this case does not exercise that position.
test("a catalog page is a title observation of every Session it lists, ordered like any other request: a later page beats an older journal answer for the Session, and an older page loses to a later one", async () => {
  const rows: NativeRow[] = [{ id: "ses_k", title: "Kay" }, { id: "ses_h", title: "Old" }]
  for (const completion of ["newer first", "older first"] as const) {
    await withSite(nativeInventory(rows), async (origin, site) => {
      for (let i = 0; i < 60; i++) site.record("ses_k", "reviewer")
      site.record("ses_h", "coder")
      const [kay] = await handlesOf(origin) as [string, string]
      const control = gates(origin)
      const tab = await openTab(origin, control.intercept)
      await until("list", () => tab.dom.labels().length === 2)
      tab.open("Kay")
      await until("K", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 50 && tab.dom.visible("stats-body"))
      control.hold(moreOf)
      tab.click("more")                          // older: K's next page says K is "Kay, older"
      await until("older in flight", () => control.held.length === 1)
      control.hold(path => path === CATALOG)
      tab.click("project")                       // newer: the reader starts again, and the list names K with no title
      await until("newer in flight", () => control.held.length === 2)
      const [older, newer] = control.held as [Held, Held]
      const says = (request: Held) => request === older ? (body: any) => ({ ...body, session: { handle: kay, title: "Kay, older" } })
        : (body: any) => ({ ...body, rows: body.rows.map((row: any) => row.handle === kay ? { ...row, title: null } : row) })
      for (const request of completion === "newer first" ? [newer, older] : [older, newer]) await control.answer(request, says(request))
      await until("list", () => tab.dom.views()[0] === "list")
      // The list is the newest request: K has no title, and the older journal answer did not bring "Kay, older" back whichever arrived last. The other row is untouched.
      expect(tab.dom.labels(), completion).toEqual([NO_TITLE, "Old"])
    })
  }
})

test("every mounted name of a Session updates in place from another route, without navigation or a change of focus: rail, heading and named return", async () => {
  // The child is a family note of its parent (ARS-025 sections 2 and 3), not a rail row: the rail lists the parent alone.
  const rows: NativeRow[] = [{ id: "ses_s", title: "Parent" }, { id: "ses_h", title: "Old", parentID: "ses_s", created: Date.UTC(2026, 11, 9) }]
  const inventory = nativeInventory(rows)
  await withSite(inventory, async (origin, site) => {
    for (let i = 0; i < 60; i++) site.record("ses_h", "reviewer")
    site.record("ses_s", "coder")
    const control = gates(origin)
    const tab = await openTab(origin, control.intercept)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Parent")
    await until("parent journal", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 1 && tab.dom.visible("stats-body"))
    linksIn(tab, "children")[0]!.click()                       // Open the child from its parent: a destination with a named return that names the parent.
    await until("child journal", () => titleOf(tab.dom.get("h-session")) === "Old" && entriesOf(tab).length === 50 && tab.dom.visible("return"))
    const names = () => ({ rail: tab.dom.labels(), heading: titleOf(tab.dom.get("h-session")), back: titleOf(tab.dom.get("return")) })
    expect(names()).toEqual({ rail: ["Parent"], heading: "Old", back: "Parent" })
    expect(tab.dom.text("return")).toBe("Back to Session " + named("Parent"))
    const before = { index: tab.history.index, views: tab.dom.views(), entries: JSON.stringify(tab.history.entries) }
    tab.dom.get("more").focus()
    // The parent is renamed in OpenCode and the reader asks the rail to read again: every name of the parent changes in place.
    inventory.state.rows[0]!.title = "Parent, renamed"
    tab.click("rail-refresh")
    await until("renamed", () => tab.dom.labels()[0] === "Parent, renamed")
    expect(names()).toEqual({ rail: ["Parent, renamed"], heading: "Old", back: "Parent, renamed" })
    expect(tab.dom.text("return")).toBe("Back to Session " + named("Parent, renamed"))
    // No navigation, no new history entry and no stolen focus; and the history still names the parent by handle only, never by title.
    expect([tab.history.index, tab.dom.views()]).toEqual([before.index, before.views])
    expect(JSON.stringify(tab.history.entries)).not.toMatch(/Parent|renamed|Old/)
    // The rename really happens in OpenCode: Back and Forward bring the names from reads made now, not from what the history held.
    inventory.state.rows[0]!.title = "Parent, renamed again"
    tab.history.back()
    await until("parent again", () => titleOf(tab.dom.get("h-session")) === "Parent, renamed again")
    tab.history.forward()
    await until("child again", () => titleOf(tab.dom.get("h-session")) === "Old" && tab.dom.visible("return"))
    expect(tab.dom.text("return")).toBe("Back to Session " + named("Parent, renamed again"))
    expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
  })
})

test("a failed or malformed answer is neutral: no title is taken from it, and the names it could have changed stay as they were", async () => {
  // The child is a family note of the parent (ARS-025 sections 2 and 3): the rail lists the parent alone.
  const rows: NativeRow[] = [{ id: "ses_s", title: "Parent" }, { id: "ses_c", title: "Kid", parentID: "ses_s", created: Date.UTC(2026, 11, 9) }]
  // Each answer is about the Session on screen (the parent): recorded activity names no other Session. An answer that is not accepted is neutral, so the
  // title it carries (none) is not taken and the heading stays.
  const trials: Array<[string, (control: Gates, request: Held) => Promise<void>]> = [
    ["a network failure", (control, request) => control.fail(request)],
    ["a 500 that names the Session without a title", (control, request) => control.say(request, { session: { handle: JSON.parse(request.body).handle, title: null } }, 500)],
    ["an answer with an extra key that names the Session without a title", (control, request) => control.answer(request, body => ({ ...body, extra: true, session: { ...body.session, title: null } }))],
    ["an answer whose counts do not add up", (control, request) => control.answer(request, body => ({ ...body, session: { ...body.session, title: null }, tools: { ...body.tools, recorded: { ...body.tools.recorded, skill_loads: body.tools.recorded.skill_loads + 1 } } }))],
    ["an answer with a title that fails the checks", (control, request) => control.answer(request, body => ({ ...body, session: { ...body.session, title: "two\nlines" } }))],
  ]
  for (const [name, answer] of trials) {
    await withSite(nativeInventory(rows), async (origin, site) => {
      site.record("ses_s", "reviewer"); site.record("ses_c", "coder")
      const control = gates(origin)
      control.hold(path => path === STATISTICS)
      const tab = await openTab(origin, control.intercept)
      await until("list", () => tab.dom.labels().length === 1)
      tab.open("Parent")
      await until("journal", () => tab.dom.views()[0] === "session" && control.held.length === 1 && linksIn(tab, "children").length === 1)
      await answer(control, control.held[0]!)
      // The family note still names the child and the rail the parent; the failure is said where it belongs, and the journal is still usable.
      expect(titleOf(linksIn(tab, "children")[0]!), name).toBe("Kid")
      expect(tab.dom.labels(), name).toEqual(["Parent"])
      expect(titleOf(tab.dom.get("h-session")), name).toBe("Parent")
      expect(tab.dom.views(), name).toEqual(["session"])
    })
  }
})

test("an accepted answer from an abandoned navigation still applies to every name, and changes neither the view nor focus nor the return; an older one still does not", async () => {
  for (const finish of ["unavailable", "network failure"] as const) {
    await withSite(nativeInventory([H, { id: "ses_j", title: "Jay" }]), async (origin, site) => {
      for (let i = 0; i < 60; i++) site.record("ses_h", "reviewer")
      site.record("ses_j", "coder")
      const control = gates(origin)
      const tab = await openTab(origin, control.intercept)
      await until("list", () => tab.dom.labels().length === 2)
      tab.open("Old")
      await until("H", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 50 && tab.dom.visible("stats-body"))
      control.hold((path, body) => moreOf(path, body) || path === ENTRY)
      tab.click("more")                          // older: the next page of H
      openEntry(tab, 0)                          // newer: an entry of H
      await until("both in flight", () => control.held.length === 2)
      const [older, newer] = control.held as [Held, Held]
      control.hold(() => false)
      tab.open("Jay")                            // The reader moves to J before either completes.
      await until("J", () => titleOf(tab.dom.get("h-session")) === "Jay" && entriesOf(tab).length === 1)
      const place = { index: tab.history.index, focus: tab.dom.active, views: tab.dom.views(), rail: tab.dom.labels() }
      expect(place.rail).toEqual(["Old", "Jay"])
      if (finish === "unavailable") await control.say(newer, { status: "unavailable" }) // H's entry read ends: no title for H.
      else await control.fail(newer)
      // The rail's name of H follows the newer observation; J stays selected with focus and the way back unchanged.
      expect(tab.dom.labels(), finish).toEqual([finish === "unavailable" ? NO_TITLE : "Old", "Jay"])
      expect([tab.history.index, tab.dom.active, tab.dom.views()], finish).toEqual([place.index, place.focus, place.views])
      expect(titleOf(tab.dom.get("h-session")), finish).toBe("Jay")
      await control.answer(older, titled("Old, older"))   // Older than the answer above: it must not bring a name back.
      expect(tab.dom.labels(), finish).toEqual([finish === "unavailable" ? NO_TITLE : "Old, older", "Jay"])
      expect([tab.history.index, tab.dom.active], finish).toEqual([place.index, place.focus])
    })
  }
})

// A reply can be shaped like the wire and still not be the answer to the request that was sent (another Session's identity, the other scope, another
// entry). The page checks that once, against what the request asked for, BEFORE it takes a title from the reply, and whether or not the reader has since
// left the view. These replies are synthetic: they are made by changing the owner's real answer in the test, and nothing is sent anywhere.
// The Session a mismatch names is a third one, Kay, that the reader never opened, so no later read of its own could hide a title taken from the reply.
const mismatches: Array<[string, "entry" | "journal", (kay: string) => (body: any) => any]> = [
  ["an entry reply for another kind of entry", "entry", () => body => ({ ...titled(null)(body), entry: { ...body.entry, kind: "result" } })],
  ["an entry reply that names another Session", "entry", kay => body => ({ ...body, session: { handle: kay, title: "Evil" } })],
  ["a journal page that names another Session", "journal", kay => body => ({ ...body, session: { handle: kay, title: "Evil" } })],
  // (A later page of the other scope is not a mismatch: ARS-025 4.1 makes a witnessed page the answer for a retained chain, and it names no title. It has its own test.)
]
for (const [name, route, reply] of mismatches) {
  test(`a reply that is not the answer to its request is not observed, even after the reader has left: ${name}`, async () => {
    await withSite(nativeInventory([{ ...H }, { id: "ses_j", title: "Jay" }, { id: "ses_k", title: "Kay" }]), async (origin, site) => {
      for (let i = 0; i < 60; i++) site.record("ses_h", "reviewer")
      site.record("ses_j", "coder")
      const [, , kay] = await handlesOf(origin) as [string, string, string]
      const control = gates(origin)
      const tab = await openTab(origin, control.intercept)
      await until("list", () => tab.dom.labels().length === 3)
      tab.open("Old")
      await until("H", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 50 && tab.dom.visible("stats-body"))
      control.hold((path, body) => moreOf(path, body) || path === ENTRY)
      // The older request is a valid one and the newer one is the mismatched reply, so a title taken from the mismatch would also block the valid one.
      const sends = route === "entry" ? [() => tab.click("more"), () => openEntry(tab, 0)] : [() => openEntry(tab, 0), () => tab.click("more")]
      for (const send of sends) send()
      await until("both in flight", () => control.held.length === 2)
      const [older, newer] = control.held as [Held, Held]
      control.hold(() => false)
      tab.open("Jay")
      await until("J", () => titleOf(tab.dom.get("h-session")) === "Jay" && entriesOf(tab).length === 1)
      const place = { index: tab.history.index, views: tab.dom.views(), focus: tab.dom.active }
      await control.answer(newer, reply(kay))
      expect(tab.dom.labels(), name).toEqual(["Old", "Jay", "Kay"])   // nothing was taken from it: not H's, not Kay's
      expect([tab.history.index, tab.dom.views(), tab.dom.active], name).toEqual([place.index, place.views, place.focus])
      await control.answer(older, titled("Old, older"))                // the valid, older reply still applies
      expect(tab.dom.labels(), name).toEqual(["Old, older", "Jay", "Kay"])
      expect(tab.dom.all().join("\n"), name).not.toContain("Evil")
    })
  })
}

// A title can run to many lines, so a late name can move everything below it. The fake browser has no layout, so these model the reflow (everything
// but the heading and the rail moves down when the heading's title is long) and check that the page scrolls to keep the focused control, and the
// reading place, where the reader sees them. The measurements in a real browser are in tests/session-titles-browser/qualify.ts.
const LONG_TITLE = "Long title ".repeat(30)
const SHIFT = 1900
type Model = { /** How far everything but the heading and the rail moves down for a heading of this many characters. */ title: (length: number) => number
  /** How far the same things move once the records are painted. */ records?: number; /** Where a node starts, by id, before any shift. */ place?: Record<string, number> }
function modelReflow(tab: Tab, model: Model = { title: length => length > 100 ? SHIFT : 0 }) {
  const base = tab.dom.rect.bind(tab.dom)
  tab.dom.rect = node => {
    let owner: typeof node | undefined = node, fixed = false
    while (owner) { if (owner.id === "h-session" || owner.id === "rail") fixed = true; owner = owner.parent }
    const moved = fixed ? 0 : model.title(titleOf(tab.dom.get("h-session")).length) + (model.records && tab.dom.visible("stats-body") ? model.records : 0)
    const box = base(node), start = model.place?.[node.id] ?? 0
    return { top: box.top + start + moved, bottom: box.bottom + start + moved }
  }
  tab.dom.scrollTo = y => { tab.dom.scrollY = Math.max(0, y) }
}
for (const width of [1280, 320]) {
  test(`a late title keeps the focused control in the window, above the first entry (${width} px)`, async () => {
    const inventory = nativeInventory([{ ...H }]) // its own row: the test renames it
    await withSite(inventory, async (origin, site) => {
      for (let i = 0; i < 60; i++) site.record("ses_h", "reviewer")
      const control = gates(origin)
      control.hold(path => path === STATISTICS)
      const tab = await openTab(origin, control.intercept, width)
      await until("list", () => tab.dom.labels().length === 1)
      tab.open("Old")
      await until("held records", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 50 && control.held.length === 1)
      modelReflow(tab)
      const summary = tab.dom.get("stats-summary")
      summary.focus()
      const before = tab.dom.rect(summary).top
      expect([tab.dom.active, before]).toEqual([summary, 0])
      inventory.state.rows[0]!.title = LONG_TITLE            // renamed in OpenCode before the records are read
      await control.answer(control.held[0]!)
      expect(titleOf(tab.dom.get("h-session"))).toBe(LONG_TITLE)
      // Focus stays on the same control, in the window, where it was; the page scrolled by what the title added.
      const after = tab.dom.rect(summary)
      expect(tab.dom.active).toBe(summary)
      expect([after.top, after.bottom > 0 && after.top < tab.dom.viewportHeight, tab.dom.scrollY]).toEqual([before, true, SHIFT])
    })
  })
  test(`a late title keeps the focused entry and the reading place deep in a journal (${width} px)`, async () => {
    const inventory = nativeInventory([{ ...H }]) // its own row: the test renames it
    await withSite(inventory, async (origin, site) => {
      for (let i = 0; i < 60; i++) site.record("ses_h", "reviewer")
      const control = gates(origin)
      const tab = await openTab(origin, control.intercept, width)
      await until("list", () => tab.dom.labels().length === 1)
      tab.open("Old")
      await until("journal", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 50 && tab.dom.visible("stats-body"))
      modelReflow(tab)
      tab.dom.scrollTo(400 + 20 * 80)
      const button = withinNode(entriesOf(tab)[22]!, "button")!
      button.focus({ preventScroll: true })
      const topEntry = () => entriesOf(tab).findIndex(item => tab.dom.rect(item).bottom > 0)
      const before = { entry: topEntry(), focus: tab.dom.rect(button).top, scroll: tab.dom.scrollY }
      control.hold(path => path === ENTRY)
      button.click()
      await until("entry in flight", () => control.held.length === 1)
      inventory.state.rows[0]!.title = LONG_TITLE
      await control.answer(control.held[0]!)
      expect(titleOf(tab.dom.get("h-session"))).toBe(LONG_TITLE)
      const after = tab.dom.rect(button)
      expect(tab.dom.active).toBe(button)
      expect([topEntry(), after.top, after.bottom > 0 && after.top < tab.dom.viewportHeight, tab.dom.scrollY]).toEqual([before.entry, before.focus, true, before.scroll + SHIFT])
    })
  })
}

// What matters is where the control is when the WHOLE reply has been applied: the title can be only a few lines, still leave the control in the window, and
// then the records of the same reply (which the title does not control) push it out. A modest title therefore must hold the control exactly.
for (const width of [1280, 320]) {
  test(`a modest late title plus the records of the same reply leave the focused control in the window, no worse than without the rename (${width} px)`, async () => {
    const after = async (rename: string | null) => {
      const inventory = nativeInventory([{ ...H }])
      return withSite(inventory, async (origin, site) => {
        for (let i = 0; i < 60; i++) site.record("ses_h", "reviewer")
        const control = gates(origin)
        control.hold(path => path === STATISTICS)
        const tab = await openTab(origin, control.intercept, width)
        await until("list", () => tab.dom.labels().length === 1)
        tab.open("Old")
        await until("held records", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 50 && control.held.length === 1)
        // The control sits 100 px above the window's end; a six-character title adds 70 px, the records 31 px (the reported 320 px case).
        tab.dom.journalBase = 1100 // the first entry starts below the window, as at 320 px: no entry anchor, so the records do not hold the page themselves
        modelReflow(tab, { title: length => length > 5 ? 70 : 0, records: 31, place: { "stats-summary": 560 } })
        const summary = tab.dom.get("stats-summary")
        summary.focus()
        if (rename !== null) inventory.state.rows[0]!.title = rename
        await control.answer(control.held[0]!)
        await until("records painted", () => tab.dom.visible("stats-body"))
        const box = tab.dom.rect(summary)
        return { active: tab.dom.active === summary, top: box.top, visible: box.bottom > 0 && box.top < tab.dom.viewportHeight, scrollY: tab.dom.scrollY, heading: titleOf(tab.dom.get("h-session")) }
      })
    }
    const without = await after(null), renamed = await after("WWWWWW")
    expect(without).toEqual({ active: true, top: 560, visible: true, scrollY: 31, heading: "Old" })
    // The title moved everything by 70 and the records by 31, and the page scrolled by exactly what moved: the control the reader is on stays where it was
    // seen (560), whatever the reply added above it.
    expect(renamed).toEqual({ active: true, top: 560, visible: true, scrollY: 101, heading: "WWWWWW" })
  })
}

// At desktop widths the rail is sticky and scrolls on its own. A late long title in its first link pushes the focused second link down INSIDE the rail, so
// the rail is what must scroll, and the page's reading place must not move for it.
test("a late long title above the focused rail link scrolls the rail, not the page (1280 px)", async () => {
  const after = async (rename: string | null) => {
    const inventory = nativeInventory([{ ...H }, { id: "ses_j", title: "Jay" }])
    return withSite(inventory, async (origin, site) => {
      for (let i = 0; i < 60; i++) site.record("ses_h", "reviewer")
      const control = gates(origin)
      control.hold(path => path === STATISTICS)
      const tab = await openTab(origin, control.intercept, 1280)
      await until("list", () => tab.dom.labels().length === 2)
      tab.open("Old")
      await until("held records", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 50 && control.held.length === 1)
      const rail = tab.dom.get("rail"), link = tab.dom.links()[1]!
      ;(tab.dom.window as any).getComputedStyle = (node: { id: string }) => ({ overflowY: node.id === "rail" ? "auto" : "visible" })
      // The rail's links are laid out inside it: the first link grows with its title and the container is scrolled by rail.scrollTop. Everything else in the page
      // (heading, entries) moves with the main column's own shifts.
      const base = tab.dom.rect.bind(tab.dom)
      const grownTitle = () => titleOf(tab.dom.links()[0]!).length > 100
      tab.dom.rect = node => {
        if (node === link) { const top = 350 + (grownTitle() ? 834 : 0) - rail.scrollTop; return { top, bottom: top + 60 } }
        const moved = rail.contains(node) || node.id === "h-session" ? 0 : titleOf(tab.dom.get("h-session")).length > 100 ? SHIFT : 0
        const box = base(node)
        return { top: box.top + moved, bottom: box.bottom + moved }
      }
      tab.dom.scrollTo = y => { tab.dom.scrollY = Math.max(0, y) }
      link.focus()
      if (rename !== null) inventory.state.rows[0]!.title = rename
      await control.answer(control.held[0]!)
      await until("records painted", () => tab.dom.visible("stats-body"))
      const box = tab.dom.rect(link)
      return { active: tab.dom.active === link, top: box.top, visible: box.bottom > 0 && box.top < tab.dom.viewportHeight, railScroll: rail.scrollTop, pageScroll: tab.dom.scrollY }
    })
  }
  const without = await after(null), renamed = await after("W".repeat(512))
  expect(without).toEqual({ active: true, top: 350, visible: true, railScroll: 0, pageScroll: 0 })
  expect(renamed).toEqual({ active: true, top: 350, visible: true, railScroll: 834, pageScroll: 0 })
})

// The sticky rail starts below the masthead at the top of the page, and the masthead's height varies (larger text and spacing wrap it). A rail as tall as the
// window would end below the window's edge, and scrolling it could not reveal a focused row in its last stretch. So the page gives the rail the room the window
// actually has for it: its height less the part of the masthead still on screen, kept current as the window, the masthead and the scroll position change.
// The fake browser has no layout, so the test models where the shell starts; the real layout is measured by tests/session-titles-browser/qualify.ts.
test("the rail is given the room the window has for it as the masthead, the window and the scroll position change", async () => {
  await withSite(nativeInventory([{ ...H }]), async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    const room = () => tab.dom.document.documentElement.style.getPropertyValue("--rail-room")
    const shell = tab.dom.get("rail").parent!
    let masthead = 66
    const base = tab.dom.rect.bind(tab.dom)
    tab.dom.rect = node => node === shell ? { top: masthead - tab.dom.scrollY, bottom: 5000 } : base(node)
    const refit = (event: "resize" | "scroll") => { tab.dom.window.dispatch(event); return room() }
    const height = tab.dom.viewportHeight
    expect(refit("resize")).toBe(`${height - 66}px`)                  // the default masthead
    masthead = 169                                                     // it wraps and grows: the rail gives up that much more
    expect(refit("resize")).toBe(`${height - 169}px`)
    tab.dom.scrollY = 100                                              // the page scrolls: only the part of the masthead still on screen counts
    expect(refit("scroll")).toBe(`${height - 69}px`)
    tab.dom.scrollY = 400                                              // past the masthead the rail has the whole window (it is stuck at the top)
    expect(refit("scroll")).toBe(`${height}px`)
    masthead = 40; tab.dom.scrollY = 0                                 // a shorter masthead gives it back
    expect(refit("resize")).toBe(`${height - 40}px`)
    // A window narrower than the rail's breakpoint overrides the custom property (a rail that is not sticky has no limit), which the page's own style says.
    const style = /<style>([\s\S]*)<\/style>/.exec(tab.html)![1]!
    expect(/\.rail\{[^}]*max-height:var\(--rail-room/.test(style)).toBe(true)
    expect(/@media\(max-width:760px\)\{[\s\S]*\.rail\{[^}]*max-height:none/.test(style)).toBe(true)
  })
})

test("with the bound reached, the state with the lowest request number is dropped and a late, older answer cannot bring its name back (reduced bound)", async () => {
  const bound = (script: string) => { expect(script).toContain("const TITLE_BOUND = 2000"); return script.replace("const TITLE_BOUND = 2000", "const TITLE_BOUND = 2") }
  const rows: NativeRow[] = [{ id: "ses_a", title: "Alpha" }, { id: "ses_h", title: "Beta" }, { id: "ses_c", title: "Gamma" }]
  await withSite(nativeInventory(rows), async (origin, site) => {
    for (const id of ["ses_a", "ses_h"]) for (let i = 0; i < 60; i++) site.record(id, "reviewer")
    const [a, , c] = await handlesOf(origin) as [string, string, string]
    const control = gates(origin)
    const tab = await openTab(origin, control.intercept, 1280, bound)
    await until("list", () => tab.dom.labels().length === 3)
    // Three Sessions were named by one answer and two states fit: the third has none, so it shows no title (ARS-022 P3 "Bound").
    expect(tab.dom.labels()).toEqual(["Alpha", "Beta", NO_TITLE])
    tab.open("Beta")                                        // B's state is set by its own journal and records
    await until("B", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 50 && tab.dom.visible("stats-body"))
    control.hold(moreOf)
    tab.click("more")                                       // older: a page of B that stays in flight
    await until("older in flight", () => control.held.length === 1)
    const late = control.held[0]!
    control.hold(() => false)
    openEntry(tab, 0)                                       // B is named again, later than that request
    await until("entry read", () => tab.dom.visible("return") || entriesOf(tab).length > 0)
    await flush()
    tab.open("Alpha")                                       // A is named later still (its journal and records)
    await until("A", () => titleOf(tab.dom.get("h-session")) === "Alpha" && entriesOf(tab).length === 50 && tab.dom.visible("stats-body"))
    control.hold(moreOf)
    tab.click("more")
    await until("newer in flight", () => control.held.length === 2)
    // A's next page names C (as a child, in a family note of the ARS-025 wire, undated and last; a synthetic reply made from the owner's real page): the table is
    // full, so B (the lowest number) is dropped, and every name of B shows no title.
    await control.answer(control.held[1]!, body => ({ ...body, occurrences: [...body.occurrences, { occurrence: "note", dated: false, tied: false, attribution: null, created_at: null, child: { handle: c, title: "Gamma" } }] }))
    expect(tab.dom.labels()).toEqual(["Alpha", NO_TITLE, "Gamma"])
    expect(a).toMatch(/^[a-f0-9]{64}$/)
    // B's older answer cannot name it again: its number is not above the floor the drop raised.
    await control.answer(late, titled("Beta, late"))
    expect(tab.dom.labels()).toEqual(["Alpha", NO_TITLE, "Gamma"])
    // A later request can: B is named by its next read (its link is the second row; it has no title to find it by).
    tab.openRow(1)
    await until("B again", () => titleOf(tab.dom.get("h-session")) === "Beta" && tab.dom.visible("stats-body"))
    expect(tab.dom.labels()[1]).toBe("Beta")
  })
})

test("two Sessions with one title are two Sessions: both listed, both openable, told apart by position, each one's destination and return its own, and neither is 'This view changed'", async () => {
  // The two children are family notes of their parent (ARS-025 sections 2 and 3), created one after the other, after every fact; the rail lists the roots only. They share a
  // title and differ in what they recorded: the first one claim, the second a result and a concern.
  const rows: NativeRow[] = [{ id: "ses_p", title: "Fix cache" }, { id: "ses_1", title: "Run tests", parentID: "ses_p", created: Date.UTC(2026, 11, 9) },
    { id: "ses_2", title: "Run tests", parentID: "ses_p", created: Date.UTC(2026, 11, 9, 0, 0, 1) }, { id: "ses_x", title: "Session 1" }, { id: "ses_y", title: "Session 1" }]
  await withSite(nativeInventory(rows), async (origin, site) => {
    site.record("ses_p", "coder")
    site.record("ses_1", "coder", "claim")
    site.record("ses_2", "reviewer", "result")
    site.record("ses_2", "reviewer", "concern")
    const evidence = [["Concern", "Result"], ["Claim"]] // Newest first: the second child's note comes first, and its own journal lists its later concern before its result.
    const kindsOf = (tab: Tab) => entriesOf(tab).map(item => withinNode(item, "span", "kind")!.textContent)
    // The children's handles as the owner issued them, in the order of their notes, read outside the tab: the destination of each link must be exactly its own.
    const [parent] = await handlesOf(origin) as [string]
    const notes = (await (await fetch(`${origin}${TIMELINE}`, { method: "POST", headers: headers(origin), body: JSON.stringify({ handle: parent }) })).json() as any).occurrences.filter((item: any) => item.occurrence === "note")
    const children: string[] = notes.map((note: any) => note.child.handle)
    expect(children).toHaveLength(2)
    expect(new Set([parent, ...children]).size).toBe(3)
    const control = gates(origin)
    const tab = await openTab(origin, control.intercept)
    await until("list", () => tab.dom.labels().length === 3)
    // The retired label pattern means nothing now: "Session 1" is only a title, and two of them are two Sessions.
    expect(tab.dom.labels()).toEqual(["Fix cache", "Session 1", "Session 1"])
    expect(tab.dom.cues()).toEqual([1, 2, 3].map(row => `Sessions · row ${row} on this page`))
    tab.openRow(0)
    await until("parent", () => titleOf(tab.dom.get("h-session")) === "Fix cache" && tab.dom.visible("stats-body") && linksIn(tab, "children").length === 2)
    expect(linksIn(tab, "children").map(titleOf)).toEqual(["Run tests", "Run tests"])
    expect(linksIn(tab, "children").map(cueIn)).toEqual(["Open child Session · link 1", "Open child Session · link 2"])
    expect(tab.dom.get("stats").descendants().filter(node => node.tag === "a")).toEqual([]) // The records link to no Session.
    // Each of the two opens its own journal, with its own evidence, through its own handle, and its return names the parent and focuses the very link used, not its twin.
    for (const index of [0, 1]) {
      const link = linksIn(tab, "children")[index]!
      link.focus(); link.click()
      await until(`child ${index + 1}`, () => titleOf(tab.dom.get("h-session")) === "Run tests" && tab.dom.visible("return") && kindsOf(tab).length === evidence[index]!.length)
      expect(JSON.parse(tab.sent.filter(request => request.path === TIMELINE).at(-1)!.body).handle, `link ${index + 1}`).toBe(children[index]!)
      expect(kindsOf(tab), `link ${index + 1}`).toEqual(evidence[index]!)
      expect(tab.dom.views()).toEqual(["session"])
      expect(tab.dom.text("return"), `link ${index + 1}`).toBe("Back to Session " + named("Fix cache"))
      // A child has no rail row, and neither of the two roots that share the title "Session 1" (nor the parent) is taken for it: no row is current.
      expect(tab.dom.links().map(row => row.getAttribute("aria-current"))).toEqual([null, null, null])
      expect(tab.dom.cues()).toEqual([1, 2, 3].map(row => `Sessions · row ${row} on this page`))
      tab.click("return")
      await until(`back at the parent from ${index + 1}`, () => titleOf(tab.dom.get("h-session")) === "Fix cache" && linksIn(tab, "children").length === 2)
      expect(tab.dom.active, `link ${index + 1}`).toBe(linksIn(tab, "children")[index]!)
    }
  })
})

// ARS-025 section 1 and DS-004 "Session titles and lookalikes": the instance-only (O3) answer is an accepted missing-title observation for its Session and for every family link
// it includes (section 4.2: `parent` and `children`, titles always null), and it competes under P3 like any other: the request SENT last decides, whichever completes last.
// The O3 answer here is the explicit contract fixture of section 4.2 for a Session X, naming the real handles the owner issued for a root R (its parent link) and R's child C
// (its child link); the owner sends such links only for a Session outside this site's scope (section 12.5), so this is page evidence, not owner evidence. The competing answer is the
// real retained Timeline of R, which observes R (its Session) and C (its family note). Both requests are sent from the list, before either completes.
test("the missing titles of an instance-only answer's parent and child links compete with a retained answer by the request sent last, whichever completes last", async () => {
  const rows: NativeRow[] = [{ id: "ses_r", title: "Root" }, { id: "ses_c", title: "Kid", parentID: "ses_r", created: Date.UTC(2026, 11, 9) }, { id: "ses_x", title: "Ex" }]
  for (const sentLast of ["the instance-only answer", "the retained answer"] as const) {
    for (const completion of ["newer first", "older first"] as const) {
      await withSite(nativeInventory(rows), async (origin, site) => {
        for (const id of ["ses_r", "ses_c", "ses_x"]) site.record(id, "coder")
        const [root, ex] = await handlesOf(origin) as [string, string]
        const notes = (await (await fetch(`${origin}${TIMELINE}`, { method: "POST", headers: headers(origin), body: JSON.stringify({ handle: root }) })).json() as any).occurrences.filter((item: any) => item.occurrence === "note")
        expect(notes).toHaveLength(1)
        const kid: string = notes[0].child.handle
        const control = gates(origin)
        const tab = await openTab(origin, control.intercept)
        await until("list", () => tab.dom.labels().length === 2)
        expect(tab.dom.labels()).toEqual(["Root", "Ex"])
        control.outside.add(ex) // X is answered by the instance-only fixture below, so its recorded activity is the owner's subject-unavailable body too.
        control.hold(path => path === TIMELINE)
        for (const name of sentLast === "the instance-only answer" ? ["Root", "Ex"] : ["Ex", "Root"]) {
          tab.open(name)
          await until(`${name} in flight`, () => control.held.some(request => JSON.parse(request.body).handle === (name === "Ex" ? ex : root)))
        }
        const [older, newer] = control.held as [Held, Held]
        expect(older.n).toBeLessThan(newer.n)
        // X's own journal, as an instance-only answer: titles null for X, its parent link (R) and its child link (C); its facts are the owner's own, as the section 4.2 wire.
        const witnessed = (body: any) => ({ session: { handle: ex, title: null }, scope: "this-instance", tracking: false, parent: { handle: root, title: null }, children: [{ handle: kid, title: null }],
          facts: body.occurrences.filter((item: any) => item.occurrence === "fact").map((item: any) => ({ kind: item.fact.kind, recorded_at: item.fact.recorded_at, agent: item.fact.agent, attribution: null })), continuation: null })
        const change = (request: Held) => JSON.parse(request.body).handle === ex ? witnessed : undefined
        for (const request of completion === "newer first" ? [newer, older] : [older, newer]) await control.answer(request, change(request))
        const family = (tab: Tab) => linksIn(tab, "family").map(titleOf)
        const sentOrder = `${sentLast} sent last, ${completion}`
        if (sentLast === "the instance-only answer") {
          // X's O3 request is the newest: R, C and X have no title, on the rail, the heading and both family links, even though R's older answer named R and C.
          await until("X", () => tab.dom.views()[0] === "session" && linksIn(tab, "family").length === 2)
          expect(titleOf(tab.dom.get("h-session")), sentOrder).toBe(NO_TITLE)
          expect(family(tab), sentOrder).toEqual([NO_TITLE, NO_TITLE])
          expect(linksIn(tab, "family").map(cueIn), sentOrder).toEqual(["Open parent Session", "Open child Session · link 1"])
          expect(tab.dom.labels(), sentOrder).toEqual([NO_TITLE, NO_TITLE])
        } else {
          // R's retained request is the newest: R and C are named again, whichever answer came last; X's O3 answer, older than R's but newer than the list, left X unnamed.
          await until("R", () => tab.dom.views()[0] === "session" && titleOf(tab.dom.get("h-session")) === "Root" && linksIn(tab, "children").length === 1)
          expect(linksIn(tab, "children").map(titleOf), sentOrder).toEqual(["Kid"])
          expect(tab.dom.labels(), sentOrder).toEqual(["Root", NO_TITLE])
        }
      })
    }
  }
})

test("a title is only text: markup makes no element, bidirectional controls stay in their own isolate, the whole of a long title is shown, and the tab and history carry none", async () => {
  const markup = `<img src=x onerror=alert(1)> "quoted" & <b>bold</b>`
  const rlo = "left \u202eright\u202c \u2066mixed\u2069 end"
  const long = "€".repeat(512)
  // The child is a family note of its parent (ARS-025 sections 2 and 3), so the rail lists the three roots and the child's title is first shown on its note.
  const rows: NativeRow[] = [{ id: "ses_p", title: markup }, { id: "ses_h", title: rlo, parentID: "ses_p", created: Date.UTC(2026, 11, 9) }, { id: "ses_l", title: long }, { id: "ses_sp", title: "  Two  Spaces, Case " }]
  await withSite(nativeInventory(rows), async (origin, site) => {
    for (const id of ["ses_p", "ses_h"]) site.record(id, "coder")
    const control = gates(origin)
    const tab = await openTab(origin, control.intercept)
    await until("list", () => tab.dom.labels().length === 3)
    // Exact, whole, and nothing made from them.
    expect(tab.dom.labels()).toEqual([markup, long, "  Two  Spaces, Case "])
    expect(tab.dom.root.descendants().filter(node => ["img", "b", "script"].includes(node.tag))).toEqual([])
    const nameBoxes = tab.dom.links().map(link => nameIn(link)!)
    for (const box of nameBoxes) expect(box.children.map(child => child.tag)).toEqual(["span", "bdi"]) // The fixed words, then the title in its own isolate.
    expect(nameBoxes[0]!.children[0]!.textContent).toBe("OpenCode title: ")
    tab.openRow(0)
    await until("parent", () => tab.dom.views()[0] === "session" && tab.dom.visible("stats-body") && linksIn(tab, "children").length === 1)
    // The child's family note shows its title the same way: the fixed words, then the title in its own isolate.
    expect(titleOf(linksIn(tab, "children")[0]!)).toBe(rlo)
    expect(nameIn(linksIn(tab, "children")[0]!)!.children.map(child => child.tag)).toEqual(["span", "bdi"])
    expect(tab.dom.root.descendants().filter(node => ["img", "b", "script"].includes(node.tag))).toEqual([])
    linksIn(tab, "children")[0]!.click()
    await until("child", () => tab.dom.visible("return") && titleOf(tab.dom.get("h-session")) === rlo)
    // The return keeps the fixed words in order and the title apart, whatever the title's own direction controls say.
    const back = tab.dom.get("return")
    expect(back.children.map(child => child.className === "line" ? "title" : child.textContent)).toEqual(["Back to Session", " ", "title"])
    expect(back.children[2]!.children[0]!.children.map(child => child.tag)).toEqual(["span", "bdi"])
    expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
    // No title reached the history (state or address) or any request body the page sent.
    for (const title of [markup, rlo, long]) {
      expect(JSON.stringify(tab.history.entries)).not.toContain(JSON.stringify(title).slice(1, -1))
      for (const request of tab.sent) expect(request.body).not.toContain(title.slice(0, 24))
    }
    // Long titles wrap rather than clip: the served style says so and has no clamp or ellipsis.
    const style = /<style>([\s\S]*)<\/style>/.exec(tab.html)![1]!
    expect(style).toMatch(/\.name\{overflow-wrap:anywhere\}/)
    // ... and a title keeps its spaces exactly while it wraps (DS-004): every title is a bdi inside a name.
    expect(style).toMatch(/\.name bdi\{white-space:pre-wrap\}/)
    expect(style).not.toMatch(/ellipsis|line-clamp|text-overflow/)
  })
})
