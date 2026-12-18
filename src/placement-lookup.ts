import { createPlacementCheck } from "./dashboard-placement.js"
import { uid } from "./model.js"

// F2 optional lookup (ARS-024 at 1f0af5e section 8, "F2 production lookup interface"; V28, V34, V35; ADR-014 R1-R8). UNCONNECTED: no production module imports
// this file, and nothing here is reachable from the plugin, a route, capture or the placement reader (a test pins both). It is the unit that a later slice runs
// INSIDE the placement reader's snapshot transaction, after the placement rows and before the journal-mode check; until that slice exists it is exercised only by
// the qualification composition in `tests/helpers/placement-lookup-probe.ts` over test-owned synthetic WAL fixtures.
//
// What it decides, in this order, and nothing else:
//   1. Admission. The snapshot's own rows are judged by `createPlacementCheck` ITSELF (whole-snapshot contradictions, then the per-row predicate). There is no second
//      copy of that predicate here: the in-snapshot decision and the after-close decision are two calls of the one production function, so R8 parity is a comparison of
//      the same rule over the rows seen inside the transaction and the rows the reader returned. Nothing optional is touched unless that verdict is available.
//   2. Input validity, per ID: a Session ID that is a `uid`, a native `time.created` that is a safe non-negative integer, and the column declarations the statements
//      rely on. Anything else is ABSENCE for that ID (or for the child request): no statement, no entry, no refusal.
//   3. One statement kind per request, never both: `ordinary` runs LOOKUP_SQL once per admitted ID; `reported-child` runs only CHILD_SQL, once, and only when the child
//      AND its parent are admitted in the same snapshot. The native creation time is bound IN the predicate, so a slug is never projected for an incoherent row, and
//      the parent's slug is never projected at all.
//   4. After close (`settle`): results are kept only for IDs both decisions admitted; if the two admitted sets differ at all, every result of the read is discarded.
//
// Results. `LookupResult` has an entry per ID that is `slug` (stored creation time equals the native one and the slug is valid) or `mismatch` (stored time non-null and
// different; PRIVATE: no slug, never in placement, evidence, logs or errors). Every other case is absence and has NO entry: no row, a NULL stored time, a NULL or invalid
// slug, an invalid ID or native time, a missing declaration, a requested-but-absent Session and an unread one, and, for the child shape, a row that is not the parent's
// non-fork child or a parent whose own stored time differs (V35). Production does not tell absences apart (rule 8), so this module does not report why.
//
// Failures. An exception thrown by `exec` (prepare or step) is contained: every result of the read is absent and the placement answer is untouched. A row of the wrong
// shape, or two rows from a primary-key predicate, is the same whole-read absence. FINALIZING is not this module's: `exec` owns the statement and its finalization, and a
// finalize failure must reach the connection's mandatory cleanup (the reader marks the connection faulted, so ADR-011's lifecycle-failure latch applies). It is invisible to
// this module, so it can neither be contained here nor mistaken for an optional failure.
//
// Import boundary. `placement-reader` may be imported only by `dashboard-placement` and the qualification seam (a test enforces it), so the types below are derived from
// `createPlacementCheck`'s own parameter instead of imported.
type PlacementSource = NonNullable<ReturnType<Parameters<typeof createPlacementCheck>[0]["reader"]>>
type Placement = ReturnType<PlacementSource["read"]>
type PlacementRows = Extract<Placement, { available: true }>["rows"]

/** The native Session record, as `PlacementCheck` takes it: `id`, `projectID`, `location.directory`, `time.updated` and, for the lookup, `time.created`. ARS-024's `AdmittedInput`. */
export type NativeRecord = Readonly<Record<string, unknown>>
export type LookupRequest =
  | Readonly<{ kind: "ordinary"; sessions: readonly NativeRecord[] }>
  | Readonly<{ kind: "reported-child"; parent: NativeRecord; child: NativeRecord }>
export type LookupState = Readonly<{ state: "slug"; slug: string }> | Readonly<{ state: "mismatch" }>
export type LookupResult = ReadonlyMap<string, LookupState>
/**
 * Prepares, steps and finalizes one of the two fixed statements and returns its rows. Parameters are bound as given: a native creation time is a NUMBER, an ID is a string
 * (the placement reader's own seam binds strings only; widening it is part of connecting this module).
 */
