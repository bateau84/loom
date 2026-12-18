import { test, expect } from "bun:test"
import { createServer } from "node:net"
import { CATALOG_HEADER, startDashboardListener } from "../src/dashboard-listener.js"
import { createSessionJournal } from "../src/session-journal.js"
import { nativeInventory, type NativeRow } from "./helpers/fake-native-inventory.js"
import { routeSite } from "./helpers/route-site.js"
import { Observer } from "../src/context.js"
import { actor, at, iso, ledgerFile, openOwner, rawRow, UNAVAILABLE_BODY, type RetainedOwner } from "./helpers/retained-owner.js"

// ARS-020 (recorded skill-load statistics) through the REAL Store, ledger file, witness, journal owner, handle table and listener.
// Only the native Session reads are faked. Rows are written through the Store's own operations, or inserted raw for what the Store
// never writes. Case numbers S1-S10 name the specification's "Conformance" cases.

const GROUP_KEYS = ["skill", "agent", "work", "count", "content_check"]
const COUNTED_KEYS = ["session", "relation", "counted", "tool_calls_recorded", "skill_tool_calls", "skill_loads", "groups"]

async function withOwner<T>(rows: NativeRow[], body: (o: RetainedOwner) => Promise<T>, options: { familyQualified?: boolean; rows?: number } = {}) {
  const f = ledgerFile(), o = openOwner(f.file, rows, options)
  try { await o.listed(); return await body(o) } finally { o.close(); f.done() }
}
/** One tool call through the real observer, started at `time` and finished a second later. */
function call(o: Pick<RetainedOwner, "observer">, session: string, agent: string, id: string, tool = "bash", time = 0, status: "completed" | "error" = "completed") {
  const event = { sessionID: session, agent, messageID: `message-${id}`, id, tool, input: { command: "INPUT-SECRET" } }
  const started = at(iso(time), () => o.observer.before(event as never))
  const finished = at(iso(time + 1), () => o.observer.after({ ...event, status, ...(status === "completed" ? { result: { content: "RESULT-SECRET" } } : { error: { message: "ERROR-SECRET" } }) } as never, true))
  return { started: started!, finished: finished! }
}
type Scope = { action_id: string; node_id?: string } | undefined
/** A skill-load receipt row, as the plugin writes it: a skill-load-result observation under the Session's selected work. */
const load = (o: Pick<RetainedOwner, "store">, session: string, agent: string, skill: string, time: number, scope?: Scope, present?: boolean) =>
  at(iso(time), () => o.store.observe(actor(session, agent), scope, { phase: "skill-load-result", skill_id: skill, ...(present === undefined ? {} : { registered_content_present: present }) }))
const action = (o: RetainedOwner, session: string, title: string, tasks: string[]) => {
  const created = o.store.create(title, "goal", actor(session))
  o.store.savePlan(created.id, 0, tasks.map(id => ({ id, kind: "task" as const, title: "Task " + id })), actor(session))
  return created
}
const classify = (o: RetainedOwner, id: string) => o.db.query("UPDATE ledger SET data=json_set(data,'$.data.semantic_v1',json('{}')) WHERE id=?").run(id)
/** An answer with the opaque, per-owner handles removed, so two owners' answers can be compared. Titles are kept: they are the Session's own. */
const plain = (text: string) => JSON.stringify(JSON.parse(text), (key, value) => key === "handle" ? undefined : value)
const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

