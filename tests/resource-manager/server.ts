import { Plugin } from "@opencode/plugin"
import { registerResources } from "../../src/resources.js"
import { join, resolve } from "node:path"

export default Plugin.define({
  id: "loom.resource.manager",
  async setup(ctx) {
    const root = process.env.LOOM_QUESTION_FIXTURE
    const shared = process.env.LOOM_TEST_POOL
    if (!root || !shared || resolve(ctx.location.directory) !== resolve(join(root, "project")))
      throw new Error("Disposable resource fixture required")
    const namespace = await ctx.tool.transform(editor => {
      editor.namespace({ name: "loom", description: "Reservation fixture" })
    })
    const cleanup = await registerResources(ctx, {
      root: shared, prefix: "loomtest" + shared.split("/").pop()!.replace(/[^a-z0-9]/g, ""),
      policy: { cpu: 2, memory: "512MiB", allowExclusive: true, allowUnlimited: true,
        defaults: { cpu: 1, memory: "256MiB", duration: "2m" } },
    })
    return async () => { await cleanup?.(); await namespace.dispose() }
  },
})
