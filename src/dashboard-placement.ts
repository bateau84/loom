import { admitSnapshot, collectNativeFacts, SNAPSHOT_IDS } from "./placement-admission.js"
import { bindPlacementReader, type PlacementBinding, type PlacementDetail, type PlacementReader, type PlacementResult, type SharedReader } from "./placement-reader.js"
import type { PlacementCheck, PlacementVerdict } from "./session-catalog.js"

// Workspace-placement admission for the local site (ADR-011 sections 6 and 7) and the dashboard's compatibility status (ADR-018, ARS-026 sections 3
// and 4.2).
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
//
// The status is ONE value per plugin lifetime, updated synchronously by the binding's settle continuation and by every snapshot result the reader
// reports (whoever asked for the snapshot), and by a binding contradiction. It holds fixed reason codes and element names, the host's sanitized
// version and channel labels, a bounded SQLite version or declared column type, and a count: never a path, file name, Session ID, handle, title, row
// value or error text. No element compares the host's version with anything; it is a display label only.

export type DashboardState = "starting" | "available" | "degraded" | "unsupported" | "latched" | "stopped"
/** ARS-026 section 3, keys in this order. */
export type DashboardCompatibility = Readonly<{
  state: DashboardState
  reason: string | null
  element: string | null
  found: string | null
  consecutive_failures: number
  host: Readonly<{ version: string | null; channel: string | null }>
}>

/** The owner's one placement source. `dispose` latches it first thing when the owner stops (ADR-011 section 4, "Stop gate"). */
export type PlacementAdmission = Readonly<{
  check: PlacementCheck
  dispose(): void
  /** The compatibility status of this lifetime (ARS-026 section 3), a fresh object in key order. */
  status(): DashboardCompatibility
  /** A binding contradiction (E14) found by a consumer of the last available snapshot: that snapshot counts as unavailable. */
  contradiction(): void
}>
/**
 * `location` is the host's `ctx.location` (ARS-026 E2). `bound` exists only when the owner's Session mark capture is qualified (ADR-014 F3a): the
 * owner's one callback for the ONE shared reader. The source calls it at most once, when the binding settles with a reader, after the stop check and
 * before the reader is published to `check`; it never calls it for an unbound source. A throw is contained here (fixed report) and never reaches the
 * settle continuation as a rejection.
 */
export type PlacementOwner = Readonly<{ projectID: string; location: unknown; lifetime: AbortSignal; app: { version: unknown; channel: unknown }; report(message: string): void; bound?(reader: SharedReader): void }>
export type PlacementStarter = (owner: PlacementOwner) => PlacementAdmission

/**
 * ADR-011 section 6 over the reader. `reader` is read on every call, so a source that is not bound yet (or never will be) is
 * unavailable, never admitting. `report` receives fixed reason codes only, never an ID, path, title or row.
 *
 * The predicate itself is `placement-admission.ts`, shared with the F2 lookup that the reader runs inside the snapshot: this function adds only the reads
 * (one snapshot per 50 Sessions, each acquired after the native reads) and the unavailable reporting around it.
 */
export function createPlacementCheck(deps: { reader(): PlacementReader | undefined; projectID: string; report(message: string): void; contradiction?(): void }): PlacementCheck {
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
      if (!verdict.ok) { deps.contradiction?.(); return unavailable(verdict.code) }
      for (const id of verdict.admitted) admitted.add(id)
    }
    return { available: true, admitted }
  }
}

/** The ARS-026 section 2 element of each reason code that has one. `schema` and `placement-column` name their column; `unsupported-config` its variable. */
const ELEMENT: Readonly<Record<string, string>> = Object.freeze({
  "platform": "platform", "owner-placed": "owner-workspace", "unsupported-launch": "launch", "data-directory": "data-directory",
  "database-not-held": "database-binding", "database-ambiguous": "database-binding", "proc-unreadable": "database-binding",
  "file-identity": "database-binding", "descriptors": "database-binding", "locks": "database-binding",
  "sqlite-library": "loaded-code", "loaded-code-unreadable": "loaded-code",
  "engine-version": "sqlite_version",
  "persist-wal": "engine-controls", "journal-size-limit": "engine-controls", "close-residue": "engine-controls", "release-unverifiable": "engine-controls",
  "post-close-locks": "engine-controls", "post-close-identity": "engine-controls", "close-failed": "engine-controls", "lifecycle-failure": "engine-controls",
  "migration-table": "migration", "workspace-table": "workspace.id", "row-shape": "session_v2-row", "journal-mode": "journal-mode",
  "contradiction": "session_v2-agreement",
})
const MAX_FAILURES = 1_000_000
/** ARS-026 section 3: a display label is at most 64 characters of `[0-9A-Za-z.+_-]`, else `null`. */
export const hostLabel = (value: unknown): string | null => (typeof value === "string" && /^[0-9A-Za-z.+_-]{1,64}$/.test(value) ? value : null)
const sqliteFound = (value: unknown): string | null => (typeof value === "string" && /^[0-9.]{1,32}$/.test(value) ? value : null)
type Facts = Readonly<{ reason: string; element: string | null; found: string | null }>
function factsOf(reason: string, detail?: PlacementDetail): Facts {
  if (reason === "schema" || reason === "placement-column") {
    return { reason, element: detail?.column ? `session_v2.${detail.column}` : "session_v2", found: reason === "schema" ? detail?.found ?? null : null }
  }
  return { reason, element: ELEMENT[reason] ?? null, found: null }
}

