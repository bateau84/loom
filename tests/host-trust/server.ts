/** Disposable, provider-free native trust-boundary observer. Never ships with Loom. */
import { Plugin } from "@opencode/plugin"
import { appendFileSync } from "node:fs"
import { join, resolve } from "node:path"

export default Plugin.define({
  id: "loom.host-trust.qualification.fixture",
  async setup(ctx) {
    const root = process.env.LOOM_HOST_TRUST_FIXTURE_ROOT
    if (!root || resolve(ctx.location.directory) !== resolve(join(root, "project")))
      throw new Error("Trust probe must run in its disposable project")
    const audit = (type: string) => appendFileSync(join(root, "host-trust-events.ndjson"),
      JSON.stringify({ type, host: ctx.app.version }) + "\n")
    const disposers: Array<{ dispose(): Promise<void> }> = []
    try {
      disposers.push(await ctx.provider.transform(editor => {
        for (const existing of editor.list()) editor.remove(existing.provider.id)
      }))
      disposers.push(await ctx.session.hook("model.request", () => {
        audit("forbidden-model-request")
        throw new Error("Host trust probe forbids all model requests")
      }))
      // A pre-aborted Promise API must reject before starting a mutation.
      // The owning Python probe independently checks the native Session list.
      const controller = new AbortController()
      const reason = new Error("host-trust pre-aborted mutation")
      controller.abort(reason)
      let rejected = false
      try {
        await ctx.session.create({ title: "Loom forbidden pre-aborted Session" }, { signal: controller.signal })
      } catch (error) {
        if (error !== reason) throw error
        rejected = true
      }
      if (!rejected) throw new Error("Pre-aborted native create succeeded")
      audit("preaborted-session-create-rejected")
      audit("fixture-ready")
    } catch (error) {
      await Promise.allSettled(disposers.map(disposer => disposer.dispose()))
      throw error
    }
    return async () => { await Promise.allSettled(disposers.map(disposer => disposer.dispose())) }
  },
})
