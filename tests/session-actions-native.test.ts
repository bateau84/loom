import { test, expect, setSystemTime } from "bun:test"
import { Database } from "bun:sqlite"
import { createServer } from "node:net"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { workReference } from "../src/collaboration.js"
import { CATALOG_HEADER, startDashboardListener } from "../src/dashboard-listener.js"
import { SESSION_ACTIONS_LIMITS } from "../src/engineering-history.js"
import { ACTION_HANDLE_BOUND, ACTIONS_CONTINUATION_BOUND, createSessionActions, type SessionActions } from "../src/session-actions.js"
import { releasedPlan, type JournalTarget } from "../src/retained-journal.js"
import { UNAVAILABLE_BODY } from "../src/session-journal.js"
import { SemanticReaderUnavailable } from "../src/semantic-reader.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store } from "../src/store.js"
import type { Action, Actor, PlanNode } from "../src/model.js"
import { nativeInventory } from "./helpers/fake-native-inventory.js"
import { routeSite } from "./helpers/route-site.js"
import { witnessedJournal } from "./helpers/witnessed-journal.js"

// ADR-006 (as corrected at a992c99) through the REAL Store, ledger file, owner
// module, EngineeringHistory projection and listener. Only the native Session
// list is a fixture. Actions, Plans, selections and reports are written through
// the Store's own operations, as the Loom tools do.

const UNAVAILABLE = JSON.parse(UNAVAILABLE_BODY)
const actor = (session: string, agent = "planner"): Actor => ({ session_id: session, agent })
// The Plans routes read nothing native of the selected Session, so they name it by its handle alone: no title key (ARS-022 section 4).
const KEYS = { session: ["handle"], action: ["handle", "title", "goal", "state", "ties", "plan"] }

/** The Plan route's exact bytes for any owner: `send` is called once, in the synchronous turn that built them. */
const planBodyOf = async (actions: SessionActions, handle: unknown, action: unknown): Promise<string> => {
  const sent: string[] = []
  await actions.plan(handle, action, json => sent.push(json))
  if (sent.length !== 1) throw new Error(`plan sent ${sent.length} answers`)
  return sent[0]!
}

type Site = ReturnType<typeof open>
/** One owner generation over a real ledger file: catalog handles for `sessions`, the owner module and its projection. */
function open(file: string, sessions: string[]) {
  const db = new Database(file)
  const store = new Store(sqliteConnection(db))
  const inventory = nativeInventory(sessions.map(id => ({ id, title: `TITLE-OF-${id}` })))
  const actions = createSessionActions({ handles: inventory.handles, entries: inventory.entries, history: store.engineeringHistory, get: inventory.read, isLocal: inventory.isLocal, placement: inventory.placement.check,
    signal: inventory.signal, report: m => inventory.reports.push(m) })
  const handles = new Map<string, string>()
  const ready = inventory.catalog.page().then(page => {
    if (page === "unavailable") throw new Error("catalog unavailable")
    sessions.forEach((id, index) => handles.set(id, page.rows[index]!.handle))
  })
  const handle = (id: string) => handles.get(id)!
  const list = (id: string, continuation?: string) => JSON.parse(actions.list(handle(id), continuation))
  const planBody = (h: unknown, action: unknown) => planBodyOf(actions, h, action)
  const plan = async (id: string, action: string) => JSON.parse(await planBody(handle(id), action))
  return { db, store, inventory, actions, ready, handle, list, plan, planBody, close() { inventory.dispose(); db.close(true) } }
}
async function withSite<T>(sessions: string[], body: (s: Site, file: string) => Promise<T> | T) {
  const dir = mkdtempSync(join(tmpdir(), "loom-actions-"))
  const file = join(dir, "ledger.sqlite")
  const s = open(file, sessions)
  try { await s.ready; return await body(s, file) } finally { s.close(); rmSync(dir, { recursive: true, force: true }) }
}
const node = (id: string, title: string, extra: Partial<PlanNode> = {}): PlanNode => ({ id, kind: "task", title, ...extra })
const at = <T>(iso: string, work: () => T): T => { setSystemTime(new Date(iso)); try { return work() } finally { setSystemTime() } }
const claim = (s: Site, session: string, action: string, statement = "REPORT-TEXT-SECRET") =>
  s.store.record(actor(session, "reviewer"), { action_id: action }, { kind: "claim", statement })
const classify = (s: Site, recordID: string) =>
  s.db.query("UPDATE ledger SET data=json_set(data,'$.data.semantic_v1',json('{}')) WHERE id=?").run(recordID)
const tables = (s: Site) => JSON.stringify(["actions", "plans", "focus", "ledger", "ledger_semantic_classification"].map(table =>
  s.db.query(`SELECT * FROM ${table} ORDER BY rowid`).all()))
/** The same wire without the handles, for comparing readers that issue their own. */
const withoutHandles = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, v) =>
  key === "handle" || key === "continuation" || (key === "entry" && v && typeof v === "object") ? undefined : v))
/** A task's report link: the reporter's Session handle and a sealed entry handle, never a record ID or position. */
const LINK = { session: expect.stringMatching(/^[a-f0-9]{64}$/), entry: expect.stringMatching(/^[A-Za-z0-9_-]{40,256}$/) }

test("a Session that only created an Action and saved its Plan is listed with those ties, and the Plan reads exactly as saved", async () => {
  await withSite(["ses_s"], async s => {
    const action = s.store.create("Fix cache: expiry (v2) <b>& CASE", "Make the TTL honest.", actor("ses_s"))
    const nodes = [node("m1", "Milestone — ÆØÅ \"quoted\"", { kind: "phase" }),
      node("fix", "Correct TTL (v2)", { parent: "m1", depends_on: [], outcome: "TTL is honoured", context: "See ticket #12", criteria: ["a", "b"], agent: "coder", roles: ["implementation"], skills: ["golang-testing"] }),
      node("bare", "No details", { parent: "m1" })]
    s.store.savePlan(action.id, 0, nodes, actor("ses_s", "planner"))
    const list = s.list("ses_s")
    expect(Object.keys(list)).toEqual(["session", "actions", "continuation"])
    expect(Object.keys(list.session)).toEqual(KEYS.session)
    expect(list.actions).toHaveLength(1)
    expect(Object.keys(list.actions[0])).toEqual(KEYS.action)
    expect(list.actions[0]).toMatchObject({ title: action.title, goal: action.goal, state: "active", ties: ["plan-save", "selection"], plan: { state: "saved", revision: 1 } })
    const read = (await s.plan("ses_s", list.actions[0].handle))
    expect(Object.keys(read)).toEqual(["session", "action", "plan"])
    expect(read.action).toEqual({ handle: list.actions[0].handle, title: action.title })
    expect(Object.keys(read.plan)).toEqual(["state", "revision", "saved_by", "progress", "nodes"])
    expect(read.plan).toMatchObject({ state: "saved", revision: 1, saved_by: "planner", progress: "shown" })
    // Verbatim, with absent keys absent (never substituted) and depends_on [] kept as saved.
    expect(read.plan.nodes.map((n: PlanNode) => { const { progress: _p, ...rest } = n as PlanNode & { progress?: unknown }; return rest })).toEqual(nodes)
    expect(Object.keys(read.plan.nodes[2])).toEqual(["id", "kind", "title", "parent", "progress"])
    expect(read.plan.nodes.every((n: { progress: { state: string } }) => n.progress.state === "open")).toBe(true)
    expect(read.plan.nodes.some((n: { progress: object }) => "last_report" in n.progress)).toBe(false)
  })
})

