import { expect, test } from "bun:test"
import { join } from "node:path"
import { canonical, digest } from "../src/model.js"
import { registeredLoom } from "./helpers/registered-loom.js"
import { openState } from "./helpers/evaluator-execution-fixture.js"

test("registered progress explains an admission block before the first checkpoint and recovers without losing originals", async () => {
  const f = await registeredLoom()
  const state = openState(join(f.directory, "state", "loom", "actions-v1", digest({ project: "tool-help", canonical: f.directory })))
  try {
    const actor = { session_id: "s", agent: "author" }
    const original = state.store.record(actor, undefined, { kind: "claim", statement: "Ordinary source retained while purpose is unknown." })
    const history = state.learning.automatic.history
    history.noteOpportunity("s", "native-source-opportunity")
    history.setOpportunity("s", "blocked", "learning-purpose-unavailable")
    const before = state.derived.query("SELECT COUNT(*) AS n FROM learning_evaluation_batches").get()
    const progress = (await f.invoke("insights", { operation: "learning-progress" })).result
    expect(progress.state).toBe("blocked")
    expect(progress.items).toEqual([])
    expect(progress.processing_block).toEqual({ reason: "learning-purpose-unavailable",
      inspect: { tool: "insights", arguments: { operation: "evaluation-status" } } })
    const status = (await f.invoke(progress.processing_block.inspect.tool, progress.processing_block.inspect.arguments)).result
    expect(status.opportunity).toMatchObject({ state: "blocked", reason: "learning-purpose-unavailable" })
    for (const response_format of ["html", "markdown"]) {
      const output = await f.tools.get("insights").execute({ operation: "learning-progress", response_format }, {
        sessionID: "s", agent: "author", messageID: "progress-message", id: "progress-read", signal: new AbortController().signal,
      })
      expect(output.content).toContain("Processing needs attention")
      expect(output.content).toContain("Automatic processing is paused; original records, instructions and work context remain available.")
      expect(output.content).not.toContain("No eligible evidence processed yet")
    }
    expect(state.derived.query("SELECT COUNT(*) AS n FROM learning_evaluation_batches").get()).toEqual(before)
    expect(state.store.records({ session_id: "s" }).items.map(record => record.id)).toEqual([original.id])
    history.noteOpportunity("s", "startup-source-discovery")
    const recovered = (await f.invoke("insights", { operation: "learning-progress" })).result
    expect(recovered.processing_block).toBeNull()
    expect(recovered.items).toEqual([])
    expect(recovered.committed).toEqual(progress.committed)
  } finally { state.close(); await f.close() }
})

test("registered progress keeps saved reports readable during current participant-capacity failure", async () => {
  const f = await registeredLoom()
  const state = openState(join(f.directory, "state", "loom", "actions-v1", digest({ project: "tool-help", canonical: f.directory })))
  try {
    const actor = { session_id: "s", agent: "author" }, automatic = state.learning.automatic
    const original = state.store.record(actor, undefined, { kind: "concern", statement: "Saved engineering finding remains inspectable." })
    const committed = await automatic.runIncrement("s", async () => {}, new AbortController().signal)
    expect(committed.state).toBe("complete")
    const report = canonical(automatic.history.report(committed.batch_id!, "s"))
    for (let index = 0; index < 65; index++) {
      const dispatch = automatic.dispatches.begin(actor, { session_id: "s", message_id: "m-" + index, call_id: "c-" + index }, "investigator", digest(index))
      automatic.dispatches.bind(dispatch.dispatch_id, { id: "unfinished-" + index, parentID: "s", agent: "investigator" })
      automatic.dispatches.prompt(dispatch.dispatch_id, "unfinished-" + index, "input-" + index)
    }
    const progress = (await f.invoke("insights", { operation: "learning-progress", limit: 1 })).result
    expect(progress).toMatchObject({ state: "blocked", latest_successful_batch_id: committed.batch_id,
      processing_block: { reason: "current-participation-unavailable", detail: "Engineering participant selection exceeds bound" } })
    expect(progress.items[0].report.retained.concerns[0].source.id).toBe(original.id)
    for (const response_format of ["html", "markdown"]) {
      const output = await f.tools.get("insights").execute({ operation: "learning-progress", response_format, limit: 1 }, {
        sessionID: "s", agent: "author", messageID: "progress-message", id: "progress-read", signal: new AbortController().signal,
      })
      expect(output.content).toContain("Processing needs attention")
      expect(output.content).toContain("saved increments and their authorized originals remain available")
      expect(output.content).toContain(original.data.statement)
    }
    // A read-time capacity failure cannot establish that the worker's persisted
    // purpose block has cleared, or replace its authoritative inspection reason.
    automatic.history.noteOpportunity("s", "native-source-opportunity")
    automatic.history.setOpportunity("s", "blocked", "learning-purpose-unavailable")
    const purposeBlocked = (await f.invoke("insights", { operation: "learning-progress", limit: 1 })).result
    expect(purposeBlocked.processing_block).toEqual({ reason: "learning-purpose-unavailable",
      inspect: { tool: "insights", arguments: { operation: "evaluation-status" } } })
    expect(purposeBlocked.inference.state).toBe("unavailable")
    expect(purposeBlocked.items[0].report.retained.concerns[0].source.id).toBe(original.id)
    const status = (await f.invoke(purposeBlocked.processing_block.inspect.tool, purposeBlocked.processing_block.inspect.arguments)).result
    expect(status.opportunity).toMatchObject({ state: "blocked", reason: "learning-purpose-unavailable" })
    for (const response_format of ["html", "markdown"]) {
      const output = await f.tools.get("insights").execute({ operation: "learning-progress", response_format, limit: 1 }, {
        sessionID: "s", agent: "author", messageID: "purpose-progress", id: "purpose-read", signal: new AbortController().signal,
      })
      expect(output.content).toContain("Automatic processing is paused; original records, instructions and work context remain available.")
      expect(output.content).toContain(original.data.statement)
    }
    expect(f.permissionRequests.some(request => request.resources.some((resource: string) => resource.includes(":record:" + original.id)))).toBe(true)
    expect(f.permissionRequests.some(request => request.resources.some((resource: string) => resource.includes("unfinished-")))).toBe(false)
    expect(canonical(automatic.history.report(committed.batch_id!, "s"))).toBe(report)
    expect(f.nativeInputs).toEqual([])
    expect(f.sessionPrompts).toEqual([])
  } finally { state.close(); await f.close() }
})
