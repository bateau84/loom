import { admitSnapshot, collectNativeFacts, SNAPSHOT_IDS, type AdmissionRow, type AdmissionScope, type NativeRecord } from "./placement-admission.js"
import { uid } from "./model.js"

// F2 optional lookup (ARS-024 at 1f0af5e section 8, "F2 production lookup interface"; V28, V34, V35; ADR-014 R1-R8). It is run by `placement-reader.ts`, and only there
// (a test pins that): `reader.readLookup(request, projectID)` runs it INSIDE the placement snapshot transaction, after the placement rows and before the journal-mode check, on
// the reader's own connection and through the reader's one tracked statement path; nothing else imports this file, and nothing in the plugin, a route or capture reaches
// `readLookup` yet. This file is the pure unit: it prepares, opens, closes and latches nothing. Every effect is the `exec` the reader hands it.
//
// What it decides, in this order, and nothing else:
//   0. Conflict. Two records of one Session that disagree on ANY fact (project, directory, update time, creation time) are not one observation: the lookup is unavailable
//      (`conflict`), no statement is run for any ID, and the reader reports it as such (`native-records-conflict`). It is never turned into absence for that ID or any other,
//      because absence is evidence ("no such Session") and a contradiction is not.
//   1. Admission. The snapshot's own rows are judged by `placement-admission.ts`, the SAME pure predicate `createPlacementCheck` applies to the rows the reader returns
//      (whole-snapshot contradictions, then the per-row predicate). There is no second copy of it here: the in-snapshot decision and the after-close decision are two calls of the
//      one function, so R8 parity is a comparison of the same rule over the rows seen inside the transaction and the rows the reader returned. Nothing optional is touched
//      unless that verdict is available.
//   2. Input validity, per ID: a Session ID that is a `uid`, a native `time.created` that is a safe non-negative integer, and the column declarations the statements
//      rely on. Anything else is ABSENCE for that ID (or for the child request): no statement, no entry, no refusal.
//   3. One statement kind per request, never both: `ordinary` runs LOOKUP_SQL once per admitted ID; `reported-child` runs only CHILD_SQL, once, and only when the child
//      AND its parent are admitted in the same snapshot. The native creation time is bound IN the predicate, so a slug is never projected for an incoherent row, and
//      the parent's slug is never projected at all.
//   4. After close (`settle`): results are kept only for IDs both decisions admitted; if the two admitted sets differ at all, every result of the read is discarded. The reader
//      calls `settle` once, with its OWN result, after finalization, close and every post-close check; a placement that is not available releases nothing.
//
// Results. `LookupResult` has an entry per ID that is `slug` (stored creation time equals the native one and the slug is valid) or `mismatch` (stored time non-null and
// different; PRIVATE: no slug, never in placement, evidence, logs or errors). Every other case is absence and has NO entry: no row, a NULL stored time, a NULL or invalid
// slug, an invalid ID or native time, a missing declaration, a requested-but-absent Session and an unread one, and, for the child shape, a row that is not the parent's
// non-fork child or a parent whose own stored time differs (V35). Production does not tell absences apart (rule 8), so this module does not report why.
//
// Failures. An exception thrown by `exec` (prepare or step) is contained: every result of the read is absent and the placement answer is untouched. A row of the wrong
// shape, or two rows from a primary-key predicate, is the same whole-read absence. FINALIZING is not this module's: the reader's `exec` owns the statement and its finalization,
// and a finalize failure reaches the connection's mandatory cleanup at the instant it happens (the reader marks the connection faulted, so ADR-011's lifecycle-failure latch
// applies whatever this module does next). It is invisible to this module, so it can neither be contained here nor mistaken for an optional failure.
//
// Import boundary. This file imports only the pure admission and the ID validator. It never imports the reader: the types it needs are structural (`AdmissionRow`).

export type { NativeRecord }
export type LookupRequest =
  | Readonly<{ kind: "ordinary"; sessions: readonly NativeRecord[] }>
  | Readonly<{ kind: "reported-child"; parent: NativeRecord; child: NativeRecord }>
export type LookupState = Readonly<{ state: "slug"; slug: string }> | Readonly<{ state: "mismatch" }>
export type LookupResult = ReadonlyMap<string, LookupState>
/**
 * Prepares, steps and finalizes one of the two fixed statements and returns its rows. Parameters are bound as given: a native creation time is a NUMBER (a safe integer,
 * which the reader's binding check re-verifies), an ID is a string.
 */
