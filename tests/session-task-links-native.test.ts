import { test, expect } from "bun:test"
import { workReference } from "../src/collaboration.js"
import { TASK_LINK_POSITIONS } from "../src/retained-journal.js"
import type { NativeRow } from "./helpers/fake-native-inventory.js"
import { actor, at, iso, ledgerFile, openOwner, withoutHandles, UNAVAILABLE_BODY, type RetainedOwner } from "./helpers/retained-owner.js"

// ADR-007 section 4 and Confirmation cases 10c and 19: a task's deciding report links to its exact journal entry. The positions are
// counted from the visible answer BEFORE any reporting Session is looked at, so which reporters are denied changes no other position.
// Real Store, ledger, Plan derivation, owner module and handle codec; only the native Session reads are faked, and counted.

/**
 * One Action tied to `ses_s` by a saved Plan, with one task per entry of `reporters` (task `t<i>` reported complete by that Session),
 * `extraTasks` further tasks with no report, and `denied` Sessions that live in another worktree. Every report has the same agent
 * and the time `iso(i)`, so two builds differ only in who reported.
 */
async function build(reporters: string[], options: { extraTasks?: number; denied?: string[] } = {}) {
  const denied = new Set(options.denied ?? [])
  const names = [...new Set(reporters)]
  const rows: NativeRow[] = [{ id: "ses_s" }, ...names.filter(name => name !== "ses_s").map(id => ({ id, ...(denied.has(id) ? { local: false } : {}) }))]
  const f = ledgerFile(), o = openOwner(f.file, rows)
  await o.listed()
  const action = o.store.create("Ship the cache", "g", actor("ses_s"))
  const nodes = [...reporters.map((_, i) => ({ id: `t${i}`, kind: "task" as const, title: `Task ${i}` })),
    ...Array.from({ length: options.extraTasks ?? 0 }, (_, i) => ({ id: `x${i}`, kind: "task" as const, title: `Unreported ${i}` }))]
  o.store.savePlan(action.id, 0, nodes, actor("ses_s", "planner"))
  const plan = o.store.plan(action.id)
  const reports = reporters.map((session, i) => at(iso(i), () => o.store.collaboration.complete(actor(session, "coder"),
    { work_ref: workReference(o.store.action(action.id), plan, `t${i}`), statement: `report ${i}` })))
  const handle = JSON.parse(o.actions.list(o.handle("ses_s").handle)).actions[0].handle as string
  const read = async () => {
    o.inventory.reads.length = 0
    const text = await o.plan("ses_s", handle)
    return { text, plan: JSON.parse(text).plan as { progress: string; nodes: Array<{ id: string; progress?: { last_report?: Record<string, any> } }> }, reads: [...o.inventory.reads] }
  }
  return { o, f, action, reports, read, close() { o.close(); f.done() } }
}
const linked = (plan: { nodes: Array<{ id: string; progress?: { last_report?: Record<string, any> } }> }) =>
  plan.nodes.filter(node => node.progress?.last_report?.entry).map(node => node.id)
const distinct = <T>(values: T[]) => [...new Set(values)]
const sessions = (count: number, prefix = "ses_r") => Array.from({ length: count }, (_, i) => `${prefix}${i}`)

test("a task's report links to its exact entry: the reporter's handle, a sealed entry handle, and the report's own detail", async () => {
  const s = await build(["ses_r0", "ses_r1", "ses_r2"], { denied: ["ses_r2"] })
  try {
    const { plan, reads } = await s.read()
    expect(plan.progress).toBe("shown")
    // Two admitted reporters are linked, the one in another worktree is not, and at most three admission reads were made.
    expect(linked(plan)).toEqual(["t0", "t1"])
    expect(reads.slice().sort()).toEqual(["ses_r0", "ses_r1", "ses_r2"])
    const first = plan.nodes[0]!.progress!.last_report!
    expect(Object.keys(first)).toEqual(["kind", "revision", "agent", "recorded_at", "entry"])
    expect(Object.keys(first.entry)).toEqual(["session", "entry"])
    expect(first.entry.session).toBe(s.o.handle("ses_r0").handle)
    expect(first.entry.entry.length).toBeLessThanOrEqual(256)
    // Following the link reads that exact report: with the reporter's own handle and nothing else.
    const detail = (await s.o.open("ses_r0", first.entry.entry)).entry
    expect(detail).toMatchObject({ kind: "completion-reported", agent: "coder", text: "report 0", references: [], work: { task: "t0", revision: 1, task_title: "Task 0" } })
    expect(detail.work.action).toBe("Ship the cache")
    // The link does not open under another Session's handle, and the denied position has none and shows no sign of why.
    expect(await s.o.entry("ses_r1", first.entry.entry)).toBe(UNAVAILABLE_BODY)
    expect(JSON.stringify(plan.nodes[2])).not.toContain("entry")
    expect(JSON.stringify(plan)).not.toMatch(/record_id|"seq"|sha256|ses_r/)
  } finally { s.close() }
})

test("10c a classified completion withholds the whole Plan's progress: no last_report, no task links and no reads at all", async () => {
  const s = await build(["ses_r0", "ses_r1", "ses_r2"])
  try {
    expect(linked((await s.read()).plan)).toEqual(["t0", "t1", "t2"]) // The control: the same Plan links before.
    s.o.db.query("UPDATE ledger SET data=json_set(data,'$.data.semantic_v1',json('{}')) WHERE id=?").run(s.reports[1]!.id)
    const { plan, reads } = await s.read()
    expect(plan.progress).toBe("withheld")
    expect(plan.nodes.every(node => node.progress === undefined)).toBe(true)
    expect(reads).toEqual([])
  } finally { s.close() }
})

