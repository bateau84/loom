// ADR-011 (813d7e9, evidence classes K1-K12): real-SQLite fixture builder for the placement reader. TEST-ONLY. Nothing here is imported by src/.
//
// What is real: every database file, WAL, -shm, descriptor and POSIX lock row the reader looks at, and this process's own `/proc/self/maps` and mapped
// files (ARS-026 E17). The test builds its own database from scratch in a private mkdtemp directory (only `migration(id)`, `workspace(id)` and the five
// `session_v2` columns the reader reads), and a second connection in THIS process (the "holder") opens it in WAL mode and runs a read, so it owns SHARED
// and the -shm byte-128 lock exactly as the host's connection does, before the reader's owner setup proves it (E7).
// What is injected (the test runner is not a stdio-launched OpenCode): the envelope (launch mode, environment, home) through the test-only
// `bindPlacementReaderOnHost` seam. Everything else of the host is the real `realPlacementHost()`. No version or digest is an input (ADR-018).
//
// Evidence gate (ADR "Evidence classes", fixture rules). A run is EVIDENCE only on Bun 1.4.4 with sqlite_version() 3.53.4, on Linux, on a filesystem where
// /proc/locks and stat agree on the device, with a reader module whose hash equals the candidate's. Anything else is not evidence: the cases skip, or run
// only when `LOOM_ADR011_K_REHEARSAL=1` is set, tagged "REHEARSAL" in every title. In a rehearsal on another SQLite version ONLY the owner-setup version
// probe's answer is replaced (see `recorder`); the engine under test is otherwise the real one, which is why a rehearsal is no evidence for 3.53.4.
import { Database, constants } from "bun:sqlite"
import { createHash } from "node:crypto"
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { bindPlacementReaderOnHost, PLACEMENT_SQL, realPlacementHost, type PlacementBinding, type PlacementHost, type PlacementReader, type PlacementSqlite, type PlacementStatement, type SharedReader } from "../../src/placement-reader.js"

export type HostVersion = "2.5.1" | "2.6.1"
export const HOST_VERSIONS: readonly HostVersion[] = Object.freeze(["2.5.1", "2.6.1"] as const)

