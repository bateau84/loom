import { expect, test } from "bun:test"
import { cueIn, hex, json, openTab, titleOf, until, withSite, type Tab } from "./helpers/fake-browser.js"
import { SITE_STATUS } from "./helpers/route-site.js"

// The roots rail of ARS-025 section 2 (ARD-022 milestone 1) and DS-004 "Directory disclosures", "Root order and refresh" and "First milestone", on the real page script and the real
// listener (which serves only the page). Every /catalog answer is a body built here in the closed wire; `bridge: false`, so nothing is restated and the strict decoder is what is
// exercised. The fake browser models focus, visibility by the page's own stylesheet and history; the real-browser proof is `tests/rail-groups-browser/qualify.ts`.

const FAILURE = "Loom gave an unexpected answer (status "
const NOT_HERE_BODY = { status: "history-unavailable", reason: "not-verified-here" }
const NOT_HERE_TEXT = "The OpenCode instance serving this site can list this Session, but it can’t verify which Loom records belong to it. Choose another Session."
const TOKENS = { a: hex("a"), b: hex("b"), c: hex("c"), d: hex("d") }
const dir = (key: keyof typeof TOKENS) => ({ kind: "directory", token: TOKENS[key] })
const UNKNOWN = { kind: "unknown" }
type Group = typeof UNKNOWN | ReturnType<typeof dir>
const row = (n: number, group: Group, title: string | null = `Session ${n}`) => ({ handle: hex(String(n)), title, group })
const rail = (rows: unknown[], extra: Record<string, unknown> = {}) => ({ status: "ok", rows, continuation: null, coverage: "end-reached", empty: false, ...extra })
const CONT = hex("f")

type Answers = { rail?: (request: { continuation?: string }, read: number) => unknown; timeline?: (handle: string) => unknown; actions?: (handle: string) => unknown }
/** A page whose rail, Timeline and Actions answers are `answers`, with every request recorded. */
async function inPage<T>(answers: Answers, body: (tab: Tab, sent: Array<{ path: string; text: string }>) => Promise<T>, viewport = 1280) {
  return withSite(undefined, async origin => {
    const sent: Array<{ path: string; text: string }> = []
    let reads = 0
    const tab = await openTab(origin, (path, text) => {
      sent.push({ path, text })
      if (path === "/catalog/sessions") return json(answers.rail!(JSON.parse(text), reads++))
      if (path === "/catalog/session/timeline") return json(answers.timeline ? answers.timeline(JSON.parse(text).handle) : { status: "unavailable" })
      if (path === "/catalog/session/actions") return json(answers.actions ? answers.actions(JSON.parse(text).handle) : { status: "unavailable" })
      if (path === "/dashboard/status") return json(JSON.parse(SITE_STATUS))
      return json({ status: "unavailable" })
    }, viewport, undefined, { bridge: false })
    return body(tab, sent)
  })
}
/** A short retained Timeline of the Session asked about. */
const timelineOf = (handle: string, title: string | null) => ({ session: { handle, title }, scope: "retained", tracking: false, family: "links",
  occurrences: [{ occurrence: "fact", dated: true, tied: false, attribution: null, fact: { kind: "claim", recorded_at: "2026-12-18T10:00:00.000Z", agent: "reviewer", entry: "e1_".padEnd(40, "A"), excerpt: "Reviewed", truncated: false } }], continuation: null })

/** The sections on screen: the group's name (with its cue), whether its button says it is open, and the titles of its links, in order. */
const sectionsOf = (tab: Tab) => {
  const nodes = tab.dom.get("sessions").children
  const out: Array<{ name: string; expanded: string | null; rendered: boolean; titles: string[]; cues: string[] }> = []
  for (let i = 0; i + 1 < nodes.length; i += 2) {
    const button = nodes[i]!.descendants().find(node => node.tag === "button")!
    const links = nodes[i + 1]!.descendants().filter(node => node.tag === "a")
    out.push({ name: button.textContent, expanded: button.getAttribute("aria-expanded"), rendered: tab.dom.rendered(nodes[i + 1]), titles: links.map(titleOf), cues: links.map(cueIn) })
  }
  return out
}
const buttons = (tab: Tab) => tab.dom.groupButtons()
const ready = (tab: Tab, count: number) => until("rows", () => tab.dom.labels().length === count)
const failed = (tab: Tab) => tab.dom.views()[0] === "unavailable" && tab.dom.text("down-text").startsWith(FAILURE)

