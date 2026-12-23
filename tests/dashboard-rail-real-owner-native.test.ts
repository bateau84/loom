import { afterEach, expect, test } from "bun:test"
import { cueIn, openTab, titleOf, until, type Tab } from "./helpers/fake-browser.js"
import { openRouteAssembly, type NativeSpec, type RouteAssembly } from "./helpers/route-assembly-world.js"

// The rail page against the REAL owners: the real core setup closure and the real route table (`dashboard-routes-assembly` and `cross-directory-routes-assembly`) served by the
// real listener, and the page's own script in the fake browser. Only the host's native Session API and the placement reader's rows are scripted. Nothing is restated
// (`bridge: false`): the bytes the page reads are the bytes the owners send. This is one local composition on one instance; it claims no read parity across instances.

const worlds: RouteAssembly[] = []
afterEach(async () => { for (const w of worlds.splice(0)) await w.close() })
const here = (id: string, created: number, extra: Partial<NativeSpec> = {}): NativeSpec => ({ id, created, title: `Title ${id}`, executionDirectory: 0, ...extra })
const away = (id: string, created: number, extra: Partial<NativeSpec> = {}): NativeSpec => ({ id, created, title: `Title ${id}`, directory: "/work/another-clone", executionDirectory: 0, ...extra })
const buttons = (tab: Tab) => tab.dom.groupButtons()
const sections = (tab: Tab) => {
  const nodes = tab.dom.get("sessions").children
  const out: Array<{ name: string; titles: string[] }> = []
  for (let i = 0; i + 1 < nodes.length; i += 2) out.push({ name: nodes[i]!.descendants().find(node => node.tag === "button")!.textContent, titles: nodes[i + 1]!.descendants().filter(node => node.tag === "a").map(titleOf) })
  return out
}
const open = async (specs: NativeSpec[]) => {
  const w = await openRouteAssembly(); worlds.push(w)
  for (const spec of specs) w.session(spec)
  const tab = await openTab(w.origin, undefined, 1280, undefined, { bridge: false, journal: true })
  await until("rows", () => tab.dom.labels().length === specs.length)
  return { w, tab }
}