/** Pinned inputs. Recorded here, not imported from the reader or the profile table, so a wrong constant in either is a visible disagreement (see the cross-check test). */
export const PIN = Object.freeze({
  bun: "1.4.4",
  sqlite: "3.53.4",
  /**
   * The modules under test, by SHA-256: `src/placement-reader.ts` and `src/host-version.ts` (whose profiles the reader no longer reads, ADR-018; it is
   * pinned because its types are shared) are one reader candidate; `src/dashboard-placement.ts` is the consumer. Rebaselined for the ADR-012 profile mechanism
   * (candidate branch `fix/opencode-261-profiles-e3d57090`); the earlier pins were `c7588e9b…` (reader, from `4e86c19a`) and `e2da34a9…` (consumer).
   */
  // Service and dispatch history. Reader dfd1bf38… gains a service-only E7
  // uniqueness check and a separate closed dispatch-history operation.
  // Consumer bcbc2461… updates its launch description. The prior reader
  // rebaseline (cf66e41a…) preserved all 64 bits of signed Bun stat inodes.
  readerSha256: "0b540e2bdeed809509aa4a92761c6e8b20b73b0c867d05443025b8f26d91f10c",
  /**
   * DELIBERATE REBASELINE (ADR-018 / ARS-026, branch `impl/ars-026-release-independent-dashboard-e3d57090`). All three pins moved:
   *  - `readerSha256` was `a8b6697d…`: the reader binds on the runtime data contract E1-E17 instead of the version profile (no artifact digest, no
   *    `/proc/self/exe` hashing, no migration inventory); it adds the E2 location, E7 setup-time live-connection proof, E15/E16 guards and the E17
   *    loaded-code check. Every ADR-011 read-only proof, latch and post-close check is kept (`placement-reader-native.test.ts` pins them).
   *  - `hostVersionSha256` was `fcf9a849…`: `dashboard-placement` and `dashboard-family` left `HostCapability` and every profile; builds and
   *    migration IDs stay for the session marks.
   *  - `consumerSha256` was `5bf70c67…`: `src/dashboard-placement.ts` owns the compatibility status and its warning line (ARS-026 sections 3, 4.2).
   * Earlier history: `hostVersionSha256` was `0b865ba0…` and `consumerSha256` `a60d58dc…` before Action e3d57090's plugin capture; the pins before the
   * ADR-012 profile mechanism were `c7588e9b…` (reader) and `e2da34a9…` (consumer). The guard still compares the exact bytes under test.
   *
   * DELIBERATE REBASELINE (ARD-022 catalog slice `f4b8a8c1`, assembled at `2b574a2a`). Only `readerSha256` moved, from `97aa115e…` (the reader of `f9fdbba4`).
   * The sole source change in `src/placement-reader.ts` since `f9fdbba4` is ARD-022's per-row admission, schema and lookup input: the optional sixth row column
   * (`placementRowsWithExecutionSql`, run only when `session_v2.metadata` is declared TEXT; every other schema keeps the five-column statement), the
   * `executionDirectory` field of `PlacementRow`, and `readLookup(request, scope)` taking an `AdmissionScope` where it took a project ID.
   * `hostVersionSha256`, `consumerSha256` and the ARS-023 lookup component's reviewed code hash (`tests/ars023-dispatch-lifecycle-native.test.ts`) are
   * unchanged because their files are byte-identical at `f9fdbba4` and `2b574a2a`.
   */
  hostVersionSha256: "6a27696edbdc96be95ff6cb91bcceff81a099fa313633f616b8c771fe1ce602f",
  consumerSha256: "5774519f37d18c4a9e0056867b0083a1dc957c915dd25c5a724b0e7a80313965",
})

/**
 * The 75 migration IDs, oldest first. PROVENANCE: compared id by id, in order, with the published `@opencode/core@2.5.1`
 * `dist/database/migration.gen.js` (sha256 d0a49fa1c0b204cd92e41df89304cca85bf622a5a69313190bbec176e6fc5da1; its `migrations` array is built in
 * chunk `project-1vcz1yfj.js`, sha256 7c3cb9011fad8be20a687ac7af25b8b1b3dabc7dadf0d25056b9c98abc1937d0; each id is the `id:` of a chunk headed
 * `// src/database/migration/<id>.ts`; package lock integrity sha512-mSN+wRjUmAfbcEfnKAJc9vyJHeQLj5u4nkFFdg1wvOuhv/FkS5KVLOrI6Ab+duXhgKHzMs5JtQTjrwZg5+JAOQ==,
 * staged offline in managed workspace f19b3e95-035f-4c11-b04a-eaf8e6b12074). Text comparison only; nothing of the package was executed. The ADR's
 * pin is `packages/core/src/database/migration.gen.ts` at OpenCode `d98c6c18` (tag v2.5.1); the public Git source itself was not read here, so the link
 * between that commit and the published 2.5.1 dist rests on the tag and the package version, not on a byte comparison.
 */
