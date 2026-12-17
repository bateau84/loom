import { test, expect } from "bun:test"
import { createServer } from "node:net"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { CATALOG_HEADER, startDashboardListener } from "../src/dashboard-listener.js"
import type { SessionActions } from "../src/session-actions.js"
import type { SessionCatalog } from "../src/session-catalog.js"
import { UNAVAILABLE_BODY } from "../src/session-journal.js"
import { coreWithPlacement } from "./helpers/placement.js"
import { registeredLoom } from "./helpers/registered-loom.js"

// ADR-006 through the REAL core setup closure, the REAL listener and the REAL
// Loom tools a host drives (loom_action, loom_plan, loom_context, loom_record).
// Only the host's native Session API is a fixture. Every Action, Plan, selection
// and report below is written by a tool call, with the Session and agent the
// host's tool context supplies; nothing is inserted into the Store by hand.

const config = "agents:\n  author:\n    roles: [implementation]\n  investigator:\n    roles: [research]\ninstructions: {enabled: false}\nledger: {capture: off}\nlearning: {incremental: false}\n"
const pageOf = (data: unknown[], next: string | null = null) => ({ data, cursor: { next } })

async function freePort() {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}

async function owner(directory: string) {
  const f = await registeredLoom([], { core: coreWithPlacement().core, versionedHost: true, hostVersion: "2.5.1", directory, beforeSetup: async dir => { await writeFile(join(dir, ".loom.yaml"), config) } })
  const cleanup = f.cleanup as unknown as { dashboardCatalog: SessionCatalog; dashboardActions: SessionActions }
  const port = await freePort()
  const listener = await startDashboardListener(port, { catalog: cleanup.dashboardCatalog, actions: cleanup.dashboardActions })
  const origin = `http://127.0.0.1:${port}`
  const post = async (path: string, body: object) => {
    const response = await fetch(`${origin}${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body: JSON.stringify(body) })
    return { status: response.status, text: await response.text() }
  }
  const tool = async (name: string, input: unknown, session: string, agent = "author") => (await f.invoke(name, input, session, agent)).result
  /** The catalog's handles for these native Sessions, in list order. */
  const handles = async (...ids: string[]) => {
    f.nativePages.set("", pageOf(ids.map(id => ({ id, projectID: "tool-help", location: { directory: f.directory }, title: `title of ${id}`, time: { created: 1 } })), "end"))
    f.nativePages.set("end", pageOf([]))
    const page = JSON.parse((await post("/catalog/sessions", {})).text) as { rows: Array<{ handle: string }> }
    return new Map(ids.map((id, index) => [id, page.rows[index]!.handle] as const))
  }
  const list = async (handle: string) => JSON.parse((await post("/catalog/session/actions", { handle })).text)
  const plan = async (handle: string, action: string) => JSON.parse((await post("/catalog/session/plan", { handle, action })).text)
  return { f, cleanup, post, tool, handles, list, plan, close: async () => { await listener?.close(); await f.close() } }
}
const withDirectory = async <T>(body: (directory: string) => Promise<T>) => {
  const directory = await mkdtemp(join(tmpdir(), "loom-actions-plugin-"))
  try { return await body(directory) } finally { await rm(directory, { recursive: true, force: true }) }
}
/** A task's report link: the reporter's Session handle and a sealed entry handle (ADR-007 section 4). */
const LINK = { session: expect.stringMatching(/^[a-f0-9]{64}$/), entry: expect.stringMatching(/^[A-Za-z0-9_-]{40,256}$/) }
const nodes = [
  { id: "m1", kind: "phase", title: "Milestone: Fix (v2) & CASE" },
  { id: "work", kind: "task", title: "Worker — «quoted»", parent: "m1", outcome: "Outcome text", criteria: ["Observable"], skills: ["golang-testing"] },
  { id: "plain", kind: "task", title: "Plain task", parent: "m1" },
]

test("a planning-only Session, two Plans in one Session and an unplanned Session are told apart by the tools' own writes", async () => {
  await withDirectory(async directory => {
    const o = await owner(directory)
    try {
      // ses_plan only plans: loom_action create selects, loom_plan save records the saving Session, then the selection is cleared.
      const first = await o.tool("action", { operation: "create", title: "Plan only: Fix cache", goal: "Make TTL honest" }, "ses_plan")
      await o.tool("plan", { operation: "save", action_id: first.id, expected_revision: 0, nodes }, "ses_plan", "author")
      await o.tool("context", { clear: true }, "ses_plan")
      // ses_two works under two Actions, each with its own Plan; the second Plan was saved by another Session.
      const a = await o.tool("action", { operation: "create", title: "Alpha", goal: "A" }, "ses_two")
      await o.tool("plan", { operation: "save", action_id: a.id, expected_revision: 0, nodes: [{ id: "a1", kind: "task", title: "Alpha one" }] }, "ses_two")
      const b = await o.tool("action", { operation: "create", title: "Beta", goal: "B" }, "ses_other", "investigator")
      await o.tool("plan", { operation: "save", action_id: b.id, expected_revision: 0, nodes: [{ id: "b1", kind: "task", title: "Beta one" }, { id: "b2", kind: "task", title: "Beta two" }] }, "ses_other", "investigator")
      await o.tool("context", { action_id: b.id, node_id: "b1" }, "ses_two")
      await o.tool("record", { operation: "add", kind: "claim", statement: "CLAIM-TEXT-SECRET" }, "ses_two")
      const rows = await o.handles("ses_plan", "ses_two", "ses_other", "ses_none")

      const planning = await o.list(rows.get("ses_plan")!)
      expect(planning.actions).toHaveLength(1)
      expect(planning.actions[0]).toMatchObject({ title: "Plan only: Fix cache", goal: "Make TTL honest", state: "active", ties: ["plan-save"], plan: { state: "saved", revision: 1 } })
      const read = await o.plan(rows.get("ses_plan")!, planning.actions[0].handle)
      // The same names and details the Plan tool reads back, as saved.
      const saved = (await o.tool("plan", { operation: "read", action_id: first.id }, "ses_plan")).nodes
      expect(read.plan.nodes.map(({ progress: _p, ...rest }: { progress: unknown }) => rest)).toEqual(saved)
      expect(read.plan).toMatchObject({ state: "saved", revision: 1, saved_by: "author", progress: "shown" })

      const two = await o.list(rows.get("ses_two")!)
      // Alpha: ses_two saved its Plan (the selection moved on to Beta). Beta: recorded activity and the current selection;
      // its Plan was saved by another Session. Both are listed, neither is defaulted, each Plan is its own.
      const byTitle = Object.fromEntries(two.actions.map((x: { title: string }) => [x.title, x]))
      expect(Object.keys(byTitle).sort()).toEqual(["Alpha", "Beta"])
      expect(byTitle.Alpha.ties).toEqual(["plan-save"])
      expect(byTitle.Beta.ties).toEqual(["activity", "selection"])
      expect((await o.plan(rows.get("ses_two")!, byTitle.Alpha.handle)).plan.nodes.map((n: { title: string }) => n.title)).toEqual(["Alpha one"])
      expect((await o.plan(rows.get("ses_two")!, byTitle.Beta.handle)).plan).toMatchObject({ saved_by: "investigator" })
      expect((await o.plan(rows.get("ses_two")!, byTitle.Beta.handle)).plan.nodes.map((n: { title: string }) => n.title)).toEqual(["Beta one", "Beta two"])

      // Nothing tied: the list is empty, with no Plan control to offer and no hint of the other Sessions' Actions.
      expect(await o.list(rows.get("ses_none")!)).toMatchObject({ actions: [], continuation: null })
      // The other Session's Action handle is not accepted with this Session's handle.
      expect((await o.post("/catalog/session/plan", { handle: rows.get("ses_none")!, action: byTitle.Alpha.handle })).text).toBe(UNAVAILABLE_BODY)
      for (const text of [JSON.stringify(planning), JSON.stringify(two)]) for (const secret of ["CLAIM-TEXT-SECRET", first.id, a.id, b.id, "ses_", "tool-help", directory]) expect(text).not.toContain(secret)
    } finally { await o.close() }
  })
})

test("complete at r1, reopen at r2, save r3: the task stays open and the reopening is attributed to r2", async () => {
  await withDirectory(async directory => {
    const o = await owner(directory)
    try {
      const action = await o.tool("action", { operation: "create", title: "Reopen", goal: "g" }, "ses_s")
      await o.tool("plan", { operation: "save", action_id: action.id, expected_revision: 0, nodes }, "ses_s")
      const ctx = await o.tool("context", { action_id: action.id, node_id: "work" }, "ses_s")
      const completion = await o.tool("record", { operation: "complete", work_ref: ctx.work_ref, statement: "COMPLETION-TEXT-SECRET" }, "ses_s", "author")
      const rows = await o.handles("ses_s")
      const handle = (await o.list(rows.get("ses_s")!)).actions[0].handle
      const task = async () => (await o.plan(rows.get("ses_s")!, handle)).plan.nodes.find((n: { id: string }) => n.id === "work").progress
      expect(await task()).toEqual({ state: "reported-complete", last_report: { kind: "completion", revision: 1, agent: "author", recorded_at: completion.created_at, entry: LINK } })
      await o.tool("plan", { operation: "save", action_id: action.id, expected_revision: 1, nodes: nodes.map(n => n.id === "plain" ? { ...n, title: "Plain task r2" } : n) }, "ses_s")
      const reopening = await o.tool("record", { operation: "reopen", statement: "REOPEN-TEXT-SECRET" }, "ses_s", "investigator")
      await o.tool("plan", { operation: "save", action_id: action.id, expected_revision: 2, nodes: nodes.map(n => n.id === "plain" ? { ...n, title: "Plain task r3" } : n) }, "ses_s")
      const after = await o.plan(rows.get("ses_s")!, handle)
      expect(after.plan.revision).toBe(3)
      expect(await task()).toEqual({ state: "open", last_report: { kind: "reopen", revision: 2, agent: "investigator", recorded_at: reopening.created_at, entry: LINK } })
      // The same state loom_record progress reports, and no report text.
      const progress = (await o.tool("record", { operation: "query", view: "progress" }, "ses_s")).items.find((p: { node_id: string }) => p.node_id === "work")
      expect(progress.state).toBe("open")
      expect(JSON.stringify(after)).not.toMatch(/COMPLETION-TEXT-SECRET|REOPEN-TEXT-SECRET/)
    } finally { await o.close() }
  })
})

test("after a restart the same Actions and Plans read from the stored work, under new handles", async () => {
  await withDirectory(async directory => {
    const first = await owner(directory)
    let before: unknown, beforeHandle = ""
    try {
      const action = await first.tool("action", { operation: "create", title: "Past work", goal: "Done before the restart" }, "ses_past")
      await first.tool("plan", { operation: "save", action_id: action.id, expected_revision: 0, nodes }, "ses_past")
      const rows = await first.handles("ses_past")
      const listed = await first.list(rows.get("ses_past")!)
      beforeHandle = listed.actions[0].handle
      before = { list: listed, plan: await first.plan(rows.get("ses_past")!, beforeHandle) }
    } finally { await first.close() }
    const second = await owner(directory)
    try {
      const rows = await second.handles("ses_past")
      const listed = await second.list(rows.get("ses_past")!)
      const strip = (value: unknown) => JSON.parse(JSON.stringify(value, (key, v) => key === "handle" ? undefined : v))
      expect(strip({ list: listed, plan: await second.plan(rows.get("ses_past")!, listed.actions[0].handle) })).toEqual(strip(before))
      expect(listed.actions[0].handle).not.toBe(beforeHandle)
      expect((await second.post("/catalog/session/plan", { handle: rows.get("ses_past")!, action: beforeHandle })).text).toBe(UNAVAILABLE_BODY)
    } finally { await second.close() }
  })
})

test("an agent label the registered writer accepts keeps its report valid for progress, context and the Plan detail alike", async () => {
  await withDirectory(async directory => {
    const o = await owner(directory)
    try {
      // The control (a configured-style ID), the A1 boundary (64), the first label past it, the old reader's limit (200, 201) and a long one.
      const labels = { control: "coder", a1: "a".repeat(64), past: "b".repeat(65), l200: "c".repeat(200), l201: "d".repeat(201), long: "e".repeat(5000) }
      const action = await o.tool("action", { operation: "create", title: "Labels", goal: "g" }, "ses_s")
      await o.tool("plan", { operation: "save", action_id: action.id, expected_revision: 0, nodes: Object.keys(labels).map(id => ({ id, kind: "task", title: `Task ${id}` })) }, "ses_s")
      const completed = new Map<string, { created_at: string }>()
      for (const [id, label] of Object.entries(labels)) {
        const ctx = await o.tool("context", { action_id: action.id, node_id: id }, `ses_w_${id}`, label)
        completed.set(id, await o.tool("record", { operation: "complete", work_ref: ctx.work_ref, statement: "done" }, `ses_w_${id}`, label))
      }
      const handle = (await o.handles("ses_s")).get("ses_s")!
      const actionHandle = (await o.list(handle)).actions[0].handle
      // Reader 1 and 2: the shared derivation keeps the original actor of every accepted report.
      const progress = (await o.tool("record", { operation: "query", view: "progress", limit: 50 }, "ses_s")).items as Array<{ node_id: string; state: string; reported_by: string }>
      for (const [id, label] of Object.entries(labels)) {
        expect(progress.find(item => item.node_id === id), id).toMatchObject({ state: "reported-complete", reported_by: label })
        const ctx = await o.tool("context", { action_id: action.id, node_id: id }, `ses_c_${id}`, "author")
        expect(ctx.progress.find((item: { node_id: string }) => item.node_id === id), id).toMatchObject({ state: "reported-complete", reported_by: label })
      }
      // Reader 3: the Plan detail is available, and the display policy (a simple identifier of at most 64 characters, else Agent) applies only here.
      const detail = await o.plan(handle, actionHandle)
      expect(detail.plan).toMatchObject({ state: "saved", progress: "shown" })
      const shown = Object.fromEntries(detail.plan.nodes.map((n: { id: string; progress: { state: string; last_report: { agent: string; recorded_at: string; kind: string; revision: number } } }) => [n.id, n.progress]))
      const display = { control: "coder", a1: labels.a1, past: "Agent", l200: "Agent", l201: "Agent", long: "Agent" }
      for (const [id, agent] of Object.entries(display)) {
        expect(shown[id], id).toEqual({ state: "reported-complete", last_report: { kind: "completion", revision: 1, agent, recorded_at: completed.get(id)!.created_at, entry: LINK } })
      }
      expect(JSON.stringify(detail)).not.toContain(labels.long)
    } finally { await o.close() }
  })
})

test("a label the writer stored keeps its exact characters in every native reader: Unicode, escapes, controls and an unpaired surrogate", async () => {
  await withDirectory(async directory => {
    const o = await owner(directory)
    try {
      // Well-formed and awkward JSON string forms a host could supply, each short enough to display and each long enough not to.
      const labels: Record<string, string> = {
        plain: "Équipe-😀", lone_high: "agent\ud800", lone_low: "agent\udc00", reversed: "x\udc00\ud800y",
        quote_slash: 'a"b\\c/d', control: "a\tb\nc\u0001d", nul: "a\u0000b", separators: "a b c", empty_tail: "Z​",
        long_unicode: "Ünï😀".repeat(80), long_lone: "é".repeat(100) + "\ud83d",
      }
      const action = await o.tool("action", { operation: "create", title: "Exact labels", goal: "g" }, "ses_s")
      await o.tool("plan", { operation: "save", action_id: action.id, expected_revision: 0, nodes: Object.keys(labels).map(id => ({ id, kind: "task", title: `Task ${id}` })) }, "ses_s")
      const written = new Map<string, { id: string; created_at: string }>()
      for (const [id, label] of Object.entries(labels)) {
        const ctx = await o.tool("context", { action_id: action.id, node_id: id }, `ses_w_${id}`, label)
        written.set(id, await o.tool("record", { operation: "complete", work_ref: ctx.work_ref, statement: "done" }, `ses_w_${id}`, label))
      }
      // The writer's own record and the ordinary original ledger read keep each label exactly: that is the standard the readers must meet.
      for (const [id, label] of Object.entries(labels)) {
        const original = (await o.tool("record", { operation: "query", action_id: action.id, record_id: written.get(id)!.id }, "ses_s")).items[0]
        expect(original.agent, id).toBe(label)
      }
      const progress = (await o.tool("record", { operation: "query", view: "progress", limit: 50 }, "ses_s")).items as Array<{ node_id: string; state: string; reported_by: string; reported_at: string }>
      for (const [id, label] of Object.entries(labels)) {
        expect(progress.find(item => item.node_id === id), id).toMatchObject({ state: "reported-complete", reported_by: label, reported_at: written.get(id)!.created_at })
        const ctx = await o.tool("context", { action_id: action.id, node_id: id }, `ses_c_${id}`, "author")
        expect(ctx.progress.find((item: { node_id: string }) => item.node_id === id), id).toMatchObject({ state: "reported-complete", reported_by: label })
      }
      // The Plan alone applies the display rule: a simple identifier of at most 64 characters, otherwise Agent. None of these is one.
      const handle = (await o.handles("ses_s")).get("ses_s")!
      const detail = await o.plan(handle, (await o.list(handle)).actions[0].handle)
      expect(detail.plan.progress).toBe("shown")
      for (const node of detail.plan.nodes as Array<{ id: string; progress: { state: string; last_report: { agent: string; recorded_at: string } } }>)
        expect(node.progress, node.id).toMatchObject({ state: "reported-complete", last_report: { agent: "Agent", recorded_at: written.get(node.id)!.created_at } })
    } finally { await o.close() }
  })
})

test("the browser route and the owner's programmatic read return the same bytes, and a stopped owner answers nothing", async () => {
  await withDirectory(async directory => {
    const o = await owner(directory)
    try {
      const action = await o.tool("action", { operation: "create", title: "Parity", goal: "g" }, "ses_s")
      await o.tool("plan", { operation: "save", action_id: action.id, expected_revision: 0, nodes }, "ses_s")
      const rows = await o.handles("ses_s")
      const handle = rows.get("ses_s")!
      const route = (await o.post("/catalog/session/actions", { handle })).text
      expect(route).toBe(o.cleanup.dashboardActions.list(handle))
      const action0 = JSON.parse(route).actions[0].handle
      expect((await o.post("/catalog/session/plan", { handle, action: action0 })).text).toBe(await new Promise<string>(resolve => void o.cleanup.dashboardActions.plan(handle, action0, resolve)))
      // Only the core stops, as the host does; the listener stays up to show what it answers.
      await o.f.cleanup()
      expect(await o.post("/catalog/session/actions", { handle })).toEqual({ status: 200, text: UNAVAILABLE_BODY })
      expect(await o.post("/catalog/session/plan", { handle, action: action0 })).toEqual({ status: 200, text: UNAVAILABLE_BODY })
      expect(o.cleanup.dashboardActions.list(handle)).toBe(UNAVAILABLE_BODY)
    } finally { await o.close().catch(() => {}) }
  })
})
