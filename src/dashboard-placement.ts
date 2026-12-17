import { bindPlacementReader, type PlacementReader } from "./placement-reader.js"
import type { PlacementCheck, PlacementVerdict } from "./session-catalog.js"

// Workspace-placement admission for the local site (ADR-011 sections 6 and 7).
//
// The placement reader (`placement-reader.ts`, qualified and unchanged) returns the five placement columns of up to 50 Sessions from ONE
// read-only snapshot of the host's own database. This module owns the other half of the decision: whether those columns agree with the
// native record that admitted each Session. It keeps nothing: no cache, no row, no ID, no title, no path and no log of any of them.
//
// A verdict is `available` with the IDs eligible in THAT snapshot, or unavailable. Unavailable is whatever the reader reports (not bound,
// not P1, latched, busy, schema, ...) AND a contradiction: a snapshot row whose `time_updated` is older than the native record's cannot come
// from the database the host read, so the whole snapshot is refused, not only that row (section 6, "Binding contradiction"). A Session
// that is absent from an available snapshot, or whose row disagrees, is simply not in `admitted`: refused, which routes treat like any
// failed admission. Nothing here lets a caller tell the two apart on the wire; routes decide how "unavailable" differs from "empty".

/** The owner's one placement source. `dispose` latches it first thing when the owner stops (ADR-011 section 4, "Stop gate"). */
export type PlacementAdmission = Readonly<{ check: PlacementCheck; dispose(): void }>
export type PlacementStarter = (owner: Readonly<{ projectID: string; workspaceID: string | undefined; lifetime: AbortSignal; app: { version: unknown; channel: unknown }; report(message: string): void }>) => PlacementAdmission

/** The reader's own bound on one snapshot (ADR-011 section 4 step 6). A longer list is read in several snapshots, each acquired after the native reads. */
const SNAPSHOT_IDS = 50

type NativeFacts = Readonly<{ projectID: string; directory: string; updated: number }>
const object = (value: unknown): Record<string, unknown> | undefined => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined)

/** The four facts section 6 compares, from the native record that admitted the Session; any missing or malformed one means it cannot be shown. */
function nativeFacts(record: Record<string, unknown>): NativeFacts | undefined {
  const directory = object(record.location)?.directory, updated = object(record.time)?.updated
  if (typeof record.id !== "string" || record.id === "" || typeof record.projectID !== "string" || typeof directory !== "string"
    || typeof updated !== "number" || !Number.isSafeInteger(updated)) return undefined
  return { projectID: record.projectID, directory, updated }
}

/**
 * ADR-011 section 6 over the reader. `reader` is read on every call, so a source that is not bound yet (or never will be) is
 * unavailable, never admitting. `report` receives fixed reason codes only, never an ID, path, title or row.
 */
export function createPlacementCheck(deps: { reader(): PlacementReader | undefined; projectID: string; report(message: string): void }): PlacementCheck {
  const unavailable = (code: string): PlacementVerdict => {
    deps.report(`Dashboard placement admission unavailable (${code})`)
    return { available: false }
  }
  return records => {
    // One entry per Session. A record that cannot be compared (no numeric update time, ...) or that two records of one Session disagree on is not
    // a refusal by the database: it is unknown, so the whole check is unavailable. Dropping such a Session would show a shorter list, or an empty one,
    // as if it were complete.
    const facts = new Map<string, NativeFacts>()
    for (const record of records) {
      if (typeof record.id !== "string") continue
      const own = nativeFacts(record)
      if (!own) return unavailable("native-record-incomplete")
      const known = facts.get(record.id)
      if (known && (own.projectID !== known.projectID || own.directory !== known.directory || own.updated !== known.updated)) return unavailable("native-records-conflict")
      facts.set(record.id, own)
    }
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
      for (const row of snapshot.rows) {
        const native = facts.get(row.id)
        if (!native) return unavailable("unexpected-row")
        if (row.timeUpdated < native.updated) return unavailable("older-than-native")
      }
      for (const row of snapshot.rows) {
        const native = facts.get(row.id)!
        // Section 6 item 2: no workspace, the owner's project (the native record's too), and the directory the native record named.
        if (row.workspaceType === "null" && row.projectID === deps.projectID && native.projectID === deps.projectID && row.directory === native.directory) admitted.add(row.id)
      }
    }
    return { available: true, admitted }
  }
}

/**
 * The production source: binds the placement reader for THIS process (ADR-012 section 2: Linux, a reviewed build of a profiled version, `serve --stdio`,
 * default path; an owner that is itself in a workspace is refused) without delaying plugin setup. Until the binding settles, and for good when it
 * does not bind, every check is unavailable. It takes the owner's facts and the host's own `ctx.app` labels, and no host, path, mode or option: there is nothing to configure, and no service-mode or
 * override variant exists.
 */
export const startPlacementAdmission: PlacementStarter = owner => {
  let reader: PlacementReader | undefined
  let disposed = false
  bindPlacementReader({ workspaceID: owner.workspaceID, lifetime: owner.lifetime, app: owner.app }).then(
    binding => {
      if (!binding.bound) { owner.report(`Dashboard placement admission is not supported here (${binding.reason})`); return }
      reader = binding.reader
      if (disposed) reader.dispose()
    },
    () => owner.report("Dashboard placement admission could not be bound (bind-failed)"),
  )
  return {
    check: createPlacementCheck({ reader: () => reader, projectID: owner.projectID, report: owner.report }),
    dispose() { disposed = true; reader?.dispose() },
  }
}
