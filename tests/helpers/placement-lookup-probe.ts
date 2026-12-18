// F2 groundwork (Action e3d57090). Contract: ADR-014 at a136c15 (rule 3.1, section 7, "F2 Isolated P1 reader fixture", R1-R8), which supersedes 02ffa95; it folds
// the narrow corrections 13a45bcb (validated native comparison inputs; the ACTUAL existing admission predicate inside the same transaction before any
// optional fingerprint access; guarded child positives need `parent_id` and `fork_session_id`) and b1750ffb / 1cf29c30 (the native `time.created` is BOUND INSIDE
// THE SQL PREDICATE, so a mismatching slug is never projected). TEST-ONLY: nothing here is imported by `src/`, and nothing here is a production interface. Every
// name below is fixture-local. The shared F2 reader contract (result shape, how the shared predicate reaches the reader) is NOT settled; see the handback.
//
// What it does. It wraps the real reader's SQLite seam (`PlacementSqlite`, the injection point `bindPlacementReaderOnHost` already offers). The real,
// unmodified reader performs the whole of ADR-011 sections 3-5 (proof of a live WAL connection, PERSIST_WAL, pragmas, snapshot, placement rows,
// journal-mode check, COMMIT, finalization, `close(true)`, release check). After the placement rows are read and checked, and before the journal-mode
// check, the probe does these things INSIDE that same transaction, in this order:
//   1. In-snapshot admission. It drives the REAL `createPlacementCheck` (src/dashboard-placement.ts, unchanged) with the caller's native records and a stub
//      reader that serves exactly the placement rows this snapshot just returned. No admission rule is re-implemented here: native-record validation, the
//      project / workspace / directory comparison and the "older than native" contradiction all run in that existing code. Nothing optional is touched
//      unless it says the snapshot is available. (Production would move the predicate into one shared pure function; here the existing closure is reused.)
//   2. The declaration check, from the `pragma_table_info('session_v2')` rows the reader already read (no new statement): `slug TEXT`,
//      `time_created INTEGER`, and for the child variant also `parent_id TEXT`, `fork_session_id TEXT` (ARS-023 R3 / H2). Anything else is "no fingerprint".
//   3. The fingerprint statement, run once per ADMITTED supplied ID whose native `time.created` is a valid creation time, binding that native value:
//        SELECT slug FROM session_v2 WHERE id = ? AND time_created = ?
//      A request is EITHER ordinary (this statement, for the supplied IDs) OR child-only: for one (child r, parent X) pair with BOTH admitted independently, only the
//      guarded child statement of section 7 runs and the ordinary statement does not run at all, so no unguarded statement ever projects r's slug:
//        SELECT slug FROM session_v2 WHERE id = ? AND time_created = ? AND parent_id = ? AND fork_session_id IS NULL
//      The creation time is part of the predicate, not a filter after the projection: an incoherent row yields no row, so its slug never leaves SQL.
//      No row means incoherent or gone, and the two are indistinguishable by design.
//   4. After close (back in `probe.read`), the EXISTING after-close decision (`createPlacementCheck` over the reader's returned result) is computed. A
//      fingerprint is released only for an ID that BOTH decisions admitted; any disagreement discards every fingerprint of the call (R8).
// Both statements are prepared and finalized by the probe, never through the reader's own allowlist (which stays unchanged: `isPlacementSql` refuses them,
// and a test pins that).
//
// What the probe models, and what it does not prove. The reader finalizes the statements it prepared itself, so the probe ties its own statements'
// finalization into the reader's accounting: a finalize that throws surfaces as the reader's `finalize` failure from the journal-mode statement's
// finalize (lifecycle-failure, latched). That models what an in-reader statement would get for free; it is NOT evidence that a future production statement
// does. Everything the reader does with the connection afterwards (close, residue, lock rows) is the real reader's.
import { createPlacementCheck } from "../../src/dashboard-placement.js"
import { uid } from "../../src/model.js"
import { PLACEMENT_SQL, type PlacementDatabase, type PlacementReader, type PlacementResult, type PlacementRow, type PlacementSqlite, type PlacementStatement } from "../../src/placement-reader.js"
import type { Fixture, Recorder } from "./placement-wal-fixture.js"

// ---------------------------------------------------------------------------------------------------------------------------------
// Synthetic schema. ARS-023 H2 (arch/dispatch-a-reported-recipient-e3d57090 `cfe81ad`, read at d98c6c18 and a16cfc23, "identical in these columns"):
// `session_v2.slug TEXT NOT NULL`, `time_created INTEGER NOT NULL`, `parent_id TEXT`, `fork_session_id TEXT`. The table is rebuilt with exactly those
// declarations next to the five placement columns. The column ORDER and any other constraint of the real DDL are not reproduced (they are not in the
// repository); the reader and these probes read columns by name.

