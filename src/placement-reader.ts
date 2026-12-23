/**
 * ADR-011 sections 3-5 under ADR-018 / ARS-026: one read-only placement snapshot of the OpenCode database that THIS process's own host connection holds
 * open (Linux, an unplaced owner, stdio or the stock `serve --service` launch, default data path = "P1"). No OpenCode release, version or executable digest is
 * compared: `ctx.app.version` is not an input of this module, and the channel only names the second candidate file (ARS-026 E6).
 *
 * Importing this module performs no I/O (every effect sits behind `PlacementHost`, built only by `realPlacementHost()`). It must run INSIDE the host
 * process: section 3 proves a live WAL connection through this process's own `/proc/self/fd` and the `/proc/locks` rows owned by `process.pid`. The
 * first `/proc/self/cmdline` element (the program's own path and name) is ignored. The executable's location, name, launcher,
 * package manager and `PATH` order are never compared.
 *
 * ONE thread (ARS-026 section 2, "Loom's connection stays on one thread"): the placement connection, the `:memory:` probe connection and every statement
 * prepared on them are created, used, finalized and closed on the thread that calls this module. Nothing here imports, creates or posts to a Worker.
 *
 * Exercise: `const b = await bindPlacementReader({ location: ctx.location, lifetime, app: ctx.app, observe })`, then `b.bound && b.reader.read(ids)`
 * (synchronous), `reader.dispose()` on owner shutdown, `reader.engine` for the executed SQLite version. Fault injection for qualification lives in
 * `placement-qualification.ts`, which production code must not import. The repository modules this one imports are the three fixed-statement lookups it
 * runs inside its snapshot (`placement-lookup.ts`, `dispatch-recipient-lookup.ts`, `dispatch-activity.ts`); those import nothing that imports this module.
 *
 * Owner setup (ARS-026 phase "setup", once, in this order; a failure leaves the reader unbound for the lifetime): E1 platform, E2 unplaced owner, E3
 * labels, E4 launch, E5 P1 configuration, E6 data directory and the two candidate names, E7 the section 3 proof on each candidate (exactly one must pass:
 * it becomes R), E17 no second SQLite library mapped, E8 the engine probe on `:memory:`. Nothing opens a SQLite connection before E8, and nothing opens R
 * before the first snapshot. A probe failure binds a reader that is already latched.
 *
 * ONE reader, four snapshot operations, one lifecycle (ADR-011 section 4, ARS-023 B3-B5, ARS-024 section 8). Every operation runs the same steps in the
 * same synchronous turn, with the same section 3 proof before the open and again after the close, the same statement tracking, finalization, ROLLBACK,
 * `close(true)`, release check and complete latch set:
 *   - `read(ids)`: the placement rows of up to 50 Sessions.
 *   - `readLookup(request, scope)`: the same snapshot, plus the F2 optional lookup run at step 7 (after the step 6 rows, before
 *     `PRAGMA journal_mode`) on this connection. Its results are provisional and are released only after the whole read is available.
 *   - `readRecipients(session, candidates)`: a SEPARATE snapshot (ARS-023 N_B) with its own request: no step 6 rows, the reported-recipient lookup R1-R4
 *     at step 7. Its authority is the recipient batch, not placement admission.
 *   - `readDispatches(calls, family, main)`: match native dispatch outcomes within that family and database identity.
 * Inside every snapshot (ARS-026 phase "snapshot"): E9 step 2 controls, E10 the migration table is readable (no list), E15 guard G1 (a `workspace` table
 * with `id`), E11 the five `session_v2` columns, E16 guard G2 (no other placement-like `session_v2` column), E12 row shape, E13 journal mode, E9 step 8.
 * Every statement of every operation is prepared in ONE place, checked against that operation's own closed list, tracked for the close recovery, and
 * bound only with a string, null, or a safe integer. A finalize that throws marks the connection faulted AT THAT INSTANT.
 *
 * What an external observer can see (this module never opens R, R-wal or R-shm itself, only SQLite does):
 *   - `bindPlacementReader`: reads `/proc/self/cmdline`; `lstat` of each candidate and its sidecars, `/proc/self/fd` and `/proc/locks` (E7);
 *     in service mode, resolve own SQLite shared-lock descriptor paths to reject another possible root. Then
 *     `/proc/self/maps`, a `stat` of `/proc/self/exe` (identity only, never read) and one streamed read of each other mapped executable file, searched
 *     only for SQLite's 16-byte header string and not kept (E17); then `SELECT sqlite_version()` once on a `:memory:` connection. Never `/proc/self/environ`.
 *   - each `read`: gate, then `lstat` of R, R-wal, R-shm, R-journal; `/proc/self/fd`; `/proc/locks`; only then one bun:sqlite connection on R
 *     (O_RDONLY), finalized and closed with `close(true)` before `read` returns; `read` is synchronous. After the close the proof is repeated and the
 *     `/proc/self/fd` entries of R-wal and R-shm are counted again: an extra entry is `close-residue`, an unreadable table or a lower count is
 *     `release-unverifiable` (both latched). No close return value is evidence of release.
 *   - nothing else: no timer, listener, background task or `await` after `bindPlacementReader` resolves; `dispose` and `state` touch no host.
 *   - results carry only fixed reason codes and non-path evidence (`PlacementEvidence`), plus, for E11 and E16 only, a bounded column name and
 *     declared type (`detail`).
 */
