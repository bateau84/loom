/**
 * ADR-011 sections 3-5 and ADR-012 sections 1-2: one read-only placement snapshot of the OpenCode database that THIS process's own
 * host connection holds open (Linux, a reviewed build of a profiled version, `serve --stdio`, default data path = "P1").
 *
 * Importing this module performs no I/O (every effect sits behind `PlacementHost`, built only by `realPlacementHost()`). It must run
 * INSIDE the host process: section 3 proves a live WAL connection through this process's own `/proc/self/fd` and the `/proc/locks`
 * rows owned by `process.pid`. Not service mode, not P2.
 *
 * The serving build is judged by the SHA-256 of `/proc/self/exe`, which the kernel resolves to the running file however it was
 * reached: the executable's location, name, launcher, symlinks, wrapper scripts, package manager and `PATH` order are never
 * compared, and the first `/proc/self/cmdline` element (the program's own path and name) is ignored. The database path is derived
 * exactly as the host derives it, from the verified build's channel; nothing is inferred from which files happen to be open.
 *
 * Exercise: `const b = await bindPlacementReader({ workspaceID: undefined, lifetime, app: ctx.app })`, then `b.bound && b.reader.read(ids)`
 * (synchronous), `reader.dispose()` on owner shutdown, `reader.engine` for the executed SQLite version. Fault injection for
 * qualification lives in `placement-qualification.ts`, which production code must not import. The repository modules this one
 * imports are the frozen host profile table (`host-version.ts`) and the two fixed-statement lookups it runs inside its snapshot
 * (`placement-lookup.ts`, `dispatch-recipient-lookup.ts`); those import nothing that imports this module.
 *
 * ONE reader, three snapshot operations, one lifecycle (ADR-011 section 4, ARS-023 B3-B5, ARS-024 section 8). Every operation runs
 * the same steps in the same synchronous turn, with the same section 3 proof before the open and again after the close, the same
 * statement tracking, finalization, ROLLBACK, `close(true)`, release check and complete latch set:
 *   - `read(ids)`: the placement rows of up to 50 Sessions (steps 1-8).
 *   - `readLookup(request, projectID)`: the same snapshot, plus the F2 optional lookup run at step 7 (after the step 6 rows, before
 *     `PRAGMA journal_mode`) on this connection. Its results are provisional and are released only after the whole read is available.
 *   - `readRecipients(session, candidates)`: a SEPARATE snapshot (ARS-023 N_B) with its own request: steps 1-5, no step 6 (it needs no
 *     row of the selected Session, and reads none), the reported-recipient lookup R1-R4 at step 7, then steps 7-8. Its authority is
 *     the recipient batch, not placement admission: it returns no placement row and runs no placement-rows statement.
 * Every statement of every operation, the lookup's included, is prepared in ONE place, checked against that operation's own closed
 * list, tracked for the close recovery, and bound only with a string, null, or a safe integer. A finalize that throws on any of them
 * marks the connection faulted AT THAT INSTANT, so no later outcome (a refused journal-mode statement, a busy COMMIT, a throw from the
 * lookup) can hide it, and the optional work stops: nothing more is prepared on its behalf. The lookups never see the connection, only
 * `prepare` or `exec`, and never close, roll back, latch or release anything.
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
import { isDispatchSql, readReportedRecipients, type DispatchBatchResult, type DispatchCandidate, type DispatchFailure } from "./dispatch-recipient-lookup.js"
import { hostProfile, type HostProfile, type ReviewedBuild } from "./host-version.js"
import { CHILD_SQL, LOOKUP_SQL, placementLookup, type LookupRequest, type LookupResult, type SnapshotView } from "./placement-lookup.js"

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
const ROWS_SQL: ReadonlySet<string> = new Set(Array.from({ length: MAX_IDS }, (_, index) => placementRowsSql(index + 1)))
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
 * separate snapshot: it adds exactly R1-R4 and removes the placement rows statement, which it never runs. Nothing else reaches SQLite through any operation.
 */