export const MIGRATION_IDS: readonly string[] = Object.freeze([
  "20260127222353_familiar_lady_ursula", "20260211171708_add_project_commands", "20260213144116_wakeful_the_professor",
  "20260225215848_workspace", "20260227213759_add_session_workspace_id", "20260228203230_blue_harpoon",
  "20260303231226_add_workspace_fields", "20260309230000_move_org_to_state", "20260312043431_session_message_cursor",
  "20260323234822_events", "20260410174513_workspace-name", "20260413175956_chief_energizer",
  "20260423070820_add_icon_url_override", "20260427172553_slow_nightmare", "20260428004200_add_session_path",
  "20260501142318_next_venus", "20260504145000_add_sync_owner", "20260507164347_add_workspace_time",
  "20260510033149_session_usage", "20260511000411_data_migration_state", "20260511173437_session-metadata",
  "20260601010001_normalize_storage_paths", "20260601202201_amazing_prowler", "20260602002951_lowly_union_jack",
  "20260602182828_add_project_directories", "20260603001617_session_message_projection_indexes", "20260603040000_session_message_projection_order",
  "20260603141458_session_input_inbox", "20260603160727_jittery_ezekiel_stane", "20260604172448_event_sourced_session_input",
  "20260605003541_add_session_context_snapshot", "20260605042240_add_context_epoch_agent", "20260611035744_credential",
  "20260611192811_lush_chimera", "20260612174303_project_dir_strategy", "20260622142730_simplify_session_context_epoch",
  "20260622170816_reset_v2_session_state", "20260622202450_simplify_session_input", "20260804233008_loose_psylocke",
  "20260805200742_import_legacy_credentials", "20260808023530_workspace_domain", "20260811161259_execution_claim_attempts",
  "20260812181746_session_inbox", "20260812213948_worktree", "20260819222447_session_viewed_state",
  "20260823191254_nullable_workspace_binding", "20260910120000_clear_v1_session_permission", "20260923013825_project_time_active",
  "20261007190000_azure_cli_external_credential", "20261010180456_project_time_archived", "20261024002554_session_allowance",
  "20261024175301_drop_session_allowance", "20261025123711_blob", "20261025154125_drop_session_pending",
  "20261026223005_schedule", "20261029002625_session_part", "20261029073502_session_time_busy",
  "20261029165540_schedule_checks", "20261030054400_job", "20261116043204_automation",
  "20261116181958_automation_event_position", "20261116213417_automation_active_index", "20261119211416_machine",
  "20261120004954_machine-key", "20261123115523_space", "20261125001949_artifact",
  "20261125002931_artifact-provider", "20261130201611_blob_catalog", "20261201211559_inbox_wake_on_restart",
  "20261202041631_blob_hash", "20261202051500_blob_hash_cleanup", "20261203211648_session_parent_time_updated",
  "20261206024613_codemode_repl", "20261206082423_codemode_repl_metadata", "20261209143635_add_env_secret",
])
export const NEWEST_MIGRATION_ID = "20261209143635_add_env_secret"

/**
 * The three migrations `v2.6.1` adds to the 75 (ADR-012 section 1; researcher `e0b6780b`, `packages/core/src/database/migration.gen.ts` at
 * `a16cfc23`): a new table `blob_ref_v2`, `automation.timeout` and a new table `session_asset`. None alters `session_v2`. Source comparison only; the
 * published 2.6.1 package was not executed for this list.
 */
export const MIGRATION_IDS_2_6_1: readonly string[] = Object.freeze([
  ...MIGRATION_IDS, "20261209191917_session_media_blobs", "20261210063519_automation_timeout", "20261211112203_session_asset",
])
export const inventoryOf = (version: HostVersion): readonly string[] => (version === "2.6.1" ? MIGRATION_IDS_2_6_1 : MIGRATION_IDS)

export const PROJECT = "prj_owner"
export const WORK = "/work/atlas"
export const STOCK_CMDLINE = Object.freeze(["/opt/opencode", "serve", "--stdio", "--port", "0"])

// ---------------------------------------------------------------------------------------------------------------------------------
// Evidence gate