test("several Actions in one Session are separate entries with their own handles and Plans, never defaulted or merged", async () => {
  await withSite(["ses_s", "ses_t"], async s => {
    const a = at("2026-12-10T10:00:00.000Z", () => s.store.create("Fix cache expiry", "goal A", actor("ses_s")))
    const b = at("2026-12-10T11:00:00.000Z", () => s.store.create("Regression coverage", "goal B", actor("ses_t")))
    const c = at("2026-12-10T12:00:00.000Z", () => s.store.create("No plan yet", "goal C", actor("ses_t")))
    s.store.savePlan(a.id, 0, [node("a1", "Alpha task")], actor("ses_s"))
    s.store.savePlan(b.id, 0, [node("b1", "Beta task"), node("b2", "Beta two")], actor("ses_t", "other"))
    claim(s, "ses_s", b.id); claim(s, "ses_s", c.id)
    s.store.select("ses_s", undefined)
    const list = s.list("ses_s")
    expect(list.actions.map((x: { title: string; ties: string[]; plan: object }) => [x.title, x.ties, x.plan])).toEqual([
      ["Fix cache expiry", ["plan-save"], { state: "saved", revision: 1 }],
      ["Regression coverage", ["activity"], { state: "saved", revision: 1 }],
      ["No plan yet", ["activity"], { state: "none" }]])
    const handles = list.actions.map((x: { handle: string }) => x.handle)
    expect(new Set(handles).size).toBe(3)
    expect((await s.plan("ses_s", handles[0])).plan.nodes.map((n: PlanNode) => n.title)).toEqual(["Alpha task"])
    expect((await s.plan("ses_s", handles[1])).plan.nodes.map((n: PlanNode) => n.title)).toEqual(["Beta task", "Beta two"])
    expect((await s.plan("ses_s", handles[1])).plan.saved_by).toBe("other")
    // Handles are stable for the pair, and another Session's handle for the same Action is a different one.
    expect(s.list("ses_s").actions.map((x: { handle: string }) => x.handle)).toEqual(handles)
    const other = s.list("ses_t").actions.find((x: { title: string }) => x.title === "Regression coverage").handle
    expect(other).not.toBe(handles[1])
  })
})

test("a Session is never tied by another Session's work, and no Action handle crosses Sessions", async () => {
  await withSite(["ses_s", "ses_t"], async s => {
    const a = s.store.create("Shared", "goal", actor("ses_t"))
    s.store.savePlan(a.id, 0, [node("t1", "Task")], actor("ses_t"))
    claim(s, "ses_t", a.id)
    // ses_s did nothing under the Action: no list entry, and its own list is the empty one.
    expect(s.list("ses_s")).toMatchObject({ actions: [], continuation: null })
    const theirs = s.list("ses_t").actions[0].handle
    expect((await s.plan("ses_t", theirs)).plan.state).toBe("saved")
    expect((await s.plan("ses_s", theirs))).toEqual(UNAVAILABLE)
    // Even once ses_s IS tied to the same Action, a handle issued to ses_t is not accepted with ses_s's handle.
    claim(s, "ses_s", a.id)
    expect((await s.plan("ses_s", theirs))).toEqual(UNAVAILABLE)
    const mine = s.list("ses_s").actions[0].handle
    expect(mine).not.toBe(theirs)
    expect((await s.plan("ses_s", mine)).plan.state).toBe("saved")
    expect((await s.plan("ses_t", mine))).toEqual(UNAVAILABLE)
  })
})

test("forged, stale, malformed and Session-only handles all give the one unavailable answer", async () => {
  await withSite(["ses_s"], async s => {
    const a = s.store.create("A", "goal", actor("ses_s"))
    const real = s.list("ses_s").actions[0].handle
    const forged = "f".repeat(64)
    for (const body of [s.actions.list(forged), s.actions.list(undefined), s.actions.list(5), s.actions.list(s.handle("ses_s"), "f".repeat(64)),
      s.actions.list(s.handle("ses_s"), 7), (await s.planBody(forged, real)), (await s.planBody(s.handle("ses_s"), forged)), (await s.planBody(s.handle("ses_s"), 5)),
      (await s.planBody(s.handle("ses_s"), s.handle("ses_s"))), (await s.planBody(real, real))]) expect(body).toBe(UNAVAILABLE_BODY)
    // An Action ID is never a route input.
    expect((await s.planBody(s.handle("ses_s"), a.id))).toBe(UNAVAILABLE_BODY)
    // A handle of an earlier owner generation names nothing in the next one.
    const next = createSessionActions({ handles: s.inventory.handles, entries: s.inventory.entries, history: s.store.engineeringHistory, get: s.inventory.read,
      isLocal: s.inventory.isLocal, placement: s.inventory.placement.check, signal: new AbortController().signal, report: () => {} })
    expect(await planBodyOf(next, s.handle("ses_s"), real)).toBe(UNAVAILABLE_BODY)
    expect(JSON.parse(next.list(s.handle("ses_s"))).actions[0].handle).not.toBe(real)
    expect(s.inventory.reports).toEqual([])
  })
})

