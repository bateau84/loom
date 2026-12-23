import { test, expect } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { cueIn, entriesOf, hex, json, linksIn, nameIn, NO_TITLE, openTab, titleOf, until, withRailGroups, withSite, type Tab } from "./helpers/fake-browser.js"
import { SITE_STATUS } from "./helpers/route-site.js"

// The page against the shared ARS-025 bodies of tests/fixtures/ars025-family-timeline/ (see its README). Nothing here reads a live service: the
// listener serves only the page, and every /catalog answer is a fixture body or one built from one.

const ROOT = new URL("./fixtures/ars025-family-timeline/", import.meta.url)
// The rail fixtures are the earlier {handle, title} rows, kept byte for byte; every row of the wire now also names its group, so each is read with the one `unknown` group.
const load = (rel: string): any => withRailGroups(JSON.parse(readFileSync(new URL(rel, ROOT), "utf8")))
const files = (dir: string) => readdirSync(new URL(dir, ROOT)).filter(name => name.endsWith(".json")).sort()
const X = hex("1"), Y = hex("2"), C = hex("c"), D = hex("d"), E = hex("e")
const SELF = "Fix cache expiry"
const FAILURE = "Loom gave an unexpected answer (status "

type Request = { handle: string; continuation?: string }
type Answer = unknown
/** A page whose Timeline answers are made by `timeline` (request, and how many Timeline requests came before it); the rail is the first-page fixture. */
async function inPage<T>(timeline: (request: Request, before: number) => Answer, body: (tab: Tab, sent: Request[]) => Promise<T>,
  options: { rail?: string | ((read: number) => string); viewport?: number; hold?: (request: Request) => Promise<void> | undefined } = {}) {
  return withSite(undefined, async origin => {
    const sent: Request[] = []
    let rail = 0
    const tab = await openTab(origin, (path, text) => {
      if (path === "/catalog/sessions") return json(load(typeof options.rail === "function" ? options.rail(rail++) : options.rail ?? "rail/valid/first-page.json"))
      if (path === "/catalog/session/timeline") {
        const request = JSON.parse(text) as Request; sent.push(request)
        const answer = timeline(request, sent.length - 1), held = options.hold?.(request)
        return held ? held.then(() => json(answer)) : json(answer)
      }
      // ARS-026 section 4.1: a bound, available placement source, so an unavailable rail fixture shows the "available" row of the page's messages.
      if (path === "/dashboard/status") return json(JSON.parse(SITE_STATUS))
      return json({ status: "unavailable" })
    }, options.viewport, undefined, { bridge: false }) // The fixtures are the wire as it is: no restating of the earlier owner's bodies.
    return body(tab, sent)
  })
}
const openSelf = async (tab: Tab) => { await until("list", () => tab.dom.labels().length === 2); tab.open(SELF) }
/** The same answer for whatever Session is asked about (a child's own journal is a first page of its own). */
const forHandle = (body: any, handle: string, title: string | null = "Run tests") => body.session ? { ...body, session: { handle, title } } : body
/** What any Session but X answers: a short journal of its own (a child that named its parent or itself would not be a valid answer). */
const own = (handle: string, title: string | null = "Run tests") => forHandle(load("timeline/valid/retained-family-unavailable-last-page.json"), handle, title)
const kinds = (tab: Tab) => entriesOf(tab).map(item => item.descendants().find(node => node.className === "kind")?.textContent)
const groups = (tab: Tab) => tab.dom.get("journal").descendants().filter(node => node.tag === "h2").map(node => node.textContent)
const rows = (tab: Tab) => tab.dom.get("journal").descendants().filter(node => node.tag === "li" && node.parent?.className === "events")
const quals = (node: any) => node.descendants().filter((child: any) => child.className.split(" ")[0] === "qual").map((child: any) => child.textContent)
const failure = (tab: Tab) => tab.dom.views()[0] === "unavailable" && tab.dom.text("down-text").startsWith(FAILURE)

// --- The rail ---

for (const name of files("rail/valid")) {
  test(`rail fixture valid/${name} is accepted`, async () => {
    await inPage(() => ({ status: "unavailable" }), async tab => {
      if (name === "unavailable.json") { await until("the catalog is not available", () => tab.dom.views()[0] === "unavailable"); expect(tab.dom.text("down-text")).toContain("does not mean there are no Sessions") }
      else await until("a list", () => tab.dom.views()[0] === "list" && tab.dom.text("coverage") !== "")
    }, { rail: `rail/valid/${name}` })
  })
}
for (const name of files("rail/invalid")) {
  test(`rail fixture invalid/${name} is one plain failure, with no row`, async () => {
    await inPage(() => ({ status: "unavailable" }), async tab => {
      await until("failure", () => failure(tab))
      expect(tab.dom.labels()).toEqual([])
    }, { rail: `rail/invalid/${name}` })
  })
}

test("the rail lists the roots of the page in wire order with cues that number the rows, and says what the list is and is not", async () => {
  await inPage(() => ({ status: "unavailable" }), async tab => {
    await until("rows", () => tab.dom.labels().length === 2)
    expect(tab.dom.labels()).toEqual([SELF, NO_TITLE])
    expect(tab.dom.cues()).toEqual(["Sessions · row 1 on this page", "Sessions · row 2 on this page"])
    expect(tab.dom.text("coverage")).toBe("Showing 2 Sessions. More Sessions are available. This list is partial.")
    const text = tab.dom.all().join("\n")
    expect(text).toContain("Top-level")
    expect(text).toContain("This list may be incomplete. Refresh to check for changes.")
    expect(tab.dom.visible("rail-refresh")).toBe(true)
  })
})

test("a whole native page of 69 rows is kept, with cues numbered by the rows of the response", async () => {
  await inPage(() => ({ status: "unavailable" }), async tab => {
    await until("69 rows", () => tab.dom.labels().length === 69)
    expect(tab.dom.cues()[68]).toBe("Sessions · row 69 on this page")
    expect(tab.dom.labels().filter(label => label === NO_TITLE)).toHaveLength(10)
  }, { rail: "rail/valid/wide-page-69.json" })
})

test("only a confirmed empty list says there are no top-level Sessions; a scan that stopped early never does", async () => {
  await inPage(() => ({ status: "unavailable" }), async tab => {
    await until("empty", () => tab.dom.text("coverage") === "No top-level Sessions to show.")
    expect(tab.dom.labels()).toEqual([])
  }, { rail: "rail/valid/confirmed-empty.json" })
  await inPage(() => ({ status: "unavailable" }), async tab => {
    await until("coverage", () => tab.dom.text("coverage") !== "")
    expect(tab.dom.text("coverage")).not.toContain("No top-level Sessions")
    expect(tab.dom.text("coverage")).toContain("That does not mean this project has none")
    expect(tab.dom.labels()).toEqual([])
  }, { rail: "rail/valid/scan-incomplete.json" })
})