test("S1 counts equal the journal's facts across every page at one boundary: totals, per-skill-and-agent tallies, content checks and work as the entry route shows them", async () => {
  await withOwner([{ id: "ses_p" }, { id: "ses_c", parentID: "ses_p" }], async o => {
    const a1 = action(o, "ses_p", "Cache fix", ["t1", "t2"]), a2 = action(o, "ses_p", "Cache fix", ["t1"]) // Two Actions with one title.
    let time = 0
    for (let i = 0; i < 50; i++) call(o, "ses_p", i % 2 ? "coder" : "reviewer", `b${i}`, "bash", time += 2, i % 7 === 0 ? "error" : "completed")
    call(o, "ses_p", "coder", "s1", "skill", time += 2); call(o, "ses_p", "coder", "s2", "skill", time += 2); call(o, "ses_p", "coder", "s3", "skill", time += 2, "error")
    for (const [skill, agent, scope, present] of [
      ["systematic-debugging", "coder", { action_id: a1.id, node_id: "t1" }, true], ["systematic-debugging", "coder", { action_id: a1.id, node_id: "t1" }, true],
      ["systematic-debugging", "coder", { action_id: a1.id, node_id: "t1" }, false], ["systematic-debugging", "coder", { action_id: a1.id, node_id: "t2" }, undefined],
      ["systematic-debugging", "coder", { action_id: a2.id, node_id: "t1" }, true], ["systematic-debugging", "coder", undefined, true], ["systematic-debugging", "coder", undefined, true],
      ["systematic-debugging", "reviewer", { action_id: a1.id, node_id: "t1" }, true], ["test-driven-development", "coder", { action_id: a1.id }, false],
      ["test-driven-development", "reviewer", undefined, undefined],
    ] as const) load(o, "ses_p", agent, skill, time += 2, scope, present)
    call(o, "ses_c", "coder", "c1", "bash", time += 2); load(o, "ses_c", "coder", "software-engineering", time += 2, undefined, true)

    const walked = (await o.walk("ses_p")).facts
    expect(walked.length).toBeGreaterThan(100) // More than two pages.
    const body = await o.stats("ses_p")
    const mine = body.members[0]
    const finished = walked.filter(fact => fact.kind === "tool-finished")
    expect(mine.tool_calls_recorded).toBe(finished.length)
    expect(mine.skill_tool_calls).toEqual({ completed: finished.filter(f => f.tool === "skill" && f.status === "completed").length, error: finished.filter(f => f.tool === "skill" && f.status === "error").length })
    expect(mine.skill_tool_calls).toEqual({ completed: 2, error: 1 })
    const loaded = walked.filter(fact => fact.kind === "skill-loaded")
    expect(mine.skill_loads).toBe(loaded.length)
    expect(mine.groups.reduce((sum: number, group: { count: number }) => sum + group.count, 0)).toBe(loaded.length)
    // Every group tally equals the entry route's detail for the same facts, including the work the entry shows.
    const expected = new Map<string, number>(), expectedChecks = new Map<string, number>()
    for (const fact of loaded) {
      const detail = (await o.open("ses_p", fact.entry)).entry
      const key = JSON.stringify([detail.skill, detail.agent, detail.work && [detail.work.action, detail.work.task]])
      expected.set(key, (expected.get(key) ?? 0) + 1)
      expectedChecks.set(key + detail.content_check, (expectedChecks.get(key + detail.content_check) ?? 0) + 1)
    }
    const shown = new Map<string, number>(), shownChecks = new Map<string, number>()
    for (const group of mine.groups) {
      const key = JSON.stringify([group.skill, group.agent, group.work && [group.work.action, group.work.task]])
      shown.set(key, (shown.get(key) ?? 0) + group.count)
      for (const [name, label] of [["included", "included"], ["not_included", "not-included"], ["not_checked", "not-checked"]] as const)
        if (group.content_check[name]) shownChecks.set(key + label, (shownChecks.get(key + label) ?? 0) + group.content_check[name])
      expect(group.content_check.included + group.content_check.not_included + group.content_check.not_checked).toBe(group.count)
    }
    expect(shown).toEqual(expected)
    expect(shownChecks).toEqual(expectedChecks)
    // Two Actions with one title stay two groups; work-less loads are one group, last for its skill and agent.
    const same = mine.groups.filter((g: any) => g.skill === "systematic-debugging" && g.agent === "coder" && g.work?.action === "Cache fix" && g.work.task === "t1")
    expect(same.map((g: any) => g.count).sort()).toEqual([1, 3])
    const resorted = [...mine.groups].sort((a, b) => order(a.skill, b.skill) || order(a.agent, b.agent) || (a.work === null ? 1 : 0) - (b.work === null ? 1 : 0))
    expect(mine.groups.map((g: any) => [g.skill, g.agent, g.work === null])).toEqual(resorted.map((g: any) => [g.skill, g.agent, g.work === null]))
    expect(mine.groups.filter((g: any) => g.skill === "test-driven-development" && g.agent === "coder")).toEqual([{ skill: "test-driven-development", agent: "coder",
      work: { action: "Cache fix", task: null }, count: 1, content_check: { included: 0, not_included: 1, not_checked: 0 } }])
    // The child is a member of its own with its own counts, after the selected Session.
    expect(body.members.map((m: any) => [m.relation, m.counted])).toEqual([["selected", true], ["child", true]])
    expect(body.members[1]).toMatchObject({ tool_calls_recorded: 1, skill_loads: 1, groups: [{ skill: "software-engineering", agent: "coder", work: null, count: 1 }] })
    expect(body.members[0].session).toEqual(o.handle("ses_p")); expect(body.members[1].session).toEqual(o.handle("ses_c")); expect(body.session).toEqual(o.handle("ses_p"))
    // The programmatic read and the route are one projection.
    const history = o.store.engineeringHistory
    const direct = history.sessionSkillStatistics({ members: ["ses_p", "ses_c"], boundary: history.ledgerBoundary(), issue: () => true })
    expect(direct.status === "available" && direct.members.map(m => m.counted && [m.skill_loads, m.tool_calls_recorded])).toEqual([[mine.skill_loads, mine.tool_calls_recorded], [1, 1]])
  })
})