import { Database, constants } from "bun:sqlite"
import { constants as fsConstants, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import { open } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
import { dispatchActivity, isDispatchActivitySql, type DispatchReader } from "./dispatch-activity.js"
import { isDispatchSql, readReportedRecipients, type DispatchBatchResult, type DispatchCandidate, type DispatchFailure } from "./dispatch-recipient-lookup.js"
import type { AdmissionScope } from "./placement-admission.js"
import { CHILD_SQL, LOOKUP_SQL, placementLookup, type LookupRequest, type LookupResult, type SnapshotView } from "./placement-lookup.js"

const MAX_IDS = 50
const SHARED_FIRST = 1073741826 // SQLite SHARED_FIRST (PENDING_BYTE + 2)
const SHARED_LAST = 1073742335 // SHARED_FIRST + SHARED_SIZE (510) - 1
const SHM_DMS_BYTE = 128 // UNIX_SHM_DMS
/** ARS-026 constants. No configuration, environment variable, option or file changes them. */
const MAX_MIGRATION_ROWS = 1000 // E10
const MIN_SQLITE = Object.freeze({ minor: 53, patch: 4 }) // E8: 3.53.4 or later within SQLite 3
const OWNER_PLACEMENT_KEY = /workspace|placement/i // E2, over `ctx.location` keys
const PLACEMENT_COLUMN = /workspace|placement|location/i // E16 (guard G2), over `session_v2` column names; never narrowed to names seen so far
/** E17: SQLite's database header string, which every native SQLite implementation carries. */
export const SQLITE_HEADER: Buffer = Buffer.from("SQLite format 3\0", "latin1")
const SCAN_CHUNK = 1 << 20

/** Every statement this module may prepare. Nothing else reaches SQLite. */
export const PLACEMENT_SQL = Object.freeze({
  engineVersion: "SELECT sqlite_version()", // :memory: connection only, never the host database
  queryOnly: "PRAGMA query_only = 1",
  busyTimeout: "PRAGMA busy_timeout = 0",
  trustedSchema: "PRAGMA trusted_schema = 0",
  journalSizeLimit: "PRAGMA journal_size_limit", // read form only, never set
  begin: "BEGIN",
  migrations: "SELECT id FROM migration LIMIT 1001",
  workspaceColumns: "SELECT name FROM pragma_table_info('workspace')", // E15, guard G1
  sessionColumns: "SELECT name, type, pk FROM pragma_table_info('session_v2')",
  journalMode: "PRAGMA journal_mode", // read form only
  commit: "COMMIT",
  rollback: "ROLLBACK",
})
export const placementRowsSql = (count: number) =>
  `SELECT id, project_id, typeof(workspace_id), directory, time_updated FROM session_v2 WHERE id IN (${Array.from({ length: count }, () => "?").join(", ")})`
/**
 * The same statement with one more column, computed inside SQLite and used for grouping only (ADR-011 amendment, ARD-022 decision 3): `0` for SQL NULL `metadata`, else whether
 * valid JSON text has the key OpenCode stores a separate execution directory under (`1` or `0`), else NULL. It is run only when `session_v2.metadata` is declared `TEXT`; any other
 * schema runs `placementRowsSql`, and every row then reads as unchecked.
 */
export const placementRowsWithExecutionSql = (count: number) =>
  `SELECT id, project_id, typeof(workspace_id), directory, time_updated, CASE WHEN metadata IS NULL THEN 0 WHEN typeof(metadata)='text' AND json_valid(metadata) THEN json_type(metadata,'$."$opencode_experimental_cwd"') IS NOT NULL ELSE NULL END FROM session_v2 WHERE id IN (${Array.from({ length: count }, () => "?").join(", ")})`
const ROWS_SQL: ReadonlySet<string> = new Set(Array.from({ length: MAX_IDS }, (_, index) => [placementRowsSql(index + 1), placementRowsWithExecutionSql(index + 1)]).flat())
/**
 * ADR-011 section 8, "SQL allowlist, complete": on the placement (file) connection exactly the section 4 statements and ROLLBACK, and NOT the engine-version query; on the
 * separate `:memory:` connection `SELECT sqlite_version()` only. The two lists are disjoint, so neither connection can run the other's statements.
 */
const FILE_SQL: ReadonlySet<string> = new Set([...Object.values(PLACEMENT_SQL).filter(sql => sql !== PLACEMENT_SQL.engineVersion), ...ROWS_SQL])
/** The placement-connection list of ADR-011 section 4 (the `sqlite_version()` query is the memory connection's, not this one's). */
export const isPlacementSql = (sql: string) => FILE_SQL.has(sql)
/** The `:memory:` connection's one statement. */
export const isMemorySql = (sql: string) => sql === PLACEMENT_SQL.engineVersion

/**
 * The closed statement list of each operation (ADR-011 section 8). The placement operation admits ADR-011's own statements. `readLookup` adds exactly ONE of the two F2
 * statements, by request kind: the ordinary statement is not a way to read a reported child, and the guarded one is not a way to read ordinary Sessions. `readRecipients` is a
 * separate snapshot: it adds exactly R1-R4 and removes the placement rows statement, which it never runs. The dispatch history snapshot adds only three fixed probes for matched calls, deliveries and idle outcomes.
 */
type Allowed = (sql: string) => boolean
const memoryOnly: Allowed = isMemorySql
const placementOnly: Allowed = isPlacementSql
const withLookup = (kind: LookupRequest["kind"]): Allowed => {
  const lookup = kind === "ordinary" ? LOOKUP_SQL : CHILD_SQL
  return sql => isPlacementSql(sql) || sql === lookup
}
const forRecipients: Allowed = sql => (isPlacementSql(sql) && !ROWS_SQL.has(sql)) || isDispatchSql(sql)
const forHistory: Allowed = sql => (isPlacementSql(sql) && !ROWS_SQL.has(sql)) || isDispatchActivitySql(sql)
/** The closed lists (the `:memory:` connection's and the file operations'), exported so a test can state each one exactly. The reader applies them at its one prepare; nothing else uses them. */
export const SNAPSHOT_ALLOWLISTS = Object.freeze({ memory: memoryOnly, placement: placementOnly, lookup: withLookup, recipients: forRecipients, history: forHistory })

export type FileIdentity = Readonly<{ dev: bigint; ino: bigint }>
// Linux prints unsigned inode numbers in /proc/{locks,self/maps}. Bun can return
// the same 64 bits as a signed bigint from stat, including on overlay filesystems.
export const statIdentity = ({ dev, ino }: FileIdentity): FileIdentity => ({ dev, ino: BigInt.asUintN(64, ino) })
export type FileFacts = FileIdentity & Readonly<{ regular: boolean; uid: number; mode: number; size: bigint }>
/** A bound parameter: text, NULL or a safe integer. Nothing else is ever bound: no float, no bigint, no blob, no boolean (the reader checks it before the engine does). */
export type SnapshotBinding = string | number | null
export interface PlacementStatement { values(...params: SnapshotBinding[]): unknown[][]; finalize(): void }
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
/** E17's verdict on one mapped file: no header string, the header string, or the file could not be opened as that identity and read to its end. */
export type LoadedFileScan = "clean" | "sqlite" | "unreadable"
/** Every effect of this module. Tests and the W3 reviewer's fault injection replace parts of it. */
export type PlacementHost = Readonly<{
  platform: string
  pid: number
  uid: number
  homedir(): string
  env(name: PlacementEnvName): string | undefined
  cmdline(): readonly string[]
  /** Raw `/proc/self/maps` (E17). */
  maps(): string
  /** Device and inode of the running executable, `stat("/proc/self/exe")`: identity only, the file is never read (E17). */
  executableIdentity(): FileIdentity
  /** E17: open `path` read-only as a regular file whose identity is `expected`, and stream it once for `SQLITE_HEADER`. Nothing read is kept. */
  scanLoadedFile(path: string, expected: FileIdentity): Promise<LoadedFileScan>
  realpath(path: string): string
  lstat(path: string): FileFacts | undefined
  /** Device and inode of every open descriptor of this process. */
  descriptorTargets(): readonly FileIdentity[]
  /** Service only. Resolve every supplied locked identity from this process's descriptors or throw. */
  lockedFilePaths?(identities: readonly FileIdentity[]): readonly string[]
  /** Raw `/proc/locks`. */
  locks(): string
  sqlite: PlacementSqlite
}>

/**
 * The real E17 scan. `O_NOFOLLOW | O_NONBLOCK`: a mapping names its file by its resolved path, and a name that now leads to a link, a FIFO or a device
 * cannot be the mapped file, which the `fstat` identity check then refuses anyway. The file is read once, front to back, keeping only the last 15 bytes
 * of each chunk so a header string split across two chunks is still found. Any failure to open, identify or read it is `unreadable`, never `clean`.
 */
export async function scanForSqliteHeader(path: string, expected: FileIdentity): Promise<LoadedFileScan> {
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK)
    const stats = await handle.stat({ bigint: true })
    if (!stats.isFile() || !same(statIdentity(stats), expected)) return "unreadable"
    const keep = SQLITE_HEADER.length - 1
    const buffer = Buffer.alloc(keep + SCAN_CHUNK)
    let carried = 0
    for (;;) {
      const { bytesRead } = await handle.read(buffer, carried, SCAN_CHUNK, null)
      if (bytesRead === 0) return "clean"
      const filled = carried + bytesRead
      if (buffer.subarray(0, filled).includes(SQLITE_HEADER)) return "sqlite"
      carried = Math.min(keep, filled)
      buffer.copyWithin(0, filled - carried, filled)
    }
  } catch {
    return "unreadable"
  } finally {
    try { await handle?.close() } catch { /* the verdict is already decided; a failed close of a read-only library handle changes nothing */ }
  }
}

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
    maps: () => readFileSync("/proc/self/maps", "utf8"),
    executableIdentity: () => statIdentity(statSync("/proc/self/exe", { bigint: true })),
    scanLoadedFile: scanForSqliteHeader,
    realpath: path => realpathSync(path),
    lstat: path => {
      const stats = lstatSync(path, { bigint: true, throwIfNoEntry: false })
      return stats && { ...statIdentity(stats), regular: stats.isFile(), uid: Number(stats.uid), mode: Number(stats.mode), size: stats.size }
    },
    descriptorTargets: () => {
      const targets: FileIdentity[] = []
      for (const name of readdirSync("/proc/self/fd")) {
        try {
          const stats = statSync(`/proc/self/fd/${name}`, { bigint: true, throwIfNoEntry: false })
          if (stats) targets.push(statIdentity(stats))
        } catch {
          // A descriptor that cannot be stat'ed (closed meanwhile, anonymous inode) cannot be one of the three database files; absence still fails section 3.
        }
      }
      return targets
    },
    lockedFilePaths: identities => {
      const wanted = new Set(identities.map(identityText))
      const found = new Set<string>()
      const paths = new Set<string>()
      for (const name of readdirSync("/proc/self/fd")) {
        const fd = `/proc/self/fd/${name}`
        const stats = statSync(fd, { bigint: true, throwIfNoEntry: false })
        if (!stats?.isFile()) continue
        const id = statIdentity(stats)
        if (!wanted.has(identityText(id))) continue
        const path = realpathSync.native(fd)
        if (!same(id, statIdentity(lstatSync(path, { bigint: true })))) throw new Error("descriptor changed")
        found.add(identityText(id))
        paths.add(path)
      }
      if (found.size !== wanted.size) throw new Error("missing locked descriptor")
      return [...paths]
    },
    locks: () => readFileSync("/proc/locks", "utf8"),
    sqlite: {
      persistWalOp: constants.SQLITE_FCNTL_PERSIST_WAL,
      openReadOnly: path => new Database(path, { readonly: true, create: false }),
      openMemory: () => new Database(":memory:"),
    },
  }
}