test("Refresh Sessions reads the first page again and replaces the rail pages and nothing else", async () => {
  let reads = 0
  await withSite(undefined, async origin => {
    const tab = await openTab(origin, (path, text) => {
      if (path === "/catalog/sessions") { reads++; return json(JSON.parse(text).continuation === undefined ? load(reads === 1 ? "rail/valid/first-page.json" : "rail/valid/later-page.json") : load("rail/valid/later-page.json")) }
      if (path === "/catalog/session/timeline") return json(load("timeline/valid/retained-tracking-first-page.json"))
      return json({ status: "unavailable" })
    })
    await openSelf(tab)
    await until("journal", () => entriesOf(tab).length === 4)
    tab.click("rail-refresh")
    await until("refreshed", () => tab.dom.labels().join() === "Docs")
    expect(JSON.parse(tab.sent.filter(request => request.path === "/catalog/sessions").at(-1)!.body)).toEqual({})
    expect(entriesOf(tab)).toHaveLength(4) // The Session being read is not re-read or cleared.
    expect(tab.dom.views()).toEqual(["session"])
  })
})

// --- Validation ---

const OPEN = ["retained-tracking-first-page", "retained-tracking-page-1", "retained-tracking-page-2", "retained-paired-skill", "retained-family-unavailable-first-page", "retained-family-unavailable-last-page",
  "o3-first-page", "o3-later-page", "o3-first-page-without-tracking", "o3-later-page-without-tracking"]
for (const name of files("timeline/valid").map(file => file.replace(/\.json$/, ""))) {
  test(`timeline fixture valid/${name} is accepted as a first page`, async () => {
    await inPage(request => forHandle(load(`timeline/valid/${name}.json`), request.handle, load(`timeline/valid/${name}.json`).session?.title ?? null), async tab => {
      await openSelf(tab)
      if (name === "status-changed") { await until("changed", () => tab.dom.visible("journal-changed")); expect(entriesOf(tab)).toEqual([]) }
      else if (name === "status-unavailable") { await until("unavailable", () => tab.dom.visible("journal-unavailable")); expect(entriesOf(tab)).toEqual([]) }
      else if (name === "status-interrupted") { await until("failure", () => failure(tab)); expect(entriesOf(tab)).toEqual([]) } // A first page is never interrupted.
      else { expect(OPEN).toContain(name); await until("rows", () => entriesOf(tab).length > 0 && tab.dom.views()[0] === "session") }
    })
  })
}
for (const name of files("timeline/invalid")) {
  test(`timeline fixture invalid/${name} is one plain failure that shows nothing`, async () => {
    await inPage(request => ({ ...load(`timeline/invalid/${name}`), ...(load(`timeline/invalid/${name}`).session ? { session: { ...load(`timeline/invalid/${name}`).session, handle: request.handle } } : {}) }), async tab => {
      await openSelf(tab)
      await until("failure", () => failure(tab))
      expect(entriesOf(tab)).toEqual([])
      expect(tab.dom.all().join("\n")).not.toMatch(/Cache fixed|Tests pass|Run tests|x{20}/)
    })
  })
}

// --- Rendering ---

test("a retained Timeline is one sequence of facts and Child Session notes, newest first, with a Time unknown group last", async () => {
  await inPage(request => forHandle(load("timeline/valid/retained-tracking-first-page.json"), request.handle, SELF), async tab => {
    await openSelf(tab)
    await until("rows", () => rows(tab).length === 6)
    expect(groups(tab)).toHaveLength(2)
    expect(groups(tab)[1]).toBe("Time unknown")
    expect(rows(tab).map(row => row.className)).toEqual(["", "note", "tie", "tie", "", "note"])
    expect(kinds(tab)).toEqual(["Tool finished", "Claim", "Claim", "Tool call · Dispatch started"]) // Notes are not entries.
    const quality = rows(tab).map(quals)
    expect(quality[0]).toContain("Session attribution: best effort")
    expect(quality[3]).toContain("Provisional · Session attribution not established")
    expect(quality[2]).toContain("Relative order unknown: another entry has the same recorded time.")
    // The notes: a dated one and an undated one, each only a family relationship.
    const notes = rows(tab).filter(row => row.className === "note")
    expect(notes.map(note => note.descendants().find(node => node.className === "kind")!.textContent)).toEqual(["Child Session created", "Child Session · placement unknown"])
    expect(notes.every(note => quals(note).includes("Family relationship only."))).toBe(true)
    expect(notes[1]!.descendants().some(node => node.tag === "time")).toBe(false) // An undated note shows no time.
    // The three child controls, in reading order (the dated note, the call's recipient, the undated note), with the cue number of their position.
    const controls = linksIn(tab, "children")
    expect(controls.map(titleOf)).toEqual(["Run tests", "Run tests", NO_TITLE])
    expect(controls.map(cueIn)).toEqual(["Open child Session · link 1", "Open child Session · link 2", "Open child Session · link 3"])
    // The reported recipient says what it is and what it is not.
    const text = rows(tab)[4]!.descendants().map(node => node.textContent).join(" ")
    expect(text).toContain("Reported recipient")
    expect(text).toContain("Best-effort match to the child reported at finish. Not proof of delivery or completion.")
    expect(text).toContain("Host outcome: completed")
    expect(tab.dom.visible("family-note")).toBe(false)
  })
})

test("without family navigation there is no Child Session control or note, the outcome stays, and no attribution is claimed", async () => {
  await inPage(request => forHandle(load("timeline/valid/retained-family-unavailable-first-page.json"), request.handle, SELF), async tab => {
    await openSelf(tab)
    await until("rows", () => rows(tab).length === 1)
    expect(tab.dom.visible("family-note")).toBe(true)
    expect(tab.dom.text("family-note")).toBe("Child Session navigation unavailable")
    expect(linksIn(tab, "children")).toEqual([])
    const text = rows(tab)[0]!.descendants().map(node => node.textContent).join(" ")
    expect(text).toContain("Host outcome: completed")
    expect(text).not.toContain("Reported recipient")
    expect(quals(rows(tab)[0]!).join()).not.toContain("attribution")
    expect(tab.dom.text("coverage-text")).not.toContain("Session attribution")
  })
})