test("no saved Plan, an empty saved Plan, an unreadable Plan and a Plan with details are four different answers", async () => {
  await withSite(["ses_s"], async s => {
    const none = s.store.create("None", "g", actor("ses_s"))
    const empty = s.store.create("Empty", "g", actor("ses_s"))
    const huge = s.store.create("Huge", "g", actor("ses_s"))
    s.store.savePlan(empty.id, 0, [], actor("ses_s"))
    s.store.savePlan(huge.id, 0, [node("h", "Small")], actor("ses_s"))
    claim(s, "ses_s", none.id); claim(s, "ses_s", empty.id) // `create` selects only the newest Action; these two are tied by activity
    // A stored revision beyond the processing bound, as another writer could leave it.
    s.db.query("INSERT INTO plans(action_id,revision,data) VALUES(?,2,?)").run(huge.id, JSON.stringify({ revision: 2, nodes: [], pad: "x".repeat(1_600_000) }))
    const list = s.list("ses_s")
    const by = Object.fromEntries(list.actions.map((x: { title: string }) => [x.title, x]))
    expect(by.None.plan).toEqual({ state: "none" })
    expect(by.Empty.plan).toEqual({ state: "saved", revision: 1 })
    expect(by.Huge.plan).toEqual({ state: "unavailable" })
    expect((await s.plan("ses_s", by.None.handle)).plan).toEqual({ state: "none" })
    expect((await s.plan("ses_s", by.Empty.plan && by.Empty.handle)).plan).toEqual({ state: "saved", revision: 1, progress: "shown", saved_by: "planner", nodes: [] })
    expect((await s.plan("ses_s", by.Huge.handle)).plan).toEqual({ state: "unavailable" })
    expect(none.id).toBeTruthy()
  })
})

test("a Plan answer is one revision with its own statuses; a later save is a different, self-consistent answer", async () => {
  await withSite(["ses_s"], async s => {
    const a = s.store.create("Revised", "g", actor("ses_s"))
    s.store.savePlan(a.id, 0, [node("w", "Old name")], actor("ses_s"))
    const list = s.list("ses_s")
    expect(list.actions[0].plan).toEqual({ state: "saved", revision: 1 })
    s.store.savePlan(a.id, 1, [node("w", "New name", { criteria: ["only in r2"] })], actor("ses_s", "second"))
    const read = (await s.plan("ses_s", list.actions[0].handle))
    expect(read.plan).toMatchObject({ revision: 2, saved_by: "second" })
    expect(read.plan.nodes).toEqual([{ id: "w", kind: "task", title: "New name", criteria: ["only in r2"], progress: { state: "open" } }])
    expect(s.list("ses_s").actions[0].plan).toEqual({ state: "saved", revision: 2 })
  })
})

test("a task's state equals loom_record progress; a reopening keeps its own revision and the task stays open after a later save", async () => {
  await withSite(["ses_s"], async s => {
    const a = s.store.create("Progress", "g", actor("ses_s"))
    const many = Array.from({ length: 60 }, (_, i) => node(`n${i}`, `Task ${i}`))
    s.store.savePlan(a.id, 0, many, actor("ses_s"))
    const done = (id: string, agent: string, when: string) => {
      const plan = s.store.plan(a.id), action = s.store.action(a.id)
      return at(when, () => s.store.collaboration.complete(actor("ses_s", agent), { work_ref: workReference(action, plan, id), statement: "REPORT-TEXT-SECRET" }))
    }
    const first = done("n1", "coder", "2026-12-10T10:00:00.000Z")        // completion at r1, still valid at r1
    const toReopen = done("n3", "coder", "2026-12-10T10:05:00.000Z")     // completion at r1
    const stale = done("n55", "bad agent!", "2026-12-10T10:06:00.000Z")  // not a releasable agent ID: the fixed label
    s.store.savePlan(a.id, 1, many.map(n => n.id === "n1" ? { ...n, criteria: ["changed"] } : n), actor("ses_s"))  // r2: n1 changes
    const reopened = at("2026-12-10T11:00:00.000Z", () => s.store.collaboration.reopen(actor("ses_s", "reviewer"), { action_id: a.id, node_id: "n3" }, "REPORT-TEXT-SECRET"))
    s.store.savePlan(a.id, 2, many.map(n => n.id === "n1" ? { ...n, criteria: ["changed"] } : n.id === "n9" ? { ...n, title: "Task 9 renamed" } : n), actor("ses_s"))  // r3
    const read = (await s.plan("ses_s", s.list("ses_s").actions[0].handle))
    expect(read.plan.revision).toBe(3)
    const wire = new Map<string, { state: string; reason?: string; last_report?: Record<string, unknown> }>(read.plan.nodes.map((n: { id: string; progress: never }) => [n.id, n.progress]))
    // Existing progress, page by page as loom_record serves it: same states, node for node.
    const expected = [0, 50].flatMap(offset => s.store.collaboration.progress(a.id, undefined, offset, 50).items)
    expect(expected).toHaveLength(60)
    for (const item of expected) expect(wire.get(item.node_id)!.state, item.node_id).toBe(item.state)
    // Completion: its work reference's revision (1), not the current one; changed content needs reconfirmation.
    expect(wire.get("n1")).toEqual({ state: "needs-reconfirmation", last_report: { kind: "completion", revision: 1, agent: "coder", recorded_at: first.created_at, entry: LINK } })
    // Complete r1, reopen r2, save r3: open, with the reopening attributed to r2.
    expect(wire.get("n3")).toEqual({ state: "open", last_report: { kind: "reopen", revision: 2, agent: "reviewer", recorded_at: reopened.created_at, entry: LINK } })
    expect(toReopen.created_at).not.toBe(reopened.created_at)
    expect(wire.get("n55")).toEqual({ state: "reported-complete", last_report: { kind: "completion", revision: 1, agent: "Agent", recorded_at: stale.created_at, entry: LINK } })
    expect(wire.get("n0")).toEqual({ state: "open" })
    expect(JSON.stringify(read)).not.toContain("REPORT-TEXT-SECRET")
  })
})

test("selection is current focus only: clearing or moving it changes the tie on the next read", async () => {
  await withSite(["ses_s"], async s => {
    const a = s.store.create("First", "g", actor("ses_s"))
    const b = at("2026-12-10T12:00:00.000Z", () => s.store.create("Second", "g", actor("ses_t")))
    expect(s.list("ses_s").actions.map((x: { title: string; ties: string[] }) => [x.title, x.ties])).toEqual([["First", ["selection"]]])
    s.store.select("ses_s", { action_id: b.id })
    expect(s.list("ses_s").actions.map((x: { title: string; ties: string[] }) => [x.title, x.ties])).toEqual([["Second", ["selection"]]])
    s.store.select("ses_s", undefined)
    expect(s.list("ses_s")).toMatchObject({ actions: [], continuation: null })
    expect(a.id).toBeTruthy()
  })
})