/** Setup refusals (ARS-026 phase "setup"), plus `stopped` for a lifetime that ended first. */
export type PlacementUnbound =
  | "stopped" | "platform" | "owner-placed" | "unsupported-launch" | "unsupported-config" | "data-directory"
  | "database-not-held" | "database-ambiguous" | "proc-unreadable" | "sqlite-library" | "loaded-code-unreadable"
export type PlacementUnavailable =
  | "disposed" | "latched" | "reentrant" | "invalid-ids" | "platform" | "engine-version" | "data-directory"
  | "file-identity" | "descriptors" | "locks" | "proc-unreadable"
  | "open-failed" | "busy" | "persist-wal" | "journal-size-limit"
  | "migration-table" | "workspace-table" | "schema" | "placement-column" | "journal-mode" | "row-shape" | "sqlite-error" | "internal-error"
  | "lifecycle-failure" | "close-failed" | "close-residue" | "release-unverifiable" | "post-close-identity" | "post-close-locks"
/**
 * E11 and E16 only: the `session_v2` column that failed, if its name is 1 to 64 characters of `[A-Za-z0-9_]` (else `null`), and, for E11, its declared
 * type if that is 1 to 32 characters of `[A-Za-z0-9 ()_,]` (else `null`; `null` also when the column is missing). Never a row value, path or message.
 */
