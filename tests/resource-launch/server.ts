/** Disposable native shell hook probe. Do not register in a user installation. */
import { Plugin } from "@opencode/plugin"
import { AsyncLocalStorage } from "node:async_hooks"
import { appendFileSync, existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { randomUUID } from "node:crypto"

export default Plugin.define({
  id: "loom.resource.launch",
  async setup(ctx) {
    const root = process.env.LOOM_QUESTION_FIXTURE
    if (!root || resolve(ctx.location.directory) !== resolve(join(root, "project")))
      throw new Error("Disposable launch fixture required")
    const emit = (kind: string, fields: object) =>
      appendFileSync(join(root, "launch.jsonl"), JSON.stringify({kind, ...fields}) + "\n")
    const local = new AsyncLocalStorage<{ token: string, session: string }>()
    const registrations = [
      await ctx.tool.hook("execute.before", event => {
        if (event.tool !== "shell") return
        const call = {token: randomUUID(), session: event.sessionID}
        emit("before", call)
        // Deliberately test propagation. Never infer identity by ordering.
        local.enterWith(call)
      }),
      await ctx.shell.hook("create.before", event => {
        if (!event.command.includes("COMPAT_SHELL_FINISHED")) return
        const call = local.getStore()
        emit("shell", {token: call?.token ?? null, keys: Object.keys(event).sort()})
        // The hook may also run on a denied call. Only the native spawn
        // should start this launcher. The command text stays unchanged.
        if (existsSync(join(root, "launcher"))) {
          event.env.LOOM_ORIGINAL_SHELL = event.shell
          event.shell = join(root, "launcher")
        }
        event.env.LOOM_PROBE_TOKEN = call?.token ?? "absent"
      }),
    ]
    return async () => {
      local.disable()
      for (const registration of registrations.reverse()) await registration.dispose()
    }
  },
})
