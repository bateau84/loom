import { Plugin } from "@opencode/plugin"
import core from "../../src/plugin.js"
import { registerResources } from "../../src/resources.js"
import { join, resolve } from "node:path"

export default Plugin.define({
  id: "loom.resource.manager",
  async setup(ctx) {
    const root = process.env.LOOM_QUESTION_FIXTURE
    const shared = process.env.LOOM_TEST_POOL
    if (!root || !shared || resolve(ctx.location.directory) !== resolve(join(root, "project")))
      throw new Error("Disposable resource fixture required")
    const closeCore = await core.setup(ctx)
    const cleanup = await registerResources(ctx, {
      root: shared, prefix: "loomtest" + shared.split("/").pop()!.replace(/[^a-z0-9]/g, ""),
    })
    return async () => { await cleanup?.(); await closeCore?.() }
  },
})