test("a row that is only independently restricted creates no tie and no hint, and blocks neither the other Actions nor the Timeline", async () => {
  const dir = mkdtempSync(join(tmpdir(), "loom-actions-"))
  const inventory = nativeInventory([{ id: "ses_s" }])
  const j = witnessedJournal(inventory)
  const actions = createSessionActions({ handles: inventory.handles, entries: inventory.entries, history: j.store.engineeringHistory, get: inventory.read,
    isLocal: inventory.isLocal, placement: inventory.placement.check, signal: inventory.signal, report: m => inventory.reports.push(m) })
  const s = { db: j.db, store: j.store } as unknown as Site
  try {
    const page = await inventory.catalog.page(); if (page === "unavailable") throw new Error("catalog unavailable")
    const handle = page.rows[0]!.handle
    const list = () => JSON.parse(actions.list(handle))
    const clean = at("2026-12-10T10:00:00.000Z", () => j.store.create("Clean Action", "g", actor("ses_o")))
    const restricted = at("2026-12-10T11:00:00.000Z", () => j.store.create("Restricted-only Action", "g", actor("ses_o")))
    const mixed = at("2026-12-10T12:00:00.000Z", () => j.store.create("Mixed Action", "g", actor("ses_o")))
    j.store.savePlan(clean.id, 0, [node("c", "Clean task")], actor("ses_o"))
    claim(s, "ses_s", clean.id)
    for (let i = 0; i < 3; i++) j.record("ses_s") // witnessed Timeline facts, without an Action
    const timeline = await j.answer(handle)
    const before = actions.list(handle)
    // Past (unwitnessed) rows of ses_s under two more Actions; every row under `restricted` is classified, one of `mixed` is.
    const r1 = claim(s, "ses_s", restricted.id), r2 = claim(s, "ses_s", mixed.id), r3 = claim(s, "ses_s", mixed.id)
    expect(list().actions.map((x: { title: string }) => x.title).sort()).toEqual(["Clean Action", "Mixed Action", "Restricted-only Action"])
    classify(s, r1.id); classify(s, r2.id)
    // The existing guard would refuse the whole pair; the projection filters instead.
    expect(() => j.store.hasActionActivity(restricted.id, "ses_s")).toThrow(SemanticReaderUnavailable)
    expect(list().actions.map((x: { title: string; ties: string[] }) => [x.title, x.ties])).toEqual([
      ["Clean Action", ["activity", "plan-save"].filter(t => t === "activity")], ["Mixed Action", ["activity"]]])
    expect(JSON.stringify(list())).not.toContain("Restricted-only")
    // A second tie for the same Action stands on its own: plan-save alone, with no hint of the restricted rows.
    j.store.savePlan(restricted.id, 0, [node("r", "Restricted-action task")], actor("ses_s", "planner"))
    expect(list().actions.find((x: { title: string }) => x.title === "Restricted-only Action").ties).toEqual(["plan-save"])
    // With the extra rows removed again the first answer is byte for byte what it was (handles are stable).
    classify(s, r3.id)
    j.db.query("DELETE FROM plans WHERE action_id=?").run(restricted.id)
    expect(actions.list(handle)).toBe(before)
    // The Timeline keeps no trace of a classified row: with all three excluded it is byte for byte what it was before they were written.
    expect(await j.answer(handle)).toBe(timeline)
  } finally { j.close(); inventory.dispose(); rmSync(dir, { recursive: true, force: true }) }
})

test("a restricted report withholds that Plan's progress only; its text, the other Plans and redisplay follow", async () => {
  await withSite(["ses_s"], async s => {
    const a = at("2026-12-10T10:00:00.000Z", () => s.store.create("Has restricted report", "g", actor("ses_s")))
    const b = at("2026-12-10T11:00:00.000Z", () => s.store.create("Unaffected", "g", actor("ses_s")))
    for (const x of [a, b]) s.store.savePlan(x.id, 0, [node("w", "Worker task", { outcome: "Plan text stays" })], actor("ses_s"))
    const report = (x: Action) => s.store.collaboration.complete(actor("ses_s", "coder"), { work_ref: workReference(x, s.store.plan(x.id), "w"), statement: "REPORT-TEXT-SECRET" })
    const ra = report(a); report(b)
    const handles = Object.fromEntries(s.list("ses_s").actions.map((x: { title: string; handle: string }) => [x.title, x.handle]))
    expect((await s.plan("ses_s", handles["Has restricted report"])).plan.progress).toBe("shown")
    classify(s, ra.id)
    expect(() => s.store.collaboration.progress(a.id)).toThrow(SemanticReaderUnavailable) // loom_record refuses the whole Action
    // Same handles, fresh read: the restriction applies on redisplay.
    const withheld = (await s.plan("ses_s", handles["Has restricted report"]))
    expect(withheld.plan).toEqual({ state: "saved", revision: 1, saved_by: "planner", progress: "withheld",
      nodes: [{ id: "w", kind: "task", title: "Worker task", outcome: "Plan text stays" }] })
    const other = (await s.plan("ses_s", handles.Unaffected)).plan
    expect(other.progress).toBe("shown")
    expect(other.nodes[0].progress).toMatchObject({ state: "reported-complete", last_report: { kind: "completion", revision: 1, agent: "coder" } })
    // The list never depended on that row (a completion carries an Action id: it is a tie only through unclassified rows).
    expect(s.list("ses_s").actions.map((x: { title: string }) => x.title)).toEqual(["Has restricted report", "Unaffected"])
    expect(JSON.stringify([withheld, other])).not.toContain("REPORT-TEXT-SECRET")
  })
})

test("until the classification is admitted again the list answers unavailable and a Plan answers with progress withheld, with no revalidation", async () => {
  await withSite(["ses_s"], async s => {
    const a = s.store.create("Selected", "g", actor("ses_s"))
    s.store.savePlan(a.id, 0, [node("w", "Task")], actor("ses_s"))
    const b = s.store.create("Activity only", "g", actor("ses_o"))
    s.store.savePlan(b.id, 0, [node("w", "Task")], actor("ses_o"))
    claim(s, "ses_s", b.id)
    const handles = Object.fromEntries(s.list("ses_s").actions.map((x: { title: string; handle: string }) => [x.title, x.handle]))
    s.db.exec("CREATE TABLE schema_generation_probe(x)") // Any schema change moves PRAGMA schema_version.
    expect(s.actions.list(s.handle("ses_s"))).toBe(UNAVAILABLE_BODY)
    expect((await s.plan("ses_s", handles.Selected)).plan).toMatchObject({ state: "saved", progress: "withheld", nodes: [{ title: "Task" }] })
    expect((await s.plan("ses_s", handles.Selected)).plan.nodes[0]).not.toHaveProperty("progress")
    // An activity tie cannot be told from a restricted one now, so it is not offered; nothing here re-admitted the ledger.
    expect((await s.planBody(s.handle("ses_s"), handles["Activity only"]))).toBe(UNAVAILABLE_BODY)
    expect(s.actions.list(s.handle("ses_s"))).toBe(UNAVAILABLE_BODY)
  })
})