export type LookupExec = (sql: string, params: readonly (string | number)[]) => readonly (readonly unknown[])[]
/** What the transaction has read: the IDs the placement rows statement was asked for, the rows it returned, and the `pragma_table_info('session_v2')` rows. */
export type SnapshotView = Readonly<{ ids: readonly string[]; rows: readonly AdmissionRow[]; columns: readonly (readonly unknown[])[] }>
/** What `settle` needs of the reader's own result: whether it is available, and the rows it returned. */
export type SettledPlacement = Readonly<{ available: true; rows: readonly AdmissionRow[] }> | Readonly<{ available: false }>
export type PendingLookup = Readonly<{
  /** The IDs the in-snapshot admission judged available, or `undefined` when it was unavailable (or the snapshot was not the request's, or `conflict`). */
  admitted: ReadonlySet<string> | undefined
  /** The request holds two records of one Session that disagree. Nothing was read, and the reader reports the lookup unavailable rather than absent. */
  conflict: boolean
  /** After the placement connection is closed, with the reader's own result. A refused placement releases nothing. */
  settle(placement: SettledPlacement): LookupResult
}>

/** The two fixed statements (ARS-024 section 8 rule 1). Whitespace is this module's normalization of the specification's multi-line blocks. */
export const LOOKUP_SQL = "SELECT CASE WHEN time_created = ?2 THEN slug END, time_created IS NOT NULL AND time_created <> ?2 FROM session_v2 WHERE id = ?1"
export const CHILD_SQL = "SELECT CASE WHEN c.time_created = ?2 THEN c.slug END, c.time_created IS NOT NULL AND c.time_created <> ?2 FROM session_v2 c WHERE c.id = ?1 AND c.parent_id = ?3 AND c.fork_session_id IS NULL AND EXISTS (SELECT 1 FROM session_v2 p WHERE p.id = ?3 AND p.time_created = ?4)"
/** This module's own complete statement list. The placement allowlist refuses both texts; the reader admits exactly one of them per request kind. */
export const isLookupSql = (sql: string) => sql === LOOKUP_SQL || sql === CHILD_SQL

const SLUG_MAX_UNITS = 256
const ORDINARY_DECLARATIONS: Readonly<Record<string, string>> = Object.freeze({ slug: "TEXT", time_created: "INTEGER" })
const CHILD_DECLARATIONS: Readonly<Record<string, string>> = Object.freeze({ ...ORDINARY_DECLARATIONS, parent_id: "TEXT", fork_session_id: "TEXT" })

const validId = (value: unknown): value is string => {
  try { uid(value); return true } catch { return false }
}
const validCreated = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
/**
 * ARS-024 rule 4: 1-256 UTF-16 units, no U+0000, no lone surrogate and no U+FFFD. SQLite hands ill-formed stored bytes over decoded to U+FFFD, so different stored bytes
 * could arrive as one text; a text that contains U+FFFD is never a slug, whether it was decoded or stored (V34).
 */
const validSlug = (value: unknown): value is string =>
  typeof value === "string" && value.length >= 1 && value.length <= SLUG_MAX_UNITS && !/[\u0000�]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value)

function declares(columns: readonly (readonly unknown[])[], wanted: Readonly<Record<string, string>>): boolean {
  const byName = new Map<unknown, unknown>(columns.map(row => [row[0], row[1]]))
  return Object.entries(wanted).every(([name, type]) => String(byName.get(name)).toUpperCase() === type)
}
const nested = (record: NativeRecord, key: "location" | "time", field: string): unknown => {
  const inner = record[key]
  return typeof inner === "object" && inner !== null ? (inner as Record<string, unknown>)[field] : undefined
}
const createdOf = (record: NativeRecord): unknown => nested(record, "time", "created")
/** The facts one record states about its Session, in a fixed order: project, directory, update time, creation time. */
const observationOf = (record: NativeRecord): readonly unknown[] => [record.projectID, nested(record, "location", "directory"), nested(record, "time", "updated"), createdOf(record)]
const sameIds = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((id, index) => id === right[index])
const sameAdmission = (left: ReadonlySet<string> | undefined, right: ReadonlySet<string> | undefined) =>
  left === undefined || right === undefined ? left === right : left.size === right.size && [...left].every(id => right.has(id))

/** One statement row: `(slug or NULL, mismatch flag)`. `undefined` is absence; `"contradiction"` is a row no primary-key predicate can produce. */
function entryOf(row: unknown): LookupState | undefined | "contradiction" {
  if (!Array.isArray(row) || row.length !== 2) return "contradiction"
  const [slug, flag] = row as [unknown, unknown]
  if (flag === 1) return slug === null ? { state: "mismatch" } : "contradiction" // a mismatching row never carries its slug
  if (flag !== 0) return "contradiction"
  return validSlug(slug) ? { state: "slug", slug } : undefined
}