const sha256 = (path: URL) => createHash("sha256").update(readFileSync(path)).digest("hex")
const major = (dev: bigint) => ((dev >> 8n) & 0xfffn) | ((dev >> 32n) & ~0xfffn)
const minor = (dev: bigint) => (dev & 0xffn) | ((dev >> 12n) & ~0xffn)
const LOCK_LINE = /^\s*\d+:\s+(?:->\s+)?(\S+)\s+\S+\s+(\S+)\s+(\d+)\s+([0-9a-f]+):([0-9a-f]+):(\d+)\s+(\d+)\s+(\d+|EOF)\s*$/i
type LockText = Readonly<{ kind: string; mode: string; pid: number; dev: string; ino: string; start: number; end: number }>
export function lockRows(): LockText[] {
  const rows: LockText[] = []
  for (const line of readFileSync("/proc/locks", "utf8").split("\n")) {
    const match = LOCK_LINE.exec(line)
    if (match) rows.push({ kind: match[1]!, mode: match[2]!, pid: Number(match[3]), dev: `${BigInt(`0x${match[4]}`)}:${BigInt(`0x${match[5]}`)}`, ino: match[6]!, start: Number(match[7]), end: match[8]!.toUpperCase() === "EOF" ? Infinity : Number(match[8]) })
  }
  return rows
}
/** This process's granted lock rows on one file, as stable text. */
export function ownLocks(path: string): string[] {
  const stats = statSync(path, { bigint: true })
  const dev = `${major(stats.dev)}:${minor(stats.dev)}`
  return lockRows().filter(row => row.pid === process.pid && row.ino === String(stats.ino) && row.dev === dev).map(row => `${row.kind} ${row.mode} ${row.start}-${row.end}`).sort()
}

/** Section 3's device premise, observed with a throwaway database in a private directory: /proc/locks prints the same device `stat` does. */
function probeFilesystem(): { ok: boolean; detail: string } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "adr011-fs-")))
  let db: Database | undefined
  try {
    const path = join(base, "probe.db")
    db = new Database(path)
    db.run("PRAGMA journal_mode = WAL")
    db.run("CREATE TABLE t (x)")
    db.query("SELECT x FROM t").values()
    const stats = statSync(path, { bigint: true })
    const row = lockRows().find(candidate => candidate.pid === process.pid && candidate.ino === String(stats.ino) && candidate.start === 1073741826)
    if (!row) return { ok: false, detail: "no SHARED lock row for this process in /proc/locks" }
    const same = row.dev === `${major(stats.dev)}:${minor(stats.dev)}`
    return { ok: same, detail: same ? "device agrees" : `/proc/locks ${row.dev} differs from stat ${major(stats.dev)}:${minor(stats.dev)}` }
  } catch (error) {
    return { ok: false, detail: `probe failed: ${error instanceof Error ? error.message : String(error)}` }
  } finally {
    try { db?.close(true) } catch { /* the directory is removed below either way */ }
    rmSync(base, { recursive: true, force: true })
  }
}

/** The profile a fixture serves when its options name none. A suite that runs once per profile sets it in `beforeEach`; tests within a file run sequentially. */
let currentVersion: HostVersion = "2.5.1"
export function useHostVersion(version: HostVersion) { currentVersion = version }

