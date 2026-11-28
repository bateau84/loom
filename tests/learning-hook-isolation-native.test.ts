import { expect, spyOn, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { LearningSources } from "../src/learning-sources.js"
import { registeredLoom } from "./helpers/registered-loom.js"

const configure = async (directory: string) => {
  await writeFile(join(directory, ".loom.yaml"), JSON.stringify({
    agents: { author: { enabled: true, roles: ["implementation"] } },
    instructions: { enabled: true }, ledger: { capture: "automatic" }, learning: { "coalesce-ms": 10 },
  }))
}

async function fixture(directory?: string) {
  const f = await registeredLoom([], { directory, beforeSetup: configure })
  const local = (id: string, parentID?: string) => ({ id, parentID, agent: "author", projectID: "tool-help", location: { directory: f.directory } })
  f.sessions.set("s", local("s", "parent"))
  const action = (await f.invoke("action", { operation: "create", title: "Ordinary engineering", goal: "Preserve native work through unavailable learning ancestry" })).result
  await f.invoke("context", { action_id: action.id })
  f.nativeAgents.find((agent: any) => agent.id === "author").system = "Native engineering instructions"
  return { ...f, action, local }
}

async function observe(f: Awaited<ReturnType<typeof fixture>>, id = "engineering-read") {
  const event = { sessionID: "s", agent: "author", messageID: "work-message", id, tool: "read", input: { path: "original.ts" } }
  await f.hooks.get("execute.before")(event)
  await f.hooks.get("execute.after")({ ...event, status: "completed", result: { content: "original engineering evidence" } })
}

async function settled(f: Awaited<ReturnType<typeof registeredLoom>>) {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const status = (await f.invoke("insights", { operation: "evaluation-status" })).result
    if (!status.queued && ["idle", "blocked"].includes(status.opportunity?.state)) return status
    await new Promise<void>(resolve => setTimeout(resolve, 5))
  }
  throw new Error("Automatic learning opportunity did not settle")
}

for (const failure of ["missing parent", "foreign parent", "ancestry cycle", "ancestry limit"]) test(`${failure} cannot suppress registered instructions, work context, or paired original observations`, async () => {
  const f = await fixture()
  try {
    if (failure === "missing parent") f.sessions.set("parent", new Error("Native parent was removed"))
    if (failure === "foreign parent") f.sessions.set("parent", { ...f.local("parent"), projectID: "another-project" })
    if (failure === "ancestry cycle") f.sessions.set("parent", f.local("parent", "s"))
    if (failure === "ancestry limit") {
      f.sessions.set("parent", f.local("parent", "ancestor-0"))
      for (let index = 0; index < 33; index++) f.sessions.set(`ancestor-${index}`, f.local(`ancestor-${index}`, `ancestor-${index + 1}`))
    }
    const event = { sessionID: "s", agent: "author", system: [] as Array<{ type: string; text: string }>, messages: [], tools: {}, options: {} }
    await f.hooks.get("context")(event)
    expect(event.system.some(part => part.text.startsWith("<!-- loom:runtime:v2 -->"))).toBe(true)
    expect(event.system.some(part => part.text.startsWith("<!-- loom:context:v2 -->") && part.text.includes(f.action.id))).toBe(true)
    await observe(f)
    const records = (await f.invoke("record", { operation: "query", action_id: f.action.id })).result.items
    expect(records.some((record: any) => record.data.phase === "agent-context-snapshot")).toBe(true)
    const start = records.find((record: any) => record.data.phase === "started" && record.data.call_id === "engineering-read")
    expect(start).toBeDefined()
    expect(records.find((record: any) => record.data.phase === "finished" && record.data.call_id === "engineering-read").data)
      .toMatchObject({ start_id: start.id, attribution: "captured-at-start" })
    await f.hooks.get("experimental.idle")({ sessionID: "s" })
    expect((await settled(f)).opportunity).toMatchObject({ state: "blocked", reason: "learning-purpose-unavailable" })
    expect((await f.invoke("insights", { operation: "learning-progress" })).result.items).toEqual([])
  } finally { await f.close() }
})

