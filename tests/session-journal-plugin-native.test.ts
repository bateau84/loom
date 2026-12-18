import { test, expect } from "bun:test"
import { createServer } from "node:net"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { CATALOG_HEADER, startDashboardListener } from "../src/dashboard-listener.js"
import { releasedFact } from "../src/engineering-history.js"
import type { SessionJournal } from "../src/session-journal.js"
import { ENTRY_HANDLE_CHARS, type SessionCatalog } from "../src/session-catalog.js"
import type { SessionWitness } from "../src/session-witness.js"
import { coreWithPlacement } from "./helpers/placement.js"
import { NativeRejection, registeredLoom } from "./helpers/registered-loom.js"
import { SessionNotFoundError } from "@opencode/protocol/errors"

// ADR-005 section B and ADR-007 through the REAL core setup closure, the REAL listener and
// the REAL hooks and Loom tools a host drives. Only the host's native Session
// API is a fixture. Programmatic and browser readers see the same projection.

const config = "agents:\n  author:\n    roles: [implementation]\n  investigator:\n    roles: [research]\ninstructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {incremental: false}\n"
const pageOf = (data: unknown[], next: string | null = null) => ({ data, cursor: { next } })

// An `entry` is a sealed handle (ADR-007): canonical base64url of ciphertext under a per-owner random key, so any three characters, `seq`
// included, occur in one by chance. The sealed sequence number is not a field of the answer, so `seq` is checked everywhere except inside
// a handle that has the handle's own shape; every other forbidden text is still checked on the whole response.
const isHandle = (value: unknown): value is string => typeof value === "string" && value.length >= 40 && value.length <= ENTRY_HANDLE_CHARS
  && /^[A-Za-z0-9_-]+$/.test(value) && Buffer.from(value, "base64url").toString("base64url") === value
const withoutHandles = (text: string) => JSON.stringify(JSON.parse(text), (key, value) => key === "entry" && isHandle(value) ? "<handle>" : value)

async function freePort() {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}