// --- The strict decoder ---

const GOOD = row(1, dir("a"))
const BAD: Array<[string, unknown]> = [
  ["a row without a group (the earlier wire)", { handle: GOOD.handle, title: GOOD.title }],
  ["a group before the title", { handle: GOOD.handle, group: GOOD.group, title: GOOD.title }],
  ["an extra key in the row", { ...GOOD, project: "proj_x" }],
  ["a null group", { ...GOOD, group: null }],
  ["a group that is a string", { ...GOOD, group: "directory" }],
  ["a directory without a token", { ...GOOD, group: { kind: "directory" } }],
  ["an unknown group with a token", { ...GOOD, group: { kind: "unknown", token: TOKENS.a } }],
  ["a token before the kind", { ...GOOD, group: { token: TOKENS.a, kind: "directory" } }],
  ["an extra key in a group", { ...GOOD, group: { kind: "directory", token: TOKENS.a, path: "/work" } }],
  ["another kind", { ...GOOD, group: { kind: "project", token: TOKENS.a } }],
  ["an uppercase token", { ...GOOD, group: { kind: "directory", token: TOKENS.a.toUpperCase() } }],
  ["a 63-character token", { ...GOOD, group: { kind: "directory", token: TOKENS.a.slice(1) } }],
  ["a token that is not text", { ...GOOD, group: { kind: "directory", token: 7 } }],
  ["a handle that is not 64 hexadecimal characters", { ...GOOD, handle: "abc" }],
]
for (const [name, bad] of BAD) {
  test(`the rail refuses ${name} as one plain unexpected answer, with nothing shown and no group made`, async () => {
    await inPage({ rail: () => rail([row(2, UNKNOWN), bad]) }, async tab => {
      await until("failure", () => failed(tab))
      expect(tab.dom.labels()).toEqual([])
      expect(buttons(tab)).toEqual([])
    })
  })
}

test("a handle repeated in one answer is skipped only when it names the same group as its first row; otherwise the answer contradicts itself", async () => {
  await inPage({ rail: () => rail([row(1, dir("a")), row(2, dir("b")), row(1, dir("a"))]) }, async tab => {
    await ready(tab, 2)
    expect(sectionsOf(tab).map(section => section.titles)).toEqual([["Session 1"], ["Session 2"]])
  })
  await inPage({ rail: () => rail([row(1, dir("a")), row(1, dir("b"))]) }, async tab => {
    await until("failure", () => failed(tab))
    expect(tab.dom.labels()).toEqual([])
  })
  await inPage({ rail: () => rail([row(1, dir("a")), row(1, UNKNOWN)]) }, async tab => { await until("failure", () => failed(tab)) })
})

// --- Sections, numbers and disclosure ---

test("one section per group in order of first appearance, rows in wire order inside it, each closed on a fresh visit, with neutral numbers and cues in grouped reading order", async () => {
  // A1, B1, A2: A [A1, A2], B [B1] (DS-004 "Root order and refresh").
  await inPage({ rail: () => rail([row(1, dir("a"), "A one"), row(2, dir("b"), "B one"), row(3, dir("a"), "A two")]) }, async tab => {
    await ready(tab, 3)
    expect(sectionsOf(tab)).toEqual([
      { name: "Working directory 1", expanded: "false", rendered: false, titles: ["A one", "A two"], cues: ["Sessions · row 1 on this page", "Sessions · row 2 on this page"] },
      { name: "Working directory 2", expanded: "false", rendered: false, titles: ["B one"], cues: ["Sessions · row 3 on this page"] },
    ])
    // The cue counts the grouped order, so opening a group renumbers nothing.
    buttons(tab)[1]!.click()
    expect(sectionsOf(tab).map(section => section.cues)).toEqual([["Sessions · row 1 on this page", "Sessions · row 2 on this page"], ["Sessions · row 3 on this page"]])
    expect(tab.dom.text("coverage")).toBe("Showing 3 Sessions. Loom read the list to its end, but Sessions can change while it runs.")
  })
})

