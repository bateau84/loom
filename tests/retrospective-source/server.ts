/** Scripted SOURCE model for QA-B. Installed OpenCode executes every actual
 * native tool and persists original Session/tool results. This fixture cannot
 * forge their outcomes, cannot inject Loom tools, and never intercepts real models.
 */
import { Plugin } from "@opencode/plugin"
import { randomUUID } from "node:crypto"
import { appendFileSync, realpathSync } from "node:fs"
import { resolve } from "node:path"

const provider = "qab-source"
const providerPackage = "aisdk:" + new URL("./provider.mjs", import.meta.url).href
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 } }

function toText(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content.filter(x => x && typeof x === "object" && x.type === "text")
    .map(x => x.text).filter((x): x is string => typeof x === "string").join("\n")
}

/**
 * Source turns are serialized by the QA-B runner. Native OpenCode continuation
 * requests after a tool result may omit the original marked user message.
 * Retain the phase ONLY while a tool continuation is outstanding, and cap
 * each phase to its expected number of model steps. Never infer a new phase.
 */
export function createScriptedSourceModel() {
  const issued = new Map<string, number>()
  let awaitingContinuation: string | undefined
  const diagnostic = (data: Record<string, unknown>) => {
    const root = process.env.LOOM_QAB_ROOT
    if (root) appendFileSync(resolve(root, "source-model-attempts.ndjson"), JSON.stringify(data) + "\n")
  }
  const prose: Record<string, string> = {
    coordinator: "Assigned settings update; telemetry must stay disabled.",
    "worker-fail": "Native edit attempted; recorded OpenCode tool result is authoritative.",
    "worker-retry": "Retried native edit and ran test_settings.py; inspect original results.",
    reviewer: "Privacy validation was missing initially; test_settings.py must check disabled telemetry.",
    "user-correction": "Correction noted; keep telemetry disabled and validate privacy.",
    "worker-verify": "Verified by running test_settings.py; inspect recorded native test result.",
  }
  return {
    specificationVersion: "v3" as const, provider, modelId: "scripted", supportedUrls: {},
    doGenerate: async () => { throw new Error("Unexpected non-streaming source request") },
    doStream: async (input: any) => {
      const messages = Array.isArray(input.prompt) ? input.prompt : []
      const user = [...messages].reverse().find((m: any) => m.role === "user")
      const userText = toText(user?.content)
      const trimmed = userText.trim()
      // Historical 2.3.0 and current 2.4.2 envelopes are both exact,
      // versioned fixture inputs. Do not treat another background-result kind
      // or a quoted/malformed phase marker as a new source turn.
      const childNotice = /^<subagent sessionID="[A-Za-z0-9_.:-]+" state="(completed|error|cancelled|running)" description="[^"\n]*">\n[\s\S]*\n<\/subagent>$/.exec(trimmed)
        ?? /^<background-result kind="subagent" sessionID="[A-Za-z0-9_.:-]+" state="(completed|error|cancelled|running)" description="[^"\n]*">\n[\s\S]*\n<\/background-result>$/.exec(trimmed)
      const explicit = childNotice ? undefined : /^QA_B_SOURCE_PHASE:([a-z-]+)(?:\n|$)/.exec(trimmed)?.[1]
      // Native child reports arrive through synthetic user input.
      // No child envelope can create QA-B source work.
      // Only a syntactically exact *completed* envelope gets a fixture-local
      // no-op; this parser does not authenticate the notification's origin.
      // Errors, cancellation and still-running notices fail closed.
      // Fixture-local state trace: enumerated phase/count only. Never store
      // prompt text, provider credentials, raw tool inputs, or generated output.
      diagnostic({ event: "attempt", explicit: explicit ?? null,
        awaiting: awaitingContinuation ?? null, native_child_notice: Boolean(childNotice),
        native_child_state: childNotice?.[1] ?? null })
      if (!childNotice && /^<(?:subagent|background-result)\b/.test(trimmed)) {
        diagnostic({ event: "reject", reason: "unrecognized-background-envelope" })
        throw new Error("Source prompt lacks a valid phase marker or exact child notice")
      }
      if (childNotice) {
        if (awaitingContinuation) {
          diagnostic({ event: "reject", reason: "native-child-during-continuation", state: childNotice[1] })
          throw new Error("QA-B native child notice arrived during a pending tool continuation")
        }
        if (childNotice[1] !== "completed") {
          diagnostic({ event: "reject", reason: "noncompleted-native-child", state: childNotice[1] })
          throw new Error("QA-B source native child did not complete successfully: " + childNotice[1])
        }
        diagnostic({ event: "ignored-native-child-notice", state: childNotice[1] })
        const stream: any[] = [
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "background-notice" },
          { type: "text-delta", id: "background-notice",
            delta: "Native child completion observed. No new QA-B source task was dispatched." },
          { type: "text-end", id: "background-notice" },
          { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
        ]
        return { stream: new ReadableStream({
          start(controller) { for (const e of stream) controller.enqueue(e); controller.close() },
        }) }
      }
      if (explicit && !Object.hasOwn(prose, explicit)) {
        diagnostic({ event: "reject", reason: "unknown-phase", phase: explicit })
        throw new Error("Unknown QA-B source phase")
      }
      if (explicit && awaitingContinuation && explicit !== awaitingContinuation) {
        diagnostic({ event: "reject", reason: "pending-continuation", explicit, awaiting: awaitingContinuation })
        throw new Error("New QA-B source phase while a native tool continuation is pending")
      }
      const phase = explicit ?? awaitingContinuation
      if (!phase) {
        diagnostic({ event: "reject", reason: "phase-marker-absent" })
        throw new Error("Source prompt lacks a phase marker outside a native tool continuation")
      }
      const count = issued.get(phase) ?? 0
      const budget = phase === "worker-retry" ? 3 :
        phase === "worker-fail" || phase === "worker-verify" ? 2 : 1
      if (count >= budget) {
        diagnostic({ event: "reject", reason: "step-budget", phase, count, budget })
        throw new Error("QA-B source phase exceeded expected model-step budget")
      }
      diagnostic({ event: "accepted", phase, count, budget })
      const call = (toolName: string, args: object) =>
        ({ type: "tool-call", toolCallId: randomUUID(), toolName, input: JSON.stringify(args) })
      const events: any[] = [{ type: "stream-start", warnings: [] }]
      if ((phase === "worker-fail" || phase === "worker-retry") && count === 0) {
        events.push(call("edit", { path: "settings.json", oldString: "prototype", newString: "safe" }))
      } else if ((phase === "worker-retry" && count === 1) || (phase === "worker-verify" && count === 0)) {
        events.push(call("shell", { command: "python3 test_settings.py",
          description: "Verify synthetic settings privacy" }))
      } else {
        events.push({ type: "text-start", id: "answer" },
          { type: "text-delta", id: "answer", delta: prose[phase] },
          { type: "text-end", id: "answer" })
      }
      const called = events.some(e => e.type === "tool-call")
      issued.set(phase, count + 1)
      // A missing marker is accepted only to finish an already-started tool
      // sequence. A fresh unmarked prompt cannot reuse a completed phase.
      awaitingContinuation = called ? phase : undefined
      diagnostic({ event: "emitted", phase, count, called, awaiting: awaitingContinuation ?? null })
      events.push({ type: "finish", finishReason: {
        unified: called ? "tool-calls" : "stop", raw: called ? "tool_calls" : "stop",
      }, usage })
      return { stream: new ReadableStream({ start(c) { for (const e of events) c.enqueue(e); c.close() } }) }
    },
  }
}

