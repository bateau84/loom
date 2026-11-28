import { expect, spyOn, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Observer } from "../src/context.js"
import { EvaluationSubjects } from "../src/evaluation-subject.js"
import { LearningSources } from "../src/learning-sources.js"
import { digest, type LedgerRecord } from "../src/model.js"
import { registeredLoom } from "./helpers/registered-loom.js"
import { method, openState } from "./helpers/evaluator-execution-fixture.js"

/** Real registered callbacks and both SQLite owners; only the native registration
 * host is simulated. No inference or native-history crawler is involved. */
async function fixture() {
  const config = (capture: "off" | "automatic") =>
    `agents: {}\ninstructions: {enabled: false}\nledger: {capture: ${capture}}\nlearning: {coalesce-ms: 60000}\n`
  const f = await registeredLoom([], { beforeSetup: directory => writeFile(join(directory, ".loom.yaml"), config("off")) })
  const state = openState(join(f.directory, "state", "loom", "actions-v1", digest({ project: "tool-help", canonical: f.directory })))
  const actor = { session_id: "s", agent: "author" }
  for (const [id, agent] of [["s", "author"], ["reader", "investigator"]])
    f.sessions.set(id!, { id, agent, projectID: "tool-help", location: { directory: f.directory } })
  const record = (statement: string, kind: "result" | "concern" = "result") => state.store.record(actor, undefined, { kind, statement })
  const run = async () => {
    let result = await state.learning.automatic.run(actor.session_id, async () => {}, new AbortController().signal, { incremental: true })
    for (let attempt = 0; result.state === "pending" && attempt < 10; attempt++)
      result = await state.learning.automatic.run(actor.session_id, async () => {}, new AbortController().signal, { incremental: true })
    expect(result.state).toBe("complete")
    expect(result.batch_id).toBeString()
    return result.batch_id!
  }
  const automaticCapture = () => writeFile(join(f.directory, ".loom.yaml"), config("automatic"))
  const preview = () => f.invoke("history", { operation: "preview-population", selection: {
    target: { kind: "session", id: actor.session_id }, question: "Explain the original engineering attempt and its limitations." } })
  const rows = () => (state.ledger.query("SELECT data FROM ledger ORDER BY seq").all() as Array<{ data: string }>)
    .map(row => JSON.parse(row.data) as LedgerRecord)
  // Observe the initial disabled startup drain before enabling audit capture.
  // Native hooks then use the configured 60s coalescing window, so background
  // processing cannot add unrelated source reads to this foreground contract.
  const deadline = Date.now() + 4000
  try {
    while ((await f.invoke("insights", { operation: "evaluation-status" })).result.queued) {
      if (Date.now() >= deadline) throw new Error("Disabled startup drain did not settle")
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  } catch (error) { state.close(); await f.close(); throw error }
  return { f, state, actor, record, run, automaticCapture, preview, rows,
    async close() { state.close(); await f.close() } }
}

test("public learning-source resolves only the selected original, including its final revalidation", async () => {
  const t = await fixture()
  try {
    const selected = t.record("Selected engineering original"), other = t.record("Unrelated original must not be read")
    const batch = await t.run(), frozen = t.state.learning.automatic.history.frozenIncrement(batch, "s")
    const member = frozen.members.find(item => item.source_refs.some(ref => ref.id === selected.id))!
    const sourceIndex = member.source_refs.findIndex(ref => ref.id === selected.id)
    const resolve = spyOn(LearningSources.prototype, "resolve")
    t.f.permission.beforeReturn = async () => {
      if (t.f.permissionRequests.at(-1).resources.some((resource: string) => resource.includes(":record:" + other.id)))
        throw new Error("Unselected original denied")
    }
    try {
      const response = (await t.f.invoke("insights", { operation: "learning-source", batch_id: batch,
        member_key: member.key, source_index: sourceIndex })).result
      expect(response).toMatchObject({ availability: "available", source: { id: selected.id }, value: { data: { statement: selected.data.statement } } })
      expect(resolve.mock.calls.length).toBeGreaterThan(0)
      expect([...new Set(resolve.mock.calls.map(([ref]) => ref.id))]).toEqual([selected.id])
      expect(t.f.permissionRequests.some(request => request.resources.some((resource: string) => resource.includes(":record:" + other.id)))).toBe(false)
      expect(t.f.nativeListRequests).toHaveLength(0)
    } finally { resolve.mockRestore(); t.f.permission.beforeReturn = undefined }
  } finally { await t.close() }
})

test.each(["summary", "concerns", "progress"] as const)("public %s authorizes retained earlier originals before reading any source", async section => {
  const t = await fixture()
  try {
    const retained = t.record("Earlier unresolved finding that remains private", "concern")
    await t.run()
    t.record("Later verification does not clear the earlier finding")
    const batch = await t.run()
    const resolve = spyOn(LearningSources.prototype, "resolve")
    let denied = false
    t.f.permission.beforeReturn = async () => {
      if (t.f.permissionRequests.at(-1).resources.some((resource: string) => resource.includes(":record:" + retained.id))) {
        denied = true
        throw new Error("Retained original denied")
      }
    }
    try {
      await expect(t.f.invoke("insights", section === "progress" ? { operation: "learning-progress" }
        : { operation: "learning-report", batch_id: batch, section })).rejects.toThrow("Retained original denied")
      expect(denied).toBe(true)
      expect(resolve).not.toHaveBeenCalled()
    } finally { resolve.mockRestore(); t.f.permission.beforeReturn = undefined }
  } finally { await t.close() }
})

test("all legacy evaluation readers and preparation reject incremental batches before resolving originals", async () => {
  const t = await fixture()
  try {
    const privateOriginal = t.record("Incremental concern is unavailable through a legacy route", "concern")
    const batch = await t.run(), frozen = t.state.learning.automatic.history.frozenIncrement(batch, "s")
    const member = frozen.members[0]!, report = t.state.learning.automatic.history.report(batch, "s")!
    await t.automaticCapture()
    const inputs = [
      { operation: "evaluation", batch_id: batch },
      { operation: "evaluation-members", batch_id: batch },
      { operation: "evaluation-sources", batch_id: batch, member_key: member.key },
      { operation: "evaluation-observations", batch_id: batch, member_key: member.key, report_id: report.id },
      { operation: "evaluation-preparation", batch_id: batch },
      { operation: "evaluation-preparation-members", batch_id: batch, request_id: "unissued", manifest_sha256: "a".repeat(64) },
      { operation: "evaluation-preparation-source", batch_id: batch, request_id: "unissued", manifest_sha256: "a".repeat(64), member_key: member.key, source_index: 0 },
      { operation: "evaluation-admission", batch_id: batch, request_id: "unissued", manifest_sha256: "a".repeat(64), attempt_id: "unissued" },
    ]
    const resolve = spyOn(LearningSources.prototype, "resolve")
    t.f.permission.beforeReturn = async () => {
      if (t.f.permissionRequests.at(-1).resources.some((resource: string) => resource.includes(":record:" + privateOriginal.id)))
        throw new Error("Exact original denied")
    }
    try {
      for (const input of inputs) {
        await expect(t.f.invoke("insights", input)).rejects.toThrow(/authorized learning-|Evaluator preparation unavailable/)
        expect(resolve).not.toHaveBeenCalled()
      }
      await expect(t.f.invoke("review", { operation: "prepare-evaluation", batch_id: batch, method: method(), budget_policy: null }))
        .rejects.toThrow(/incremental|unavailable/i)
      expect((await t.f.invoke("insights", { operation: "evaluations" })).result.items).toEqual([])
      expect(resolve).not.toHaveBeenCalled()
      expect(t.f.sessionCreates).toHaveLength(0)
      expect(t.f.sessionPrompts).toHaveLength(0)
    } finally { resolve.mockRestore(); t.f.permission.beforeReturn = undefined }
  } finally { await t.close() }
})

test("empty and original previews still render when both optional audit writes and wrapper hints fail", async () => {
  const t = await fixture()
  const domain = () => ({ ledger: t.state.ledger.query("SELECT id,data FROM ledger ORDER BY seq").all(),
    tables: t.state.derived.query("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all(),
    objectives: t.state.derived.query("SELECT id FROM learning_objectives").all(), actions: t.state.ledger.query("SELECT id FROM actions").all() })
  try {
    await t.automaticCapture()
    const activity = spyOn(EvaluationSubjects.prototype, "recordActivity").mockImplementation(() => { throw new Error("Audit disk unavailable") })
    const hint = spyOn(Observer.prototype, "noteLearningInvocation").mockImplementation(() => { throw new Error("Learning wrapper continuity capacity reached") })
    try {
      const before = domain(), empty = (await t.preview()).result
      expect(empty).toMatchObject({ member_count: 0, freeze: null })
      expect(empty.freeze_unavailable).toContain("No eligible evidence")
      expect(domain()).toEqual(before)
      const original = t.record("Visible engineering source despite audit unavailability"), populated = domain()
      const view = (await t.preview()).result
      expect(view.items.map((item: { source: { id: string } }) => item.source.id)).toEqual([original.id])
      const html = await t.f.tools.get("history").execute({ ...view.navigation.repeat, response_format: "html" },
        { sessionID: "s", agent: "author", messageID: "message", id: "tool-call", signal: new AbortController().signal })
      expect(html.content).toContain("Session evidence foundation")
      expect(html.content).toContain("Visible engineering source despite audit unavailability")
      const response = await t.f.tools.get("history").execute({ ...view.items[0].inspect, response_format: "html" },
        { sessionID: "s", agent: "author", messageID: "message", id: "tool-call", signal: new AbortController().signal })
      expect(response.content).toContain("<!doctype html>")
      expect(response.content).toContain("Visible engineering source despite audit unavailability")
      expect(domain()).toEqual(populated)
      expect(activity).toHaveBeenCalled()
      expect(hint).toHaveBeenCalled()
    } finally { hint.mockRestore(); activity.mockRestore() }
  } finally { await t.close() }
})

test("an established empty Session subject offers a readable preview without an impossible freeze request", async () => {
  const t = await fixture()
  try {
    const established = (await t.f.invoke("review", { operation: "establish-subject", target: { kind: "session", id: "s" },
      question: "Inspect this empty historical boundary." })).result
    const preview = (await t.f.invoke("history", established.preview)).result
    expect(preview.manifest.selection.subject_id).toBe(established.subject.subject_id)
    expect(preview).toMatchObject({ member_count: 0, freeze: null })
    expect(preview.freeze_unavailable).toContain("No eligible evidence")
    await expect(t.f.invoke("review", { operation: "freeze-population", selection: preview.manifest.selection,
      preview_sha256: preview.manifest_sha256 })).rejects.toThrow("No eligible evidence")
    expect(t.state.derived.query("SELECT name FROM sqlite_schema WHERE type='table' AND name='learning_retrospective_populations'").all()).toEqual([])
  } finally { await t.close() }
})

async function mixedCalls(t: Awaited<ReturnType<typeof fixture>>, wrapperTool: string) {
  await t.automaticCapture()
  const outer = { sessionID: "s", agent: "author", messageID: "message", id: "tool-call", tool: wrapperTool,
    input: { code: "await shell(); await loom.history();" } }
  const inner = { ...outer, tool: "shell", input: { command: "inspect-waybar" } }
  await t.f.hooks.get("execute.before")(outer)
  await t.f.hooks.get("execute.before")(inner)
  await t.f.hooks.get("execute.after")({ ...inner, status: "error", error: { message: "Engineering command was aborted" } })
  const recorded = t.rows()
  expect(recorded).toHaveLength(3)
  expect(recorded.every(record => record.data.message_id === outer.messageID && record.data.call_id === outer.id)).toBe(true)
  return { outer, wrapper: recorded[0]!, engineering: recorded.slice(1) }
}

test("a failed unique inner learning read excludes its exact unfinished outer wrapper before a subject freezes", async () => {
  const t = await fixture()
  try {
    await t.automaticCapture()
    const outer = { sessionID: "s", agent: "author", messageID: "same-message", id: "outer-learning", tool: "execute",
      input: { code: "await tools.loom.insights({operation:'learning-source'});" } }
    const sibling = { ...outer, id: "outer-engineering", input: { code: "await tools.shell({command:'inspect'});" } }
    const engineering = { ...sibling, tool: "shell", id: "inner-engineering", input: { command: "inspect" } }
    for (const call of [outer, sibling, engineering]) await t.f.hooks.get("execute.before")(call)
    await t.f.hooks.get("execute.after")({ ...engineering, status: "completed", result: { content: "Engineering result" } })
    const inner = { ...outer, id: "inner-learning", signal: new AbortController().signal }
    await expect(t.f.withNativePermissionSource(outer, () => t.f.tools.get("insights").execute({ operation: "learning-source",
      batch_id: "unavailable-batch", member_key: "unavailable-member", source_index: 0 }, inner))).rejects.toThrow()
    expect(t.f.permissionRequests.some(request => request.source?.id === inner.id)).toBe(true)
    expect(t.f.permissionEvaluations.some(event => event.source?.id === outer.id)).toBe(true)
    const rows = t.rows(), wrapper = rows.find(row => row.data.call_id === outer.id)!
    const expected = rows.filter(row => row.id !== wrapper.id).map(row => row.id).sort()
    const established = (await t.f.invoke("review", { operation: "establish-subject", target: { kind: "session", id: "s" },
      question: "Inspect engineering sources after an actual failed learning retrieval." })).result
    const preview = (await t.f.invoke("history", established.preview)).result
    expect(preview.items.map((item: { source: { id: string } }) => item.source.id).sort()).toEqual(expected)
    const frozen = (await t.f.invoke("review", preview.freeze)).result
    expect(frozen.items.map((item: { source: { id: string } }) => item.source.id).sort()).toEqual(expected)
    expect(t.rows()).toEqual(rows)
    const activities = (t.state.derived.query("SELECT data_json FROM learning_subject_activities ORDER BY sequence").all() as Array<{ data_json: string }>)
      .map(row => JSON.parse(row.data_json))
    expect(activities.filter(activity => activity.invocation.call_id === outer.id)).toHaveLength(1)
    expect(activities.find(activity => activity.invocation.call_id === outer.id)).toMatchObject({ returned_bytes: 0 })
    expect(activities.find(activity => activity.invocation.call_id === inner.id && activity.outcome === "failed"))
      .toMatchObject({ detail: "insights:learning-source", returned_bytes: 0 })
  } finally { await t.close() }
})

test("overlapping same-message execute siblings bind only the registered learning operation's native receipt", async () => {
  const t = await fixture()
  let resume!: () => void
  const blocked = new Promise<void>(resolve => { resume = resolve })
  let entered!: () => void
  const waiting = new Promise<void>(resolve => { entered = resolve })
  let pending: Promise<unknown> | undefined
  try {
    await t.automaticCapture()
    t.record("Engineering evidence remains available while learning waits")
    const outer = { sessionID: "s", agent: "author", messageID: "parallel-message", id: "parallel-learning-outer", tool: "execute", input: { code: "learning" } }
    const sibling = { ...outer, id: "parallel-engineering-outer", input: { code: "engineering" } }
    for (const call of [outer, sibling]) await t.f.hooks.get("execute.before")(call)
    let held = false
    t.f.permission.beforeReturn = async request => {
      if (request.source?.id === "parallel-learning-inner" && !held) { held = true; entered(); await blocked }
    }
    // A misleading permission label has no authority to classify an ordinary
    // history read. Only the registered operation's owned scope may do so.
    t.f.permission.receipt = event => ({ ...event, metadata: { purpose: "evaluation" } })
    const signal = new AbortController().signal
    pending = t.f.withNativePermissionSource(outer, () => t.f.tools.get("history").execute({ operation: "preview-population",
      selection: { target: { kind: "session", id: "s" }, question: "Inspect concurrent engineering work." } },
      { ...outer, id: "parallel-learning-inner", signal }))
    await waiting
    const engineering = await t.f.withNativePermissionSource<{ content: string }>(sibling, () => t.f.tools.get("history").execute(
      { operation: "read", session_id: "s", response_format: "json" }, { ...sibling, id: "parallel-engineering-inner", signal }))
    expect(engineering.content).toBeString()
    resume()
    const response = await pending as { content: string }, view = JSON.parse(response.content).result
    const outerRows = t.rows().filter(row => row.data.tool === "execute")
    expect(view.items.map((item: { source: { id: string } }) => item.source.id)).toContain(outerRows.find(row => row.data.call_id === sibling.id)!.id)
    expect(view.items.map((item: { source: { id: string } }) => item.source.id)).not.toContain(outerRows.find(row => row.data.call_id === outer.id)!.id)
    const activities = (t.state.derived.query("SELECT data_json FROM learning_subject_activities ORDER BY sequence").all() as Array<{ data_json: string }>).map(row => JSON.parse(row.data_json))
    expect(activities.filter(activity => activity.invocation.call_id === outer.id)).toHaveLength(1)
    expect(activities.some(activity => activity.invocation.call_id === sibling.id)).toBe(false)
    expect(activities.reduce((sum, activity) => sum + (activity.returned_bytes ?? 0), 0)).toBe(Buffer.byteLength(response.content, "utf8"))
    expect(t.f.permissionEvaluations.some(event => event.source?.id === sibling.id)).toBe(true)
    expect(t.f.permissionEvaluations.every(event => event.effect === "allow")).toBe(true)
    await t.f.hooks.get("execute.after")({ ...sibling, status: "completed", result: engineering })
    await t.f.hooks.get("execute.after")({ ...outer, status: "completed", result: { content: "Learning preview delivered" } })
    expect(t.rows().find(row => row.data.phase === "finished" && row.data.call_id === sibling.id)!.data.learning_purpose).toBeUndefined()
    expect(t.rows().find(row => row.data.phase === "finished" && row.data.call_id === outer.id)!.data.learning_purpose).toBe("contains-evaluation")
  } finally { resume(); await pending?.catch(() => {}); await t.close() }
})

test("a rejected pre-assert input leaves its distinct native outer uncorrelated", async () => {
  const t = await fixture()
  try {
    await t.automaticCapture()
    const outer = { sessionID: "s", agent: "author", messageID: "invalid-message", id: "invalid-outer", tool: "execute", input: { code: "invalid input" } }
    await t.f.hooks.get("execute.before")(outer)
    const requests = t.f.permissionRequests.length
    await expect(t.f.withNativePermissionSource(outer, () => t.f.tools.get("insights").execute({ operation: "learning-source", unsupported_input: true },
      { ...outer, id: "invalid-inner", signal: new AbortController().signal }))).rejects.toThrow()
    expect(t.f.permissionRequests).toHaveLength(requests)
    await t.f.hooks.get("execute.after")({ ...outer, status: "completed", result: { content: "Invalid inner input was rejected" } })
    expect(t.rows().filter(row => row.data.call_id === outer.id).every(row => row.data.learning_purpose === undefined)).toBe(true)
    expect(t.state.learning.automatic.sources.snapshot("s").members.flatMap(member => member.source_refs.map(ref => ref.id)).sort())
      .toEqual(t.rows().map(row => row.id).sort())
  } finally { await t.close() }
})

test("native correlation audit failure preserves a read-only preview and the ordinary late observation", async () => {
  const t = await fixture()
  try {
    await t.automaticCapture()
    const original = t.record("Preview remains readable when optional native correlation storage fails")
    const outer = { sessionID: "s", agent: "author", messageID: "audit-message", id: "audit-outer", tool: "execute", input: { code: "preview" } }
    await t.f.hooks.get("execute.before")(outer)
    const rows = t.rows(), tables = t.state.derived.query("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()
    const activity = spyOn(EvaluationSubjects.prototype, "recordActivity").mockImplementation(() => { throw new Error("Optional native correlation audit unavailable") })
    try {
      const response = await t.f.withNativePermissionSource<{ content: string }>(outer, () => t.f.tools.get("history").execute({ operation: "preview-population",
        selection: { target: { kind: "session", id: "s" }, question: "Inspect available original evidence." } },
        { ...outer, id: "audit-inner", signal: new AbortController().signal }))
      expect(JSON.parse(response.content).result.items.some((item: { source: { id: string } }) => item.source.id === original.id)).toBe(true)
      expect(t.rows()).toEqual(rows)
      expect(t.state.derived.query("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()).toEqual(tables)
      expect(t.f.permissionEvaluations.filter(event => event.source?.id === outer.id).every(event => event.effect === "allow")).toBe(true)
    } finally { activity.mockRestore() }
    await t.f.hooks.get("execute.after")({ ...outer, status: "completed", result: { content: "Permitted preview delivered" } })
    expect(t.rows().at(-1)!.data).toMatchObject({ call_id: outer.id, learning_purpose: "contains-evaluation" })
    expect(t.state.learning.automatic.sources.snapshot("s").members.flatMap(member => member.source_refs.map(ref => ref.id))).toEqual([original.id])
  } finally { await t.close() }
})

test.each(["Session", "agent", "message", "missing-source", "unobserved-outer", "finished-outer", "start-agent", "start-Session"])(
  "a mismatched %s cannot correlate a learning invocation to an outer observation", async mismatch => {
    const t = await fixture()
    try {
      await t.automaticCapture()
      const outer = { sessionID: "s", agent: "author", messageID: "binding-message", id: "binding-outer", tool: "execute", input: { code: "opaque" } }
      const observed = { ...outer, ...(mismatch === "start-agent" ? { agent: "another-agent" } : {}),
        ...(mismatch === "start-Session" ? { sessionID: "reader" } : {}) }
      await t.f.hooks.get("execute.before")(observed)
      if (mismatch === "finished-outer") await t.f.hooks.get("execute.after")({ ...observed, status: "completed", result: { content: "Already finished" } })
      t.f.permission.receipt = event => ({ ...event,
        ...(mismatch === "Session" ? { sessionID: "reader" } : {}), ...(mismatch === "agent" ? { agent: "another-agent" } : {}),
        source: mismatch === "missing-source" ? undefined : { ...event.source,
          ...(mismatch === "message" ? { messageID: "another-message" } : {}),
          ...(mismatch === "unobserved-outer" ? { id: "unobserved-outer" } : {}) } })
      await t.f.withNativePermissionSource(outer, () => t.f.tools.get("insights").execute({ operation: "learning-progress" },
        { ...outer, id: "binding-inner", signal: new AbortController().signal }))
      const activities = t.state.derived.query("SELECT call_id FROM learning_subject_activities").all() as Array<{ call_id: string }>
      expect(activities.every(activity => activity.call_id === "binding-inner")).toBe(true)
      if (mismatch !== "finished-outer") await t.f.hooks.get("execute.after")({ ...observed, status: "completed", result: { content: "Finished" } })
      expect(t.rows().filter(row => row.data.call_id === outer.id).every(row => row.data.learning_purpose === undefined)).toBe(true)
    } finally { await t.close() }
  })

test.each(["denied", "revoked"])("a %s native preview stays failed while its exact wrapper correlation remains separately auditable", async decision => {
  const t = await fixture()
  try {
    await t.automaticCapture()
    t.record("The denied preview must not disclose this original")
    const outer = { sessionID: "s", agent: "author", messageID: "denied-message", id: "denied-outer", tool: "execute", input: { code: "preview" } }
    await t.f.hooks.get("execute.before")(outer)
    const before = t.rows()
    if (decision === "denied") t.f.permission.error = new Error("Native read denied")
    else t.f.permission.beforeReturn = async request => {
      if (request.metadata?.view_sha256) t.f.permission.error = new Error("Native read revoked")
    }
    await expect(t.f.withNativePermissionSource(outer, () => t.f.tools.get("history").execute({ operation: "preview-population",
      selection: { target: { kind: "session", id: "s" }, question: "Inspect permitted originals." } },
      { ...outer, id: "denied-inner", signal: new AbortController().signal }))).rejects.toThrow("Native read")
    expect(t.rows()).toEqual(before)
    expect(t.state.derived.query("SELECT COUNT(*) AS n FROM learning_subject_subjects").get()).toEqual({ n: 0 })
    const activities = (t.state.derived.query("SELECT data_json FROM learning_subject_activities").all() as Array<{ data_json: string }>).map(row => JSON.parse(row.data_json))
    expect(activities.filter(activity => activity.invocation.call_id === outer.id)).toHaveLength(1)
    expect(activities.find(activity => activity.invocation.call_id === outer.id)).toMatchObject({ returned_bytes: 0,
      outcome: decision === "denied" ? "denied" : "started" })
    expect(activities.find(activity => activity.invocation.call_id === "denied-inner" && activity.outcome === "failed"))
      .toMatchObject({ returned_bytes: 0, detail: "history:preview-population" })
    if (decision === "denied") expect(t.f.permissionEvaluations.filter(event => event.source?.id === outer.id)
      .every(event => event.effect === "deny")).toBe(true)
  } finally { await t.close() }
})

test("unavailable optional permission-hook registration preserves foreground instructions and native capture", async () => {
  const f = await registeredLoom([], { permissionHooks: false, beforeSetup: directory => writeFile(join(directory, ".loom.yaml"),
    "agents: {author: {enabled: true, roles: [implementation]}}\ninstructions: {enabled: true}\nledger: {capture: automatic}\nlearning: {coalesce-ms: 60000}\n") })
  try {
    const event = { sessionID: "s", agent: "author", system: [] as Array<{ type: string; text: string }>, messages: [], tools: {}, options: {} }
    await f.hooks.get("context")(event)
    expect(event.system.length).toBeGreaterThan(0)
    const call = { sessionID: "s", agent: "author", messageID: "ordinary-message", id: "ordinary-call", tool: "shell", input: { command: "inspect" } }
    await f.hooks.get("execute.before")(call)
    await f.hooks.get("execute.after")({ ...call, status: "completed", result: { content: "Ordinary work" } })
    const read = await f.invoke("record", { operation: "query", session_only: true })
    expect(read.result.items.filter((row: LedgerRecord) => row.data.call_id === call.id).map((row: LedgerRecord) => row.data.phase).sort())
      .toEqual(["finished", "started"])
  } finally { await f.close() }
})

test.each(["execute", "codemode"])("a retrospective read excludes the %s wrapper but retains engineering siblings with the same native IDs", async wrapperTool => {
  const t = await fixture()
  try {
    const calls = await mixedCalls(t, wrapperTool), batch = await t.run()
    const persisted = t.state.derived.query("SELECT source_refs FROM learning_evaluation_members ORDER BY ordinal").all()
    expect(t.state.learning.automatic.history.report(batch, "s")!.availability).toBe("available")
    const preview = (await t.preview()).result
    expect(preview.items.map((item: { source: { id: string } }) => item.source.id).sort())
      .toEqual(calls.engineering.map(record => record.id).sort())
    expect(t.state.learning.automatic.history.report(batch, "s")).toMatchObject({ availability: "source-unavailable", body: null })
    expect(t.state.derived.query("SELECT source_refs FROM learning_evaluation_members ORDER BY ordinal").all()).toEqual(persisted)
    expect(t.rows()).toEqual([calls.wrapper, ...calls.engineering])
  } finally { await t.close() }
})

test.each(["execute", "codemode"])("late %s completion preserves history and withdraws its earlier interpretation after a failed preview audit", async wrapperTool => {
  const t = await fixture()
  try {
    const calls = await mixedCalls(t, wrapperTool), batch = await t.run()
    const reports = t.state.derived.query("SELECT id,body_json FROM learning_evaluation_reports ORDER BY id").all()
    const membership = t.state.derived.query("SELECT source_refs FROM learning_evaluation_members ORDER BY ordinal").all()
    const activity = spyOn(EvaluationSubjects.prototype, "recordActivity").mockImplementation(() => { throw new Error("Preview audit unavailable") })
    try { await t.preview() } finally { activity.mockRestore() }
    expect(t.state.learning.automatic.history.report(batch, "s")!.availability).toBe("available")
    await t.f.hooks.get("execute.after")({ ...calls.outer, status: "completed", result: { content: "Preview rendered" } })
    const rows = t.rows()
    expect(rows.slice(0, 3)).toEqual([calls.wrapper, ...calls.engineering])
    expect(rows.at(-1)!.data).toMatchObject({ tool: wrapperTool, start_id: calls.wrapper.id,
      attribution: "captured-at-start", learning_purpose: "contains-evaluation" })
    expect(t.state.learning.automatic.history.report(batch, "s")).toMatchObject({ availability: "source-unavailable", body: null })
    expect(t.state.derived.query("SELECT id,body_json FROM learning_evaluation_reports ORDER BY id").all()).toEqual(reports)
    expect(t.state.derived.query("SELECT source_refs FROM learning_evaluation_members ORDER BY ordinal").all()).toEqual(membership)
    expect(t.state.learning.automatic.sources.snapshot("s").members.flatMap(member => member.source_refs.map(ref => ref.id)).sort())
      .toEqual(calls.engineering.map(record => record.id).sort())
  } finally { await t.close() }
})

test("authorized population reads keep another owner's subject separate from the reader's activity audit", async () => {
  const t = await fixture()
  try {
    const original = t.record("Historical engineering source shared with an authorized investigator")
    const established = (await t.f.invoke("review", { operation: "establish-subject", target: { kind: "session", id: "s" }, question: "Inspect the historical work." })).result
    const preview = (await t.f.invoke("history", established.preview)).result
    const frozen = (await t.f.invoke("review", preview.freeze)).result
    await t.automaticCapture()
    const view = (await t.f.invoke("history", { operation: "population", population_id: frozen.population_id,
      manifest_sha256: frozen.manifest_sha256 }, "reader", "investigator")).result
    expect(view.owner_session).toBe("s")
    expect(view.items.map((item: { source: { id: string } }) => item.source.id)).toEqual([original.id])
    const rows = t.state.derived.query("SELECT data_json FROM learning_subject_activities WHERE session_id='reader' ORDER BY sequence").all() as Array<{ data_json: string }>
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(JSON.parse(row.data_json).subject_id).toBeNull()
    expect(JSON.parse(rows.at(-1)!.data_json)).toMatchObject({ outcome: "succeeded", actor: { session_id: "reader" } })
  } finally { await t.close() }
})

test.each(["establish", "preview", "preview-replay", "subject", "population"] as const)(
  "recorded-completion %s authorizes the exact original before hydration or disclosure", async route => {
    const t = await fixture()
    try {
      t.record("Earlier engineering work remains independently inspectable")
      const completion = t.state.store.append({ ...t.actor, kind: "completion", data: { statement: "Private authored completion" } })
      const target = { kind: "session" as const, id: "s" }, question = "Inspect work through this recorded completion."
      const subject = t.state.learning.automatic.subjects.establish(t.actor, { target, question,
        cutoff: { kind: "recorded-completion", record_id: completion.id } })
      let tool = "history", request: Record<string, unknown>
      const preview = { operation: "preview-population", selection: { target, question, cutoff: subject.cutoff } }
      if (route === "establish") {
        tool = "review"
        request = { operation: "establish-subject", target, question, cutoff: { kind: "recorded-completion", record_id: completion.id } }
      } else if (route === "preview") request = preview
      else if (route === "preview-replay") request = (await t.f.invoke("history", preview)).result.navigation.repeat
      else if (route === "subject") request = { operation: "subject", subject_id: subject.subject_id, subject_sha256: subject.sha256 }
      else {
        const established = (await t.f.invoke("review", { operation: "establish-subject", target, question,
          cutoff: { kind: "recorded-completion", record_id: completion.id } })).result
        const selected = (await t.f.invoke("history", { ...established.preview, selection: { ...established.preview.selection,
          exclusions: [{ record_id: completion.id, reason: "Inspect the preceding work; keep the completion only as a boundary reference." }] } })).result
        expect(selected.items.some((item: { source: { id: string } }) => item.source.id === completion.id)).toBe(false)
        const frozen = (await t.f.invoke("review", selected.freeze)).result
        request = { operation: "population", population_id: frozen.population_id, manifest_sha256: frozen.manifest_sha256 }
      }
      const before = t.state.derived.query("SELECT COUNT(*) AS n FROM learning_subject_subjects").get()
      const hydrate = spyOn(LearningSources.prototype, "recordedCompletion")
      let denied = false
      t.f.permission.beforeReturn = async () => {
        if (t.f.permissionRequests.at(-1).resources.some((resource: string) =>
          resource.includes(":record:" + completion.id) && resource.endsWith(":view:record-full"))) {
          denied = true
          throw new Error("Completion original denied")
        }
      }
      try {
        await expect(t.f.invoke(tool, request)).rejects.toThrow("Completion original denied")
        expect(denied).toBe(true)
        expect(hydrate).not.toHaveBeenCalled()
        expect(t.state.derived.query("SELECT COUNT(*) AS n FROM learning_subject_subjects").get()).toEqual(before)
      } finally { t.f.permission.beforeReturn = undefined; hydrate.mockRestore() }
    } finally { await t.close() }
  })

test("authorized recorded-completion subject metadata survives loss of its original", async () => {
  const t = await fixture()
  try {
    const completion = t.state.store.append({ ...t.actor, kind: "completion", data: { statement: "Original no longer retained" } })
    const subject = t.state.learning.automatic.subjects.establish(t.actor, { target: { kind: "session", id: "s" },
      question: "Read the immutable completed boundary.", cutoff: { kind: "recorded-completion", record_id: completion.id } })
    t.state.ledger.query("DELETE FROM ledger WHERE id=?").run(completion.id)
    const view = (await t.f.invoke("history", { operation: "subject", subject_id: subject.subject_id, subject_sha256: subject.sha256 })).result
    expect(view.subject).toEqual(subject)
    expect(t.f.permissionRequests.some(request => request.resources.some((resource: string) =>
      resource.includes(":record:" + completion.id) && resource.endsWith(":view:record-full")))).toBe(true)
  } finally { await t.close() }
})
