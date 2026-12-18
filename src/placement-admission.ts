// Workspace-placement admission, the pure half (ADR-011 sections 6 and 7; ARS-024 section 8 rule 1).
//
// ONE rule, two callers. `createPlacementCheck` (`dashboard-placement.ts`) judges the rows the placement reader RETURNED, after the snapshot is closed; the F2 optional lookup
// (`placement-lookup.ts`, run by the reader inside the snapshot) judges the SAME rows inside the open transaction, before it prepares any optional statement. Both call the two
// functions below, so "the in-snapshot decision and the after-close decision" (R8) are two calls of one production predicate, never two copies of it.
//
// This module imports nothing and does no I/O: no reader, no host, no SQLite, no log, no state. That is what lets the reader reach the lookup (which needs this predicate)
// while the consumer (which needs the reader) shares it, without a cycle. Reason codes are fixed words; no ID, path, title or row value is ever named.

/** The reader's own bound on one snapshot (ADR-011 section 4 step 6). A longer list is read in several snapshots, each acquired after the native reads. */
export const SNAPSHOT_IDS = 50

/** The five placement columns one snapshot returns for a Session. `PlacementRow` of the reader has exactly this shape. */
export type AdmissionRow = Readonly<{
  id: string
  projectID: string | null
  /** SQLite `typeof(workspace_id)`: `"null"` means no workspace. */
  workspaceType: string
  directory: string | null
  timeUpdated: number
}>

/** A native record as the placement check takes it: `id`, `projectID`, `location.directory` and `time.updated` (the lookup also reads `time.created`). */
export type NativeRecord = Readonly<Record<string, unknown>>

/** The three facts section 6 compares, from the native record that admitted the Session; any missing or malformed one means it cannot be shown. */
export type NativeFacts = Readonly<{ projectID: string; directory: string; updated: number }>

const object = (value: unknown): Record<string, unknown> | undefined => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined)

function nativeFacts(record: NativeRecord): NativeFacts | undefined {
  const directory = object(record.location)?.directory, updated = object(record.time)?.updated
  if (typeof record.id !== "string" || record.id === "" || typeof record.projectID !== "string" || typeof directory !== "string"
    || typeof updated !== "number" || !Number.isSafeInteger(updated)) return undefined
  return { projectID: record.projectID, directory, updated }
}

export type NativeFactsRefusal = "native-record-incomplete" | "native-records-conflict"
export type NativeFactsResult = Readonly<{ ok: true; facts: ReadonlyMap<string, NativeFacts> }> | Readonly<{ ok: false; code: NativeFactsRefusal }>

/**
 * One entry per Session, in record order. A record that cannot be compared (no numeric update time, ...) or that two records of one Session disagree on is not a refusal by the
 * database: it is unknown, so the whole check is unavailable. Dropping such a Session would show a shorter list, or an empty one, as if it were complete. A record without a
 * string `id` is not a Session record and is skipped.
 */
export function collectNativeFacts(records: readonly NativeRecord[]): NativeFactsResult {
  const facts = new Map<string, NativeFacts>()
  for (const record of records) {
    if (typeof record.id !== "string") continue
    const own = nativeFacts(record)
    if (!own) return { ok: false, code: "native-record-incomplete" }
    const known = facts.get(record.id)
    if (known && (own.projectID !== known.projectID || own.directory !== known.directory || own.updated !== known.updated)) return { ok: false, code: "native-records-conflict" }
    facts.set(record.id, own)
  }
  return { ok: true, facts }
}

export type SnapshotRefusal = "unexpected-row" | "older-than-native"
export type SnapshotAdmission = Readonly<{ ok: true; admitted: Set<string> }> | Readonly<{ ok: false; code: SnapshotRefusal }>

/**
 * ADR-011 section 6 over ONE snapshot's rows. A row that contradicts its native record voids the whole snapshot before any row of it is admitted: a row for a Session the native
 * side did not name, or a `time_updated` older than the native record's (it cannot come from the database the host read; a NEWER row is the same Session updated since the native
 * read). Otherwise a row is admitted when it has no workspace, belongs to the owner's project (the native record's too) and sits in the directory the native record named.
 * A Session absent from `rows`, or whose row disagrees, is simply not admitted; nothing here tells the two apart.
 */
export function admitSnapshot(rows: readonly AdmissionRow[], facts: ReadonlyMap<string, NativeFacts>, projectID: string): SnapshotAdmission {
  for (const row of rows) {
    const native = facts.get(row.id)
    if (!native) return { ok: false, code: "unexpected-row" }
    if (row.timeUpdated < native.updated) return { ok: false, code: "older-than-native" }
  }
  const admitted = new Set<string>()
  for (const row of rows) {
    const native = facts.get(row.id)!
    // Section 6 item 2: no workspace, the owner's project (the native record's too), and the directory the native record named.
    if (row.workspaceType === "null" && row.projectID === projectID && native.projectID === projectID && row.directory === native.directory) admitted.add(row.id)
  }
  return { ok: true, admitted }
}
