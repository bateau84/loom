/**
 * ADR-011 sections 3-5: one read-only placement snapshot of the OpenCode 2.5.1
 * database that THIS process's own host connection holds open (Linux, stock
 * artifact, `serve --stdio`, default data path = "P1").
 *
 * UNCONNECTED CANDIDATE. Nothing imports this module; importing it performs no
 * I/O (every effect sits behind `PlacementHost`, built only by
 * `realPlacementHost()`). It must run INSIDE the host process: section 3 proves
 * a live WAL connection through this process's own `/proc/self/fd` and the
 * `/proc/locks` rows owned by `process.pid`. Not service mode, not P2.
 *
 * Exercise: `const b = await bindPlacementReader({ workspaceID: undefined, lifetime })`, then `b.bound && b.reader.read(ids)`
 * (synchronous), `reader.dispose()` on owner shutdown, `reader.engine` for the executed SQLite version. Fault injection for
 * qualification lives in `placement-qualification.ts`, which production code must not import. The module imports nothing
 * from this repository.
 *
 * What an external observer can see (no database file is ever opened by the
 * observer; this module never opens R, R-wal or R-shm itself, only SQLite does):
 *   - `bindPlacementReader`: reads `/proc/self/cmdline` and `/proc/self/exe`
 *     (one streaming SHA-256, once), then runs `SELECT sqlite_version()` once on a
 *     `:memory:` connection (no file). Never `/proc/self/environ`.
 *   - each `read`: gate, then `lstat` of R, R-wal, R-shm, R-journal; `/proc/self/fd`
 *     (readdir + stat through each link); `/proc/locks`; only then one bun:sqlite
 *     connection on R (O_RDONLY), finalized and closed with `close(true)` before
 *     `read` returns; `read` is synchronous (no `await`). A read that stops at the
 *     gate or at the proof creates no connection of any kind. After the close the
 *     proof is repeated and the `/proc/self/fd` entries of R-wal and R-shm are
 *     counted again: an extra entry is `close-residue`, an unreadable table or a
 *     lower count is `release-unverifiable` (both latched). No close return value
 *     is evidence of release.
 *   - nothing else: no timer, listener, background task or `await` after
 *     `bindPlacementReader` resolves; `dispose` and `state` touch no host.
 *   - results carry only fixed reason codes and non-path evidence
 *     (`PlacementEvidence`): the executed SQLite version, the two `fileControl`
 *     statuses and the read-back slot, the `journal_size_limit` value, and the
 *     `major:minor:inode` text of R, R-wal, R-shm (the form `/proc/locks`
 *     prints), so an observer can compare them with `/proc/<host pid>/fd`.
 */
import { Database, constants } from "bun:sqlite"
import { createHash } from "node:crypto"
import { createReadStream, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, resolve } from "node:path"

