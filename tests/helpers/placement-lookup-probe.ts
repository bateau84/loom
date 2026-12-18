// F2 qualification composition (Action e3d57090). TEST-ONLY: nothing under `src/` imports this file, and the unit it composes, `src/placement-lookup.ts`
// (ARS-024 at 1f0af5e section 8, V28, V34, V35; ADR-014 R1-R8), is itself unconnected: no plugin, route, capture or reader wiring reaches it.
//
// What this file owns, and nothing more:
//   - a synthetic `session_v2` table (`rebuildSessions`) with the declarations the contract pins, seeded through the fixture's holder connection;
//   - a wrapper around the real reader's SQLite seam (`PlacementSqlite`, the injection point `bindPlacementReaderOnHost` already offers) that, at the one place a
//     production reader would call it (after the placement rows are read and checked, before the journal-mode check, inside the same transaction), hands the adapter the
//     snapshot's own rows and column declarations and an `exec` that prepares, steps and finalizes one of the adapter's two fixed statements on the same connection;
//   - fault injection for those statements and for the placement connection, and a record of what the engine itself returned.
// It re-implements no lookup rule: admission, validity, statement choice, interpretation, containment and R8 all run in the adapter, and admission inside it is the
// real `createPlacementCheck`. The real, unmodified reader performs the whole of ADR-011 sections 3-5 (proof of a live WAL connection, PERSIST_WAL, pragmas, snapshot,
// placement rows, journal-mode check, COMMIT, finalization, `close(true)`, release check).
//
// Cleanup. The real reader finalizes the statements it prepared itself and marks the connection faulted when one throws. The adapter's `exec` owns its statement, so this
// composition does what the reader's own `exec` does: a finalize failure is not thrown to the adapter (which could only mistake it for an optional failure) but kept and
// thrown from the journal-mode statement's finalize, where the real reader accounts for it (lifecycle-failure, latched). That models what an in-reader statement would get
// for free; it is NOT evidence that a future production wiring does. Everything the reader does with the connection afterwards (close, residue, lock rows) is the real reader's.
//
// Numeric binding. The reader's `PlacementStatement` types parameters as strings; the engine binds numbers. The cast below is the one place that gap is bridged, and the
// cases that bind 0, the largest safe integer and values around them (and never bind an unsafe or negative native time) are in the test file.
import { placementLookup, isLookupSql, type LookupRequest, type LookupResult, type PendingLookup, type SnapshotView } from "../../src/placement-lookup.js"
import { PLACEMENT_SQL, type PlacementDatabase, type PlacementReader, type PlacementResult, type PlacementRow, type PlacementSqlite, type PlacementStatement } from "../../src/placement-reader.js"
import type { Fixture, Recorder } from "./placement-wal-fixture.js"

// ---------------------------------------------------------------------------------------------------------------------------------
// Synthetic schema. ARS-023 H2 (arch/dispatch-a-reported-recipient-e3d57090 `cfe81ad`, read at d98c6c18 and a16cfc23, "identical in these columns"):
// `session_v2.slug TEXT NOT NULL`, `time_created INTEGER NOT NULL`, `parent_id TEXT`, `fork_session_id TEXT`. The table is rebuilt with exactly those
// declarations next to the five placement columns. The column ORDER and any other constraint of the real DDL are not reproduced (they are not in the
// repository); the reader and the adapter read columns by name.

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
// The composition

/** Faults of the optional statement. Applied to the real engine's statement at one point and nowhere else. */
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
  request: LookupRequest
  /** The owner's project, as `createPlacementCheck` takes it. */
  projectID: string
  statement?: StatementFaults
  /**
   * What `settle` is given as "the reader's own result" instead of the one the reader returned. Production hands both decisions the same rows; this knob only manufactures a
   * disagreement so R8's discard can be exercised (a negative control). Never used to prove parity.
   */
  afterClose?: (placement: PlacementResult) => PlacementResult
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