test("every unknown row of a response forms one Unknown working directory section, at the place of the first, and takes no number", async () => {
  await inPage({ rail: () => rail([row(1, UNKNOWN, "U one"), row(2, dir("a"), "A one"), row(3, UNKNOWN, "U two"), row(4, dir("b"), "B one")]) }, async tab => {
    await ready(tab, 4)
    expect(sectionsOf(tab).map(section => [section.name, section.titles])).toEqual([
      ["Unknown working directory", ["U one", "U two"]], ["Working directory 1", ["A one"]], ["Working directory 2", ["B one"]]])
  })
})

test("a group button toggles only its own group and keeps focus; each group is operated independently, by click and by keyboard activation", async () => {
  await inPage({ rail: () => rail([row(1, dir("a")), row(2, dir("b"))]) }, async tab => {
    await ready(tab, 2)
    const [first, second] = buttons(tab) as [any, any]
    expect(first.getAttribute("aria-controls")).toBe("rail-group-1")
    expect(second.getAttribute("aria-controls")).toBe("rail-group-2")
    first.focus(); first.click()
    expect(tab.dom.active).toBe(first)
    expect(sectionsOf(tab).map(section => [section.expanded, section.rendered])).toEqual([["true", true], ["false", false]])
    second.focus(); second.click()
    expect(sectionsOf(tab).map(section => section.expanded)).toEqual(["true", "true"]) // opening the second keeps the first open
    first.click()
    expect(sectionsOf(tab).map(section => [section.expanded, section.rendered])).toEqual([["false", false], ["true", true]])
    expect(first.getAttribute("type")).toBe("button")
    // The chevron adds no spoken label: the name is the words, the number and, only while it applies, the cue.
    expect(first.textContent).toBe("Working directory 1")
  })
})

test("no token reaches the page: not the text, an attribute or id, the history state, nor anything the page sent", async () => {
  await inPage({ rail: (request, read) => read === 0 ? rail([row(1, dir("a")), row(2, dir("b"))], { continuation: CONT, coverage: "more-available" }) : rail([row(3, dir("c"))]),
    timeline: handle => timelineOf(handle, "T") }, async (tab, sent) => {
    await ready(tab, 2)
    buttons(tab)[0]!.click()
    tab.open("Session 1")
    await until("session", () => tab.dom.views()[0] === "session")
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list")
    tab.click("next")
    await until("page two", () => tab.dom.labels().join() === "Session 3")
    tab.click("rail-refresh")
    await until("refreshed", () => tab.dom.text("rail-status") === "Sessions refreshed.")
    const everything = [tab.dom.all().join("\n"), JSON.stringify(tab.history.entries), sent.map(request => request.text).join("\n"), tab.dom.title, JSON.stringify([...tab.dom.byId.keys()])].join("\n")
    for (const token of Object.values(TOKENS)) expect(everything).not.toContain(token)
    // The only addresses the page uses are the closed routes, and it never writes an address.
    expect([...new Set(sent.map(request => request.path))].sort()).toEqual(["/catalog/session/actions", "/catalog/session/statistics", "/catalog/session/timeline", "/catalog/sessions", "/dashboard/status"])
    for (const attribute of tab.dom.root.descendants().flatMap(node => [...node.attributes.entries()])) expect(attribute.join("=")).not.toMatch(/[0-9a-f]{64}/)
  })
})

// --- Continuity within a visit ---