test("reads change nothing: no Action, Plan, selection, ledger or classification row moves", async () => {
  await withSite(["ses_s"], async s => {
    const a = s.store.create("Read only", "g", actor("ses_s"))
    s.store.savePlan(a.id, 0, [node("w", "Task")], actor("ses_s"))
    claim(s, "ses_s", a.id)
    const before = tables(s)
    const list = s.list("ses_s")
    await s.plan("ses_s", list.actions[0].handle); await s.plan("ses_s", "f".repeat(64)); s.actions.list("nope")
    expect(tables(s)).toBe(before)
    expect(s.store.selected("ses_s")).toEqual({ action_id: a.id })
    expect(s.db.query("PRAGMA schema_version").get()).toEqual(s.db.query("PRAGMA schema_version").get())
  })
})

test("hostile saved text is data: it round-trips as stored and no identifier, report text or path leaves the owner", async () => {
  await withSite(["ses_NATIVE_do_not_leak"], async (s, file) => {
    const hostile = `<img src=x onerror=alert(1)></script>"'\\   ../../etc/passwd ses_leak \ud800`
    const a = s.store.create(hostile, hostile + " goal", actor("ses_NATIVE_do_not_leak"))
    s.store.savePlan(a.id, 0, [node("w", hostile, { outcome: hostile, context: hostile, criteria: [hostile], agent: hostile, roles: [hostile], skills: [hostile] })], actor("ses_NATIVE_do_not_leak", "bad agent!"))
    const rec = claim(s, "ses_NATIVE_do_not_leak", a.id, "REPORT-TEXT-SECRET")
    const listText = s.actions.list(s.handle("ses_NATIVE_do_not_leak"))
    const list = JSON.parse(listText)
    const planText = (await s.planBody(s.handle("ses_NATIVE_do_not_leak"), list.actions[0].handle))
    const read = JSON.parse(planText)
    // Exactly what the Store holds, whatever the storage did to the lone surrogate: the owner adds and removes nothing.
    expect(list.actions[0].title).toBe(s.store.action(a.id).title)
    expect(list.actions[0].title.startsWith("<img src=x onerror=alert(1)></script>")).toBe(true)
    expect(read.plan.nodes[0]).toEqual({ ...s.store.plan(a.id).nodes[0]!, progress: { state: "open" } })
    expect(read.plan.saved_by).toBe("Agent")
    for (const secret of ["REPORT-TEXT-SECRET", a.id, rec.id, rec.session_id.replace("ses_NATIVE_do_not_leak", "ses_NATIVE_do_not_leak\u0000"), "session_id", "action_id", "record", "seq", "store", file, tmpdir(), "created_at", "ledger"]) {
      for (const text of [listText, planText]) expect(text.replace(hostile, "")).not.toContain(secret)
    }
    expect(listText).not.toContain("ses_NATIVE_do_not_leak")
    expect(planText).not.toContain("ses_NATIVE_do_not_leak")
  })
})

test("Actions are listed oldest first, equal times by ID, in pages of 50 whose continuation is bound to its Session and position", async () => {
  await withSite(["ses_s", "ses_t"], async s => {
    const total = SESSION_ACTIONS_LIMITS.page + 7
    const ids: string[] = []
    for (let i = 0; i < total; i++) {
      // Three Actions share a creation time at the page boundary: order among them is by Action ID.
      const when = new Date(Date.UTC(2026, 11, 10, 12, 0, i < 49 ? i : i < 52 ? 49 : i)).toISOString()
      const action = at(when, () => s.store.create(`Action ${i}`, "g", actor("ses_o")))
      claim(s, "ses_s", action.id); ids.push(action.id)
    }
    const first = s.list("ses_s")
    expect(first.actions).toHaveLength(SESSION_ACTIONS_LIMITS.page)
    expect(first.continuation).toMatch(/^[a-f0-9]{64}$/)
    const second = s.list("ses_s", first.continuation)
    expect(second.actions).toHaveLength(7)
    expect(second.continuation).toBeNull()
    const titles = [...first.actions, ...second.actions].map((x: { title: string }) => x.title)
    expect(new Set(titles).size).toBe(total)
    const stamped = new Map(ids.map((id, i) => [s.store.action(id).title, [s.store.action(id).created_at, id]]))
    const order = titles.map((t: string) => stamped.get(t)!)
    expect(order).toEqual([...order].sort((x, y) => x[0]! < y[0]! ? -1 : x[0]! > y[0]! ? 1 : x[1]! < y[1]! ? -1 : 1))
    // The continuation belongs to its Session; a stranger's, a forged one and a forgotten one are unavailable.
    expect(s.actions.list(s.handle("ses_t"), first.continuation)).toBe(UNAVAILABLE_BODY)
    expect(s.actions.list(s.handle("ses_s"), "a".repeat(64))).toBe(UNAVAILABLE_BODY)
    // 64 continuations are remembered, oldest forgotten first: `first` survives 63 newer ones and not a 64th.
    for (let i = 0; i < ACTIONS_CONTINUATION_BOUND - 1; i++) s.list("ses_s")
    expect(JSON.parse(s.actions.list(s.handle("ses_s"), first.continuation)).actions).toHaveLength(7)
    s.list("ses_s")
    expect(s.actions.list(s.handle("ses_s"), first.continuation)).toBe(UNAVAILABLE_BODY)
  })
})