export type ProbeRead = Readonly<{
  placement: PlacementResult
  /** What `settle` released: empty for an unarmed read, a refused placement, a disagreement, or when nothing was present. Absence has no entry. */
  results: LookupResult
  /** Whether the adapter ran inside the transaction (the optional point was reached); only then is there an in-snapshot decision to read. */
  inSnapshot: boolean
  /** The in-snapshot admission, sorted; `undefined` when it was unavailable or never made. */
  admitted: readonly string[] | undefined
}>
export type LookupProbe = Readonly<{
  /** Bind the reader on this (`fixture.bind({ sqlite })`). Wraps the recorder's seam, which wraps the real engine. */
  sqlite: PlacementSqlite
  /** One read. Without `armed` the probe adds nothing: the same wrapped reader, optional statements off. `world` faults apply either way. */
  read(reader: PlacementReader, ids: readonly string[], armed?: ArmedLookup, world?: WorldFaults): ProbeRead
  /** Optional statements prepared / finalized, the bound parameters of every execution, across all reads. */
  stats(): Readonly<{ prepared: number; finalized: number; bound: readonly (readonly unknown[])[]; sql: readonly string[] }>
  /** The rows the ENGINE returned for each optional execution, before any fault doctored them: what actually crossed out of SQL. */
  engineRows(): readonly (readonly (readonly unknown[])[])[]
  /** The placement rows the adapter was fed in the last armed read, as the reader's own `PlacementRow` shape. */
  lastAdmissionRows(): readonly PlacementRow[] | undefined
  /** Connections a leak fault left open, so the test can close them. */
  releaseLeaked(): number
}>

const registry = new Set<LookupProbe>()
/** Closes anything a probe leaked on purpose. Call from `afterEach`. */
export function disposeAllProbes() { for (const probe of [...registry]) probe.releaseLeaked() }

const isRowsSql = (sql: string) => sql.startsWith("SELECT id, project_id")
const worldKey = (sql: string) => (isRowsSql(sql) ? "@rows" : sql)

export function createLookupProbe(rec: Recorder, options: { engineVersion?: string } = {}): LookupProbe {
  const stats = { prepared: 0, finalized: 0, bound: [] as unknown[][], sql: [] as string[] }
  const leaked: PlacementDatabase[] = []
  const engineRows: unknown[][][] = []
  let armed: ArmedLookup | undefined
  let world: WorldFaults = {}
  let pending: PendingLookup | undefined
  let admissionRows: readonly PlacementRow[] | undefined

  /** The shape the reader's own `PlacementRow` has. The reader validated the rows before this point, so anything else is a defect of this composition. */
  const mapRows = (raw: readonly (readonly unknown[])[]): PlacementRow[] =>
    raw.map(([id, projectID, workspaceType, directory, timeUpdated]) => {
      if (typeof id !== "string" || typeof workspaceType !== "string" || (projectID !== null && typeof projectID !== "string") || (directory !== null && typeof directory !== "string") || typeof timeUpdated !== "number") {
        throw new Error("probe: the reader accepted a placement row this composition cannot map")
      }
      return { id, projectID, workspaceType, directory, timeUpdated }
    })

  /**
   * The adapter's `exec`: prepares one fixed statement on the placement connection, binds the parameters as given (numbers stay numbers), steps it, and finalizes it. A
   * prepare or step failure is thrown to the adapter. A finalize failure is KEPT, not thrown: it is the connection's mandatory cleanup, delivered to the reader later.
   */
  const execOn = (db: PlacementDatabase, faults: StatementFaults, keepFinalizeFailure: (error: unknown) => void) => (sql: string, params: readonly (string | number)[]): unknown[][] => {
    if (faults.prepare) throw faults.prepare
    if (!isLookupSql(sql)) throw new Error("probe: not one of the fixed optional statements")
    const statement: PlacementStatement = db.prepare(sql)
    stats.prepared++
    stats.sql.push(sql)
    try {
      stats.bound.push([...params])
      if (faults.values) throw faults.values
      const run = statement.values as unknown as (...bound: (string | number)[]) => unknown[][] // the engine binds numbers; the reader's own type says strings only
      const rows = run.call(statement, ...params)
      engineRows.push(rows.map(row => [...row]))
      return faults.rows ? faults.rows(rows) : rows
    } finally {
      try { statement.finalize(); stats.finalized++; if (faults.finalize) throw faults.finalize } catch (error) { keepFinalizeFailure(error) }
    }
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
          if (optionalHere && armed) {
            const arm = armed
            admissionRows = mapRows(rows)
            const view: SnapshotView = { ids: asked, rows: admissionRows, columns }
            pending = placementLookup(arm.request, arm.projectID).inSnapshot(view, execOn(db, arm.statement ?? {}, error => { deferredFinalize ??= error }))
          }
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
      pending = undefined
      admissionRows = undefined
      let placement: PlacementResult
      try { placement = reader.read(ids) } finally { armed = undefined; world = {} }
      const made = pending as PendingLookup | undefined
      return {
        placement,
        results: arm && made ? made.settle(arm.afterClose ? arm.afterClose(placement) : placement) : new Map(),
        inSnapshot: made !== undefined,
        admitted: made?.admitted && [...made.admitted].sort(),
      }
    },
    stats: () => ({ prepared: stats.prepared, finalized: stats.finalized, bound: stats.bound.map(params => [...params]), sql: [...stats.sql] }),
    engineRows: () => engineRows.map(rows => rows.map(row => [...row])),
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