test("a group keeps its number and its open state across Refresh Sessions and page turns; a new group gets the next number; a new visit starts empty", async () => {
  const pages = [
    rail([row(1, dir("a")), row(2, dir("b"))], { continuation: CONT, coverage: "more-available" }),   // first read
    rail([row(2, dir("b")), row(3, dir("c")), row(1, dir("a"))], { continuation: CONT, coverage: "more-available" }),   // Refresh Sessions: another order, a new group
    rail([row(4, dir("d")), row(5, dir("a"))]),   // a later page
  ]
  await inPage({ rail: (request, read) => request.continuation === undefined ? pages[read === 0 ? 0 : 1] : pages[2] }, async tab => {
    await ready(tab, 2)
    expect(sectionsOf(tab).map(section => section.name)).toEqual(["Working directory 1", "Working directory 2"])
    buttons(tab)[0]!.click()                                   // A open
    tab.click("rail-refresh")
    await until("refreshed", () => tab.dom.text("rail-status") === "Sessions refreshed.")
    // B first on the page, but A is still 1, B still 2, and C is the next number; only A, which the reader opened, is open.
    expect(sectionsOf(tab).map(section => [section.name, section.expanded, section.titles])).toEqual([
      ["Working directory 2", "false", ["Session 2"]], ["Working directory 3", "false", ["Session 3"]], ["Working directory 1", "true", ["Session 1"]]])
    tab.click("next")
    await until("page two", () => tab.dom.labels().join() === ["Session 4", "Session 5"].join())
    expect(sectionsOf(tab).map(section => [section.name, section.expanded])).toEqual([["Working directory 4", "false"], ["Working directory 1", "true"]])
    // Nothing is merged across responses: this page shows only its own rows.
    expect(tab.dom.labels()).toEqual(["Session 4", "Session 5"])
  })
  // A reload or a new tab starts an empty map, with every group closed: the first group seen is Working directory 1 again, even when it is the one that was 2.
  await inPage({ rail: () => rail([row(2, dir("b")), row(1, dir("a"))]) }, async tab => {
    await ready(tab, 2)
    expect(sectionsOf(tab).map(section => [section.name, section.expanded, section.titles])).toEqual([["Working directory 1", "false", ["Session 2"]], ["Working directory 2", "false", ["Session 1"]]])
  })
})

test("the Unknown working directory section has no continuity: it is laid out closed by every response", async () => {
  await inPage({ rail: () => rail([row(1, UNKNOWN), row(2, dir("a"))]) }, async tab => {
    await ready(tab, 2)
    buttons(tab)[0]!.click()
    expect(sectionsOf(tab)[0]!.expanded).toBe("true")
    tab.click("rail-refresh")
    await until("refreshed", () => tab.dom.text("rail-status") === "Sessions refreshed.")
    expect(sectionsOf(tab).map(section => [section.name, section.expanded])).toEqual([["Unknown working directory", "false"], ["Working directory 1", "false"]])
  })
})

// --- Selection, return and paging ---