test("S2 classified, system-agent, unreadable and duplicate-member rows and rows after the boundary are in no count and no group, and change no byte", async () => {
  await withOwner([{ id: "ses_p" }], async o => {
    call(o, "ses_p", "coder", "k1", "bash", 0); load(o, "ses_p", "coder", "tdd", 10, undefined, true)
    const clean = await o.statistics("ses_p")
    const boundary = o.store.engineeringHistory.ledgerBoundary()
    const read = () => JSON.stringify(o.store.engineeringHistory.sessionSkillStatistics({ members: ["ses_p"], boundary, issue: () => true }))
    const atBoundary = read()
    // Hidden rows: classified (a load and a finished call), written by `system`, unreadable (a number where text is required, an unknown host status)
    // and one that repeats a member so SQLite and JSON.parse would read it two ways.
    classify(o, load(o, "ses_p", "coder", "hidden-skill", 20).id)
    classify(o, call(o, "ses_p", "coder", "k2", "bash", 22).finished.id)
    rawRow(o, { session: "ses_p", kind: "observation", agent: "system", at: iso(30), data: { phase: "skill-load-result", skill_id: "system-skill" } })
    rawRow(o, { session: "ses_p", kind: "observation", at: iso(31), data: { phase: "skill-load-result", skill_id: 7 } })
    rawRow(o, { session: "ses_p", kind: "observation", at: iso(32), data: { phase: "finished", tool: "bash", status: "weird" } })
    const id = "dup-1", record = JSON.stringify({ agent: "coder", created_at: iso(33), data: { phase: "skill-load-result", skill_id: "dup-skill" }, id, kind: "observation", session_id: "ses_p" })
    o.db.query("INSERT INTO ledger(id,session_id,kind,data) VALUES(?,?,?,?)").run(id, "ses_p", "observation", record.replace('{"agent":"coder"', '{"agent":"coder","agent":"coder"'))
    expect(await o.statistics("ses_p")).toBe(clean)
    const late = JSON.parse(clean)
    // A visible row after the boundary is not in an answer at that boundary, and is in the next one.
    load(o, "ses_p", "coder", "later", 40)
    expect(read()).toBe(atBoundary)
    expect((await o.stats("ses_p")).members[0]).toMatchObject({ skill_loads: late.members[0].skill_loads + 1 })
    expect(JSON.stringify(await o.stats("ses_p"))).not.toMatch(/hidden-skill|system-skill|dup-skill/)
  })
})

test("S3 never counted is null, a counted zero is 0, and an error call or a completed call with no receipt is not a load", async () => {
  const rows: NativeRow[] = ["a", "b", "c", "d", "e", "f"].map(id => ({ id: "ses_" + id }))
  await withOwner(rows, async o => {
    // a: nothing recorded. b: only a bash call. c: a completed skill call and no receipt. d: a failed skill call. e: a receipt and no tool rows.
    // f: a tool that only started (its finish was never recorded).
    call(o, "ses_b", "coder", "b1")
    call(o, "ses_c", "coder", "c1", "skill")
    call(o, "ses_d", "coder", "d1", "skill", 0, "error")
    load(o, "ses_e", "coder", "tdd", 0)
    at(iso(0), () => o.observer.before({ sessionID: "ses_f", agent: "coder", messageID: "m", id: "f1", tool: "bash", input: {} } as never))
    const answer = async (id: string) => (await o.stats(id)).members[0]
    expect(await answer("ses_a")).toEqual({ session: o.handle("ses_a"), relation: "selected", counted: true, tool_calls_recorded: 0, skill_tool_calls: { completed: 0, error: 0 }, skill_loads: null, groups: [] })
    expect(await answer("ses_b")).toMatchObject({ tool_calls_recorded: 1, skill_tool_calls: { completed: 0, error: 0 }, skill_loads: 0, groups: [] })
    expect(await answer("ses_c")).toMatchObject({ tool_calls_recorded: 1, skill_tool_calls: { completed: 1, error: 0 }, skill_loads: 0, groups: [] })
    expect(await answer("ses_d")).toMatchObject({ tool_calls_recorded: 1, skill_tool_calls: { completed: 0, error: 1 }, skill_loads: 0, groups: [] })
    expect(await answer("ses_e")).toMatchObject({ tool_calls_recorded: 0, skill_loads: 1, groups: [{ skill: "tdd", count: 1, work: null, content_check: { included: 0, not_included: 0, not_checked: 1 } }] })
    expect(await answer("ses_f")).toMatchObject({ tool_calls_recorded: 0, skill_loads: null })
  })
})

