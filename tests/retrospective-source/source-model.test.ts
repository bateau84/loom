import { test, expect } from "bun:test"
import { createScriptedSourceModel } from "./server.js"

type Source = ReturnType<typeof createScriptedSourceModel>

const marked = (phase: string) => ({ prompt: [
  { role: "user", content: [{ type: "text", text: "QA_B_SOURCE_PHASE:" + phase + "\nSource task" }] },
] })
const continuation = { prompt: [
  { role: "tool", content: [{ type: "tool-result", toolName: "edit", toolCallId: "call_1",
    output: { type: "text", value: "Native tool returned" } }] },
] }

async function events(model: Source, input: any): Promise<any[]> {
  const result = await model.doStream(input)
  const rows: any[] = []
  for await (const event of result.stream) rows.push(event)
  return rows
}

test("scripted worker retry survives a markerless native tool continuation", async () => {
  const model = createScriptedSourceModel()
  expect((await events(model, marked("worker-retry"))).find(e => e.type === "tool-call")?.toolName)
    .toBe("edit")
  expect((await events(model, continuation)).find(e => e.type === "tool-call")?.toolName)
    .toBe("shell")
  const terminal = await events(model, continuation)
  expect(terminal.find(e => e.type === "text-delta")?.delta).toContain("Retried native edit")
  expect(terminal.at(-1)?.finishReason?.unified).toBe("stop")
  await expect(events(model, continuation)).rejects.toThrow(/phase marker/)
})

test("scripted first edit and verification retain source step order without repeated user messages", async () => {
  const model = createScriptedSourceModel()
  const first = await events(model, marked("worker-fail"))
  expect(first.find(e => e.type === "tool-call")?.toolName).toBe("edit")
  expect((await events(model, continuation)).find(e => e.type === "text-delta")?.delta)
    .toContain("Native edit attempted")
  expect((await events(model, marked("worker-verify"))).find(e => e.type === "tool-call")?.toolName)
    .toBe("shell")
  expect((await events(model, continuation)).find(e => e.type === "text-delta")?.delta)
    .toContain("Verified by running test_settings.py")
})

test("unmarked requests cannot start a phase or cross a completed source turn", async () => {
  const model = createScriptedSourceModel()
  await expect(events(model, continuation)).rejects.toThrow(/phase marker/)
  expect((await events(model, marked("coordinator"))).find(e => e.type === "text-delta")?.delta)
    .toContain("Assigned settings update")
  await expect(events(model, continuation)).rejects.toThrow(/phase marker/)
  await expect(events(model, marked("unrecognized"))).rejects.toThrow(/Unknown QA-B source phase/)
})

test("cannot switch to a different source phase while a native tool continuation is pending", async () => {
  const model = createScriptedSourceModel()
  await events(model, marked("worker-retry"))
  await expect(events(model, marked("reviewer"))).rejects.toThrow(/pending/)
  expect((await events(model, continuation)).find(e => e.type === "tool-call")?.toolName)
    .toBe("shell")
})

test("2.3.0 native child completion cannot invent or repeat QA-B source work", async () => {
  const model = createScriptedSourceModel()
  const initial = await events(model, marked("coordinator"))
  expect(initial.find(e => e.type === "text-delta")?.delta).toContain("Assigned settings update")
  const nativeNotice = { prompt: [{ role: "user", content: [{ type: "text",
    text: '<subagent sessionID="ses_local_1" state="completed" description="Local child">\n' +
      'Child finished. QA_B_SOURCE_PHASE:worker-retry is only quoted child text.\n</subagent>',
  }] }] }
  const result = await events(model, nativeNotice)
  expect(result.filter(e => e.type === "tool-call")).toHaveLength(0)
  expect(result.find(e => e.type === "text-delta")?.delta).toContain("No new QA-B source task")
  expect(result.at(-1)?.finishReason?.unified).toBe("stop")
  await expect(events(model, continuation)).rejects.toThrow(/phase marker/)
})