test("tracking decides the coverage text once, for the whole chain", async () => {
  const texts: string[] = []
  for (const name of ["retained-tracking-first-page", "retained-family-unavailable-first-page"]) {
    await inPage(request => forHandle(load(`timeline/valid/${name}.json`), request.handle, SELF), async tab => {
      await openSelf(tab)
      await until("rows", () => rows(tab).length > 0)
      texts.push(tab.dom.text("coverage-text"))
    })
  }
  expect(texts[0]).not.toBe(texts[1])
  expect(texts[0]).toContain("Provisional records may belong to an earlier Session.")
  expect(texts[1]).not.toContain("Provisional records")
})

// --- Return to the exact occurrence ---

test("Back from a child returns to the exact control that opened it, read again from the first page", async () => {
  await inPage(request => request.handle === X ? forHandle(load("timeline/valid/retained-tracking-first-page.json"), X, SELF) : own(request.handle), async (tab, sent) => {
    await openSelf(tab)
    await until("rows", () => linksIn(tab, "children").length === 3)
    for (const index of [0, 1, 2]) {
      linksIn(tab, "children")[index]!.focus()
      linksIn(tab, "children")[index]!.click()
      await until("child", () => tab.dom.visible("return"))
      const asked = sent.length
      tab.click("return")
      await until("returned", () => tab.dom.views()[0] === "session" && linksIn(tab, "children").length === 3 && tab.dom.active === linksIn(tab, "children")[index])
      expect(sent.length).toBeGreaterThan(asked)
      expect(sent.at(-1)!.continuation).toBeUndefined() // A fresh first page.
    }
  })
})

test("two dispatches that reported the same child are two controls: Back returns to the one that was used, never its twin", async () => {
  const first = load("timeline/valid/retained-tracking-first-page.json")
  const start = first.occurrences[4]
  // Newest first: the twin call, recorded later, is the one shown first.
  const again = { ...start, fact: { ...start.fact, entry: "e9_" + "A".repeat(37), recorded_at: "2026-12-18T10:00:30.000Z" } }
  const body = { ...first, occurrences: [again, start] }
  await inPage(request => request.handle === X ? forHandle(body, X, SELF) : own(request.handle), async tab => {
    await openSelf(tab)
    await until("two controls", () => linksIn(tab, "children").length === 2)
    linksIn(tab, "children")[1]!.focus()
    linksIn(tab, "children")[1]!.click()
    await until("child", () => tab.dom.visible("return"))
    tab.click("return")
    await until("returned", () => tab.dom.views()[0] === "session" && linksIn(tab, "children").length === 2)
    expect(tab.dom.active).toBe(linksIn(tab, "children")[1]!)
    expect(tab.dom.active).not.toBe(linksIn(tab, "children")[0]!)
  })
})

test("a control on a later page is reached again by reading on until it is found", async () => {
  await inPage(request => request.handle !== X ? own(request.handle)
    : forHandle(request.continuation === undefined ? load("timeline/valid/retained-tracking-page-1.json") : load("timeline/valid/retained-tracking-page-2.json"), X, SELF), async (tab, sent) => {
    await openSelf(tab)
    await until("page 1", () => rows(tab).length === 4)
    tab.click("more")
    await until("page 2", () => linksIn(tab, "children").length === 3)
    linksIn(tab, "children")[1]!.focus() // the dispatch's recipient, which is on the older page 2
    linksIn(tab, "children")[1]!.click()
    await until("child", () => tab.dom.visible("return"))
    sent.length = 0
    tab.click("return")
    await until("returned", () => tab.dom.views()[0] === "session" && linksIn(tab, "children").length === 3 && tab.dom.active === linksIn(tab, "children")[1])
    expect(sent.map(request => request.continuation)).toEqual([undefined, "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"])
  })
})

test("a return whose control is no longer there says so and lands on a control of the same entry, else the Timeline: never a neighbouring child", async () => {
  const full = load("timeline/valid/retained-tracking-first-page.json")
  let stage = 0 // 0: everything; 1: only the claims and the dispatch (the notes are gone); 2: the dispatch's recipient is no longer reported
  const without = (occurrence: any) => ({ ...occurrence, fact: { ...occurrence.fact, dispatch: { outcome: occurrence.fact.dispatch.outcome, reported_recipient: null } } })
  // Newest first: the two tied claims, then the dispatch start, which sits third once the notes and the finish are gone.
  const answers = [full.occurrences, full.occurrences.slice(2, 5), [...full.occurrences.slice(2, 4), without(full.occurrences[4])]]
  await inPage(request => request.handle !== X ? own(request.handle) : forHandle({ ...full, occurrences: answers[stage] }, X, SELF), async tab => {
    await openSelf(tab)
    await until("controls", () => linksIn(tab, "children").length === 3)
    linksIn(tab, "children")[2]!.focus() // the undated note for e
    linksIn(tab, "children")[2]!.click()
    await until("child", () => tab.dom.visible("return"))
    stage = 1 // While the reader was away, both notes were gone. A note has no entry, so nothing of it survives: the recipient's link is a neighbour, not a substitute.
    tab.click("return")
    await until("returned", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 3)
    expect(tab.dom.text("announce")).toContain("This view changed")
    expect(linksIn(tab, "children")).toHaveLength(1)
    expect(tab.dom.active).toBe(tab.dom.get("h-timeline"))
    expect(tab.dom.active).not.toBe(linksIn(tab, "children")[0]!)
  })
  // The dispatch's own control is the one used, and its call is still there but no longer reports that recipient: focus goes to that same entry's control.
  await inPage(request => request.handle !== X ? own(request.handle) : forHandle({ ...full, occurrences: answers[stage] }, X, SELF), async tab => {
    stage = 0
    await openSelf(tab)
    await until("controls", () => linksIn(tab, "children").length === 3)
    linksIn(tab, "children")[1]!.focus() // the dispatch's recipient control
    linksIn(tab, "children")[1]!.click()
    await until("child", () => tab.dom.visible("return"))
    stage = 2
    tab.click("return")
    await until("returned", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 3)
    expect(tab.dom.text("announce")).toContain("This view changed")
    expect(linksIn(tab, "children")).toEqual([])
    expect(tab.dom.active!.id).toBe("eb-2") // The disclosure of the same entry, now the third.
    expect(rows(tab)[2]!.contains(tab.dom.active!)).toBe(true)
  })
})

test("History keeps handles, the view and a return key, never a count or a title", async () => {
  await inPage(request => request.handle === X ? forHandle(load("timeline/valid/retained-tracking-first-page.json"), X, SELF) : own(request.handle), async tab => {
    await openSelf(tab)
    await until("controls", () => linksIn(tab, "children").length === 3)
    linksIn(tab, "children")[1]!.click() // the dispatch's recipient: the second control, after the dated note
    await until("child", () => tab.dom.visible("return"))
    const departed = tab.history.entries[tab.history.index - 1] as Record<string, any>
    expect(departed.reached).toBeUndefined()
    expect(departed.through).toMatch(/^(?:f:[A-Za-z0-9_-]{40,256}|n:[0-9a-f]{64}|t:\d{4}[0-9T:.\-]+Z)?$/)
    expect(departed.rk).toEqual({ parent: X, control: "recipient", entry: "e1_" + "A".repeat(37), child: C, outcome: "completed", attribution: "best-effort", hint: 4 })
    expect(JSON.stringify(tab.history.entries)).not.toMatch(/Fix cache expiry|Run tests/)
  })
})