test("S4 a fork, a child elsewhere, an over-bound child and a grandchild leave the answer as the native list without them would; a grandchild's facts are never counted", async () => {
  const kept: NativeRow[] = [{ id: "ses_p" }, { id: "ses_c1", parentID: "ses_p" }, { id: "ses_c2", parentID: "ses_p" }]
  const extra: NativeRow[] = [{ id: "ses_fork", parentID: "ses_p", fork: true }, { id: "ses_away", parentID: "ses_p", local: false }, { id: "ses_big", parentID: "ses_p" }, { id: "ses_g", parentID: "ses_c1" }]
  const write = (o: RetainedOwner, withExtra: boolean) => {
    call(o, "ses_p", "coder", "p1"); load(o, "ses_p", "coder", "tdd", 10)
    load(o, "ses_c1", "coder", "one", 20); load(o, "ses_c2", "reviewer", "two", 30)
    if (!withExtra) return
    for (const session of ["ses_fork", "ses_away", "ses_g"]) { call(o, session, "coder", "x-" + session, "skill", 40); load(o, session, "coder", "LEAK-" + session, 42) }
    for (let i = 0; i < 9; i++) at(iso(50 + i), () => o.store.record(actor("ses_big", "coder"), undefined, { kind: "claim", statement: "big " + i })) // 9 facts: over the bound of 8.
    load(o, "ses_big", "coder", "LEAK-big", 70) // The bound counts this fact too: the journal has 10.
  }
  const answers: string[] = []
  await withOwner([...kept, ...extra], async o => { write(o, true); answers.push(await o.statistics("ses_p")); expect(o.inventory.listed).toEqual(["ses_p"]) }, { rows: 8 })
  await withOwner(kept, async o => { write(o, false); answers.push(await o.statistics("ses_p")) }, { rows: 8 })
  expect(plain(answers[0]!)).toBe(plain(answers[1]!))
  expect(JSON.parse(answers[0]!).members.map((m: any) => m.relation)).toEqual(["selected", "child", "child"])
  expect(answers[0]).not.toMatch(/LEAK/)
  // The grandchild is a child of its own parent only: its facts are in that member's answer, and still in none of the grandparent's.
  await withOwner([...kept, extra[3]!], async o => {
    write(o, false); call(o, "ses_g", "coder", "g1", "skill", 40); load(o, "ses_g", "coder", "grandchild-skill", 42)
    const parent = await o.stats("ses_c1")
    expect(parent.members.map((m: any) => [m.relation, m.skill_loads])).toEqual([["selected", 1], ["child", 1]])
    expect(JSON.stringify((await o.stats("ses_p")))).not.toContain("grandchild-skill")
    // A classification that is not admitted for the schema makes the selected Session's own journal unreadable: nothing is answered.
    o.db.exec("CREATE TABLE schema_generation_probe(x)")
    expect(await o.statistics("ses_p")).toBe(UNAVAILABLE_BODY)
  })
})

/** An owner whose handle table starts EMPTY: nothing is pre-issued by a catalog read, as for a Session first reached by its handle. */
async function withFreshOwner<T>(rows: NativeRow[], body: (o: RetainedOwner) => Promise<T>, options: { rows?: number } = {}) {
  const f = ledgerFile(), o = openOwner(f.file, rows, options)
  try { return await body(o) } finally { o.close(); f.done() }
}
/** The statistics bytes for a Session whose handle is issued now (as the first read of it would). */
const freshAnswer = async (o: RetainedOwner, id: string) => {
  const bytes: string[] = []
  await o.journal.statistics(o.inventory.handles.issue(id)!.handle, json => bytes.push(json))
  expect(bytes).toHaveLength(1)
  return bytes[0]!
}
/** Opaque handles removed; the visible titles kept. */
const withoutHandlesOnly = (text: string) => JSON.stringify(JSON.parse(text), (key, value) => key === "handle" ? undefined : value)

