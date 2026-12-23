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
const PATHS = { a: "/home/ada/src/atlas", b: "/home/ada/src/beacon", c: "/home/ada/src/cairn", d: "/home/ada/src/delta" }
const dir = (key: keyof typeof TOKENS, path: string = PATHS[key]) => ({ kind: "directory", token: TOKENS[key], path })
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
  ["a token before the kind", { ...GOOD, group: { token: TOKENS.a, kind: "directory", path: PATHS.a } }],
  ["a directory without a path (the earlier wire)", { ...GOOD, group: { kind: "directory", token: TOKENS.a } }],
  ["a path before the token", { ...GOOD, group: { kind: "directory", path: PATHS.a, token: TOKENS.a } }],
  ["an extra key after the path", { ...GOOD, group: { kind: "directory", token: TOKENS.a, path: PATHS.a, name: "atlas" } }],
  ["an empty path", { ...GOOD, group: { kind: "directory", token: TOKENS.a, path: "" } }],
  ["a path that is not text", { ...GOOD, group: { kind: "directory", token: TOKENS.a, path: 7 } }],
  ["a null path", { ...GOOD, group: { kind: "directory", token: TOKENS.a, path: null } }],
  ["an unknown group with a path", { ...GOOD, group: { kind: "unknown", path: PATHS.a } }],
  ["another kind", { ...GOOD, group: { kind: "project", token: TOKENS.a, path: PATHS.a } }],
  ["an uppercase token", { ...GOOD, group: { kind: "directory", token: TOKENS.a.toUpperCase(), path: PATHS.a } }],
  ["a 63-character token", { ...GOOD, group: { kind: "directory", token: TOKENS.a.slice(1), path: PATHS.a } }],
  ["a token that is not text", { ...GOOD, group: { kind: "directory", token: 7, path: PATHS.a } }],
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
  // The same token with another path is a contradiction too, whether in one answer or against what this visit already learned.
  await inPage({ rail: () => rail([row(1, dir("a")), row(2, dir("a", "/home/ada/src/elsewhere"))]) }, async tab => { await until("failure", () => failed(tab)); expect(tab.dom.labels()).toEqual([]) })
  await inPage({ rail: () => rail([row(1, dir("a")), row(1, dir("a", "/home/ada/src/elsewhere"))]) }, async tab => { await until("failure", () => failed(tab)) })
})

test("a token keeps one path for the whole visit: a later answer that gives it another path is an unexpected answer and changes nothing on screen; the same path under two tokens is two groups", async () => {
  const answers = [
    rail([row(1, dir("a"))]),
    rail([row(1, dir("a", "/home/ada/src/moved"))]),               // Refresh Sessions: the same token, another path
  ]
  await inPage({ rail: (_request, read) => answers[Math.min(read, 1)] }, async tab => {
    await ready(tab, 1)
    tab.click("rail-refresh")
    await until("refused", () => tab.dom.text("rail-status") === "Couldn't refresh Sessions. Use Refresh Sessions to try again.")
    // A refused refresh changes nothing: the rail still shows what it showed, and nothing of the contradicting answer.
    expect(sectionsOf(tab).map(section => section.name)).toEqual([PATHS.a])
    expect(tab.dom.all().join("\n")).not.toContain("/home/ada/src/moved")
  })
  // Two tokens with one directory string (one directory under two projects) are never merged, matched or numbered by their path.
  await inPage({ rail: () => rail([row(1, dir("a", "/srv/shared/main"), "One"), row(2, dir("b", "/srv/shared/main"), "Two"), row(3, dir("a", "/srv/shared/main"), "Three")]) }, async tab => {
    await ready(tab, 3)
    expect(sectionsOf(tab).map(section => [section.name, section.titles])).toEqual([["/srv/shared/main", ["One", "Three"]], ["/srv/shared/main", ["Two"]]])
  })
})

// --- Sections, numbers and disclosure ---