/** Qualified inputs (ADR-011 sections 1-2, 4; W0 `a2a0cf90`). */
export const PLACEMENT_QUALIFICATION = Object.freeze({
  /** SHA-256 of the stock opencode 2.5.1 Linux x86_64 executable; its channel is `latest`, so the database is `opencode.db`. */
  artifactSha256: "68a16c6e3c1ee6d1872bfdc8d5f42aeedfed863cfff3fc4a69e895678d9e025b",
  sqliteVersion: "3.53.4",
  /** The 75 migration IDs of `packages/core/src/database/migration.gen.ts` at OpenCode `d98c6c18`, oldest first. */
  migrationIDs: Object.freeze([
    "20260127222353_familiar_lady_ursula", "20260211171708_add_project_commands", "20260213144116_wakeful_the_professor",
    "20260225215848_workspace", "20260227213759_add_session_workspace_id", "20260228203230_blue_harpoon",
    "20260303231226_add_workspace_fields", "20260309230000_move_org_to_state", "20260312043431_session_message_cursor",
    "20260323234822_events", "20260410174513_workspace-name", "20260413175956_chief_energizer",
    "20260423070820_add_icon_url_override", "20260427172553_slow_nightmare", "20260428004200_add_session_path",
    "20260501142318_next_venus", "20260504145000_add_sync_owner", "20260507164347_add_workspace_time",
    "20260510033149_session_usage", "20260511000411_data_migration_state", "20260511173437_session-metadata",
    "20260601010001_normalize_storage_paths", "20260601202201_amazing_prowler", "20260602002951_lowly_union_jack",
    "20260602182828_add_project_directories", "20260603001617_session_message_projection_indexes",
    "20260603040000_session_message_projection_order", "20260603141458_session_input_inbox",
    "20260603160727_jittery_ezekiel_stane", "20260604172448_event_sourced_session_input",
    "20260605003541_add_session_context_snapshot", "20260605042240_add_context_epoch_agent",
    "20260611035744_credential", "20260611192811_lush_chimera", "20260612174303_project_dir_strategy",
    "20260622142730_simplify_session_context_epoch", "20260622170816_reset_v2_session_state",
    "20260622202450_simplify_session_input", "20260804233008_loose_psylocke", "20260805200742_import_legacy_credentials",
    "20260808023530_workspace_domain", "20260811161259_execution_claim_attempts", "20260812181746_session_inbox",
    "20260812213948_worktree", "20260819222447_session_viewed_state", "20260823191254_nullable_workspace_binding",
    "20260910120000_clear_v1_session_permission", "20260923013825_project_time_active",
    "20261007190000_azure_cli_external_credential", "20261010180456_project_time_archived",
    "20261024002554_session_allowance", "20261024175301_drop_session_allowance", "20261025123711_blob",
    "20261025154125_drop_session_pending", "20261026223005_schedule", "20261029002625_session_part",
    "20261029073502_session_time_busy", "20261029165540_schedule_checks", "20261030054400_job",
    "20261116043204_automation", "20261116181958_automation_event_position", "20261116213417_automation_active_index",
    "20261119211416_machine", "20261120004954_machine-key", "20261123115523_space", "20261125001949_artifact",
    "20261125002931_artifact-provider", "20261130201611_blob_catalog", "20261201211559_inbox_wake_on_restart",
    "20261202041631_blob_hash", "20261202051500_blob_hash_cleanup", "20261203211648_session_parent_time_updated",
    "20261206024613_codemode_repl", "20261206082423_codemode_repl_metadata", "20261209143635_add_env_secret",
  ] as const),
})
const NEWEST_MIGRATION = PLACEMENT_QUALIFICATION.migrationIDs.reduce((newest, id) => (id > newest ? id : newest))
const MAX_IDS = 50
const SHARED_FIRST = 1073741826 // SQLite SHARED_FIRST (PENDING_BYTE + 2)
const SHARED_LAST = 1073742335 // SHARED_FIRST + SHARED_SIZE (510) - 1
const SHM_DMS_BYTE = 128 // UNIX_SHM_DMS

/** Every statement this module may prepare. Nothing else reaches SQLite. */
export const PLACEMENT_SQL = Object.freeze({
  engineVersion: "SELECT sqlite_version()", // :memory: connection only, never the host database
  queryOnly: "PRAGMA query_only = 1",
  busyTimeout: "PRAGMA busy_timeout = 0",
  trustedSchema: "PRAGMA trusted_schema = 0",
  journalSizeLimit: "PRAGMA journal_size_limit", // read form only, never set
  begin: "BEGIN",
  migrations: "SELECT id FROM migration LIMIT 1001",
  sessionColumns: "SELECT name, type, pk FROM pragma_table_info('session_v2')",
  journalMode: "PRAGMA journal_mode", // read form only
  commit: "COMMIT",
  rollback: "ROLLBACK",
})
export const placementRowsSql = (count: number) =>
  `SELECT id, project_id, typeof(workspace_id), directory, time_updated FROM session_v2 WHERE id IN (${Array.from({ length: count }, () => "?").join(", ")})`
const ALLOWED_SQL: ReadonlySet<string> = new Set([
  ...Object.values(PLACEMENT_SQL),
  ...Array.from({ length: MAX_IDS }, (_, index) => placementRowsSql(index + 1)),
])
export const isPlacementSql = (sql: string) => ALLOWED_SQL.has(sql)

export type FileIdentity = Readonly<{ dev: bigint; ino: bigint }>
export type FileFacts = FileIdentity & Readonly<{ regular: boolean; uid: number; mode: number; size: bigint }>
export interface PlacementStatement { values(...params: string[]): unknown[][]; finalize(): void }
export interface PlacementDatabase {
  prepare(sql: string): PlacementStatement
  fileControl(op: number, arg: Int32Array): number
  close(throwOnError: boolean): void
}
export type PlacementSqlite = Readonly<{
  persistWalOp: number
  openReadOnly(path: string): PlacementDatabase
  openMemory(): PlacementDatabase
}>
export type PlacementEnvName = "OPENCODE_DB" | "OPENCODE_DISABLE_CHANNEL_DB" | "OPENCODE_TEST_HOME" | "XDG_DATA_HOME"
/** Every effect of this module. Tests and the W3 reviewer's fault injection replace parts of it. */
export type PlacementHost = Readonly<{
  platform: string
  pid: number
  uid: number
  homedir(): string
  env(name: PlacementEnvName): string | undefined
  cmdline(): readonly string[]
  executableSha256(): Promise<string>
  realpath(path: string): string
  lstat(path: string): FileFacts | undefined
  /** Device and inode of every open descriptor of this process. */
  descriptorTargets(): readonly FileIdentity[]
  /** Raw `/proc/locks`. */
  locks(): string
  sqlite: PlacementSqlite
}>