test("S4b a child that is not eligible is never issued a handle: no handle slot and no budget is spent on it, before or after the selected Session's own check", async () => {
  const hidden: NativeRow = { id: "ses_big", parentID: "ses_p", title: "Hidden child" }
  const write = (o: RetainedOwner, withHidden: boolean) => {
    call(o, "ses_p", "coder", "p1"); load(o, "ses_p", "coder", "tdd", 10); load(o, "ses_c2", "reviewer", "two", 30)
    if (!withHidden) return
    for (let i = 0; i < 9; i++) at(iso(50 + i), () => o.store.record(actor("ses_big", "coder"), undefined, { kind: "claim", statement: "big " + i })) // Over the bound of 8.
    load(o, "ses_big", "coder", "LEAK-big", 70)
  }
  const answers: string[] = []
  // The unseen over-bound child comes FIRST in the host's list; its visible peer is reached with fresh handles.
  await withFreshOwner([{ id: "ses_p", title: "Parent" }, hidden, { id: "ses_c2", parentID: "ses_p", title: "Child two" }], async o => {
    write(o, true); answers.push(await freshAnswer(o, "ses_p"))
    expect(o.inventory.handles.entry("ses_big")).toBeUndefined() // The hidden child took no handle slot, and none of its text is in the answer.
    expect(answers[0]).not.toContain("Hidden child")
  }, { rows: 8 })
  await withFreshOwner([{ id: "ses_p", title: "Parent" }, { id: "ses_c2", parentID: "ses_p", title: "Child two" }], async o => { write(o, false); answers.push(await freshAnswer(o, "ses_p")) }, { rows: 8 })
  expect(withoutHandlesOnly(answers[0]!)).toBe(withoutHandlesOnly(answers[1]!))
  expect(JSON.parse(answers[0]!).members.map((m: any) => [m.session.title, m.relation, m.counted, m.skill_loads])).toEqual([["Parent", "selected", true, 1], ["Child two", "child", true, 1]])
  // One handle slot left: the hidden child must not take it from the visible one.
  await withFreshOwner([{ id: "ses_p" }, hidden, { id: "ses_c2", parentID: "ses_p" }], async o => {
    write(o, true)
    const self = o.inventory.handles.issue("ses_p")!
    for (let i = 0; i < 1998; i++) expect(o.inventory.handles.issue("filler-" + i)).toBeDefined() // 1,999 of 2,000.
    const bytes: string[] = []
    await o.journal.statistics(self.handle, json => bytes.push(json))
    const body = JSON.parse(bytes[0]!)
    expect(body.members.map((m: any) => [m.relation, m.counted, m.skill_loads])).toEqual([["selected", true, 1], ["child", true, 1]])
    expect(o.inventory.handles.entry("ses_big")).toBeUndefined()
    expect(bytes[0]).not.toContain("LEAK")
  }, { rows: 8 })
  // The table is full and the FIRST child, eligible, cannot be issued a handle: it is left out and its facts spend none of the budget, so the next child,
  // which already has a handle, is still counted. (The bound is 7: 2 + 3 for the first would leave no room for the second's 3.)
  await withFreshOwner([{ id: "ses_p" }, { id: "ses_c1", parentID: "ses_p" }, { id: "ses_c2", parentID: "ses_p" }], async o => {
    call(o, "ses_p", "coder", "p1"); load(o, "ses_p", "coder", "tdd", 10)
    for (let i = 0; i < 3; i++) call(o, "ses_c1", "coder", "a" + i, "bash", 20 + i * 2)
    for (let i = 0; i < 3; i++) load(o, "ses_c2", "coder", "tdd", 40 + i)
    const self = o.inventory.handles.issue("ses_p")!
    o.inventory.handles.issue("ses_c2")
    for (let i = 0; i < 1998; i++) o.inventory.handles.issue("filler-" + i)
    expect(o.inventory.handles.issue("ses_c1")).toBeUndefined() // Full.
    const bytes: string[] = []
    await o.journal.statistics(self.handle, json => bytes.push(json))
    expect(JSON.parse(bytes[0]!).members.map((m: any) => [m.relation, m.counted, m.skill_loads])).toEqual([["selected", true, 1], ["child", true, 3]])
  }, { rows: 7 })
  // The selected Session's own journal is not eligible: nothing is answered and no child is issued anything.
  await withFreshOwner([{ id: "ses_p" }, { id: "ses_c2", parentID: "ses_p" }], async o => {
    write(o, false)
    o.db.exec("CREATE TABLE schema_generation_probe(x)") // The classification is no longer admitted: no journal is readable.
    expect(await freshAnswer(o, "ses_p")).toBe(UNAVAILABLE_BODY)
    expect(o.inventory.handles.entry("ses_c2")).toBeUndefined()
  })
})