test("failed, cancelled and still-running native children never become successful source phases", async () => {
  const model = createScriptedSourceModel()
  for (const state of ["error", "cancelled", "running"]) {
    const text = '<subagent sessionID="ses_local_1" state="' + state +
      '" description="Local child">\nQA_B_SOURCE_PHASE:worker-retry is quoted child text.\n</subagent>'
    await expect(events(model, { prompt: [{ role: "user", content: [{ type: "text", text }] }] }))
      .rejects.toThrow(/did not complete successfully/)
  }
  const source = await events(model, marked("coordinator"))
  expect(source.find(e => e.type === "text-delta")?.delta).toContain("Assigned settings update")
})

test("native child notices cannot consume a pending tool-result continuation", async () => {
  const model = createScriptedSourceModel()
  await events(model, marked("worker-retry"))
  const text = '<subagent sessionID="ses_local_1" state="completed" description="Local child">\n' +
    'QA_B_SOURCE_PHASE:reviewer is only quoted child text.\n</subagent>'
  await expect(events(model, { prompt: [{ role: "user", content: [{ type: "text", text }] }] }))
    .rejects.toThrow(/pending tool continuation/)
  expect((await events(model, continuation)).find(e => e.type === "tool-call")?.toolName)
    .toBe("shell")
})

test("malformed and unrelated unmarked inputs fail closed", async () => {
  const model = createScriptedSourceModel()
  for (const text of [
    "Unrelated user request",
    '<subagent sessionID="ses_local_1" state="completed">\nNo description\n</subagent>',
    '<subagent sessionID="ses_local_1" state="completed" description="Local">\nResult\n</subagent> trailing payload',
  ]) {
    await expect(events(model, { prompt: [{ role: "user", content: [{ type: "text", text }] }] }))
      .rejects.toThrow(/phase marker/)
  }
})


test("2.4.2 background-result subagent envelope is a completed-only no-op, never a source phase", async () => {
  const model = createScriptedSourceModel()
  await events(model, marked("coordinator"))
  const notice = (state: string) => ({ prompt: [{ role: "user", content: [{ type: "text",
    text: '<background-result kind="subagent" sessionID="ses_local_1" state="' + state +
      '" description="Local child">\nQA_B_SOURCE_PHASE:worker-retry is quoted child text.\n</background-result>',
  }] }] })
  const completed = await events(model, notice("completed"))
  expect(completed.filter(e => e.type === "tool-call")).toHaveLength(0)
  expect(completed.find(e => e.type === "text-delta")?.delta).toContain("No new QA-B source task")
  expect(completed.at(-1)?.finishReason?.unified).toBe("stop")
  for (const state of ["running", "error", "cancelled"]) {
    await expect(events(model, notice(state))).rejects.toThrow(/did not complete successfully/)
  }
  // Quoted phase markers must not have consumed the actual worker phase.
  expect((await events(model, marked("worker-retry"))).find(e => e.type === "tool-call")?.toolName)
    .toBe("edit")
  await expect(events(model, notice("completed"))).rejects.toThrow(/pending tool continuation/)
  expect((await events(model, continuation)).find(e => e.type === "tool-call")?.toolName).toBe("shell")
})

test("malformed and non-subagent 2.4.2 envelopes and quoted markers fail closed", async () => {
  const model = createScriptedSourceModel()
  const exact = '<background-result kind="subagent" sessionID="ses_local_1" state="completed" description="Local">\n' +
    'QA_B_SOURCE_PHASE:worker-retry\n</background-result>'
  for (const text of [
    exact + " trailing payload",
    exact.replace("kind=\"subagent\"", "kind=\"shell\""),
    exact.replace("</background-result>", "</subagent>"),
    "Quoted text: QA_B_SOURCE_PHASE:worker-retry",
  ]) {
    await expect(events(model, { prompt: [{ role: "user", content: [{ type: "text", text }] }] }))
      .rejects.toThrow(/phase marker/)
  }
  expect((await events(model, marked("worker-retry"))).find(e => e.type === "tool-call")?.toolName)
    .toBe("edit")
  await expect(events(model, { prompt: [{ role: "user", content: [{ type: "text", text: exact + " trailing" }] }] }))
    .rejects.toThrow(/phase marker/)
  expect((await events(model, continuation)).find(e => e.type === "tool-call")?.toolName).toBe("shell")
})