export function realPlacementHost(): PlacementHost {
  return {
    platform: process.platform,
    pid: process.pid,
    uid: process.getuid?.() ?? -1,
    homedir: () => homedir(),
    env: name => process.env[name],
    cmdline: () => {
      const parts = readFileSync("/proc/self/cmdline", "utf8").split("\0")
      if (parts[parts.length - 1] === "") parts.pop()
      return parts
    },
    executableSha256: async () => {
      const hash = createHash("sha256")
      for await (const chunk of createReadStream("/proc/self/exe")) hash.update(chunk)
      return hash.digest("hex")
    },
    realpath: path => realpathSync(path),
    lstat: path => {
      const stats = lstatSync(path, { bigint: true, throwIfNoEntry: false })
      return stats && { dev: stats.dev, ino: stats.ino, regular: stats.isFile(), uid: Number(stats.uid), mode: Number(stats.mode), size: stats.size }
    },
    descriptorTargets: () => {
      const targets: FileIdentity[] = []
      for (const name of readdirSync("/proc/self/fd")) {
        try {
          const stats = statSync(`/proc/self/fd/${name}`, { bigint: true, throwIfNoEntry: false })
          if (stats) targets.push({ dev: stats.dev, ino: stats.ino })
        } catch {
          // A descriptor that cannot be stat'ed (closed meanwhile, anonymous inode) cannot be one of the three database files; absence still fails section 3.
        }
      }
      return targets
    },
    locks: () => readFileSync("/proc/locks", "utf8"),
    sqlite: {
      persistWalOp: constants.SQLITE_FCNTL_PERSIST_WAL,
      openReadOnly: path => new Database(path, { readonly: true, create: false }),
      openMemory: () => new Database(":memory:"),
    },
  }
}

export type PlacementUnbound =
  | "stopped" | "platform" | "owner-placed" | "unsupported-launch" | "unsupported-config" | "data-directory" | "artifact"
export type PlacementUnavailable =
  | "disposed" | "latched" | "reentrant" | "invalid-ids" | "platform" | "engine-version" | "data-directory"
  | "file-identity" | "descriptors" | "locks" | "proc-unreadable"
  | "open-failed" | "busy" | "persist-wal" | "journal-size-limit"
  | "migration-inventory" | "schema" | "journal-mode" | "row-shape" | "sqlite-error" | "internal-error"
  | "lifecycle-failure" | "close-failed" | "close-residue" | "release-unverifiable" | "post-close-identity" | "post-close-locks"
export type PlacementRow = Readonly<{
  id: string
  projectID: string | null
  /** SQLite `typeof(workspace_id)`: `"null"` means no workspace. Interpreting it is section 6, not this module. */
  workspaceType: string
  directory: string | null
  timeUpdated: number
}>
export type PlacementEvidence = Readonly<{
  sqliteVersion?: string
  persistWal?: Readonly<{ setStatus: number; queryStatus: number; flag: number }>
  journalSizeLimit?: number
  /** `major:minor:inode`, as `/proc/locks` prints them. */
  files?: Readonly<{ main: string; wal: string; shm: string }>
  /** Release check (section 4 step 8): `/proc/self/fd` entries whose identity is R-wal / R-shm, sampled before the open and after the close. */
  release?: Readonly<{ wal: Readonly<{ before: number; after: number }>; shm: Readonly<{ before: number; after: number }> }>
}>
export type PlacementResult =
  | Readonly<{ available: true; rows: readonly PlacementRow[]; evidence: PlacementEvidence }>
  | Readonly<{ available: false; reason: PlacementUnavailable; latched: boolean; evidence: PlacementEvidence }>