/** A held read: the answer to a Timeline request waits until `release`. */
const gate = () => { let release!: () => void; const wait = new Promise<void>(resolve => { release = resolve }); return { wait, release } }

for (const input of ["keydown", "wheel", "touchstart", "pointerdown", "mousedown"]) {
  for (const viewport of [1280, 320]) {
    test(`${input} while a return is still reading ends it: nothing is focused or scrolled afterwards, and a surviving focus stays (${viewport} px)`, async () => {
      let held: ReturnType<typeof gate> | undefined
      await inPage(request => request.handle === X ? forHandle(load("timeline/valid/retained-tracking-first-page.json"), X, SELF) : own(request.handle), async tab => {
        await openSelf(tab)
        await until("controls", () => linksIn(tab, "children").length === 3)
        linksIn(tab, "children")[1]!.click()
        await until("child", () => tab.dom.visible("return"))
        held = gate()
        tab.click("return")
        await until("held in the list", () => tab.dom.views()[0] === "list")
        // The reader acts: the key, wheel, touch or pointer, and moves focus to the Session list's first control (a group starts closed, so that is its button).
        tab.dom.window.dispatch(input, {})
        const own0 = tab.dom.groupButtons()[0]!
        own0.focus()
        const place = tab.dom.scrollY
        held.release()
        await until("returned", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 4)
        expect(tab.dom.active).not.toBe(linksIn(tab, "children")[1])
        expect(tab.dom.scrollY).toBe(place)
        // Focus is a control the reader can see: still the list button where the list stays (wide), else the first entry shown, or the heading.
        expect(tab.dom.rendered(tab.dom.active!)).toBe(true)
        if (viewport === 1280) expect(tab.dom.active).toBe(own0)
        else expect([...rows(tab), tab.dom.get("h-session")]).toContain(tab.dom.active!)
      }, { viewport, hold: request => request.handle === X && held ? held.wait : undefined })
    })
  }
}

test("an interrupted reread of the parent keeps the rows and offers an exact Retry; the search resumes and finds the control", async () => {
  let interrupt = false
  await inPage((request, before) => request.handle !== X ? own(request.handle)
    : request.continuation === undefined ? forHandle(load("timeline/valid/retained-tracking-page-1.json"), X, SELF)
    : interrupt ? load("timeline/valid/status-interrupted.json") : forHandle(load("timeline/valid/retained-tracking-page-2.json"), X, SELF), async (tab, sent) => {
    await openSelf(tab)
    await until("page 1", () => rows(tab).length === 4)
    tab.click("more")
    await until("page 2", () => linksIn(tab, "children").length === 3)
    linksIn(tab, "children")[1]!.focus() // the dispatch's recipient, on the older second page
    linksIn(tab, "children")[1]!.click()
    await until("child", () => tab.dom.visible("return"))
    interrupt = true
    sent.length = 0
    tab.click("return")
    await until("the notice", () => tab.dom.views()[0] === "session" && tab.dom.visible("timeline-notice"))
    // Not a catalog failure: the Session is on screen with what was read, and says what happened.
    expect(tab.dom.views()).toEqual(["session"])
    expect(tab.dom.visible("view-unavailable")).toBe(false)
    expect(rows(tab)).toHaveLength(4)
    expect(tab.dom.text("timeline-notice-text")).toBe("Loading older activity was interrupted. The activity already shown is unchanged.")
    expect(tab.dom.text("timeline-notice-action")).toBe("Retry")
    expect(tab.dom.visible("more")).toBe(true)
    interrupt = false
    tab.click("timeline-notice-action")
    await until("resumed", () => rows(tab).length === 6 && linksIn(tab, "children").length === 3 && tab.dom.active === linksIn(tab, "children")[1])
    const asked = sent.map(request => request.continuation)
    expect(asked).toEqual([undefined, "a2".repeat(32), "a2".repeat(32)]) // The same continuation, asked again.
    expect(tab.dom.visible("timeline-notice")).toBe(false)
  })
})

test("a root that is gone from the rail on return says the view changed and focuses Refresh Sessions, never a neighbour", async () => {
  await inPage(request => forHandle(load("timeline/valid/retained-tracking-first-page.json"), request.handle, SELF), async tab => {
    await until("list", () => tab.dom.labels().length === 2)
    tab.open(SELF)
    await until("journal", () => entriesOf(tab).length === 4)
    tab.click("back") // The list the reader came from no longer holds this Session.
    await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels().join() === "Docs")
    expect(tab.dom.active).toBe(tab.dom.get("rail-refresh"))
    expect(tab.dom.text("announce")).toContain("This view changed")
  }, { rail: read => read === 0 ? "rail/valid/first-page.json" : "rail/valid/later-page.json" })
})

test("a return to a Session whose history is no longer available says the view changed and focuses Back to Sessions", async () => {
  let gone = false
  await inPage(request => request.handle !== X ? own(request.handle) : gone ? load("timeline/valid/status-unavailable.json") : forHandle(load("timeline/valid/retained-tracking-first-page.json"), X, SELF), async tab => {
    await openSelf(tab)
    await until("controls", () => linksIn(tab, "children").length === 3)
    linksIn(tab, "children")[0]!.click()
    await until("child", () => tab.dom.visible("return"))
    gone = true
    tab.click("return")
    await until("returned", () => tab.dom.visible("journal-unavailable"))
    expect(tab.dom.active).toBe(tab.dom.get("back"))
    expect(tab.dom.text("announce")).toContain("This view changed")
  })
})

test("the named return sits above the Session heading, through view switches", async () => {
  await inPage(request => request.handle === X ? forHandle(load("timeline/valid/retained-tracking-first-page.json"), X, SELF) : own(request.handle), async tab => {
    await openSelf(tab)
    await until("controls", () => linksIn(tab, "children").length === 3)
    linksIn(tab, "children")[0]!.click()
    await until("child", () => tab.dom.visible("return"))
    const view = tab.dom.get("view-session").descendants()
    expect(view.indexOf(tab.dom.get("return"))).toBeGreaterThanOrEqual(0)
    expect(view.indexOf(tab.dom.get("return"))).toBeLessThan(view.indexOf(tab.dom.get("h-session")))
    expect(view.indexOf(tab.dom.get("return"))).toBeLessThan(view.indexOf(tab.dom.get("journal")))
  })
})