test("a closed group holding the Session being read says so on its button, and only its visible link says Current", async () => {
  await inPage({ rail: () => rail([row(1, dir("a")), row(2, dir("a")), row(3, dir("b"))]), timeline: handle => timelineOf(handle, "T") }, async tab => {
    await ready(tab, 3)
    tab.open("Session 2")
    await until("session", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-view"))
    // The rail is open beside the Session at this width, its group open: the link is current and there is no cue on the button.
    expect(sectionsOf(tab)[0]).toMatchObject({ name: "Working directory 1", expanded: "true" })
    expect(cueIn(tab.dom.links()[1]!)).toBe("Sessions · row 2 on this page · Current")
    buttons(tab)[0]!.click()                       // close it: leaves the reader in the same Session
    expect(tab.dom.views()[0]).toBe("session")
    expect(sectionsOf(tab).map(section => section.name)).toEqual(["Working directory 1 Contains current Session", "Working directory 2"])
    expect(tab.dom.rendered(tab.dom.links()[1]!)).toBe(false)
    buttons(tab)[0]!.click()                       // open it again: the cue is gone
    expect(sectionsOf(tab).map(section => section.name)).toEqual(["Working directory 1", "Working directory 2"])
    // Only the group of the Session on screen has the cue; a Session not in the list has none.
    buttons(tab)[0]!.click()
    buttons(tab)[1]!.click()
    expect(sectionsOf(tab).map(section => section.name)).toEqual(["Working directory 1 Contains current Session", "Working directory 2"])
  })
})

test("Back to Sessions opens the group of the exact invoking root and focuses its link; a root that is gone is 'This view changed' with focus on Refresh Sessions", async () => {
  let gone = false
  await inPage({ rail: () => rail(gone ? [row(2, dir("b"))] : [row(1, dir("a")), row(2, dir("b"))]), timeline: handle => timelineOf(handle, "T") }, async tab => {
    await ready(tab, 2)
    tab.open("Session 1")
    await until("session", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-view"))
    // Close the group the Session was opened from: the way back must open it again.
    buttons(tab)[0]!.click()
    expect(sectionsOf(tab)[0]!.expanded).toBe("false")
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 2)
    expect(sectionsOf(tab).map(section => section.expanded)).toEqual(["true", "false"])   // only the group with the invoking root
    expect(tab.dom.active).toBe(tab.dom.links()[0])
    // The same by the browser's own Back, after a Forward.
    tab.history.forward()
    await until("session again", () => tab.dom.views()[0] === "session")
    gone = true
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 1)
    expect(tab.dom.text("announce")).toContain("This view changed")
    expect(tab.dom.active).toBe(tab.dom.get("rail-refresh"))
    expect(sectionsOf(tab).map(section => section.expanded)).toEqual(["false"])           // no neighbour's group was opened in its place
  })
})

test("a page turn focuses the first directory button, or the Sessions heading when the page has none", async () => {
  await inPage({ rail: request => request.continuation === undefined ? rail([row(1, dir("a"))], { continuation: CONT, coverage: "more-available" }) : request.continuation === CONT ? rail([], { continuation: hex("e"), coverage: "scan-incomplete" }) : rail([row(2, dir("b"))]) }, async tab => {
    await ready(tab, 1)
    tab.click("next")
    await until("empty page", () => tab.dom.labels().length === 0 && tab.dom.visible("next"))
    expect(tab.dom.active).toBe(tab.dom.get("h-list"))
    tab.click("next")
    await until("last page", () => tab.dom.labels().join() === "Session 2")
    expect(tab.dom.active).toBe(buttons(tab)[0])
  })
})

test("at 320 px the rail is behind Browse Sessions, its group buttons wrap and fill the width, and every control keeps its 44 px target", async () => {
  await inPage({ rail: () => rail([row(1, dir("a"), "W".repeat(300))]), timeline: handle => timelineOf(handle, "W".repeat(300)) }, async tab => {
    await ready(tab, 1)
    // The stylesheet: full-width, wrapping, no fixed height or nowrap, so larger text and a narrow window re-flow instead of clipping.
    const style = /<style>([\s\S]*?)<\/style>/.exec(tab.html)![1]!
    const group = /button\.group\{([^}]*)\}/.exec(style)![1]!
    expect(group).toMatch(/width:100%/)
    expect(group).toMatch(/min-height:44px/)
    expect(group).toMatch(/overflow-wrap:anywhere/)
    expect(group).not.toMatch(/white-space:nowrap|[^-]height:\d/)
    expect(style).toMatch(/\.rail ul\.members\{[^}]*margin:0 0 6px 12px/)
    expect(tab.dom.rendered(buttons(tab)[0]!)).toBe(true)      // the list is the destination: the rail is open
    buttons(tab)[0]!.click()
    expect(tab.dom.rendered(tab.dom.links()[0]!)).toBe(true)
    tab.dom.links()[0]!.click()
    await until("session", () => tab.dom.views()[0] === "session")
    expect(tab.dom.rendered(buttons(tab)[0]!)).toBe(false)     // opening a Session puts the rail behind Browse Sessions
    tab.click("browse")
    expect(tab.dom.rendered(buttons(tab)[0]!)).toBe(true)
    expect(buttons(tab)[0]!.getAttribute("aria-expanded")).toBe("true")
  }, 320)
})