/** The owner-setup engine probe (ADR-011 section 1 item 3): the executed `sqlite_version()`, or why the source latched at birth. */
export type PlacementEngine = Readonly<{ sqliteVersion?: string; failure?: PlacementUnavailable }>
export type PlacementReader = Readonly<{
  engine: PlacementEngine
  /** One synchronous snapshot of at most 50 Session IDs. Never throws. */
  read(ids: readonly string[]): PlacementResult
  /** Latches the source unavailable for the owner's lifetime, before anything else. */
  dispose(): void
  state(): "ready" | "latched" | "disposed"
}>
export type PlacementBinding =
  | Readonly<{ bound: true; reader: PlacementReader }>
  | Readonly<{ bound: false; reason: PlacementUnbound }>

/** `serve --stdio`, optionally `--port <digits>` and `--hostname <value>`, nothing else (ADR section 1 part 4; service mode is not P1). */
function isStdioLaunch(cmdline: readonly string[]): boolean {
  const args = cmdline.slice(1)
  if (args[0] !== "serve") return false
  let stdio = false, port = false, hostname = false
  for (let index = 1; index < args.length; index++) {
    const arg = args[index]
    if (arg === "--stdio") { if (stdio) return false; stdio = true; continue }
    const flag = arg === "--port" || arg?.startsWith("--port=") ? "port" : arg === "--hostname" || arg?.startsWith("--hostname=") ? "hostname" : undefined
    if (!flag || (flag === "port" ? port : hostname)) return false
    const value = arg?.includes("=") ? arg.slice(arg.indexOf("=") + 1) : args[++index]
    if (value === undefined || value === "" || value.startsWith("-") || (flag === "port" && !/^\d+$/.test(value))) return false
    if (flag === "port") port = true; else hostname = true
  }
  return stdio
}

/** P1: OPENCODE_DB, OPENCODE_DISABLE_CHANNEL_DB and OPENCODE_TEST_HOME unset; XDG_DATA_HOME unset or absolute. Same path functions as the host. */
function defaultDatabasePath(host: PlacementHost): string | undefined {
  if (host.env("OPENCODE_DB") !== undefined || host.env("OPENCODE_DISABLE_CHANNEL_DB") !== undefined || host.env("OPENCODE_TEST_HOME") !== undefined) return undefined
  const xdg = host.env("XDG_DATA_HOME")
  const root = xdg !== undefined ? xdg : isAbsolute(host.homedir()) ? join(host.homedir(), ".local", "share") : undefined
  if (root === undefined || !isAbsolute(root)) return undefined
  return resolve(join(root, "opencode"), "opencode.db")
}
function canonicalDirectory(host: PlacementHost, path: string): boolean {
  try { return host.realpath(dirname(path)) === dirname(path) } catch { return false }
}

const makedev = (major: bigint, minor: bigint) => ((major & 0xfffn) << 8n) | (minor & 0xffn) | ((minor & ~0xffn) << 12n) | ((major & ~0xfffn) << 32n)
const identityText = (id: FileIdentity) => {
  const major = ((id.dev >> 8n) & 0xfffn) | ((id.dev >> 32n) & ~0xfffn), minor = (id.dev & 0xffn) | ((id.dev >> 12n) & ~0xffn)
  return `${major.toString(16).padStart(2, "0")}:${minor.toString(16).padStart(2, "0")}:${id.ino}`
}
const same = (left: FileIdentity, right: FileIdentity) => left.dev === right.dev && left.ino === right.ino
/** `waiting` is the `->` prefix: a blocked request that holds nothing and must never count as a held lock. */
type LockRow = Readonly<{ waiting: boolean; pid: number; id: FileIdentity; kind: string; mode: string; start: number; end: number }>
const LOCK_LINE = /^\s*\d+:\s+(->\s+)?(\S+)\s+\S+\s+(\S+)\s+(\d+)\s+([0-9a-f]+):([0-9a-f]+):(\d+)\s+(\d+)\s+(\d+|EOF)\s*$/i
function parseLocks(text: string): LockRow[] {
  const rows: LockRow[] = []
  for (const line of text.split("\n")) {
    const match = LOCK_LINE.exec(line)
    if (!match) continue
    rows.push({
      waiting: match[1] !== undefined, kind: match[2]!, mode: match[3]!, pid: Number(match[4]),
      id: { dev: makedev(BigInt(`0x${match[5]}`), BigInt(`0x${match[6]}`)), ino: BigInt(match[7]!) },
      start: Number(match[8]), end: match[9]!.toUpperCase() === "EOF" ? Infinity : Number(match[9]),
    })
  }
  return rows
}

