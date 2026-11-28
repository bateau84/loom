import { expect, test } from "bun:test"
import { join } from "node:path"
import { digest } from "../src/model.js"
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