/** A value for one column: a bound parameter, or a SQL expression written by the test (for values a parameter cannot make: char(0), a huge integer). */
export type LookupValue = string | number | Uint8Array | null | Readonly<{ sql: string }>
export type SessionRow = Readonly<{
  id: string
  project?: string | null
  workspace?: string | null
  directory?: string | null
  updated?: number
  slug?: LookupValue
  time?: LookupValue
  parent?: string | null
  fork?: string | null
}>
export type SessionTable = Readonly<{
  /** Declared type of each added column: the pinned "TEXT" / "INTEGER" by default; "" declares none; `null` omits the column. */
  slug?: string | null
  time?: string | null
  parent?: string | null
  fork?: string | null
  /** `slug` and `time_created` are NOT NULL, as pinned (default true). `false` allows NULL, for the missing-value cases. */
  strict?: boolean
  /** Declared type of `time_updated` (default "INTEGER", the pinned one): a placement-schema fault the rebuild would otherwise overwrite. */
  updated?: string
}>

const PROJECT_ID = "prj_owner", WORK_DIR = "/work/atlas"
export const DEFAULT_ROWS: readonly SessionRow[] = Object.freeze([
  { id: "ses_ok", updated: 100, slug: "brave-otter", time: 1_700_000_000_000 },
  { id: "ses_new", updated: 300, slug: "calm-heron", time: 1_700_000_100_000 },
  { id: "ses_placed", updated: 200, workspace: "wrk_1", slug: "quiet-fox", time: 1_700_000_200_000 },
  { id: "ses_moved", updated: 200, directory: "/work/elsewhere", slug: "red-lynx", time: 1_700_000_300_000 },
  { id: "ses_foreign", updated: 200, project: "prj_other", slug: "gold-owl", time: 1_700_000_400_000 },
])

/**
 * Replaces the fixture's five-column `session_v2` by the pinned-declaration table and seeds it, through the holder connection (the host's writer). The
 * fixture's `migration` table and its WAL holder are untouched, so the reader's proof and snapshot behave exactly as for any other fixture.
 */