type Files = Readonly<{ main: FileIdentity; wal: FileIdentity; shm: FileIdentity }>
/** `/proc/self/fd` entries per file, for the release check of section 4 step 8. */
type Counts = Readonly<{ wal: number; shm: number }>
type Proof = Readonly<{ files: Files; rows: readonly string[]; counts: Counts }>
type ProofRefusal = "file-identity" | "descriptors" | "locks" | "proc-unreadable"

/** Section 3 file facts: R, R-wal and R-shm are regular, ours, not group/world-writable, R is not empty, and no rollback journal exists. */
function filesAreSound(main: FileFacts | undefined, wal: FileFacts | undefined, shm: FileFacts | undefined, journal: FileFacts | undefined, uid: number): boolean {
  if (!main || !wal || !shm || journal) return false
  for (const file of [main, wal, shm]) if (!file.regular || file.uid !== uid || (file.mode & 0o022) !== 0) return false
  return main.size > 0n
}
function readFacts(host: PlacementHost, path: string): readonly [FileFacts | undefined, FileFacts | undefined, FileFacts | undefined, FileFacts | undefined] | undefined {
  try { return [host.lstat(path), host.lstat(`${path}-wal`), host.lstat(`${path}-shm`), host.lstat(`${path}-journal`)] } catch { return undefined }
}
function descriptorCounts(targets: readonly FileIdentity[], files: Files): Counts {
  return { wal: targets.filter(target => same(target, files.wal)).length, shm: targets.filter(target => same(target, files.shm)).length }
}
/** This process's held (not waiting) lock rows on R and R-shm, as stable text, or `undefined` when either required row is missing. */
function ownLockRows(lockText: string, host: PlacementHost, files: Files): readonly string[] | undefined {
  const own = parseLocks(lockText).filter(row => row.pid === host.pid && !row.waiting)
  const onMain = own.filter(row => same(row.id, files.main)), onShm = own.filter(row => same(row.id, files.shm))
  if (!onMain.some(row => row.kind === "POSIX" && row.mode === "READ" && row.start === SHARED_FIRST && row.end === SHARED_LAST)) return undefined
  if (!onShm.some(row => row.kind === "POSIX" && row.mode === "READ" && row.start === SHM_DMS_BYTE && row.end === SHM_DMS_BYTE)) return undefined
  return [...onMain, ...onShm].map(row => `${row.kind} ${row.mode} ${row.start}-${row.end} ${identityText(row.id)}`).sort()
}

/** Section 3, synchronous, with no Loom connection open. */
function prove(host: PlacementHost, path: string): Proof | ProofRefusal {
  const facts = readFacts(host, path)
  if (!facts || !filesAreSound(...facts, host.uid)) return "file-identity"
  const [main, wal, shm] = facts as readonly [FileFacts, FileFacts, FileFacts, undefined]
  let targets: readonly FileIdentity[], lockText: string
  try { targets = host.descriptorTargets(); lockText = host.locks() } catch { return "proc-unreadable" }
  if (![main, wal, shm].every(file => targets.some(target => same(target, file)))) return "descriptors"
  const files: Files = { main, wal, shm }
  const rows = ownLockRows(lockText, host, files)
  if (!rows) return "locks"
  return { files, rows, counts: descriptorCounts(targets, files) }
}

/**
 * Section 4 step 8, after the connection is closed: every independent finding is evaluated on its own, so a finding that does not
 * latch can never hide one that does. Identities, descriptors and lock rows are those sampled before the open (`before`), not whatever
 * now sits at the path.
 */
type Aftermath = Readonly<{
  /** More `/proc/self/fd` entries on R-wal or R-shm than before the open: Loom's connection still holds the WAL. */
  residue: boolean
  /**
   * Release cannot be shown: `/proc/self/fd` is unreadable after the close, or either count is lower than before the open (impossible under
   * the premises). Left to the next read, its pre-open sample would take a leaked descriptor as the baseline, so this latches too.
   */
  unverifiable: boolean
  /** A lost or changed host lock row on R or R-shm. */
  locksChanged: boolean
  /** Any other difference, or any evidence that could not be read: identity, journal, descriptors, `/proc`. */
  otherDifference: boolean
  counts?: Counts
}>
function inspectAfter(host: PlacementHost, path: string, before: Proof): Aftermath {
  let otherDifference = false, residue = false, unverifiable = false, locksChanged = false, counts: Counts | undefined
  const facts = readFacts(host, path)
  if (!facts || !filesAreSound(...facts, host.uid)) otherDifference = true
  else if (!same(facts[0]!, before.files.main) || !same(facts[1]!, before.files.wal) || !same(facts[2]!, before.files.shm)) otherDifference = true
  try {
    const targets = host.descriptorTargets()
    counts = descriptorCounts(targets, before.files)
    residue = counts.wal > before.counts.wal || counts.shm > before.counts.shm
    unverifiable = counts.wal < before.counts.wal || counts.shm < before.counts.shm
    if (!targets.some(target => same(target, before.files.main))) otherDifference = true
  } catch { unverifiable = true }
  try {
    const rows = ownLockRows(host.locks(), host, before.files)
    locksChanged = rows === undefined || rows.length !== before.rows.length || rows.some((row, index) => row !== before.rows[index])
  } catch { otherDifference = true }
  return { residue, unverifiable, locksChanged, otherDifference, ...(counts !== undefined && { counts }) }
}