test("a Store of earlier work and a restarted owner show the same Actions and Plans with fresh handles", async () => {
  const dir = mkdtempSync(join(tmpdir(), "loom-actions-"))
  const file = join(dir, "ledger.sqlite")
  try {
    const first = open(file, ["ses_s"])
    await first.ready
    const a = first.store.create("Survives restart", "goal", actor("ses_s"))
    first.store.savePlan(a.id, 0, [node("w", "Persisted task", { outcome: "kept" })], actor("ses_s"))
    first.store.collaboration.complete(actor("ses_s", "coder"), { work_ref: workReference(a, first.store.plan(a.id), "w"), statement: "done" })
    const before = first.list("ses_s")
    const beforePlan = (await first.plan("ses_s", before.actions[0].handle))
    first.close()
    // Stopped owner: nothing is answered, and the old handles are gone with it.
    expect(first.actions.list(first.handle("ses_s"))).toBe(UNAVAILABLE_BODY)
    expect((await first.planBody(first.handle("ses_s"), before.actions[0].handle))).toBe(UNAVAILABLE_BODY)
    const second = open(file, ["ses_s"])
    await second.ready
    try {
      const after = second.list("ses_s")
      expect(withoutHandles(after)).toEqual(withoutHandles(before))
      expect(after.actions[0].handle).not.toBe(before.actions[0].handle)
      expect((await second.plan("ses_s", before.actions[0].handle))).toEqual(UNAVAILABLE)
      expect(withoutHandles((await second.plan("ses_s", after.actions[0].handle)))).toEqual(withoutHandles(beforePlan))
      expect(second.store.selected("ses_s")).toEqual({ action_id: a.id })
    } finally { second.close() }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test("the handle and tie bounds fail the read loudly instead of returning a partial list", async () => {
  await withSite(["ses_big", "ses_other"], async s => {
    // 2000 Actions, each with one claim by ses_big. Only the COUNT matters here, so the rows are written in one
    // transaction in exactly the shape Store.create and Store.record write (thousands of single Store writes take
    // seconds); every behavioural test above uses the Store's own operations.
    const ids = Array.from({ length: SESSION_ACTIONS_LIMITS.tied }, (_, i) => `act-${i}`)
    s.db.exec("BEGIN")
    ids.forEach((id, i) => {
      const created_at = new Date(Date.UTC(2026, 11, 10, 12, 0, 0, i)).toISOString()
      s.db.query("INSERT INTO actions(id,data) VALUES(?,?)").run(id, JSON.stringify({ id, title: `Action ${i}`, goal: "g", state: "active", revision: 1, created_at }))
      s.db.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)").run(`rec-${i}`, id, "ses_big", "claim",
        JSON.stringify({ id: `rec-${i}`, action_id: id, session_id: "ses_big", agent: "x", kind: "claim", created_at, data: { statement: "s" } }))
    })
    s.db.exec("COMMIT")
    // Exactly the bound is readable: every page, 2000 handles in all.
    let seen = 0
    for (let page = s.list("ses_big"); ; page = s.list("ses_big", page.continuation)) { seen += page.actions.length; if (!page.continuation) break }
    expect(seen).toBe(SESSION_ACTIONS_LIMITS.tied)
    expect(ACTION_HANDLE_BOUND).toBe(SESSION_ACTIONS_LIMITS.tied)
    // The handle table is full: another Session's first new Action cannot be named, so its whole read is unavailable.
    claim(s, "ses_other", s.store.create("One more", "g", actor("ses_o")).id)
    expect(s.actions.list(s.handle("ses_other"))).toBe(UNAVAILABLE_BODY)
    expect(s.inventory.reports).toEqual(["Dashboard Session Actions failed (Error)"])
    // One more tied Action than the bound is also unavailable, for the Session that reached it.
    claim(s, "ses_big", s.store.create("Over the bound", "g", actor("ses_o")).id)
    expect(s.actions.list(s.handle("ses_big"))).toBe(UNAVAILABLE_BODY)
  })
})

async function freePort() {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}

// The two route tests below serve the PRODUCTION route table (ARS-025 section 12: the one set of owners the plugin composes) over a real Store and witness, and
// the listener in front of it. The legacy `createSessionActions` owner above keeps its own tests; it is not what the listener serves any more.
const ses = "ses_s"
const openRoutes = () => { const inventory = nativeInventory([{ id: ses, title: `TITLE-OF-${ses}` }]); return { inventory, site: routeSite(inventory) } }
const planBytes = async (site: ReturnType<typeof routeSite>, handle: string, action: string): Promise<string> => {
  const sent: string[] = []
  await site.routes.plan(handle, action, json => sent.push(json))
  if (sent.length !== 1) throw new Error(`plan sent ${sent.length} answers`)
  return sent[0]!
}

test("the gated routes serve exactly the owner's bytes, which are exactly the projection's: one projection, three readers", async () => {
  const { inventory, site } = openRoutes()
  const port = await freePort()
  const listener = await startDashboardListener(port, site.routes)
  const origin = `http://127.0.0.1:${port}`
  const post = (path: string, body: unknown, headers: Record<string, string> = { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }) =>
    fetch(origin + path, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) })
  try {
    const a = at("2026-12-10T10:00:00.000Z", () => site.store.create("Browser and program", "g", actor(ses)))
    site.store.savePlan(a.id, 0, [node("w", "Task", { outcome: "o" })], actor(ses))
    site.store.collaboration.complete(actor(ses, "coder"), { work_ref: workReference(a, site.store.plan(a.id), "w"), statement: "done" })
    const b = at("2026-12-10T11:00:00.000Z", () => site.store.create("Second", "g2", actor(ses)))
    site.store.record(actor(ses, "reviewer"), { action_id: b.id }, { kind: "claim", statement: "REPORT-TEXT-SECRET" })
    const handle = (await (await post("/catalog/sessions", {})).json() as { rows: Array<{ handle: string }> }).rows[0]!.handle
    const route = await post("/catalog/session/actions", { handle })
    expect(route.status).toBe(200)
    expect(route.headers.get("content-type")).toBe("application/json")
    const routeText = await route.text()
    expect(routeText).toBe(site.routes.actions(handle, undefined)) // browser route = programmatic read, byte for byte
    const projected = site.store.engineeringHistory.sessionActions({ session_id: ses })
    if (projected.status !== "available") throw new Error("unavailable")
    const wire = JSON.parse(routeText)
    // ARS-025 section 11: the list names its Session by handle alone, says whether Loom tracks identity, and releases each tie with its attribution (null while tracking is off).
    expect(Object.keys(wire)).toEqual(["session", "tracking", "actions", "continuation"])
    expect(wire).toMatchObject({ session: { handle }, tracking: false, continuation: null })
    expect(wire.actions.map(({ handle: _h, ...rest }: { handle: string }) => rest)).toEqual(projected.actions.map(x => ({ title: x.title, goal: x.goal, state: x.state,
      ties: x.ties.map(tie => ({ tie, attribution: null })), plan: x.plan })))
    const planRoute = await post("/catalog/session/plan", { handle, action: wire.actions[0].handle })
    const planText = await planRoute.text()
    expect(planText).toBe(await planBytes(site, handle, wire.actions[0].handle))
    const history = site.store.engineeringHistory
    const read = history.sessionPlan({ session_id: ses, action_id: a.id, probed: { roster: history.planRoster({ session_id: ses, action_id: a.id })!.key, boundaries: new Map([[ses, history.ledgerBoundary()]]) } })
    if (read.status !== "available") throw new Error("unavailable")
    // The programmatic read and the route are one projection through one released shape; with tracking off there is no task link (ARS-024 rule 2).
    const plan = JSON.parse(planText)
    expect(Object.keys(plan)).toEqual(["session", "tracking", "action", "plan"])
    expect(plan.plan).toEqual(JSON.parse(JSON.stringify(releasedPlan(read.plan, new Map(), () => undefined))))
    expect(plan.action).toEqual({ handle: wire.actions[0].handle, title: read.action.title, attribution: null })
    // The gate is the existing one: missing header, wrong Origin, GET and a bad body.
    expect((await post("/catalog/session/actions", { handle }, { Origin: origin, "Content-Type": "application/json" })).status).toBe(404)
    expect((await post("/catalog/session/plan", { handle, action: "x" }, { Origin: "http://evil.example", "Content-Type": "application/json", [CATALOG_HEADER]: "1" })).status).toBe(404)
    expect((await fetch(origin + "/catalog/session/plan")).status).toBe(404)
    expect((await post("/catalog/session/actions", { handle, continuation: 5 })).status).toBe(400)
    expect((await post("/catalog/session/plan", { handle })).status).toBe(400)
    expect((await post("/catalog/session/plan", { handle, action: 5 })).status).toBe(400)
    expect((await post("/catalog/session/actions", {})).status).toBe(400)
    expect((await post("/catalog/session/actions", "[]")).status).toBe(400)
    // Every kind of unavailability is the same bytes.
    for (const body of [{ handle: "f".repeat(64) }, { handle: "f".repeat(64), continuation: "a".repeat(64) }])
      expect(await (await post("/catalog/session/actions", body)).text()).toBe(UNAVAILABLE_BODY)
    expect(await (await post("/catalog/session/plan", { handle, action: "f".repeat(64) })).text()).toBe(UNAVAILABLE_BODY)
  } finally { await listener?.close(); site.close(); inventory.dispose() }
})