type Allowed = (sql: string) => boolean
const memoryOnly: Allowed = isMemorySql
const placementOnly: Allowed = isPlacementSql
const withLookup = (kind: LookupRequest["kind"]): Allowed => {
  const lookup = kind === "ordinary" ? LOOKUP_SQL : CHILD_SQL
  return sql => isPlacementSql(sql) || sql === lookup
}
const forRecipients: Allowed = sql => (isPlacementSql(sql) && !ROWS_SQL.has(sql)) || isDispatchSql(sql)
/** The four closed lists (the `:memory:` connection's and the three file operations'), exported so a test can state each one exactly. The reader applies them at its one prepare; nothing else uses them. */
export const SNAPSHOT_ALLOWLISTS = Object.freeze({ memory: memoryOnly, placement: placementOnly, lookup: withLookup, recipients: forRecipients })

export type FileIdentity = Readonly<{ dev: bigint; ino: bigint }>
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
  | "stopped" | "platform" | "owner-placed" | "unsupported-host" | "unsupported-launch" | "unsupported-config" | "artifact" | "data-directory"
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
  readLookup(request: LookupRequest, projectID: string): LookupRead
  /** One synchronous snapshot for 1 to 50 reported-recipient candidates of the selected Session; reads no placement row. Never throws. */
  readRecipients(session: string, candidates: readonly DispatchCandidate[]): RecipientsResult
}>
export type PlacementBinding =
  | Readonly<{ bound: true; reader: SharedReader }>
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

/** P1: OPENCODE_DB, OPENCODE_DISABLE_CHANNEL_DB and OPENCODE_TEST_HOME unset; XDG_DATA_HOME unset or absolute. The host's data directory, or `undefined` outside P1. */
function dataDirectory(host: PlacementHost): string | undefined {
  if (host.env("OPENCODE_DB") !== undefined || host.env("OPENCODE_DISABLE_CHANNEL_DB") !== undefined || host.env("OPENCODE_TEST_HOME") !== undefined) return undefined
  const xdg = host.env("XDG_DATA_HOME")
  const root = xdg !== undefined ? xdg : isAbsolute(host.homedir()) ? join(host.homedir(), ".local", "share") : undefined
  if (root === undefined || !isAbsolute(root)) return undefined
  return join(root, "opencode")
}
/**
 * The host's own file-name rule (`packages/cli/src/database-path.ts:4-13`, identical at v2.5.1 and v2.6.1) under P1, where `OPENCODE_DB` and
 * `OPENCODE_DISABLE_CHANNEL_DB` are unset: the release channels share `opencode.db`; any other channel gets its own file.
 */
