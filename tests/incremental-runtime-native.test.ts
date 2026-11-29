import { test, expect, spyOn } from "bun:test"
import { Database } from "bun:sqlite"
import { defaults } from "../src/config.js"
import { Learning } from "../src/learning.js"
import { Store } from "../src/store.js"
import { registerAutomaticLearning } from "../src/learning-runtime.js"
import { INCREMENTAL_SCOPE } from "../src/automatic-learning.js"
import { digest } from "../src/model.js"

async function until(check: () => boolean, label: string, timeout = 5000) {
  const deadline = Date.now() + timeout
  while (!check()) { if (Date.now() >= deadline) throw new Error("Timed out: " + label); await new Promise(r => setTimeout(r, 5)) }
}
async function fixture(callbacks: { onIncrement?: () => Promise<void>; onCatchUp?: () => Promise<void | { retry_at?: number }>;
  onPermission?: (input: { resources: string[] }) => Promise<void>; classifySession?: () => Promise<void> } = {}) {
  const ledger = new Database(":memory:"), db = new Database(":memory:"), store = new Store(ledger), learning = new Learning(db, store, ledger)
  const actor = { session_id: "session", agent: "ordinary-agent" }, config = defaults(), hooks = new Map<string, (input: any) => Promise<void>>()
  config.learning.coalesce_ms = 10; config.learning.max_sources = 2
  const permissions: unknown[] = [], warnings: unknown[] = [], signal = new AbortController()
  const runtime = await registerAutomaticLearning({
    session: { hook: async (name: string, callback: any) => { hooks.set(name, callback); return { dispose: async () => { hooks.delete(name) } } } },
    permission: { assert: async (input: { resources: string[] }) => { permissions.push(input); await callbacks.onPermission?.(input) } },
  } as any, { learning, ledgerPath: "ledger", learningPath: "learning", signal: signal.signal,
    getConfig: async () => ({ config, errors: [], sources: [] }), checkedSession: async id => ({ id, agent: actor.agent }),
    warn: error => warnings.push(error), onIncrement: callbacks.onIncrement, onCatchUp: callbacks.onCatchUp,
    classifySession: callbacks.classifySession })
  const idle = () => learning.automatic.history.opportunity(actor.session_id)?.state === "idle"
  return { ledger, db, store, learning, actor, config, hooks, permissions, warnings, runtime, signal, idle,
    close: async () => { await runtime.dispose(); db.close(); ledger.close() } }
}

test("existing scheduler coalesces many work/idle events, catches up at startup, and inference failure cannot stop deterministic increments", async () => {
  let interpretations = 0, reconciliations = 0
  const f = await fixture({ onIncrement: async () => { interpretations++; throw new Error("quota exhausted") }, onCatchUp: async () => { reconciliations++ } })
  try {
    for (let i = 0; i < 5; i++) f.store.record(f.actor, undefined, { kind: "result", statement: "Prior recorded work " + i })
    f.runtime.start()
    for (let i = 0; i < 100; i++) { f.runtime.notify(f.actor.session_id); await f.hooks.get("experimental.idle")!({ sessionID: f.actor.session_id }) }
    await until(f.idle, "startup source catch-up")
    expect(f.learning.automatic.history.listScope(f.actor.session_id, INCREMENTAL_SCOPE).items).toHaveLength(3)
    expect(interpretations).toBe(3)
    expect(f.warnings).toContain("Incremental interpretation unavailable; deterministic source processing continues")
    const previous = interpretations
    for (let i = 0; i < 10; i++) await f.hooks.get("experimental.idle")!({ sessionID: f.actor.session_id })
    await until(() => reconciliations >= 2, "unchanged opportunity reconciliation")
    await until(f.idle, "unchanged idle settlement")
    expect(interpretations).toBe(previous)
    expect(f.learning.automatic.history.listScope(f.actor.session_id, INCREMENTAL_SCOPE).items).toHaveLength(3)
    expect(f.ledger.query("SELECT COUNT(*) AS n FROM ledger").get()).toEqual({ n: 5 })
    expect(f.permissions.length).toBeGreaterThan(0)
  } finally { await f.close() }
})

test("continued active notifications do not postpone the first processing opportunity indefinitely", async () => {
  const f = await fixture()
  let timer: ReturnType<typeof setInterval> | undefined
  try {
    f.config.learning.coalesce_ms = 80
    f.store.record(f.actor, undefined, { kind: "concern", statement: "Finding during prolonged active work" })
    timer = setInterval(() => f.runtime.notify(f.actor.session_id), 10)
    f.runtime.notify(f.actor.session_id)
    await until(() => f.learning.automatic.history.latestInScope(f.actor.session_id, INCREMENTAL_SCOPE, true) !== null, "bounded coalescing while work continues")
    expect(f.learning.automatic.history.latestInScope(f.actor.session_id, INCREMENTAL_SCOPE, true)!.report_id).not.toBeNull()
    expect(f.runtime.status().automatic_model_calls).toBe(false)
  } finally { if (timer) clearInterval(timer); await f.close() }
})

