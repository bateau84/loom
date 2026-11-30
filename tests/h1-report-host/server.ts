/** Qualification-only native registration, synthetic view and deterministic local provider.
 * No Loom production code, alternate report server, tool-context fabrication or publication.
 * Real host owns invocation, permission evaluation, result assembly and Session history.
 */
import { Plugin } from "@opencode/plugin"
import { appendFileSync, readFileSync, existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { randomUUID, createHash } from "node:crypto"
import { providerIdentity } from "../question-host/review-script.js"

const provider = "question-fixture"
const providerPackage = "aisdk:" + new URL("../question-host/provider.mjs", import.meta.url).href
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }
const file = readFileSync(new URL("./report.html", import.meta.url))
const sha256 = createHash("sha256").update(file).digest("hex")
const uri = "data:text/html;base64," + file.toString("base64")
const facts = {
  question: "What does the synthetic correction establish?",
  boundary: "historical; two synthetic facts only",
  correction: "The synthetic fixture changed the expected ordering, not production behavior.",
  verification: "The synthetic isolated check covered both orderings; installed incident cause remains unknown.",
  evidence: '<script>/* H1 inert text only */</script> <img src="https://example.invalid/h1" onerror="void(0)"> & <form>',
  unicode: "æøå — Ω — 🧪",
}
const text = (value: unknown) => ({ type: "text" as const, text: JSON.stringify(value) })
const unsupported = { status: "unavailable", delivery: null, limitation: "delivery-unavailable", page: facts }

