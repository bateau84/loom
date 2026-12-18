// F2 groundwork (Action e3d57090). Contract: ADR-014 at 02ffa95 ("F2 Isolated P1 reader fixture", R1-R7) and the mandatory narrow correction 13a45bcb
// (validated native comparison inputs; the ACTUAL existing admission predicate inside the same transaction before any optional fingerprint access;
// guarded child positives need `parent_id` and `fork_session_id` as well as `slug` and `time_created`; every latch preserved; no optional-data effect on
// placement). TEST-ONLY: nothing here is imported by `src/`, and nothing here is a production interface. Every name below is fixture-local. The shared F2
// reader contract (result shape, how admission reaches the reader, statement text) is NOT settled; see the handback for the exact gaps.
//
// What it does. It wraps the real reader's SQLite seam (`PlacementSqlite`, the injection point `bindPlacementReaderOnHost` already offers). The real,
// unmodified reader performs the whole of ADR-011 sections 3-5 (proof of a live WAL connection, PERSIST_WAL, pragmas, snapshot, placement rows,
// journal-mode check, COMMIT, finalization, `close(true)`, release check). After the placement rows are read and checked, and before the journal-mode
// check, the probe does these things INSIDE that same transaction, in this order:
//   1. Admission. It drives the REAL `createPlacementCheck` (src/dashboard-placement.ts, unchanged) with the caller's native records and a stub reader
//      that serves exactly the placement rows this snapshot just returned. No admission rule is re-implemented here: native-record validation, the
//      project / workspace / directory comparison and the "older than native" contradiction all run in that existing code. Nothing optional is touched
//      unless it says the snapshot is available.
//   2. The declaration check, from the `pragma_table_info('session_v2')` rows the reader already read (no new statement): `slug TEXT`,
//      `time_created INTEGER`, and for the child variant also `parent_id TEXT`, `fork_session_id TEXT` (ARS-023 R3 / H2). Anything else is "no fingerprint".
//   3. The fingerprint statement, for the ADMITTED supplied IDs only:
//        SELECT id, slug, time_created FROM session_v2 WHERE id IN (?, ...)                                   -- 1 to 50 IDs
//      and, for one (child, parent) pair, the guarded child variant:
//        SELECT slug, time_created FROM session_v2 WHERE id = ? AND parent_id = ? AND fork_session_id IS NULL
//      The child text adds `fork_session_id IS NULL`, which ADR-014 section 7 does not spell out (it relies on "a fork has parent_id null"); ARS-023 B4
//      uses both conditions. A stricter statement can only return fewer rows. The exact text is a fixture choice and is reported as a gap.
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
/** ADR-014 section 1: `slug` is non-empty, at most 256 UTF-16 code units, no U+0000. */
export const LOOKUP_SLUG_MAX_UNITS = 256

export function lookupSql(count: number): string {
  if (!Number.isInteger(count) || count < 1 || count > LOOKUP_MAX_IDS) throw new RangeError("the lookup takes 1 to 50 IDs")
  return `SELECT id, slug, time_created FROM session_v2 WHERE id IN (${Array.from({ length: count }, () => "?").join(", ")})`
}
export const CHILD_SQL = "SELECT slug, time_created FROM session_v2 WHERE id = ? AND parent_id = ? AND fork_session_id IS NULL"
const LOOKUP_SQL: ReadonlySet<string> = new Set([CHILD_SQL, ...Array.from({ length: LOOKUP_MAX_IDS }, (_, index) => lookupSql(index + 1))])
/** The probe's own, separate, complete list of optional statements: the fingerprint statement per ID count, and the one guarded child statement. */
export const isLookupSql = (sql: string) => LOOKUP_SQL.has(sql)

const boundedText = (value: unknown, max: number): value is string => typeof value === "string" && value.length >= 1 && value.length <= max && !value.includes("\u0000")
/** ADR-014 section 1: `id` matches `uid` (`src/model.ts:11-14`, `^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$`). The existing validator, not a copy. */
export const validLookupId = (value: unknown): value is string => {
  try { uid(value); return true } catch { return false }
}
export const validSlug = (value: unknown): value is string => boundedText(value, LOOKUP_SLUG_MAX_UNITS)
export const validTimeCreated = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0