export type LookupExec = (sql: string, params: readonly (string | number)[]) => readonly (readonly unknown[])[]
/** What the transaction has read: the IDs the placement rows statement was asked for, the rows it returned, and the `pragma_table_info('session_v2')` rows. */
export type SnapshotView = Readonly<{ ids: readonly string[]; rows: PlacementRows; columns: readonly (readonly unknown[])[] }>
export type PendingLookup = Readonly<{
  /** The IDs the in-snapshot admission judged available, or `undefined` when it was unavailable (or the snapshot was not the request's). */
  admitted: ReadonlySet<string> | undefined
  /** After the placement connection is closed, with the reader's own result. A refused placement releases nothing. */
  settle(placement: Placement): LookupResult
}>

/** The two fixed statements (ARS-024 section 8 rule 1). Whitespace is this module's normalization of the specification's multi-line blocks. */
export const LOOKUP_SQL = "SELECT CASE WHEN time_created = ?2 THEN slug END, time_created IS NOT NULL AND time_created <> ?2 FROM session_v2 WHERE id = ?1"
export const CHILD_SQL = "SELECT CASE WHEN c.time_created = ?2 THEN c.slug END, c.time_created IS NOT NULL AND c.time_created <> ?2 FROM session_v2 c WHERE c.id = ?1 AND c.parent_id = ?3 AND c.fork_session_id IS NULL AND EXISTS (SELECT 1 FROM session_v2 p WHERE p.id = ?3 AND p.time_created = ?4)"
/** This module's own complete statement list. The placement reader's allowlist refuses both texts and stays unchanged. */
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
  typeof value === "string" && value.length >= 1 && value.length <= SLUG_MAX_UNITS && !/[\u0000\uFFFD]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value)

function declares(columns: readonly (readonly unknown[])[], wanted: Readonly<Record<string, string>>): boolean {
  const byName = new Map<unknown, unknown>(columns.map(row => [row[0], row[1]]))
  return Object.entries(wanted).every(([name, type]) => String(byName.get(name)).toUpperCase() === type)
}
const createdOf = (record: NativeRecord): unknown => {
  const time = record.time
  return typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined
}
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
 * Plans one lookup. `ids` is what the placement read must be asked for: exactly the request's Sessions, once each, in order. `projectID` is the owner's project, as
 * `createPlacementCheck` takes it.
 */
export function placementLookup(request: LookupRequest, projectID: string): Readonly<{ ids: readonly string[]; inSnapshot(view: SnapshotView, exec: LookupExec): PendingLookup }> {
  const records: readonly NativeRecord[] = request.kind === "ordinary" ? request.sessions : [request.child, request.parent]
  const ids = [...new Set(records.flatMap(record => (typeof record.id === "string" ? [record.id] : [])))]

  /** The existing admission over `placement`, which it is served once, for exactly `ids`; any other ask is an unavailable source. Fixed report codes go nowhere here. */
  const decide = (placement: Placement): ReadonlySet<string> | undefined => {
    let served = false
    const source: PlacementSource = {
      engine: {},
      read: asked => {
        if (served || !sameIds(asked, ids)) return { available: false, reason: "invalid-ids", latched: false, evidence: {} }
        served = true
        return placement
      },
      dispose: () => {},
      state: () => "ready",
    }
    const verdict = createPlacementCheck({ reader: () => source, projectID, report: () => {} })(records)
    return verdict.available ? verdict.admitted : undefined
  }

  /** The native creation time of each requested ID. Two records of one ID that disagree leave no single value to bind, so that ID has none. */
  const createdById = (): ReadonlyMap<string, unknown> => {
    const created = new Map<string, unknown>(), conflicting = new Set<string>()
    for (const record of records) {
      if (typeof record.id !== "string") continue
      const value = createdOf(record)
      if (created.has(record.id) && created.get(record.id) !== value) conflicting.add(record.id)
      created.set(record.id, value)
    }
    for (const id of conflicting) created.set(id, undefined)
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
      const admitted = sameIds(view.ids, ids) ? decide({ available: true, rows: view.rows, evidence: {} }) : undefined
      const results = admitted ? run(admitted, view.columns, exec) : new Map<string, LookupState>()
      return {
        admitted,
        settle(placement) {
          if (!placement.available) return new Map()
          const afterClose = decide(placement)
          if (!sameAdmission(admitted, afterClose)) return new Map() // R8: any difference discards every result of the read
          return new Map(results) // every result is for an ID the snapshot admitted, and the two decisions are the same set
        },
      }
    },
  }
}