// --- Instance-only family links (DS-004 "Instance-only family navigation (O3)", ARS-025 section 6) ---

const o3 = (handle: string, parent: string | null, children: string[]) => ({ ...load("timeline/valid/o3-first-page.json"), session: { handle, title: null },
  parent: parent ? { handle: parent, title: null } : null, children: children.map(child => ({ handle: child, title: null })), continuation: null })
const familyOf = (tab: Tab) => linksIn(tab, "family").map(link => link.textContent)

test("a witnessed Timeline lists its family links once, after the loaded entries and their paging control, parent first, with no header grid", async () => {
  await inPage(request => request.handle === X ? o3(X, Y, [C, D]) : request.handle === Y ? o3(Y, null, [X]) : o3(request.handle, X, []), async (tab, sent) => {
    await openSelf(tab)
    await until("links", () => linksIn(tab, "family").length === 3)
    expect(familyOf(tab).map(text => /Open (?:parent|child) Session(?: · link \d)?/.exec(text)![0])).toEqual(["Open parent Session", "Open child Session · link 1", "Open child Session · link 2"])
    expect(tab.dom.text("h-family")).toBe("Family links · time unknown")
    expect(tab.dom.text("family")).toContain("Family relationship only. These links don't identify a dispatch.")
    // After the entries and the paging control, inside the Timeline, and nowhere else.
    const pane = tab.dom.get("timeline-pane").descendants()
    expect(pane.indexOf(tab.dom.get("journal"))).toBeLessThan(pane.indexOf(tab.dom.get("more")))
    expect(pane.indexOf(tab.dom.get("more"))).toBeLessThan(pane.indexOf(tab.dom.get("family")))
    expect(tab.html).not.toMatch(/id="(?:parent-row|children-row)"/)
    expect(linksIn(tab, "children")).toEqual([]) // No retained note or reported recipient is made of them.
    // Following a child and coming back asks for a fresh first page and focuses the very control used.
    const second = linksIn(tab, "family")[2]!
    second.focus(); second.click()
    await until("child", () => tab.dom.visible("return") && titleOf(tab.dom.get("h-session")) !== SELF)
    const departed = tab.history.entries[tab.history.index - 1] as Record<string, any>
    expect(departed.rk).toEqual({ origin: X, control: "witness", direction: "child", target: D, hint: 1 })
    sent.length = 0
    tab.click("return")
    await until("returned", () => tab.dom.views()[0] === "session" && linksIn(tab, "family").length === 3 && tab.dom.active === linksIn(tab, "family")[2])
    expect(sent.map(request => request.continuation)).toEqual([undefined])
  })
})

test("a witness parent link is not offered where the named return already goes to that parent, and a lost witness control never focuses a neighbouring child", async () => {
  let children = [C, D]
  await inPage(request => request.handle === X ? o3(X, null, children) : o3(request.handle, X, []), async tab => {
    await openSelf(tab)
    await until("links", () => linksIn(tab, "family").length === 2)
    linksIn(tab, "family")[0]!.click()
    await until("child", () => tab.dom.visible("return"))
    // The child's own parent is the Session the reader came from: that is the named return, so no second link to it.
    expect(linksIn(tab, "family")).toEqual([])
    expect(tab.dom.visible("family")).toBe(false)
    children = [D] // While the reader was away the control they used went.
    tab.click("return")
    await until("returned", () => tab.dom.views()[0] === "session" && linksIn(tab, "family").length === 1)
    expect(tab.dom.text("announce")).toContain("This view changed")
    expect(tab.dom.active).toBe(tab.dom.get("h-timeline"))
    expect(tab.dom.active).not.toBe(linksIn(tab, "family")[0]!)
  })
})

test("a retained chain answered by a witnessed body on a continuation says its family links need a fresh read and offers Reload Timeline", async () => {
  await inPage((request, before) => request.continuation === undefined ? (request.handle === X && before > 1 ? o3(X, Y, [C]) : forHandle(load("timeline/valid/retained-tracking-page-1.json"), X, SELF))
    : { ...load("timeline/valid/o3-first-page.json"), session: { handle: X, title: null } }, async (tab, sent) => {
    await openSelf(tab)
    await until("page 1", () => rows(tab).length === 4)
    tab.click("more")
    await until("replaced", () => rows(tab).length === 2)
    expect(linksIn(tab, "family")).toEqual([]) // No links on a continuation, and that is not "no children".
    expect(tab.dom.visible("family")).toBe(false)
    expect(tab.dom.text("timeline-notice-action")).toBe("Reload Timeline")
    expect(tab.dom.active).toBe(tab.dom.get("timeline-notice-action"))
    tab.click("timeline-notice-action")
    await until("links", () => linksIn(tab, "family").length === 2)
    expect(sent.at(-1)!.continuation).toBeUndefined()
    expect(tab.dom.active).toBe(tab.dom.get("h-timeline"))
  })
})

// --- Later pages ---

const chain = (later: (n: number) => Answer) => (request: Request, before: number): Answer =>
  request.continuation === undefined ? forHandle(load("timeline/valid/retained-tracking-page-1.json"), request.handle, SELF) : later(before)

test("a later retained page is appended, with focus on its first new occurrence", async () => {
  await inPage(chain(() => forHandle(load("timeline/valid/retained-tracking-page-2.json"), X, SELF)), async (tab, sent) => {
    await openSelf(tab)
    await until("page 1", () => rows(tab).length === 4 && tab.dom.visible("more"))
    tab.click("more")
    await until("page 2", () => rows(tab).length === 6)
    expect(sent.at(-1)).toEqual({ handle: X, continuation: "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2" })
    expect(tab.dom.visible("more")).toBe(false)
    expect(tab.dom.active).toBe(rows(tab)[4]!) // the first new row: the dispatch start, whose finish is a row of its own
    expect(groups(tab).at(-1)).toBe("Time unknown")
  })
})

test("an interrupted later page keeps the rows and offers Retry for the same continuation", async () => {
  let tries = 0
  await inPage(chain(() => ++tries === 1 ? load("timeline/valid/status-interrupted.json") : forHandle(load("timeline/valid/retained-tracking-page-2.json"), X, SELF)), async (tab, sent) => {
    await openSelf(tab)
    await until("page 1", () => rows(tab).length === 4)
    tab.click("more")
    await until("notice", () => tab.dom.visible("timeline-notice"))
    expect(rows(tab)).toHaveLength(4)
    expect(tab.dom.text("timeline-notice-text")).toBe("Loading older activity was interrupted. The activity already shown is unchanged.")
    expect(tab.dom.text("timeline-notice-action")).toBe("Retry")
    expect(tab.dom.active?.id).toBe("timeline-notice-action")
    tab.click("timeline-notice-action")
    await until("page 2", () => rows(tab).length === 6)
    expect(sent.slice(-2).map(request => request.continuation)).toEqual(["a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2", "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2"])
    expect(tab.dom.visible("timeline-notice")).toBe(false)
  })
})

