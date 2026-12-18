// QUALIFICATION ONLY (ADR-014 F3a, ADR-012 section 6). This is `server.ts` with exactly one difference: its core is composed with the trusted
// `sessionMarksGate` parameter set to `() => true`, so the Session mark capture is on for a host that no profile lists for it. It is not part of the
// package (`files` and `exports` do not name it), no module under `src/` imports it, and nothing configures it. A test pins that every other
// line is `server.ts`'s. Loading it into a stock OpenCode host is the S-C1 / S-C1e / lifecycle proof described in qualification/README.md.
import { Plugin, Skill } from "@opencode/plugin"
import { createLoomCore } from "../src/plugin.js" // qualification-only
import { loomSkill } from "../src/skill.js"
import { registerReviewCompanions, type CompanionReceipt } from "../src/review-companions.js"
import { startDashboardListener } from "../src/dashboard-listener.js"
import type { SessionActions } from "../src/session-actions.js"
import type { SessionCatalog } from "../src/session-catalog.js"
import type { SessionJournal } from "../src/session-journal.js"
const core = createLoomCore(undefined, undefined, undefined, () => true) // qualification-only: the one trusted composition parameter, sessionMarksGate

// Optional registry replay errors must not unwind the OpenCode plugin group,
// which would dispose the core pre-transport model-request guard.
function warnOptional(feature: string, error: unknown) {
  try {
    console.warn("Loom: " + feature + ":", error instanceof Error ? error.message : String(error))
  } catch { /* Diagnostic reporting must not remove a registered safety guard. */ }
}

export default Plugin.define({
  id: "loom",
  async setup(ctx) {
    // Core installs the native pre-transport guard before any optional registration.
    const cleanup = await core.setup(ctx)
    let dashboard: Awaited<ReturnType<typeof startDashboardListener>>
    try {
      const configuredPort = ctx.options?.dashboardPort
      const port = configuredPort === undefined ? 4319 : configuredPort
      if (typeof port !== "number") throw new Error("Dashboard port must be an integer from 1 to 65535")
      // The listener serves only the catalog of the instance that wins the bind.
      // A core that failed startup has none; it must not take the port from a
      // healthy instance to show an empty "unavailable" site.
      const owner = cleanup && typeof cleanup === "function"
        ? (cleanup as typeof cleanup & { dashboardCatalog?: SessionCatalog; dashboardJournal?: SessionJournal; dashboardActions?: SessionActions })
        : undefined
      const catalog = owner?.dashboardCatalog
      if (!catalog) throw new Error("this instance has no Session catalog")
      dashboard = await startDashboardListener(port, { catalog, journal: owner?.dashboardJournal, actions: owner?.dashboardActions })
    } catch (error) {
      warnOptional("dashboard listener unavailable", error)
    }
    let registration: { dispose(): Promise<void> } | undefined
    let companions: (() => Promise<void>) | undefined
    try {
      const guide = await loomSkill()
      const skill = {
        ...guide,
        id: Skill.ID.make(guide.id),
        name: Skill.Name.make(guide.name),
        path: Skill.Info.fields.path.make(guide.path),
      }
      registration = await ctx.skill.transform(editor => {
        // OpenCode may replay this callback on subsequent registry rebuilds.
        try {
          if (!editor.get(skill.id)) editor.add({ ...skill })
        } catch (error) {
          warnOptional("native skill transform unavailable", error)
        }
      })
    } catch (error) {
      warnOptional("native skill registration unavailable", error)
    }

    try {
      const recorder = cleanup && typeof cleanup === "function"
        ? (cleanup as typeof cleanup & { captureCompanion?: (receipt: CompanionReceipt) => Promise<void> }).captureCompanion
        : undefined
      companions = await registerReviewCompanions(ctx, recorder)
    } catch (error) {
      warnOptional("review companion registration unavailable", error)
    }

    return async () => {
      // Stop core processing first. Attempt every optional cleanup even if core
      // fails; preserve the first error rather than replacing it with a later one.
      const failures: Array<{ feature: string; error: unknown }> = []
      const attempt = async (feature: string, dispose: () => Promise<void> | void) => {
        try { await dispose() } catch (error) { failures.push({ feature, error }) }
      }
      await attempt("core", () => cleanup?.())
      await attempt("dashboard listener", () => dashboard?.close())
      await attempt("review companions", () => companions?.())
      await attempt("skill registration", () => registration?.dispose())
      for (const failure of failures.slice(1))
        warnOptional("secondary cleanup failure (" + failure.feature + ")", failure.error)
      if (failures.length) throw failures[0]!.error
    }
  },
})