test("S1b recorded Action and task identity keeps groups apart even when the Action cannot be shown: unscoped, missing and same-title work are separate groups and no identity is sent", async () => {
  await withOwner([{ id: "ses_p" }], async o => {
    const a1 = action(o, "ses_p", "Cache fix", ["t1"]), a2 = action(o, "ses_p", "Cache fix", ["t1"])
    let time = 0
    const raw = (agent: string, scope?: { action: string; node?: string }) => rawRow(o, { session: "ses_p", kind: "observation", agent, at: iso(time += 2), ...(scope ? { action: scope.action, ...(scope.node ? { node: scope.node } : {}) } : {}),
      data: { phase: "skill-load-result", skill_id: "tdd" } })
    raw("coder") // Genuinely unscoped.
    raw("coder", { action: "ACTION-GONE-1", node: "t1" }); raw("coder", { action: "ACTION-GONE-1", node: "t9" }); raw("coder", { action: "ACTION-GONE-2", node: "t1" }); raw("coder", { action: "ACTION-GONE-2", node: "t1" })
    raw("coder", { action: a1.id, node: "t1" }); raw("coder", { action: a2.id, node: "t1" }) // Same title, readable.
    const text = await o.statistics("ses_p"), groups = JSON.parse(text).members[0].groups
    const noWork = groups.filter((g: any) => g.work === null)
    // Five recorded loads without a shown Action: unscoped, (gone-1,t1), (gone-1,t9), and (gone-2,t1) twice: four groups, never one.
    expect(noWork.map((g: any) => g.count).sort()).toEqual([1, 1, 1, 2])
    expect(groups.filter((g: any) => g.work?.action === "Cache fix").map((g: any) => g.count)).toEqual([1, 1]) // Same-title Actions stay two groups.
    expect(groups.map((g: any) => g.work === null)).toEqual([false, false, true, true, true, true]) // Work-less groups sort last.
    expect(JSON.parse(text).members[0].skill_loads).toBe(7)
    expect(groups.reduce((sum: number, g: any) => sum + g.count, 0)).toBe(7)
    expect(text).not.toMatch(/ACTION-GONE|"action_id"|"node/)
    for (const group of groups) expect(Object.keys(group)).toEqual(GROUP_KEYS)
    // The entry route shows the same work for each of these loads: none, for every one that has no shown Action.
    const entries = (await o.walk("ses_p")).facts.filter(fact => fact.kind === "skill-loaded")
    expect((await Promise.all(entries.map(async fact => (await o.open("ses_p", fact.entry)).entry.work === null))).filter(Boolean)).toHaveLength(5)
    expect(await o.statistics("ses_p")).toBe(text) // The same facts give the same bytes.
  })
})

test("S5 on a host that is not the qualified one the children are not read, and the answer says so", async () => {
  await withOwner([{ id: "ses_p" }, { id: "ses_c", parentID: "ses_p" }], async o => {
    call(o, "ses_p", "coder", "p1"); load(o, "ses_c", "coder", "tdd", 10)
    o.inventory.reads.length = 0
    const body = await o.stats("ses_p")
    expect(body.children_read).toBe(false)
    expect(body.members).toHaveLength(1)
    expect([o.inventory.listed, o.inventory.reads]).toEqual([[], ["ses_p"]]) // Only the Session's own admission.
  }, { familyQualified: false })
  await withOwner([{ id: "ses_p" }], async o => { expect((await o.stats("ses_p")).children_read).toBe(true) }, { familyQualified: true })
})

test("S6 a Session that is not admitted has no statistics, even when this instance witnessed rows for it; a stale or forged handle is the same bytes", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    at(iso(0), () => o.witness.bound("ses_a", () => o.store.record(actor("ses_a", "coder"), undefined, { kind: "claim", statement: "WITNESSED" })))
    load(o, "ses_a", "coder", "tdd", 1)
    expect((await o.stats("ses_a")).members[0].skill_loads).toBe(1)
    o.inventory.state.getFails.add("ses_a") // Moved, deleted or unreadable: the host no longer admits it.
    expect((await o.parse("ses_a")).scope).toBe("this-instance") // The fixture does have the fallback the timeline would give.
    expect(await o.statistics("ses_a")).toBe(UNAVAILABLE_BODY)
    o.inventory.state.getFails.clear()
    for (const forged of ["", "ses_a", "a".repeat(64), o.handle("ses_a").handle.toUpperCase()]) {
      const bytes: string[] = []
      await o.journal.statistics(forged, json => bytes.push(json))
      expect(bytes).toEqual([UNAVAILABLE_BODY])
    }
  })
})