test("10c over the cutoff: 51 positions, two denied reports from one Session or from two, give no task links, no native read, and identical bytes", async () => {
  const eligible = sessions(49)
  const build51 = (second: string) => build([...eligible, "ses_d0", second], { denied: ["ses_d0", second] })
  const a = await build51("ses_d0"), b = await build51("ses_d1")
  try {
    const [one, two] = [await a.read(), await b.read()]
    for (const answer of [one, two]) {
      expect(answer.plan.nodes).toHaveLength(51)
      expect(answer.plan.nodes.every(node => node.progress?.last_report && !node.progress.last_report.entry)).toBe(true)
      expect(answer.reads).toEqual([]) // No reporting Session is resolved or probed.
    }
    expect(one.plan.nodes.map(node => node.progress!.last_report!.agent)).toEqual(two.plan.nodes.map(node => node.progress!.last_report!.agent))
    expect(JSON.stringify(withoutHandles(JSON.parse(one.text)))).toBe(JSON.stringify(withoutHandles(JSON.parse(two.text))))
    expect(TASK_LINK_POSITIONS).toBe(50)
  } finally { a.close(); b.close() }
}, 60000)

test("10c at the cutoff, with denials: exactly the 48 eligible positions are linked and each opens its own report, whether the two denied reports share a reporter or not", async () => {
  const eligible = sessions(48)
  const build50 = (second: string) => build([...eligible, "ses_d0", second], { denied: ["ses_d0", second] })
  const a = await build50("ses_d0"), b = await build50("ses_d1")
  try {
    const [one, two] = [await a.read(), await b.read()]
    const expected = Array.from({ length: 48 }, (_, i) => `t${i}`)
    for (const answer of [one, two]) expect(linked(answer.plan)).toEqual(expected)
    // The denied reporters were probed (one admission read each distinct Session); the answer shows nothing of which or how many.
    expect(one.reads).toHaveLength(49)
    expect(two.reads).toHaveLength(50)
    expect(JSON.stringify(withoutHandles(JSON.parse(one.text)))).toBe(JSON.stringify(withoutHandles(JSON.parse(two.text))))
    // Following any linked position focuses its exact fact.
    for (const index of [0, 17, 47]) {
      const link = one.plan.nodes[index]!.progress!.last_report!.entry
      expect(link.session).toBe(a.o.handle(eligible[index]!).handle)
      expect((await a.o.open(eligible[index]!, link.entry)).entry).toMatchObject({ kind: "completion-reported", text: `report ${index}` })
    }
  } finally { a.close(); b.close() }
}, 60000)

test("10c at the cutoff, all eligible, and positions not tasks: every one of 50 positions is linked and one admission is read per distinct reporter", async () => {
  const shared = sessions(25), reporters = [...shared, ...shared] // 50 positions from 25 Sessions: each reports two tasks.
  const s = await build(reporters, { extraTasks: 20 })
  try {
    const { plan, reads } = await s.read()
    expect(plan.nodes).toHaveLength(70)
    expect(linked(plan)).toEqual(reporters.map((_, i) => `t${i}`)) // The 20 tasks with no report change nothing.
    expect(reads.slice().sort()).toEqual(distinct(reporters).sort())
    // A task's report that is a later reporter's: the same Session's handle, a different entry.
    const [first, again] = [plan.nodes[0]!.progress!.last_report!.entry, plan.nodes[25]!.progress!.last_report!.entry]
    expect(first.session).toBe(again.session)
    expect(first.entry).not.toBe(again.entry)
    expect((await s.o.open("ses_r0", again.entry)).entry.text).toBe("report 25")
  } finally { s.close() }
}, 60000)

test("19 a task link is by record identity: the deciding reopening, never a QA of the same agent at the same time; a report from a Session that is not admitted gets none", async () => {
  const s = await build(["ses_r0"])
  try {
    const { o } = s
    const plan = o.store.plan(s.action.id)
    // A QA and then the reopening, by the same agent at the same recorded time.
    at(iso(50), () => o.store.record(actor("ses_r0", "reviewer"), { action_id: s.action.id, node_id: "t0" }, { kind: "qa", statement: "QA at the same time", verdict: "fail" }))
    const reopened = at(iso(50), () => o.store.collaboration.reopen(actor("ses_r0", "reviewer"), { action_id: s.action.id, node_id: "t0" }, "Reopened: ttl=0 still fails"))
    const { plan: shown } = await s.read()
    const report = shown.nodes[0]!.progress!.last_report!
    expect([report.kind, report.agent, report.recorded_at]).toEqual(["reopen", "reviewer", iso(50)])
    const detail = (await o.open("ses_r0", report.entry.entry)).entry
    expect(detail).toMatchObject({ kind: "reopened", agent: "reviewer", text: "Reopened: ttl=0 still fails" })
    expect(Object.keys(detail)).toEqual(["kind", "recorded_at", "agent", "work", "text"])
    expect(reopened.id).toBeTruthy()
    expect(plan.revision).toBe(1)
    // The QA is its own entry, a different handle.
    const facts = (await o.walk("ses_r0")).facts
    expect(facts.map(fact => fact.kind)).toEqual(["completion-reported", "qa", "reopened"])
    expect(facts[1]!.entry).not.toBe(report.entry.entry)
    // The reporter is no longer admitted: the position keeps its visible report and loses only its link.
    o.inventory.state.rows.find(row => row.id === "ses_r0")!.local = false
    const away = (await s.read()).plan.nodes[0]!.progress!.last_report!
    expect(away).toEqual({ kind: "reopen", revision: report.revision, agent: "reviewer", recorded_at: iso(50) })
  } finally { s.close() }
})