test("one section per group in order of first appearance, rows in wire order inside it, each closed on a fresh visit, named by its own directory, with cues in grouped reading order", async () => {
  // A1, B1, A2: A [A1, A2], B [B1] (DS-004 "Root order and refresh").
  await inPage({ rail: () => rail([row(1, dir("a"), "A one"), row(2, dir("b"), "B one"), row(3, dir("a"), "A two")]) }, async tab => {
    await ready(tab, 3)
    expect(sectionsOf(tab)).toEqual([
      { name: PATHS.a, expanded: "false", rendered: false, titles: ["A one", "A two"], cues: ["Sessions · row 1 on this page", "Sessions · row 2 on this page"] },
      { name: PATHS.b, expanded: "false", rendered: false, titles: ["B one"], cues: ["Sessions · row 3 on this page"] },
    ])
    // The cue counts the grouped order, so opening a group renumbers nothing.
    buttons(tab)[1]!.click()
    expect(sectionsOf(tab).map(section => section.cues)).toEqual([["Sessions · row 1 on this page", "Sessions · row 2 on this page"], ["Sessions · row 3 on this page"]])
    expect(tab.dom.text("coverage")).toBe("Showing 3 Sessions. Loom read the list to its end, but Sessions can change while it runs.")
  })
})

test("every unknown row of a response forms one Unknown working directory section, at the place of the first, with no path, preview or description", async () => {
  await inPage({ rail: () => rail([row(1, UNKNOWN, "U one"), row(2, dir("a"), "A one"), row(3, UNKNOWN, "U two"), row(4, dir("b"), "B one")]) }, async tab => {
    await ready(tab, 4)
    expect(sectionsOf(tab).map(section => [section.name, section.titles])).toEqual([
      ["Unknown working directory", ["U one", "U two"]], [PATHS.a, ["A one"]], [PATHS.b, ["B one"]]])
    const unknown = buttons(tab)[0]!
    expect(unknown.getAttribute("aria-describedby")).toBeNull()
    expect(tab.dom.get("sessions").descendants().filter(node => node.className.startsWith("path"))).toHaveLength(2)   // the two directory groups only
    expect(unknown.parent!.children.map(node => node.tag)).toEqual(["button"])
    unknown.parent!.dispatch("mouseenter"); unknown.focus()
    expect(unknown.parent!.children).toHaveLength(1)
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
    expect(first.textContent).toBe(PATHS.a)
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

// --- The directory display (ARS-025 section 2 "Labels"; DS-004 "Directory disclosures") ---

const PATH_LINE = (tab: Tab, index: number) => buttons(tab)[index]!.parent!.children.find(node => node.className.startsWith("path"))!
const labelOf = (tab: Tab, index: number) => buttons(tab)[index]!.descendants().find(node => node.className === "gname")!.textContent
const shownLine = (tab: Tab, index: number) => { const line = PATH_LINE(tab, index); return { rendered: tab.dom.rendered(line), peek: line.className === "path peek", text: line.textContent } }
/** The wire's own five groups of the "Compare worktrees" scenario: two `main` directories (long, so shortened), a short one, a lone long one and an Unknown. */
const CLIENT = "/home/ada/src/portal/client/main", SERVER = "/home/ada/src/portal/server/main", SHORT = "/srv/api", LONE = "/home/ada/projects/quarterly-reports/long/deep/tree/analysis"
const worktrees = () => rail([row(1, dir("a", CLIENT), "Client"), row(2, dir("b", SERVER), "Server"), row(3, dir("c", SHORT), "Short"), row(4, dir("d", LONE), "Lone"), row(5, UNKNOWN, "Unknown")])

test("a path that fits on one line is shown whole; one that does not shows its last folder, and two that would read alike take just enough parent context", async () => {
  await inPage({ rail: worktrees }, async tab => {
    await ready(tab, 5)
    // 224 px at 8 px a character holds 28 characters: only /srv/api fits.
    expect(buttons(tab).map(button => button.descendants().find(node => node.className === "gname")!.textContent)).toEqual(["client/main", "server/main", SHORT, "analysis", "Unknown working directory"])
    // The shortened ones say their whole path as the description and the full-path line holds exactly it; the whole and the Unknown ones have neither.
    expect(buttons(tab).map(button => button.getAttribute("aria-describedby"))).toEqual(["rail-path-1", "rail-path-2", null, "rail-path-4", null])
    expect([0, 1, 3].map(index => PATH_LINE(tab, index).textContent)).toEqual([CLIENT, SERVER, LONE])
    expect([0, 1, 3].map(index => PATH_LINE(tab, index).getAttribute("id"))).toEqual(["rail-path-1", "rail-path-2", "rail-path-4"])
    // The line is never a keyboard stop (a preview that scrolls inside itself would be one) and is hidden from reading, and no preview style is set on a line that is not showing one.
    for (const index of [0, 1, 3]) { const line = PATH_LINE(tab, index); expect(line.getAttribute("tabindex")).toBe("-1"); expect(line.getAttribute("aria-hidden")).toBe("true"); expect(line.style.maxHeight ?? "").toBe(""); expect(line.style.overflowY ?? "").toBe("") }
    expect(PATH_LINE(tab, 2).getAttribute("id")).toBe("rail-path-3")                      // a whole heading keeps its line unused and hidden
    expect(tab.dom.rendered(PATH_LINE(tab, 2))).toBe(false)
    expect(buttons(tab)[2]!.getAttribute("aria-describedby")).toBeNull()
    // The name never holds the path: it is the heading and the cue only, so the description is separate from the name, state and cue.
    expect(buttons(tab)[0]!.textContent).toBe("client/main")
  })
})

test("a heading never reads as the Unknown group, a shortened one stays an exact substring of its path, and a trailing separator or a root changes nothing but the end", async () => {
  const paths = ["/work/Unknown working directory", "/data/projects/with trailing separators/inside/", "/", "//", "relative/with/many/many/many/folders/x", "/home/ada/a\\b/win\\dows"]
  await inPage({ rail: () => rail(paths.map((path, n) => row(n + 1, dir(Object.keys(TOKENS)[n % 4] as keyof typeof TOKENS, path), `S${n}`)).slice(0, 4)) }, async tab => {
    await ready(tab, 4)
    expect([0, 1, 2, 3].map(index => labelOf(tab, index))).toEqual(["work/Unknown working directory", "inside", "/", "//"])
    for (const index of [0, 1]) expect(PATH_LINE(tab, index).textContent).toBe(paths[index])
    // A root is its own whole label: nothing is described, and no preview exists to show.
    expect(buttons(tab)[2]!.getAttribute("aria-describedby")).toBeNull()
    expect(buttons(tab)[3]!.getAttribute("aria-describedby")).toBeNull()
  })
  // A relative path with no separator at the end of it, and one that holds only a backslash name: the separator is "/" alone.
  await inPage({ rail: () => rail([row(1, dir("a", "/home/ada/a\\b/win\\dows/with-a-very-long-last-folder-name-here"), "W"), row(2, dir("b", "C:\\Users\\ada\\work\\project-with-a-long-name"), "X")]) }, async tab => {
    await ready(tab, 2)
    expect([0, 1].map(index => labelOf(tab, index))).toEqual(["with-a-very-long-last-folder-name-here", "C:\\\\Users\\\\ada\\\\work\\\\project-with-a-long-name"])      // each backslash is shown doubled
    expect(buttons(tab)[1]!.getAttribute("aria-describedby")).toBeNull()      // one folder, shown whole, wrapped
  })
})

test("a group of three alike endings is extended only as far as it needs, and the same path under two tokens is never extended for the other", async () => {
  const a = "/home/ada/src/alpha/client/main", b = "/home/ada/src/beta/server/main", c = "/home/ada/src/gamma/client/main"
  await inPage({ rail: () => rail([row(1, dir("a", a), "A"), row(2, dir("b", b), "B"), row(3, dir("c", c), "C"), row(4, dir("d", a), "D")]) }, async tab => {
    await ready(tab, 4)
    // main, main, main, main -> client/main, server/main, client/main, client/main -> A, C and D (equal to A) still alike but only A and C differ: alpha/client/main and gamma/client/main.
    expect([0, 1, 2, 3].map(index => labelOf(tab, index))).toEqual(["alpha/client/main", "server/main", "gamma/client/main", "alpha/client/main"])
    // The two tokens with the same path read alike and say so honestly; they are two groups.
    expect(sectionsOf(tab).map(section => section.titles)).toEqual([["A"], ["B"], ["C"], ["D"]])
  })
})

test("a whole path and a shortened one that would read alike are told apart by the shortened one taking more context", async () => {
  await inPage({ rail: () => rail([row(1, dir("a", "main"), "Whole"), row(2, dir("b", "/home/ada/long/long/long/x/main"), "Shortened")]) }, async tab => {
    await ready(tab, 2)
    expect([0, 1].map(index => labelOf(tab, index))).toEqual(["main", "x/main"])
    expect(buttons(tab)[0]!.getAttribute("aria-describedby")).toBeNull()
    expect(buttons(tab)[1]!.getAttribute("aria-describedby")).toBe("rail-path-2")
  })
})

// The pointer and keyboard disclosures of the full path (DS-004 "Check the full path").
test("hover or focus on a shortened closed heading shows its whole path beside it without moving focus, opening the group or selecting a Session; leaving both hides it", async () => {
  await inPage({ rail: worktrees, timeline: handle => timelineOf(handle, "T") }, async (tab, sent) => {
    await ready(tab, 5)
    const first = buttons(tab)[0]!
    const requests = sent.length
    expect(shownLine(tab, 0)).toMatchObject({ rendered: false })
    // Pointer.
    first.parent!.dispatch("mouseenter")
    expect(shownLine(tab, 0)).toEqual({ rendered: true, peek: true, text: CLIENT })
    expect(first.getAttribute("aria-expanded")).toBe("false")
    expect(tab.dom.active).not.toBe(first)
    first.parent!.dispatch("mouseleave")
    expect(shownLine(tab, 0).rendered).toBe(false)
    // Keyboard focus.
    first.focus()
    expect(shownLine(tab, 0)).toEqual({ rendered: true, peek: true, text: CLIENT })
    expect(first.getAttribute("aria-expanded")).toBe("false")
    expect(tab.dom.active).toBe(first)
    // Moving focus to the next group shows that group's path in its place.
    buttons(tab)[1]!.focus()
    expect(shownLine(tab, 0).rendered).toBe(false)
    expect(shownLine(tab, 1)).toEqual({ rendered: true, peek: true, text: SERVER })
    // A whole heading and the Unknown group have nothing to show.
    buttons(tab)[2]!.focus(); buttons(tab)[2]!.parent!.dispatch("mouseenter")
    expect(shownLine(tab, 2).rendered).toBe(false)
    buttons(tab)[4]!.focus()
    expect(buttons(tab)[4]!.parent!.children).toHaveLength(1)
    // No request, no selection: the page asked for nothing and no Session is current.
    expect(sent.length).toBe(requests)
    expect(tab.dom.links().some(link => link.getAttribute("aria-current") === "true")).toBe(false)
  })
})

test("hover and focus together keep the preview until both have left; Escape dismisses it without moving focus and it stays dismissed until both have left, then shows again", async () => {
  await inPage({ rail: worktrees }, async tab => {
    await ready(tab, 5)
    const first = buttons(tab)[0]!, head = first.parent!
    head.dispatch("mouseenter"); first.focus()
    head.dispatch("mouseleave")
    expect(shownLine(tab, 0).peek).toBe(true)                       // focus alone holds it
    tab.dom.window.dispatch("keydown", { key: "Escape" })
    expect(shownLine(tab, 0).rendered).toBe(false)
    expect(tab.dom.active).toBe(first)                              // Escape moves nothing
    head.dispatch("mouseenter")                                     // the pointer returning while focus remains does not show it again
    expect(shownLine(tab, 0).rendered).toBe(false)
    tab.dom.window.dispatch("keydown", { key: "Enter" })           // another key does not either
    expect(shownLine(tab, 0).rendered).toBe(false)
    buttons(tab)[1]!.focus()                                        // focus left, the pointer is still there
    expect(shownLine(tab, 0).rendered).toBe(false)
    head.dispatch("mouseleave")                                     // both have left: the dismissal is over
    first.focus()
    expect(shownLine(tab, 0).peek).toBe(true)
    // Escape with nothing previewed does nothing.
    buttons(tab)[3]!.focus()
    buttons(tab)[3]!.parent!.dispatch("mouseleave")
    buttons(tab)[2]!.focus()
    tab.dom.window.dispatch("keydown", { key: "Escape" })
    expect([0, 1, 3].map(index => shownLine(tab, index).rendered)).toEqual([false, false, false])
  })
})

test("opening a shortened group by any input shows its path once, below the button before the links, instead of the preview; closing it hides that line", async () => {
  await inPage({ rail: worktrees }, async tab => {
    await ready(tab, 5)
    const first = buttons(tab)[0]!, head = first.parent!
    head.dispatch("mouseenter")
    expect(shownLine(tab, 0).peek).toBe(true)
    first.click()                                                    // a single tap, or a click: it opens
    expect(first.getAttribute("aria-expanded")).toBe("true")
    expect(shownLine(tab, 0)).toEqual({ rendered: true, peek: false, text: CLIENT })
    // Once: the button's name still holds only the heading; the line is between the button and the links in the same section.
    expect(first.textContent).toBe("client/main")
    expect(tab.dom.get("sessions").children.map(node => node.tag).slice(0, 2)).toEqual(["h2", "ul"])
    expect(head.children.map(node => node.tag)).toEqual(["button", "span"])
    // Hover and focus no longer add a preview to an open group.
    first.focus(); head.dispatch("mouseenter")
    expect(shownLine(tab, 0).peek).toBe(false)
    first.click()                                                    // closing hides the inline line; focus and hover are still there, so the preview shows again
    expect(first.getAttribute("aria-expanded")).toBe("false")
    expect(shownLine(tab, 0).peek).toBe(true)
    head.dispatch("mouseleave"); buttons(tab)[1]!.focus()
    expect(shownLine(tab, 0).rendered).toBe(false)
    // A heading that is whole shows no line when open.
    buttons(tab)[2]!.click()
    expect(shownLine(tab, 2).rendered).toBe(false)
    // Opening by keyboard activation (Enter and Space reach click in a browser) is the same, and focus stays on the button.
    buttons(tab)[1]!.focus(); buttons(tab)[1]!.click()
    expect(tab.dom.active).toBe(buttons(tab)[1])
    expect(shownLine(tab, 1)).toEqual({ rendered: true, peek: false, text: SERVER })
  })
})

test("a control character's visible escape differs from the same characters typed in a path: the path's own backslash is shown doubled, and the two groups stay two", async () => {
  const BEL = String.fromCharCode(7), BS = String.fromCharCode(92)
  const withBell = "/work/shared/folder" + BEL + "x", typed = "/work/shared/folder" + BS + "u0007x", typedTwice = "/work/shared/folder" + BS + BS + "u0007x"
  await inPage({ rail: () => rail([row(1, dir("a", withBell), "Bell"), row(2, dir("b", typed), "Typed"), row(3, dir("c", typedTwice), "Twice")]) }, async tab => {
    await ready(tab, 3)
    const shown = [0, 1, 2].map(index => PATH_LINE(tab, index).textContent)
    expect(shown).toEqual(["/work/shared/folder" + BS + "u0007x", "/work/shared/folder" + BS + BS + "u0007x", "/work/shared/folder" + BS + BS + BS + BS + "u0007x"])
    expect(new Set(shown).size).toBe(3)                          // three different paths never read alike
    expect(new Set([0, 1, 2].map(index => labelOf(tab, index))).size).toBe(3)
    // The control character in the path is not what was typed: the escape holds no backslash the path did not have, and the doubling can be undone exactly.
    expect(shown.map(text => text!.replace(/\\\\|\\u0007/g, token => token === BS + BS ? BS : BEL))).toEqual([withBell, typed, typedTwice])
  })
})

test("a heading's text and its path are literal: markup, spaces, case and separators are kept; control and direction characters are visible escapes, and nothing but the group's own text nodes holds a path", async () => {
  const evil = "/work/<img src=x onerror=alert(1)> & \"quoted\" 'x'/ spaced  twice /a\u202eb\u0007c\u200f\n"
  const plain = "/home/ada/src/long-enough-to-be-shortened/Same-Name"
  await inPage({ rail: () => rail([row(1, dir("a", evil), "E"), row(2, dir("b", plain), "P")]) }, async tab => {
    await ready(tab, 2)
    expect(labelOf(tab, 0)).toBe("a\\u202Eb\\u0007c\\u200F\\u000A")        // the escaped last folder; nothing raw
    expect(PATH_LINE(tab, 0).textContent).toBe("/work/<img src=x onerror=alert(1)> & \"quoted\" 'x'/ spaced  twice /a\\u202Eb\\u0007c\\u200F\\u000A")
    expect(labelOf(tab, 1)).toBe("Same-Name")
    // No raw control or direction character is in any text or attribute; the escapes are plain text.
    const all = tab.dom.all().join("\n")
    expect(all).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/)
    // Case, spaces and separators are exactly the wire's. And no element was made from the text: the heading is text in an isolate, the line is text in an isolate.
    expect(buttons(tab)[1]!.descendants().filter(node => node.tag !== "#text").map(node => node.tag)).toEqual(["span", "bdi", "span", "span"])
    // A path appears only as text of its own group's heading and line, each in an isolate: in no attribute value, and in no other element.
    for (const fragment of ["onerror=alert(1)", "Same-Name", "long-enough-to-be-shortened"]) {
      const holders = tab.dom.root.descendants().filter(node => node.text.includes(fragment))
      expect(holders.length).toBeGreaterThan(0)
      for (const holder of holders) { expect(holder.tag).toBe("bdi"); expect(["gname", "path", "path peek"]).toContain(holder.parent!.className) }
    }
    for (const node of tab.dom.root.descendants()) for (const value of node.attributes.values()) expect(value).not.toMatch(/long-enough|Same-Name|work\/|onerror/)
    expect(tab.dom.title).not.toMatch(/long-enough|Same-Name|onerror/)
  })
})

test("a path is nowhere but its group's own display: not in an address, history state, any request, any title, or an attribute, and the page keeps no copy outside its memory", async () => {
  await inPage({ rail: () => rail([row(1, dir("a", CLIENT), "Client"), row(2, dir("b", SERVER), "Server")]), timeline: handle => timelineOf(handle, "T") }, async (tab, sent) => {
    await ready(tab, 2)
    buttons(tab)[0]!.click()
    tab.open("Client")
    await until("session", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-view"))
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list")
    tab.click("rail-refresh")
    await until("refreshed", () => tab.dom.text("rail-status") === "Sessions refreshed.")
    const kept = [JSON.stringify(tab.history.entries), sent.map(request => request.text + request.path).join("\n"), tab.dom.title, JSON.stringify([...tab.dom.byId.keys()]),
      ...tab.dom.root.descendants().flatMap(node => [...node.attributes.entries()].map(([name, value]) => name + "=" + value))].join("\n")
    expect(kept).not.toMatch(/portal|home\/ada|client\/main|server\/main/)
    // The Session routes carry the handle only.
    expect(sent.filter(request => request.path !== "/catalog/sessions" && request.path !== "/dashboard/status").map(request => request.text).join("")).not.toMatch(/portal|ada/)
  })
})

// A path is text of the group's display only while the rail is on screen: an opened Session shows none of it.
test("the Timeline, its statistics and its Plan views show no path", async () => {
  await inPage({ rail: () => rail([row(1, dir("a", CLIENT), "Client")]), timeline: handle => timelineOf(handle, "T") }, async tab => {
    await ready(tab, 1)
    buttons(tab)[0]!.click()
    tab.open("Client")
    await until("session", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-view"))
    const outside = tab.dom.get("view-session").descendants().filter(node => node.tag === "#text").map(node => node.text).join("\n") + tab.dom.text("announce")
    expect(outside).not.toMatch(/portal|home\/ada/)
  })
})

// --- Resizing, paging and continuity of the display ---

test("a narrower rail shortens a heading in place: the same buttons, order, open groups and focus; widening restores the whole path; an unmeasurable rail changes nothing", async () => {
  await inPage({ rail: () => rail([row(1, dir("a", "/home/ada/src/portal"), "A"), row(2, dir("b", SERVER), "B")]) }, async tab => {
    await ready(tab, 2)
    expect([0, 1].map(index => labelOf(tab, index))).toEqual(["/home/ada/src/portal", "main"])         // 20 characters fit in 224 px; the 33-character one does not
    const before = buttons(tab)
    buttons(tab)[0]!.click()
    buttons(tab)[0]!.focus()
    tab.dom.textRoom = 120                                                                        // a narrower rail: 15 characters
    tab.dom.window.dispatch("resize")
    expect(buttons(tab)).toEqual(before)                                                          // the very same nodes
    expect(buttons(tab).every((button, index) => button === before[index])).toBe(true)
    expect([0, 1].map(index => labelOf(tab, index))).toEqual(["portal", "main"])
    expect(buttons(tab)[0]!.getAttribute("aria-describedby")).toBe("rail-path-1")
    expect(buttons(tab)[0]!.getAttribute("aria-expanded")).toBe("true")                           // the open choice is kept
    expect(shownLine(tab, 0)).toEqual({ rendered: true, peek: false, text: "/home/ada/src/portal" })   // and, now shortened, its line is shown once below the button
    expect(tab.dom.active).toBe(buttons(tab)[0])                                                  // focus stays
    tab.dom.textRoom = 400                                                                        // widened
    tab.dom.window.dispatch("resize")
    expect([0, 1].map(index => labelOf(tab, index))).toEqual(["/home/ada/src/portal", SERVER])
    expect(buttons(tab)[0]!.getAttribute("aria-describedby")).toBeNull()
    expect(shownLine(tab, 0).rendered).toBe(false)                                                // a whole heading repeats nothing
    // A resize that changes nothing is not asked again; an event with the same width does nothing.
    tab.dom.window.dispatch("resize")
    expect([0, 1].map(index => labelOf(tab, index))).toEqual(["/home/ada/src/portal", SERVER])
  })
})

test("a rail behind Browse Sessions has no width: its headings stay as they were and are measured when it opens", async () => {
  await inPage({ rail: () => rail([row(1, dir("a", CLIENT), "Client"), row(2, dir("b", SERVER), "Server")]), timeline: handle => timelineOf(handle, "T") }, async tab => {
    await ready(tab, 2)
    expect([0, 1].map(index => labelOf(tab, index))).toEqual(["client/main", "server/main"])
    buttons(tab)[0]!.click()
    tab.open("Client")
    await until("session", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-view"))
    expect(tab.dom.rendered(buttons(tab)[0]!)).toBe(false)                                        // 320 px: the rail is behind Browse Sessions
    tab.dom.window.dispatch("resize")
    expect([0, 1].map(index => labelOf(tab, index))).toEqual(["client/main", "server/main"])      // nothing was measurable: nothing changed
    tab.click("browse")
    tab.dom.window.dispatch("resize")
    expect([0, 1].map(index => labelOf(tab, index))).toEqual(["client/main", "server/main"])
    expect(buttons(tab)[0]!.getAttribute("aria-expanded")).toBe("true")
  }, 320)
  // A rail with no width at all (nothing can be measured) leaves every heading as it is, and the next measurement is made when it has a width again.
  await inPage({ rail: () => rail([row(1, dir("a", CLIENT), "Client"), row(2, dir("b", SERVER), "Server")]) }, async tab => {
    await ready(tab, 2)
    tab.dom.textRoom = 0
    tab.dom.window.dispatch("resize")
    expect([0, 1].map(index => labelOf(tab, index))).toEqual(["client/main", "server/main"])
    expect(buttons(tab)[0]!.getAttribute("aria-describedby")).toBe("rail-path-1")
    tab.dom.textRoom = 400
    tab.dom.window.dispatch("resize")
    expect([0, 1].map(index => labelOf(tab, index))).toEqual([CLIENT, SERVER])
    expect(buttons(tab).map(button => button.getAttribute("aria-describedby"))).toEqual([null, null])
  })
})

test("a different abbreviation after paging or refresh keeps each token's open choice, never reorders rows and never moves focus", async () => {
  const wide = [row(1, dir("a", CLIENT), "Client"), row(2, dir("b", SERVER), "Server")]
  const only = [row(3, dir("b", SERVER), "Server again")]
  await inPage({ rail: request => request.continuation === undefined ? rail(wide, { continuation: CONT, coverage: "more-available" }) : rail(only) }, async tab => {
    await ready(tab, 2)
    expect([0, 1].map(index => labelOf(tab, index))).toEqual(["client/main", "server/main"])
    buttons(tab)[1]!.click()                                                                       // B open
    tab.click("next")
    await until("page two", () => tab.dom.labels().join() === "Server again")
    // Only one `main` remains on this page: its last folder is enough, and the open choice for that token is kept.
    expect(sectionsOf(tab).map(section => [section.name, section.expanded])).toEqual([["main", "true"]])
    expect(buttons(tab)[0]!.getAttribute("aria-describedby")).toBe("rail-path-1")
    expect(PATH_LINE(tab, 0).textContent).toBe(SERVER)
    expect(shownLine(tab, 0)).toEqual({ rendered: true, peek: false, text: SERVER })
    tab.click("prev")
    await until("page one", () => tab.dom.labels().length === 2)
    expect(sectionsOf(tab).map(section => [section.name, section.expanded])).toEqual([["client/main", "false"], ["server/main", "true"]])
  })
})

// --- Continuity within a visit ---

test("a group keeps its open state across Refresh Sessions and page turns, named by its own path, and a new visit starts empty", async () => {
  const pages = [
    rail([row(1, dir("a")), row(2, dir("b"))], { continuation: CONT, coverage: "more-available" }),   // first read
    rail([row(2, dir("b")), row(3, dir("c")), row(1, dir("a"))], { continuation: CONT, coverage: "more-available" }),   // Refresh Sessions: another order, a new group
    rail([row(4, dir("d")), row(5, dir("a"))]),   // a later page
  ]
  await inPage({ rail: (request, read) => request.continuation === undefined ? pages[read === 0 ? 0 : 1] : pages[2] }, async tab => {
    await ready(tab, 2)
    expect(sectionsOf(tab).map(section => section.name)).toEqual([PATHS.a, PATHS.b])
    buttons(tab)[0]!.click()                                   // A open
    tab.click("rail-refresh")
    await until("refreshed", () => tab.dom.text("rail-status") === "Sessions refreshed.")
    // B first on the page, but only A, which the reader opened, is open: the state follows the token, not the place or the text.
    expect(sectionsOf(tab).map(section => [section.name, section.expanded, section.titles])).toEqual([
      [PATHS.b, "false", ["Session 2"]], [PATHS.c, "false", ["Session 3"]], [PATHS.a, "true", ["Session 1"]]])
    tab.click("next")
    await until("page two", () => tab.dom.labels().join() === ["Session 4", "Session 5"].join())
    expect(sectionsOf(tab).map(section => [section.name, section.expanded])).toEqual([[PATHS.d, "false"], [PATHS.a, "true"]])
    // Nothing is merged across responses: this page shows only its own rows.
    expect(tab.dom.labels()).toEqual(["Session 4", "Session 5"])
  })
  // A reload or a new tab starts an empty map, with every group closed.
  await inPage({ rail: () => rail([row(2, dir("b")), row(1, dir("a"))]) }, async tab => {
    await ready(tab, 2)
    expect(sectionsOf(tab).map(section => [section.name, section.expanded, section.titles])).toEqual([[PATHS.b, "false", ["Session 2"]], [PATHS.a, "false", ["Session 1"]]])
  })
})

test("the Unknown working directory section has no continuity: it is laid out closed by every response", async () => {
  await inPage({ rail: () => rail([row(1, UNKNOWN), row(2, dir("a"))]) }, async tab => {
    await ready(tab, 2)
    buttons(tab)[0]!.click()
    expect(sectionsOf(tab)[0]!.expanded).toBe("true")
    tab.click("rail-refresh")
    await until("refreshed", () => tab.dom.text("rail-status") === "Sessions refreshed.")
    expect(sectionsOf(tab).map(section => [section.name, section.expanded])).toEqual([["Unknown working directory", "false"], [PATHS.a, "false"]])
  })
})

// --- Selection, return and paging ---

test("a closed group holding the Session being read says so on its button, and only its visible link says Current", async () => {
  await inPage({ rail: () => rail([row(1, dir("a")), row(2, dir("a")), row(3, dir("b"))]), timeline: handle => timelineOf(handle, "T") }, async tab => {
    await ready(tab, 3)
    tab.open("Session 2")
    await until("session", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-view"))
    // The rail is open beside the Session at this width, its group open: the link is current and there is no cue on the button.
    expect(sectionsOf(tab)[0]).toMatchObject({ name: PATHS.a, expanded: "true" })
    expect(cueIn(tab.dom.links()[1]!)).toBe("Sessions · row 2 on this page · Current")
    buttons(tab)[0]!.click()                       // close it: leaves the reader in the same Session
    expect(tab.dom.views()[0]).toBe("session")
    expect(sectionsOf(tab).map(section => section.name)).toEqual([PATHS.a + " Contains current Session", PATHS.b])
    expect(tab.dom.rendered(tab.dom.links()[1]!)).toBe(false)
    buttons(tab)[0]!.click()                       // open it again: the cue is gone
    expect(sectionsOf(tab).map(section => section.name)).toEqual([PATHS.a, PATHS.b])
    // Only the group of the Session on screen has the cue; a Session not in the list has none.
    buttons(tab)[0]!.click()
    buttons(tab)[1]!.click()
    expect(sectionsOf(tab).map(section => section.name)).toEqual([PATHS.a + " Contains current Session", PATHS.b])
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
