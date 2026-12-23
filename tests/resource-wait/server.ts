/** Disposable wait barrier. No ledger, notifications or resource allocations. */
import { Plugin } from "@opencode/plugin"
import { existsSync, watch, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { randomUUID } from "node:crypto"

export default Plugin.define({
  id: "loom.resource.wait",
  async setup(ctx) {
    const root = process.env.LOOM_QUESTION_FIXTURE
    if (!root || resolve(ctx.location.directory) !== resolve(join(root, "project"))) {
      throw new Error("Requires a private resource probe project")
    }
    const gate = join(root, "gate")
    const stop = new AbortController()
    const registration = await ctx.tool.transform(editor => {
      editor.namespace({ name: "reservation", description: "Disposable booking probe" })
      editor.add({
        name: "wait",
        description: "Hold this invocation until the local fixture grants capacity",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { namespace: "reservation", codemode: true },
        async execute(_input, call) {
          const signal = AbortSignal.any([call.signal, stop.signal])
          const grant = join(gate, "grant")
          let cleanup: () => void = () => {}
          await new Promise<void>((accept, reject) => {
            signal.throwIfAborted()
            const check = () => { if (existsSync(grant)) accept() }
            const watcher = watch(gate, check)
            const cancel = () => reject(signal.reason)
            watcher.once("error", reject)
            signal.addEventListener("abort", cancel, { once: true })
            cleanup = () => {
              watcher.close()
              signal.removeEventListener("abort", cancel)
            }
            writeFileSync(join(gate, "waiting"), call.sessionID, { flag: "wx" })
            check()
          }).finally(() => cleanup())
          signal.throwIfAborted()
          const receipt = randomUUID()
          writeFileSync(join(gate, "receipt"), receipt, { flag: "wx" })
          return { content: receipt }
        },
      })
    })
    return async () => { stop.abort(); await registration.dispose() }
  },
})
