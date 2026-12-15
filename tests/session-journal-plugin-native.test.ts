import { test, expect } from "bun:test"
import { createServer } from "node:net"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import core from "../src/plugin.js"
import { CATALOG_HEADER, startDashboardListener } from "../src/dashboard-listener.js"
import { releasedFact } from "../src/engineering-history.js"
import type { SessionJournal } from "../src/session-journal.js"
import type { SessionCatalog } from "../src/session-catalog.js"
import type { SessionWitness } from "../src/session-witness.js"
import { registeredLoom } from "./helpers/registered-loom.js"

// ADR-005 section B through the REAL core setup closure, the REAL listener and
// the REAL hooks and Loom tools a host drives. Only the host's native Session
// API is a fixture. Programmatic and browser readers see the same projection.

const config = "agents:\n  author:\n    roles: [implementation]\n  investigator:\n    roles: [research]\ninstructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {incremental: false}\n"
const pageOf = (data: unknown[], next: string | null = null) => ({ data, cursor: { next } })

async function freePort() {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}

async function owner(hostVersion = "2.5.1") {
  const f = await registeredLoom([{ id: "alpha", name: "alpha", description: "d", content: "Alpha body" }], {
    core, versionedHost: true, hostVersion, beforeSetup: async directory => { await writeFile(join(directory, ".loom.yaml"), config) },
  })
  f.skills.set("alpha", { id: "alpha", name: "alpha", description: "d", content: "Alpha body" })
  const handles = f.cleanup as unknown as { dashboardCatalog: SessionCatalog; dashboardJournal: SessionJournal; sessionWitness: SessionWitness }
  const port = await freePort()
  const listener = await startDashboardListener(port, { catalog: handles.dashboardCatalog, journal: handles.dashboardJournal })
  const origin = `http://127.0.0.1:${port}`
  const post = async (path: string, body: object) => {
    const response = await fetch(`${origin}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body: JSON.stringify(body) })
    return { status: response.status, text: await response.text() }
  }
  const local = (id: string, extra: Record<string, unknown> = {}) => ({ id, projectID: "tool-help", location: { directory: f.directory }, title: `title of ${id}`, time: { created: 1 }, ...extra })
  const call = async (sessionID: string, agent: string, id: string, tool = "shell", input: unknown = { command: "TOOL-INPUT-SECRET" }, status: "completed" | "error" = "completed") => {
    const event = { sessionID, agent, messageID: "m", id, tool, input }
    await f.hooks.get("execute.before")(event)
    await f.hooks.get("execute.after")(status === "completed" ? { ...event, status, result: { content: "Alpha body", output: "TOOL-OUTPUT-SECRET" } } : { ...event, status, error: { message: "OUTCOME-SECRET" } })
  }
  /** Native list rows, then the catalog's handles for them, in list order. */
  const list = async (...ids: string[]) => {
    f.nativePages.set("", pageOf(ids.map(id => (f.sessions.get(id) ?? local(id)) as unknown), "end"))
    f.nativePages.set("end", pageOf([]))
    const page = JSON.parse((await post("/catalog/sessions", {})).text) as { rows: Array<{ handle: string; label: string }> }
    return new Map(ids.map((id, index) => [id, page.rows[index]!] as const))
  }
  const facts = (id: string) => {
    const timeline = handles.sessionWitness.timeline(id)
    if (timeline.status !== "available") throw new Error("unavailable")
    return timeline.events.map(releasedFact)
  }
  return { f, handles, post, local, call, list, facts, close: async () => { await listener?.close(); await f.close() } }
}

test("the browser sees exactly the owner's own projection, with the configured agent per fact and nothing else", async () => {
  const o = await owner()
  try {
    const rows = await o.list("ses_main")
    const handle = rows.get("ses_main")!
    await o.call("ses_main", "author", "c1")
    await o.call("ses_main", "investigator", "c2", "TOOL-NAME-SECRET", { query: "TOOL-INPUT-SECRET" }, "error") // An agent switch in the same Session.
    await o.call("ses_main", "investigator", "c3", "skill", { id: "alpha" })
    await o.f.invoke("record", { operation: "add", kind: "claim", statement: "CLAIM-TEXT-SECRET" }, "ses_main", "author")
    const answer = await o.post("/catalog/session/timeline", { handle: handle.handle })
    expect(answer.status).toBe(200)
    const body = JSON.parse(answer.text)
    expect(Object.keys(body)).toEqual(["session", "parent", "children", "facts", "continuation"])
    expect(body.session).toEqual(handle)
    expect(body.facts.map((fact: { kind: string; agent: string }) => [fact.kind, fact.agent])).toEqual([
      ["tool-started", "author"], ["tool-finished", "author"], ["tool-started", "investigator"], ["tool-finished", "investigator"],
      ["tool-started", "investigator"], ["tool-finished", "investigator"], ["skill-loaded", "investigator"], ["claim", "author"]])
    // The same fixed facts come from the owner's programmatic projection: one projection, two readers.
    expect(body.facts).toEqual(o.facts("ses_main"))
    for (const fact of body.facts) expect(Object.keys(fact)).toEqual(["kind", "recorded_at", "agent"])
    for (const secret of ["TOOL-NAME-SECRET", "TOOL-INPUT-SECRET", "TOOL-OUTPUT-SECRET", "OUTCOME-SECRET", "CLAIM-TEXT-SECRET", "alpha", "Alpha body", "shell", "completed", "ses_main", "tool-help", o.f.directory, "record_id", "seq", "\"id\""])
      expect(answer.text).not.toContain(secret)
    // Programmatic and browser readers also agree after more activity.
    await o.call("ses_main", "author", "c4")
    expect(JSON.parse((await o.post("/catalog/session/timeline", { handle: handle.handle })).text).facts).toEqual(o.facts("ses_main"))
  } finally { await o.close() }
})

test("a real child Session and its parent link both ways on the qualified host, and a fork links to nothing", async () => {
  const o = await owner("2.5.1")
  try {
    o.f.sessions.set("ses_child", o.local("ses_child", { parentID: "ses_parent" }))
    o.f.sessions.set("ses_fork", o.local("ses_fork", { fork: { sessionID: "ses_parent", boundary: "end" } }))
    o.f.sessions.set("ses_lone", o.local("ses_lone"))
    const rows = await o.list("ses_parent", "ses_child", "ses_fork", "ses_lone")
    for (const [session, agent] of [["ses_parent", "author"], ["ses_child", "investigator"], ["ses_fork", "investigator"], ["ses_lone", "author"]] as const) await o.call(session, agent, "c-" + session)
    const parent = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_parent")!.handle })).text)
    expect(parent.children).toEqual([rows.get("ses_child")!])
    expect(parent.parent).toBeNull()
    const child = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_child")!.handle })).text)
    expect(child.parent).toEqual(rows.get("ses_parent")!)
    expect(child.facts.every((fact: { agent: string }) => fact.agent === "investigator")).toBe(true)
    for (const alone of ["ses_fork", "ses_lone"]) {
      const body = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get(alone)!.handle })).text)
      expect([body.parent, body.children]).toEqual([null, []])
    }
    // No link names a native ID or anything but a handle and "Session N".
    expect(JSON.stringify([parent, child])).not.toMatch(/ses_|parentID|fork/)
  } finally { await o.close() }
})

test("a host other than the exact qualified one reads no family and releases no link, while the facts still show", async () => {
  for (const hostVersion of ["2.2.6", "2.5.0", "2.5.2", "2.5.1-rc1", "3.0.0"]) {
    const o = await owner(hostVersion)
    try {
      o.f.sessions.set("ses_child", o.local("ses_child", { parentID: "ses_parent" }))
      const rows = await o.list("ses_parent", "ses_child")
      await o.call("ses_parent", "author", "c1"); await o.call("ses_child", "investigator", "c2")
      o.f.sessionReads.length = 0
      const parent = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_parent")!.handle })).text)
      const child = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_child")!.handle })).text)
      expect({ hostVersion, reads: o.f.sessionReads, children: parent.children, parent: child.parent, facts: parent.facts.length }).toEqual({ hostVersion, reads: [], children: [], parent: null, facts: 2 })
    } finally { await o.close() }
  }
  // Positive control on the qualified host: the same fixture reads and links.
  const o = await owner("2.5.1")
  try {
    o.f.sessions.set("ses_child", o.local("ses_child", { parentID: "ses_parent" }))
    const rows = await o.list("ses_parent", "ses_child")
    await o.call("ses_parent", "author", "c1"); await o.call("ses_child", "investigator", "c2")
    o.f.sessionReads.length = 0
    expect(JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_child")!.handle })).text).parent).toEqual(rows.get("ses_parent")!)
    expect(o.f.sessionReads.length).toBeGreaterThan(0)
  } finally { await o.close() }
})

test("after the Session moves, the facts and links this instance recorded stay; the catalog's own check refuses it", async () => {
  const o = await owner("2.5.1")
  try {
    o.f.sessions.set("ses_child", o.local("ses_child", { parentID: "ses_parent" }))
    const rows = await o.list("ses_parent", "ses_child")
    await o.call("ses_parent", "author", "c1"); await o.call("ses_child", "investigator", "c2")
    const before = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_parent")!.handle })).text)
    // The child moves to another Location and is renamed; the parent is deleted.
    o.f.sessions.set("ses_child", o.local("ses_child", { parentID: "ses_parent", title: "renamed", location: { directory: `${o.f.directory}-elsewhere` } }))
    o.f.sessions.set("ses_parent", new Error("Session not found"))
    expect(await o.handles.dashboardCatalog.select(rows.get("ses_child")!.handle)).toBe("unavailable")
    expect(await o.handles.dashboardCatalog.select(rows.get("ses_parent")!.handle)).toBe("unavailable")
    const child = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_child")!.handle })).text)
    const parent = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_parent")!.handle })).text)
    expect(child.facts).toHaveLength(2)
    expect(child.parent).toEqual(rows.get("ses_parent")!) // Existence of the parent is not a dependency of the link.
    expect(parent.facts).toEqual(before.facts)
    expect(parent.children).toEqual([rows.get("ses_child")!])
    // Activity the moved Session does in its new Location is that Location's, never added here.
    expect(o.facts("ses_child")).toHaveLength(2)
  } finally { await o.close() }
})

test("once the owner's lifetime ends every journal request is the one unavailable answer", async () => {
  const o = await owner()
  const rows = await o.list("ses_main")
  await o.call("ses_main", "author", "c1")
  const handle = rows.get("ses_main")!.handle
  const open = await o.post("/catalog/session/timeline", { handle })
  expect(JSON.parse(open.text).facts).toHaveLength(2)
  // Only the core is stopped, as the host does; the listener stays up to show what it answers.
  await o.f.cleanup()
  expect(await o.post("/catalog/session/timeline", { handle })).toEqual({ status: 200, text: '{"status":"unavailable"}' })
  expect(await o.post("/catalog/session/timeline", { handle: "a".repeat(64) })).toEqual({ status: 200, text: '{"status":"unavailable"}' })
  await o.close().catch(() => {})
})