async function owner(hostVersion = "2.5.1") {
  const f = await registeredLoom([{ id: "alpha", name: "alpha", description: "d", content: "Alpha body" }], {
    core: coreWithPlacement().core, versionedHost: true, hostVersion, beforeSetup: async directory => { await writeFile(join(directory, ".loom.yaml"), config) },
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
  const local = (id: string, extra: Record<string, unknown> = {}) => ({ id, projectID: "tool-help", location: { directory: f.directory }, title: `Title ${id.replace(/^ses_/, "")}`, time: { created: 1 }, ...extra })
  const call = async (sessionID: string, agent: string, id: string, tool = "shell", input: unknown = { command: "TOOL-INPUT-SECRET" }, status: "completed" | "error" = "completed") => {
    const event = { sessionID, agent, messageID: "m", id, tool, input }
    await f.hooks.get("execute.before")(event)
    await f.hooks.get("execute.after")(status === "completed" ? { ...event, status, result: { content: "Alpha body", output: "TOOL-OUTPUT-SECRET" } } : { ...event, status, error: { message: "OUTCOME-SECRET" } })
  }
  /** Native list rows, then the catalog's handles for them, in list order. */
  const list = async (...ids: string[]) => {
    // The host's own `get` returns the same record the list row was (a Session's title does not depend on which read asks), unless a test set another.
    for (const id of ids) if (!f.sessions.has(id)) f.sessions.set(id, local(id))
    f.nativePages.set("", pageOf(ids.map(id => f.sessions.get(id) as unknown), "end"))
    f.nativePages.set("end", pageOf([]))
    const page = JSON.parse((await post("/catalog/sessions", {})).text) as { rows: Array<{ handle: string; title: string | null }> }
    return new Map(ids.map((id, index) => [id, page.rows[index]!] as const))
  }
  const facts = (id: string) => {
    const timeline = handles.sessionWitness.timeline(id)
    if (timeline.status !== "available") throw new Error("unavailable")
    return timeline.events.map(releasedFact)
  }
  return { f, handles, post, local, call, list, facts, close: async () => { await listener?.close(); await f.close() } }
}

test("the browser sees the Session's retained facts: what the owner's witness projects, plus the tool, skill and authored text, and nothing native", async () => {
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
    expect(Object.keys(body)).toEqual(["session", "scope", "parent", "children", "facts", "continuation"])
    expect(body.scope).toBe("retained")
    expect(body.session).toEqual(handle)
    expect(body.facts.map((fact: { kind: string; agent: string }) => [fact.kind, fact.agent])).toEqual([
      ["tool-started", "author"], ["tool-finished", "author"], ["tool-started", "investigator"], ["tool-finished", "investigator"],
      ["tool-started", "investigator"], ["tool-finished", "investigator"], ["skill-loaded", "investigator"], ["claim", "author"]])
    // The owner's witness and the retained journal name the same facts, in the same order.
    expect(body.facts.map(({ kind, recorded_at, agent }: { kind: string; recorded_at: string; agent: string }) => ({ kind, recorded_at, agent }))).toEqual(o.facts("ses_main"))
    expect(body.facts.map((fact: object) => Object.keys(fact))).toEqual([
      ["kind", "recorded_at", "agent", "entry", "tool", "dispatch"], ["kind", "recorded_at", "agent", "entry", "tool", "status", "dispatch"],
      ["kind", "recorded_at", "agent", "entry", "tool", "dispatch"], ["kind", "recorded_at", "agent", "entry", "tool", "status", "dispatch"],
      ["kind", "recorded_at", "agent", "entry", "tool", "dispatch"], ["kind", "recorded_at", "agent", "entry", "tool", "status", "dispatch"],
      ["kind", "recorded_at", "agent", "entry", "skill"], ["kind", "recorded_at", "agent", "entry", "excerpt", "truncated"]])
    expect(body.facts[3]).toMatchObject({ tool: "TOOL-NAME-SECRET", status: "error" })
    // None of these tools is exactly `subagent`, so none is a dispatch and none carries an outcome.
    expect(body.facts.filter((fact: { dispatch?: unknown }) => "dispatch" in fact).map((fact: { dispatch: unknown }) => fact.dispatch)).toEqual(Array(6).fill(null))
    expect(body.facts[6]).toMatchObject({ skill: "alpha" })
    expect(body.facts[7]).toMatchObject({ excerpt: "CLAIM-TEXT-SECRET", truncated: false })
    // Never a tool input, output or error text, skill text, a digest, a native identifier or a path.
    for (const secret of ["TOOL-INPUT-SECRET", "TOOL-OUTPUT-SECRET", "OUTCOME-SECRET", "Alpha body", "ses_main", "tool-help", o.f.directory, "record_id", "\"id\"", "digest", "sha256"])
      expect(answer.text).not.toContain(secret)
    expect(withoutHandles(answer.text)).not.toContain("seq")
    // Programmatic and browser readers also agree after more activity.
    await o.call("ses_main", "author", "c4")
    const later = JSON.parse((await o.post("/catalog/session/timeline", { handle: handle.handle })).text)
    expect(later.facts.map(({ kind, recorded_at, agent }: { kind: string; recorded_at: string; agent: string }) => ({ kind, recorded_at, agent }))).toEqual(o.facts("ses_main"))
  } finally { await o.close() }
})

test("the sequence check passes a real handle that happens to spell it, and still fails a seq field at any depth or any other seq text", async () => {
  const o = await owner()
  try {
    const rows = await o.list("ses_main")
    await o.call("ses_main", "author", "c1")
    const text = (await o.post("/catalog/session/timeline", { handle: rows.get("ses_main")!.handle })).text
    const body = JSON.parse(text), entry: string = body.facts[0].entry
    expect(isHandle(entry)).toBe(true)
    expect(withoutHandles(text)).not.toContain("seq") // The real response.
    // Positive control: a handle of the same length and alphabet that spells `seq`. A plain substring test rejects it; this one does not.
    const spelled = "seq" + entry.slice(3)
    expect(isHandle(spelled)).toBe(true)
    const collision = text.replace(entry, spelled)
    expect(collision).toContain("seq")
    expect(withoutHandles(collision)).not.toContain("seq")
    // Negative controls on the same real body: each real handle stays in place, and one `seq` is added where it must not be.
    const inject = (change: (copy: any) => void) => { const copy = JSON.parse(text); change(copy); return withoutHandles(JSON.stringify(copy)) }
    for (const [shape, change] of [
      ["a field of a fact", (copy: any) => { copy.facts[0].seq = 7 }],
      ["a field nested in an array in a fact", (copy: any) => { copy.facts[0].extra = { list: [{ seq: 7 }] } }],
      ["a field of the answer", (copy: any) => { copy.seq = 7 }],
      ["a fact's text value", (copy: any) => { copy.facts[0].tool = "seq" }],
      ["an entry that is not shaped like a handle", (copy: any) => { copy.facts[0].entry = "seq" }],
    ] as const) expect([shape, inject(change).includes("seq")]).toEqual([shape, true])
  } finally { await o.close() }
})

test("an entry opens through the real plugin: the host's status for the call, its paired start, the skill content check and the agent's own text, never an input, output or native text", async () => {
  const o = await owner()
  try {
    const rows = await o.list("ses_main")
    const session = rows.get("ses_main")!.handle
    await o.call("ses_main", "investigator", "c1", "TOOL-NAME", { query: "TOOL-INPUT-SECRET" }, "error")
    await o.call("ses_main", "investigator", "c2", "skill", { id: "alpha" })
    await o.f.invoke("record", { operation: "add", kind: "claim", statement: "CLAIM-TEXT" }, "ses_main", "author")
    const body = JSON.parse((await o.post("/catalog/session/timeline", { handle: session })).text)
    const open = async (index: number) => JSON.parse((await o.post("/catalog/session/entry", { handle: session, entry: body.facts[index].entry })).text)
    const failed = await open(1)
    expect(Object.keys(failed)).toEqual(["session", "entry"])
    expect(failed.entry).toMatchObject({ kind: "tool-finished", agent: "investigator", tool: "TOOL-NAME", status: "error", matched: true, unmatched: null, work: null })
    expect(failed.entry.start).toMatchObject({ session: null, kind: "tool-started" })
    expect((await open(0)).entry).toMatchObject({ kind: "tool-started", tool: "TOOL-NAME", capture_gap: false, finish: { kind: "tool-finished" } })
    // The skill's own loader call and the receipt Loom recorded for it, including whether the installed text was in the result.
    const kinds = body.facts.map((fact: { kind: string }) => fact.kind)
    expect(kinds).toEqual(["tool-started", "tool-finished", "tool-started", "tool-finished", "skill-loaded", "claim"])
    expect((await open(4)).entry).toMatchObject({ kind: "skill-loaded", skill: "alpha", content_check: "included" })
    expect((await open(5)).entry).toMatchObject({ kind: "claim", agent: "author", text: "CLAIM-TEXT", references: [], links: [] })
    for (const index of [0, 1, 4, 5]) for (const secret of ["TOOL-INPUT-SECRET", "OUTCOME-SECRET", "TOOL-OUTPUT-SECRET", "Alpha body", "ses_main", o.f.directory, "record_id", "digest"])
      expect(JSON.stringify(await open(index))).not.toContain(secret)
    // The entry is accepted only with its own Session's handle, and a forged one is the one unavailable answer.
    const other = (await o.list("ses_main", "ses_other")).get("ses_other")!.handle
    expect((await o.post("/catalog/session/entry", { handle: other, entry: body.facts[0].entry })).text).toBe('{"status":"unavailable"}')
    expect((await o.post("/catalog/session/entry", { handle: session, entry: "A".repeat(80) })).text).toBe('{"status":"unavailable"}')
  } finally { await o.close() }
})

// Profiled versions with the dashboard-family capability (ADR-012): the exact 2.5.1 and 2.6.1 reviewed hosts.
for (const hostVersion of ["2.5.1", "2.6.1"]) test(`a real child Session and its parent link both ways on the qualified host ${hostVersion}, and a fork links to nothing`, async () => {
  const o = await owner(hostVersion)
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
    // No link names a native ID or anything but a handle and a title.
    expect(JSON.stringify([parent, child])).not.toMatch(/ses_|parentID|fork/)
  } finally { await o.close() }
})

