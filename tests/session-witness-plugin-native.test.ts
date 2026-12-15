import { test, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { readdirSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import core from "../src/plugin.js"
import { registeredLoom } from "./helpers/registered-loom.js"
import type { SessionWitness } from "../src/session-witness.js"
import type { SessionTimeline } from "../src/engineering-history.js"

// ADR-005 section A through the real core setup closure: the same Store, hooks
// and Loom tools a host drives. The witness is reached only through the setup
// result the packaged entry never reads.

const nodes = [{ id: "research", kind: "task", title: "Research" }, { id: "worker", kind: "task", title: "Worker", depends_on: ["research"] }]
const config = "agents:\n  author:\n    roles: [implementation]\n  investigator:\n    roles: [research]\ninstructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {incremental: false}\n"

async function host(skills: any[] = [], yaml = config) {
  // The core setup closure itself: the packaged entry (server.ts) never forwards the witness.
  const f = await registeredLoom(skills, { core, beforeSetup: async directory => { await writeFile(join(directory, ".loom.yaml"), yaml) } })
  const witness = (f.cleanup as unknown as { sessionWitness: SessionWitness }).sessionWitness
  const ledger = () => {
    const stack = [join(f.directory, "state")]
    while (stack.length) {
      const dir = stack.pop()!
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) stack.push(join(dir, entry.name))
        else if (entry.name === "ledger.sqlite") return new Database(join(dir, entry.name), { readonly: true })
      }
    }
    throw new Error("ledger not found")
  }
  return { f, witness, ledger }
}
const kinds = (timeline: SessionTimeline) => {
  if (timeline.status !== "available") throw new Error("timeline unavailable: " + timeline.reason)
  return timeline.events.map(event => event.kind + (event.host_status ? ":" + event.host_status : ""))
}

test("hooks record tool and skill facts for owned Sessions only, and only while capture is automatic", async () => {
  const { f, witness } = await host([{ id: "alpha", name: "alpha", description: "d", content: "Alpha body" }])
  try {
    f.sessions.set("foreign", { id: "foreign", projectID: "elsewhere", location: { directory: f.directory } })
    const call = (sessionID: string, id: string, tool = "shell", input: unknown = { command: "x" }) => ({ sessionID, agent: "author", messageID: "m", id, tool, input })
    for (const session of ["s", "foreign"]) {
      const event = call(session, "c1")
      await f.hooks.get("execute.before")(event)
      await f.hooks.get("execute.after")({ ...event, status: "completed", result: { ok: true } })
    }
    const failing = call("s", "c2")
    await f.hooks.get("execute.before")(failing)
    await f.hooks.get("execute.after")({ ...failing, status: "error", error: { message: "boom" } })
    const skill = call("s", "c3", "skill", { id: "alpha" })
    await f.hooks.get("execute.before")(skill)
    await f.hooks.get("execute.after")({ ...skill, status: "completed", result: { content: "Alpha body" } })
    expect(witness.state).toBe("active")
    expect(kinds(witness.timeline("s"))).toEqual(["tool-started", "tool-finished:completed", "tool-started", "tool-finished:error",
      "tool-started", "tool-finished:completed", "skill-loaded"])
    expect(kinds(witness.timeline("foreign"))).toEqual([]) // Not an owned Session: the hook never wrote it.
    // Companion receipts (the review-lens route) are recorded through the same bound write.
    await (f.cleanup as unknown as { captureCompanion(receipt: unknown): Promise<void> }).captureCompanion({
      sessionID: "s", agent: "author", messageID: "m", callID: "lens", skillID: "alpha", lens: "qa", contentSha256: "0".repeat(64) })
    expect(kinds(witness.timeline("s")).at(-1)).toBe("review-lens-loaded")
  } finally { await f.close() }
})

test("with capture off the hooks write nothing, so nothing is witnessed", async () => {
  const { f, witness } = await host([], config.replace("capture: automatic", "capture: off"))
  try {
    const event = { sessionID: "s", agent: "author", messageID: "m", id: "c1", tool: "shell", input: {} }
    await f.hooks.get("execute.before")(event)
    await f.hooks.get("execute.after")({ ...event, status: "completed", result: {} })
    expect(kinds(witness.timeline("s"))).toEqual([])
    expect(witness.state).toBe("active")
  } finally { await f.close() }
})

test("Loom tool writes are witnessed for the caller's Session; system rows and the other side's rows are not", async () => {
  const { f, witness, ledger } = await host()
  try {
    const invoke = async (name: string, input: unknown, session = "worker", agent = "author") => (await f.invoke(name, input, session, agent)).result
    const action = await invoke("action", { operation: "create", title: "Fixture task", goal: "Witness the writes" })
    await invoke("plan", { operation: "save", action_id: action.id, expected_revision: 0, nodes })
    const initial = await invoke("context", { action_id: action.id, node_id: "worker" })
    await invoke("context", { action_id: action.id, node_id: "research" }, "research", "investigator")
    const claim = await invoke("record", { operation: "add", kind: "claim", statement: "WITNESS-SECRET-CLAIM" })
    const question = await invoke("record", { operation: "ask", to_agent: "investigator", question: "Does the fixture include empty files?", blocking: false })
    const answer = await invoke("record", { operation: "answer", question_id: question.id, answer: "Fixture-only response." }, "research", "investigator")
    const completion = await invoke("record", { operation: "complete", work_ref: initial.work_ref, statement: "Fixture work finished." })
    const reopened = await invoke("record", { operation: "reopen", statement: "Need the additional case." })
    await invoke("record", { operation: "query", session_only: true })
    // A routed question: the native dispatch result is written by the system, outside every bound route.
    f.sessions.set("peer", { id: "peer", agent: "general", projectID: "tool-help", location: { directory: f.directory } })
    const routed = await invoke("record", { operation: "ask", question: "Peer question?", session_id: "peer", blocking: false })
    expect(routed.dispatch.status).toBe("admission-observed")
    expect(witness.state).toBe("active")

    const worker = witness.timeline("worker")
    expect(kinds(worker)).toEqual(["claim", "question", "completion-reported", "reopened", "question"])
    if (worker.status !== "available") throw new Error("unavailable")
    expect(worker.events.map(event => event.record_id)).toEqual([claim.id, question.id, completion.id, reopened.id, routed.id])
    expect(kinds(witness.timeline("research"))).toEqual(["answer"])
    expect((witness.timeline("research") as { events: { record_id: string }[] }).events[0]!.record_id).toBe(answer.id)
    expect(JSON.stringify(worker)).not.toContain("WITNESS-SECRET-CLAIM")

    // Non-vacuous exclusion: system-authored rows for the same Sessions exist in the ledger, unbound.
    const db = ledger()
    try {
      const system = db.query("SELECT session_id,kind FROM ledger WHERE json_extract(data,'$.agent')='system' ORDER BY seq").all() as { session_id: string; kind: string }[]
      expect(system.length).toBeGreaterThan(0)
      expect(system.every(row => row.kind === "result")).toBe(true)
      expect(system.some(row => row.session_id === "worker")).toBe(true) // Same Session as a witnessed row, yet not listed.
    } finally { db.close(true) }
  } finally { await f.close() }
})

test("the witness is forgotten when the plugin lifetime ends", async () => {
  const { f, witness } = await host()
  await f.invoke("record", { operation: "add", kind: "claim", statement: "before close" }, "s", "author")
  expect(kinds(witness.timeline("s"))).toEqual(["claim"])
  await f.close()
  expect(witness.state).toBe("disposed")
  expect(witness.timeline("s")).toEqual({ status: "unavailable", reason: "disposed" })
})