test("S7 children share one budget of counted facts in native order: the first that would exceed it and every later one is not counted, and hidden rows move nothing", async () => {
  const rows: NativeRow[] = [{ id: "ses_p" }, { id: "ses_c1", parentID: "ses_p" }, { id: "ses_c2", parentID: "ses_p" }, { id: "ses_c3", parentID: "ses_p" }]
  const write = (o: RetainedOwner) => {
    call(o, "ses_p", "coder", "p1"); load(o, "ses_p", "coder", "tdd", 10) // 2 counted (one finished call, one load)
    call(o, "ses_c1", "coder", "a1"); load(o, "ses_c1", "coder", "tdd", 20); load(o, "ses_c1", "coder", "tdd", 21) // 3
    for (let i = 0; i < 3; i++) { call(o, "ses_c2", "coder", "b" + i, "bash", 30 + i * 2) } // 3, and 6 facts
    call(o, "ses_c3", "coder", "c1", "bash", 60) // 1: it would fit by itself, but it follows the child that did not.
  }
  const answer = async (limit: number, hide = false) => {
    let text = ""
    await withOwner(rows, async o => {
      write(o)
      if (hide) for (let i = 0; i < 40; i++) classify(o, load(o, "ses_c1", "coder", "hidden", 100 + i).id)
      text = await o.statistics("ses_p")
    }, { rows: limit })
    return text
  }
  // 2 + 3 = 5 and + 3 = 8 > 7: the second child is not counted, and neither is the third.
  const cut = JSON.parse(await answer(7))
  expect(cut.members.map((m: any) => [m.relation, m.counted])).toEqual([["selected", true], ["child", true], ["child", false], ["child", false]])
  expect(Object.keys(cut.members[2])).toEqual(["session", "relation", "counted"])
  expect(cut.members[2]).not.toHaveProperty("skill_loads") // Not counted is not zero.
  // Plenty of room: every child is counted. The cut is the budget's, not a property of the children.
  expect(JSON.parse(await answer(100)).members.map((m: any) => m.counted)).toEqual([true, true, true, true])
  // Forty classified rows on the earlier child: not facts, so not budget, and not one byte moves (the journal bound counts facts too).
  expect(plain(await answer(7, true))).toBe(plain(await answer(7)))
})

test("S8 the wire is a closed key set with no record ID, ledger position, digest, native identifier, tool input or result, or skill text", async () => {
  await withOwner([{ id: "ses_NATIVE_ID_do_not_leak" }, { id: "ses_child_native", parentID: "ses_NATIVE_ID_do_not_leak" }], async o => {
    const a = action(o, "ses_NATIVE_ID_do_not_leak", "Cache fix", ["t1"])
    const pair = call(o, "ses_NATIVE_ID_do_not_leak", "coder", "CALLID-7d41e2a9c0b5", "skill")
    load(o, "ses_NATIVE_ID_do_not_leak", "coder", "tdd", 10, { action_id: a.id, node_id: "t1" }, true)
    load(o, "ses_child_native", "coder", "tdd", 20)
    const text = await o.statistics("ses_NATIVE_ID_do_not_leak"), body = JSON.parse(text)
    expect(Object.keys(body)).toEqual(["session", "children_read", "members"])
    expect(Object.keys(body.session)).toEqual(["handle", "title"])
    for (const member of body.members) {
      expect(Object.keys(member.session)).toEqual(["handle", "title"])
      expect(Object.keys(member)).toEqual(COUNTED_KEYS)
      expect(Object.keys(member.skill_tool_calls)).toEqual(["completed", "error"])
      for (const group of member.groups) { expect(Object.keys(group)).toEqual(GROUP_KEYS); expect(Object.keys(group.content_check)).toEqual(["included", "not_included", "not_checked"]) }
    }
    expect(Object.keys(body.members[0].groups[0].work)).toEqual(["action", "task"])
    // The handles are the only 64-character hexadecimal text; the rest holds nothing a digest or identifier could be.
    let rest = text
    for (const member of body.members) rest = rest.replaceAll(member.session.handle, "HANDLE")
    expect(rest).not.toMatch(/[a-f0-9]{32}/)
    const ids = (o.db.query("SELECT id FROM ledger").all() as Array<{ id: string }>).map(row => row.id)
    const material = [...ids, a.id, "ses_NATIVE_ID_do_not_leak", "ses_child_native", "message-CALLID", "CALLID-7d41e2a9c0b5", "INPUT-SECRET", "RESULT-SECRET", "sha256", "record_id", "seq", "digest",
      pair.started.data.input_digest, pair.finished.data.result_digest, pair.started.data.correlation_key, pair.started.data.observer_epoch, "entry", "omitted"]
    for (const secret of material) expect(text, String(secret)).not.toContain(String(secret))
  })
})