test("a host version without a dashboard-family profile reads no family and releases no link, while the facts still show", async () => {
  for (const hostVersion of ["2.2.6", "2.5.0", "2.5.2", "2.5.1-rc1", "2.6.0", "2.6.2", "2.6.1-rc1", "2.7.0", "3.0.0"]) {
    const o = await owner(hostVersion)
    try {
      o.f.sessions.set("ses_child", o.local("ses_child", { parentID: "ses_parent" }))
      const rows = await o.list("ses_parent", "ses_child")
      await o.call("ses_parent", "author", "c1"); await o.call("ses_child", "investigator", "c2")
      o.f.sessionReads.length = 0
      const parent = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_parent")!.handle })).text)
      const child = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_child")!.handle })).text)
      // Only each requested Session's own admission read (made on every host): no family read, no link.
      expect({ hostVersion, reads: o.f.sessionReads, children: parent.children, parent: child.parent, facts: parent.facts.length }).toEqual({ hostVersion, reads: ["ses_parent", "ses_child"], children: [], parent: null, facts: 2 })
    } finally { await o.close() }
  }
  // Positive control on each qualified host: the same fixture reads and links.
  for (const hostVersion of ["2.5.1", "2.6.1"]) {
    const o = await owner(hostVersion)
    try {
      o.f.sessions.set("ses_child", o.local("ses_child", { parentID: "ses_parent" }))
      const rows = await o.list("ses_parent", "ses_child")
      await o.call("ses_parent", "author", "c1"); await o.call("ses_child", "investigator", "c2")
      o.f.sessionReads.length = 0
      expect(JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_child")!.handle })).text).parent).toEqual(rows.get("ses_parent")!)
      expect(o.f.sessionReads.length).toBeGreaterThan(0)
    } finally { await o.close() }
  }
})

// A Session the host no longer has. At 2.6.1 the Promise client rejects `session.get` with the protocol's `SessionNotFoundError`
// (`{ _tag: "SessionNotFoundError", sessionID, message: "Session not found: <id>" }`, from `@opencode/protocol/errors`); 2.5.1 rejected with
// whatever the host's own error was. Admission treats every rejection, whatever its shape, as "not admitted" and keeps no reason.
const missing = (id: string): Array<[string, unknown]> => [
  ["the protocol's SessionNotFoundError", new SessionNotFoundError({ sessionID: id, message: `Session not found: ${id}` })],
  ["the same tagged value rejected as a plain object", new NativeRejection({ _tag: "SessionNotFoundError", sessionID: id, message: `Session not found: ${id}` })],
  ["a plain Error carrying only the message", new Error(`Session not found: ${id}`)],
  ["a rejected string", new NativeRejection(`Session not found: ${id}`)],
  ["a rejected undefined", new NativeRejection(undefined)],
]
for (const hostVersion of ["2.5.1", "2.6.1"]) test(`on ${hostVersion} a Session the host reports missing, in any rejection shape, is not admitted by the catalog or the journal; present Sessions and the list's trailing empty page are unaffected`, async () => {
  const o = await owner(hostVersion)
  try {
    const rows = await o.list("ses_parent", "ses_gone") // `list` ends with the host's usual trailing empty page after the last row
    await o.call("ses_parent", "author", "c1"); await o.call("ses_gone", "investigator", "c2")
    const gone = rows.get("ses_gone")!.handle
    expect(JSON.parse((await o.post("/catalog/session/timeline", { handle: gone })).text).scope).toBe("retained")
    for (const [shape, rejection] of missing("ses_gone")) {
      o.f.sessions.set("ses_gone", rejection)
      expect([shape, await o.handles.dashboardCatalog.select(gone)]).toEqual([shape, "unavailable"])
      const body = JSON.parse((await o.post("/catalog/session/timeline", { handle: gone })).text)
      // Not admitted: no title, only what this instance witnessed, and nothing of the rejection reaches the browser.
      expect([shape, body.scope]).toEqual([shape, "this-instance"])
      expect(JSON.stringify(body)).not.toMatch(/SessionNotFoundError|not found|ses_gone|Title /)
      // The Session that is there is still admitted, in the same run.
      expect([shape, await o.handles.dashboardCatalog.select(rows.get("ses_parent")!.handle)]).toEqual([shape, { title: "Title parent" }])
    }
    // Present again (the host has it back): admitted again, with no memory of the refusal.
    o.f.sessions.set("ses_gone", o.local("ses_gone"))
    expect(await o.handles.dashboardCatalog.select(gone)).toEqual({ title: "Title gone" })
    // The catalog's own page still lists it (a list row is not an admission read) and ends at the trailing empty page without a second pass.
    const page = JSON.parse((await o.post("/catalog/sessions", {})).text) as { rows: unknown[] }
    expect(page.rows).toHaveLength(2)
  } finally { await o.close() }
})

test("after the Session moves, only the facts and links this instance itself recorded stay (the user's occurrence rule); the catalog's own check refuses it", async () => {
  const o = await owner("2.5.1")
  try {
    o.f.sessions.set("ses_child", o.local("ses_child", { parentID: "ses_parent" }))
    const rows = await o.list("ses_parent", "ses_child")
    await o.call("ses_parent", "author", "c1"); await o.call("ses_child", "investigator", "c2")
    const before = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_parent")!.handle })).text)
    expect(before.scope).toBe("retained")
    // The child moves to another Location and is renamed; the parent is deleted.
    o.f.sessions.set("ses_child", o.local("ses_child", { parentID: "ses_parent", title: "renamed", location: { directory: `${o.f.directory}-elsewhere` } }))
    o.f.sessions.set("ses_parent", new Error("Session not found"))
    expect(await o.handles.dashboardCatalog.select(rows.get("ses_child")!.handle)).toBe("unavailable")
    expect(await o.handles.dashboardCatalog.select(rows.get("ses_parent")!.handle)).toBe("unavailable")
    const child = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_child")!.handle })).text)
    const parent = JSON.parse((await o.post("/catalog/session/timeline", { handle: rows.get("ses_parent")!.handle })).text)
    // Neither is admitted now, and both were witnessed: exactly the witnessed facts, with kind, recorded time and agent only.
    expect([child.scope, parent.scope]).toEqual(["this-instance", "this-instance"])
    expect(child.facts).toHaveLength(2)
    expect(child.parent).toEqual({ handle: rows.get("ses_parent")!.handle, title: null }) // Existence of the parent is not a dependency of the link; neither Session is admitted, so no title.
    expect(parent.facts).toEqual(before.facts.map(({ kind, recorded_at, agent }: { kind: string; recorded_at: string; agent: string }) => ({ kind, recorded_at, agent })))
    expect(parent.children).toEqual([{ handle: rows.get("ses_child")!.handle, title: null }])
    expect(JSON.stringify([child, parent])).not.toContain("Title ") // Only an admitting read names a Session by title: not this instance's fallback.
    // The one qualification names no reason, and nothing about the move or the deletion is in the answer.
    expect(JSON.stringify([child, parent])).not.toMatch(/moved|delet|elsewhere|renamed|entry/)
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