/** Declarations the optional statements rely on (ARS-023 H2 and R3). A missing or different declaration gives no fingerprint, never a refusal. */
export const FINGERPRINT_DECLARATIONS: Readonly<Record<string, string>> = Object.freeze({ slug: "TEXT", time_created: "INTEGER" })
export const CHILD_DECLARATIONS: Readonly<Record<string, string>> = Object.freeze({ ...FINGERPRINT_DECLARATIONS, parent_id: "TEXT", fork_session_id: "TEXT" })
export function declares(columnRows: readonly (readonly unknown[])[], wanted: Readonly<Record<string, string>>): boolean {
  const byName = new Map<unknown, unknown>(columnRows.map(row => [row[0], row[1]]))
  return Object.entries(wanted).every(([name, type]) => String(byName.get(name)).toUpperCase() === type)
}

/**
 * Why an ID has no input. Fixed codes only: a value, a message or a path never appears in an observation. `time_created` is judged FIRST (valid, then equal to
 * the validated native `time.created` of the same Session), and only a coherent time lets the slug be projected at all; so when both fields are faulty the
 * time code is the one reported (a deliberate, tested order). A slug that fails its own check, or follows an incoherent time, is never released.
 */
export type LookupAbsent = "id-invalid" | "no-row" | "time-null" | "time-invalid" | "native-time-invalid" | "time-incoherent" | "slug-null" | "slug-invalid"
export type LookupInputs = Readonly<{ slug: string; timeCreated: number }>
export type LookupEntry = Readonly<{ id: string; inputs: LookupInputs }> | Readonly<{ id: string; absent: LookupAbsent }>
/** The lookup rows disagree with what was asked or with the placement rows of the same snapshot. */
export type LookupContradiction = "row-shape" | "unrequested-row" | "duplicate-row" | "presence-disagreement"
export type LookupNone = "not-requested" | "admission-unavailable" | "undeclared" | "statement-error" | "contradiction"
export type LookupObservation =
  /** Placement succeeded and the optional read was coherent: one entry per ADMITTED supplied ID, in supplied order. Others get no entry at all. */
  | Readonly<{ status: "released"; entries: readonly LookupEntry[] }>
  /** Placement succeeded; the optional read produced nothing (placement is unaffected). */
  | Readonly<{ status: "none"; reason: LookupNone; contradiction?: LookupContradiction }>
  /** The placement read did not succeed (refused, or a mandatory cleanup failure). Whatever the optional read produced is dropped. */
  | Readonly<{ status: "withheld"; reason: "placement-unavailable" }>
export type ChildReason = LookupNone | "invalid-ids" | "not-admitted" | "parent-not-admitted"
export type ChildObservation =
  | Readonly<{ status: "released"; entry: LookupEntry }>
  | Readonly<{ status: "none"; reason: ChildReason; contradiction?: LookupContradiction }>
  | Readonly<{ status: "withheld"; reason: "placement-unavailable" }>

/** `nativeCreated` is the validated local native fact (`time.created` of the Session's native record). Coherence is judged before the slug is looked at. */
const classify = (id: string, slug: unknown, created: unknown, nativeCreated: unknown): LookupEntry => {
  if (created === null) return { id, absent: "time-null" }
  if (!validTimeCreated(created)) return { id, absent: "time-invalid" }
  if (!validTimeCreated(nativeCreated)) return { id, absent: "native-time-invalid" }
  if (created !== nativeCreated) return { id, absent: "time-incoherent" }
  if (slug === null) return { id, absent: "slug-null" }
  if (!validSlug(slug)) return { id, absent: "slug-invalid" }
  return { id, inputs: { slug, timeCreated: created } }
}
/** The native `time.created` per native Session ID, unvalidated (classify validates). The existing admission has already refused conflicting duplicates. */
export type NativeCreated = ReadonlyMap<string, unknown>
export const nativeCreatedOf = (records: readonly Record<string, unknown>[]): NativeCreated =>
  new Map(records.flatMap((record): [string, unknown][] => {
    const time = record.time
    return typeof record.id === "string" ? [[record.id, typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined]] : []
  }))

