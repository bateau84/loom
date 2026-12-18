import { admitSnapshot, collectNativeFacts, SNAPSHOT_IDS } from "./placement-admission.js"
import { bindPlacementReader, type PlacementBinding, type PlacementReader, type SharedReader } from "./placement-reader.js"
import type { PlacementCheck, PlacementVerdict } from "./session-catalog.js"

// Workspace-placement admission for the local site (ADR-011 sections 6 and 7).
//
// The placement reader (`placement-reader.ts`) returns the five placement columns of up to 50 Sessions from ONE
// read-only snapshot of the host's own database. This module owns the other half of the decision: whether those columns agree with the
// native record that admitted each Session (the rule itself is the pure `placement-admission.ts`, which the F2 lookup shares). It keeps
// nothing: no cache, no row, no ID, no title, no path and no log of any of them. It uses only the reader's plain `read`.
//
// A verdict is `available` with the IDs eligible in THAT snapshot, or unavailable. Unavailable is whatever the reader reports (not bound,
// not P1, latched, busy, schema, ...) AND a contradiction: a snapshot row whose `time_updated` is older than the native record's cannot come
// from the database the host read, so the whole snapshot is refused, not only that row (section 6, "Binding contradiction"). A Session
// that is absent from an available snapshot, or whose row disagrees, is simply not in `admitted`: refused, which routes treat like any
// failed admission. Nothing here lets a caller tell the two apart on the wire; routes decide how "unavailable" differs from "empty".

/** The owner's one placement source. `dispose` latches it first thing when the owner stops (ADR-011 section 4, "Stop gate"). */
export type PlacementAdmission = Readonly<{ check: PlacementCheck; dispose(): void }>
/**
 * `bound` exists only when the owner's Session mark capture is qualified (ADR-014 F3a): the owner's one callback for the ONE shared reader. The source
 * calls it at most once, when the binding settles with a reader, after the stop check and before the reader is published to `check`; it never calls
 * it for an unbound source. A throw is contained here (fixed report) and never reaches the settle continuation as a rejection.
 */
export type PlacementOwner = Readonly<{ projectID: string; workspaceID: string | undefined; lifetime: AbortSignal; app: { version: unknown; channel: unknown }; report(message: string): void; bound?(reader: SharedReader): void }>
export type PlacementStarter = (owner: PlacementOwner) => PlacementAdmission

/**
 * ADR-011 section 6 over the reader. `reader` is read on every call, so a source that is not bound yet (or never will be) is
 * unavailable, never admitting. `report` receives fixed reason codes only, never an ID, path, title or row.
 *
 * The predicate itself is `placement-admission.ts`, shared with the F2 lookup that the reader runs inside the snapshot: this function adds only the reads
 * (one snapshot per 50 Sessions, each acquired after the native reads) and the unavailable reporting around it.
 */
export function createPlacementCheck(deps: { reader(): PlacementReader | undefined; projectID: string; report(message: string): void }): PlacementCheck {
  const unavailable = (code: string): PlacementVerdict => {
    deps.report(`Dashboard placement admission unavailable (${code})`)
    return { available: false }
  }
  return records => {
    // One entry per Session; an incomplete or self-contradicting native record makes the whole check unavailable, never a shorter list.
    const collected = collectNativeFacts(records)
    if (!collected.ok) return unavailable(collected.code)
    const facts = collected.facts
    const admitted = new Set<string>()
    const ids = [...facts.keys()]
    const reader = deps.reader()
    if (!reader) return unavailable("unbound")
    if (ids.length === 0) {
      // Nothing to place needs no snapshot, and the reader refuses a read of zero IDs, so none is made. It still needs a source that can
      // answer: "no eligible Session" from an unbound, latched or disposed source is not a confirmed empty answer (section 7).
      const state = reader.state()
      return state === "ready" ? { available: true, admitted } : unavailable(state)
    }
    for (let start = 0; start < ids.length; start += SNAPSHOT_IDS) {
      const snapshot = reader.read(ids.slice(start, start + SNAPSHOT_IDS))
      if (!snapshot.available) return unavailable(snapshot.reason)
      // A row that contradicts its native record voids the whole snapshot before any row of it is admitted.
      const verdict = admitSnapshot(snapshot.rows, facts, deps.projectID)
      if (!verdict.ok) return unavailable(verdict.code)
      for (const id of verdict.admitted) admitted.add(id)
    }
    return { available: true, admitted }
  }
}

/**
 * The production source: binds the placement reader for THIS process (ADR-012 section 2: Linux, a reviewed build of a profiled version, `serve --stdio`,
 * default path; an owner that is itself in a workspace is refused) without delaying plugin setup. Until the binding settles, and for good when it
 * does not bind, every check is unavailable. It takes the owner's facts and the host's own `ctx.app` labels, and no host, path, mode or override: there is nothing to configure, and no service-mode or
 * override variant exists.
 */
export const startPlacementAdmission: PlacementStarter = owner =>
  placementAdmissionOver(() => bindPlacementReader({ workspaceID: owner.workspaceID, lifetime: owner.lifetime, app: owner.app }), owner)

/**
 * The source over one binder. QUALIFICATION AND TESTS ONLY as a seam: the only production caller is `startPlacementAdmission` above, which fixes the
 * binder to the real host's; a test passes a binder over a synthetic host to exercise the same settle continuation (a test pins both).
 */
export function placementAdmissionOver(bind: () => Promise<PlacementBinding>, owner: PlacementOwner): PlacementAdmission {
  let reader: PlacementReader | undefined
  let disposed = false
  bind().then(
    binding => {
      if (!binding.bound) { owner.report(`Dashboard placement admission is not supported here (${binding.reason})`); return }
      if (disposed) { reader = binding.reader; reader.dispose(); return } // Stopped before it bound: latched, and the owner is never offered it.
      // The owner's capture binds to THIS reader and no other, before any check can use it.
      if (owner.bound) {
        try { owner.bound(binding.reader) } catch { owner.report("Dashboard placement admission could not offer the reader to the owner (owner-failed)") }
      }
      reader = binding.reader
      if (disposed) reader.dispose() // The callback may have stopped the owner.
    },
    () => owner.report("Dashboard placement admission could not be bound (bind-failed)"),
  )
  return {
    check: createPlacementCheck({ reader: () => reader, projectID: owner.projectID, report: owner.report }),
    dispose() { disposed = true; reader?.dispose() },
  }
}