/**
 * Plans one lookup. `ids` is what the placement read must be asked for: exactly the request's Sessions, once each, in order. `scope` is the owner's project, as
 * `createPlacementCheck` takes it, or `WHOLE_DATABASE` for discovery; the after-close decision of the caller must use the same one (R8).
 */
export function placementLookup(request: LookupRequest, scope: AdmissionScope): Readonly<{ ids: readonly string[]; inSnapshot(view: SnapshotView, exec: LookupExec): PendingLookup }> {
  const records: readonly NativeRecord[] = request.kind === "ordinary" ? request.sessions : [request.child, request.parent]
  const ids = [...new Set(records.flatMap(record => (typeof record.id === "string" ? [record.id] : [])))]

  /** Two records of one Session that state different facts. `!==` is the same comparison the admission applies to its three facts, extended to the creation time. */
  const conflicting = (): boolean => {
    const first = new Map<string, readonly unknown[]>()
    for (const record of records) {
      if (typeof record.id !== "string") continue
      const facts = observationOf(record), known = first.get(record.id)
      if (known === undefined) first.set(record.id, facts)
      else if (facts.some((value, index) => value !== known[index])) return true
    }
    return false
  }

  /** The existing admission over `rows`: the request's records against one snapshot's rows, exactly as the check applies them to the rows the reader returns. */
  const decide = (rows: readonly AdmissionRow[]): ReadonlySet<string> | undefined => {
    if (ids.length > SNAPSHOT_IDS) return undefined // the check would read this in several snapshots; one lookup is one snapshot
    const collected = collectNativeFacts(records)
    if (!collected.ok) return undefined
    if (ids.length === 0) return new Set() // nothing to place needs no snapshot (the reader refuses a read of zero IDs, so none exists)
    const verdict = admitSnapshot(rows, collected.facts, scope)
    return verdict.ok ? verdict.admitted : undefined
  }

  /** The native creation time of each requested ID. A conflict was ruled out before this is used, so each ID has exactly one value. */
  const createdById = (): ReadonlyMap<string, unknown> => {
    const created = new Map<string, unknown>()
    for (const record of records) if (typeof record.id === "string") created.set(record.id, createdOf(record))
    return created
  }

  /**
   * One statement execution: the entry of its single row, `undefined` for absence, or `"failed"`, which makes every result of the read absent (rule 5 and rule 7: an
   * exception from preparing or stepping, two rows from a primary-key predicate, or a row of the wrong shape). Only `exec` is guarded, so a defect in this module is not contained.
   */
  const execute = (exec: LookupExec, sql: string, params: readonly (string | number)[]): LookupState | undefined | "failed" => {
    let rows: readonly (readonly unknown[])[]
    try { rows = exec(sql, params) } catch { return "failed" }
    if (rows.length === 0) return undefined
    if (rows.length > 1) return "failed"
    const entry = entryOf(rows[0])
    return entry === "contradiction" ? "failed" : entry
  }

  /** The statement results for the admitted IDs, or none. */
  const run = (admitted: ReadonlySet<string>, columns: SnapshotView["columns"], exec: LookupExec): LookupResult => {
    const results = new Map<string, LookupState>()
    const created = createdById()
    if (request.kind === "ordinary") {
      if (!declares(columns, ORDINARY_DECLARATIONS)) return new Map()
      for (const id of ids) {
        const at = created.get(id)
        if (!admitted.has(id) || !validId(id) || !validCreated(at)) continue
        const entry = execute(exec, LOOKUP_SQL, [id, at])
        if (entry === "failed") return new Map()
        if (entry) results.set(id, entry)
      }
      return results
    }
    const child = request.child.id, parent = request.parent.id
    if (!validId(child) || !validId(parent) || !admitted.has(child) || !admitted.has(parent) || !declares(columns, CHILD_DECLARATIONS)) return new Map()
    const childAt = created.get(child), parentAt = created.get(parent)
    if (!validCreated(childAt) || !validCreated(parentAt)) return new Map()
    const entry = execute(exec, CHILD_SQL, [child, childAt, parent, parentAt])
    if (entry && entry !== "failed") results.set(child, entry)
    return results
  }

  return {
    ids,
    inSnapshot(view, exec) {
      if (conflicting()) return { admitted: undefined, conflict: true, settle: () => new Map() }
      const admitted = sameIds(view.ids, ids) ? decide(view.rows) : undefined
      const results = admitted ? run(admitted, view.columns, exec) : new Map<string, LookupState>()
      return {
        admitted,
        conflict: false,
        settle(placement) {
          if (!placement.available) return new Map()
          const afterClose = decide(placement.rows)
          if (!sameAdmission(admitted, afterClose)) return new Map() // R8: any difference discards every result of the read
          return new Map(results) // every result is for an ID the snapshot admitted, and the two decisions are the same set
        },
      }
    },
  }
}
