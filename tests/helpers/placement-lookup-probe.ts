// F2 fixture helper (Action e3d57090). TEST-ONLY: nothing under `src/` imports this file. The F2 lookup (`src/placement-lookup.ts`; ARS-024 at 1f0af5e section 8, V28, V34, V35; ADR-014 R1-R8)
// now runs INSIDE the shared reader: `reader.readLookup(request, projectID)` is the production operation, and this file does not re-implement any part of it.
//
// What this file owns, and nothing more:
//   - a synthetic `session_v2` table (`rebuildSessions`) with the declarations the contract pins, seeded through the fixture's holder connection;
//   - a wrapper around the real reader's SQLite seam (`PlacementSqlite`, the injection point `bindPlacementReaderOnHost` already offers) that RECORDS what the optional statements
//     do at the engine (how many were prepared and finalized, what was bound, which raw rows the engine returned) and INJECTS faults at that seam: into the optional statements
//     (the engine-level equivalent of an absent column, a busy database, a throwing finalize) and into the placement connection (a refused close, a lost lock, a throwing rollback);
//   - `read`, a thin call: an armed read is `reader.readLookup(request, projectID)` and an unarmed one is `reader.read(ids)`. The reader derives the IDs, runs the admission
//     (`placement-admission.ts`, the one predicate `createPlacementCheck` uses), prepares the statements through its own tracked prepare, finalizes, closes, and releases the
//     results only after the whole read was available. None of that is in this file.
//
// What it cannot show, by construction, and where that is covered: the reader hands `settle` the same rows it showed the lookup inside the snapshot, so an R8 DISAGREEMENT between the
// two decisions cannot be manufactured through the real reader. Those negative controls (a stricter, an unavailable, a looser after-close decision, a refused placement) are at the pure
// layer of `placement-lookup-fixture-native.test.ts`, where `settle` is given a different result.
import { isLookupSql, placementLookup, type LookupRequest, type LookupResult } from "../../src/placement-lookup.js"
import { PLACEMENT_SQL, type LookupRead, type PlacementDatabase, type PlacementReader, type PlacementResult, type PlacementSqlite, type PlacementStatement, type SharedReader } from "../../src/placement-reader.js"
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
  /** `session_v2.metadata`, only for a table that declares it (`SessionTable.metadata`): ARD-022's execution-directory column reads it. */
  metadata?: LookupValue
}>
export type SessionTable = Readonly<{
  /** Declared type of each added column: the pinned "TEXT" / "INTEGER" by default; "" declares none; `null` omits the column. */
  slug?: string | null
  time?: string | null
  parent?: string | null
  fork?: string | null
  /** Declared type of an added `metadata` column (ADR-011 amendment, ARD-022 decision 3). Default: no such column, as in every earlier host. */
  metadata?: string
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
    ...(table.metadata === undefined ? [] : [["metadata", table.metadata, ""] as const]),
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
      ["parent_id", row.parent], ["fork_session_id", row.fork], ["metadata", row.metadata],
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
// The seam

/** Faults of the optional statements, applied to the real engine's statement at the SQLite seam and nowhere else. */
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
  /** What the reader released: empty for an unarmed read, a refused placement, a conflict, or when nothing was present. Absence has no entry. */
  results: LookupResult
  /** The reader's own statement of why there is no outcome (`undefined` for an unarmed read): `placement-unavailable` or `native-records-conflict`, or an available outcome. */
  lookup: LookupRead["lookup"] | undefined
  /** An armed read in which the reader reached the journal-mode check, i.e. went through the optional point (step 7) and on. Not a claim that any statement ran: see `stats()`. */
  inSnapshot: boolean
}>
export type LookupProbe = Readonly<{
  /** Bind the reader on this (`fixture.bind({ sqlite })`). Wraps the recorder's seam, which wraps the real engine. */
  sqlite: PlacementSqlite
  /**
   * One read. Armed: the reader's own `readLookup(arm.request, arm.projectID)`; `ids` must be exactly the IDs the lookup asks the reader for (a guard against a stale call,
   * since the reader, not the caller, chooses them). Unarmed: the reader's `read(ids)`. `world` faults apply either way.
   */
  read(reader: PlacementReader, ids: readonly string[], armed?: ArmedLookup, world?: WorldFaults): ProbeRead
  /** Optional statements prepared / finalized, the bound parameters of every execution, across all reads. */
  stats(): Readonly<{ prepared: number; finalized: number; bound: readonly (readonly unknown[])[]; sql: readonly string[] }>
  /** The rows the ENGINE returned for each optional execution, before any fault doctored them: what actually crossed out of SQL. */
  engineRows(): readonly (readonly (readonly unknown[])[])[]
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
  let statementFaults: StatementFaults | undefined
  let world: WorldFaults = {}

  /** One optional statement at the engine: counted when the engine created it, bound as the reader passed it (numbers stay numbers), recorded, faulted and finalized here. */
  const optional = (db: PlacementDatabase, sql: string): PlacementStatement => {
    const faults = statementFaults ?? {}
    if (faults.prepare) throw faults.prepare
    const statement = db.prepare(sql)
    stats.prepared++
    stats.sql.push(sql)
    let finalized = false
    return {
      values: (...params) => {
        stats.bound.push([...params])
        if (faults.values) throw faults.values
        const rows = statement.values(...params)
        engineRows.push(rows.map(row => [...row]))
        return faults.rows ? faults.rows(rows) : rows
      },
      finalize: () => {
        statement.finalize()
        if (!finalized) { finalized = true; stats.finalized++ } // the reader's close recovery repeats a finalize on every statement it prepared: that is one statement, not two
        if (faults.finalize) throw faults.finalize
      },
    }
  }

  const sqlite: PlacementSqlite = {
    persistWalOp: rec.sqlite.persistWalOp,
    openMemory: () => {
      const memory = rec.sqlite.openMemory()
      if (options.engineVersion === undefined) return memory
      return { ...memory, prepare: (sql: string) => { const statement = memory.prepare(sql); return { values: (...params) => (sql === PLACEMENT_SQL.engineVersion ? [[options.engineVersion]] : statement.values(...params)), finalize: () => statement.finalize() } } }
    },
    openReadOnly: path => {
      if (world.open) throw world.open
      const db = rec.sqlite.openReadOnly(path)
      let closes = 0, fileControls = 0
      return {
        prepare(sql: string): PlacementStatement {
          if (isLookupSql(sql)) return optional(db, sql)
          const statement = db.prepare(sql)
          const key = worldKey(sql)
          return {
            values: (...params) => {
              const thrown = world.valuesThrow?.[key]
              if (thrown) throw thrown
              let result = statement.values(...params)
              const doctor = world.rows?.[key]
              if (doctor) result = doctor(result)
              return result
            },
            finalize: () => {
              statement.finalize()
              const thrown = world.finalizeThrow?.[key]
              if (thrown) throw thrown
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
      world = faults ?? {}
      statementFaults = arm?.statement
      const before = rec.statements.length
      try {
        if (!arm) return { placement: reader.read(ids), results: new Map(), lookup: undefined, inSnapshot: false }
        const asked = placementLookup(arm.request, arm.projectID).ids
        if (asked.length !== ids.length || asked.some((id, index) => id !== ids[index])) throw new Error("probe: `ids` is not what the request asks the reader for")
        const shared = reader as SharedReader
        const { placement, lookup } = shared.readLookup(arm.request, arm.projectID)
        return { placement, results: lookup.available ? lookup.results : new Map(), lookup, inSnapshot: rec.statements.slice(before).includes(PLACEMENT_SQL.journalMode) }
      } finally {
        world = {}
        statementFaults = undefined
      }
    },
    stats: () => ({ prepared: stats.prepared, finalized: stats.finalized, bound: stats.bound.map(params => [...params]), sql: [...stats.sql] }),
    engineRows: () => engineRows.map(rows => rows.map(row => [...row])),
    releaseLeaked() {
      let closed = 0
      for (const db of leaked.splice(0)) { try { db.close(true); closed++ } catch { /* already gone */ } }
      return closed
    },
  }
  registry.add(probe)
  return probe
}
