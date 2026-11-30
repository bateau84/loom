/** External model fixture and PASSIVE traces only. No Loom implementation,
 * ToolContext fabrication, policy bridge, synthetic call, or native admission substitute. */
import { Plugin } from "@opencode/plugin"
import { appendFileSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { randomUUID } from "node:crypto"
import { nativeReviewScript, parallelExecuteScript, providerIdentity } from "../question-host/review-script.js"

const provider = "question-fixture"
const providerPackage = "aisdk:" + new URL("../question-host/provider.mjs", import.meta.url).href
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }

export default Plugin.define({
  id: "loom.r06.fixture",
  async setup(ctx) {
    const root = process.env.LOOM_QUESTION_FIXTURE
    if (!root || !["project", "project2"].some(name => resolve(ctx.location.directory) === resolve(join(root, name)))) throw new Error("Private question fixture location required")
    const audit = (type: string, data: unknown) => appendFileSync(join(root, "audit.ndjson"), JSON.stringify({ type, at: Date.now(), data }) + "\n")
    const composedLearning = process.env.LOOM_ISOLATED_LEARNING_FIXTURE === root
    const issued = new Set<string>()
    const policyChecks = new Set<string>()
    const stop = new AbortController()
    const observer = (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal: stop.signal })) {
          // Preserve the host's own envelopes/IDs. Tool progress is the native
          // dispatch -> child boundary; inbox events do not carry its call ID.
          if (event.type.startsWith("session.inbox.") || event.type.startsWith("session.compaction.")
            || event.type.startsWith("session.tool.") || event.type.startsWith("session.step.")
            || event.type.startsWith("session.execution.") || event.type === "session.created"
            || event.type === "session.text.ended" || event.type === "session.synthetic"
            || event.type.startsWith("permission.")) audit("native-event", event)
        }
      } catch (error) { if (!stop.signal.aborted) audit("observer-failure", String(error)) }
    })()
    const regs: Array<{ dispose(): Promise<void> }> = []
    const model = (role: string) => ({
      specificationVersion: "v3", provider, modelId: role, supportedUrls: {},
      doGenerate: async () => { throw new Error("Unexpected non-streaming model request") },
      doStream: async (input: any) => {
        // Only native Session identity headers; never log credentials or infer a
        // dispatch identity from a role, job marker, or the order of requests.
        audit("provider-request", { role, headers: providerIdentity(input.headers), prompt: input.prompt, tools: input.tools })
        const users = input.prompt.filter((m: any) => m.role === "user").map((m: any) =>
          typeof m.content === "string" ? m.content : m.content.filter((p: any) => p.type === "text").map((p: any) => p.text).join("\n"))
        const text = users.join("\n")
        const ids = [...text.matchAll(/LOOM_HARNESS_JOB:([a-f0-9]+)/g)].map(m => m[1])
        const id = ids.at(-1)
        const jobs = JSON.parse(readFileSync(join(root, "jobs.json"), "utf8"))
        const review = nativeReviewScript(id ? jobs[id] : undefined)
        const nativeCalls = id && !issued.has(id) ? review.calls : undefined
        const parallelExecute = id && !issued.has(id) ? parallelExecuteScript(jobs[id]) : undefined
        const jobCode = id && !issued.has(id) ? jobs[id]?.code : undefined
        const nativeEdit = id && !issued.has(id) && jobs[id]?.nativeEdit === true
        // Bounded observer qualification uses the real native non-Code-Mode
        // subagent and skill tools. This changes only the external script.
        const nativeSkill = id && !issued.has(id) && jobs[id]?.nativeSkill === true
        // Fixed disposable shell input for the 2.4.2 compatibility host only.
        // No general shell script input is admitted by this model fixture.
        const compatibilityShell = process.env.LOOM_OPENCODE_242_FIXTURE === root
          && id && !issued.has(id) && jobs[id]?.compatibilityShell === true
        const proposedSubagent = id && !issued.has(id) ? jobs[id]?.nativeSubagent : undefined
        const nativeSubagent = proposedSubagent?.agent === "evaluator"
          && /^LOOM_HARNESS_JOB:[a-f0-9]{16}$/.test(proposedSubagent.prompt)
          ? { agent: "evaluator", description: "Observer native child fixture", prompt: proposedSubagent.prompt } : undefined
        const followupCode = id && issued.has(id) && !issued.has(id + ":followup") ? jobs[id]?.followupCode : undefined
        if (jobCode || parallelExecute || nativeEdit || nativeSkill || nativeSubagent || nativeCalls || compatibilityShell) issued.add(id!)
        if (followupCode) issued.add(id! + ":followup")
        // Exercise installed native child execution with a deterministic model,
        // not a replacement Loom tool or a fabricated answer record.
        const oqID = [...text.matchAll(/You are being asked a Loom Open Question \(ID: ([^)]+)\)/g)].at(-1)?.[1]
        const oqKey = oqID ? `typed-oq:${oqID}` : undefined
        const oqCode = role === "respondent" && oqID && oqKey && !issued.has(oqKey)
          ? `const q = JSON.parse(await tools.loom.record({operation:"query",view:"thread",question_id:${JSON.stringify(oqID)}})); if(q?.result?.question?.id !== ${JSON.stringify(oqID)}) throw new Error("Native OQ thread retrieval failed"); return await tools.loom.record({operation:"answer",question_id:${JSON.stringify(oqID)},...(q.result.question.data.answer_type === "multi-choice" ? {choice_id:q.result.question.data.choices[1].id,reason:"Deterministic second-option fixture, not an evaluation"} : {answer:"Verified scripted specialist response for installed OQ"}),context_attachments:["fixture://installed-typed-specialist"]})`
          : undefined
        if (oqCode) issued.add(oqKey!)
        const code = jobCode ?? followupCode ?? oqCode
        const pendingTool = code || parallelExecute || nativeEdit || nativeSkill || nativeSubagent || nativeCalls || compatibilityShell
        if (id && ((pendingTool && jobs[id]?.hold === "before") || (!pendingTool && jobs[id]?.hold === "after"))) {
          audit("provider-held", { role, job: id, phase: jobs[id].hold })
          for (let i = 0; ; i++) {
            if (stop.signal.aborted) throw new Error("Fixture disposed")
            if (i >= 1200) throw new Error("Local provider barrier timed out")
            if (!JSON.parse(readFileSync(join(root, "jobs.json"), "utf8"))[id]?.hold) break
            await new Promise(r => setTimeout(r, 25))
          }
        }
        // A resume notice requests authoritative retrieval, not answer authority.
        // Observe every provider request before the script guard; no-op output
        // cannot hide duplicate admission/continuation in the Python oracle.
        const notice = /Loom records: question ([^;]+); answer ([^.]+)\./g
        const notices = users.flatMap((s: string) => [...s.matchAll(notice)].map(m => ({ question: m[1], answer: m[2] })))
        audit("provider-inputs", { role, job: id, notices })
        const latest = notices.at(-1)
        const checkPolicy = role === "switched" && latest && !policyChecks.has(latest.answer)
        if (checkPolicy) policyChecks.add(latest.answer)
        const events: any[] = [{ type: "stream-start", warnings: [] }]
        if (code) {
          events.push({ type: "tool-call", toolCallId: randomUUID(), toolName: "execute", input: JSON.stringify({ code }) })
        } else if (parallelExecute) {
          for (const code of parallelExecute)
            events.push({ type: "tool-call", toolCallId: randomUUID(), toolName: "execute", input: JSON.stringify({ code }) })
        } else if (nativeCalls) {
          // Multiple model tool calls are executed concurrently by the real
          // host. This fixture supplies inputs, never child/admission receipts.
          for (const call of nativeCalls) events.push({ type: "tool-call", toolCallId: randomUUID(), toolName: call.tool, input: JSON.stringify(call.input) })
        } else if (nativeSubagent) {
          events.push({ type: "tool-call", toolCallId: randomUUID(), toolName: "subagent", input: JSON.stringify(nativeSubagent) })
        } else if (compatibilityShell) {
          events.push({ type: "tool-call", toolCallId: randomUUID(), toolName: "shell", input: JSON.stringify({
            command: "for i in $(seq 1 300); do if [ -e .loom-compat-shell-release ]; then printf 'COMPAT_SHELL_FINISHED\\n'; exit 0; fi; sleep 0.1; done; exit 1",
            timeout: 100,
          }) })
        } else if (nativeSkill) {
          events.push({ type: "tool-call", toolCallId: randomUUID(), toolName: "skill", input: JSON.stringify({ id: "agent-run-audit" }) })
        } else if (nativeEdit) {
          // The installed-objective fixture exercises real native edits against
          // a disposable runtime scenario. Existing permission-gate tests keep
          // their exact legacy input. No arbitrary edit targets are admitted.
          const proposed = jobs[id!]?.edit
          const change = proposed?.path === "objective_runtime.py"
            && typeof proposed.oldString === "string"
            && typeof proposed.newString === "string"
            && proposed.oldString.length < 80 && proposed.newString.length < 80
            ? proposed : { path: "permission-gate.txt", oldString: "prototype", newString: "safe" }
          events.push({ type: "tool-call", toolCallId: randomUUID(), toolName: "edit",
            input: JSON.stringify(change) })
        } else if (checkPolicy) {
          // Two real negative controls: both shell and skill must be unavailable
          // to the switched deny-all agent on 2.4.2. The scoped skill control
          // separately exercises an advertised tool's resource policy.
          events.push({ type: "tool-call", toolCallId: randomUUID(), toolName: "shell",
            input: JSON.stringify({ command: "printf NATIVE_POLICY_MUST_DENY", description: "Harmless native deny countercheck" }) })
          events.push({ type: "tool-call", toolCallId: randomUUID(), toolName: "skill",
            input: JSON.stringify({ id: "loom" }) })
        } else {
          const summary = text.includes("You MUST use this format for your response") && text.includes("## Objective")
          events.push({ type: "text-start", id: "text" },
            { type: "text-delta", id: "text", delta: summary
              ? "## Objective\n- Verify context continuity across a native compaction.\n\n## Work State\n### Completed\n- Captured tool evidence.\n\n## Next Move\n1. Check the current Action selection and ledger."
              : review.finalText ?? "HARNESS_IDLE" },
            { type: "text-end", id: "text" })
        }
        const invokedTool = pendingTool || checkPolicy
        events.push({ type: "finish", finishReason: { unified: invokedTool ? "tool-calls" : "stop", raw: invokedTool ? "tool_calls" : "stop" }, usage })
        return { stream: new ReadableStream({ start(c) { for (const e of events) c.enqueue(e); c.close() } }) }
      },
    })
    try {
      regs.push(await ctx.provider.transform(editor => {
        for (const p of editor.list()) if (!composedLearning || p.provider.id !== "evaluator-execution-fixture") editor.remove(p.provider.id)
        editor.add({ info: { id: provider, name: "Private scripted question fixture", activation: "enabled", package: providerPackage } as any,
          models: ["asker", "respondent", "reader", "switched"].map(id => ({ id, modelID: id, providerID: provider, name: id, package: providerPackage,
            capabilities: { tools: true, input: ["text"], output: ["text"] }, variants: [], time: { released: 0 }, cost: [], status: "active", enabled: true, limit: { context: 200000, output: 1000 } })) as any })
      }))
      regs.push(await ctx.aisdk.hook("sdk", event => {
        if (composedLearning && event.model.providerID === "evaluator-execution-fixture") return
        if (event.model.providerID !== provider) throw new Error("External provider forbidden")
        event.sdk = { languageModel: (id: string) => model(id) }
      }))
      regs.push(await ctx.session.hook("title", event => { event.result = "Private question qualification" }))
      regs.push(await ctx.session.hook("model.request", event => {
        if (event.model.providerID !== provider && (!composedLearning || event.model.providerID !== "evaluator-execution-fixture"))
          throw new Error("External model request forbidden")
        audit("model-request", { ...event, headers: providerIdentity(event.headers) })
      }))
      regs.push(await ctx.session.hook("prompt", event => { audit("prompt", event) }))
      regs.push(await ctx.session.hook("context", event => { audit("context", {
        boundary: "session.context-hook", sessionID: event.sessionID, agent: event.agent,
        system: event.system, messages: event.messages,
      }) }))
      regs.push(await ctx.tool.hook("execute.before", event => { audit("tool-before", event) }))
      regs.push(await ctx.tool.hook("execute.after", event => { audit("tool-after", event) }))
      regs.push(await ctx.permission.hook("evaluate", event => { audit("permission-evaluate", event) }))
      audit("ready", { location: ctx.location, host_version: ctx.app.version,
        runtime_versions: { bun: process.versions.bun, node: process.versions.node } })
    } catch (error) {
      stop.abort(); await observer; await Promise.allSettled(regs.map(r => r.dispose())); throw error
    }
    return async () => { stop.abort(); await observer; await Promise.allSettled(regs.map(r => r.dispose())) }
  },
})