test("a blocked source failure settles the opportunity without a busy loop and retries only on a later opportunity", async () => {
  const f = await fixture()
  try {
    const original = f.store.record(f.actor, undefined, { kind: "result", statement: "Original retained source" })
    const resolve = f.learning.automatic.sources.resolve.bind(f.learning.automatic.sources)
    const failure = spyOn(f.learning.automatic.sources, "resolve").mockImplementation((ref, ns) => ref.id === original.id ? null : resolve(ref, ns))
    f.runtime.notify(f.actor.session_id)
    await until(() => f.learning.automatic.history.opportunity(f.actor.session_id)?.state === "blocked", "blocked queue settlement")
    const calls = failure.mock.calls.length
    await new Promise(r => setTimeout(r, 80))
    expect(failure.mock.calls.length).toBe(calls)
    failure.mockRestore()
    f.runtime.notify(f.actor.session_id)
    await until(f.idle, "restored original retry")
    expect(f.learning.automatic.history.listScope(f.actor.session_id, INCREMENTAL_SCOPE).items).toHaveLength(1)
    expect(f.learning.automatic.history.latestInScope(f.actor.session_id, INCREMENTAL_SCOPE, true)).not.toBeNull()
  } finally { await f.close() }
})

test("a denied participant source reports authorization failure after successful purpose classification and recovers", async () => {
  let denied = true, classified = 0
  const f = await fixture({ classifySession: async () => { classified++ }, onPermission: async input => {
    if (denied && input.resources.some(resource => resource.startsWith("loom:evidence:") && resource.includes("session:child")))
      throw new Error("Selected child permission revoked")
  } })
  try {
    const dispatches = f.learning.automatic.dispatches
    const dispatch = dispatches.begin(f.actor, { session_id: f.actor.session_id, message_id: "parent-input", call_id: "owned-dispatch" },
      f.actor.agent, digest("Inspect the engineering source"))
    dispatches.bind(dispatch.dispatch_id, { id: "child", parentID: f.actor.session_id, agent: f.actor.agent })
    dispatches.prompt(dispatch.dispatch_id, "child", "child-input")
    const original = f.store.record({ session_id: "child", agent: f.actor.agent }, undefined,
      { kind: "result", statement: "Participating child finding" })
    dispatches.settle("child", "child-input")
    f.store.record(f.actor, undefined, { kind: "result", statement: "Parent engineering work" })
    f.runtime.notify(f.actor.session_id)
    await until(() => f.learning.automatic.history.opportunity(f.actor.session_id)?.state === "blocked", "participant permission block")
    expect(classified).toBeGreaterThan(0)
    expect(f.learning.automatic.history.opportunity(f.actor.session_id)?.reason).toBe("native-authorization-unavailable")
    expect(f.learning.automatic.history.latestInScope(f.actor.session_id, INCREMENTAL_SCOPE, true)).toBeNull()
    denied = false
    f.runtime.notify(f.actor.session_id)
    await until(f.idle, "restored participant source permission")
    const completed = f.learning.automatic.history.latestInScope(f.actor.session_id, INCREMENTAL_SCOPE, true)!
    expect(f.learning.automatic.history.frozenIncrement(completed.id, f.actor.session_id).members
      .flatMap(member => member.source_refs).some(ref => ref.id === original.id)).toBe(true)
  } finally { await f.close() }
})