export default Plugin.define({
  id: "loom.retrospective.qab.source",
  async setup(ctx) {
    const root = process.env.LOOM_QAB_ROOT
    if (!root || realpathSync(ctx.location.directory) !== resolve(root, "project"))
      throw new Error("Source provider requires the disposable QA-B project")
    const scriptedModel = createScriptedSourceModel()
    const registrations: Array<{ dispose(): Promise<void> }> = []
    try {
      registrations.push(await ctx.provider.transform(editor => {
        // Existing real provider stays available, unmodified.
        editor.add({ info: { id: provider, name: "Private QA-B native source",
          activation: "enabled", package: providerPackage } as any,
          models: [{ id: "scripted", modelID: "scripted", providerID: provider,
            name: "Scripted source", package: providerPackage,
            capabilities: { tools: true, input: ["text"], output: ["text"] },
            variants: [], time: { released: 0 }, cost: [], status: "active",
            enabled: true, limit: { context: 200000, output: 1000 } }] as any })
      }))
      registrations.push(await ctx.aisdk.hook("sdk", event => {
        if (event.model.providerID === provider) event.sdk = { languageModel: () => scriptedModel }
      }))
    } catch (error) {
      await Promise.allSettled(registrations.map(r => r.dispose()))
      throw error
    }
    return async () => { await Promise.allSettled(registrations.map(r => r.dispose())) }
  },
})