// --- History unavailable here (ARS-025 section 2, decision 5; DS-004 "First milestone") ---

test("a Session listed from elsewhere shows 'History unavailable here' below its heading in place of any history, with no Retry, no request for counts and no title change", async () => {
  await inPage({ rail: () => rail([row(1, dir("a"), "Fix cache"), row(2, dir("a"), "Other")]), timeline: () => NOT_HERE_BODY, actions: () => NOT_HERE_BODY }, async (tab, sent) => {
    await ready(tab, 2)
    tab.open("Fix cache")
    await until("session", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-unavailable"))
    expect(tab.dom.text("journal-unavailable-heading")).toBe("History unavailable here")
    expect(tab.dom.text("journal-unavailable-text")).toBe(NOT_HERE_TEXT)
    expect(tab.dom.visible("journal-unavailable-retry")).toBe(false)
    // In place of history: no Timeline, counts, team, family, Actions, Plan or earlier detail, and not the empty journal.
    for (const id of ["journal-view", "journal-empty", "activity", "team-block", "stats", "related", "related-note", "views", "family", "journal-changed", "timeline-notice"]) expect(tab.dom.visible(id), id).toBe(false)
    expect(tab.dom.visible("back")).toBe(true)
    // The heading keeps its exact title slot and takes focus; the announcement says the finding once, politely, without a title.
    expect(titleOf(tab.dom.get("h-session"))).toBe("Fix cache")
    expect(tab.dom.active).toBe(tab.dom.get("h-session"))
    expect(tab.dom.text("announce")).toBe("Session. History unavailable here.")
    // Nothing more is asked about it: no recorded-activity read, no status read, no later page.
    expect(sent.map(request => request.path).filter(path => !["/catalog/sessions"].includes(path)).sort()).toEqual(["/catalog/session/actions", "/catalog/session/timeline"])
    // The root stays selected and the usual current cue shows; another root still opens.
    expect(cueIn(tab.dom.links()[0]!)).toBe("Sessions · row 1 on this page · Current")
    tab.open("Other")
    await until("other", () => titleOf(tab.dom.get("h-session")) === "Other" && tab.dom.visible("journal-unavailable"))
  })
})

for (const [name, body] of [
  ["without its reason", { status: "history-unavailable" }],
  ["with another reason", { status: "history-unavailable", reason: "elsewhere" }],
  ["with an extra key", { status: "history-unavailable", reason: "not-verified-here", title: "Fix cache" }],
  ["with its keys in the other order", { reason: "not-verified-here", status: "history-unavailable" }],
  ["naming a Session", { status: "history-unavailable", reason: "not-verified-here", session: { handle: hex("1"), title: null } }],
] as Array<[string, unknown]>) {
  test(`the body of 'History unavailable here' ${name} is not the closed wire: an unexpected answer`, async () => {
    await inPage({ rail: () => rail([row(1, dir("a"), "Fix cache")]), timeline: () => body, actions: () => NOT_HERE_BODY }, async tab => {
      await ready(tab, 1)
      tab.open("Fix cache")
      await until("failure", () => failed(tab))
      expect(tab.dom.visible("journal-unavailable")).toBe(false)
    })
  })
}

test("the ordinary unavailable body is still the page's own unavailable state, not 'History unavailable here'", async () => {
  await inPage({ rail: () => rail([row(1, dir("a"), "Fix cache")]), timeline: () => ({ status: "unavailable" }) }, async tab => {
    await ready(tab, 1)
    tab.open("Fix cache")
    await until("session", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-unavailable"))
    expect(tab.dom.text("journal-unavailable-heading")).not.toBe("History unavailable here")
    expect(tab.dom.text("journal-unavailable-text")).not.toContain("Choose another Session")
  })
})