test("the registered worker authorizes a retired child's retained finding before loading the next parent report", async () => {
  let denied = false
  const f = await fixture({ onPermission: async input => {
    if (denied && input.resources.some(resource => resource.startsWith("loom:evidence:") && resource.includes("session:retained-child")))
      throw new Error("Retired child's source permission revoked")
  } })
  try {
    // Complete startup before the child exists so this witness has one scheduled
    // root opportunity; its owned child's independent work is not a second reader.
    f.store.record(f.actor, undefined, { kind: "result", statement: "Initial parent work" })
    f.runtime.notify(f.actor.session_id)
    await until(f.idle, "initial root catch-up")
    const automatic = f.learning.automatic, dispatches = automatic.dispatches
    const dispatch = dispatches.begin(f.actor, { session_id: f.actor.session_id, message_id: "retained-parent", call_id: "retained-dispatch" },
      f.actor.agent, digest("Retain the unresolved engineering finding"))
    dispatches.bind(dispatch.dispatch_id, { id: "retained-child", parentID: f.actor.session_id, agent: f.actor.agent })
    dispatches.prompt(dispatch.dispatch_id, "retained-child", "retained-input")
    const concern = f.store.record({ session_id: "retained-child", agent: f.actor.agent }, undefined,
      { kind: "concern", statement: "Earlier child finding still requires source authority" })
    dispatches.settle("retained-child", "retained-input")
    for (let attempt = 0; ; attempt++) {
      const result = await automatic.runIncrement(f.actor.session_id, async () => {}, new AbortController().signal)
      if (result.replayed) break
      if (attempt === 10) throw new Error("Child page did not retire")
    }
    f.store.record(f.actor, undefined, { kind: "result", statement: "Parent continues after child page retirement" })
    const retired = await automatic.runIncrement(f.actor.session_id, async () => {}, new AbortController().signal)
    const before = automatic.history.report(retired.batch_id!, f.actor.session_id)!
    expect((before.body as any).participation?.participants ?? []).toEqual([])
    expect((before.body as any).retained.concerns.map((item: any) => item.source.id)).toContain(concern.id)
    f.store.record(f.actor, undefined, { kind: "result", statement: "Next parent increment requires the earlier finding" })
    const resolve = spyOn(automatic.sources, "resolve"), report = spyOn(automatic.history, "report")
    denied = true; f.runtime.notify(f.actor.session_id)
    await until(() => automatic.history.opportunity(f.actor.session_id)?.state === "blocked", "retired finding admission block")
    expect(automatic.history.opportunity(f.actor.session_id)?.reason).toBe("native-authorization-unavailable")
    expect(resolve).not.toHaveBeenCalled(); expect(report).not.toHaveBeenCalled()
    resolve.mockRestore(); report.mockRestore()
    expect(automatic.history.incrementalHead(f.actor.session_id, INCREMENTAL_SCOPE, true)!.id).toBe(retired.batch_id!)
    denied = false; f.runtime.notify(f.actor.session_id)
    await until(f.idle, "restored retained source grant")
    expect(automatic.history.incrementalHead(f.actor.session_id, INCREMENTAL_SCOPE, true)!.id).not.toBe(retired.batch_id!)
    expect(automatic.history.report(retired.batch_id!, f.actor.session_id)).toEqual(before)
  } finally { await f.close() }
})

test("one idle schedules the existing retry timer for interpretation age and cancellation fences that continuation", async () => {
  let deadline = 0, calls = 0, completed = 0, cancelPhase = false, cancelledRuns = 0
  let armed!: () => void
  const cancellationArmed = new Promise<void>(resolve => { armed = resolve })
  const f = await fixture({ onCatchUp: async () => {
    calls++
    if (!deadline) deadline = Date.now() + 150
    if (cancelPhase) armed()
    if (Date.now() < deadline) return { retry_at: deadline }
    if (cancelPhase) cancelledRuns++
    else completed = 1
  } })
  try {
    f.store.record(f.actor, undefined, { kind: "result", statement: "A small increment waits for its age threshold" })
    await f.hooks.get("experimental.idle")!({ sessionID: f.actor.session_id })
    await until(f.idle, "initial age wait")
    await until(() => completed === 1, "age deadline without another work or idle event")
    expect(calls).toBeGreaterThanOrEqual(2)
    expect(f.learning.automatic.history.listScope(f.actor.session_id, INCREMENTAL_SCOPE).items).toHaveLength(1)
    deadline = Date.now() + 150; cancelPhase = true
    f.runtime.notify(f.actor.session_id)
    await cancellationArmed
    f.signal.abort()
    const stopped = calls
    await new Promise(resolve => setTimeout(resolve, 190))
    expect(calls).toBe(stopped)
    expect(completed).toBe(1)
    expect(cancelledRuns).toBe(0)
  } finally { await f.close() }
})

test("legacy readers route incremental data to its granular authorization boundary before any original read", async () => {
  const f = await fixture()
  try {
    f.store.record(f.actor, undefined, { kind: "concern", statement: "A retained finding requires the source-specific reader" })
    const completed = await f.learning.automatic.runIncrement(f.actor.session_id, async () => {}, new AbortController().signal)
    const member = f.learning.automatic.history.members(completed.batch_id!, f.actor.session_id).items[0]!
    const resolve = spyOn(f.learning.automatic.sources, "resolve")
    for (const operation of ["evaluation", "evaluation-members", "evaluation-sources", "evaluation-observations", "evaluation-preparation", "evaluation-admission"])
      expect(() => f.runtime.read({ operation, batch_id: completed.batch_id!, member_key: member.key, report_id: member.report_id }, f.actor.session_id, true))
        .toThrow("authorized learning-progress")
    expect(f.runtime.read({ operation: "evaluations" }, f.actor.session_id, true)).toEqual({ items: [], next_before: null })
    expect(f.runtime.read({ operation: "evaluation-status" }, f.actor.session_id, true)).toMatchObject({ reporting_mode: "incremental", inspect: { operation: "learning-progress" } })
    expect(() => f.learning.automatic.history.preparationPopulation(completed.batch_id!, f.actor.session_id))
      .toThrow("legacy source route")
    expect(resolve).not.toHaveBeenCalled(); resolve.mockRestore()
  } finally { await f.close() }
})