test("a changed later page clears the chain; Reload reads a first page", async () => {
  let asked = 0
  await inPage((request, before) => request.continuation === undefined ? forHandle(load("timeline/valid/retained-tracking-page-1.json"), X, SELF) : (asked = before, load("timeline/valid/status-changed.json")), async (tab, sent) => {
    await openSelf(tab)
    await until("page 1", () => rows(tab).length === 4)
    tab.click("more")
    await until("notice", () => tab.dom.visible("timeline-notice"))
    expect(rows(tab)).toEqual([])
    expect(tab.dom.text("timeline-notice-text")).toBe("This view changed. Reload the current version.")
    expect(tab.dom.text("timeline-notice-action")).toBe("Reload")
    expect(tab.dom.visible("journal-changed")).toBe(false) // The Timeline's own notice, not the page-level one.
    tab.click("timeline-notice-action")
    await until("fresh", () => rows(tab).length === 4 && !tab.dom.visible("timeline-notice"))
    expect(asked).toBeGreaterThan(0)
    expect(sent.at(-1)!.continuation).toBeUndefined()
  })
})

test("an unavailable later page clears the chain and says history is not available", async () => {
  await inPage(chain(() => load("timeline/valid/status-unavailable.json")), async tab => {
    await openSelf(tab)
    await until("page 1", () => rows(tab).length === 4)
    tab.click("more")
    await until("unavailable", () => tab.dom.visible("journal-unavailable"))
    expect(rows(tab)).toEqual([])
    expect(tab.dom.visible("more")).toBe(false)
  })
})

test("a page that does not continue the chain is the changed notice, never a splice", async () => {
  const earlier = load("timeline/valid/retained-tracking-page-1.json").occurrences[0]
  // Newest first, a page that continues the chain is older than what is shown; this one is newer than every row of page 1.
  const earlierBash = { ...earlier, paired_entry: null, recorded_skill: null,
    fact: { ...earlier.fact, entry: "e7_" + "A".repeat(37), recorded_at: "2026-12-18T11:00:00.000Z", dispatch: null, tool: "bash" } }
  delete earlierBash.requested_subagent
  const staleTime = { ...load("timeline/valid/retained-tracking-page-2.json"), occurrences: [earlierBash] }
  for (const [name, answer] of [
    ["another family mode", forHandle(load("timeline/valid/retained-family-unavailable-last-page.json"), X, SELF)],
    ["a repeated entry", forHandle(load("timeline/valid/retained-tracking-first-page.json"), X, SELF)],
    ["a page newer than what is shown", forHandle(staleTime, X, SELF)],
  ] as const) {
    await inPage(chain(() => answer), async tab => {
      await openSelf(tab)
      await until("page 1", () => rows(tab).length === 4)
      tab.click("more")
      await until("notice: " + name, () => tab.dom.visible("timeline-notice"))
      expect(rows(tab), name).toEqual([])
      expect(tab.dom.text("timeline-notice-action"), name).toBe("Reload")
    })
  }
})

test("a witnessed body on a retained later page replaces the chain, and witnessed pages then append", async () => {
  await inPage((request, before) => request.continuation === undefined ? forHandle(load("timeline/valid/retained-tracking-page-1.json"), X, SELF)
    : request.continuation === "a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2" ? { ...load("timeline/valid/o3-first-page.json"), session: { handle: X, title: null } }
    : { ...load("timeline/valid/o3-later-page.json"), session: { handle: X, title: null } }, async (tab, sent) => {
    await openSelf(tab)
    await until("page 1", () => rows(tab).length === 4)
    tab.click("more")
    await until("replaced", () => rows(tab).length === 2 && tab.dom.visible("more"))
    expect(kinds(tab)).toEqual(["Tool started", "Claim"]) // The witnessed row carries no dispatch.
    expect(linksIn(tab, "children")).toEqual([]) // A witnessed Timeline has no family.
    expect(tab.dom.visible("scope-note")).toBe(true)
    expect(quals(rows(tab)[0]!)).toContain("Session attribution: best effort")
    expect(quals(rows(tab)[1]!)).toContain("Provisional · Session attribution not established")
    tab.click("more")
    await until("appended", () => rows(tab).length === 3)
    expect(sent.at(-1)).toEqual({ handle: X, continuation: "b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1" })
    expect(tab.dom.visible("more")).toBe(false)
  })
})

test("a witnessed chain whose later page is changed is the changed notice, and Reload gives the first page again", async () => {
  await inPage((request, before) => request.continuation === undefined ? { ...load("timeline/valid/o3-first-page.json"), session: { handle: X, title: null } } : load("timeline/valid/status-changed.json"), async (tab, sent) => {
    await openSelf(tab)
    await until("page 1", () => rows(tab).length === 2)
    tab.click("more")
    await until("notice", () => tab.dom.visible("timeline-notice"))
    expect(rows(tab)).toEqual([])
    tab.click("timeline-notice-action")
    await until("fresh", () => rows(tab).length === 2)
    expect(sent.at(-1)!.continuation).toBeUndefined()
  })
})

test("a changed first page is the changed view with the way back, and nothing is offered to reload", async () => {
  await inPage(() => load("timeline/valid/status-changed.json"), async tab => {
    await openSelf(tab)
    await until("changed", () => tab.dom.visible("journal-changed"))
    expect(tab.dom.visible("back")).toBe(true)
    expect(tab.dom.visible("timeline-notice")).toBe(false)
    expect(tab.dom.visible("more")).toBe(false)
  })
})

// --- Titles ---

test("a witnessed body names no title: the Session shows none, whatever the rail said", async () => {
  await inPage(request => ({ ...load("timeline/valid/o3-first-page-without-tracking.json"), session: { handle: request.handle, title: null } }), async tab => {
    await openSelf(tab)
    await until("rows", () => rows(tab).length === 2)
    expect(tab.dom.labels()).toEqual([NO_TITLE, NO_TITLE])
    expect(titleOf(tab.dom.get("h-session"))).toBe(NO_TITLE)
  })
})