test("the real owner groups the rail by directory, in first-occurrence order, and the page shows each group closed, named by its own directory", async () => {
  const { w, tab } = await open([here("ses_a1", 1000), away("ses_b1", 2000), here("ses_a2", 3000)])
  // The bytes the owner sends carry the tokens and each group's own directory; the page keeps the tokens in memory only.
  const wire = (await w.post("/catalog/sessions", {})).json.rows as Array<{ handle: string; group: { kind: string; token: string; path: string } }>
  const tokens = [...new Set(wire.map(row => row.group.token))]
  expect(tokens).toHaveLength(2)
  expect(wire.map(row => Object.keys(row.group))).toEqual([["kind", "token", "path"], ["kind", "token", "path"], ["kind", "token", "path"]])
  const [here1, elsewhere, here2] = wire.map(row => row.group.path)
  expect(elsewhere).toBe("/work/another-clone")
  expect(here2).toBe(here1)
  expect(here1).not.toBe(elsewhere)
  // Each heading is that directory: the whole path when it fits the heading, otherwise its last folder, with the whole path as the description.
  const shownAs = (path: string) => path.length * 8 <= 224 ? path : path.slice(path.lastIndexOf("/") + 1)
  expect(sections(tab)).toEqual([{ name: shownAs(here1!), titles: ["Title ses_a1", "Title ses_a2"] }, { name: shownAs(elsewhere!), titles: ["Title ses_b1"] }])
  expect(tab.dom.groupButtons().map(button => button.getAttribute("aria-expanded"))).toEqual(["false", "false"])
  expect(tab.dom.cues()).toEqual(["Sessions · row 1 on this page", "Sessions · row 2 on this page", "Sessions · row 3 on this page"])
  // The path is text of the group's own display, and is on no other surface: not in the history state, an attribute, a request or the title; and no token is anywhere.
  const surfaces = JSON.stringify(tab.history.entries) + tab.sent.map(request => request.body).join("\n") + tab.dom.title + [...tab.dom.byId.keys()].join() + tab.dom.root.descendants().flatMap(node => [...node.attributes.values()]).join("\n")
  expect(surfaces).not.toMatch(/another-clone|\/work\//)
  expect(surfaces).not.toContain(here1!)
  for (const token of tokens) { expect(surfaces).not.toContain(token); expect(tab.dom.all().join("\n")).not.toContain(token) }
})

test("without execution-directory evidence every row is one Unknown working directory section, named by no number", async () => {
  const { tab } = await open([here("ses_a1", 1000, { executionDirectory: undefined }), away("ses_b1", 2000, { executionDirectory: undefined })])
  expect(sections(tab)).toEqual([{ name: "Unknown working directory", titles: ["Title ses_a1", "Title ses_b1"] }])
})

test("a Session served here opens its history, and one listed from another directory opens 'History unavailable here' from the owner's closed body, with no request for counts", async () => {
  const { w, tab } = await open([here("ses_a1", 1000), away("ses_b1", 2000)])
  await w.claim("ses_a1", "HERE-CLAIM")
  tab.open("Title ses_a1")
  await until("history", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-view"))
  expect(tab.dom.visible("journal-unavailable")).toBe(false)
  tab.click("back")
  await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 2)
  const before = tab.sent.length
  tab.open("Title ses_b1")
  await until("unavailable here", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-unavailable"))
  expect(tab.dom.text("journal-unavailable-heading")).toBe("History unavailable here")
  expect(tab.dom.text("journal-unavailable-text")).toBe("The OpenCode instance serving this site can list this Session, but it can’t verify which Loom records belong to it. Choose another Session.")
  expect(tab.dom.visible("journal-unavailable-retry")).toBe(false)
  for (const id of ["journal-view", "journal-empty", "activity", "team-block", "stats", "related", "views", "family"]) expect(tab.dom.visible(id), id).toBe(false)
  expect(titleOf(tab.dom.get("h-session"))).toBe("Title ses_b1")
  expect(tab.dom.active).toBe(tab.dom.get("h-session"))
  expect(tab.dom.text("announce")).toBe("Session. History unavailable here.")
  expect(cueIn(tab.dom.links()[1]!)).toBe("Sessions · row 2 on this page · Current")
  // Only the Timeline and Actions were read for it, and no status or statistics read.
  expect([...new Set(tab.sent.slice(before).map(request => request.path))].sort()).toEqual(["/catalog/session/actions", "/catalog/session/timeline"])
  // The reader closes the group the root is in; Back to Sessions opens it again and focuses the root's link. The first group, which the reader opened earlier this visit, stays as they left it.
  tab.dom.groupButtons()[1]!.click()
  expect(buttons(tab).map(button => button.getAttribute("aria-expanded"))).toEqual(["true", "false"])
  tab.click("back")
  await until("list", () => tab.dom.views()[0] === "list")
  expect(tab.dom.active).toBe(tab.dom.links()[1])
  expect(buttons(tab).map(button => button.getAttribute("aria-expanded"))).toEqual(["true", "true"])
})

test("a Session replaced since it was listed is 'This view changed', never 'History unavailable here'", async () => {
  const { w, tab } = await open([away("ses_b1", 2000)])
  w.session(away("ses_b1", 2500))                                  // the host re-creates the Session: the listed handle names another lifetime
  tab.open("Title ses_b1")
  await until("changed", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-changed"))
  expect(tab.dom.visible("journal-unavailable")).toBe(false)
  expect(tab.dom.text("announce")).toContain("This view changed")
})

// Back and Forward are destinations read again. A Session listed from another directory answers the closed history-unavailable body for as long as it is the same lifetime, so
// Forward to it shows the same finding; only a replacement is "This view changed".
test("the browser's Back and Forward keep 'History unavailable here' for an unchanged Session listed from another directory", async () => {
  const { tab } = await open([here("ses_a1", 1000), away("ses_b1", 2000)])
  tab.open("Title ses_b1")
  await until("unavailable here", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-unavailable"))
  tab.history.back()
  await until("list", () => tab.dom.views()[0] === "list" && tab.active() === "Title ses_b1")
  const reads = tab.count("/catalog/session/timeline")
  tab.history.forward()
  await until("forward", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-unavailable"))
  expect(tab.count("/catalog/session/timeline")).toBe(reads + 1)   // it was asked again, not shown from memory
  expect(tab.dom.text("journal-unavailable-heading")).toBe("History unavailable here")
  expect(tab.dom.visible("journal-unavailable-retry")).toBe(false)
  expect(tab.dom.visible("journal-changed")).toBe(false)
  expect(tab.dom.text("announce")).not.toContain("This view changed")
})

test("Forward to a listed-from-elsewhere Session that was replaced meanwhile is 'This view changed', never the unchanged finding", async () => {
  const { w, tab } = await open([away("ses_b1", 2000)])
  tab.open("Title ses_b1")
  await until("unavailable here", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-unavailable"))
  tab.history.back()
  await until("list", () => tab.dom.views()[0] === "list")
  w.session(away("ses_b1", 2500))
  tab.history.forward()
  await until("changed", () => tab.dom.views()[0] === "changed")
  expect(tab.dom.visible("journal-unavailable")).toBe(false)
})

// DS-004 "First milestone": from the heading of a Session whose history is unavailable here, opened from the rail, Shift+Tab reaches Back to Sessions. Every other heading keeps the browser's order.
test("Shift+Tab from the heading of a foreign Session reaches Back to Sessions, and from a Session served here it does not", async () => {
  const { w, tab } = await open([here("ses_a1", 1000), away("ses_b1", 2000)])
  const shiftTab = () => { let prevented = false; tab.dom.get("h-session").dispatch("keydown", { key: "Tab", shiftKey: true, altKey: false, ctrlKey: false, metaKey: false, preventDefault() { prevented = true } }); return prevented }
  await w.claim("ses_a1", "HERE-CLAIM")
  tab.open("Title ses_a1")
  await until("history", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-view"))
  expect(shiftTab()).toBe(false)
  expect(tab.dom.active).not.toBe(tab.dom.get("back"))
  tab.click("back")
  await until("list", () => tab.dom.views()[0] === "list")
  tab.open("Title ses_b1")
  await until("unavailable here", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-unavailable"))
  expect(shiftTab()).toBe(true)
  expect(tab.dom.active).toBe(tab.dom.get("back"))
})