test("a listener without routes, or whose owner ended, answers only the one unavailable body", async () => {
  const { inventory, site } = openRoutes()
  const port = await freePort(), bare = await freePort()
  const listener = await startDashboardListener(port, site.routes)
  const noRoutes = await startDashboardListener(bare, undefined)
  const send = (p: number, path: string, body: object) => fetch(`http://127.0.0.1:${p}${path}`, { method: "POST",
    headers: { Origin: `http://127.0.0.1:${p}`, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body: JSON.stringify(body) }).then(r => r.text())
  try {
    const a = site.store.create("Ends", "g", actor(ses))
    site.store.savePlan(a.id, 0, [node("w", "Task")], actor(ses))
    const handle = (JSON.parse(await send(port, "/catalog/sessions", {})) as { rows: Array<{ handle: string }> }).rows[0]!.handle
    const actionHandle = (JSON.parse(await send(port, "/catalog/session/actions", { handle })) as { actions: Array<{ handle: string }> }).actions[0]!.handle
    expect(await send(bare, "/catalog/session/actions", { handle })).toBe(UNAVAILABLE_BODY)
    expect(await send(bare, "/catalog/session/plan", { handle, action: actionHandle })).toBe(UNAVAILABLE_BODY)
    expect(JSON.parse(await send(port, "/catalog/session/plan", { handle, action: actionHandle })).plan.state).toBe("saved")
    inventory.dispose()
    expect(await send(port, "/catalog/session/actions", { handle })).toBe(UNAVAILABLE_BODY)
    expect(await send(port, "/catalog/session/plan", { handle, action: actionHandle })).toBe(UNAVAILABLE_BODY)
  } finally { await listener?.close(); await noRoutes?.close(); site.close(); inventory.dispose() }
})

test("nothing in a read yields between the Store read and the hand-over, and an unexpected failure is one fixed report", async () => {
  await withSite(["ses_s"], async s => {
    const a = s.store.create("Sync", "g", actor("ses_s"))
    s.store.savePlan(a.id, 0, [node("w", "Task")], actor("ses_s"))
    // The owner API is synchronous: it returns the final bytes, never a promise that could interleave a write.
    const out = s.actions.list(s.handle("ses_s"))
    expect(typeof out).toBe("string")
    expect(typeof (await s.planBody(s.handle("ses_s"), JSON.parse(out).actions[0].handle))).toBe("string")
    const broken = createSessionActions({ handles: s.inventory.handles, entries: s.inventory.entries, get: s.inventory.read, isLocal: s.inventory.isLocal, placement: s.inventory.placement.check,
      signal: s.inventory.signal, report: m => s.inventory.reports.push(m),
      history: { sessionActions: () => { throw new TypeError("native detail ses_secret /home/x") }, sessionPlan: () => { throw new Error("x") },
        planRoster: () => undefined, ledgerBoundary: () => 0 } })
    expect(broken.list(s.handle("ses_s"))).toBe(UNAVAILABLE_BODY)
    expect(s.inventory.reports).toEqual(["Dashboard Session Actions failed (TypeError)"])
  })
})

test("valid long reports by another Session neither exhaust a read allowance nor lose any status, and no report prose is read", async () => {
  await withSite(["ses_s"], async s => {
    const a = s.store.create("Long reports", "g", actor("ses_s"))
    const nodes = Array.from({ length: 40 }, (_, i) => node(`n${i}`, `Task ${i}`))
    s.store.savePlan(a.id, 0, nodes, actor("ses_s"))
    // 40 valid completions by ses_other, each about 110 KB of statement and artifact references: over 4 MiB of stored report bodies.
    const refs = Array.from({ length: 50 }, (_, i) => `artifact-${i}-${"r".repeat(1900)}`)
    const reports = nodes.map((n, i) => at(new Date(Date.UTC(2026, 11, 10, 12, 0, i)).toISOString(), () =>
      s.store.collaboration.complete(actor("ses_other", "coder"), { work_ref: workReference(a, s.store.plan(a.id), n.id), statement: "LONG-REPORT-PROSE ".repeat(800), artifact_refs: refs })))
    expect((s.db.query("SELECT sum(octet_length(data)) AS bytes FROM ledger WHERE kind='completion'").get() as { bytes: number }).bytes).toBeGreaterThan(4_194_304)
    const handle = s.list("ses_s").actions[0].handle
    // The projection never hydrates a report row: it selects only the bounded deciding fields.
    const hydrate = s.store.hydrateLedger.bind(s.store)
    let hydrated = 0
    ;(s.store as unknown as { hydrateLedger: unknown }).hydrateLedger = (...args: Parameters<typeof hydrate>) => { hydrated++; return hydrate(...args) }
    const read = (await s.plan("ses_s", handle))
    ;(s.store as unknown as { hydrateLedger: unknown }).hydrateLedger = hydrate
    expect(hydrated).toBe(0)
    expect(read.plan.progress).toBe("shown")
    expect(read.plan.nodes).toHaveLength(40)
    read.plan.nodes.forEach((n: { progress: unknown }, i: number) => expect(n.progress).toEqual({ state: "reported-complete",
      last_report: { kind: "completion", revision: 1, agent: "coder", recorded_at: reports[i]!.created_at } }))
    // Same states as the existing derivation serves in its ordinary pages.
    const served = [0, 20].flatMap(offset => s.store.collaboration.progress(a.id, undefined, offset, 20).items)
    expect(served.map(i => [i.node_id, i.state])).toEqual(read.plan.nodes.map((n: { id: string; progress: { state: string } }) => [n.id, n.progress.state]))
    expect(JSON.stringify(read)).not.toMatch(/LONG-REPORT-PROSE|artifact-/)
    // Classification stays fail-closed: one classified completion withholds every status of this Action, whatever the sizes.
    classify(s, reports[7]!.id)
    const withheld = (await s.plan("ses_s", handle)).plan
    expect(withheld.progress).toBe("withheld")
    expect(withheld.nodes).toHaveLength(40)
    expect(withheld.nodes.some((n: object) => "progress" in n)).toBe(false)
  })
})

test("a Plan is saved in the list exactly when its detail can open: ASCII at and past the limit, valid Unicode and the astral case in between", async () => {
  await withSite(["ses_s"], async s => {
    const LIMIT = 524_288
    const padded = (units: number) => {
      const base = JSON.stringify({ revision: 1, nodes: [], pad: "" }).length
      return JSON.stringify({ revision: 1, nodes: [], pad: "x".repeat(units - base) })
    }
    const unicode = JSON.stringify({ revision: 1, nodes: Array.from({ length: 40 }, (_, i) => node(`u${i}`, `Euro ${i}`, { outcome: "€".repeat(7500) })) })
    const astral = JSON.stringify({ revision: 1, nodes: [], pad: "😀".repeat(270_000) })
    const cases: Array<[string, string, "saved" | "unavailable"]> = [
      ["ascii at the limit", padded(LIMIT), "saved"],
      ["ascii one unit past the limit", padded(LIMIT + 1), "unavailable"],
      ["ascii between the unit and byte ceilings", padded(530_097), "unavailable"],
      ["valid unicode over the byte limit, under the unit limit", unicode, "saved"],
      ["astral over the unit limit, under the code-point limit", astral, "unavailable"]]
    expect(padded(LIMIT).length).toBe(LIMIT)
    expect(Buffer.byteLength(unicode)).toBeGreaterThan(LIMIT)
    expect(unicode.length).toBeLessThanOrEqual(LIMIT)
    expect(astral.length).toBeGreaterThan(LIMIT)
    expect([...astral].length).toBeLessThanOrEqual(LIMIT)
    for (const [title, data] of cases) {
      const action = s.store.create(title, "g", actor("ses_s")); claim(s, "ses_s", action.id)
      s.db.query("INSERT INTO plans(action_id,revision,data) VALUES(?,1,?)").run(action.id, data)
    }
    const empty = s.store.create("empty saved", "g", actor("ses_s")); claim(s, "ses_s", empty.id); s.store.savePlan(empty.id, 0, [], actor("ses_s"))
    const by = Object.fromEntries(s.list("ses_s").actions.map((x: { title: string }) => [x.title, x]))
    for (const [title, , expected] of cases) {
      const detail = (await s.plan("ses_s", by[title].handle)).plan
      expect([title, by[title].plan.state, detail.state]).toEqual([title, expected, expected])
    }
    // The readable Unicode revision opens with every node and its text intact; the saved empty Plan is saved in both.
    const readable = (await s.plan("ses_s", by["valid unicode over the byte limit, under the unit limit"].handle)).plan
    expect(readable.nodes).toHaveLength(40)
    expect(readable.nodes[0].outcome).toBe("€".repeat(7500))
    expect(by["empty saved"].plan).toEqual({ state: "saved", revision: 1 })
    expect((await s.plan("ses_s", by["empty saved"].handle)).plan).toMatchObject({ state: "saved", revision: 1, nodes: [] })
  })
})

test("an empty saved Plan is governed by the Action's restricted reports before any task is read", async () => {
  await withSite(["ses_s"], async s => {
    const withReport = s.store.create("Earlier work", "g", actor("ses_s"))
    const clean = s.store.create("Always empty", "g", actor("ses_s")); claim(s, "ses_s", withReport.id)
    s.store.savePlan(withReport.id, 0, [node("w", "Earlier task")], actor("ses_s"))
    const report = s.store.collaboration.complete(actor("ses_other", "coder"), { work_ref: workReference(withReport, s.store.plan(withReport.id), "w"), statement: "done" })
    s.store.savePlan(withReport.id, 1, [], actor("ses_s")) // r2 has no tasks: the earlier report belongs to a task that is gone
    s.store.savePlan(clean.id, 0, [], actor("ses_s"))
    const handles = Object.fromEntries(s.list("ses_s").actions.map((x: { title: string; handle: string }) => [x.title, x.handle]))
    expect((await s.plan("ses_s", handles["Earlier work"])).plan).toEqual({ state: "saved", revision: 2, saved_by: "planner", progress: "shown", nodes: [] })
    expect((await s.plan("ses_s", handles["Always empty"])).plan.progress).toBe("shown")
    classify(s, report.id)
    expect((await s.plan("ses_s", handles["Earlier work"])).plan).toEqual({ state: "saved", revision: 2, saved_by: "planner", progress: "withheld", nodes: [] })
    expect((await s.plan("ses_s", handles["Always empty"])).plan.progress).toBe("shown") // Another Action's Plan is independent.
  })
})

test("a handle the list genuinely issued is refused once its only tie is gone, whatever kind of tie it was", async () => {
  await withSite(["ses_s"], async s => {
    const selected = s.store.create("Selection only", "g", actor("ses_s"))
    s.store.savePlan(selected.id, 0, [node("w", "Task")], actor("ses_o"))
    const active = at("2026-12-10T12:00:00.000Z", () => s.store.create("Activity only", "g", actor("ses_o")))
    s.store.savePlan(active.id, 0, [node("w", "Task")], actor("ses_o"))
    const row = claim(s, "ses_s", active.id)
    s.store.select("ses_s", { action_id: selected.id }) // `create` by another Session moved nothing for ses_s; select explicitly
    const issued = Object.fromEntries(s.list("ses_s").actions.map((x: { title: string; handle: string; ties: string[] }) => [x.title, x]))
    expect(issued["Selection only"].ties).toEqual(["selection"])
    expect(issued["Activity only"].ties).toEqual(["activity"])
    for (const title of ["Selection only", "Activity only"]) expect((await s.plan("ses_s", issued[title].handle)).plan.state, title).toBe("saved") // controls
    s.store.select("ses_s", undefined)
    expect((await s.planBody(s.handle("ses_s"), issued["Selection only"].handle))).toBe(UNAVAILABLE_BODY)
    classify(s, row.id)
    expect((await s.planBody(s.handle("ses_s"), issued["Activity only"].handle))).toBe(UNAVAILABLE_BODY)
    expect(s.list("ses_s")).toMatchObject({ actions: [], continuation: null })
    // The same handles work again as soon as a tie exists again: nothing was remembered as ineligible.
    s.store.select("ses_s", { action_id: selected.id })
    expect((await s.plan("ses_s", issued["Selection only"].handle)).plan.state).toBe("saved")
  })
})