test("a child that the answer does not title shows no title, and one it titles is shown whole and only as text", async () => {
  const body = load("timeline/valid/retained-tracking-first-page.json")
  body.occurrences[1].child.title = `<img src=x onerror=alert(1)> & "d"`
  await inPage(request => forHandle(body, request.handle, SELF), async tab => {
    await openSelf(tab)
    await until("controls", () => linksIn(tab, "children").length === 3)
    expect(linksIn(tab, "children").map(titleOf)).toEqual([`<img src=x onerror=alert(1)> & "d"`, "Run tests", NO_TITLE])
    expect(tab.dom.root.descendants().some(node => node.tag === "img")).toBe(false)
  })
})

// --- Layout contract that the fake browser can state: the Chrome proof measures it ---

test("every Child Session control is a native link with a 44px target and no positive tab stop", async () => {
  await inPage(request => forHandle(load("timeline/valid/retained-tracking-first-page.json"), request.handle, SELF), async tab => {
    await openSelf(tab)
    await until("controls", () => linksIn(tab, "children").length === 3)
    for (const control of linksIn(tab, "children")) {
      expect(control.tag).toBe("a")
      expect(control.getAttribute("href")).toBe("/")
      expect(control.getAttribute("tabindex")).toBeNull()
    }
    expect(/\.child a\{[^}]*min-height:44px/.test(tab.html)).toBe(true)
  })
})

// --- Return rules of ARS-025 section 6 at 7e32cb6 ---

const WITNESS = "b1".repeat(32), RETAINED = "a2".repeat(32)
/** An O3 first page that has a next page and links, and its later page. */
const o3Paged = (handle: string, parent: string | null, children: string[]) => ({ ...o3(handle, parent, children), continuation: WITNESS })
const o3Later = (handle: string) => ({ ...load("timeline/valid/o3-later-page.json"), session: { handle, title: null } })

test("a witness control is looked for in the fresh first page only: no later page is read for it", async () => {
  await inPage(request => request.handle === X ? (request.continuation === undefined ? o3Paged(X, Y, [C, D]) : o3Later(X)) : o3(request.handle, X, []), async (tab, sent) => {
    await openSelf(tab)
    await until("links", () => linksIn(tab, "family").length === 3)
    tab.click("more")
    await until("page 2", () => rows(tab).length === 3)
    linksIn(tab, "family")[2]!.focus(); linksIn(tab, "family")[2]!.click()
    await until("child", () => tab.dom.visible("return"))
    sent.length = 0
    tab.click("return")
    await until("returned", () => tab.dom.views()[0] === "session" && linksIn(tab, "family").length === 3 && tab.dom.active === linksIn(tab, "family")[2])
    expect(sent.map(request => request.continuation)).toEqual([undefined]) // the fresh first page, never the continuation
    expect(rows(tab)).toHaveLength(2) // what the fresh first page holds, not the depth the reader had
  })
})

test("an origin that now answers in the other scope ends the search at its first page: no control of the key's source is in it and no later page is read", async () => {
  // A witness control, and the origin now answers retained (with a next page that must not be asked for).
  let retained = false
  await inPage(request => request.handle !== X ? o3(request.handle, X, []) : retained ? forHandle(load("timeline/valid/retained-tracking-page-1.json"), X, SELF) : o3(X, Y, [C, D]), async (tab, sent) => {
    await openSelf(tab)
    await until("links", () => linksIn(tab, "family").length === 3)
    linksIn(tab, "family")[1]!.click()
    await until("child", () => tab.dom.visible("return"))
    retained = true; sent.length = 0
    tab.click("return")
    await until("returned", () => tab.dom.views()[0] === "session" && rows(tab).length === 4)
    expect(sent.map(request => request.continuation)).toEqual([undefined])
    expect(tab.dom.text("announce")).toContain("This view changed")
    expect(tab.dom.active).toBe(tab.dom.get("h-timeline"))
    expect(linksIn(tab, "children").includes(tab.dom.active!)).toBe(false) // no retained control stands in for the witness one
    expect(tab.dom.visible("more")).toBe(true) // usable: its own next page is still the reader's to ask for
  })
  // A retained control, and the origin now answers O3 (which has links and a next page that must not be asked for).
  let witnessed = false
  await inPage(request => request.handle !== X ? own(request.handle) : witnessed ? o3Paged(X, Y, [C, D]) : forHandle(load("timeline/valid/retained-tracking-first-page.json"), X, SELF), async (tab, sent) => {
    await openSelf(tab)
    await until("controls", () => linksIn(tab, "children").length === 3)
    linksIn(tab, "children")[1]!.click()
    await until("child", () => tab.dom.visible("return"))
    witnessed = true; sent.length = 0
    tab.click("return")
    await until("returned", () => tab.dom.views()[0] === "session" && rows(tab).length === 2)
    expect(sent.map(request => request.continuation)).toEqual([undefined])
    expect(tab.dom.text("announce")).toContain("This view changed")
    expect(tab.dom.active).toBe(tab.dom.get("h-timeline"))
    expect(linksIn(tab, "family")).toHaveLength(3) // its own links are there to use, and none of them was focused as a substitute
    expect(linksIn(tab, "family").includes(tab.dom.active!)).toBe(false)
    expect(tab.dom.text("h-session")).toContain("Title unavailable") // an O3 body is a missing-title observation
  })
})

test("a fallback that switches scope during the search is a usable fresh witnessed chain with the title observed, and offers a fresh first read, never links of its own making", async () => {
  let witnessed = false, reloaded = false
  await inPage((request, before) => request.handle !== X ? own(request.handle)
    : request.continuation === undefined ? (witnessed && reloaded ? o3(X, Y, [C]) : forHandle(load("timeline/valid/retained-tracking-page-1.json"), X, SELF))
    : witnessed ? { ...load("timeline/valid/o3-first-page.json"), session: { handle: X, title: null } } : forHandle(load("timeline/valid/retained-tracking-page-2.json"), X, SELF), async (tab, sent) => {
    await openSelf(tab)
    await until("page 1", () => rows(tab).length === 4)
    tab.click("more")
    await until("page 2", () => linksIn(tab, "children").length === 3)
    expect(tab.dom.text("h-session")).toContain(SELF)
    linksIn(tab, "children")[1]!.focus(); linksIn(tab, "children")[1]!.click()
    await until("child", () => tab.dom.visible("return"))
    witnessed = true; sent.length = 0
    tab.click("return")
    await until("returned", () => tab.dom.views()[0] === "session" && rows(tab).length === 2)
    expect(sent.map(request => request.continuation)).toEqual([undefined, RETAINED])
    expect(tab.dom.text("announce")).toContain("This view changed")
    expect(tab.dom.text("h-session")).toContain("Title unavailable") // the old title is gone with the observation, not left beside a chain that does not name it
    expect(tab.dom.text("h-session")).not.toContain(SELF)
    expect(tab.dom.active).toBe(tab.dom.get("h-timeline"))
    expect(linksIn(tab, "children")).toEqual([])
    expect(linksIn(tab, "family")).toEqual([]) // a continuation's answer has none, and none are made up
    expect(tab.dom.text("timeline-notice-action")).toBe("Reload Timeline")
    // It is usable: Reload Timeline reads a first page and the links come.
    reloaded = true
    tab.click("timeline-notice-action")
    await until("links", () => linksIn(tab, "family").length === 2)
    expect(tab.dom.active).toBe(tab.dom.get("h-timeline"))
  })
})