class Refusal extends Error {
  constructor(readonly reason: PlacementUnavailable) { super(reason) }
}
function classify(error: unknown, stage: "open" | "use"): PlacementUnavailable {
  if (error instanceof Refusal) return error.reason
  const code = typeof error === "object" && error !== null ? Reflect.get(error, "code") : undefined
  if (typeof code === "string" && code.startsWith("SQLITE_BUSY")) return "busy"
  if (stage === "open") return "open-failed"
  return typeof code === "string" && code.startsWith("SQLITE") ? "sqlite-error" : "internal-error"
}

/**
 * `clean`; `faulted`: a finalize or rollback threw but the close did not; `close-failed`: `close(true)` threw, so the recovery ran.
 * Neither outcome says whether the connection was released: only the descriptor check after the close decides that (`close-residue`).
 */
type Closure = "clean" | "faulted" | "close-failed"
type Connection = Readonly<{ db: PlacementDatabase; exec(sql: string, params?: readonly string[]): unknown[][]; end(): Closure }>
/** Statements come from `db.prepare` (not the cached `db.query`), are checked against the allowlist, and are finalized right after use. */
function connect(open: () => PlacementDatabase): Connection {
  const db = open()
  const prepared: PlacementStatement[] = [] // every statement prepared on this connection, whether or not its finalize reported success
  let transactionOpen = false, faulted = false
  const exec = (sql: string, params: readonly string[] = []) => {
    if (!isPlacementSql(sql)) throw new Error("SQL is not on the placement allowlist")
    const statement = db.prepare(sql)
    prepared.push(statement)
    try {
      const rows = statement.values(...params)
      if (sql === PLACEMENT_SQL.begin) transactionOpen = true
      if (sql === PLACEMENT_SQL.commit || sql === PLACEMENT_SQL.rollback) transactionOpen = false
      return rows
    } finally {
      try { statement.finalize() } catch { faulted = true }
    }
  }
  /**
   * ROLLBACK if a transaction is open, then `close(true)`. Never throws. The latch is not the cleanup (ADR-011 section 4): if the close
   * throws, finalize every statement prepared on the connection (repeating a finalize is safe) and close once more in the same turn.
   * At the pinned Bun that second call is a no-op when the native close already ran, so neither return value is evidence of release.
   */
  const end = (): Closure => {
    if (transactionOpen) try { exec(PLACEMENT_SQL.rollback) } catch { faulted = true }
    try { db.close(true); return faulted ? "faulted" : "clean" } catch { /* recovery below */ }
    for (const statement of prepared) {
      try { statement.finalize() } catch { /* finalize is safe to repeat */ }
    }
    try { db.close(true) } catch { /* what remains open is found by the descriptor check, not by this call */ }
    return "close-failed"
  }
  return { db, exec, end }
}
type Used<T> = Readonly<{ closure: Closure }> & ({ ok: true; value: T } | { ok: false; reason: PlacementUnavailable })
function withConnection<T>(open: () => PlacementDatabase, body: (connection: Connection) => T): Used<T> {
  let connection: Connection
  try { connection = connect(open) } catch (error) { return { ok: false, reason: classify(error, "open"), closure: "clean" } }
  let outcome: { ok: true; value: T } | { ok: false; reason: PlacementUnavailable }
  try { outcome = { ok: true, value: body(connection) } } catch (error) { outcome = { ok: false, reason: classify(error, "use") } }
  return { ...outcome, closure: connection.end() }
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] }
function readSnapshot(host: PlacementHost, connection: Connection, ids: readonly string[], evidence: Mutable<PlacementEvidence>): PlacementRow[] {
  // Section 4 step 2. Bun rejects a typed array under 8 bytes; SQLite reads and writes the first int.
  const set = new Int32Array([1, 0]), query = new Int32Array([-1, 0])
  let setStatus: number, queryStatus: number
  try {
    setStatus = connection.db.fileControl(host.sqlite.persistWalOp, set)
    queryStatus = connection.db.fileControl(host.sqlite.persistWalOp, query)
  } catch {
    throw new Refusal("persist-wal")
  }
  evidence.persistWal = { setStatus, queryStatus, flag: query[0]! }
  if (setStatus !== 0 || queryStatus !== 0 || query[0] !== 1) throw new Refusal("persist-wal")
  connection.exec(PLACEMENT_SQL.queryOnly)
  connection.exec(PLACEMENT_SQL.busyTimeout)
  connection.exec(PLACEMENT_SQL.trustedSchema)
  const limit = connection.exec(PLACEMENT_SQL.journalSizeLimit)[0]?.[0]
  if (typeof limit === "number") evidence.journalSizeLimit = limit
  if (typeof limit !== "number" || !(limit < 0)) throw new Refusal("journal-size-limit")
  connection.exec(PLACEMENT_SQL.begin) // deferred: no snapshot yet
  const migrations = connection.exec(PLACEMENT_SQL.migrations) // acquires the read snapshot
  const applied = new Set<string>()
  for (const row of migrations) {
    if (typeof row[0] !== "string") throw new Refusal("migration-inventory")
    applied.add(row[0])
  }
  if (migrations.length > 1000 || !PLACEMENT_QUALIFICATION.migrationIDs.every(id => applied.has(id)) || [...applied].some(id => id > NEWEST_MIGRATION)) throw new Refusal("migration-inventory")
  const columns = new Map<unknown, readonly unknown[]>(connection.exec(PLACEMENT_SQL.sessionColumns).map((row): [unknown, readonly unknown[]] => [row[0], row]))
  const declares = (name: string, type: string) => String(columns.get(name)?.[1]).toUpperCase() === type
  if (!declares("id", "TEXT") || columns.get("id")?.[2] !== 1 || !declares("project_id", "TEXT") || !declares("workspace_id", "TEXT") || !declares("directory", "TEXT") || !declares("time_updated", "INTEGER")) throw new Refusal("schema")
  const requested = new Set(ids), seen = new Set<string>(), rows: PlacementRow[] = []
  for (const [id, projectID, workspaceType, directory, timeUpdated] of connection.exec(placementRowsSql(ids.length), ids)) {
    if (typeof id !== "string" || !requested.has(id) || seen.has(id) || typeof workspaceType !== "string" || (projectID !== null && typeof projectID !== "string")
      || (directory !== null && typeof directory !== "string") || typeof timeUpdated !== "number" || !Number.isSafeInteger(timeUpdated)) throw new Refusal("row-shape")
    seen.add(id)
    rows.push({ id, projectID, workspaceType, directory, timeUpdated })
  }
  const mode = connection.exec(PLACEMENT_SQL.journalMode)[0]?.[0]
  if (typeof mode !== "string" || mode.toLowerCase() !== "wal") throw new Refusal("journal-mode")
  connection.exec(PLACEMENT_SQL.commit)
  return rows
}