export type LookupPlan = Readonly<{ bind: readonly string[]; unique: readonly string[] }>
/** Narrow input: the ADMITTED IDs, de-duplicated in order. An ID that is not a valid lookup ID is never bound; it keeps its place with `id-invalid`. */
export const planLookup = (admitted: readonly string[]): LookupPlan => {
  const unique = [...new Set(admitted)]
  return { bind: unique.filter(validLookupId), unique }
}

/**
 * Pure interpretation of the fingerprint statement's rows. `placementPresent` is the set of IDs the placement rows statement returned in the SAME
 * snapshot, so the two statements must agree on which of the looked-up IDs exist; a disagreement is a contradiction and releases nothing at all.
 */
export function interpretLookup(plan: LookupPlan, placementPresent: ReadonlySet<string>, rows: readonly unknown[], nativeCreated: NativeCreated = new Map()): LookupObservation {
  const contradiction = (code: LookupContradiction): LookupObservation => ({ status: "none", reason: "contradiction", contradiction: code })
  const requested = new Set(plan.bind)
  const found = new Map<string, readonly unknown[]>()
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 3) return contradiction("row-shape")
    const id: unknown = row[0]
    if (typeof id !== "string" || !requested.has(id)) return contradiction("unrequested-row")
    if (found.has(id)) return contradiction("duplicate-row")
    found.set(id, row)
  }
  for (const id of plan.bind) if (found.has(id) !== placementPresent.has(id)) return contradiction("presence-disagreement")
  const entries = plan.unique.map((id): LookupEntry => {
    if (!validLookupId(id)) return { id, absent: "id-invalid" }
    const row = found.get(id)
    return row ? classify(id, row[1], row[2], nativeCreated.get(id)) : { id, absent: "no-row" }
  })
  return { status: "released", entries }
}