export type GateMode = "evidence" | "rehearsal" | "off"
export type Gate = Readonly<{ mode: GateMode; bun: string; sqlite: string; pinnedEngine: boolean; readerIsCandidate: boolean; consumerIsCandidate: boolean; filesystem: string; standIn: boolean; summary: string }>
export function evaluateGate(): Gate {
  const bun = Bun.version
  const probe = new Database(":memory:")
  const sqlite = (probe.query("SELECT sqlite_version() AS v").get() as { v: string }).v
  probe.close(true)
  const linux = process.platform === "linux"
  const pinnedEngine = bun === PIN.bun && sqlite === PIN.sqlite
  const readerIsCandidate = sha256(new URL("../../src/placement-reader.ts", import.meta.url)) === PIN.readerSha256
    && sha256(new URL("../../src/host-version.ts", import.meta.url)) === PIN.hostVersionSha256
  const consumerIsCandidate = sha256(new URL("../../src/dashboard-placement.ts", import.meta.url)) === PIN.consumerSha256
  const filesystem = linux ? probeFilesystem() : { ok: false, detail: "not linux" }
  const evidence = linux && pinnedEngine && readerIsCandidate && filesystem.ok
  const mode: GateMode = evidence ? "evidence" : linux && filesystem.ok && process.env.LOOM_ADR011_K_REHEARSAL === "1" ? "rehearsal" : "off"
  const standIn = mode === "rehearsal" && sqlite !== PIN.sqlite
  const missing = [
    ...(pinnedEngine ? [] : [`engine is Bun ${bun} / SQLite ${sqlite}, not Bun ${PIN.bun} / SQLite ${PIN.sqlite}`]),
    ...(readerIsCandidate ? [] : ["reader module hash differs from the candidate"]),
    ...(filesystem.ok ? [] : [`filesystem: ${filesystem.detail}`]),
    ...(linux ? [] : ["not linux"]),
  ]
  const summary = mode === "evidence" ? `EVIDENCE: Bun ${bun}, SQLite ${sqlite}, reader hash = candidate, ${filesystem.detail}`
    : mode === "rehearsal" ? `REHEARSAL, NOT EVIDENCE (${missing.join("; ")})${standIn ? `; the owner-setup version probe's answer is replaced by ${PIN.sqlite}` : ""}`
    : `NOT EVIDENCE, cases skipped (${missing.join("; ")}); set LOOM_ADR011_K_REHEARSAL=1 to rehearse`
  return { mode, bun, sqlite, pinnedEngine, readerIsCandidate, consumerIsCandidate, filesystem: filesystem.detail, standIn, summary }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Schema and fixture

export type Column = "id" | "project_id" | "workspace_id" | "directory" | "time_updated"
const PINNED_TYPES: Readonly<Record<Column, string>> = { id: "TEXT", project_id: "TEXT", workspace_id: "TEXT", directory: "TEXT", time_updated: "INTEGER" }
export type Schema = Readonly<{
  /** Declared type per column; a column mapped to `null` is omitted. Default: the pinned types. */
  types?: Partial<Record<Column, string | null>>
  /** `id` is the primary key (default true). */
  idPrimaryKey?: boolean
}>
export type SessionSeed = Readonly<{ id: string; project?: string | null; workspace?: string | null; directory?: string | null; updated?: number | string }>

export function sessionsDdl(schema: Schema = {}): string {
  const columns = (Object.keys(PINNED_TYPES) as Column[]).flatMap(name => {
    const type = schema.types && name in schema.types ? schema.types[name] : PINNED_TYPES[name]
    if (type === null) return []
    return [name === "id" && schema.idPrimaryKey !== false ? `${name} ${type} PRIMARY KEY` : `${name} ${type}`]
  })
  return `CREATE TABLE session_v2 (${columns.join(", ")})`
}

export type Holder = "connection" | "none" | "descriptors-only"
export type FixtureOptions = Readonly<{
  /** The host profile the fixture serves: its reviewed digest, `latest` channel and migration inventory. Default: the suite's current profile (`useHostVersion`). */
  version?: HostVersion
  migrations?: readonly string[]
  schema?: Schema
  sessions?: readonly SessionSeed[]
  /** `delete` builds a rollback-mode database: no -wal, no -shm. */
  journal?: "wal" | "delete"
  /** `false` builds no `workspace` table (ARS-026 E15). Default: present. */
  workspaceTable?: boolean
  /**
   * `connection` (default): a connection in this process, WAL mode, has run a read: SHARED and the -shm byte-128 lock, like the host.
   * `none`: the connection was closed (SQLite removes -wal and -shm).
   * `descriptors-only`: persistent WAL sidecars exist and this process holds plain read-only descriptors of all three files, but no SQLite connection, so no lock rows.
   */
  holder?: Holder
}>
const PERSIST_WAL = constants.SQLITE_FCNTL_PERSIST_WAL

export type Fixture = Readonly<{
  version: HostVersion
  base: string
  home: string
  data: string
  R: string
  wal: string
  shm: string
  journal: string
  holder: () => Database
  /** A write by the holder (the host / second host writing the shared database). */
  write(sql: string, ...params: (string | number | null)[]): void
  /** Names in the data directory. */
  files(): string[]
  host(overrides?: Partial<PlacementHost>): PlacementHost
  bind(options?: { sqlite?: PlacementSqlite; host?: Partial<PlacementHost>; lifetime?: AbortSignal }): Promise<SharedReader>
  /** The binding itself, bound or not: for owner-setup refusals (ARS-026 phase "setup"). */
  binding(options?: { sqlite?: PlacementSqlite; host?: Partial<PlacementHost>; lifetime?: AbortSignal }): Promise<PlacementBinding>
  /** Replace one path by a new regular file, by rename (what an actor replacing a file in use would do). */
  replace(path: string): void
  /** Closes everything this fixture opened and removes its private directory. */
  dispose(): void
}>

const live = new Set<Fixture>()
export function disposeAllFixtures() { for (const fixture of [...live]) fixture.dispose() }

export const DEFAULT_SESSIONS: readonly SessionSeed[] = Object.freeze([
  { id: "ses_ok", updated: 100 },
  { id: "ses_new", updated: 300 },
  { id: "ses_placed", updated: 200, workspace: "wrk_1" },
  { id: "ses_moved", updated: 200, directory: "/work/elsewhere" },
  { id: "ses_foreign", updated: 200, project: "prj_other" },
])
export const ASKED = Object.freeze(["ses_ok", "ses_new", "ses_placed", "ses_moved", "ses_foreign", "ses_gone"])

function populate(db: Database, options: FixtureOptions & { version: HostVersion }) {
  if (options.journal !== "delete") {
    db.run("PRAGMA journal_mode = WAL")
    db.run("PRAGMA wal_autocheckpoint = 0") // rows stay in the WAL, so the reader's snapshot is a genuine WAL read
  }
  db.run("CREATE TABLE migration (id TEXT PRIMARY KEY)")
  // ARS-026 E15 (guard G1): the table workspace placements refer to, with the columns of `20260225215848_workspace` the reader may see.
  if (options.workspaceTable !== false) db.run("CREATE TABLE workspace (id TEXT PRIMARY KEY, provider TEXT, binding TEXT, created_at INTEGER, last_used_at INTEGER)")
  db.run(sessionsDdl(options.schema))
  db.run("BEGIN")
  for (const id of options.migrations ?? inventoryOf(options.version)) db.query("INSERT INTO migration (id) VALUES (?)").run(id)
  // Every Session is seeded into whatever columns the table has, so a fixture with a missing column keeps the same rows as its positive.
  const present = (Object.keys(PINNED_TYPES) as Column[]).filter(name => !(options.schema?.types && options.schema.types[name] === null))
  const insert = db.query(`INSERT INTO session_v2 (${present.join(", ")}) VALUES (${present.map(() => "?").join(", ")})`)
  for (const seed of options.sessions ?? DEFAULT_SESSIONS) {
    const values: Record<Column, string | number | null> = {
      id: seed.id, project_id: seed.project === undefined ? PROJECT : seed.project, workspace_id: seed.workspace === undefined ? null : seed.workspace,
      directory: seed.directory === undefined ? WORK : seed.directory, time_updated: seed.updated ?? 100,
    }
    insert.run(...present.map(name => values[name]))
  }
  db.run("COMMIT")
}

export function createFixture(given: FixtureOptions = {}): Fixture {
  const version = given.version ?? currentVersion
  const options = { ...given, version }
  const base = realpathSync(mkdtempSync(join(tmpdir(), "adr011-k-")))
  const home = join(base, "home")
  const data = join(home, ".local", "share", "opencode")
  mkdirSync(data, { recursive: true })
  const R = join(data, "opencode.db")
  const opened = new Set<Database>()
  const descriptors: number[] = []
  const stray: string[] = []
  let holder: Database | undefined
  let disposed = false

  let creator: Database | undefined = new Database(R, { create: true })
  opened.add(creator)
  populate(creator, options)
  const mode = options.holder ?? "connection"
  if (mode === "connection") {
    creator.query("SELECT count(*) FROM migration").values() // a read: SHARED stays held until close in WAL mode
    holder = creator
  } else {
    if (mode === "descriptors-only" && options.journal !== "delete") {
      const set = new Int32Array([1, 0])
      if (creator.fileControl(PERSIST_WAL, set) !== 0) throw new Error("fixture: PERSIST_WAL could not be set")
    }
    creator.close(true)
    opened.delete(creator)
    creator = undefined
    if (mode === "descriptors-only") for (const path of [R, `${R}-wal`, `${R}-shm`]) descriptors.push(openSync(path, "r"))
  }

  const fixture: Fixture = {
    version, base, home, data, R, wal: `${R}-wal`, shm: `${R}-shm`, journal: `${R}-journal`,
    holder: () => { if (!holder) throw new Error("fixture: no holder connection"); return holder },
    write(sql, ...params) {
      if (!holder) throw new Error("fixture: no holder connection")
      holder.query(sql).run(...params)
    },
    files: () => readdirSync(data).sort(),
    host(overrides = {}) {
      return {
        ...realPlacementHost(),
        homedir: () => home,
        env: () => undefined,
        cmdline: () => STOCK_CMDLINE,
        ...overrides,
      }
    },
    binding(bindOptions = {}) {
      const host = { ...fixture.host(bindOptions.host), ...(bindOptions.sqlite && { sqlite: bindOptions.sqlite }) }
      return bindPlacementReaderOnHost({ location: { directory: WORK, project: { id: PROJECT }, workspaceID: undefined }, lifetime: bindOptions.lifetime ?? new AbortController().signal, app: { version, channel: "latest" } }, host)
    },
    async bind(bindOptions = {}) {
      const binding = await fixture.binding(bindOptions)
      if (!binding.bound) throw new Error(`fixture: the reader did not bind (${binding.reason})`)
      return binding.reader
    },
    replace(path) {
      const replacement = join(base, `replacement-${stray.length}`)
      stray.push(replacement)
      writeFileSync(replacement, "", { mode: 0o600 }) // not group- or other-writable whatever the umask, so only the identity differs
      renameSync(replacement, path)
    },
    dispose() {
      if (disposed) return
      disposed = true
      live.delete(fixture)
      for (const fd of descriptors) { try { closeSync(fd) } catch { /* already closed */ } }
      for (const db of opened) { try { db.close(true) } catch { /* the directory goes away below */ } }
      // Only the private directory this fixture created is removed.
      if (!base.startsWith(realpathSync(tmpdir()) + "/adr011-k-")) throw new Error(`fixture: refusing to remove ${base}`)
      rmSync(base, { recursive: true, force: true })
    },
  }
  live.add(fixture)
  return fixture
}

/** A second, closed database file built from scratch inside the fixture's data directory (for "R replaced"). Returns its path. */
export function buildDatabaseFile(fixture: Fixture, name: string, options: FixtureOptions = {}): string {
  const path = join(fixture.data, name)
  const db = new Database(path, { create: true })
  try { populate(db, { ...options, version: options.version ?? fixture.version }) } finally { db.close(true) }
  return path
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Recording seam: wraps the REAL engine; it only observes (and, in a rehearsal on another SQLite version, replaces the version probe's answer).

export type Hooks = {
  /** Runs after the named placement statement ran, before its result is returned. */
  afterValues?: (sql: string) => void
  /** Runs before the placement connection's `close(true)` reaches the engine: the test-only pause of K11. */
  beforeClose?: () => void
}
export type Recorder = Readonly<{
  sqlite: PlacementSqlite
  hooks: Hooks
  /** Paths the placement connection was opened on. */
  opens: string[]
  /** SQL prepared on placement connections, in order. */
  statements: string[]
  /** Bound parameter counts of the session-rows statement, one per snapshot. */
  rowParams: number[]
  closes: number
  memoryOpens: number
}>
export function recorder(gate: Gate): Recorder {
  const real = realPlacementHost().sqlite
  const hooks: Hooks = {}
  const state = { opens: [] as string[], statements: [] as string[], rowParams: [] as number[], closes: 0, memoryOpens: 0 }
  const wrap = (db: ReturnType<PlacementSqlite["openReadOnly"]>, placement: boolean) => ({
    prepare(sql: string): PlacementStatement {
      const statement = db.prepare(sql)
      if (placement) state.statements.push(sql)
      return {
        values: (...params: string[]) => {
          if (placement && sql.startsWith("SELECT id, project_id")) state.rowParams.push(params.length)
          const rows = !placement && gate.standIn && sql === PLACEMENT_SQL.engineVersion ? [[PIN.sqlite]] : statement.values(...params)
          if (placement) hooks.afterValues?.(sql)
          return rows
        },
        finalize: () => statement.finalize(),
      }
    },
    fileControl: (op: number, arg: Int32Array) => db.fileControl(op, arg),
    close: (throwOnError: boolean) => {
      if (placement) { state.closes++; hooks.beforeClose?.() }
      db.close(throwOnError)
    },
  })
  const sqlite: PlacementSqlite = {
    persistWalOp: real.persistWalOp,
    openReadOnly: path => { state.opens.push(path); return wrap(real.openReadOnly(path), true) },
    openMemory: () => { state.memoryOpens++; return wrap(real.openMemory(), false) },
  }
  return {
    sqlite, hooks,
    get opens() { return state.opens }, get statements() { return state.statements }, get rowParams() { return state.rowParams },
    get closes() { return state.closes }, get memoryOpens() { return state.memoryOpens },
  } as Recorder
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Observations of this process, made without opening the database files in this process

/** Descriptors of this process that refer to `path` (device and inode), with their access mode from /proc/self/fdinfo. */
export function descriptorsOf(path: string): { fd: number; accmode: number }[] {
  const target = statSync(path, { bigint: true })
  const found: { fd: number; accmode: number }[] = []
  for (const name of readdirSync("/proc/self/fd")) {
    try {
      const stats = statSync(`/proc/self/fd/${name}`, { bigint: true })
      if (stats.dev !== target.dev || stats.ino !== target.ino) continue
      const flags = /flags:\s+([0-7]+)/.exec(readFileSync(`/proc/self/fdinfo/${name}`, "utf8"))
      found.push({ fd: Number(name), accmode: flags ? parseInt(flags[1]!, 8) & 3 : -1 })
    } catch { /* a descriptor that closed meanwhile (the directory handle of this listing) */ }
  }
  return found
}

export type FileState = Readonly<{ ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }>
export function fileState(path: string): FileState {
  const stats = statSync(path, { bigint: true })
  return { ino: stats.ino, size: stats.size, mtimeNs: stats.mtimeNs, ctimeNs: stats.ctimeNs }
}

/** SHA-256 of files computed by a separate process: opening them here would close descriptors of the same inodes and drop the holder's POSIX locks. */
export function hashFiles(paths: readonly string[]): string[] {
  const script = 'const { createHash } = require("node:crypto"); const { readFileSync } = require("node:fs"); console.log(JSON.stringify(process.argv.slice(1).map(p => createHash("sha256").update(readFileSync(p)).digest("hex"))))'
  const result = Bun.spawnSync([process.execPath, "-e", script, ...paths], { stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(`hashFiles: exit ${result.exitCode}: ${result.stderr.toString()}`)
  return JSON.parse(result.stdout.toString()) as string[]
}