test("history holds no title, time or count, and a witnessed chain's depth is kept in the tab only", async () => {
  const all = (tab: Tab) => JSON.stringify(tab.history.entries)
  await inPage(request => request.handle === X ? (request.continuation === undefined ? o3Paged(X, Y, [C, D]) : o3Later(X)) : o3(request.handle, X, []), async (tab, sent) => {
    await openSelf(tab)
    await until("links", () => linksIn(tab, "family").length === 3)
    tab.click("more")
    await until("page 2", () => rows(tab).length === 3)
    linksIn(tab, "family")[1]!.click()
    await until("child", () => tab.dom.visible("return"))
    expect(all(tab)).not.toMatch(/"loaded"|"reached"|T\d\d:\d\d|\d{4}-\d\d-\d\dT|Fix cache expiry|Run tests/)
    expect(JSON.stringify(tab.history.entries[tab.history.index - 1])).toMatch(/"through":""/) // a witnessed row has no handle to name
    // A return reads the first page only. A plain Back and Forward to the same chain reads it to the depth this tab remembers.
    sent.length = 0
    tab.history.back()
    await until("returned", () => tab.dom.views()[0] === "session" && linksIn(tab, "family").length === 3 && rows(tab).length === 2)
    expect(sent.map(request => request.continuation)).toEqual([undefined])
    tab.click("more")
    await until("page 2 again", () => rows(tab).length === 3)
    tab.history.back()
    await until("list", () => tab.dom.views()[0] === "list")
    sent.length = 0
    tab.history.forward()
    await until("restored", () => tab.dom.views()[0] === "session" && rows(tab).length === 3)
    expect(sent.filter(request => request.handle === X).map(request => request.continuation)).toEqual([undefined, WITNESS])
    expect(all(tab)).not.toMatch(/"loaded"|"reached"|\d{4}-\d\d-\d\dT|Fix cache expiry|Run tests/)
  })
})

test("after Back shows a shorter chain, that is the boundary the entry has: Back to the list and Forward again is not the changed view", async () => {
  let shorter = false
  const page2 = () => { const body = forHandle(load("timeline/valid/retained-tracking-page-2.json"), X, SELF); return shorter ? { ...body, occurrences: body.occurrences.slice(0, 1) } : body }
  await inPage(request => request.handle !== X ? own(request.handle) : forHandle(request.continuation === undefined ? load("timeline/valid/retained-tracking-page-1.json") : page2() && page2(), X, SELF), async (tab, sent) => {
    await openSelf(tab)
    await until("page 1", () => rows(tab).length === 4)
    tab.click("more")
    await until("all", () => rows(tab).length === 6 && linksIn(tab, "children").length === 3)
    linksIn(tab, "children")[1]!.focus(); linksIn(tab, "children")[1]!.click()
    await until("child", () => tab.dom.visible("return"))
    shorter = true // the last note went while the reader was away
    tab.click("return")
    await until("returned", () => tab.dom.views()[0] === "session" && rows(tab).length === 5)
    expect(tab.dom.active).toBe(linksIn(tab, "children")[1]!)
    // Back to the list and Forward to this entry again: unchanged, it reads to the end it now has.
    tab.history.back()
    await until("list", () => tab.dom.views()[0] === "list")
    tab.history.forward()
    await until("forward", () => tab.dom.views()[0] === "session" || tab.dom.views()[0] === "changed")
    await until("settled", () => rows(tab).length === 5 || tab.dom.views()[0] === "changed")
    expect(tab.dom.views()).toEqual(["session"])
    expect(rows(tab)).toHaveLength(5)
  })
})

test("reader input while Reload Timeline is reading ends its delayed focus and scroll; with none, focus goes to the Timeline heading", async () => {
  for (const input of [undefined, "keydown", "wheel"] as const) {
    let held: ReturnType<typeof gate> | undefined
    let reloads = 0
    await inPage(request => request.continuation === undefined ? (request.handle === X && reloads > 0 ? o3(X, Y, [C]) : forHandle(load("timeline/valid/retained-tracking-page-1.json"), X, SELF))
      : { ...load("timeline/valid/o3-first-page.json"), session: { handle: X, title: null } }, async tab => {
      await openSelf(tab)
      await until("page 1", () => rows(tab).length === 4)
      tab.click("more")
      await until("notice", () => tab.dom.text("timeline-notice-action") === "Reload Timeline")
      reloads = 1
      held = gate()
      tab.click("timeline-notice-action")
      expect(tab.dom.active).toBe(tab.dom.get("timeline-notice-action")) // focus stays on the button while it reads
      if (input) { tab.dom.window.dispatch(input, {}); tab.dom.links()[0]!.focus() }
      const place = tab.dom.scrollY
      held.release()
      await until("links", () => linksIn(tab, "family").length === 2)
      if (input) { expect(tab.dom.active).not.toBe(tab.dom.get("h-timeline")); expect(tab.dom.scrollY).toBe(place) }
      else expect(tab.dom.active).toBe(tab.dom.get("h-timeline"))
    }, { hold: request => request.continuation === undefined && held && reloads > 0 ? held.wait : undefined })
  }
})

test("reader input while Show later activity is reading ends the delayed move to Reload Timeline", async () => {
  let held: ReturnType<typeof gate> | undefined
  await inPage(request => request.continuation === undefined ? forHandle(load("timeline/valid/retained-tracking-page-1.json"), X, SELF)
    : { ...load("timeline/valid/o3-first-page.json"), session: { handle: X, title: null } }, async tab => {
    await openSelf(tab)
    await until("page 1", () => rows(tab).length === 4)
    held = gate()
    tab.click("more")
    tab.dom.window.dispatch("keydown", {})
    tab.dom.links()[0]!.focus()
    held.release()
    await until("notice", () => tab.dom.text("timeline-notice-action") === "Reload Timeline")
    expect(tab.dom.active).not.toBe(tab.dom.get("timeline-notice-action"))
    expect(tab.dom.active).not.toBe(tab.dom.get("h-timeline"))
  }, { hold: request => request.continuation !== undefined && held ? held.wait : undefined })
})