test("S9 an owner that ended after the admission read, or while the children were read, answers the one unavailable answer, and the answer is sent once", async () => {
  await withOwner([{ id: "ses_p" }, { id: "ses_c", parentID: "ses_p" }], async o => {
    load(o, "ses_p", "coder", "tdd", 0)
    expect((await o.stats("ses_p")).members[0].skill_loads).toBe(1)
    // The owner ends while the admission read is held.
    let release!: () => void
    o.inventory.state.readGate = new Promise<void>(resolve => { release = resolve })
    const heldAdmission: string[] = []
    const held = o.journal.statistics(o.handle("ses_p").handle, json => heldAdmission.push(json))
    o.inventory.dispose(); release(); await held
    expect(heldAdmission).toEqual([UNAVAILABLE_BODY])
  })
  await withOwner([{ id: "ses_p" }, { id: "ses_c", parentID: "ses_p" }], async o => {
    load(o, "ses_p", "coder", "tdd", 0)
    // The owner ends while the child list is read: the answer is built from nothing the ended owner issued.
    const journal = createSessionJournal({ handles: o.inventory.handles, entries: o.inventory.entries, witness: o.witness, history: o.store.engineeringHistory, get: o.inventory.read,
      children: async id => { const listed = await o.inventory.children(id); o.inventory.dispose(); return listed }, isLocal: o.inventory.isLocal, placement: o.inventory.placement.check, signal: o.inventory.signal,
      familyQualified: true, report: message => o.inventory.reports.push(message) })
    const sent: string[] = []
    await journal.statistics(o.handle("ses_p").handle, json => sent.push(json))
    expect(sent).toEqual([UNAVAILABLE_BODY])
  })
  // A send that throws (the connection is gone) is swallowed, and the answer was still handed over once.
  await withOwner([{ id: "ses_p" }], async o => {
    let calls = 0
    await o.journal.statistics(o.handle("ses_p").handle, () => { calls++; throw new Error("closed") })
    expect(calls).toBe(1)
  })
})

async function freePort() {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}

test("the route hands over the owner's exact bytes, for the handle the rail issued and for nothing else", async () => {
  // The production route table over a real Store (ARS-025 section 12): the listener hands over what the statistics owner sends, byte for byte.
  const inventory = nativeInventory([{ id: "ses_p" }, { id: "ses_c", parentID: "ses_p" }])
  const site = routeSite(inventory)
  const port = await freePort(), origin = `http://127.0.0.1:${port}`
  const listener = await startDashboardListener(port, site.routes)
  try {
    const writer = { observer: new Observer(site.store), store: site.store }
    call(writer, "ses_p", "coder", "p1"); load(writer, "ses_p", "coder", "tdd", 10); load(writer, "ses_c", "coder", "tdd", 20)
    const post = async (request: object | string, path = "/catalog/session/statistics") => fetch(origin + path, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" },
      body: typeof request === "string" ? request : JSON.stringify(request) })
    const handle = (await (await post({}, "/catalog/sessions")).json() as { rows: Array<{ handle: string }> }).rows[0]!.handle
    const over = await post({ handle })
    expect([over.status, over.headers.get("content-type"), over.headers.get("cache-control")]).toEqual([200, "application/json", "no-store"])
    const overText = await over.text()
    const sent: string[] = []
    await site.routes.statistics(handle, json => sent.push(json))
    expect(sent).toHaveLength(1)
    expect(overText).toBe(sent[0]!)
    expect(Object.keys(JSON.parse(overText))).toEqual(["session", "scope", "tracking", "tools", "team"])
    expect(await (await post({ handle: "z".repeat(64) })).text()).toBe(UNAVAILABLE_BODY)
    expect((await post({ handle: 7 })).status).toBe(400)
  } finally { await listener?.close(); site.close(); inventory.dispose() }
})
