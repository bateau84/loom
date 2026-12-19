import { createLoomCore } from "../../src/plugin.js"
import type { PlacementCheck } from "../../src/session-catalog.js"

/**
 * A fake placement source for route tests (ADR-011 section 7): it decides by Session ID alone and records what each check was asked, so a
 * test can see how many snapshots a route took and for which Sessions. It stands in for the READER's verdict only; the real section 6 logic
 * is exercised separately in `dashboard-placement-native.test.ts`. By default every Session is unplaced and eligible.
 */
export function fakePlacement() {
  const state = {
    /** The source cannot answer: every check is unavailable. */
    unavailable: false,
    /** The source answers, but these Sessions are refused (placed, moved, deleted). */
    refused: new Set<string>(),
    /** One snapshot that asks about any of these Sessions is unavailable (a contradiction, a busy read) while snapshots of others answer. */
    unavailableFor: new Set<string>(),
    /** Runs when a snapshot is taken, before its verdict: lets a test record what had been read natively by then. */
    onCheck: undefined as ((ids: string[]) => void) | undefined,
    /** One entry per snapshot: the Session IDs it was asked about, in order. */
    calls: [] as string[][],
    /** How many times the owner disposed the source. */
    disposed: 0,
  }
  const check: PlacementCheck = records => {
    const ids = records.flatMap(record => (typeof record.id === "string" ? [record.id] : []))
    // As the real check (ADR-011 section 7): no Session means no snapshot, but a source that cannot answer is still unavailable, not "none".
    if (ids.length === 0) return state.unavailable ? { available: false } : { available: true, admitted: new Set() }
    state.calls.push(ids)
    state.onCheck?.(ids)
    if (state.unavailable || ids.some(id => state.unavailableFor.has(id))) return { available: false }
    return { available: true, admitted: new Set(ids.filter(id => !state.refused.has(id))) }
  }
  return { state, check }
}

/** What the fake source reports as its compatibility status (ARS-026 section 3): bound and available, on a host whose labels it does not read. */
export const FAKE_STATUS = Object.freeze({ state: "available" as const, reason: null, element: null, found: null, consecutive_failures: 0, host: Object.freeze({ version: null, channel: null }) })

/** For tests that are not about placement: every Session is eligible, nothing is recorded. */
export const admitAllPlacement: PlacementCheck = records => ({
  available: true,
  admitted: new Set(records.flatMap(record => (typeof record.id === "string" ? [record.id] : []))),
})

/**
 * The real core setup closure with a fake placement source in place of the production one (which binds the real reader and, in a test
 * process, never binds). Only the placement verdict is fake; every route and the plugin wiring are the production code.
 */
export function coreWithPlacement(placement = fakePlacement()) {
  const core = createLoomCore(undefined, undefined, () => ({ check: placement.check, dispose: () => { placement.state.disposed += 1 }, status: () => FAKE_STATUS, contradiction: () => {} }))
  return { core, placement }
}