export default Plugin.define({
  id: "loom.h1.fixture",
  async setup(ctx) {
    const root = process.env.LOOM_QUESTION_FIXTURE
    if (!root || !["project", "project2"].some(name => resolve(ctx.location.directory) === resolve(join(root, name)))) throw new Error("Private H1 fixture location required")
    const audit = (type: string, data: unknown) => appendFileSync(join(root, "audit.ndjson"), JSON.stringify({ type, at: Date.now(), data }) + "\n")
    const issued = new Set<string>()
    const bindings = new Map<string, { session: string; operation: string }>()
    const sessions = new Map<string, { report: string; correction: string; verification: string }>()
    const stop = new AbortController()
    const observer = (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal: stop.signal })) {
          if (event.type.startsWith("session.") || event.type.startsWith("permission.")) audit("native-event", event)
        }
      } catch (error) { if (!stop.signal.aborted) audit("observer-failure", String(error)) }
    })()
    const regs: Array<{ dispose(): Promise<void> }> = []
    const model = (role: string) => ({
      specificationVersion: "v3", provider, modelId: role, supportedUrls: {},
      doGenerate: async () => { throw new Error("Unexpected non-streaming model request") },
      doStream: async (input: any) => {
        const headers = providerIdentity(input.headers)
        audit("provider-request", { role, headers, prompt: input.prompt, tools: input.tools })
        const users = input.prompt.filter((m: any) => m.role === "user").map((m: any) =>
          typeof m.content === "string" ? m.content : m.content.filter((p: any) => p.type === "text").map((p: any) => p.text).join("\n"))
        const latest = users.at(-1) ?? ""
        const id = [...latest.matchAll(/LOOM_HARNESS_JOB:([a-f0-9]{16})/g)].at(-1)?.[1]
        const jobs = JSON.parse(readFileSync(join(root, "jobs.json"), "utf8"))
        let job = id && !issued.has(id) ? jobs[id] : undefined
        // A human uses ordinary conversation in a fresh, dedicated interactive Session.
        const sid = headers["x-opencode-session-id"]
        const current = typeof sid === "string" ? sessions.get(sid) : undefined
        const named = latest.trim().toLowerCase()
        const human = typeof sid === "string" && existsSync(join(root, "interactive"))
          && ["discover h1 synthetic report", "open h1 synthetic report", "inspect the correction", "inspect the verification", "discover h1 synthetic report again"].includes(named)
        const humanKey = "human:" + sid + ":" + named
        if (!job && human && !issued.has(humanKey)) {
          const request = named.startsWith("discover") ? { operation: "discover" }
            : named.startsWith("open") ? { operation: "open-report", handle: current?.report ?? "absent" }
            : { operation: "inspect", handle: named.endsWith("correction") ? current?.correction ?? "absent" : current?.verification ?? "absent" }
          job = { direct: role === "direct", request }
          issued.add(humanKey)
        }
        if (job && id) issued.add(id)
        const events: any[] = [{ type: "stream-start", warnings: [] }]
        if (job) {
          // Exact registered tool path or fixed native history projection. No general model-supplied code.
          const target = job.nativeRead ? "opencode.session.read" : "loom.history"
          const params = job.nativeRead ?? job.request
          if (!params || typeof params !== "object") throw new Error("Missing bounded H1 input")
          const toolName = job.direct ? (job.nativeRead ? "opencode_session_read" : "loom_history") : "execute"
          const body = job.direct ? params : { code: "return await tools." + target + "(" + JSON.stringify(params) + ")" }
          events.push({ type: "tool-call", toolCallId: randomUUID(), toolName, input: JSON.stringify(body) })
        } else {
          events.push({ type: "text-start", id: "text" }, { type: "text-delta", id: "text", delta: "H1 fixture turn ended. Inspect the actual native tool result; this text does not attest delivery." }, { type: "text-end", id: "text" })
        }
        events.push({ type: "finish", finishReason: { unified: job ? "tool-calls" : "stop", raw: job ? "tool_calls" : "stop" }, usage })
        return { stream: new ReadableStream({ start(c) { for (const e of events) c.enqueue(e); c.close() } }) }
      },
    })
    try {
      regs.push(await ctx.provider.transform(editor => {
        for (const p of editor.list()) editor.remove(p.provider.id)
        editor.add({ info: { id: provider, name: "Synthetic H1 local provider", activation: "enabled", package: providerPackage } as any,
          models: ["reader", "direct"].map(id => ({ id, modelID: id, providerID: provider, name: id, package: providerPackage,
            capabilities: { tools: true, input: ["text"], output: ["text"] }, variants: [], time: { released: 0 }, cost: [], status: "active", enabled: true, limit: { context: 200000, output: 1000 } })) as any })
      }))
      regs.push(await ctx.aisdk.hook("sdk", event => {
        if (event.model.providerID !== provider) throw new Error("External provider forbidden")
        event.sdk = { languageModel: (id: string) => model(id) }
      }))
      regs.push(await ctx.session.hook("title", event => { event.result = "Synthetic H1 report qualification" }))
      regs.push(await ctx.session.hook("model.request", event => {
        if (event.model.providerID !== provider) throw new Error("External model request forbidden")
        audit("model-request", { ...event, headers: providerIdentity(event.headers) })
      }))
      regs.push(await ctx.tool.hook("execute.before", event => { audit("tool-before", event) }))
      regs.push(await ctx.tool.hook("execute.after", event => { audit("tool-after", event) }))
      regs.push(await ctx.permission.hook("evaluate", event => { audit("permission-evaluate", event) }))
      regs.push(await ctx.tool.transform(editor => {
        editor.namespace({ name: "loom", description: "Synthetic H1 qualification only" })
        editor.add({
          name: "history", description: "Synthetic H1 discover, open-report or inspect. No production data.",
          input: { type: "object", properties: { operation: { type: "string", enum: ["discover", "open-report", "inspect"] }, handle: { type: "string" }, hold: { type: "boolean" }, unsupported: { type: "boolean" } }, required: ["operation"], additionalProperties: false } as const,
          options: { namespace: "loom", codemode: true },
          execute: async (raw, tc) => {
            const input = raw as { operation: string; handle?: string; hold?: boolean; unsupported?: boolean }
            const authorize = (action: string, resource: string) => ctx.permission.assert({
              sessionID: tc.sessionID, agent: tc.agent, action, resources: [resource],
              source: { type: "tool", messageID: tc.messageID, id: tc.id },
            })
            if (input.operation === "discover") {
              const report = randomUUID(), correction = randomUUID(), verification = randomUUID()
              for (const [key, operation] of [[report, "open-report"], [correction, "correction"], [verification, "verification"]]) bindings.set(key, { session: tc.sessionID, operation })
              sessions.set(tc.sessionID, { report, correction, verification })
              return { content: [text({ page: facts, markdown: "# Synthetic decision foundation\n" + facts.correction + "\n" + facts.verification + "\n" + facts.evidence + "\n" + facts.unicode,
                navigation: [{ label: "Open H1 synthetic report", input: { operation: "open-report", handle: report } }, { label: "Inspect the correction", input: { operation: "inspect", handle: correction } }, { label: "Inspect the verification", input: { operation: "inspect", handle: verification } }] })] }
            }
            const bound = input.handle && bindings.get(input.handle)
            const valid = bound && bound.session === tc.sessionID &&
              (input.operation === "open-report" ? bound.operation === "open-report" : ["correction", "verification"].includes(bound.operation))
            if (!valid) return { content: [text({ status: "unavailable", delivery: null })] }
            if (input.operation === "inspect") {
              await authorize("h1_inspect", bound.operation)
              if (tc.signal.aborted) throw new Error("H1 cancelled")
              return { content: [text({ status: "inspected", source: bound.operation, exact: bound.operation === "correction" ? facts.correction : facts.verification })] }
            }
            await authorize("h1_release", "admission")
            if (input.unsupported) return { content: [text(unsupported)] }
            if (input.hold) {
              audit("release-barrier", { sessionID: tc.sessionID, messageID: tc.messageID, callID: tc.id })
              for (let n = 0; !existsSync(join(root, "release-" + tc.sessionID)); n++) {
                if (tc.signal.aborted || stop.signal.aborted) throw new Error("H1 cancelled")
                if (n >= 1200) throw new Error("H1 barrier timeout")
                await new Promise(r => setTimeout(r, 25))
              }
            }
            // Actual second native permission check after the controlled barrier.
            await authorize("h1_release", "final")
            if (tc.signal.aborted) throw new Error("H1 cancelled")
            return { content: [text({ status: "delivered", delivery: { name: "loom-knowledge.html", mime: "text/html", bytes: file.length, sha256 }, page: facts }),
              { type: "file", mime: "text/html", name: "loom-knowledge.html", uri }] }
          },
        })
      }))
      audit("ready", { location: ctx.location, host_version: ctx.app.version, runtime_versions: { bun: process.versions.bun, node: process.versions.node } })
    } catch (error) { stop.abort(); await observer; await Promise.allSettled(regs.map(r => r.dispose())); throw error }
    return async () => { stop.abort(); await observer; await Promise.allSettled(regs.map(r => r.dispose())) }
  },
})