export function rebuildSessions(fixture: Fixture, rows: readonly SessionRow[] = DEFAULT_ROWS, table: SessionTable = {}): void {
  const holder = fixture.holder()
  const declared = (given: string | null | undefined, pinned: string) => (given === undefined ? pinned : given)
  const constraint = table.strict !== false ? " NOT NULL" : ""
  const added: readonly (readonly [name: string, type: string | null, constraint: string])[] = [
    ["slug", declared(table.slug, "TEXT"), constraint], ["time_created", declared(table.time, "INTEGER"), constraint],
    ["parent_id", declared(table.parent, "TEXT"), ""], ["fork_session_id", declared(table.fork, "TEXT"), ""],
  ]
  const present = new Set(["id", "project_id", "workspace_id", "directory", "time_updated", ...added.filter(([, type]) => type !== null).map(([name]) => name)])
  const definitions = [
    "id TEXT PRIMARY KEY", "project_id TEXT", "workspace_id TEXT", "directory TEXT", `time_updated ${table.updated ?? "INTEGER"}`,
    ...added.flatMap(([name, type, notNull]) => (type === null ? [] : [[name, type].filter(part => part !== "").join(" ") + notNull])),
  ]
  const insert = (row: SessionRow) => {
    const values: readonly (readonly [string, LookupValue | undefined])[] = [
      ["id", row.id], ["project_id", row.project === undefined ? PROJECT_ID : row.project], ["workspace_id", row.workspace === undefined ? null : row.workspace],
      ["directory", row.directory === undefined ? WORK_DIR : row.directory], ["time_updated", row.updated ?? 100],
      ["slug", row.slug === undefined && constraint ? `slug-${row.id}` : row.slug], ["time_created", row.time === undefined && constraint ? 1_700_000_000_000 : row.time],
      ["parent_id", row.parent], ["fork_session_id", row.fork],
    ]
    const names: string[] = [], placeholders: string[] = [], params: (string | number | Uint8Array | null)[] = []
    for (const [name, value] of values) {
      if (!present.has(name) || value === undefined) continue
      names.push(name)
      if (value !== null && typeof value === "object" && "sql" in value) placeholders.push(value.sql)
      else { placeholders.push("?"); params.push(value) }
    }
    holder.run(`INSERT INTO session_v2 (${names.join(", ")}) VALUES (${placeholders.join(", ")})`, params)
  }
  holder.run("BEGIN IMMEDIATE")
  try {
    holder.run("DROP TABLE session_v2")
    holder.run(`CREATE TABLE session_v2 (${definitions.join(", ")})`)
    for (const row of rows) insert(row)
    holder.run("COMMIT")
  } catch (error) {
    try { holder.run("ROLLBACK") } catch { /* no transaction left to roll back */ }
    throw error
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Statements and validity

export const LOOKUP_MAX_IDS = 50
/** ADR-014 section 1: `slug` is non-empty, at most 256 UTF-16 code units, no U+0000. ARS-024 section 8 rule 4 adds: no lone surrogate. */
export const LOOKUP_SLUG_MAX_UNITS = 256

/**
 * ARS-024 58b3f0b section 8 rule 1, ordinary shape, run once per admitted ID with (id, native.created) as ?1, ?2. The creation time is bound in the
 * predicate: the CASE yields NULL (no slug) unless the stored time equals the native one, and the second column flags a POSITIVE mismatch (stored non-null
 * and different). Whitespace is this fixture's normalization of the spec's multi-line block.
 */
export const LOOKUP_SQL = "SELECT CASE WHEN time_created = ?2 THEN slug END, time_created IS NOT NULL AND time_created <> ?2 FROM session_v2 WHERE id = ?1"
/** Reported-child shape: (child.id, child.native.created, parent.id, parent.native.created) as ?1..?4. The parent's time is bound; the parent's slug is never projected. */
export const CHILD_SQL = "SELECT CASE WHEN c.time_created = ?2 THEN c.slug END, c.time_created IS NOT NULL AND c.time_created <> ?2 FROM session_v2 c WHERE c.id = ?1 AND c.parent_id = ?3 AND c.fork_session_id IS NULL AND EXISTS (SELECT 1 FROM session_v2 p WHERE p.id = ?3 AND p.time_created = ?4)"
const OPTIONAL_SQL: ReadonlySet<string> = new Set([LOOKUP_SQL, CHILD_SQL])
/** The probe's own, separate, complete list of optional statements. */
export const isLookupSql = (sql: string) => OPTIONAL_SQL.has(sql)

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
const boundedText = (value: unknown, max: number): value is string => typeof value === "string" && value.length >= 1 && value.length <= max && !value.includes("\u0000") && !LONE_SURROGATE.test(value)
/** ADR-014 section 1: `id` matches `uid` (`src/model.ts:11-14`, `^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$`). The existing validator, not a copy. */
export const validLookupId = (value: unknown): value is string => {
  try { uid(value); return true } catch { return false }
}
export const validSlug = (value: unknown): value is string => boundedText(value, LOOKUP_SLUG_MAX_UNITS)
export const validTimeCreated = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0

/** Declarations the optional statements rely on (ARS-023 H2 and R3). A missing or different declaration gives no lookup, never a refusal. */
export const FINGERPRINT_DECLARATIONS: Readonly<Record<string, string>> = Object.freeze({ slug: "TEXT", time_created: "INTEGER" })
export const CHILD_DECLARATIONS: Readonly<Record<string, string>> = Object.freeze({ ...FINGERPRINT_DECLARATIONS, parent_id: "TEXT", fork_session_id: "TEXT" })
export function declares(columnRows: readonly (readonly unknown[])[], wanted: Readonly<Record<string, string>>): boolean {
  const byName = new Map<unknown, unknown>(columnRows.map(row => [row[0], row[1]]))
  return Object.entries(wanted).every(([name, type]) => String(byName.get(name)).toUpperCase() === type)
}

/**
 * ARS-024 section 8 `LookupResult`: only two states exist per ID. `slug`: the stored time equals the native one and the slug is valid. `mismatch`: the stored time is
 * non-null and DIFFERS from the native one; it is private (no slug, never in placement, `evidence`, logs or errors). Every other case is ABSENCE, and an absent ID has
 * NO entry: no row, a NULL stored time, a NULL or invalid slug, an invalid ID, an invalid native time, a requested-but-absent or an unread Session. Production does not
 * distinguish them (rule 8), and neither do the entries; only the raw rows and bound calls of this probe can.
 */
export type LookupEntry = Readonly<{ id: string; state: "slug"; slug: string }> | Readonly<{ id: string; state: "mismatch" }>
/** A statement answered with more rows than its primary-key predicate can select, or with a row of the wrong shape. Fixture diagnostic: every result of the read is absent. */
export type LookupContradiction = "row-shape" | "duplicate-row"
export type LookupNone = "not-requested" | "child-only-request" | "admission-unavailable" | "admission-disagreement" | "undeclared" | "statement-error" | "contradiction"
export type LookupObservation =
  /** Placement succeeded and the optional read was coherent: the PRESENT entries (slug or mismatch) of the ADMITTED supplied IDs, in supplied order. Absence has no entry. */
  | Readonly<{ status: "released"; entries: readonly LookupEntry[] }>
  /** Placement succeeded; every lookup result of the read is absent (fixture reason codes; consumers treat them alike). Placement is unaffected. */
  | Readonly<{ status: "none"; reason: LookupNone; contradiction?: LookupContradiction }>
  /** The placement read did not succeed (refused, or a mandatory cleanup failure). Whatever the optional read produced is dropped. */
  | Readonly<{ status: "withheld"; reason: "placement-unavailable" }>
export type ChildReason = LookupNone | "invalid-ids" | "not-admitted" | "parent-not-admitted"
export type ChildObservation =
  | Readonly<{ status: "released"; entries: readonly LookupEntry[] }>
  | Readonly<{ status: "none"; reason: ChildReason; contradiction?: LookupContradiction }>
  | Readonly<{ status: "withheld"; reason: "placement-unavailable" }>

/** The native `time.created` per native Session ID, unvalidated (the plan validates). The existing admission has already refused conflicting duplicates. */
export type NativeCreated = ReadonlyMap<string, unknown>
export const nativeCreatedOf = (records: readonly Record<string, unknown>[]): NativeCreated =>
  new Map(records.flatMap((record): [string, unknown][] => {
    const time = record.time
    return typeof record.id === "string" ? [[record.id, typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined]] : []
  }))

/** One planned execution: a valid ID with a valid native creation time. Everything else is absent and runs no SQL (rule 2). */
export type PlanItem = Readonly<{ id: string; created: number }>
export type LookupPlan = readonly PlanItem[]
/** Narrow input: the ADMITTED IDs, de-duplicated in order, each with its validated native creation time; an invalid ID or creation time is dropped, never bound. */
export const planLookup = (admitted: readonly string[], nativeCreated: NativeCreated): LookupPlan =>
  [...new Set(admitted)].flatMap((id): PlanItem[] => {
    const created = nativeCreated.get(id)
    return validLookupId(id) && validTimeCreated(created) ? [{ id, created }] : []
  })

const contradictionOf = (code: LookupContradiction): { status: "none"; reason: "contradiction"; contradiction: LookupContradiction } => ({ status: "none", reason: "contradiction", contradiction: code })
/** One `(slug-or-NULL, mismatch-flag)` row. A mismatching row never carries a slug, and a coherent row carries no mismatch. */
const entryOf = (id: string, row: unknown): LookupEntry | "absent" | LookupContradiction => {
  if (!Array.isArray(row) || row.length !== 2) return "row-shape"
  const [slug, flag] = row as [unknown, unknown]
  if (flag !== 0 && flag !== 1) return "row-shape"
  if (flag === 1) return slug === null ? { id, state: "mismatch" } : "row-shape"
  return validSlug(slug) ? { id, state: "slug", slug } : "absent"
}
const isContradiction = (value: LookupEntry | "absent" | LookupContradiction): value is LookupContradiction => value === "row-shape" || value === "duplicate-row"

/**
 * Pure interpretation of the ordinary statement, one execution per planned ID: `rowsById` holds each executed ID's rows. A predicate on the primary key selects at
 * most one row, so two rows, or a row of another shape, is a contradiction that makes every result of the read absent.
 */
export function interpretLookup(plan: LookupPlan, rowsById: ReadonlyMap<string, readonly unknown[]>): LookupObservation {
  const entries: LookupEntry[] = []
  for (const item of plan) {
    const rows = rowsById.get(item.id) ?? []
    if (rows.length > 1) return contradictionOf("duplicate-row")
    if (rows.length === 0) continue
    const entry = entryOf(item.id, rows[0])
    if (isContradiction(entry)) return contradictionOf(entry)
    if (entry !== "absent") entries.push(entry)
  }
  return { status: "released", entries }
}

/** Pure interpretation of the reported-child statement for child `id`: none, or exactly one row. */
export function interpretChild(id: string, rows: readonly unknown[]): ChildObservation {
  if (rows.length === 0) return { status: "released", entries: [] }
  if (rows.length > 1) return contradictionOf("duplicate-row")
  const entry = entryOf(id, rows[0])
  if (isContradiction(entry)) return contradictionOf(entry)
  return { status: "released", entries: entry === "absent" ? [] : [entry] }
}

/**
 * R8. The in-snapshot admission (computed inside the transaction) and the after-close placement decision must admit the same IDs. A fingerprint is used only
 * for an ID both decisions admitted; any disagreement discards every fingerprint of the call. `undefined` is a decision of "unavailable".
 */
export function sameAdmission(inSnapshot: ReadonlySet<string> | undefined, afterClose: ReadonlySet<string> | undefined): boolean {
  if (inSnapshot === undefined || afterClose === undefined) return inSnapshot === afterClose
  return inSnapshot.size === afterClose.size && [...inSnapshot].every(id => afterClose.has(id))
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The probe

/** Faults of one optional statement. Applied to the real engine's statement at one point and nowhere else. */
export type StatementFaults = Readonly<Partial<{
  /** Preparing throws (what an absent column does for real; this injects it for a present one). */
  prepare: Error
  /** Running throws. */
  values: Error
  /** Finalizing throws, after the real finalize ran. */
  finalize: Error
  /** Replaces the engine's rows of EVERY execution (an output the engine would not produce in one snapshot). */
  rows: (rows: unknown[][]) => unknown[][]
}>>
export type ArmedLookup = Readonly<{
  /** The native records the EXISTING admission judges (`createPlacementCheck`); the supplied IDs are theirs. Passed as-is, including invalid ones. */
  native: readonly Record<string, unknown>[]
  /** The owner's project, as `createPlacementCheck` takes it. */
  projectID: string
  /**
   * A CHILD-ONLY request (ADR-014 section 7): `id` is the reported child r, `parent` the dispatching Session X. It is a different kind of request from an
   * ordinary fingerprint read and the two never share a read: the ordinary statement is not run for any ID, so r's slug can only ever be projected by the
   * guarded statement (parent, fork filter, native creation time, both admitted). The ordinary observation of such a read is `child-only-request`.
   */
  child?: Readonly<{ id: string; parent: string }>
  fingerprint?: StatementFaults
  childFaults?: StatementFaults
  /**
   * Native facts the AFTER-CLOSE decision is given instead of `native` (default: the same). Production feeds both decisions from one native read; this
   * knob only manufactures a disagreement so R8's discard can be exercised. Never used to prove parity.
   */
  afterCloseNative?: readonly Record<string, unknown>[]
}>

/** Faults of the placement connection itself, applied identically to a read with and without the optional statements (R2). */
export type WorldFaults = Readonly<Partial<{
  open: Error
  fileControl: "nonzero" | "throw" | "flag-zero"
  /** Keyed by the exact placement SQL, `"@rows"` for the placement rows statement. */
  rows: Readonly<Record<string, (rows: unknown[][]) => unknown[][]>>
  valuesThrow: Readonly<Record<string, Error>>
  finalizeThrow: Readonly<Record<string, Error>>
  /** Runs at the top of every `close` call, before anything else: the one hook that fires whatever the close then does (a leak never reaches the engine's close). */
  onClose: () => void
  /**
   * refuse-once: the first close throws before the engine, the reader's recovery close is real. throw-after-close: the engine closes, then it throws.
   * refuse-twice: both closes throw and the connection stays open. leak: the first throws, the recovery "returns normally", the connection stays open.
   * silent-leak: neither throws, the connection stays open.
   */
  close: "refuse-once" | "throw-after-close" | "refuse-twice" | "leak" | "silent-leak"
}>>

export type ProbeRead = Readonly<{ placement: PlacementResult; lookup: LookupObservation; child: ChildObservation }>
export type LookupProbe = Readonly<{
  /** Bind the reader on this (`fixture.bind({ sqlite })`). Wraps the recorder's seam, which wraps the real engine. */
  sqlite: PlacementSqlite
  /** One read. Without `armed` the probe adds nothing: the same wrapped reader, optional statements off. `world` faults apply either way. */
  read(reader: PlacementReader, ids: readonly string[], armed?: ArmedLookup, world?: WorldFaults): ProbeRead
  /** Optional statements prepared / finalized, the bound parameters of every execution, across all reads. */
  stats(): Readonly<{ prepared: number; finalized: number; bound: readonly (readonly unknown[])[]; sql: readonly string[] }>
  /** How many armed reads compared the in-snapshot and after-close decisions (R8). */
  parityChecks(): number
  /** The rows the ENGINE returned for each optional execution, before any fault doctored them: what actually crossed out of SQL. */
  engineRows(): readonly (readonly (readonly unknown[])[])[]
  /** The placement rows the admission predicate was fed in the last armed read, as the reader's own `PlacementRow` shape. */
  lastAdmissionRows(): readonly PlacementRow[] | undefined
  /** R8: the IDs admitted by the in-snapshot decision and by the after-close decision of the last armed read (`undefined`: that decision was unavailable). */
  lastAdmitted(): Readonly<{ inSnapshot: readonly string[] | undefined; afterClose: readonly string[] | undefined }>
  /** Connections a leak fault left open, so the test can close them. */
  releaseLeaked(): number
}>

const registry = new Set<LookupProbe>()
/** Closes anything a probe leaked on purpose. Call from `afterEach`. */
export function disposeAllProbes() { for (const probe of [...registry]) probe.releaseLeaked() }

const sameList = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((value, index) => value === right[index])
const isRowsSql = (sql: string) => sql.startsWith("SELECT id, project_id")
const worldKey = (sql: string) => (isRowsSql(sql) ? "@rows" : sql)

export function createLookupProbe(rec: Recorder, options: { engineVersion?: string } = {}): LookupProbe {
  const stats = { prepared: 0, finalized: 0, bound: [] as unknown[][], sql: [] as string[] }
  const leaked: PlacementDatabase[] = []
  let armed: ArmedLookup | undefined
  let world: WorldFaults = {}
  let observation: LookupObservation | undefined
  let childObservation: ChildObservation | undefined
  let admissionRows: readonly PlacementRow[] | undefined
  let admittedInSnapshot: ReadonlySet<string> | undefined
  let afterCloseAdmitted: ReadonlySet<string> | undefined
  const engineRows: unknown[][][] = []
  let parityChecks = 0

  /**
   * Prepares one optional statement and executes it once per parameter set. Never throws: its failure must not reach the placement result. Returns its finalize
   * failure, which is NOT contained (cleanup is mandatory). `onRows` gets the rows of every execution, in order.
   */
  const runStatement = (db: PlacementDatabase, sql: string, paramSets: readonly (readonly (string | number)[])[], faults: StatementFaults, onRows: (rows: unknown[][][]) => void, onError: () => void): unknown => {
    let statement: PlacementStatement | undefined
    let finalizeFailure: unknown
    try {
      if (faults.prepare) throw faults.prepare
      if (!isLookupSql(sql)) throw new Error("probe: not one of the fixed optional statements")
      statement = db.prepare(sql)
      stats.prepared++
      stats.sql.push(sql)
      const run = statement.values as (...params: (string | number)[]) => unknown[][] // the engine binds numbers; the reader's own type says strings only (a production gap)
      const all: unknown[][][] = []
      for (const params of paramSets) {
        stats.bound.push([...params])
        if (faults.values) throw faults.values
        const rows = run.call(statement, ...params)
        engineRows.push(rows.map(row => [...row]))
        all.push(faults.rows ? faults.rows(rows) : rows)
      }
      onRows(all)
    } catch {
      onError()
    } finally {
      if (statement) {
        try { statement.finalize(); stats.finalized++; if (faults.finalize) throw faults.finalize } catch (error) { finalizeFailure = error }
      }
    }
    return finalizeFailure
  }

  const mapRows = (raw: readonly (readonly unknown[])[]): PlacementRow[] | undefined => {
    const rows: PlacementRow[] = []
    for (const [id, projectID, workspaceType, directory, timeUpdated] of raw) {
      if (typeof id !== "string" || typeof workspaceType !== "string" || (projectID !== null && typeof projectID !== "string") || (directory !== null && typeof directory !== "string") || typeof timeUpdated !== "number") return undefined
      rows.push({ id, projectID: projectID as string | null, workspaceType, directory: directory as string | null, timeUpdated })
    }
    return rows
  }

  /**
   * The EXISTING admission (`createPlacementCheck`) over `result` for `native`. `result` is served once, for exactly the IDs it was read for; any other ask
   * is an unavailable source (fail closed). In-snapshot it is the rows this transaction just read; after close it is the reader's returned result.
   */
  const decide = (arm: ArmedLookup, native: readonly Record<string, unknown>[], asked: readonly string[], result: PlacementResult): ReadonlySet<string> | undefined => {
    let served = false
    const stub: PlacementReader = {
      engine: { sqliteVersion: "stub" },
      read: ids => {
        if (served || !sameList(ids, asked)) return { available: false, reason: "invalid-ids", latched: false, evidence: {} }
        served = true
        return result
      },
      dispose: () => {},
      state: () => "ready",
    }
    const verdict = createPlacementCheck({ reader: () => stub, projectID: arm.projectID, report: () => {} })(native)
    return verdict.available ? verdict.admitted : undefined
  }

  /** Step 1: the admission inside this transaction, over this snapshot's rows. */
  const admit = (arm: ArmedLookup, asked: readonly string[], raw: readonly (readonly unknown[])[]): ReadonlySet<string> | undefined => {
    const rows = mapRows(raw)
    admissionRows = rows
    if (!rows) return undefined
    return decide(arm, arm.native, asked, { available: true, rows, evidence: {} })
  }

  const runOptional = (db: PlacementDatabase, asked: readonly string[], raw: readonly (readonly unknown[])[], columns: readonly (readonly unknown[])[]): unknown => {
    if (!armed) return undefined
    const arm = armed
    const failures: unknown[] = []
    const admitted = admit(arm, asked, raw)
    admittedInSnapshot = admitted
    if (!admitted) {
      observation = { status: "none", reason: "admission-unavailable" }
      childObservation = arm.child ? { status: "none", reason: "admission-unavailable" } : { status: "none", reason: "not-requested" }
      return undefined
    }
    const created = nativeCreatedOf(arm.native)
    // Ordinary statement: ADMITTED supplied IDs only, in supplied order, each bound with its own validated native creation time. Never in a reported-child request:
    // the ordinary statement has no parent or fork guard, so it must not project the reported child's slug (or anyone else's) there.
    if (arm.child) observation = { status: "none", reason: "child-only-request" }
    else if (!declares(columns, FINGERPRINT_DECLARATIONS)) observation = { status: "none", reason: "undeclared" }
    else {
      const plan = planLookup(asked.filter(id => admitted.has(id)), created)
      if (plan.length === 0) observation = { status: "released", entries: [] }
      else {
        const failure = runStatement(db, LOOKUP_SQL, plan.map(item => [item.id, item.created]), arm.fingerprint ?? {}, all => {
          observation = interpretLookup(plan, new Map(plan.map((item, index) => [item.id, all[index]!])))
        }, () => { observation = { status: "none", reason: "statement-error" } })
        if (failure !== undefined) failures.push(failure)
      }
    }
    // Reported-child statement: r AND the dispatching Session X must each be admitted, independently, in this same snapshot; BOTH native creation times are bound
    // (the parent's time in the EXISTS, never projecting the parent's slug). An invalid ID is no request at all; an invalid native time is absence and runs nothing.
    if (!arm.child) childObservation = { status: "none", reason: "not-requested" }
    else if (!validLookupId(arm.child.id) || !validLookupId(arm.child.parent)) childObservation = { status: "none", reason: "invalid-ids" }
    else if (!admitted.has(arm.child.id)) childObservation = { status: "none", reason: "not-admitted" }
    else if (!admitted.has(arm.child.parent)) childObservation = { status: "none", reason: "parent-not-admitted" }
    else if (!declares(columns, CHILD_DECLARATIONS)) childObservation = { status: "none", reason: "undeclared" }
    else {
      const id = arm.child.id, parent = arm.child.parent, childTime = created.get(id), parentTime = created.get(parent)
      if (!validTimeCreated(childTime) || !validTimeCreated(parentTime)) childObservation = { status: "released", entries: [] }
      else {
        const failure = runStatement(db, CHILD_SQL, [[id, childTime, parent, parentTime]], arm.childFaults ?? {}, all => { childObservation = interpretChild(id, all[0]!) }, () => { childObservation = { status: "none", reason: "statement-error" } })
        if (failure !== undefined) failures.push(failure)
      }
    }
    return failures[0]
  }

  const sqlite: PlacementSqlite = {
    persistWalOp: rec.sqlite.persistWalOp,
    openMemory: () => {
      const memory = rec.sqlite.openMemory()
      if (options.engineVersion === undefined) return memory
      return { ...memory, prepare: (sql: string) => { const statement = memory.prepare(sql); return { values: (...params: string[]) => (sql === PLACEMENT_SQL.engineVersion ? [[options.engineVersion]] : statement.values(...params)), finalize: () => statement.finalize() } } }
    },
    openReadOnly: path => {
      if (world.open) throw world.open
      const db = rec.sqlite.openReadOnly(path)
      let asked: readonly string[] = [], rows: readonly (readonly unknown[])[] = [], columns: readonly (readonly unknown[])[] = [], deferredFinalize: unknown, closes = 0, fileControls = 0
      return {
        prepare(sql: string): PlacementStatement {
          const optionalHere = sql === PLACEMENT_SQL.journalMode
          if (optionalHere) deferredFinalize = runOptional(db, asked, rows, columns)
          const statement = db.prepare(sql)
          const key = worldKey(sql)
          return {
            values: (...params: string[]) => {
              const thrown = world.valuesThrow?.[key]
              if (thrown) throw thrown
              let result = statement.values(...params)
              const doctor = world.rows?.[key]
              if (doctor) result = doctor(result)
              if (isRowsSql(sql)) { asked = params; rows = result }
              if (sql === PLACEMENT_SQL.sessionColumns) columns = result
              return result
            },
            finalize: () => {
              statement.finalize()
              const thrown = world.finalizeThrow?.[key]
              if (thrown) throw thrown
              if (optionalHere && deferredFinalize !== undefined) { const failure = deferredFinalize; deferredFinalize = undefined; throw failure }
            },
          }
        },
        fileControl: (op: number, arg: Int32Array) => {
          fileControls++
          if (world.fileControl === "throw") throw new Error("injected: fileControl throws")
          if (world.fileControl === "nonzero") return 1
          const status = db.fileControl(op, arg)
          if (world.fileControl === "flag-zero" && fileControls === 2) arg[0] = 0
          return status
        },
        close: (throwOnError: boolean) => {
          closes++
          world.onClose?.()
          const mode = world.close
          if (mode === "refuse-once" && closes === 1) throw new Error("injected: the first close is refused before it reaches the engine")
          if (mode === "refuse-twice" || mode === "leak" || mode === "silent-leak") {
            if (closes === 1) leaked.push(db)
            if (mode === "silent-leak" || (mode === "leak" && closes > 1)) return // the connection stays open and nothing says so
            throw new Error("injected: close refused")
          }
          if (mode === "throw-after-close" && closes === 1) { db.close(throwOnError); throw new Error("injected: close throws after the engine closed") }
          db.close(throwOnError)
        },
      }
    },
  }

  const probe: LookupProbe = {
    sqlite,
    read(reader, ids, arm, faults) {
      armed = arm
      world = faults ?? {}
      observation = undefined
      childObservation = undefined
      admissionRows = undefined
      admittedInSnapshot = undefined
      afterCloseAdmitted = undefined
      let placement: PlacementResult
      try { placement = reader.read(ids) } finally { armed = undefined; world = {} }
      const withheld = { status: "withheld", reason: "placement-unavailable" } as const
      let lookup = observation as LookupObservation | undefined
      let child = childObservation as ChildObservation | undefined
      if (arm && placement.available) {
        // R8. The existing after-close decision, over what the reader returned; both decisions must admit the same IDs or nothing is used.
        afterCloseAdmitted = decide(arm, arm.afterCloseNative ?? arm.native, ids, placement)
        parityChecks++
        // With one native read feeding both decisions (the production shape) a difference is a defect of the fixture or of the reader's rows, never an outcome:
        // fail the test that caused it, on whatever fixture it is. Only a manufactured disagreement (`afterCloseNative`) may differ.
        if (!arm.afterCloseNative && !sameAdmission(admittedInSnapshot, afterCloseAdmitted)) throw new Error(`R8 violated: in-snapshot ${JSON.stringify(admittedInSnapshot && [...admittedInSnapshot])} vs after-close ${JSON.stringify(afterCloseAdmitted && [...afterCloseAdmitted])}`)
        if (!sameAdmission(admittedInSnapshot, afterCloseAdmitted)) {
          lookup = { status: "none", reason: "admission-disagreement" }
          child = arm.child ? { status: "none", reason: "admission-disagreement" } : { status: "none", reason: "not-requested" }
        }
      }
      return {
        placement,
        lookup: !placement.available ? withheld : lookup ?? { status: "none", reason: "not-requested" },
        child: !placement.available ? withheld : child ?? { status: "none", reason: "not-requested" },
      }
    },
    stats: () => ({ prepared: stats.prepared, finalized: stats.finalized, bound: stats.bound.map(params => [...params]), sql: [...stats.sql] }),
    parityChecks: () => parityChecks,
    engineRows: () => engineRows.map(rows => rows.map(row => [...row])),
    lastAdmitted: () => ({ inSnapshot: admittedInSnapshot && [...admittedInSnapshot], afterClose: afterCloseAdmitted && [...afterCloseAdmitted] }),
    lastAdmissionRows: () => admissionRows,
    releaseLeaked() {
      let closed = 0
      for (const db of leaked.splice(0)) { try { db.close(true); closed++ } catch { /* already gone */ } }
      return closed
    },
  }
  registry.add(probe)
  return probe
}