test("a stalled ancestry RPC is outside foreground hook completion and cancellation does not wait for it", async () => {
  const f = await fixture()
  let release!: () => void
  const parent = new Promise<void>(resolve => { release = resolve })
  f.sessions.set("parent", parent.then(() => f.local("parent")))
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    // The unresolved native parent would stall any foreground ancestry walk.
    // All four ordinary hooks must finish before that RPC can complete.
    await Promise.race([
      (async () => {
        await f.context("s", "author")
        await observe(f, "first")
        await observe(f, "second")
      })(),
      new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(new Error("Foreground hooks waited for learning ancestry")), 1500) }),
    ])
    // The background worker may have started while hooks were running, but
    // it issues only one unresolved parent lookup across all these hooks.
    expect(f.sessionReads.filter(id => id === "parent").length).toBeLessThanOrEqual(1)
    await f.hooks.get("experimental.idle")({ sessionID: "s" })
    const until = Date.now() + 3000
    while (!f.sessionReads.includes("parent")) {
      if (Date.now() >= until) throw new Error("Background ancestry admission did not start")
      await new Promise<void>(resolve => setTimeout(resolve, 5))
    }
    expect(f.sessionReads.filter(id => id === "parent")).toHaveLength(1)
    await f.close()
  } finally {
    if (deadline) clearTimeout(deadline)
    release()
    await f.close()
  }
})

test("learning provenance failure preserves ordinary hooks and recovers original sources on the next idle opportunity", async () => {
  const f = await fixture()
  f.sessions.set("s", f.local("s"))
  const unavailable = spyOn(LearningSources.prototype, "isEvaluationSession").mockImplementation(() => { throw new Error("Learning provenance store unavailable") })
  try {
    expect((await f.context("s", "author")).action.id).toBe(f.action.id)
    await observe(f)
    await f.hooks.get("experimental.idle")({ sessionID: "s" })
    expect((await settled(f)).opportunity).toMatchObject({ state: "blocked", reason: "learning-purpose-unavailable" })
    const original = (await f.invoke("record", { operation: "query", action_id: f.action.id })).result.items
    expect(original.filter((record: any) => ["started", "finished"].includes(record.data.phase))).toHaveLength(2)
    expect(original.some((record: any) => record.data.phase === "agent-context-snapshot")).toBe(true)
    unavailable.mockRestore()
    await f.hooks.get("experimental.idle")({ sessionID: "s" })
    expect((await settled(f)).opportunity.state).toBe("idle")
    expect((await f.invoke("insights", { operation: "learning-progress" })).result.items).toHaveLength(1)
    expect(f.sessionCreates).toHaveLength(0)
    expect(f.sessionPrompts).toHaveLength(0)
  } finally { unavailable.mockRestore(); await f.close() }
})

test("unknown native ancestry blocks automatic admission without consuming original sources or guessing a child's purpose", async () => {
  const f = await fixture()
  try {
    f.sessions.set("parent", new Error("Native parent was removed"))
    await observe(f)
    await f.hooks.get("experimental.idle")({ sessionID: "s" })
    expect((await settled(f)).opportunity).toMatchObject({ state: "blocked", reason: "learning-purpose-unavailable" })
    expect((await f.invoke("insights", { operation: "learning-progress" })).result.items).toEqual([])
    f.sessions.set("parent", f.local("parent"))
    await f.hooks.get("experimental.idle")({ sessionID: "s" })
    expect((await settled(f)).opportunity).toMatchObject({ state: "blocked", reason: "learning-purpose-unavailable" })
    expect((await f.invoke("insights", { operation: "learning-progress" })).result.items).toEqual([])
    expect(f.sessionCreates).toHaveLength(0)
    expect(f.sessionPrompts).toHaveLength(0)
  } finally { await f.close() }
})

test("startup catch-up rechecks unknown child purpose before freezing previously retained originals", async () => {
  const directory = await mkdtemp(join(tmpdir(), "loom-learning-hook-restart-"))
  const first = await fixture(directory)
  let reopened: Awaited<ReturnType<typeof registeredLoom>> | undefined
  try {
    first.sessions.set("parent", new Error("Native parent unavailable before restart"))
    await observe(first)
    const originals = (await first.invoke("record", { operation: "query", action_id: first.action.id })).result.items
    await first.close()
    reopened = await registeredLoom([], { directory, beforeSetup: configure })
    reopened.sessions.set("s", first.local("s", "parent"))
    reopened.sessions.set("parent", first.local("parent"))
    // No context, tool event, or idle notification on the second process.
    expect((await settled(reopened)).opportunity).toMatchObject({ state: "blocked", reason: "learning-purpose-unavailable" })
    expect((await reopened.invoke("insights", { operation: "learning-progress" })).result.items).toEqual([])
    expect((await reopened.invoke("record", { operation: "query", action_id: first.action.id })).result.items).toEqual(originals)
    expect(reopened.sessionCreates).toHaveLength(0)
  } finally { await reopened?.close(); await first.close(); await rm(directory, { recursive: true, force: true }) }
})
