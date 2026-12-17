/** Qualified-host compatibility witness (introduced for 2.4.2; the path is kept
 * for evidence traceability). Test-only Promise API and native instruction probes. No production code or provider mutation. */
import { Plugin } from "@opencode/plugin"
import { appendFileSync, existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"

/** The installed workflows pin OpenCode CLI 2.5.1 (tests/host_versions.py, tests/test_host_versions.py); this fixture runs only inside that host. */
const FIXTURE_HOST = "2.5.1"

export default Plugin.define({
  id: "loom.opencode242.compatibility.fixture",
  async setup(ctx) {
    const root = process.env.LOOM_OPENCODE_242_FIXTURE
    if (!root || ctx.app.version !== FIXTURE_HOST || resolve(ctx.location.directory) !== resolve(join(root, "project")))
      throw new Error("Compatibility fixture requires the exact private qualified host " + FIXTURE_HOST)
    const audit = (type: string, data: unknown) => appendFileSync(join(root, "compatibility.ndjson"),
      JSON.stringify({ type, data }) + "\n")
    const regs: Array<{ dispose(): Promise<void> }> = []
    const attempted = new Set<string>()
    try {
      regs.push(await ctx.agent.transform(editor => {
        for (const [id, prefix] of [["compat-a", "A"], ["compat-b", "B"]] as const) {
          editor.update(id, agent => {
            agent.mode = "primary"
            agent.description = "Disposable agent instruction probe"
            agent.permissions = [{ action: "*", resource: "*", effect: "allow" }]
            agent.instructions = { selected: "COMPAT_AGENT_" + prefix + "_SELECTED",
              unselected: "COMPAT_AGENT_" + prefix + "_UNSELECTED" }
          })
        }
      }))
      regs.push(await ctx.session.hook("context", async event => {
        if (!["compat-wait", "compat-automation"].includes(event.agent) || attempted.has(event.sessionID)) return
        attempted.add(event.sessionID)
        try {
          if (event.agent === "compat-wait") {
            const target = readFileSync(join(root, "wait-target"), "utf8").trim()
            if (!/^ses_[a-zA-Z0-9_-]+$/.test(target) || target === event.sessionID) throw new Error("Invalid wait target")
            const controller = new AbortController()
            let settled = false
            const waiting = ctx.session.wait({ sessionID: target as Parameters<typeof ctx.session.wait>[0]["sessionID"] },
              { signal: controller.signal }).then(
                () => ({ rejected: false, error: "" }), error => ({ rejected: true, error: String(error) }))
              .then(result => { settled = true; return result })
            audit("wait-started", { target, caller: event.sessionID })
            try {
              for (let i = 0; !existsSync(join(root, "abort-wait")); i++) {
                if (settled || i >= 800) throw new Error("Native wait settled before external abort barrier")
                await new Promise(r => setTimeout(r, 25))
              }
              if (settled) throw new Error("Wait had already settled")
              controller.abort(new Error("compatibility waiter cancelled"))
              for (let i = 0; !settled && i < 200; i++) await new Promise(r => setTimeout(r, 25))
              if (!settled) throw new Error("In-flight Promise wait did not settle on abort")
              const result = await waiting
              if (!result.rejected) throw new Error("Aborted wait resolved successfully")
              audit("wait-rejected", { target, caller: event.sessionID, ...result })
            } finally {
              controller.abort()
            }
          } else {
            // Only this explicitly selected disposable test agent schedules a run.
            // First exercise plugin CRUD on a far-future prompt; delete it before it is due.
            const automation = ctx.experimental.automation
            const future = await automation.create({ sessionID: event.sessionID, name: "Compatibility deleted future",
              trigger: { type: "at", at: "in 1 hour" },
              action: { type: "prompt", prompt: "NEVER_RUN_COMPAT_FUTURE", to: { session: event.sessionID } } })
            const listed = await automation.list({ sessionID: event.sessionID })
            if (!listed.some(item => item.id === future.id)) throw new Error("Plugin list did not return created automation")
            await automation.delete({ automationID: future.id })
            if ((await automation.list({ sessionID: event.sessionID })).some(item => item.id === future.id))
              throw new Error("Plugin delete left an automation")
            const due = await automation.create({ sessionID: event.sessionID, name: "Compatibility silent child",
              trigger: { type: "at", at: "in 5 seconds" },
              action: { type: "prompt", prompt: "COMPAT_SILENT_AUTOMATION_CHILD", to: { subagent: "reviewer" } } })
            audit("automation-created", { owner: event.sessionID, deleted: future.id, due: due.id })
          }
        } catch (error) {
          audit("probe-failed", { session: event.sessionID, error: String(error) })
          throw error
        }
      }))
      audit("fixture-ready", { host: ctx.app.version })
    } catch (error) {
      await Promise.allSettled(regs.map(r => r.dispose()))
      throw error
    }
    return async () => { await Promise.allSettled(regs.map(r => r.dispose())) }
  },
})
