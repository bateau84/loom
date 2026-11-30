/** T01 qualification only. Harmless synthetic text; real native invocation and asks.
 * Neither the natural prompt nor a recorded ToolContext is an authority receipt.
 * The scripted provider is an input driver, not a foreground/consent oracle.
 */
import { Plugin } from "@opencode/plugin"
import { appendFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { randomUUID, createHash } from "node:crypto"
import { providerIdentity } from "../question-host/review-script.js"

const provider = "question-fixture"
const providerPackage = "aisdk:" + new URL("../question-host/provider.mjs", import.meta.url).href
const question = "What did the earlier correction establish here?"
const content = JSON.stringify({
  status: "synthetic-observation",
  statement: "T01_TEXT_CANARY: the synthetic correction changed only the ordering test.",
  limitation: "No production source, authority, or incident conclusion.",
})
const digest = createHash("sha256").update(content).digest("hex")
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }

export default Plugin.define({
  id: "loom.t01.fixture",
  async setup(ctx) {
    const root = process.env.LOOM_T01_FIXTURE
    if (!root || resolve(ctx.location.directory) !== resolve(join(root, "project")))
      throw new Error("Private T01 fixture location required")
    const audit = (type: string, data: unknown) => appendFileSync(join(root, "audit.ndjson"), JSON.stringify({ type, at: Date.now(), data }) + "\n")
    const issued = new Set<string>()
    const regs: Array<{ dispose(): Promise<void> }> = []
    const model = (role: string) => ({
      specificationVersion: "v3", provider, modelId: role, supportedUrls: {},
      doGenerate: async () => { throw new Error("Unexpected non-streaming request") },
      doStream: async (input: any) => {
        const headers = providerIdentity(input.headers)
        audit("provider-request", { role, headers, prompt: input.prompt })
        const users = input.prompt.filter((m: any) => m.role === "user").map((m: any) =>
          typeof m.content === "string" ? m.content : m.content.filter((p: any) => p.type === "text").map((p: any) => p.text).join("\n"))
        const sid = headers["x-opencode-session-id"]
        const invoke = !!sid && !issued.has(sid) && users.at(-1)?.trim() === question
        const events: any[] = [{ type: "stream-start", warnings: [] }]
        if (invoke) {
          issued.add(sid)
          const params = { operation: "discover", question }
          events.push({ type: "tool-call", toolCallId: randomUUID(), toolName: role === "direct" ? "loom_history" : "execute",
            input: JSON.stringify(role === "direct" ? params : { code: "return await tools.loom.history(" + JSON.stringify(params) + ")" }) })
        } else {
          events.push({ type: "text-start", id: "text" },
            { type: "text-delta", id: "text", delta: "Synthetic T01 turn ended. Inspect actual tool and permission events." },
            { type: "text-end", id: "text" })
        }
        events.push({ type: "finish", finishReason: { unified: invoke ? "tool-calls" : "stop", raw: invoke ? "tool_calls" : "stop" }, usage })
        return { stream: new ReadableStream({ start(c) { for (const e of events) c.enqueue(e); c.close() } }) }
      },
    })
    try {
      regs.push(await ctx.provider.transform(editor => {
        for (const p of editor.list()) editor.remove(p.provider.id)
        editor.add({ info: { id: provider, name: "Local synthetic T01 provider", activation: "enabled", package: providerPackage } as any,
          models: ["reader", "direct"].map(id => ({ id, modelID: id, providerID: provider, name: id, package: providerPackage,
            capabilities: { tools: true, input: ["text"], output: ["text"] }, variants: [], time: { released: 0 }, cost: [], status: "active", enabled: true, limit: { context: 200000, output: 1000 } })) as any })
      }))
      regs.push(await ctx.aisdk.hook("sdk", event => {
        if (event.model.providerID !== provider) throw new Error("External provider forbidden")
        event.sdk = { languageModel: (id: string) => model(id) }
      }))
      regs.push(await ctx.session.hook("title", event => { event.result = "Synthetic T01" }))
      regs.push(await ctx.session.hook("prompt", event => {
        audit("prompt", { sessionID: event.sessionID, messageID: event.messageID, delivery: event.delivery, text: event.prompt.text })
      }))
      regs.push(await ctx.session.hook("model.request", event => {
        if (event.model.providerID !== provider) throw new Error("External model request forbidden")
        audit("model-request", { sessionID: event.sessionID, agent: event.agent, kind: event.kind, model: event.model })
      }))
      regs.push(await ctx.tool.hook("execute.before", event => { audit("tool-before", event) }))
      regs.push(await ctx.tool.hook("execute.after", event => { audit("tool-after", event) }))
      regs.push(await ctx.permission.hook("evaluate", event => { audit("permission-evaluate", event) }))
      regs.push(await ctx.tool.transform(editor => {
        editor.namespace({ name: "loom", description: "Synthetic T01 only" })
        editor.add({
          name: "history", description: "Harmless synthetic default-location question probe, not a semantic reader.",
          input: { type: "object", properties: { operation: { type: "string", enum: ["discover"] }, question: { type: "string" } }, required: ["operation", "question"], additionalProperties: false } as const,
          options: { namespace: "loom", codemode: true },
          execute: async (_input, tc) => {
            audit("actual-context", { sessionID: tc.sessionID, agent: tc.agent, messageID: tc.messageID, id: tc.id,
              codemode: tc.codemode ?? false, automation: tc.automation ?? null, location: ctx.location.directory })
            // Separate exact synthetic stage and final requests. No production permission names or data.
            for (const resource of ["t01:stage", "t01:final"]) {
              tc.signal.throwIfAborted()
              await ctx.permission.assert({
                action: "t01_release", resources: [resource], sessionID: tc.sessionID, agent: tc.agent,
                source: { type: "tool", messageID: tc.messageID, id: tc.id },
                metadata: { purpose: "synthetic-audience-probe", ...(resource === "t01:final" ? { view_sha256: digest } : {}) },
              })
              tc.signal.throwIfAborted()
            }
            return { content: [{ type: "text", text: content }] }
          },
        })
      }))
      audit("ready", { host_version: ctx.app.version, location: ctx.location.directory })
    } catch (error) { await Promise.allSettled(regs.map(r => r.dispose())); throw error }
    return async () => { await Promise.allSettled(regs.map(r => r.dispose())) }
  },
})