/** Pure interpretation of the child statement's rows: none, or exactly one `(slug, time_created)` row. */
export function interpretChild(id: string, rows: readonly unknown[], nativeCreated: NativeCreated = new Map()): ChildObservation {
  if (rows.length === 0) return { status: "released", entry: { id, absent: "no-row" } }
  if (rows.length > 1) return { status: "none", reason: "contradiction", contradiction: "duplicate-row" }
  const row = rows[0]
  if (!Array.isArray(row) || row.length !== 2) return { status: "none", reason: "contradiction", contradiction: "row-shape" }
  return { status: "released", entry: classify(id, row[0], row[1], nativeCreated.get(id)) }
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
  /** Replaces the engine's rows (an output the engine would not produce in one snapshot). */
  rows: (rows: unknown[][]) => unknown[][]
}>>
export type ArmedLookup = Readonly<{
  /** The native records the EXISTING admission judges (`createPlacementCheck`); the supplied IDs are theirs. Passed as-is, including invalid ones. */
  native: readonly Record<string, unknown>[]
  /** The owner's project, as `createPlacementCheck` takes it. */
  projectID: string
  /** The guarded child variant for one pair: `id` is the reported child r, `parent` the dispatching Session X. */
  child?: Readonly<{ id: string; parent: string }>
  fingerprint?: StatementFaults
  childFaults?: StatementFaults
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
  /** Optional statements prepared / finalized, their bound parameters, across all reads. */
  stats(): Readonly<{ prepared: number; finalized: number; bound: readonly (readonly unknown[])[]; sql: readonly string[] }>
  /** The placement rows the admission predicate was fed in the last armed read, as the reader's own `PlacementRow` shape. */
  lastAdmissionRows(): readonly PlacementRow[] | undefined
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

  /** Runs one optional statement. Never throws: its failure must not reach the placement result. Returns its finalize failure, which is NOT contained (cleanup is mandatory). */
  const runStatement = (db: PlacementDatabase, sql: string, params: readonly string[], faults: StatementFaults, onRows: (rows: unknown[][]) => void, onError: () => void): unknown => {
    let statement: PlacementStatement | undefined
    let finalizeFailure: unknown
    try {
      if (faults.prepare) throw faults.prepare
      if (!isLookupSql(sql)) throw new Error("probe: not one of the fixed optional statements")
      statement = db.prepare(sql)
      stats.prepared++
      stats.sql.push(sql)
      stats.bound.push([...params])
      if (faults.values) throw faults.values
      const rows = statement.values(...params)
      onRows(faults.rows ? faults.rows(rows) : rows)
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

  /** Step 1: the EXISTING admission over this snapshot's rows, called in this transaction. */
  const admit = (arm: ArmedLookup, asked: readonly string[], raw: readonly (readonly unknown[])[]): ReadonlySet<string> | undefined => {
    const rows = mapRows(raw)
    admissionRows = rows
    if (!rows) return undefined
    let served = false
    const stub: PlacementReader = {
      engine: { sqliteVersion: "stub" },
      // Serves ONLY the snapshot just read, once, for exactly the IDs it was read for; any other ask is an unavailable source (fail closed).
      read: ids => {
        if (served || !sameList(ids, asked)) return { available: false, reason: "invalid-ids", latched: false, evidence: {} }
        served = true
        return { available: true, rows, evidence: {} }
      },
      dispose: () => {},
      state: () => "ready",
    }
    const verdict = createPlacementCheck({ reader: () => stub, projectID: arm.projectID, report: () => {} })(arm.native)
    return verdict.available ? verdict.admitted : undefined
  }

  const runOptional = (db: PlacementDatabase, asked: readonly string[], raw: readonly (readonly unknown[])[], columns: readonly (readonly unknown[])[]): unknown => {
    if (!armed) return undefined
    const arm = armed
    const failures: unknown[] = []
    const admitted = admit(arm, asked, raw)
    if (!admitted) {
      observation = { status: "none", reason: "admission-unavailable" }
      childObservation = arm.child ? { status: "none", reason: "admission-unavailable" } : { status: "none", reason: "not-requested" }
      return undefined
    }
    const present = new Set(raw.map(row => row[0] as string))
    const created = nativeCreatedOf(arm.native)
    // Fingerprint statement: ADMITTED supplied IDs only, in supplied order.
    const order = asked.filter(id => admitted.has(id))
    if (!declares(columns, FINGERPRINT_DECLARATIONS)) observation = { status: "none", reason: "undeclared" }
    else {
      const plan = planLookup(order)
      if (plan.bind.length === 0) observation = { status: "released", entries: plan.unique.map(id => ({ id, absent: "id-invalid" as const })) }
      else {
        const failure = runStatement(db, lookupSql(plan.bind.length), plan.bind, arm.fingerprint ?? {}, rows => { observation = interpretLookup(plan, present, rows, created) }, () => { observation = { status: "none", reason: "statement-error" } })
        if (failure !== undefined) failures.push(failure)
      }
    }
    // Guarded child variant: r AND the dispatching Session X must each be admitted, independently, in this same snapshot.
    if (!arm.child) childObservation = { status: "none", reason: "not-requested" }
    else if (!validLookupId(arm.child.id) || !validLookupId(arm.child.parent)) childObservation = { status: "none", reason: "invalid-ids" }
    else if (!admitted.has(arm.child.id)) childObservation = { status: "none", reason: "not-admitted" }
    else if (!admitted.has(arm.child.parent)) childObservation = { status: "none", reason: "parent-not-admitted" }
    else if (!declares(columns, CHILD_DECLARATIONS)) childObservation = { status: "none", reason: "undeclared" }
    else {
      const id = arm.child.id
      const failure = runStatement(db, CHILD_SQL, [id, arm.child.parent], arm.childFaults ?? {}, rows => { childObservation = interpretChild(id, rows, created) }, () => { childObservation = { status: "none", reason: "statement-error" } })
      if (failure !== undefined) failures.push(failure)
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
      let placement: PlacementResult
      try { placement = reader.read(ids) } finally { armed = undefined; world = {} }
      const withheld = { status: "withheld", reason: "placement-unavailable" } as const
      const lookup = observation as LookupObservation | undefined
      const child = childObservation as ChildObservation | undefined
      return {
        placement,
        lookup: !placement.available ? withheld : lookup ?? { status: "none", reason: "not-requested" },
        child: !placement.available ? withheld : child ?? { status: "none", reason: "not-requested" },
      }
    },
    stats: () => ({ prepared: stats.prepared, finalized: stats.finalized, bound: stats.bound.map(params => [...params]), sql: [...stats.sql] }),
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