/**
 * The production source: binds the placement reader for THIS process (ARS-026 phase "setup": Linux, an unplaced owner, exactly one `--stdio` and no
 * `--service`, default path, the database proven held, one SQLite library, SQLite 3.53.4 or later) without delaying plugin setup. Until the binding
 * settles, and for good when it does not bind, every check is unavailable. It takes the owner's facts and the host's own `ctx.app` labels, and no
 * host, path, mode or override: there is nothing to configure, and no service-mode or override variant exists.
 */
export const startPlacementAdmission: PlacementStarter = owner =>
  placementAdmissionOver(observe => bindPlacementReader({ location: owner.location, lifetime: owner.lifetime, app: owner.app, observe }), owner)

/**
 * The source over one binder. QUALIFICATION AND TESTS ONLY as a seam: the only production caller is `startPlacementAdmission` above, which fixes the
 * binder to the real host's; a test passes a binder over a synthetic host to exercise the same settle continuation (a test pins both). The binder is
 * given the status's snapshot observer, which it hands to the reader.
 */
export function placementAdmissionOver(bind: (observe: (result: PlacementResult) => void) => Promise<PlacementBinding>, owner: PlacementOwner): PlacementAdmission {
  let reader: PlacementReader | undefined
  let disposed = false
  // E3: the labels are read once, sanitized for display, and never compared.
  const host = Object.freeze({ version: hostLabel(owner.app.version), channel: hostLabel(owner.app.channel) })
  let state: DashboardState = "starting"
  let facts: Facts | undefined
  let failures = 0, failuresBeforeAvailable = 0
  let said = "starting  "
  const set = (next: DashboardState, nextFacts?: Facts) => {
    state = next
    facts = nextFacts
    const key = `${next} ${nextFacts?.reason ?? ""} ${nextFacts?.element ?? ""}`
    if (key === said) return
    said = key
    if (next === "available" || next === "starting") return
    // ARS-026 section 4.2, once per change. `warn` adds the "Loom: " prefix and its own de-duplication. A null value is said as "none".
    const found = nextFacts?.found
    owner.report(`dashboard ${next}: ${nextFacts?.reason ?? "none"} (${nextFacts?.element ?? "none"}${found !== null && found !== undefined ? ` = ${found}` : ""}); OpenCode ${host.version ?? "unknown"} channel ${host.channel ?? "unknown"}`)
  }
  const observe = (result: PlacementResult) => {
    if (state === "stopped" || state === "unsupported") return
    if (!result.available && result.reason === "disposed") { failures = 0; set("stopped"); return }
    // A latch is for good: the reader's later answers ("latched") never replace the element that latched it. Only disposal stops it.
    if (state === "latched") return
    if (result.available) { failuresBeforeAvailable = failures; failures = 0; set("available"); return }
    if (result.latched) { failures = 0; set("latched", factsOf(result.reason, result.detail)); return }
    failures = Math.min(failures + 1, MAX_FAILURES)
    set("degraded", factsOf(result.reason, result.detail))
  }
  const stop = () => { failures = 0; set("stopped") }
  bind(observe).then(
    binding => {
      if (!binding.bound) {
        if (binding.reason === "stopped" || disposed) { stop(); return }
        set("unsupported", binding.reason === "unsupported-config" ? { reason: binding.reason, element: binding.element ?? null, found: null } : factsOf(binding.reason))
        return
      }
      if (disposed) { reader = binding.reader; reader.dispose(); stop(); return } // Stopped before it bound: latched, and the owner is never offered it.
      const born = binding.reader.engine.failure
      if (born !== undefined) set("latched", born === "engine-version" ? { reason: born, element: ELEMENT[born]!, found: sqliteFound(binding.reader.engine.sqliteVersion) } : factsOf(born))
      else set("available")
      // The owner's capture binds to THIS reader and no other, before any check can use it.
      if (owner.bound) {
        try { owner.bound(binding.reader) } catch { owner.report("Dashboard placement admission could not offer the reader to the owner (owner-failed)") }
      }
      reader = binding.reader
      if (disposed) { reader.dispose(); stop() } // The callback may have stopped the owner.
    },
    () => { if (disposed) stop(); else set("unsupported", { reason: "internal-error", element: null, found: null }) },
  )
  const contradiction = () => {
    if (state !== "available") return
    failures = Math.min(failuresBeforeAvailable + 1, MAX_FAILURES)
    set("degraded", factsOf("contradiction"))
  }
  return {
    check: createPlacementCheck({ reader: () => reader, projectID: owner.projectID, report: owner.report, contradiction }),
    dispose() { disposed = true; reader?.dispose(); stop() },
    status: () => ({
      state, reason: facts?.reason ?? null, element: facts?.element ?? null, found: facts?.found ?? null,
      consecutive_failures: state === "degraded" ? failures : 0, host: { version: host.version, channel: host.channel },
    }),
    contradiction,
  }
}