export function databaseFileName(channel: string): string {
  return ["latest", "dev", "beta", "next", "prod"].includes(channel) ? "opencode.db" : `opencode-${channel.replace(/[^a-zA-Z0-9._-]/g, "-")}.db`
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
function connect(open: () => PlacementDatabase, allowed: Allowed): Connection {
  const db = open()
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
type Used<T> = Readonly<{ closure: Closure }> & ({ ok: true; value: T } | { ok: false; reason: PlacementUnavailable })
function withConnection<T>(open: () => PlacementDatabase, allowed: Allowed, body: (connection: Connection) => T): Used<T> {
  let connection: Connection
  try { connection = connect(open, allowed) } catch (error) { return { ok: false, reason: classify(error, "open"), closure: "clean" } }
  let outcome: { ok: true; value: T } | { ok: false; reason: PlacementUnavailable }
  try { outcome = { ok: true, value: body(connection) } } catch (error) { outcome = { ok: false, reason: classify(error, "use") } }
  return { ...outcome, closure: connection.end() }
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] }
/** The profile's complete migration inventory: every ID must be applied, and none newer than the newest may be (ADR-011 section 4 step 4). */
type Inventory = Readonly<{ ids: readonly string[]; newest: string }>
const inventoryOf = (profile: HostProfile): Inventory => ({ ids: profile.migrationIDs, newest: profile.migrationIDs.reduce((newest, id) => (id > newest ? id : newest)) })

/**
 * `ids`: the Sessions of the step 6 placement rows, or `undefined` for the recipients snapshot, which has no step 6. `step7` is the one position a lookup may run: after step 6
 * (or step 5 when there is none) and before `PRAGMA journal_mode`, inside the open read transaction, once per snapshot. Whatever it returns is PROVISIONAL: it leaves this
 * function inside `value` and is released by the caller only after finalization, the close and every post-close check; a refusal anywhere after it discards it.
 */
function readSnapshot<T>(host: PlacementHost, connection: Connection, ids: readonly string[] | undefined, inventory: Inventory, evidence: Mutable<PlacementEvidence>,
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
  const migrations = connection.exec(PLACEMENT_SQL.migrations) // acquires the read snapshot
  const applied = new Set<string>()
  for (const row of migrations) {
    if (typeof row[0] !== "string") throw new Refusal("migration-inventory")
    applied.add(row[0])
  }
  if (migrations.length > 1000 || !inventory.ids.every(id => applied.has(id)) || [...applied].some(id => id > inventory.newest)) throw new Refusal("migration-inventory")
  const columnRows = connection.exec(PLACEMENT_SQL.sessionColumns)
  const columns = new Map<unknown, readonly unknown[]>(columnRows.map((row): [unknown, readonly unknown[]] => [row[0], row]))
  const declares = (name: string, type: string) => String(columns.get(name)?.[1]).toUpperCase() === type
  if (!declares("id", "TEXT") || columns.get("id")?.[2] !== 1 || !declares("project_id", "TEXT") || !declares("workspace_id", "TEXT") || !declares("directory", "TEXT") || !declares("time_updated", "INTEGER")) throw new Refusal("schema")
  const rows: PlacementRow[] = []
  if (ids !== undefined) {
    const requested = new Set(ids), seen = new Set<string>()
    for (const [id, projectID, workspaceType, directory, timeUpdated] of connection.exec(placementRowsSql(ids.length), ids)) {
      if (typeof id !== "string" || !requested.has(id) || seen.has(id) || typeof workspaceType !== "string" || (projectID !== null && typeof projectID !== "string")
        || (directory !== null && typeof directory !== "string") || typeof timeUpdated !== "number" || !Number.isSafeInteger(timeUpdated)) throw new Refusal("row-shape")
      seen.add(id)
      rows.push({ id, projectID, workspaceType, directory, timeUpdated })
    }
  }
  const pending = step7({ ids: ids ?? [], rows, columns: columnRows }, connection.participant)
  const mode = connection.exec(PLACEMENT_SQL.journalMode)[0]?.[0]
  if (typeof mode !== "string" || mode.toLowerCase() !== "wal") throw new Refusal("journal-mode")
  connection.exec(PLACEMENT_SQL.commit)
  return { rows, pending }
}

/**
 * The labels the host reports for itself (`ctx.app`). Untrusted by themselves: they select a profile and must agree with the reviewed
 * build, but the build is established by the executable's digest.
 */
export type HostLabels = Readonly<{ version: unknown; channel: unknown }>
export type PlacementOwner = Readonly<{ workspaceID: string | undefined; lifetime: AbortSignal; app: HostLabels }>

/** Production binding: always the real host. There is deliberately no host parameter here; see `bindPlacementReaderOnHost`. */
export function bindPlacementReader(owner: PlacementOwner): Promise<PlacementBinding> {
  return bindPlacementReaderOnHost(owner, realPlacementHost())
}

/**
 * QUALIFICATION AND TESTS ONLY. Binds on a caller-supplied host, which is the only way to inject faults. Nothing in `src/` except
 * `placement-qualification.ts` may import this (a test enforces it), and no configuration, environment variable or option of
 * `bindPlacementReader` reaches it.
 *
 * Owner setup (ADR-012 section 2), once, in this order; a failure leaves placement unbound with that reason and nothing is opened
 * before the engine probe: platform, an unplaced owner, a profile that lists `dashboard-placement` for the exact reported version,
 * the stdio launch form, P1 configuration, the executable's digest (streamed once) equal to a reviewed build of that profile whose
 * channel the host reports, the database path derived from that build's channel, and the engine probe, run once on a `:memory:`
 * connection before any read. A probe failure binds a reader that is already latched.
 */
export async function bindPlacementReaderOnHost(owner: PlacementOwner, host: PlacementHost): Promise<PlacementBinding> {
  const unbound = (reason: PlacementUnbound): PlacementBinding => ({ bound: false, reason })
  if (owner.lifetime.aborted) return unbound("stopped")
  if (host.platform !== "linux") return unbound("platform")
  if (owner.workspaceID !== undefined) return unbound("owner-placed")
  const profile = hostProfile(owner.app.version)
  if (!profile?.capabilities.includes("dashboard-placement")) return unbound("unsupported-host")
  if (!isStdioLaunch(host.cmdline())) return unbound("unsupported-launch")
  const data = dataDirectory(host)
  if (data === undefined) return unbound("unsupported-config")
  let digest: string
  try { digest = await host.executableSha256() } catch { return unbound("artifact") }
  const build: ReviewedBuild | undefined = profile.builds.find(candidate => candidate.sha256 === digest)
  if (!build || owner.app.channel !== build.channel) return unbound("artifact")
  const path = resolve(data, databaseFileName(build.channel))
  if (!canonicalDirectory(host, path)) return unbound("data-directory")
  if (owner.lifetime.aborted) return unbound("stopped")
  const inventory = inventoryOf(profile)

  const probe = withConnection(host.sqlite.openMemory, memoryOnly, connection => connection.exec(PLACEMENT_SQL.engineVersion)[0]?.[0])
  const sqliteVersion = probe.ok && typeof probe.value === "string" ? probe.value : undefined
  const failure: PlacementUnavailable | undefined =
    probe.closure === "close-failed" ? "close-failed"
    : probe.closure === "faulted" ? "lifecycle-failure"
    : !probe.ok ? probe.reason
    : sqliteVersion !== build.sqliteVersion ? "engine-version"
    : undefined
  const engine: PlacementEngine = Object.freeze({ ...(sqliteVersion !== undefined && { sqliteVersion }), ...(failure !== undefined && { failure }) })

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
    const refuse = (reason: PlacementUnavailable, latch = false): Taken<T> => {
      if (latch) latched = true
      return { available: false, result: { available: false, reason, latched: latched || disposed, evidence: { ...evidence } } }
    }
    // Per-read order (ADR section 4): gate, then the section 3 proof, then the placement connection. A read that stops before the last opens no connection.
    if (stopped()) return refuse("disposed")
    if (latched) return refuse("latched")
    if (running) return refuse("reentrant")
    if (ids !== undefined && (ids.length < 1 || ids.length > MAX_IDS || !ids.every(id => typeof id === "string" && id !== ""))) return refuse("invalid-ids")
    running = true
    try {
      if (host.platform !== "linux") return refuse("platform")
      if (!canonicalDirectory(host, path)) return refuse("data-directory")
      const before = prove(host, path)
      if (typeof before === "string") return refuse(before)
      evidence.files = { main: identityText(before.files.main), wal: identityText(before.files.wal), shm: identityText(before.files.shm) }
      if (stopped()) return refuse("disposed")
      const used = withConnection(() => host.sqlite.openReadOnly(path), allowed, connection => readSnapshot(host, connection, ids, inventory, evidence, step7))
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
      return refuse(reason ?? "internal-error", latch) // a failed snapshot always has a reason; the fallback only keeps the operation total
    } finally {
      running = false
    }
  }
  const read = (ids: readonly string[]): PlacementResult => snapshot(ids, placementOnly, () => undefined).result

  /**
   * The placement snapshot with the F2 lookup inside it. The lookup runs at step 7 and its results are provisional: `settle` is called here, once, with the reader's OWN
   * result after finalization, the close and every post-close check, so a read that is not available releases nothing, whatever the lookup read.
   */
  const readLookup = (request: LookupRequest, projectID: string): LookupRead => {
    let plan: ReturnType<typeof placementLookup> | undefined
    try { plan = placementLookup(request, projectID) } catch { plan = undefined }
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
    read,
    dispose: () => { disposed = true },
    state: () => (stopped() ? "disposed" : latched ? "latched" : "ready"),
  }
  return { bound: true, reader: { ...reader, readLookup, readRecipients } }
}