export type PlacementDetail = Readonly<{ column: string | null; found: string | null }>
export type PlacementRow = Readonly<{
  id: string
  projectID: string | null
  /** SQLite `typeof(workspace_id)`: `"null"` means no workspace. Interpreting it is section 6, not this module. */
  workspaceType: string
  directory: string | null
  timeUpdated: number
  /** `AdmissionRow.executionDirectory`: present only when the row statement with the execution column ran. Grouping only. */
  executionDirectory?: 0 | 1 | null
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
  | Readonly<{ available: false; reason: PlacementUnavailable; latched: boolean; evidence: PlacementEvidence; detail?: PlacementDetail }>
/** The owner-setup engine probe (ADR-011 section 1 item 3): the executed `sqlite_version()`, or why the source latched at birth. */
export type PlacementEngine = Readonly<{ sqliteVersion?: string; failure?: PlacementUnavailable }>
export type PlacementReader = Readonly<DispatchReader & {
  engine: PlacementEngine
  /** One synchronous snapshot of at most 50 Session IDs. Never throws. */
  read(ids: readonly string[]): PlacementResult
  /** Latches the source unavailable for the owner's lifetime, before anything else. */
  dispose(): void
  state(): "ready" | "latched" | "disposed"
}>
/**
 * Why a lookup carries no result although the read ran: `placement-unavailable` (the read itself was refused or failed any mandatory check: nothing is released, and the
 * placement result says why), or `native-records-conflict` (the request holds two records of one Session that disagree: nothing was read for it). Neither is absence: an
 * absent ID is an ID the lookup positively found nothing for, and these are cases where it could not look.
 */
export type LookupUnavailable = "placement-unavailable" | "native-records-conflict"
export type LookupOutcome =
  | Readonly<{ available: true; results: LookupResult }>
  | Readonly<{ available: false; reason: LookupUnavailable }>
/** The placement answer of the snapshot, byte-identical to what `read` returns for the same IDs, and the F2 lookup run inside it. */
export type LookupRead = Readonly<{ placement: PlacementResult; lookup: LookupOutcome }>

/** `dispatch-input`, `dispatch-schema`, `dispatch-error` and `dispatch-result` never latch (ARS-023 B5); a finalize failure is not one of them, it is the reader's own latch. */
export type OptionalDispatchFailure = Exclude<DispatchFailure, "lifecycle-failure">
export type RecipientBatch =
  | Readonly<{ released: true; recipients: readonly (string | null)[] }>
  | Readonly<{ released: false; failure: OptionalDispatchFailure }>
/**
 * `available: true`: the whole snapshot was clean (finalize, rollback, close and every post-close check), so the batch outcome is the lookup's own: the accepted results, or an
 * optional failure that released nothing. `available: false`: a mandatory outcome; whatever the lookup read was provisional and was discarded, and the reason is the reader's.
 */
export type RecipientsResult =
  | Readonly<{ available: true; batch: RecipientBatch; evidence: PlacementEvidence }>
  | Readonly<{ available: false; reason: PlacementUnavailable; latched: boolean; evidence: PlacementEvidence }>

/** What the owner binds: the plain reader the dashboard uses, and the two optional operations that share its one lifecycle. */
export type SharedReader = PlacementReader & Readonly<{
  /** One synchronous snapshot of the request's Sessions (1 to 50) with the F2 lookup run inside it. Never throws. */
  readLookup(request: LookupRequest, scope: AdmissionScope): LookupRead
  /** One synchronous snapshot for 1 to 50 reported-recipient candidates of the selected Session; reads no placement row. Never throws. */
  readRecipients(session: string, candidates: readonly DispatchCandidate[]): RecipientsResult
}>
export type PlacementBinding =
  | Readonly<{ bound: true; reader: SharedReader }>
  /** `element` is set for `unsupported-config` only: the first failing name of E5. */
  | Readonly<{ bound: false; reason: PlacementUnbound; element?: PlacementEnvName | "HOME" }>

/**
 * E2: `ctx.location` is an object, its `workspaceID` is absent or `undefined`, and no other own string key whose name contains `workspace` or `placement`
 * (any case) holds anything but `undefined`. A getter that throws, or anything that is not an object, refuses.
 */
function ownerIsUnplaced(location: unknown): boolean {
  if (typeof location !== "object" || location === null) return false
  try {
    if (Reflect.get(location, "workspaceID") !== undefined) return false
    for (const key of Reflect.ownKeys(location)) {
      if (typeof key === "string" && OWNER_PLACEMENT_KEY.test(key) && Reflect.get(location, key) !== undefined) return false
    }
    return true
  } catch {
    return false
  }
}

/** E4: ignore the executable. Only the stock service launch may use the extra service proof. */
function launchMode(cmdline: readonly string[]): "stdio" | "service" | undefined {
  const args = cmdline.slice(1)
  if (args.length === 2 && args[0] === "serve" && args[1] === "--service") return "service"
  if (args.filter(arg => arg === "--stdio").length === 1 && !args.includes("--service")) return "stdio"
}

/**
 * E5, P1 (ADR-011 section 1 item 5 and section 8's empty-value refusals): OPENCODE_DB, OPENCODE_DISABLE_CHANNEL_DB and OPENCODE_TEST_HOME unset;
 * XDG_DATA_HOME unset or absolute; otherwise an absolute home. The host's data directory, or the first failing name.
 */
function dataDirectory(host: PlacementHost): Readonly<{ data: string }> | Readonly<{ failing: PlacementEnvName | "HOME" }> {
  for (const name of ["OPENCODE_DB", "OPENCODE_DISABLE_CHANNEL_DB", "OPENCODE_TEST_HOME"] as const) if (host.env(name) !== undefined) return { failing: name }
  const xdg = host.env("XDG_DATA_HOME")
  if (xdg !== undefined) return isAbsolute(xdg) ? { data: join(xdg, "opencode") } : { failing: "XDG_DATA_HOME" }
  const home = host.homedir()
  return isAbsolute(home) ? { data: join(home, ".local", "share", "opencode") } : { failing: "HOME" }
}
/**
 * E6: the two names the host can give its database under P1 (`packages/cli/src/database-path.ts:4-13`): `opencode.db`, and, when the channel is a
 * non-empty string, `opencode-<channel>.db` with every character outside `[a-zA-Z0-9._-]` replaced by `-`. No list of release channels is kept: which
 * of the two the host uses is decided by the section 3 proof (E7), not by the channel.
 */
export function candidateFileNames(channel: unknown): readonly string[] {
  return typeof channel === "string" && channel !== "" ? ["opencode.db", `opencode-${channel.replace(/[^a-zA-Z0-9._-]/g, "-")}.db`] : ["opencode.db"]
}
function canonicalDirectory(host: PlacementHost, data: string): boolean {
  try { return host.realpath(data) === data } catch { return false }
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
function sharedDatabaseLock(row: LockRow): boolean {
  return row.kind === "POSIX" && row.mode === "READ" && row.start === SHARED_FIRST && row.end === SHARED_LAST
}
/** This process's held (not waiting) lock rows on R and R-shm, as stable text, or `undefined` when either required row is missing. */
function ownLockRows(lockText: string, host: PlacementHost, files: Files): readonly string[] | undefined {
  const own = parseLocks(lockText).filter(row => row.pid === host.pid && !row.waiting)
  const onMain = own.filter(row => same(row.id, files.main)), onShm = own.filter(row => same(row.id, files.shm))
  if (!onMain.some(sharedDatabaseLock)) return undefined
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
 * E7 at setup: ADR-011 section 3 on each candidate, with no Loom connection open. Exactly one must pass, and it is R for the lifetime. Unreadable
 * `/proc` on any candidate refuses (it cannot be shown that only one is held).
 */
function bindDatabase(host: PlacementHost, candidates: readonly string[], service: boolean): Readonly<{ path: string; main: FileIdentity }> | Readonly<{ refusal: "database-not-held" | "database-ambiguous" | "proc-unreadable" }> {
  const outcomes = candidates.map(path => ({ path, proof: prove(host, path) }))
  if (outcomes.some(outcome => outcome.proof === "proc-unreadable")) return { refusal: "proc-unreadable" }
  const held = outcomes.filter((outcome): outcome is { path: string; proof: Proof } => typeof outcome.proof !== "string")
  if (held.length === 0) return { refusal: "database-not-held" }
  if (held.length > 1) return { refusal: "database-ambiguous" }
  const { path, proof: { files: { main } } } = held[0]!
  if (service) {
    // The service can merge HOME/XDG_DATA_HOME *after* picking its data root. A
    // second connection at that new root must never stand in for the original.
    // Use descriptor paths only to veto an ambiguous or mismatched E7 result.
    // They can never add a candidate, and are discarded before the first open.
    try {
      const own = parseLocks(host.locks()).filter(row => row.pid === host.pid && !row.waiting && sharedDatabaseLock(row))
      if (!own.some(row => same(row.id, main))) return { refusal: "database-not-held" }
      const paths = host.lockedFilePaths!(own.map(row => row.id))
      const databases = new Set(paths.filter(p => /\/opencode(?:-[a-zA-Z0-9._-]+)?\.db$/.test(p)))
      if (databases.size > 1) return { refusal: "database-ambiguous" }
      if (!databases.has(path)) return { refusal: "database-not-held" }
    } catch { return { refusal: "proc-unreadable" } }
  }
  return { path, main }
}

/** `address perms offset dev inode [name]`, as `/proc/<pid>/maps` prints each mapping; the name may contain spaces. */
const MAPS_LINE = /^[0-9a-f]+-[0-9a-f]+\s+(\S{4})\s+[0-9a-f]+\s+([0-9a-f]+):([0-9a-f]+)\s+(\d+)(?:\s+(.*))?$/i
const NOT_A_FILE = /^\[(?:vdso|vsyscall|anon:[^\]]*)\]$/
/**
 * E17, single SQLite library: at setup, no executable mapping other than the running executable names a file that contains SQLite's header string.
 * The running executable is recognised by identity (`stat("/proc/self/exe")` against the line's own device and inode), so a replaced or ` (deleted)`
 * executable is still itself. Every other executable file mapping must open by its path as that identity and be read to its end; each identity is
 * scanned once. Anything that cannot be read, a deleted file and a `memfd` fail closed.
 */
async function loadedCodeHasOneSqlite(host: PlacementHost): Promise<"sqlite-library" | "loaded-code-unreadable" | undefined> {
  let text: string, executable: FileIdentity
  try { text = host.maps(); executable = host.executableIdentity() } catch { return "loaded-code-unreadable" }
  const files: { path: string; id: FileIdentity }[] = []
  const seen = new Set<string>()
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue
    const match = MAPS_LINE.exec(line)
    if (!match) return "loaded-code-unreadable"
    if (match[1]![2] !== "x") continue
    const name = (match[5] ?? "").trim()
    if (name === "" || NOT_A_FILE.test(name)) continue
    const id: FileIdentity = { dev: makedev(BigInt(`0x${match[2]}`), BigInt(`0x${match[3]}`)), ino: BigInt(match[4]!) }
    if (same(id, executable)) continue
    if (name.endsWith(" (deleted)") || name.startsWith("/memfd:")) return "loaded-code-unreadable"
    const key = `${id.dev}:${id.ino}`
    if (seen.has(key)) continue
    seen.add(key)
    files.push({ path: name, id })
  }
  for (const file of files) {
    let scan: LoadedFileScan
    try { scan = await host.scanLoadedFile(file.path, file.id) } catch { return "loaded-code-unreadable" }
    if (scan === "sqlite") return "sqlite-library"
    if (scan !== "clean") return "loaded-code-unreadable"
  }
  return undefined
}

/** E8: `sqlite_version()` is `3.<minor>.<patch>` and at least 3.53.4. */
export function engineVersionAdmitted(version: unknown): boolean {
  const match = typeof version === "string" ? /^3\.(\d+)\.(\d+)$/.exec(version) : null
  if (!match) return false
  const minor = Number(match[1]), patch = Number(match[2])
  return minor > MIN_SQLITE.minor || (minor === MIN_SQLITE.minor && patch >= MIN_SQLITE.patch)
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
  constructor(readonly reason: PlacementUnavailable, readonly detail?: PlacementDetail) { super(reason) }
}
const boundedColumn = (name: unknown): string | null => (typeof name === "string" && /^[A-Za-z0-9_]{1,64}$/.test(name) ? name : null)
const boundedType = (type: unknown): string | null => (typeof type === "string" && /^[A-Za-z0-9 ()_,]{1,32}$/.test(type) ? type : null)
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
/**
 * What a lookup is handed, and all of it: the reader's one prepare and its exec, nothing of the connection. Once any finalize on the connection has failed, neither prepares
 * anything more: the connection is already faulted, the read can only end unavailable and latched, and optional work must not add statements to it.
 */
type Participant = Readonly<{ prepare(sql: string): PlacementStatement; exec(sql: string, params?: readonly SnapshotBinding[]): unknown[][] }>
type Connection = Readonly<{ db: PlacementDatabase; exec(sql: string, params?: readonly SnapshotBinding[]): unknown[][]; participant: Participant; end(): Closure }>
export const isSnapshotBinding = (value: unknown): value is SnapshotBinding => value === null || typeof value === "string" || (typeof value === "number" && Number.isSafeInteger(value))
/**
 * Statements come from `db.prepare` (not the cached `db.query`), are checked against the operation's allowlist, are tracked for the close recovery the moment they exist, and are
 * finalized right after use. EVERY statement of the connection goes through the one `prepare` below, the reader's own and each lookup's, and its `finalize` is the one place a
 * finalize failure is recorded: it marks the connection faulted before it rethrows, so the latch condition exists from that instant whoever catches the throw and whatever the
 * connection is asked to do next. The marking does not depend on a later statement, on a caller's `finally`, or on a result being returned.
 */
function connect(openDatabase: () => PlacementDatabase, allowed: Allowed): Connection {
  const db = openDatabase()
  const prepared: PlacementStatement[] = [] // every statement prepared on this connection, whether or not its finalize reported success
  let transactionOpen = false, faulted = false
  const prepare = (sql: string): PlacementStatement => {
    if (!allowed(sql)) throw new Error("SQL is not on the operation's allowlist")
    const statement = db.prepare(sql)
    prepared.push(statement)
    return {
      values: (...params) => {
        if (!params.every(isSnapshotBinding)) throw new TypeError("a bound value is outside the contract") // fixed text: the value is never named
        return statement.values(...params)
      },
      finalize: () => {
        try { statement.finalize() } catch (error) { faulted = true; throw error }
      },
    }
  }
  const exec = (sql: string, params: readonly SnapshotBinding[] = []) => {
    const statement = prepare(sql)
    try {
      const rows = statement.values(...params)
      if (sql === PLACEMENT_SQL.begin) transactionOpen = true
      if (sql === PLACEMENT_SQL.commit || sql === PLACEMENT_SQL.rollback) transactionOpen = false
      return rows
    } finally {
      try { statement.finalize() } catch { /* the tracked finalize has already marked the connection faulted */ }
    }
  }
  const participant: Participant = {
    prepare: sql => { if (faulted) throw new Error("a finalize failed: nothing more is prepared"); return prepare(sql) },
    exec: (sql, params) => { if (faulted) throw new Error("a finalize failed: nothing more is prepared"); return exec(sql, params) },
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
  return { db, exec, participant, end }
}
type Failed = { ok: false; reason: PlacementUnavailable; detail?: PlacementDetail }
type Used<T> = Readonly<{ closure: Closure }> & ({ ok: true; value: T } | Failed)
function withConnection<T>(openDatabase: () => PlacementDatabase, allowed: Allowed, body: (connection: Connection) => T): Used<T> {
  let connection: Connection
  try { connection = connect(openDatabase, allowed) } catch (error) { return { ok: false, reason: classify(error, "open"), closure: "clean" } }
  let outcome: { ok: true; value: T } | Failed
  try { outcome = { ok: true, value: body(connection) } } catch (error) {
    outcome = { ok: false, reason: classify(error, "use"), ...(error instanceof Refusal && error.detail !== undefined && { detail: error.detail }) }
  }
  return { ...outcome, closure: connection.end() }
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] }
/** E11: the `session_v2` columns this module reads, in the order a failure is reported, with their declared types. */
const SESSION_COLUMNS: readonly (readonly [string, string])[] = [["id", "TEXT"], ["project_id", "TEXT"], ["workspace_id", "TEXT"], ["directory", "TEXT"], ["time_updated", "INTEGER"]]

/**
 * `ids`: the Sessions of the step 6 placement rows, or `undefined` for the recipients snapshot, which has no step 6. `step7` is the one position a lookup may run: after step 6
 * (or step 5 when there is none) and before `PRAGMA journal_mode`, inside the open read transaction, once per snapshot. Whatever it returns is PROVISIONAL: it leaves this
 * function inside `value` and is released by the caller only after finalization, the close and every post-close check; a refusal anywhere after it discards it.
 */
function readSnapshot<T>(host: PlacementHost, connection: Connection, ids: readonly string[] | undefined, evidence: Mutable<PlacementEvidence>,
  step7: (view: SnapshotView, participant: Participant) => T): Readonly<{ rows: PlacementRow[]; pending: T }> {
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
  // E10: acquires the read snapshot. The table must be readable; its contents are compared with no list.
  const migrations = connection.exec(PLACEMENT_SQL.migrations)
  if (migrations.length > MAX_MIGRATION_ROWS || !migrations.every(row => typeof row[0] === "string")) throw new Refusal("migration-table")
  // E15, guard G1 (fail closed): the table workspace placements refer to still has its `id`. A failing statement refuses too.
  let workspace: unknown[][]
  try { workspace = connection.exec(PLACEMENT_SQL.workspaceColumns) } catch { throw new Refusal("workspace-table") }
  if (!workspace.every(row => typeof row[0] === "string") || !workspace.some(row => row[0] === "id")) throw new Refusal("workspace-table")
  // E11: the five columns this module reads, with their declared types (case-insensitive) and `id` as the primary key.
  const columnRows = connection.exec(PLACEMENT_SQL.sessionColumns)
  const columns = new Map<unknown, readonly unknown[]>(columnRows.map((row): [unknown, readonly unknown[]] => [row[0], row]))
  for (const [name, type] of SESSION_COLUMNS) {
    const row = columns.get(name)
    const declared = row?.[1]
    if (row === undefined || typeof declared !== "string" || declared.toUpperCase() !== type || (name === "id" && row[2] !== 1))
      throw new Refusal("schema", { column: name, found: row === undefined ? null : boundedType(declared) })
  }
  // E16, guard G2 (fail closed): no other column whose name says workspace, placement or location; a name that cannot be read as a string refuses too.
  for (const row of columnRows) {
    const name = row[0]
    if (typeof name !== "string" || (name !== "workspace_id" && PLACEMENT_COLUMN.test(name))) throw new Refusal("placement-column", { column: boundedColumn(name), found: null })
  }
  const rows: PlacementRow[] = []
  if (ids !== undefined) {
    const requested = new Set(ids), seen = new Set<string>()
    // Grouping needs `metadata`; a schema that does not declare it as TEXT keeps the five-column statement, and every row then reads as unchecked.
    const withExecution = String(columns.get("metadata")?.[1]).toUpperCase() === "TEXT"
    const rowsSql = withExecution ? placementRowsWithExecutionSql(ids.length) : placementRowsSql(ids.length)
    for (const [id, projectID, workspaceType, directory, timeUpdated, execution] of connection.exec(rowsSql, ids)) {
      if (typeof id !== "string" || !requested.has(id) || seen.has(id) || typeof workspaceType !== "string" || (projectID !== null && typeof projectID !== "string")
        || (directory !== null && typeof directory !== "string") || typeof timeUpdated !== "number" || !Number.isSafeInteger(timeUpdated)) throw new Refusal("row-shape")
      seen.add(id)
      // The column never refuses a row: anything but 0 or 1 is "cannot be checked".
      rows.push(withExecution ? { id, projectID, workspaceType, directory, timeUpdated, executionDirectory: execution === 0 || execution === 1 ? execution : null }
        : { id, projectID, workspaceType, directory, timeUpdated })
    }
  }
  const pending = step7({ ids: ids ?? [], rows, columns: columnRows }, connection.participant)
  const mode = connection.exec(PLACEMENT_SQL.journalMode)[0]?.[0]
  if (typeof mode !== "string" || mode.toLowerCase() !== "wal") throw new Refusal("journal-mode")
  connection.exec(PLACEMENT_SQL.commit)
  return { rows, pending }
}

/**
 * The labels the host reports for itself (`ctx.app`). Neither is compared with anything: the channel names the second candidate file (E6), and the
 * version is not read by this module at all (ARS-026 "No element compares `ctx.app.version` with anything").
 */
export type HostLabels = Readonly<{ version: unknown; channel: unknown }>
/**
 * `location` is the host's `ctx.location` (E2). `observe`, when given, is told the result of every snapshot that passed the gate, synchronously,
 * before the operation returns; a throw from it is contained and changes nothing.
 */
export type PlacementOwner = Readonly<{ location: unknown; lifetime: AbortSignal; app: HostLabels; observe?(result: PlacementResult): void }>

/** Production binding: always the real host. There is deliberately no host parameter here; see `bindPlacementReaderOnHost`. */
export function bindPlacementReader(owner: PlacementOwner): Promise<PlacementBinding> {
  return bindPlacementReaderOnHost(owner, realPlacementHost())
}

/**
 * QUALIFICATION AND TESTS ONLY. Binds on a caller-supplied host, which is the only way to inject faults. Nothing in `src/` except
 * `placement-qualification.ts` may import this (a test enforces it), and no configuration, environment variable or option of
 * `bindPlacementReader` reaches it.
 *
 * Owner setup (ARS-026 section 2, phase "setup"), once, in the order E1, E2, E3, E4, E5, E6, E7, E17, E8; the first failure leaves placement unbound
 * with its reason. Nothing opens a SQLite connection before E8, and nothing opens R before the first snapshot. A probe failure binds a reader that is
 * already latched.
 */
export async function bindPlacementReaderOnHost(owner: PlacementOwner, host: PlacementHost): Promise<PlacementBinding> {
  const unbound = (reason: PlacementUnbound): PlacementBinding => ({ bound: false, reason })
  if (owner.lifetime.aborted) return unbound("stopped")
  if (host.platform !== "linux") return unbound("platform") // E1
  if (!ownerIsUnplaced(owner.location)) return unbound("owner-placed") // E2
  const channel = owner.app.channel // E3: read once
  let launch: ReturnType<typeof launchMode>
  try { launch = launchMode(host.cmdline()) } catch { return unbound("unsupported-launch") }
  const service = launch === "service"
  if (!launch || (service && !host.lockedFilePaths)) return unbound("unsupported-launch") // E4
  const directory = dataDirectory(host) // E5
  if ("failing" in directory) return { bound: false, reason: "unsupported-config", element: directory.failing }
  const data = directory.data
  if (!canonicalDirectory(host, data)) return unbound("data-directory") // E6
  const database = bindDatabase(host, candidateFileNames(channel).map(name => join(data, name)), service) // E7
  if ("refusal" in database) return unbound(database.refusal)
  const { path, main } = database
  const loaded = await loadedCodeHasOneSqlite(host) // E17
  if (loaded !== undefined) return unbound(loaded)
  if (owner.lifetime.aborted) return unbound("stopped")

  // E8, on its own :memory: connection: the first SQLite connection of the lifetime.
  const probe = withConnection(host.sqlite.openMemory, memoryOnly, connection => connection.exec(PLACEMENT_SQL.engineVersion)[0]?.[0])
  const sqliteVersion = probe.ok && typeof probe.value === "string" ? probe.value : undefined
  const failure: PlacementUnavailable | undefined =
    probe.closure === "close-failed" ? "close-failed"
    : probe.closure === "faulted" ? "lifecycle-failure"
    : !probe.ok ? probe.reason
    : !engineVersionAdmitted(sqliteVersion) ? "engine-version"
    : undefined
  const engine: PlacementEngine = Object.freeze({ ...(sqliteVersion !== undefined && { sqliteVersion }), ...(failure !== undefined && { failure }) })
  const observe = (result: PlacementResult) => { try { owner.observe?.(result) } catch { /* an observer never changes a snapshot's outcome */ } }

  let latched = failure !== undefined, disposed = false, running = false
  // Failures that latch whatever the closure says: engine-contract failures are properties of the linked library and cannot recover by retrying, and a finalize that threw
  // is a latch condition by itself (ADR-011 "Complete latch set"), also when it reaches this function as the reason a lookup stopped the snapshot.
  const LATCHING: ReadonlySet<PlacementUnavailable> = new Set(["persist-wal", "journal-size-limit", "lifecycle-failure"])
  const stopped = () => disposed || (owner.lifetime.aborted && (disposed = true))
  /** The provisional value is held only inside one `Taken`; it is released by the caller, and only from an available one. */
  type Taken<T> = Readonly<{ available: true; result: Extract<PlacementResult, { available: true }>; pending: T }> | Readonly<{ available: false; result: Extract<PlacementResult, { available: false }> }>
  /**
   * The one snapshot lifecycle. `ids` is the step 6 request (`undefined`: the recipients snapshot has none), `allowed` the operation's closed statement list and `step7` the
   * lookup that runs once, at the one position the ADR allows. Every operation returns through here, so there is one gate, one proof before and after, one latch set.
   */
  const snapshot = <T>(ids: readonly string[] | undefined, allowed: Allowed, step7: (view: SnapshotView, participant: Participant) => T): Taken<T> => {
    const evidence: Mutable<PlacementEvidence> = sqliteVersion === undefined ? {} : { sqliteVersion }
    const refuse = (reason: PlacementUnavailable, latch = false, detail?: PlacementDetail): Taken<T> => {
      if (latch) latched = true
      return { available: false, result: { available: false, reason, latched: latched || disposed, evidence: { ...evidence }, ...(detail !== undefined && { detail }) } }
    }
    // Per-read order (ADR section 4): gate, then the section 3 proof, then the placement connection. A read that stops before the last opens no connection.
    if (stopped()) return refuse("disposed")
    if (latched) return refuse("latched")
    if (running) return refuse("reentrant")
    if (ids !== undefined && (ids.length < 1 || ids.length > MAX_IDS || !ids.every(id => typeof id === "string" && id !== ""))) return refuse("invalid-ids")
    running = true
    let taken: Taken<T>
    try {
      taken = attempt()
    } finally {
      running = false
    }
    observe(taken.result)
    return taken
    function attempt(): Taken<T> {
      if (host.platform !== "linux") return refuse("platform")
      if (!canonicalDirectory(host, data)) return refuse("data-directory")
      const before = prove(host, path)
      if (typeof before === "string") return refuse(before)
      if (service && !same(before.files.main, main)) return refuse("file-identity", true)
      evidence.files = { main: identityText(before.files.main), wal: identityText(before.files.wal), shm: identityText(before.files.shm) }
      if (stopped()) return refuse("disposed")
      const used = withConnection(() => host.sqlite.openReadOnly(path), allowed, connection => readSnapshot(host, connection, ids, evidence, step7))
      // Everything below is evaluated whatever was found first, then combined: a finding that latches is never lost to one that does not.
      const after = inspectAfter(host, path, before)
      if (after.counts) evidence.release = { wal: { before: before.counts.wal, after: after.counts.wal }, shm: { before: before.counts.shm, after: after.counts.shm } }
      const contract = !used.ok && LATCHING.has(used.reason)
      const latch = contract || used.closure !== "clean" || after.residue || after.unverifiable || after.locksChanged
      // Reported reason, most serious first: a connection still holding the WAL, release that cannot be shown, a close that threw, a finalize/rollback that threw, a lost host lock, any other difference.
      const reason: PlacementUnavailable | undefined =
        after.residue ? "close-residue"
        : after.unverifiable ? "release-unverifiable"
        : used.closure === "close-failed" ? "close-failed"
        : used.closure === "faulted" ? "lifecycle-failure"
        : after.locksChanged ? "post-close-locks"
        : after.otherDifference ? "post-close-identity"
        : !used.ok ? used.reason
        : undefined
      if (reason === undefined && used.ok) return { available: true, result: { available: true, rows: used.value.rows, evidence: { ...evidence } }, pending: used.value.pending }
      // The column detail belongs to the snapshot's own refusal only, never to a post-close finding that outranks it.
      const detail = !used.ok && reason === used.reason ? used.detail : undefined
      return refuse(reason ?? "internal-error", latch, detail) // a failed snapshot always has a reason; the fallback only keeps the operation total
    }
  }
  const read = (ids: readonly string[]): PlacementResult => snapshot(ids, placementOnly, () => undefined).result

  /**
   * The placement snapshot with the F2 lookup inside it. The lookup runs at step 7 and its results are provisional: `settle` is called here, once, with the reader's OWN
   * result after finalization, the close and every post-close check, so a read that is not available releases nothing, whatever the lookup read.
   */
  const readLookup = (request: LookupRequest, scope: AdmissionScope): LookupRead => {
    let plan: ReturnType<typeof placementLookup> | undefined
    try { plan = placementLookup(request, scope) } catch { plan = undefined }
    if (plan === undefined) return { placement: snapshot([], placementOnly, () => undefined).result, lookup: { available: false, reason: "placement-unavailable" } } // not a request: no IDs, no snapshot
    const lookup = plan
    const taken = snapshot(lookup.ids, withLookup(request.kind), (view, participant) => lookup.inSnapshot(view, participant.exec))
    if (!taken.available) return { placement: taken.result, lookup: { available: false, reason: "placement-unavailable" } }
    if (taken.pending.conflict) return { placement: taken.result, lookup: { available: false, reason: "native-records-conflict" } }
    return { placement: taken.result, lookup: { available: true, results: taken.pending.settle(taken.result) } }
  }

  /**
   * The recipient-batch snapshot (ARS-023 N_B): its own request, no step 6 and so no placement row, R1-R4 at step 7. A lookup that reports a finalize failure stops the
   * snapshot as the latching lifecycle failure it is (the tracked finalize has already marked the connection, so the reason and the latch agree).
   */
  const optionalFailure = (failure: DispatchFailure): OptionalDispatchFailure => {
    if (failure === "lifecycle-failure") throw new Refusal("lifecycle-failure")
    return failure
  }
  const readRecipients = (session: string, candidates: readonly DispatchCandidate[]): RecipientsResult => {
    const taken = snapshot<RecipientBatch>(undefined, forRecipients, (_view, participant) => {
      const outcome: DispatchBatchResult = readReportedRecipients({ prepare: participant.prepare }, session, candidates)
      return outcome.ok ? { released: true, recipients: [...outcome.recipients] } : { released: false, failure: optionalFailure(outcome.failure) }
    })
    if (!taken.available) return { available: false, reason: taken.result.reason, latched: taken.result.latched, evidence: taken.result.evidence }
    return { available: true, batch: taken.pending, evidence: taken.result.evidence }
  }

  const reader: PlacementReader = {
    engine,
    readDispatches(calls, family, main) {
      const taken = snapshot(undefined, forHistory, (_view, participant) => dispatchActivity(participant.prepare, calls, family))
      if (taken.available && main && taken.result.evidence.files?.main === main) return taken.pending
    },
    read,
    dispose: () => { disposed = true },
    state: () => (stopped() ? "disposed" : latched ? "latched" : "ready"),
  }
  return { bound: true, reader: { ...reader, readLookup, readRecipients } }
}