/** Production binding: always the real host. There is deliberately no host parameter here; see `bindPlacementReaderOnHost`. */
export function bindPlacementReader(owner: Readonly<{ workspaceID: string | undefined; lifetime: AbortSignal }>): Promise<PlacementBinding> {
  return bindPlacementReaderOnHost(owner, realPlacementHost())
}

/**
 * QUALIFICATION AND TESTS ONLY. Binds on a caller-supplied host, which is the only way to inject faults. Nothing in `src/` except
 * `placement-qualification.ts` may import this (a test enforces it), and no configuration, environment variable or option of
 * `bindPlacementReader` reaches it.
 *
 * Owner setup (ADR section 1 parts 1-2 and 4-6, section 2 for P1), once. The environment is read once, here; the executable is
 * hashed once, here; then the engine probe of part 3 runs once, on a `:memory:` connection, before any read. A probe failure
 * binds a reader that is already latched.
 */
export async function bindPlacementReaderOnHost(
  owner: Readonly<{ workspaceID: string | undefined; lifetime: AbortSignal }>,
  host: PlacementHost,
): Promise<PlacementBinding> {
  const unbound = (reason: PlacementUnbound): PlacementBinding => ({ bound: false, reason })
  if (owner.lifetime.aborted) return unbound("stopped")
  if (host.platform !== "linux") return unbound("platform")
  if (owner.workspaceID !== undefined) return unbound("owner-placed")
  if (!isStdioLaunch(host.cmdline())) return unbound("unsupported-launch")
  const path = defaultDatabasePath(host)
  if (path === undefined) return unbound("unsupported-config")
  if (!canonicalDirectory(host, path)) return unbound("data-directory")
  let digest: string
  try { digest = await host.executableSha256() } catch { return unbound("artifact") }
  if (digest !== PLACEMENT_QUALIFICATION.artifactSha256) return unbound("artifact")
  if (owner.lifetime.aborted) return unbound("stopped")

  const probe = withConnection(host.sqlite.openMemory, connection => connection.exec(PLACEMENT_SQL.engineVersion)[0]?.[0])
  const sqliteVersion = probe.ok && typeof probe.value === "string" ? probe.value : undefined
  const failure: PlacementUnavailable | undefined =
    probe.closure === "close-failed" ? "close-failed"
    : probe.closure === "faulted" ? "lifecycle-failure"
    : !probe.ok ? probe.reason
    : sqliteVersion !== PLACEMENT_QUALIFICATION.sqliteVersion ? "engine-version"
    : undefined
  const engine: PlacementEngine = Object.freeze({ ...(sqliteVersion !== undefined && { sqliteVersion }), ...(failure !== undefined && { failure }) })

  let latched = failure !== undefined, disposed = false, running = false
  // Engine-contract failures are properties of the linked library and cannot recover by retrying (ADR-011 "Complete latch set").
  const CONTRACT: ReadonlySet<PlacementUnavailable> = new Set(["persist-wal", "journal-size-limit"])
  const stopped = () => disposed || (owner.lifetime.aborted && (disposed = true))
  const read = (ids: readonly string[]): PlacementResult => {
    const evidence: Mutable<PlacementEvidence> = sqliteVersion === undefined ? {} : { sqliteVersion }
    const refuse = (reason: PlacementUnavailable, latch = false): PlacementResult => {
      if (latch) latched = true
      return { available: false, reason, latched: latched || disposed, evidence: { ...evidence } }
    }
    // Per-read order (ADR section 4): gate, then the section 3 proof, then the placement connection. A read that stops before the last opens no connection.
    if (stopped()) return refuse("disposed")
    if (latched) return refuse("latched")
    if (running) return refuse("reentrant")
    if (ids.length < 1 || ids.length > MAX_IDS || !ids.every(id => typeof id === "string" && id !== "")) return refuse("invalid-ids")
    running = true
    try {
      if (host.platform !== "linux") return refuse("platform")
      if (!canonicalDirectory(host, path)) return refuse("data-directory")
      const before = prove(host, path)
      if (typeof before === "string") return refuse(before)
      evidence.files = { main: identityText(before.files.main), wal: identityText(before.files.wal), shm: identityText(before.files.shm) }
      if (stopped()) return refuse("disposed")
      const snapshot = withConnection(() => host.sqlite.openReadOnly(path), connection => readSnapshot(host, connection, ids, evidence))
      // Everything below is evaluated whatever was found first, then combined: a finding that latches is never lost to one that does not.
      const after = inspectAfter(host, path, before)
      if (after.counts) evidence.release = { wal: { before: before.counts.wal, after: after.counts.wal }, shm: { before: before.counts.shm, after: after.counts.shm } }
      const contract = !snapshot.ok && CONTRACT.has(snapshot.reason)
      const latch = contract || snapshot.closure !== "clean" || after.residue || after.unverifiable || after.locksChanged
      // Reported reason, most serious first: a connection still holding the WAL, release that cannot be shown, a close that threw, a finalize/rollback that threw, a lost host lock, any other difference.
      const reason: PlacementUnavailable | undefined =
        after.residue ? "close-residue"
        : after.unverifiable ? "release-unverifiable"
        : snapshot.closure === "close-failed" ? "close-failed"
        : snapshot.closure === "faulted" ? "lifecycle-failure"
        : after.locksChanged ? "post-close-locks"
        : after.otherDifference ? "post-close-identity"
        : !snapshot.ok ? snapshot.reason
        : undefined
      if (reason === undefined && snapshot.ok) return { available: true, rows: snapshot.value, evidence: { ...evidence } }
      return refuse(reason ?? "internal-error", latch) // a failed snapshot always has a reason; the fallback only keeps `read` total
    } finally {
      running = false
    }
  }
  const reader: PlacementReader = {
    engine,
    read,
    dispose: () => { disposed = true },
    state: () => (stopped() ? "disposed" : latched ? "latched" : "ready"),
  }
  return { bound: true, reader }
}
