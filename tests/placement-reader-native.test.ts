// Mock-only checks of the ADR-011 sections 3-5 reader under ADR-018 / ARS-026 (the runtime data contract E1-E17). No database is opened: the host is a fake that
// reproduces the Bun/SQLite contracts the module depends on (typed-array size, status codes, close(true)
// force-finalizing every tracked statement, a connection holding R-wal and R-shm descriptors until it is really closed)
// and records every effect.
import { test, expect, describe } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { injectPlacementFault } from "../src/placement-qualification.js"
import { HOST_PROFILES, hostCapability, hostProfile } from "../src/host-version.js"
import {
  bindPlacementReader, bindPlacementReaderOnHost, candidateFileNames, engineVersionAdmitted, isMemorySql, isPlacementSql, PLACEMENT_SQL, placementRowsSql, scanForSqliteHeader, SQLITE_HEADER, statIdentity,
  type FileFacts, type FileIdentity, type HostLabels, type LoadedFileScan, type PlacementDatabase, type PlacementHost, type PlacementReader, type PlacementEnvName, type PlacementResult, type PlacementUnavailable, type PlacementUnbound, type SnapshotBinding,
} from "../src/placement-reader.js"

const PERSIST_WAL_OP = 10
const HOME = "/home/fixture"
const R = `${HOME}/.local/share/opencode/opencode.db`
const DEV = (0xfcn << 8n) | 1n // major fc, minor 01, as W1 observed
const INO = { main: 101n, wal: 102n, shm: 103n }
const facts = (ino: bigint): FileFacts => ({ dev: DEV, ino, regular: true, uid: 1000, mode: 0o100600, size: 4096n })
const MAIN_LOCK = "1: POSIX  ADVISORY  READ  4242 fc:01:101 1073741826 1073742335"
const SHM_LOCK = "2: POSIX  ADVISORY  READ  4242 fc:01:103 128 128"
const waiting = (line: string) => line.replace(": POSIX", ": -> POSIX")
const HOST_SQL = [
  PLACEMENT_SQL.queryOnly, PLACEMENT_SQL.busyTimeout, PLACEMENT_SQL.trustedSchema, PLACEMENT_SQL.journalSizeLimit,
  PLACEMENT_SQL.begin, PLACEMENT_SQL.migrations, PLACEMENT_SQL.workspaceColumns, PLACEMENT_SQL.sessionColumns, "ROWS", PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit,
]
/** A migration table of no particular release: E10 compares it with no list. */
const MIGRATIONS = Object.freeze(["20260127222353_familiar_lady_ursula", "20260225215848_workspace", "20261211112203_session_asset"])
const EXE: FileIdentity = { dev: DEV, ino: 900n }
/** `/proc/self/maps` of a stock serving process: the executable, one system library, an anonymous and a [vdso] mapping, and a non-executable data file. */
const MAPS = Object.freeze([
  "00400000-00500000 r-xp 00000000 fc:01 900                        /opt/opencode",
  "00500000-00600000 r--p 00100000 fc:01 900                        /opt/opencode",
  "7f0000000000-7f0000100000 r-xp 00000000 fc:01 950                /usr/lib/x86_64-linux-gnu/libc.so.6",
  "7f0000100000-7f0000200000 rw-p 00000000 00:00 0 ",
  "7f0000200000-7f0000300000 r--p 00000000 fc:01 960                /usr/share/locale/data.bin",
  "7ffd00000000-7ffd00002000 r-xp 00000000 00:00 0                  [vdso]",
])
const LOCATION = Object.freeze({ directory: "/work", project: { id: "prj_1" }, workspaceID: undefined })
type Conn = "memory" | "host"
type Hooks = Partial<{
  open(conn: Conn): void
  prepare(conn: Conn, sql: string): void
  values(conn: Conn, sql: string): void
  finalize(conn: Conn, sql: string): void
  close(conn: Conn): void
  fileControl(call: "set" | "query", arg: Int32Array): number | void
  lstat(path: string): void
}>
const columns = (): unknown[][] => [["id", "text", 1], ["project_id", "text", 0], ["workspace_id", "text", 0], ["directory", "text", 0], ["time_updated", "integer", 0], ["title", "text", 0]]

/** A stock host of no particular release (`version` is only a label: nothing compares it). */
function fixture(options: { cmdline?: string[]; env?: Record<string, string>; version?: unknown; channel?: unknown } = {}) {
  const app: HostLabels = { version: "version" in options ? options.version : "2.6.4", channel: "channel" in options ? options.channel : "latest" }
  const owner = (extra: { workspaceID?: string; location?: unknown; lifetime?: AbortSignal; app?: HostLabels; observe?: (result: PlacementResult) => void } = {}) =>
    ({ location: "location" in extra ? extra.location : extra.workspaceID !== undefined ? { ...LOCATION, workspaceID: extra.workspaceID } : LOCATION,
      lifetime: extra.lifetime ?? new AbortController().signal, app: extra.app ?? app, ...(extra.observe && { observe: extra.observe }) })
  const log: string[] = []
  const calls = { lstat: 0, descriptors: 0, locks: 0, maps: 0, executable: 0, scans: [] as string[], envNames: new Set<string>(), lstatPaths: [] as string[] }
  const hooks: Hooks = {}
  const world = {
    files: new Map<string, FileFacts | undefined>([[R, facts(INO.main)], [`${R}-wal`, facts(INO.wal)], [`${R}-shm`, facts(INO.shm)]]),
    fds: [{ dev: DEV, ino: 7n }, { dev: DEV, ino: INO.main }, { dev: DEV, ino: INO.wal }, { dev: DEV, ino: INO.shm }] as FileIdentity[],
    locks: [MAIN_LOCK, SHM_LOCK, "3: FLOCK  ADVISORY  WRITE 4242 fc:01:9 0 EOF", "4: POSIX  ADVISORY  READ  777 fc:01:101 1073741826 1073742335", "garbled"],
    realpath: (path: string) => path,
    version: "3.53.4" as unknown,
    journalSizeLimit: -1 as unknown,
    journalMode: "wal" as unknown,
    migrations: [...MIGRATIONS] as unknown[],
    workspace: [["id"], ["provider"], ["binding"]] as unknown[][],
    workspaceThrows: false,
    columns: columns(),
    maps: [...MAPS],
    mapsThrows: false,
    executable: EXE as FileIdentity | undefined,
    loaded: new Map<string, LoadedFileScan>([["/usr/lib/x86_64-linux-gnu/libc.so.6", "clean"]]),
    sessions: new Map<string, unknown[]>([["ses_a", ["prj_1", "null", "/work/a", 5]], ["ses_b", ["prj_1", "null", "/work/b", 6]], ["ses_c", ["prj_1", "text", "/work/c", 7]]]),
    rowsOverride: undefined as unknown[][] | undefined,
    descriptorsThrow: false,
    locksThrow: false,
    persist: false,
    // The placement connection holds one R-wal and one R-shm descriptor from open until the native close runs. A zombie (sqlite3_close_v2
    // that could not finish) reports success but keeps them; `throwAfterNativeClose` models Bun clearing its handle and then throwing.
    zombie: false,
    throwAfterNativeClose: false,
    // Per host connection: what the native close found, for the W3.8(b) assertions.
    closes: [] as { unfinalized: number; transactionOpen: boolean }[],
    transactionOpen: false,
    loomFds: [] as FileIdentity[],
    paramsSeen: [] as string[][],
  }
  const respond = (sql: string, bound: SnapshotBinding[]): unknown[][] => {
    const params = bound as string[] // this mock host only ever sees the reader's own placement statements, whose parameters are Session IDs
    switch (sql) {
      case PLACEMENT_SQL.engineVersion: return [[world.version]]
      case PLACEMENT_SQL.busyTimeout: return [[0]]
      case PLACEMENT_SQL.journalSizeLimit: return [[world.journalSizeLimit]]
      case PLACEMENT_SQL.migrations: return world.migrations.map(id => [id])
      case PLACEMENT_SQL.workspaceColumns: if (world.workspaceThrows) throw Object.assign(new Error("no such table"), { code: "SQLITE_ERROR" }); return world.workspace
      case PLACEMENT_SQL.sessionColumns: return world.columns
      case PLACEMENT_SQL.journalMode: return [[world.journalMode]]
      case PLACEMENT_SQL.queryOnly: case PLACEMENT_SQL.trustedSchema: case PLACEMENT_SQL.begin: case PLACEMENT_SQL.commit: case PLACEMENT_SQL.rollback: return []
      default:
        world.paramsSeen.push(params)
        return world.rowsOverride ?? params.flatMap(id => (world.sessions.has(id) ? [[id, ...world.sessions.get(id)!]] : []))
    }
  }
  const database = (conn: Conn): PlacementDatabase => {
    hooks.open?.(conn)
    log.push(`open:${conn}`)
    const statements = new Set<{ sql: string; busy: boolean }>()
    let closed = false
    if (conn === "host") {
      world.loomFds = [{ dev: DEV, ino: INO.wal }, { dev: DEV, ino: INO.shm }]
      world.fds = [...world.fds, ...world.loomFds]
    }
    const release = () => {
      if (conn !== "host" || world.zombie) return
      for (const fd of world.loomFds) { const index = world.fds.indexOf(fd); if (index >= 0) world.fds.splice(index, 1) }
      world.loomFds = []
    }
    const api: PlacementDatabase = {
      prepare(sql) {
        log.push(`prepare:${conn}:${sql}`)
        hooks.prepare?.(conn, sql)
        const tracked = { sql, busy: false }
        statements.add(tracked)
        const track = () => {
          if (conn !== "host") return
          if (sql === PLACEMENT_SQL.begin) world.transactionOpen = true
          if (sql === PLACEMENT_SQL.commit || sql === PLACEMENT_SQL.rollback) world.transactionOpen = false
        }
        return {
          values: (...params) => { log.push(`values:${conn}:${sql}`); hooks.values?.(conn, sql); track(); return respond(sql, params) },
          // Bun's statement.iterate(): one real step, the statement stays busy until it is finalized, reset or run again.
          iterate: (...params: string[]) => { log.push(`iterate:${conn}:${sql}`); tracked.busy = true; const rows = respond(sql, params); return { next: () => ({ done: false, value: rows[0] }) } },
          finalize: () => { log.push(`finalize:${conn}:${sql}`); statements.delete(tracked); hooks.finalize?.(conn, sql) },
        }
      },
      // Bun 38afee6c JSSQLStatement.cpp:1936-1960: a typed array under 8 bytes throws; SQLite reads/writes the first int; status 0 = SQLITE_OK.
      fileControl(op, arg) {
        if (arg.byteLength < 8) throw new Error("TypedArray must be at least 8 bytes")
        const call = arg[0]! < 0 ? "query" : "set"
        log.push(`fileControl:${call}:${op}`)
        const forced = hooks.fileControl?.(call, arg)
        if (forced !== undefined) return forced
        if (op !== PERSIST_WAL_OP) return 12
        if (call === "query") arg[0] = world.persist ? 1 : 0
        else world.persist = arg[0] !== 0
        return 0
      },
      // Bun 38afee6c JSSQLStatement.cpp:1675-1688,2680-2707: a repeat close is a no-op; close(true) finalizes every tracked statement, then
      // closes (close_v2 on BUSY, reported as OK). The hook runs first: a throwing hook models a close refused before the native close.
      close(throwOnError) {
        log.push(`close:${conn}:${throwOnError}`)
        if (closed) return
        hooks.close?.(conn)
        if (conn === "host") world.closes.push({ unfinalized: [...statements].length, transactionOpen: world.transactionOpen })
        statements.clear()
        world.transactionOpen = false
        closed = true
        release()
        if (conn === "host" && world.throwAfterNativeClose) throw new Error("native close reported an error after releasing")
      },
    }
    // Bun sqlite.ts:455: `db.inTransaction` is `!sqlite3_get_autocommit`; the placement connection is in a transaction between BEGIN and COMMIT/ROLLBACK.
    Object.defineProperty(api, "inTransaction", { get: () => conn === "host" && !closed && world.transactionOpen })
    return api
  }
  const host: PlacementHost = {
    platform: "linux", pid: 4242, uid: 1000,
    homedir: () => HOME,
    env: name => { calls.envNames.add(name); return options.env?.[name] },
    cmdline: () => options.cmdline ?? ["/opt/opencode", "serve", "--stdio", "--port", "0"],
    maps: () => { calls.maps++; if (world.mapsThrows) throw new Error("maps unreadable"); return world.maps.join("\n") + "\n" },
    executableIdentity: () => { calls.executable++; if (!world.executable) throw new Error("ENOENT /proc/self/exe"); return world.executable },
    scanLoadedFile: async path => { calls.scans.push(path); return world.loaded.get(path) ?? "unreadable" },
    realpath: path => world.realpath(path),
    lstat: path => { calls.lstat++; calls.lstatPaths.push(path); hooks.lstat?.(path); return world.files.get(path) },
    descriptorTargets: () => { calls.descriptors++; if (world.descriptorsThrow) throw new Error("fd table unreadable"); return world.fds },
    locks: () => { calls.locks++; if (world.locksThrow) throw new Error("locks unreadable"); return world.locks.join("\n") },
    sqlite: { persistWalOp: PERSIST_WAL_OP, openReadOnly: path => { log.push(`path:${path}`); return database("host") }, openMemory: () => database("memory") },
  }
  const count = (prefix: string) => log.filter(entry => entry.startsWith(prefix)).length
  const hostSql = () => log.filter(entry => entry.startsWith("prepare:host:")).map(entry => entry.slice("prepare:host:".length))
  /** What owner setup touched, recorded by `bind` (which then zeroes the per-read counters, so later assertions count reads only). */
  const setup = { lstat: 0, descriptors: 0, locks: 0, maps: 0, executable: 0, scans: [] as string[], lstatPaths: [] as string[] }
  const bind = async (lifetime = new AbortController().signal, observe?: (result: PlacementResult) => void) => {
    const binding = await bindPlacementReaderOnHost(owner({ lifetime, ...(observe && { observe }) }), host)
    if (!binding.bound) throw new Error(`unbound: ${binding.reason}`)
    Object.assign(setup, { lstat: calls.lstat, descriptors: calls.descriptors, locks: calls.locks, maps: calls.maps, executable: calls.executable, scans: [...calls.scans], lstatPaths: [...calls.lstatPaths] })
    calls.lstat = calls.descriptors = calls.locks = 0
    calls.lstatPaths = []
    return binding.reader
  }
  return { host, world, hooks, log, calls, setup, count, hostSql, bind, app, owner }
}
const IDS = ["ses_a", "ses_b", "ses_c"]
const bindOn = async (f: ReturnType<typeof fixture>, sqlite: PlacementHost["sqlite"]) => {
  const binding = await bindPlacementReaderOnHost(f.owner(), { ...f.host, sqlite })
  if (!binding.bound) throw new Error(`unbound: ${binding.reason}`)
  return binding.reader
}
const unavailable = (reader: PlacementReader, reason: string, latched = false) => {
  const result = reader.read(IDS)
  expect(result).toMatchObject({ available: false, reason, latched })
  return result
}

// An engine-contract failure latches for the owner's lifetime (ADR-011 "Complete latch set"): once the cause is removed, later reads are still
// refused and touch nothing: no lstat, descriptor or lock read, no connection of either kind.
function expectLatchedForGood(f: ReturnType<typeof fixture>, reader: PlacementReader) {
  expect(reader.state()).toBe("latched")
  const effects = () => JSON.stringify([f.log, f.calls.lstat, f.calls.descriptors, f.calls.locks])
  const before = effects()
  for (const _ of [1, 2]) expect(reader.read(IDS)).toMatchObject({ available: false, reason: "latched", latched: true })
  expect(effects()).toBe(before)
}

describe("owner setup (ARS-026 phase setup: E1-E8 and E17, P1 only)", () => {
  test("a stock stdio launch with the default path binds: the setup proof, the maps scan and the :memory: probe, and no database connection", async () => {
    const f = fixture()
    const reader = await f.bind()
    // E7 at setup: the section 3 facts of both candidate names (opencode.db and opencode-latest.db), one descriptor and one lock read for the held one.
    expect(f.setup).toMatchObject({ lstat: 8, descriptors: 1, locks: 1, maps: 1, executable: 1, scans: ["/usr/lib/x86_64-linux-gnu/libc.so.6"] })
    expect(f.setup.lstatPaths).toEqual([R, `${R}-wal`, `${R}-shm`, `${R}-journal`, `${HOME}/.local/share/opencode/opencode-latest.db`, `${HOME}/.local/share/opencode/opencode-latest.db-wal`, `${HOME}/.local/share/opencode/opencode-latest.db-shm`, `${HOME}/.local/share/opencode/opencode-latest.db-journal`])
    // E8 is the first SQLite connection of the lifetime, on :memory:; no placement connection exists yet.
    expect(f.log).toEqual(["open:memory", `prepare:memory:${PLACEMENT_SQL.engineVersion}`, `values:memory:${PLACEMENT_SQL.engineVersion}`, `finalize:memory:${PLACEMENT_SQL.engineVersion}`, "close:memory:true"])
    expect(reader.engine).toEqual({ sqliteVersion: "3.53.4" })
    expect(reader.read(IDS).available).toBe(true)
    expect(reader.read(IDS).available).toBe(true)
    expect(f.calls.maps).toBe(1) // E17 runs once, at setup
    expect([...f.calls.envNames].sort()).toEqual(["OPENCODE_DB", "OPENCODE_DISABLE_CHANNEL_DB", "OPENCODE_TEST_HOME", "XDG_DATA_HOME"])
    expect(f.log.filter(entry => entry.startsWith("path:"))).toEqual([`path:${R}`, `path:${R}`])
  })

  test("an absolute XDG_DATA_HOME moves the derived path with it and is normalized as the host does", async () => {
    const f = fixture({ env: { XDG_DATA_HOME: "/srv/data/../xdg/" } })
    f.world.files = new Map([["/srv/xdg/opencode/opencode.db", facts(INO.main)], ["/srv/xdg/opencode/opencode.db-wal", facts(INO.wal)], ["/srv/xdg/opencode/opencode.db-shm", facts(INO.shm)]])
    expect((await f.bind()).read(IDS).available).toBe(true)
    expect(f.log).toContain("path:/srv/xdg/opencode/opencode.db")
  })

  // E4: stdio or the exact service launch with the extra descriptor proof.
  const refusedLaunches: [string, string[]][] = [
    ["a bare executable", ["/opt/opencode"]], ["foreground serve", ["/opt/opencode", "serve", "--port", "0"]],
    ["service without descriptor support", ["/opt/opencode", "serve", "--service"]], ["stdio and service", ["/opt/opencode", "serve", "--stdio", "--service"]],
    ["two --stdio", ["/opt/opencode", "serve", "--stdio", "--stdio"]], ["--service before --stdio", ["/opt/opencode", "--service", "serve", "--stdio"]],
    ["no arguments at all", []],
  ]
  for (const [name, cmdline] of refusedLaunches) {
    test(`E4 refuses ${name} as unsupported-launch, before any file is read`, async () => {
      const f = fixture({ cmdline })
      expect(await bindPlacementReaderOnHost(f.owner(), f.host)).toEqual({ bound: false, reason: "unsupported-launch" })
      expect(f.calls).toMatchObject({ lstat: 0, maps: 0 })
      expect(f.calls.envNames.size).toBe(0)
    })
  }
  const admittedLaunches = [
    ["/opt/opencode", "serve", "--stdio", "--port", "0"], ["/opt/opencode", "x", "serve", "--stdio"], ["/opt/opencode", "serve", "--stdio"],
    ["/opt/opencode", "serve", "--stdio", "--port=0", "--hostname=127.0.0.1"], ["/opt/opencode", "run", "--stdio"], ["/opt/opencode", "serve", "--stdio", "--extra"],
    ["/opt/opencode", "--stdio", "serve"], ["/opt/opencode", "serve", "--stdio", "--port", "x"], ["/opt/opencode", "serve", "--stdio", "--services"],
  ]
  for (const cmdline of admittedLaunches) {
    test(`E4 admits ${cmdline.slice(1).join(" ")}`, async () => {
      const f = fixture({ cmdline })
      expect((await bindPlacementReaderOnHost(f.owner(), f.host)).bound).toBe(true)
    })
  }
  test("E4: an unreadable command line is unsupported-launch", async () => {
    const f = fixture()
    expect(await bindPlacementReaderOnHost(f.owner(), { ...f.host, cmdline: () => { throw new Error("EACCES") } })).toEqual({ bound: false, reason: "unsupported-launch" })
  })

  const service = ["anything", "serve", "--service"]
  test("stock service binds only the proven default database and pins its identity across snapshots", async () => {
    const f = fixture({ cmdline: service })
    f.world.locks.push(MAIN_LOCK.replace("101", "205"), waiting(MAIN_LOCK.replace("101", "206")))
    let checked: readonly FileIdentity[] = []
    const binding = await bindPlacementReaderOnHost(f.owner(), {
      ...f.host, lockedFilePaths: ids => { checked = ids; return [R, R, "/elsewhere/ledger.sqlite"] },
    })
    expect(checked).toEqual([{ dev: DEV, ino: INO.main }, { dev: DEV, ino: 205n }])
    if (!binding.bound) throw new Error(binding.reason)
    expect(binding.reader.read(IDS).available).toBe(true)
    // Even a replacement held with the right locks must not become the service's database.
    f.world.files.set(R, facts(999n))
    f.world.fds[1] = { dev: DEV, ino: 999n }
    f.world.locks[0] = MAIN_LOCK.replace("101", "999")
    expect(binding.reader.read(IDS)).toMatchObject({ available: false, reason: "file-identity", latched: true })
    expect(f.log.filter(entry => entry.startsWith("path:"))).toEqual([`path:${R}`])
  })
  for (const [name, lockedFilePaths, reason] of [
    ["a different root", () => ["/other/opencode.db"], "database-not-held"],
    ["no open database", () => [], "database-not-held"],
    ["two roots", () => [R, "/prior/opencode.db"], "database-ambiguous"],
    ["two channels", () => [R, "/prior/opencode-local.db"], "database-ambiguous"],
    ["lost descriptor", () => { throw new Error("ENOENT") }, "proc-unreadable"],
  ] as const) {
    test(`service rejects ${name} before opening even the engine probe`, async () => {
      const f = fixture({ cmdline: service })
      expect(await bindPlacementReaderOnHost(f.owner(), { ...f.host, lockedFilePaths })).toEqual({ bound: false, reason })
      expect(f.log).toEqual([])
    })
  }
  test("service proof cannot extend the allowed launch forms or bypass the default path and live WAL proof", async () => {
    for (const [options, reason] of [
      [{ cmdline: [...service, "--port", "0"] }, "unsupported-launch"],
      [{ cmdline: [...service, "--stdio"] }, "unsupported-launch"],
      [{ cmdline: ["x", "--service"] }, "unsupported-launch"],
      [{ cmdline: service, env: { OPENCODE_DB: R } }, "unsupported-config"],
      [{ cmdline: service, env: { XDG_DATA_HOME: "/after-merge" } }, "database-not-held"],
      [{ cmdline: service }, "database-not-held"],
    ] as const) {
      const f = fixture({ ...options, cmdline: [...options.cmdline] })
      f.world.locks = [MAIN_LOCK]
      let consulted = false
      const result = await bindPlacementReaderOnHost(f.owner(), { ...f.host, lockedFilePaths: () => { consulted = true; return [R] } })
      expect(result).toMatchObject({ bound: false, reason })
      expect(consulted).toBe(false)
      expect(f.log).toEqual([])
    }
  })

  // E5: the first failing name, in the order OPENCODE_DB, OPENCODE_DISABLE_CHANNEL_DB, OPENCODE_TEST_HOME, XDG_DATA_HOME, HOME.
  const configs: [string, Record<string, string>, PlacementEnvName][] = [
    ["OPENCODE_DB set", { OPENCODE_DB: "/tmp/x.db" }, "OPENCODE_DB"], ["OPENCODE_DB set but empty", { OPENCODE_DB: "" }, "OPENCODE_DB"],
    ["OPENCODE_DISABLE_CHANNEL_DB set", { OPENCODE_DISABLE_CHANNEL_DB: "1" }, "OPENCODE_DISABLE_CHANNEL_DB"], ["OPENCODE_TEST_HOME set", { OPENCODE_TEST_HOME: "/tmp/h" }, "OPENCODE_TEST_HOME"],
    ["a relative XDG_DATA_HOME", { XDG_DATA_HOME: "relative-data" }, "XDG_DATA_HOME"], ["an empty XDG_DATA_HOME", { XDG_DATA_HOME: "" }, "XDG_DATA_HOME"],
    ["OPENCODE_TEST_HOME and a relative XDG_DATA_HOME (the first failing name)", { XDG_DATA_HOME: "rel", OPENCODE_TEST_HOME: "/h" }, "OPENCODE_TEST_HOME"],
  ]
  for (const [name, env, element] of configs) {
    test(`E5 refuses ${name} as unsupported-config naming ${element}`, async () => {
      const f = fixture({ env })
      expect(await bindPlacementReaderOnHost(f.owner(), f.host)).toEqual({ bound: false, reason: "unsupported-config", element })
      expect(f.calls).toMatchObject({ lstat: 0, maps: 0 })
    })
  }

  test("E1, E2, E5 (HOME) and E6 refusals, and an aborted lifetime", async () => {
    const stock = fixture()
    const bind = (host: PlacementHost, workspaceID?: string, lifetime = new AbortController().signal) => bindPlacementReaderOnHost(stock.owner({ workspaceID, lifetime }), host)
    const base = stock.host
    expect(await bind({ ...base, homedir: () => "relative/home" })).toEqual({ bound: false, reason: "unsupported-config", element: "HOME" })
    expect(await bind({ ...base, platform: "darwin" })).toEqual({ bound: false, reason: "platform" })
    expect(await bind(base, "wrk_1")).toEqual({ bound: false, reason: "owner-placed" })
    const aborted = new AbortController()
    aborted.abort()
    expect(await bind(base, undefined, aborted.signal)).toEqual({ bound: false, reason: "stopped" })
    expect(await bind({ ...base, realpath: () => "/elsewhere" })).toEqual({ bound: false, reason: "data-directory" })
    expect(await bind({ ...base, realpath: () => { throw new Error("ENOENT") } })).toEqual({ bound: false, reason: "data-directory" })
  })

  // E2 fixtures (ARS-026 section 7 item 2): the host's own `ctx.location`, never database structure.
  const placedLocations: [string, unknown][] = [
    ["workspaceID set", { ...LOCATION, workspaceID: "wrk_1" }], ["workspaceID set to an empty string", { ...LOCATION, workspaceID: "" }],
    ["workspaceID null", { ...LOCATION, workspaceID: null }], ["a key workspaceRef with a value", { ...LOCATION, workspaceRef: "wrk_1" }],
    ["a key placement with a value", { ...LOCATION, placement: { id: "p" } }], ["a key WorkspaceName in another case", { ...LOCATION, WorkspaceName: "w" }],
    ["an inherited workspaceID", Object.create({ workspaceID: "wrk_1" })], ["a throwing workspace getter", Object.defineProperty({ ...LOCATION }, "workspaceKind", { get() { throw new Error("x") }, enumerable: false })],
    ["no location object", undefined], ["a null location", null], ["a string location", "/work"],
    // Reviewer finding at 929424f: only absent or undefined admits, so null is a value too, for workspaceID (own and inherited) and every other key.
    ["an inherited workspaceID null", Object.create({ workspaceID: null })], ["a key workspaceRef null", { ...LOCATION, workspaceRef: null }],
    ["a key placement null", { ...LOCATION, placement: null }],
  ]
  for (const [name, location] of placedLocations) {
    test(`E2 refuses ${name} as owner-placed, before the launch is read`, async () => {
      const f = fixture()
      let launch = 0
      expect(await bindPlacementReaderOnHost(f.owner({ location }), { ...f.host, cmdline: () => { launch++; return ["/opt/opencode", "serve", "--stdio"] } })).toEqual({ bound: false, reason: "owner-placed" })
      expect(launch).toBe(0)
    })
  }
  for (const [name, location] of [
    ["workspaceID absent", { directory: "/work", project: { id: "prj_1" } }], ["a key workspaceRef set to undefined", { ...LOCATION, workspaceRef: undefined }],
    ["unrelated keys with values", { ...LOCATION, directoryKind: "x", projectRef: "y" }], ["a symbol key", { ...LOCATION, [Symbol("workspace")]: "w" }],
  ] as const) {
    test(`E2 admits ${name}`, async () => {
      const f = fixture()
      expect((await bindPlacementReaderOnHost(f.owner({ location }), f.host)).bound).toBe(true)
    })
  }

  test("a lifetime aborted during the setup scan does not bind", async () => {
    const controller = new AbortController()
    const f = fixture()
    const host: PlacementHost = { ...f.host, scanLoadedFile: async () => { controller.abort(); return "clean" } }
    expect(await bindPlacementReaderOnHost(f.owner({ lifetime: controller.signal }), host)).toEqual({ bound: false, reason: "stopped" })
    expect(f.log).toEqual([]) // no :memory: probe either
  })
})

describe("E6-E7: the database file is the one candidate the host holds (ARS-026 section 7 item 2)", () => {
  const DATA = `${HOME}/.local/share/opencode`
  const held = (path: string, ino: { main: bigint; wal: bigint; shm: bigint }) => (world: ReturnType<typeof fixture>["world"]) => {
    world.files.set(path, facts(ino.main)); world.files.set(`${path}-wal`, facts(ino.wal)); world.files.set(`${path}-shm`, facts(ino.shm))
    world.fds.push({ dev: DEV, ino: ino.main }, { dev: DEV, ino: ino.wal }, { dev: DEV, ino: ino.shm })
    world.locks.push(`7: POSIX  ADVISORY  READ  4242 fc:01:${ino.main} 1073741826 1073742335`, `8: POSIX  ADVISORY  READ  4242 fc:01:${ino.shm} 128 128`)
  }
  const only = (path: string) => (world: ReturnType<typeof fixture>["world"]) => {
    world.files = new Map(); world.fds = [{ dev: DEV, ino: 7n }]; world.locks = []
    held(path, { main: 201n, wal: 202n, shm: 203n })(world)
  }
  test("channel latest with only opencode.db held binds R = opencode.db", async () => {
    const f = fixture({ channel: "latest" })
    expect((await f.bind()).read(IDS).available).toBe(true)
    expect(f.log).toContain(`path:${DATA}/opencode.db`)
  })
  test("channel local with only opencode-local.db held binds R = opencode-local.db", async () => {
    const f = fixture({ channel: "local" })
    only(`${DATA}/opencode-local.db`)(f.world)
    const reader = await f.bind()
    expect(reader.read(IDS).available).toBe(true)
    expect(f.log.filter(entry => entry.startsWith("path:"))).toEqual([`path:${DATA}/opencode-local.db`])
  })
  test("a channel with / and other characters is sanitized to its candidate name, and binds when that file is held", async () => {
    const f = fixture({ channel: "feat/x y" })
    only(`${DATA}/opencode-feat-x-y.db`)(f.world)
    expect((await f.bind()).read(IDS).available).toBe(true)
    expect(f.log).toContain(`path:${DATA}/opencode-feat-x-y.db`)
  })
  test("both candidates held is database-ambiguous", async () => {
    const f = fixture({ channel: "latest" })
    held(`${DATA}/opencode-latest.db`, { main: 301n, wal: 302n, shm: 303n })(f.world)
    expect(await bindPlacementReaderOnHost(f.owner(), f.host)).toEqual({ bound: false, reason: "database-ambiguous" })
    expect(f.log).toEqual([]) // no SQLite connection of any kind
  })
  test("neither candidate held is database-not-held: present files without the host's locks, or no files at all", async () => {
    const unlocked = fixture()
    unlocked.world.locks = []
    expect(await bindPlacementReaderOnHost(unlocked.owner(), unlocked.host)).toEqual({ bound: false, reason: "database-not-held" })
    const absent = fixture({ channel: "beta" })
    absent.world.files = new Map()
    expect(await bindPlacementReaderOnHost(absent.owner(), absent.host)).toEqual({ bound: false, reason: "database-not-held" })
    // A channel whose own name the process does not hold, with opencode.db not held either.
    const other = fixture({ channel: "local" })
    other.world.fds = [{ dev: DEV, ino: 7n }]
    expect(await bindPlacementReaderOnHost(other.owner(), other.host)).toEqual({ bound: false, reason: "database-not-held" })
    for (const f of [unlocked, absent, other]) expect(f.log).toEqual([])
  })
  test("an unreadable descriptor table or /proc/locks at setup is proc-unreadable", async () => {
    for (const change of [(w: ReturnType<typeof fixture>["world"]) => { w.descriptorsThrow = true }, (w: ReturnType<typeof fixture>["world"]) => { w.locksThrow = true }]) {
      const f = fixture()
      change(f.world)
      expect(await bindPlacementReaderOnHost(f.owner(), f.host)).toEqual({ bound: false, reason: "proc-unreadable" })
      expect(f.log).toEqual([])
    }
  })
  test("an absent, empty or non-string channel has only opencode.db as candidate", async () => {
    for (const channel of [undefined, null, "", 1, {}]) {
      const f = fixture({ channel })
      expect([channel, (await bindPlacementReaderOnHost(f.owner(), f.host)).bound]).toEqual([channel, true])
      expect(f.calls.lstatPaths.filter(path => path.endsWith(".db"))).toEqual([R])
    }
  })
  test("the candidate names follow the host's rule with no list of release channels", () => {
    expect(candidateFileNames("latest")).toEqual(["opencode.db", "opencode-latest.db"])
    expect(candidateFileNames("local")).toEqual(["opencode.db", "opencode-local.db"])
    expect(candidateFileNames("Latest")).toEqual(["opencode.db", "opencode-Latest.db"])
    expect(candidateFileNames("feat/x y")).toEqual(["opencode.db", "opencode-feat-x-y.db"])
    expect(candidateFileNames("../../etc")).toEqual(["opencode.db", "opencode-..-..-etc.db"])
    expect(candidateFileNames("ünï\n")).toEqual(["opencode.db", "opencode--n--.db"]) // each code unit outside [a-zA-Z0-9._-] becomes one hyphen
    for (const channel of ["", undefined, null, 7]) expect(candidateFileNames(channel)).toEqual(["opencode.db"])
  })
})

describe("E17: a single SQLite library is mapped (ARS-026 section 7 item 2)", () => {
  const LIB = "/usr/lib/x86_64-linux-gnu/libc.so.6"
  test("signed Bun stat inodes match the unsigned Linux /proc identity without losing the high bit", () => {
    const mapped = { dev: 27n, ino: 9223372036855312047n }
    expect(statIdentity({ dev: 27n, ino: -9223372036854239569n })).toEqual(mapped)
    expect(statIdentity(mapped)).toEqual(mapped)
    expect(statIdentity({ dev: 27n, ino: 536239n })).not.toEqual(mapped)
  })
  const refuse = async (change: (f: ReturnType<typeof fixture>) => void, reason: PlacementUnbound) => {
    const f = fixture()
    change(f)
    expect(await bindPlacementReaderOnHost(f.owner(), f.host)).toEqual({ bound: false, reason })
    expect(f.log).toEqual([]) // refused before any SQLite connection
    return f
  }
  test("a mapped library that contains the header string is sqlite-library", async () => {
    await refuse(f => {
      f.world.maps.push("7f0000400000-7f0000500000 r-xp 00000000 fc:01 970  /tmp/.bun-1000-x/addon.node")
      f.world.loaded.set("/tmp/.bun-1000-x/addon.node", "sqlite")
    }, "sqlite-library")
  })
  test("a mapped library that does not contain it admits, and each identity is scanned once", async () => {
    const f = fixture()
    f.world.maps.push("7f0000400000-7f0000500000 r-xp 00000000 fc:01 970  /tmp/.bun-1000-x/addon.node", "7f0000600000-7f0000700000 r-xp 00100000 fc:01 970  /tmp/.bun-1000-x/addon.node")
    f.world.loaded.set("/tmp/.bun-1000-x/addon.node", "clean")
    expect((await bindPlacementReaderOnHost(f.owner(), f.host)).bound).toBe(true)
    expect(f.calls.scans).toEqual([LIB, "/tmp/.bun-1000-x/addon.node"])
  })
  test("a deleted mapping and a memfd mapping are loaded-code-unreadable by their name alone, even where a file of that name would scan clean", async () => {
    for (const [line, name] of [
      ["7f0000400000-7f0000500000 r-xp 00000000 fc:01 971  /tmp/.bun-1000-x/addon.node (deleted)", "/tmp/.bun-1000-x/addon.node (deleted)"],
      ["7f0000400000-7f0000500000 r-xp 00000000 00:01 972  /memfd:bun-addon (deleted)", "/memfd:bun-addon (deleted)"],
      ["7f0000400000-7f0000500000 r-xp 00000000 00:01 973  /memfd:bun-addon", "/memfd:bun-addon"],
    ]) {
      // The scan stand-in would call the named file clean, so only the name rule can refuse it; nothing of that name is opened.
      const f = await refuse(f => { f.world.maps.push(line!); f.world.loaded.set(name!, "clean") }, "loaded-code-unreadable")
      expect(f.calls.scans).not.toContain(name)
    }
  })
  test("a file that cannot be opened, identified or read, unreadable maps, an unreadable executable identity and a garbled line are loaded-code-unreadable", async () => {
    await refuse(f => { f.world.loaded.set(LIB, "unreadable") }, "loaded-code-unreadable")
    await refuse(f => { f.world.mapsThrows = true }, "loaded-code-unreadable")
    await refuse(f => { f.world.executable = undefined }, "loaded-code-unreadable")
    await refuse(f => { f.world.maps.push("garbled line") }, "loaded-code-unreadable")
    await refuse(f => { f.world.maps.push("7ffe00000000-7ffe00001000 r-xp 00000000 00:00 0  [stack]") }, "loaded-code-unreadable") // a name that is not a file and not on the ignore list
  })
  test("the executable's own mapping is ignored by identity, also when shown (deleted) or under another name", async () => {
    const f = fixture()
    f.world.maps = ["00400000-00500000 r-xp 00000000 fc:01 900  /opt/opencode (deleted)", "00600000-00700000 r-xp 00000000 fc:01 900  /some/other/name", MAPS[2]!]
    expect((await bindPlacementReaderOnHost(f.owner(), f.host)).bound).toBe(true)
    expect(f.calls.scans).toEqual([LIB])
  })
  test("non-executable mappings, anonymous mappings, [vdso], [vsyscall] and [anon:...] are not scanned", async () => {
    const f = fixture()
    f.world.maps.push("ffffffffff600000-ffffffffff601000 --xp 00000000 00:00 0  [vsyscall]", "7f0000800000-7f0000900000 r-xp 00000000 00:00 0  [anon:jit]", "7f0000900000-7f0000a00000 r-xp 00000000 00:00 0")
    expect((await bindPlacementReaderOnHost(f.owner(), f.host)).bound).toBe(true)
    expect(f.calls.scans).toEqual([LIB])
  })
  test("E17 runs after E7 and before E8: a database refusal never reads the maps, an E17 refusal never probes the engine", async () => {
    const f = fixture()
    f.world.locks = []
    expect((await bindPlacementReaderOnHost(f.owner(), f.host)).bound).toBe(false)
    expect(f.calls.maps).toBe(0)
  })

  describe("the real scan (scanForSqliteHeader) on real files", () => {
    const dir = mkdtempSync(join(tmpdir(), "ars026-e17-"))
    const write = (name: string, bytes: Buffer) => { const path = join(dir, name); writeFileSync(path, bytes, { mode: 0o600 }); const stats = statSync(path, { bigint: true }); return { path, id: { dev: stats.dev, ino: stats.ino } } }
    const filler = (size: number) => Buffer.alloc(size, 0x41)
    test("finds the header string anywhere, including across a 1 MiB read boundary, and reports clean files as clean", async () => {
      try {
        const at = (offset: number) => Buffer.concat([filler(offset), SQLITE_HEADER, filler(1000)])
        for (const offset of [0, 1, (1 << 20) - 8, (1 << 20) - 1, 1 << 20, 3 * (1 << 20) + 5]) {
          const file = write(`with-${offset}`, at(offset))
          expect([offset, await scanForSqliteHeader(file.path, file.id)]).toEqual([offset, "sqlite"])
        }
        const almost = write("almost", Buffer.concat([filler(10), SQLITE_HEADER.subarray(0, 15), filler(10)]))
        expect(await scanForSqliteHeader(almost.path, almost.id)).toBe("clean")
        const clean = write("clean", filler(2 * (1 << 20) + 3))
        expect(await scanForSqliteHeader(clean.path, clean.id)).toBe("clean")
        const empty = write("empty", Buffer.alloc(0))
        expect(await scanForSqliteHeader(empty.path, empty.id)).toBe("clean")
      } finally { rmSync(dir, { recursive: true, force: true }) }
    })
    test("a different identity, a missing file and a directory are unreadable, never clean", async () => {
      const other = mkdtempSync(join(tmpdir(), "ars026-e17-"))
      try {
        const path = join(other, "lib.so")
        writeFileSync(path, filler(10), { mode: 0o600 })
        const stats = statSync(path, { bigint: true })
        expect(await scanForSqliteHeader(path, { dev: stats.dev, ino: stats.ino + 1n })).toBe("unreadable")
        // 7fdf0f6: on btrfs subvolumes and overlay filesystems the device /proc/self/maps prints can differ from fstat's; the file is then unreadable, never clean.
        expect(await scanForSqliteHeader(path, { dev: stats.dev + 1n, ino: stats.ino })).toBe("unreadable")
        expect(await scanForSqliteHeader(path, { dev: stats.dev, ino: stats.ino })).toBe("clean") // the same file with its own identity
        expect(await scanForSqliteHeader(join(other, "missing.so"), { dev: stats.dev, ino: stats.ino })).toBe("unreadable")
        const dirStats = statSync(other, { bigint: true })
        expect(await scanForSqliteHeader(other, { dev: dirStats.dev, ino: dirStats.ino })).toBe("unreadable")
      } finally { rmSync(other, { recursive: true, force: true }) }
    })
  })
})

describe("E8: SQLite 3.53.4 or later within SQLite 3 (ARS-026 section 7 item 2)", () => {
  test("3.53.3, 4.0.0, 4.53.4 and 4.60.0 refuse; 3.53.4, 3.53.10 and 3.54.0 admit; malformed values refuse", () => {
    for (const version of ["3.53.4", "3.53.10", "3.54.0", "3.60.1"]) expect([version, engineVersionAdmitted(version)]).toEqual([version, true])
    for (const version of ["3.53.3", "3.52.9", "4.0.0", "4.53.4", "4.60.0", "2.99.99", "3.53", "3.53.4.1", " 3.53.4", "3.53.4-x", "", undefined, null, 3.534]) expect([version, engineVersionAdmitted(version)]).toEqual([version, false])
  })
  for (const [version, latched] of [["3.53.3", true], ["4.0.0", true], ["4.53.4", true], ["3.53.4", false], ["3.54.0", false]] as const) {
    test(`a probe answering ${version} ${latched ? "binds a reader latched at birth (engine-version)" : "binds a ready reader"}`, async () => {
      const f = fixture()
      f.world.version = version
      const reader = await f.bind()
      expect(reader.engine).toEqual(latched ? { sqliteVersion: version, failure: "engine-version" } : { sqliteVersion: version })
      expect(reader.state()).toBe(latched ? "latched" : "ready")
    })
  }
})

describe("one snapshot (ADR section 4)", () => {
  test("returns the placement rows with the evidence a W3 observer compares, and a clean connection lifecycle", async () => {
    const f = fixture()
    const result = (await f.bind()).read(IDS)
    expect(result).toEqual({
      available: true,
      rows: [
        { id: "ses_a", projectID: "prj_1", workspaceType: "null", directory: "/work/a", timeUpdated: 5 },
        { id: "ses_b", projectID: "prj_1", workspaceType: "null", directory: "/work/b", timeUpdated: 6 },
        { id: "ses_c", projectID: "prj_1", workspaceType: "text", directory: "/work/c", timeUpdated: 7 },
      ],
      evidence: {
        sqliteVersion: "3.53.4", persistWal: { setStatus: 0, queryStatus: 0, flag: 1 }, journalSizeLimit: -1,
        files: { main: "fc:01:101", wal: "fc:01:102", shm: "fc:01:103" },
        release: { wal: { before: 1, after: 1 }, shm: { before: 1, after: 1 } },
      },
    })
    expect(f.hostSql()).toEqual(HOST_SQL.map(sql => (sql === "ROWS" ? placementRowsSql(3) : sql)))
    expect(f.world.paramsSeen).toEqual([IDS])
    // Every statement is prepared, executed and finalized before the next; each connection ends with close(true).
    const perStatement = (conn: Conn) => f.log.filter(entry => /^(prepare|values|finalize):/.test(entry) && entry.includes(`:${conn}:`))
    for (const conn of ["memory", "host"] as const) {
      const events = perStatement(conn).map(entry => entry.split(":")[0])
      expect(events.length % 3).toBe(0)
      for (let index = 0; index < events.length; index += 3) expect(events.slice(index, index + 3)).toEqual(["prepare", "values", "finalize"])
    }
    expect(f.log.filter(entry => entry.startsWith("close:"))).toEqual(["close:memory:true", "close:host:true"])
  })

  test("the engine probe runs once at owner setup on :memory:, never per read and never on the placement connection", async () => {
    const f = fixture()
    const reader = await f.bind()
    expect(f.log).toEqual(["open:memory", `prepare:memory:${PLACEMENT_SQL.engineVersion}`, `values:memory:${PLACEMENT_SQL.engineVersion}`, `finalize:memory:${PLACEMENT_SQL.engineVersion}`, "close:memory:true"])
    for (const _ of [1, 2, 3]) expect(reader.read(IDS).available).toBe(true)
    expect(f.log.filter(entry => entry === "open:memory")).toHaveLength(1)
    expect(f.log.filter(entry => entry.startsWith("prepare:memory:"))).toHaveLength(1)
    expect(f.hostSql()).not.toContain(PLACEMENT_SQL.engineVersion)
    // ADR-011 section 8, both directions on what the engine was actually asked: the :memory: connection ran `sqlite_version()` and nothing else, the placement connection ran
    // placement statements and never `sqlite_version()`.
    const memorySql = f.log.filter(entry => entry.startsWith("prepare:memory:")).map(entry => entry.slice("prepare:memory:".length))
    expect(memorySql).toEqual([PLACEMENT_SQL.engineVersion])
    expect(memorySql.every(isMemorySql)).toBe(true)
    expect(memorySql.some(isPlacementSql)).toBe(false)
    expect(f.hostSql().length).toBeGreaterThan(0)
    expect(f.hostSql().every(isPlacementSql)).toBe(true)
    expect(f.hostSql().some(isMemorySql)).toBe(false)
    expect(reader.read(IDS)).toMatchObject({ available: true, evidence: { sqliteVersion: "3.53.4" } })
  })

  test("persistent WAL is set and read back through 8-byte buffers (set [1,0], query [-1,0]) before any host statement", async () => {
    const f = fixture()
    const seen: number[][] = []
    f.hooks.fileControl = (_call, arg) => { seen.push([arg.byteLength, arg[0]!, arg[1]!]) }
    ;(await f.bind()).read(IDS)
    expect(seen).toEqual([[8, 1, 0], [8, -1, 0]])
    const hostLog = f.log.slice(f.log.indexOf("open:host"))
    expect(hostLog.slice(0, 3)).toEqual(["open:host", `fileControl:set:${PERSIST_WAL_OP}`, `fileControl:query:${PERSIST_WAL_OP}`])
    expect(f.world.persist).toBe(true)
  })

  const persistFailures: [string, NonNullable<Hooks["fileControl"]> | (() => never)][] = [
    ["the set call throws", call => { if (call === "set") throw new Error("SQLITE_ERROR /home/fixture/opencode.db secret") }],
    ["the query call throws", call => { if (call === "query") throw new Error("boom") }],
    ["the set call returns SQLITE_NOTFOUND", call => (call === "set" ? 12 : undefined)],
    ["the query call returns a non-zero status", call => (call === "query" ? 1 : undefined)],
    ["the read-back slot is 0", (call, arg) => { if (call === "query") { arg[0] = 0; return 0 } }],
    ["the read-back slot is 2", (call, arg) => { if (call === "query") { arg[0] = 2; return 0 } }],
  ]
  for (const [name, hook] of persistFailures) {
    test(`is unavailable and latched, runs no host statement and still closes, when ${name}`, async () => {
      const f = fixture()
      f.hooks.fileControl = hook as NonNullable<Hooks["fileControl"]>
      const reader = await f.bind()
      const result = unavailable(reader, "persist-wal", true)
      expect(f.hostSql()).toEqual([])
      expect(f.log).toContain("close:host:true")
      expect(JSON.stringify(result)).not.toMatch(/fixture|secret|boom/)
      f.hooks.fileControl = undefined // the cause is gone; the latch is not
      f.world.persist = false
      expectLatchedForGood(f, reader)
      expect(f.log.filter(entry => entry === "open:host")).toHaveLength(1)
    })
  }

  // The ADR requires SQLITE_OK from BOTH calls independently of the read-back value, so these keep the slot at 1.
  for (const call of ["set", "query"] as const) {
    test(`a non-zero ${call} status is unavailable even though the flag reads back 1`, async () => {
      const f = fixture()
      f.hooks.fileControl = (current, arg) => {
        if (current !== call) return
        f.world.persist = true
        if (current === "query") arg[0] = 1
        return 12
      }
      const reader = await f.bind()
      const result = unavailable(reader, "persist-wal", true)
      expect(result.evidence.persistWal).toEqual(call === "set" ? { setStatus: 12, queryStatus: 0, flag: 1 } : { setStatus: 0, queryStatus: 12, flag: 1 })
      expect(f.hostSql()).toEqual([])
      f.hooks.fileControl = undefined
      expectLatchedForGood(f, reader)
    })
  }

  for (const [name, value] of [["zero", 0], ["positive", 1048576], ["missing", undefined], ["a string", "-1"]] as const) {
    test(`a non-negative journal_size_limit (${name}) is unavailable, latched and never set`, async () => {
      const f = fixture()
      f.world.journalSizeLimit = value
      const reader = await f.bind()
      unavailable(reader, "journal-size-limit", true)
      expect(f.hostSql().at(-1)).toBe(PLACEMENT_SQL.journalSizeLimit)
      expect(f.hostSql().some(sql => /journal_size_limit\s*=/.test(sql))).toBe(false)
      expect(f.log).toContain("close:host:true")
      f.world.journalSizeLimit = -1
      expectLatchedForGood(f, reader)
      expect(f.hostSql().some(sql => /journal_size_limit\s*=/.test(sql))).toBe(false)
    })
  }

  test("up to 50 IDs are bound as parameters, never interpolated; anything else is refused before any effect", async () => {
    const f = fixture()
    const reader = await f.bind()
    const fifty = Array.from({ length: 50 }, (_, index) => `ses_${index}`)
    expect(reader.read(fifty).available).toBe(true)
    const sql = f.hostSql().find(entry => entry.startsWith("SELECT id, project_id"))!
    expect(sql).toBe(placementRowsSql(50))
    expect(sql.match(/\?/g)).toHaveLength(50)
    expect(sql).not.toContain("ses_")
    expect(f.world.paramsSeen).toEqual([fifty])
    const before = f.log.length
    for (const ids of [[], [...fifty, "ses_50"], [""], [5 as unknown as string]]) expect(reader.read(ids)).toMatchObject({ available: false, reason: "invalid-ids", latched: false })
    expect(f.log).toHaveLength(before)
    expect(f.calls.lstat).toBe(4 * 2) // the one successful read: R, -wal, -shm and -journal, before and after the connection
  })

  test("a version older than 3.53.4 binds a reader that is latched at birth: no placement connection, no per-read proof, no second probe", async () => {
    const f = fixture()
    f.world.version = "3.53.3"
    const reader = await f.bind()
    expect(reader.engine).toEqual({ sqliteVersion: "3.53.3", failure: "engine-version" })
    expect(reader.state()).toBe("latched")
    f.world.version = "3.53.4" // the cause goes away; the latch does not
    expectLatchedForGood(f, reader)
    expect(f.log).toEqual(["open:memory", `prepare:memory:${PLACEMENT_SQL.engineVersion}`, `values:memory:${PLACEMENT_SQL.engineVersion}`, `finalize:memory:${PLACEMENT_SQL.engineVersion}`, "close:memory:true"])
    expect(f.calls).toMatchObject({ lstat: 0, descriptors: 0, locks: 0 })
  })

  const probeFailures: [string, Hooks, PlacementUnavailable][] = [
    ["its :memory: connection cannot be opened", { open: conn => { if (conn === "memory") throw new Error("no memory /home/fixture") } }, "open-failed"],
    ["the probe statement throws", { values: conn => { if (conn === "memory") throw Object.assign(new Error("x"), { code: "SQLITE_ERROR" }) } }, "sqlite-error"],
    ["the probe statement cannot be finalized", { finalize: conn => { if (conn === "memory") throw new Error("finalize") } }, "lifecycle-failure"],
    ["the probe connection cannot be closed even on the second try", { close: conn => { if (conn === "memory") throw new Error("close") } }, "close-failed"],
  ]
  for (const [name, hooks, failure] of probeFailures) {
    test(`a latched reader is bound when ${name}; no host file is read after setup and no placement connection opens`, async () => {
      const f = fixture()
      Object.assign(f.hooks, hooks)
      const reader = await f.bind()
      expect(reader.engine.failure).toBe(failure)
      expect(JSON.stringify(reader.engine)).not.toContain("fixture")
      expectLatchedForGood(f, reader)
      expect(f.log).not.toContain("open:host")
      expect(f.calls).toMatchObject({ lstat: 0, descriptors: 0, locks: 0 })
    })
  }

  test("only engine-contract failures latch: schema, migration table, guards, journal mode and lock-proof failures recover on the next read", async () => {
    const f = fixture()
    const reader = await f.bind()
    const cases: [string, () => void, () => void, string][] = [
      ["schema", () => { f.world.columns = f.world.columns.filter(row => row[0] !== "workspace_id") }, () => { f.world.columns = columns() }, "schema"],
      ["journal mode", () => { f.world.journalMode = "delete" }, () => { f.world.journalMode = "wal" }, "journal-mode"],
      ["migration table", () => { f.world.migrations = [7] }, () => { f.world.migrations = [...MIGRATIONS] }, "migration-table"],
      ["guard G1", () => { f.world.workspace = [] }, () => { f.world.workspace = [["id"]] }, "workspace-table"],
      ["guard G2", () => { f.world.columns = [...columns(), ["workspace_ref", "text", 0]] }, () => { f.world.columns = columns() }, "placement-column"],
      ["lock proof", () => { f.world.locks = [] }, () => { f.world.locks = [MAIN_LOCK, SHM_LOCK] }, "locks"],
    ]
    for (const [, break_, repair, reason] of cases) {
      break_()
      unavailable(reader, reason)
      repair()
      expect(reader.read(IDS).available).toBe(true)
    }
    expect(reader.state()).toBe("ready")
  })
})

describe("snapshot validation (ARS-026 phase snapshot: E10, E15, E11, E16, E12, E13)", () => {
  // E10: the table must be readable; its contents are compared with no list of any release.
  const admitted: [string, unknown[]][] = [
    ["an empty migration table", []], ["an older list (2.5.1's 75 IDs)", [...hostProfile("2.5.1")!.migrationIDs]], ["a newer list (2.6.1's 78 IDs plus a future one)", [...hostProfile("2.6.1")!.migrationIDs, "20270101000000_future"]],
    ["unknown legacy IDs", ["20250101000000_legacy", "0001_older"]], ["exactly 1,000 rows", Array.from({ length: 1000 }, (_, index) => `m${index}`)],
  ]
  for (const [name, ids] of admitted) {
    test(`E10 admits ${name}`, async () => {
      const f = fixture()
      f.world.migrations = ids
      expect((await f.bind()).read(IDS).available).toBe(true)
    })
  }
  for (const [name, ids] of [["1,001 rows", Array.from({ length: 1001 }, (_, index) => `m${index}`)], ["a non-string ID", [...MIGRATIONS, 7]], ["a NULL ID", [null]]] as const) {
    test(`E10 refuses ${name} as migration-table and rolls back`, async () => {
      const f = fixture()
      f.world.migrations = [...ids]
      const result = unavailable(await f.bind(), "migration-table")
      expect(result).not.toHaveProperty("detail")
      expect(f.hostSql().slice(-2)).toEqual([PLACEMENT_SQL.migrations, PLACEMENT_SQL.rollback])
    })
  }
  test("E10 is still the first statement after BEGIN, and E15 runs before the session_v2 columns", async () => {
    const f = fixture()
    ;(await f.bind()).read(IDS)
    const sql = f.hostSql()
    expect(sql.slice(sql.indexOf(PLACEMENT_SQL.begin), sql.indexOf(PLACEMENT_SQL.sessionColumns) + 1)).toEqual([PLACEMENT_SQL.begin, PLACEMENT_SQL.migrations, PLACEMENT_SQL.workspaceColumns, PLACEMENT_SQL.sessionColumns])
  })

  // E15, guard G1 (fail closed).
  for (const [name, change] of [
    ["there is no workspace table", (w: ReturnType<typeof fixture>["world"]) => { w.workspace = [] }],
    ["the workspace table has no id", w => { w.workspace = [["provider"], ["binding"]] }],
    ["its statement fails", w => { w.workspaceThrows = true }],
    ["a column name cannot be read as a string", w => { w.workspace = [["id"], [5]] }],
  ] as [string, (w: ReturnType<typeof fixture>["world"]) => void][]) {
    test(`E15 refuses when ${name}: workspace-table, not latched`, async () => {
      const f = fixture()
      change(f.world)
      const reader = await f.bind()
      const result = unavailable(reader, "workspace-table")
      expect(result).not.toHaveProperty("detail")
      expect(reader.state()).toBe("ready")
      expect(f.hostSql()).not.toContain(PLACEMENT_SQL.sessionColumns)
    })
  }

  // E16, guard G2 (fail closed): workspace, placement or location in any case, other than workspace_id.
  for (const column of ["workspace_ref", "PlacementID", "location_id", "LOCATION", "session_workspace"]) {
    test(`E16 refuses an added column ${column}: placement-column naming it`, async () => {
      const f = fixture()
      f.world.columns = [...columns(), [column, "text", 0]]
      const result = unavailable(await f.bind(), "placement-column")
      expect(result).toMatchObject({ detail: { column, found: null } })
      expect(f.hostSql()).not.toContain(placementRowsSql(3))
    })
  }
  test("E16 names the first such column in table order, refuses a name that is not a string or not a bounded word, and admits time_busy", async () => {
    const f = fixture()
    f.world.columns = [["location_x", "text", 0], ...columns(), ["workspace_ref", "text", 0]]
    expect(unavailable(await f.bind(), "placement-column")).toMatchObject({ detail: { column: "location_x", found: null } })
    const g = fixture()
    g.world.columns = [...columns(), [null, "text", 0]]
    expect(unavailable(await g.bind(), "placement-column")).toMatchObject({ detail: { column: null, found: null } })
    const h = fixture()
    h.world.columns = [...columns(), ["workspace ref; DROP", "text", 0]]
    expect(unavailable(await h.bind(), "placement-column")).toMatchObject({ detail: { column: null, found: null } })
    const k = fixture()
    k.world.columns = [...columns(), ["time_busy", "integer", 0], ["time_suspended", "integer", 0]]
    expect((await k.bind()).read(IDS).available).toBe(true)
  })

  const schemaCases: [string, (rows: unknown[][]) => unknown[][]][] = [
    ["id is INTEGER", rows => rows.map(row => (row[0] === "id" ? ["id", "integer", 1] : row))],
    ["id is not the primary key", rows => rows.map(row => (row[0] === "id" ? ["id", "text", 0] : row))],
    ["workspace_id is missing", rows => rows.filter(row => row[0] !== "workspace_id")],
    ["time_updated is TEXT", rows => rows.map(row => (row[0] === "time_updated" ? ["time_updated", "text", 0] : row))],
    ["a column type is not a string", rows => rows.map(row => (row[0] === "directory" ? ["directory", null, 0] : row))],
  ]
  for (const [name, change] of schemaCases) {
    test(`E11 unavailable when ${name}`, async () => {
      const f = fixture()
      f.world.columns = change(columns())
      unavailable(await f.bind(), "schema")
    })
  }
  // E11's element and found (ARS-026 section 2): the first failing column in the order id, project_id, workspace_id, directory, time_updated.
  for (const [name, change, detail] of [
    ["directory is missing", (rows: unknown[][]) => rows.filter(row => row[0] !== "directory"), { column: "directory", found: null }],
    ["workspace_id is declared INTEGER", (rows: unknown[][]) => rows.map(row => (row[0] === "workspace_id" ? ["workspace_id", "INTEGER", 0] : row)), { column: "workspace_id", found: "INTEGER" }],
    ["project_id and time_updated both fail (the first is named)", (rows: unknown[][]) => rows.map(row => (row[0] === "project_id" ? ["project_id", "BLOB", 0] : row[0] === "time_updated" ? ["time_updated", "TEXT", 0] : row)), { column: "project_id", found: "BLOB" }],
    ["id is not the primary key", (rows: unknown[][]) => rows.map(row => (row[0] === "id" ? ["id", "text", 0] : row)), { column: "id", found: "text" }],
    ["a declared type outside the bound", (rows: unknown[][]) => rows.map(row => (row[0] === "directory" ? ["directory", "VARCHAR'; x", 0] : row)), { column: "directory", found: null }],
    ["a declared type that is not a string", (rows: unknown[][]) => rows.map(row => (row[0] === "directory" ? ["directory", null, 0] : row)), { column: "directory", found: null }],
    // 7fdf0f6: found does not say why the column failed; an empty or overlong declared type has no found either.
    ["an empty declared type", (rows: unknown[][]) => rows.map(row => (row[0] === "directory" ? ["directory", "", 0] : row)), { column: "directory", found: null }],
    ["a declared type of 33 characters", (rows: unknown[][]) => rows.map(row => (row[0] === "directory" ? ["directory", "T".repeat(33), 0] : row)), { column: "directory", found: null }],
    ["a declared type of exactly 32 characters", (rows: unknown[][]) => rows.map(row => (row[0] === "directory" ? ["directory", "T".repeat(32), 0] : row)), { column: "directory", found: "T".repeat(32) }],
    ["id TEXT but not the primary key", (rows: unknown[][]) => rows.map(row => (row[0] === "id" ? ["id", "TEXT", 0] : row)), { column: "id", found: "TEXT" }],
  ] as const) {
    test(`E11 reports ${name}`, async () => {
      const f = fixture()
      f.world.columns = change(columns())
      expect(unavailable(await f.bind(), "schema")).toMatchObject({ detail })
    })
  }

  test("unavailable unless the journal mode is wal", async () => {
    const f = fixture()
    f.world.journalMode = "delete"
    unavailable(await f.bind(), "journal-mode")
    f.world.journalMode = "WAL"
    expect((await f.bind()).read(IDS).available).toBe(true)
  })

  const rowCases: [string, unknown[][]][] = [
    ["a row for an ID that was not requested", [["ses_x", "prj_1", "null", "/d", 1]]],
    ["a repeated row", [["ses_a", "prj_1", "null", "/d", 1], ["ses_a", "prj_1", "null", "/d", 1]]],
    ["a non-integer time_updated", [["ses_a", "prj_1", "null", "/d", "5"]]],
    ["a fractional time_updated", [["ses_a", "prj_1", "null", "/d", 1.5]]],
    ["a non-string typeof", [["ses_a", "prj_1", null, "/d", 1]]],
    ["a numeric project", [["ses_a", 3, "null", "/d", 1]]],
  ]
  for (const [name, rows] of rowCases) {
    test(`${name} is unavailable`, async () => {
      const f = fixture()
      f.world.rowsOverride = rows
      unavailable(await f.bind(), "row-shape")
    })
  }
  test("NULL project and directory are returned as null, a deleted Session simply has no row", async () => {
    const f = fixture()
    f.world.sessions.set("ses_a", [null, "null", null, 9])
    expect((await f.bind()).read(["ses_a", "ses_gone"])).toMatchObject({ available: true, rows: [{ id: "ses_a", projectID: null, directory: null, timeUpdated: 9 }] })
  })
})

describe("proof of a live WAL connection (ADR section 3)", () => {
  // The setup proof (E7) passed; the host's state then changes, and the per-read proof finds it.
  const edit = (change: (world: ReturnType<typeof fixture>["world"]) => void, reason: string) => async () => {
    const f = fixture()
    const reader = await f.bind()
    change(f.world)
    const baseline = f.log.length // owner setup's engine probe
    unavailable(reader, reason)
    // W3.7: a read that stops at the proof creates no SQLite connection of any kind (and so no descriptor).
    expect(f.log.slice(baseline)).toEqual([])
  }
  const without = (ino: bigint) => (world: ReturnType<typeof fixture>["world"]) => { world.fds = world.fds.filter(fd => fd.ino !== ino) }
  const cases: [string, Parameters<typeof edit>[0], string][] = [
    ["R is a symlink", w => w.files.set(R, { ...facts(INO.main), regular: false }), "file-identity"],
    ["R is missing", w => w.files.set(R, undefined), "file-identity"],
    ["R is empty", w => w.files.set(R, { ...facts(INO.main), size: 0n }), "file-identity"],
    ["R-wal is missing", w => w.files.set(`${R}-wal`, undefined), "file-identity"],
    ["R-shm is missing", w => w.files.set(`${R}-shm`, undefined), "file-identity"],
    ["R-wal is not a regular file", w => w.files.set(`${R}-wal`, { ...facts(INO.wal), regular: false }), "file-identity"],
    ["R belongs to another user", w => w.files.set(R, { ...facts(INO.main), uid: 0 }), "file-identity"],
    ["R-shm is group-writable", w => w.files.set(`${R}-shm`, { ...facts(INO.shm), mode: 0o100620 }), "file-identity"],
    ["R-wal is world-writable", w => w.files.set(`${R}-wal`, { ...facts(INO.wal), mode: 0o100602 }), "file-identity"],
    ["a rollback journal exists", w => w.files.set(`${R}-journal`, facts(104n)), "file-identity"],
    ["this process holds no descriptor of R", without(INO.main), "descriptors"],
    ["this process holds no descriptor of R-wal", without(INO.wal), "descriptors"],
    ["this process holds no descriptor of R-shm", without(INO.shm), "descriptors"],
    ["a descriptor has the right inode on another device", w => { w.fds = [...w.fds.filter(fd => fd.ino !== INO.main), { dev: DEV + 1n, ino: INO.main }] }, "descriptors"],
    ["the descriptor table is unreadable", w => { w.descriptorsThrow = true }, "proc-unreadable"],
    ["/proc/locks is unreadable", w => { w.locksThrow = true }, "proc-unreadable"],
    ["no lock row exists", w => { w.locks = [] }, "locks"],
    ["the R lock belongs to another process", w => { w.locks = [MAIN_LOCK.replace("4242", "999"), SHM_LOCK] }, "locks"],
    ["the R lock is on another inode", w => { w.locks = [MAIN_LOCK.replace(":101", ":555"), SHM_LOCK] }, "locks"],
    ["the R lock is on another device", w => { w.locks = [MAIN_LOCK.replace("fc:01", "fc:02"), SHM_LOCK] }, "locks"],
    ["the R lock is a WRITE lock", w => { w.locks = [MAIN_LOCK.replace("READ ", "WRITE"), SHM_LOCK] }, "locks"],
    ["the R lock covers other bytes", w => { w.locks = [MAIN_LOCK.replace("1073741826", "1073741827"), SHM_LOCK] }, "locks"],
    ["the R lock ends early", w => { w.locks = [MAIN_LOCK.replace("1073742335", "1073742334"), SHM_LOCK] }, "locks"],
    ["the R lock is a FLOCK", w => { w.locks = [MAIN_LOCK.replace("POSIX ", "FLOCK "), SHM_LOCK] }, "locks"],
    ["the R-shm lock is missing", w => { w.locks = [MAIN_LOCK] }, "locks"],
    ["the R-shm lock is on byte 129", w => { w.locks = [MAIN_LOCK, SHM_LOCK.replace("128 128", "129 129")] }, "locks"],
    ["the R-shm lock covers a range", w => { w.locks = [MAIN_LOCK, SHM_LOCK.replace("128 128", "128 135")] }, "locks"],
    ["the R-shm lock is on R-wal's inode", w => { w.locks = [MAIN_LOCK, SHM_LOCK.replace(":103", ":102")] }, "locks"],
    // A "->" row is a blocked request: it holds nothing. Each file's granted row is replaced, independently, by an otherwise identical waiter.
    ["the R lock is only a pending request (matching waiter, same pid, mode, range)", w => { w.locks = [waiting(MAIN_LOCK), SHM_LOCK] }, "locks"],
    ["the R-shm lock is only a pending request (matching waiter, same pid, mode, range)", w => { w.locks = [MAIN_LOCK, waiting(SHM_LOCK)] }, "locks"],
    ["both locks are only pending requests", w => { w.locks = [waiting(MAIN_LOCK), waiting(SHM_LOCK)] }, "locks"],
  ]
  for (const [name, change, reason] of cases) test(`unavailable (${reason}) and opens no host database when ${name}`, edit(change, reason))
  // Positive controls for the negatives above: the same rows, granted, pass, and matching waiters beside them change nothing.
  for (const [name, locks] of [
    ["granted rows only", [MAIN_LOCK, SHM_LOCK]],
    ["granted rows with matching waiters before and after them", [waiting(MAIN_LOCK), MAIN_LOCK, waiting(SHM_LOCK), SHM_LOCK, waiting(MAIN_LOCK)]],
  ] as const) {
    test(`passes with ${name}`, async () => {
      const f = fixture()
      f.world.locks = [...locks]
      expect((await f.bind()).read(IDS).available).toBe(true)
      expect(f.log).toContain("open:host")
    })
  }
  test("a granted lock that becomes a pending request while the connection is open is detected after close and latches", async () => {
    const f = fixture()
    f.hooks.close = conn => { if (conn === "host") f.world.locks = [waiting(MAIN_LOCK), SHM_LOCK] }
    const reader = await f.bind()
    unavailable(reader, "post-close-locks", true)
    unavailable(reader, "latched", true)
  })
  test("the lock rows may carry waiter prefixes and other lock kinds without confusing the proof", async () => {
    const f = fixture()
    f.world.locks = ["9: -> POSIX  ADVISORY  WRITE 4242 fc:01:555 0 EOF", MAIN_LOCK, "5: OFDLCK ADVISORY READ -1 fc:01:101 0 EOF", SHM_LOCK, "6: LEASE  ACTIVE  READ  4242 fc:01:101 0 EOF"]
    expect((await f.bind()).read(IDS).available).toBe(true)
  })
})

describe("failure lifecycle (ADR section 4)", () => {
  const rolledBack = (index: number) => index > HOST_SQL.indexOf(PLACEMENT_SQL.begin)
  for (const [index, expected] of HOST_SQL.entries()) {
    const sqlOf = (ids: string[]) => (expected === "ROWS" ? placementRowsSql(ids.length) : expected)
    test(`a statement that throws at step ${index + 1} (${expected === "ROWS" ? "session rows" : expected}) finalizes everything, rolls back an open transaction, closes with close(true) and does not latch`, async () => {
      const f = fixture()
      let armed = true
      f.hooks.values = (conn, sql) => { if (armed && conn === "host" && sql === sqlOf(IDS)) { armed = false; throw Object.assign(new Error("failure at /home/fixture/opencode.db secret"), { code: "SQLITE_BUSY" }) } }
      const reader = await f.bind()
      // Guard G1 fails closed on any failure of its own statement (ARS-026 section 2, "G1 and G2 fail closed"); every other statement reports the engine's code.
      const result = unavailable(reader, expected === PLACEMENT_SQL.workspaceColumns ? "workspace-table" : "busy")
      expect(JSON.stringify(result)).not.toMatch(/fixture|secret/)
      const prepared = f.log.filter(entry => entry.startsWith("prepare:host:")), finalized = f.log.filter(entry => entry.startsWith("finalize:host:"))
      expect(finalized.map(entry => entry.replace("finalize", "prepare"))).toEqual(prepared)
      expect(f.hostSql().includes(PLACEMENT_SQL.rollback)).toBe(rolledBack(index) && index < HOST_SQL.length)
      expect(f.log.filter(entry => entry === "close:host:true")).toHaveLength(1)
      expect(f.log.at(-1)).toBe("close:host:true")
      expect(reader.state()).toBe("ready")
      expect(reader.read(IDS).available).toBe(true) // the next read starts from nothing
    })
  }

  test("a generic statement error is a fixed code that carries no message", async () => {
    const f = fixture()
    const reader = await f.bind()
    f.hooks.values = (conn, sql) => { if (conn === "host" && sql === PLACEMENT_SQL.migrations) throw Object.assign(new Error("no such table: migration in /home/fixture"), { code: "SQLITE_ERROR" }) }
    expect(JSON.stringify(unavailable(reader, "sqlite-error"))).not.toContain("fixture")
    f.hooks.values = conn => { if (conn === "host") throw new TypeError("secret") }
    expect(JSON.stringify(unavailable(reader, "internal-error"))).not.toContain("secret")
  })

  test("a prepare that throws leaves nothing to finalize and still closes", async () => {
    const f = fixture()
    f.hooks.prepare = (conn, sql) => { if (conn === "host" && sql === PLACEMENT_SQL.migrations) throw new Error("prepare failed") }
    unavailable(await f.bind(), "internal-error")
    expect(f.hostSql().slice(-2)).toEqual([PLACEMENT_SQL.migrations, PLACEMENT_SQL.rollback])
    expect(f.log.at(-1)).toBe("close:host:true")
  })

  test("an open failure is unavailable with nothing to close and no latch", async () => {
    const f = fixture()
    f.hooks.open = conn => { if (conn === "host") throw new Error("unable to open /home/fixture/opencode.db") }
    const reader = await f.bind()
    expect(JSON.stringify(unavailable(reader, "open-failed"))).not.toContain("fixture")
    expect(f.log.filter(entry => entry.startsWith("close:host"))).toEqual([])
    f.hooks.open = undefined
    expect(reader.read(IDS).available).toBe(true)
  })

  const latching: [string, Hooks, string][] = [
    ...HOST_SQL.map((expected): [string, Hooks, string] => [`finalize of ${expected === "ROWS" ? "the session rows statement" : expected} throws`, { finalize: (conn, sql) => { if (conn === "host" && sql === (expected === "ROWS" ? placementRowsSql(3) : expected)) throw new Error("finalize") } }, "host"]),
  ]
  for (const [name, hooks, where] of latching) {
    test(`${name}: lifecycle-failure, latched for the owner's lifetime, no further connection`, async () => {
      const f = fixture()
      Object.assign(f.hooks, hooks)
      const reader = await f.bind()
      unavailable(reader, "lifecycle-failure", true)
      expect(reader.state()).toBe("latched")
      expect(f.log.filter(entry => entry.startsWith("close:")).at(-1)).toBe(`close:${where}:true`) // closure was still attempted
      const opened = f.log.filter(entry => entry.startsWith("open:")).length
      for (const _ of [1, 2]) expect(reader.read(IDS)).toMatchObject({ available: false, reason: "latched", latched: true })
      expect(f.log.filter(entry => entry.startsWith("open:")).length).toBe(opened)
      f.hooks.finalize = f.hooks.close = undefined
      expect(reader.read(IDS)).toMatchObject({ reason: "latched" }) // not cleared by recovery
    })
  }

  test("a failing ROLLBACK latches too, and the original failure is not what is reported", async () => {
    const f = fixture()
    f.hooks.values = (conn, sql) => { if (conn === "host" && (sql === PLACEMENT_SQL.migrations || sql === PLACEMENT_SQL.rollback)) throw new Error("x") }
    const reader = await f.bind()
    unavailable(reader, "lifecycle-failure", true)
    expect(f.log.at(-1)).toBe("close:host:true")
  })

  describe("cleanup is proven by the descriptor release check, never by a return value (ADR section 4 step 8)", () => {
    type F = ReturnType<typeof fixture>
    const closeCalls = (f: F) => f.log.filter(entry => entry === "close:host:true").length
    const finalizes = (f: F) => f.log.filter(entry => entry.startsWith("finalize:host:")).length
    const prepares = (f: F) => f.log.filter(entry => entry.startsWith("prepare:host:")).length
    const loomFdsLeft = (f: F) => f.world.fds.filter(fd => (fd.ino === INO.wal || fd.ino === INO.shm)).length - 2 // the host's own R-wal and R-shm
    const refuseOnce = (f: F) => { let armed = true; f.hooks.close = conn => { if (conn === "host" && armed) { armed = false; throw new Error("first close refused") } } }

    test("a clean read records the release check: the same R-wal and R-shm descriptor counts before the open and after the close", async () => {
      const f = fixture()
      const result = (await f.bind()).read(IDS)
      expect(result).toMatchObject({ available: true, evidence: { release: { wal: { before: 1, after: 1 }, shm: { before: 1, after: 1 } } } })
      expect(loomFdsLeft(f)).toBe(0)
    })

    test("a first close that throws before the native close: finalize every prepared statement, close once more; the recovery really releases; latched close-failed", async () => {
      const f = fixture()
      refuseOnce(f)
      const reader = await f.bind()
      const result = unavailable(reader, "close-failed", true)
      expect(result).not.toHaveProperty("rows")
      expect(result.evidence.release).toEqual({ wal: { before: 1, after: 1 }, shm: { before: 1, after: 1 } })
      expect(closeCalls(f)).toBe(2)
      expect(finalizes(f)).toBe(2 * prepares(f))
      const secondClose = f.log.lastIndexOf("close:host:true")
      expect(f.log.slice(f.log.indexOf("close:host:true") + 1, secondClose).every(entry => entry.startsWith("finalize:host:"))).toBe(true)
      expect(f.world.closes).toHaveLength(1) // the native close ran once, in the recovery
      expect(loomFdsLeft(f)).toBe(0)
      expectLatchedForGood(f, reader)
    })

    test("a close that throws after the native close ran: the recovery close is a no-op (Bun clears its handle first); close-failed, latched, nothing left open", async () => {
      const f = fixture()
      f.world.throwAfterNativeClose = true
      const reader = await f.bind()
      unavailable(reader, "close-failed", true)
      expect(closeCalls(f)).toBe(2)
      expect(f.world.closes).toHaveLength(1)
      expect(loomFdsLeft(f)).toBe(0)
      expectLatchedForGood(f, reader)
    })

    test("both closes throw before the native close: the connection is still open, so the outcome is close-residue (not decided by the second return), latched", async () => {
      const f = fixture()
      f.hooks.close = conn => { if (conn === "host") throw new Error("close refused") }
      const reader = await f.bind()
      const result = unavailable(reader, "close-residue", true)
      expect(result.evidence.release).toEqual({ wal: { before: 1, after: 2 }, shm: { before: 1, after: 2 } })
      expect(closeCalls(f)).toBe(2)
      f.hooks.close = undefined
      expectLatchedForGood(f, reader)
      expect(closeCalls(f)).toBe(2)
    })

    test("a recovery close that RETURNS normally while the connection still holds the WAL (zombie after a refused first close) is close-residue, not success", async () => {
      const f = fixture()
      f.world.zombie = true
      refuseOnce(f)
      const reader = await f.bind()
      unavailable(reader, "close-residue", true)
      expect(closeCalls(f)).toBe(2)
      expectLatchedForGood(f, reader)
    })

    test("a zombie that reports a successful close (sqlite3_close_v2 deferred): no throw anywhere, still close-residue and latched", async () => {
      const f = fixture()
      f.world.zombie = true
      const reader = await f.bind()
      const result = unavailable(reader, "close-residue", true)
      expect(result).not.toHaveProperty("rows")
      expect(closeCalls(f)).toBe(1)
      f.world.zombie = false
      expectLatchedForGood(f, reader)
    })

    for (const [name, extra] of [["R-wal", INO.wal], ["R-shm", INO.shm]] as const) {
      test(`one extra ${name} descriptor after the close is close-residue and latches`, async () => {
        const f = fixture()
        f.hooks.close = conn => { if (conn === "host") f.world.fds.push({ dev: DEV, ino: extra }) }
        const reader = await f.bind()
        unavailable(reader, "close-residue", true)
        f.hooks.close = undefined
        expectLatchedForGood(f, reader)
      })
    }

    // ADR-011 cf367cf section 4 step 8: release that cannot be shown latches, because the next read's pre-open sample would absorb a leak.
    for (const [name, change, evidence] of [
      ["R-shm has fewer descriptors than before the open", (f: F) => { f.world.fds = f.world.fds.filter(fd => fd.ino !== INO.shm) }, { wal: { before: 1, after: 1 }, shm: { before: 1, after: 0 } }],
      ["R-wal has fewer descriptors than before the open", (f: F) => { f.world.fds = f.world.fds.filter(fd => fd.ino !== INO.wal) }, { wal: { before: 1, after: 0 }, shm: { before: 1, after: 1 } }],
      ["the descriptor table cannot be read after the close", (f: F) => { f.world.descriptorsThrow = true }, undefined],
    ] as const) {
      test(`${name}: release-unverifiable, latched, and the next reads refuse without any effect`, async () => {
        const f = fixture()
        const reader = await f.bind()
        f.hooks.close = conn => { if (conn === "host") change(f) }
        const result = unavailable(reader, "release-unverifiable", true)
        expect(result).not.toHaveProperty("rows")
        expect(result.evidence.release).toEqual(evidence)
        f.hooks.close = undefined
        f.world.descriptorsThrow = false
        f.world.fds = [{ dev: DEV, ino: 7n }, { dev: DEV, ino: INO.main }, { dev: DEV, ino: INO.wal }, { dev: DEV, ino: INO.shm }]
        expectLatchedForGood(f, reader)
      })
    }

    test("a lower count on one sidecar while the other has a residue reports the residue (both latch)", async () => {
      const f = fixture()
      f.hooks.close = conn => { if (conn === "host") f.world.fds = f.world.fds.filter(fd => fd.ino !== INO.shm).concat([{ dev: DEV, ino: INO.wal }]) }
      unavailable(await f.bind(), "close-residue", true)
    })

    test("a read whose descriptor table was readable after a clean close stays verified: the next read starts from an unchanged baseline", async () => {
      const f = fixture()
      const reader = await f.bind()
      expect(reader.read(IDS)).toMatchObject({ available: true, evidence: { release: { wal: { before: 1, after: 1 }, shm: { before: 1, after: 1 } } } })
      expect(reader.read(IDS)).toMatchObject({ available: true, evidence: { release: { wal: { before: 1, after: 1 }, shm: { before: 1, after: 1 } } } })
    })

    test("a finalize that throws during the snapshot while the close succeeds is lifecycle-failure, latched, and closes once", async () => {
      const f = fixture()
      f.hooks.finalize = (conn, sql) => { if (conn === "host" && sql === PLACEMENT_SQL.commit) throw new Error("finalize") }
      unavailable(await f.bind(), "lifecycle-failure", true)
      expect(closeCalls(f)).toBe(1)
      expect(loomFdsLeft(f)).toBe(0)
    })

    describe("compound findings keep every latch", () => {
      // Faults of the host's state happen while the connection closes; flags of the fake engine are set once the owner is bound.
      const atClose = (f: F, change: () => void) => { const previous = f.hooks.close; f.hooks.close = conn => { previous?.(conn); if (conn === "host") change() } }
      const lockLoss = (f: F) => atClose(f, () => { f.world.locks = [SHM_LOCK] })
      const identityChange = (f: F) => atClose(f, () => { f.world.files.set(`${R}-wal`, facts(902n)) })
      const procUnreadable = (f: F) => atClose(f, () => { f.world.locksThrow = true })
      const compounds: [string, (f: F) => void, string, boolean][] = [
        ["a lost lock row and a replaced R-wal", f => { lockLoss(f); identityChange(f) }, "post-close-locks", true],
        ["a lost lock row and an unreadable descriptor table", f => { lockLoss(f); atClose(f, () => { f.world.descriptorsThrow = true }) }, "release-unverifiable", true],
        ["an unreadable descriptor table and a replaced R-wal", f => { identityChange(f); atClose(f, () => { f.world.descriptorsThrow = true }) }, "release-unverifiable", true],
        ["a lower sidecar count and a rollback journal", f => atClose(f, () => { f.world.files.set(`${R}-journal`, facts(904n)); f.world.fds = f.world.fds.filter(fd => fd.ino !== INO.shm) }), "release-unverifiable", true],
        ["a lower count, a refused first close and a lost lock row", f => { refuseOnce(f); lockLoss(f); atClose(f, () => { f.world.fds = f.world.fds.filter(fd => fd.ino !== INO.wal) }) }, "release-unverifiable", true],
        ["a residue and a lost lock row", f => { f.world.zombie = true; lockLoss(f) }, "close-residue", true],
        ["a residue and a replaced R-wal", f => { f.world.zombie = true; identityChange(f) }, "close-residue", true],
        ["a residue and unreadable /proc/locks", f => { f.world.zombie = true; procUnreadable(f) }, "close-residue", true],
        ["a residue and a rollback journal", f => { f.world.zombie = true; atClose(f, () => { f.world.files.set(`${R}-journal`, facts(904n)) }) }, "close-residue", true],
        ["a native close that throws afterwards and a lost lock row", f => { f.world.throwAfterNativeClose = true; lockLoss(f) }, "close-failed", true],
        ["a refused first close and a replaced R-wal", f => { refuseOnce(f); identityChange(f) }, "close-failed", true],
        ["a refused first close and an unreadable /proc/locks", f => { refuseOnce(f); procUnreadable(f) }, "close-failed", true],
      ]
      for (const [name, arm, reason, latched] of compounds) {
        test(`${name}: reports ${reason}, latched, never reopens`, async () => {
          const f = fixture()
          const reader = await f.bind()
          arm(f)
          unavailable(reader, reason, latched)
          const opens = f.log.filter(entry => entry === "open:host").length
          f.hooks.close = undefined
          f.world.zombie = false; f.world.throwAfterNativeClose = false; f.world.locksThrow = false; f.world.descriptorsThrow = false
          f.world.files = new Map([[R, facts(INO.main)], [`${R}-wal`, facts(INO.wal)], [`${R}-shm`, facts(INO.shm)]])
          f.world.locks = [MAIN_LOCK, SHM_LOCK]
          f.world.fds = [{ dev: DEV, ino: 7n }, { dev: DEV, ino: INO.main }, { dev: DEV, ino: INO.wal }, { dev: DEV, ino: INO.shm }]
          expectLatchedForGood(f, reader)
          expect(f.log.filter(entry => entry === "open:host")).toHaveLength(opens)
        })
      }

      for (const [engineName, arm] of [
        ["fileControl set returns non-zero", (f: F) => { f.hooks.fileControl = (call, arg) => { if (call === "set") { f.world.persist = true; return 12 } if (call === "query") arg[0] = 1 } }],
        ["the read-back is not 1", (f: F) => { f.hooks.fileControl = (call, arg) => { if (call === "query") { arg[0] = 2; return 0 } } }],
        ["journal_size_limit is non-negative", (f: F) => { f.world.journalSizeLimit = 0 }],
      ] as const) {
        for (const [cleanupName, cleanup, reason] of [
          ["a zombie close", (f: F) => { f.world.zombie = true }, "close-residue"],
          ["a refused first close", refuseOnce, "close-failed"],
          ["a native close that throws afterwards", (f: F) => { f.world.throwAfterNativeClose = true }, "close-failed"],
          ["an unreadable descriptor table after the close", (f: F) => { const previous = f.hooks.close; f.hooks.close = conn => { previous?.(conn); if (conn === "host") f.world.descriptorsThrow = true } }, "release-unverifiable"],
        ] as const) {
          test(`${engineName}, then ${cleanupName}: the cleanup outcome is reported and the engine latch survives`, async () => {
            const f = fixture()
            const reader = await f.bind()
            arm(f); cleanup(f)
            unavailable(reader, reason, true)
            f.hooks.fileControl = undefined; f.hooks.close = undefined; f.world.zombie = false; f.world.throwAfterNativeClose = false
            f.world.descriptorsThrow = false
            f.world.persist = false; f.world.journalSizeLimit = -1
            expectLatchedForGood(f, reader)
          })
        }
      }
    })
  })

  describe("ADR-011 W3.8 cases on the qualification seam (a), (b), (c); mock only, no engine is observed here", () => {
    type F = ReturnType<typeof fixture>
    const closeCalls = (f: F) => f.log.filter(entry => entry === "close:host:true").length
    const cleanState = (f: F) => {
      expect(f.world.fds.filter(fd => fd.ino === INO.wal)).toHaveLength(1)
      expect(f.world.fds.filter(fd => fd.ino === INO.shm)).toHaveLength(1)
      expect(f.world.locks).toEqual([MAIN_LOCK, SHM_LOCK, "3: FLOCK  ADVISORY  WRITE 4242 fc:01:9 0 EOF", "4: POSIX  ADVISORY  READ  777 fc:01:101 1073741826 1073742335", "garbled"])
    }

    test("(a) a statement that throws after BEGIN: unavailable for that read only, rolled back, finalized, closed once, clean, next read available; the :memory: probe is never faulted", async () => {
      const f = fixture()
      const seam = injectPlacementFault(f.host.sqlite, { kind: "throwing-statement", sql: PLACEMENT_SQL.migrations })
      const reader = await bindOn(f, seam)
      expect(reader.engine).toEqual({ sqliteVersion: "3.53.4" })
      const result = unavailable(reader, "internal-error")
      expect(result.evidence.release).toEqual({ wal: { before: 1, after: 1 }, shm: { before: 1, after: 1 } })
      expect(seam.fired()).toBe(true)
      expect(f.hostSql().slice(-2)).toEqual([PLACEMENT_SQL.migrations, PLACEMENT_SQL.rollback])
      expect(closeCalls(f)).toBe(1)
      cleanState(f)
      expect(reader.read(IDS).available).toBe(true)
      expect(reader.state()).toBe("ready")
    })

    test("(b) the step 4 SELECT is stepped once, left unfinalized with the transaction open, and the real close(true) force-finalizes: no throw, no recovery, no latch, clean, next read available", async () => {
      const f = fixture()
      const seam = injectPlacementFault(f.host.sqlite, { kind: "stepped-unfinalized" })
      const reader = await bindOn(f, seam)
      const result = unavailable(reader, "internal-error", false) // the injection's own reason
      expect(seam.fired()).toBe(true)
      expect(seam.observed()).toEqual({ stepped: true, statementNotFinalized: true, rollbackNotRun: true, inTransaction: true })
      expect(result.evidence.release).toEqual({ wal: { before: 1, after: 1 }, shm: { before: 1, after: 1 } })
      // What the native close saw: the stepped statement still unfinalized and the read transaction still open.
      expect(f.world.closes).toEqual([{ unfinalized: 1, transactionOpen: true }])
      expect(f.log).toContain(`iterate:host:${PLACEMENT_SQL.migrations}`)
      expect(f.log.filter(entry => entry === `finalize:host:${PLACEMENT_SQL.migrations}`)).toHaveLength(0) // neither reset nor finalized by the reader
      expect(f.log.filter(entry => entry === `values:host:${PLACEMENT_SQL.rollback}`)).toHaveLength(0) // the transaction was left open
      expect(closeCalls(f)).toBe(1) // no recovery close
      cleanState(f)
      expect(reader.state()).toBe("ready")
      expect(reader.read(IDS).available).toBe(true)
    })

    test("(b) is invalid, not passed, when any of the three pre-close observations is missing: fired() stays false", async () => {
      // db.inTransaction not reported by the database
      const a = fixture()
      const bare: PlacementHost["sqlite"] = { ...a.host.sqlite, openReadOnly: path => { const db = a.host.sqlite.openReadOnly(path); return { prepare: sql => db.prepare(sql), fileControl: (op, arg) => db.fileControl(op, arg), close: flag => db.close(flag) } } }
      const seamA = injectPlacementFault(bare, { kind: "stepped-unfinalized" })
      unavailable(await bindOn(a, seamA), "internal-error")
      expect(seamA.observed()).toEqual({ stepped: true, statementNotFinalized: true, rollbackNotRun: true, inTransaction: undefined })
      expect(seamA.fired()).toBe(false)
      // the transaction is already over when the close is reached
      const b = fixture()
      b.hooks.prepare = (conn, sql) => { if (conn === "host" && sql === PLACEMENT_SQL.rollback) b.world.transactionOpen = false }
      const seamB = injectPlacementFault(b.host.sqlite, { kind: "stepped-unfinalized" })
      unavailable(await bindOn(b, seamB), "internal-error")
      expect(seamB.observed()?.inTransaction).toBe(false)
      expect(seamB.fired()).toBe(false)
      // the seam did not itself suppress the ROLLBACK (here the reader could not even prepare it): not shown, so not passed
      const d = fixture()
      d.hooks.prepare = (conn, sql) => { if (conn === "host" && sql === PLACEMENT_SQL.rollback) throw new Error("rollback not prepared") }
      const seamD = injectPlacementFault(d.host.sqlite, { kind: "stepped-unfinalized" })
      unavailable(await bindOn(d, seamD), "lifecycle-failure", true)
      expect(seamD.observed()).toMatchObject({ stepped: true, rollbackNotRun: false })
      expect(seamD.fired()).toBe(false)
      // the throwing kind never reports observations
      const c = fixture()
      const seamC = injectPlacementFault(c.host.sqlite, { kind: "throwing-statement", sql: PLACEMENT_SQL.migrations })
      unavailable(await bindOn(c, seamC), "internal-error")
      expect(seamC.observed()).toBeUndefined()
    })

    test("(b) is judged by observed release, not by the injection: if the real close left the WAL held (the pinned contract wrong), the outcome is close-residue and latched", async () => {
      const f = fixture()
      f.world.zombie = true
      const reader = await bindOn(f, injectPlacementFault(f.host.sqlite, { kind: "stepped-unfinalized" }))
      unavailable(reader, "close-residue", true)
    })

    test("(b) on a statement that cannot be stepped the seam fails loudly: fired() stays false and no statement is faked as stepped", async () => {
      const f = fixture()
      const inner = f.host.sqlite
      const noIterate: PlacementHost["sqlite"] = {
        ...inner,
        openReadOnly: path => {
          const db = inner.openReadOnly(path)
          return { ...db, prepare: sql => { const { values, finalize } = db.prepare(sql); return { values, finalize } } }
        },
      }
      const seam = injectPlacementFault(noIterate, { kind: "stepped-unfinalized" })
      const reader = await bindOn(f, seam)
      unavailable(reader, "internal-error")
      expect(seam.fired()).toBe(false)
    })

    test("(c) a refused first close that never reaches the engine: the recovery close really releases it; latched close-failed; clean; no later connection", async () => {
      const f = fixture()
      const seam = injectPlacementFault(f.host.sqlite, { kind: "refused-close" })
      const reader = await bindOn(f, seam)
      const result = unavailable(reader, "close-failed", true)
      expect(seam.fired()).toBe(true)
      expect(result.evidence.release).toEqual({ wal: { before: 1, after: 1 }, shm: { before: 1, after: 1 } })
      expect(closeCalls(f)).toBe(1) // the first close never reached the (fake) engine; only the recovery did
      expect(f.world.closes).toHaveLength(1)
      cleanState(f)
      expectLatchedForGood(f, reader)
    })

    test("afterOpens arms the fault after that many healthy placement connections", async () => {
      const f = fixture()
      const reader = await bindOn(f, injectPlacementFault(f.host.sqlite, { kind: "throwing-statement", sql: PLACEMENT_SQL.journalMode, afterOpens: 2 }))
      expect(reader.read(IDS).available).toBe(true)
      expect(reader.read(IDS).available).toBe(true)
      unavailable(reader, "internal-error")
      expect(reader.read(IDS).available).toBe(true)
    })
  })

  test("a read started from inside a snapshot is refused", async () => {
    const f = fixture()
    let reader: PlacementReader | undefined, inner: unknown
    f.hooks.values = (conn, sql) => { if (conn === "host" && sql === PLACEMENT_SQL.begin) inner = reader!.read(IDS) }
    reader = await f.bind()
    expect(reader.read(IDS).available).toBe(true)
    expect(inner).toMatchObject({ available: false, reason: "reentrant" })
  })
})

describe("retained host locks and identities (ADR section 4 step 8)", () => {
  test("identical identities and lock rows after the connection closes", async () => {
    const f = fixture()
    expect((await f.bind()).read(IDS).available).toBe(true)
    expect(f.calls).toMatchObject({ descriptors: 2, locks: 2 }) // before and after
  })
  test("a close that drops the host's lock rows is detected, discards the rows and latches", async () => {
    const f = fixture()
    f.hooks.close = conn => { if (conn === "host") f.world.locks = [SHM_LOCK] }
    const reader = await f.bind()
    expect(unavailable(reader, "post-close-locks", true)).not.toHaveProperty("rows")
    unavailable(reader, "latched", true)
  })
  test("a changed set of lock rows (even an extra one) after close latches", async () => {
    const f = fixture()
    f.hooks.close = conn => { if (conn === "host") f.world.locks = [...f.world.locks, "8: POSIX  ADVISORY  READ  4242 fc:01:101 5 6"] }
    unavailable(await f.bind(), "post-close-locks", true)
  })
  const identity: [string, (world: ReturnType<typeof fixture>["world"]) => void][] = [
    ["R-wal is replaced by another file", w => { w.files.set(`${R}-wal`, facts(902n)) }],
    ["R is replaced by another file", w => { w.files.set(R, facts(901n)) }],
    ["R-shm disappears", w => { w.files.set(`${R}-shm`, undefined) }],
    ["a rollback journal appears", w => { w.files.set(`${R}-journal`, facts(904n)) }],
  ]
  for (const [name, change] of identity) {
    test(`discards the snapshot when ${name} while it was open, without latching`, async () => {
      const f = fixture()
      f.hooks.close = conn => { if (conn === "host") change(f.world) }
      const reader = await f.bind()
      expect(unavailable(reader, "post-close-identity")).not.toHaveProperty("rows")
      expect(reader.state()).toBe("ready")
    })
  }
  test("a failed snapshot still has its locks re-verified, and lock loss outranks the snapshot failure", async () => {
    const f = fixture()
    f.world.journalMode = "delete"
    f.hooks.close = conn => { if (conn === "host") f.world.locks = [] }
    unavailable(await f.bind(), "post-close-locks", true)
  })
})

describe("an engine-contract failure keeps its latch when the post-close proof also fails (ADR section 4: latch set; assessment 13972bc9)", () => {
  type Fixture = ReturnType<typeof fixture>
  const engineFailures: [string, (f: Fixture) => void][] = [
    ["fileControl set returns non-zero", f => { f.hooks.fileControl = (call, arg) => { if (call === "set") { f.world.persist = true; return 12 } if (call === "query") arg[0] = 1 } }],
    ["fileControl query returns non-zero", f => { f.hooks.fileControl = (call, arg) => { if (call === "query") { f.world.persist = true; arg[0] = 1; return 12 } } }],
    ["fileControl throws", f => { f.hooks.fileControl = () => { throw new Error("boom") } }],
    ["the read-back is not 1", f => { f.hooks.fileControl = (call, arg) => { if (call === "query") { arg[0] = 2; return 0 } } }],
    ["journal_size_limit is non-negative", f => { f.world.journalSizeLimit = 1048576 }],
  ]
  const postClose: [string, (w: Fixture["world"]) => void, string][] = [
    ["R-wal is replaced", w => { w.files.set(`${R}-wal`, facts(902n)) }, "post-close-identity"],
    ["R is replaced", w => { w.files.set(R, facts(901n)) }, "post-close-identity"],
    ["a rollback journal appears", w => { w.files.set(`${R}-journal`, facts(904n)) }, "post-close-identity"],
    ["a descriptor of R-wal disappears (a lower count)", w => { w.fds = w.fds.filter(fd => fd.ino !== INO.wal) }, "release-unverifiable"],
    ["the descriptor table becomes unreadable", w => { w.descriptorsThrow = true }, "release-unverifiable"],
    ["/proc/locks becomes unreadable (proc-unreadable)", w => { w.locksThrow = true }, "post-close-identity"],
    ["the lock rows are lost", w => { w.locks = [SHM_LOCK] }, "post-close-locks"],
  ]
  for (const [engineName, arm] of engineFailures) {
    for (const [faultName, fault, faultReason] of postClose) {
      test(`${engineName}, then ${faultName}: the source is latched, reports the post-close finding and never opens again`, async () => {
        const f = fixture()
        arm(f)
        f.hooks.close = conn => { if (conn === "host") fault(f.world) }
        const reader = await f.bind()
        const result = unavailable(reader, faultReason, true)
        expect(result).not.toHaveProperty("rows")
        expect(reader.state()).toBe("latched")
        // Everything heals, including the engine cause; the latch must not.
        f.hooks.fileControl = undefined; f.hooks.close = undefined
        f.world.persist = false; f.world.journalSizeLimit = -1
        f.world.files = new Map([[R, facts(INO.main)], [`${R}-wal`, facts(INO.wal)], [`${R}-shm`, facts(INO.shm)]])
        f.world.fds = [{ dev: DEV, ino: INO.main }, { dev: DEV, ino: INO.wal }, { dev: DEV, ino: INO.shm }]
        f.world.descriptorsThrow = false; f.world.locksThrow = false; f.world.locks = [MAIN_LOCK, SHM_LOCK]
        const opens = f.log.filter(entry => entry === "open:host").length
        expectLatchedForGood(f, reader)
        expect(f.log.filter(entry => entry === "open:host")).toHaveLength(opens)
      })
    }
  }

  test("control: a failure that is not an engine-contract failure still does not latch when only the identity changes", async () => {
    const f = fixture()
    f.world.columns = f.world.columns.filter(row => row[0] !== "workspace_id")
    f.hooks.close = conn => { if (conn === "host") f.world.files.set(`${R}-wal`, facts(902n)) }
    const reader = await f.bind()
    unavailable(reader, "post-close-identity", false)
    expect(reader.state()).toBe("ready")
  })

  test("an engine-contract failure combined with a close that cannot be recovered reports the close outcome and stays latched", async () => {
    const f = fixture()
    f.world.journalSizeLimit = 0
    f.hooks.close = conn => { if (conn === "host") throw new Error("refused") }
    const reader = await f.bind()
    unavailable(reader, "close-residue", true)
    f.hooks.close = undefined
    expectLatchedForGood(f, reader)
  })
})

describe("stop gate (ADR section 4)", () => {
  const untouched = (f: ReturnType<typeof fixture>, baseline: number) => { expect(f.log.slice(baseline)).toEqual([]); expect(f.calls).toMatchObject({ lstat: 0, descriptors: 0, locks: 0 }) }
  test("after dispose every read is unavailable and touches nothing", async () => {
    const f = fixture()
    const reader = await f.bind()
    const baseline = f.log.length // owner setup's :memory: probe
    reader.dispose()
    expect(reader.state()).toBe("disposed")
    for (const _ of [1, 2]) expect(reader.read(IDS)).toMatchObject({ available: false, reason: "disposed", latched: true })
    untouched(f, baseline)
  })
  test("an aborted owner lifetime refuses before any effect and stays refused", async () => {
    const f = fixture()
    const controller = new AbortController()
    const reader = await f.bind(controller.signal)
    expect(reader.read(IDS).available).toBe(true)
    f.log.length = 0
    controller.abort()
    expect(reader.read(IDS)).toMatchObject({ available: false, reason: "disposed", latched: true })
    expect(reader.state()).toBe("disposed")
    expect(f.log).toEqual([])
  })
  test("a stop that arrives while section 3 is running prevents the host database from opening", async () => {
    const f = fixture()
    const controller = new AbortController()
    const reader = await f.bind(controller.signal)
    f.hooks.lstat = () => controller.abort()
    unavailable(reader, "disposed", true)
    expect(f.log).not.toContain("open:host")
  })
  test("dispose wins over a latch and a latch survives dispose", async () => {
    const f = fixture()
    const reader = await f.bind()
    let armed = true
    f.hooks.close = conn => { if (conn === "host" && armed) { armed = false; throw new Error("close") } }
    unavailable(reader, "close-failed", true)
    reader.dispose()
    expect(reader.read(IDS)).toMatchObject({ reason: "disposed" })
  })
})

describe("static constraints on the module", () => {
  const source = readFileSync(new URL("../src/placement-reader.ts", import.meta.url), "utf8")
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")

  test("the SQL allowlist is exactly ADR section 4 plus its read-only journal_size_limit, ROLLBACK, ARS-026's E15 statement and the :memory: version query", () => {
    expect(PLACEMENT_SQL).toEqual({
      engineVersion: "SELECT sqlite_version()", queryOnly: "PRAGMA query_only = 1", busyTimeout: "PRAGMA busy_timeout = 0", trustedSchema: "PRAGMA trusted_schema = 0",
      journalSizeLimit: "PRAGMA journal_size_limit", begin: "BEGIN", migrations: "SELECT id FROM migration LIMIT 1001", workspaceColumns: "SELECT name FROM pragma_table_info('workspace')",
      sessionColumns: "SELECT name, type, pk FROM pragma_table_info('session_v2')", journalMode: "PRAGMA journal_mode", commit: "COMMIT", rollback: "ROLLBACK",
    })
    expect(placementRowsSql(2)).toBe("SELECT id, project_id, typeof(workspace_id), directory, time_updated FROM session_v2 WHERE id IN (?, ?)")
    // The placement (file) connection: every section 4 statement and ROLLBACK, the 50 row arities, and NOT the engine-version query (ADR-011 section 8: that is the :memory: connection's only statement).
    for (const [name, sql] of Object.entries(PLACEMENT_SQL)) expect(isPlacementSql(sql), name).toBe(name !== "engineVersion")
    for (let count = 1; count <= 50; count++) expect(isPlacementSql(placementRowsSql(count))).toBe(true)
    // The :memory: connection: that one statement, and none of the file connection's (the other direction).
    expect(isMemorySql(PLACEMENT_SQL.engineVersion)).toBe(true)
    for (const [name, sql] of Object.entries(PLACEMENT_SQL)) if (name !== "engineVersion") expect(isMemorySql(sql), name).toBe(false)
    for (let count = 1; count <= 50; count++) expect(isMemorySql(placementRowsSql(count))).toBe(false)
    for (const sql of ["", "select sqlite_version()", "SELECT sqlite_version() ", "SELECT sqlite_version();", "SELECT sqlite_version(), 1", "SELECT 1", "SELECT * FROM session_v2", "PRAGMA journal_mode", "BEGIN", "ROLLBACK"]) expect(isMemorySql(sql), sql).toBe(false)
    for (const sql of [
      placementRowsSql(0), placementRowsSql(51), "SELECT * FROM session_v2", "SELECT id FROM migration", "PRAGMA journal_size_limit = 0", "PRAGMA journal_size_limit=-1",
      "PRAGMA journal_mode = DELETE", "PRAGMA journal_mode = wal", "PRAGMA query_only = 0", "PRAGMA wal_checkpoint(TRUNCATE)", "PRAGMA wal_autocheckpoint = 0",
      "select sqlite_version()", "BEGIN IMMEDIATE", "SELECT id FROM migration LIMIT 1001 ", "SELECT name FROM credential", "INSERT INTO session_v2 VALUES (1)", "ATTACH 'x' AS y",
      "SELECT name FROM pragma_table_info('credential')", "SELECT * FROM pragma_table_info('workspace')", "SELECT id FROM workspace",
    ]) expect(isPlacementSql(sql)).toBe(false)
  })

  test("every statement is prepared in one place, through the allowlist, and nothing else can run SQL, write, delete or open files", () => {
    expect(code.match(/\.prepare\(/g)).toHaveLength(1)
    // The one prepare site checks the operation's closed list FIRST (and nothing is tracked or prepared when it refuses); every list is ADR-011's own or one of the three extensions.
    expect(code).toContain("if (!allowed(sql)) throw")
    expect(code.indexOf("if (!allowed(sql)) throw")).toBeLessThan(code.indexOf("db.prepare(sql)"))
    expect(code).toContain("const placementOnly: Allowed = isPlacementSql")
    expect([...code.matchAll(/withConnection\(([^,]+), (\w+),/g)].map(match => match[2])).toEqual(["memoryOnly", "allowed"]) // the engine-version probe on :memory: only, and the one snapshot on the file
    expect(code).toContain("const memoryOnly: Allowed = isMemorySql")
    expect(code).toMatch(/withConnection\(host\.sqlite\.openMemory, memoryOnly,/)
    expect([...code.matchAll(/snapshot(?:<RecipientBatch>)?\(([^,]+), ([^,]+),/g)].map(match => `${match[1]} / ${match[2]}`)).toEqual(["ids / placementOnly", "[] / placementOnly", "lookup.ids / withLookup(request.kind)", "undefined / forRecipients", "undefined / forHistory"])
    for (const forbidden of [/\.query\(/, /\.run\(/, /\.serialize\(/, /Database\.deserialize/, /openSync|readFile\(|\.promises|writeFile|appendFile|unlink|rename|truncate|mkdir|chmod|copyFile|createWriteStream|createReadStream|\bfs\.open|\.write\(/, /immutable|nolock|ATTACH|wal_checkpoint|wal_autocheckpoint/, /environ/]) expect(code).not.toMatch(forbidden)
    expect(code.match(/new Database\(/g)).toHaveLength(2)
    expect(code).toContain('{ readonly: true, create: false }')
    expect([...code.matchAll(/readFileSync\(([^,)]*)/g)].map(match => match[1])).toEqual(['"/proc/self/cmdline"', '"/proc/self/maps"', '"/proc/locks"'])
    // E17's one file open (ARS-026 section 5): read-only, no-follow, non-blocking, inside the real scan only; `/proc/self/exe` is stat'ed, never read.
    expect(code.match(/\bopen\(/g)).toHaveLength(1)
    expect(code).toContain("await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK)")
    expect(code).toContain('statSync("/proc/self/exe", { bigint: true })')
    expect(code).not.toMatch(/readFileSync\("\/proc\/self\/exe"|createHash|sha256/i)
    expect(code.match(/process\.env/g)).toHaveLength(1)
  })

  test("the snapshot path is synchronous: read is not async and the only awaits are owner setup's E17 scan", async () => {
    const reader = await fixture().bind()
    expect(Object.prototype.toString.call(reader.read)).toBe("[object Function]")
    // Every operation (read, readLookup, readRecipients) is in this slice: they share the one snapshot lifecycle, and none of them may await, probe the engine or open before the proof.
    const snapshot = code.slice(code.indexOf("const snapshot = "), code.indexOf("const reader: PlacementReader"))
    expect(snapshot).toContain("const read = ")
    expect(snapshot).toContain("const readLookup = ")
    expect(snapshot).toContain("const readRecipients = ")
    expect(snapshot.length).toBeGreaterThan(500)
    expect(snapshot).not.toMatch(/openMemory|engineVersion/) // no per-read engine probe
    expect(snapshot.indexOf("prove(host, path)")).toBeLessThan(snapshot.indexOf("openReadOnly")) // gate, proof, then the connection
    expect(snapshot).not.toMatch(/\bawait\b|\basync\b|\.then\(|setTimeout|queueMicrotask|Promise/)
    // bind's one E17 await (once per file) and, inside the real scan, open, stat, read and close.
    expect(code.match(/\bawait\b/g)).toHaveLength(6)
    const setup = code.slice(code.indexOf("export async function bindPlacementReaderOnHost"), code.indexOf("const probe = withConnection"))
    expect(setup.match(/\bawait\b/g)).toHaveLength(1)
    expect(setup.indexOf("bindDatabase(")).toBeLessThan(setup.indexOf("loadedCodeHasOneSqlite(host)")) // E7 before E17
    expect(setup).not.toMatch(/openReadOnly|openMemory|withConnection/) // nothing opens SQLite before E8
  })

  test("no I/O outside owner setup and reads: no timer, listener, watcher, worker or background task exists in the module, and the owner lifetime is only inspected", () => {
    expect(code).not.toMatch(/setTimeout|setInterval|setImmediate|queueMicrotask|addEventListener|\.on\(|\.once\(|\.watch\(|watchFile|\bWorker\b|Bun\.(spawn|serve|sleep)|\.unref\(|requestAnimationFrame/)
    expect([...code.matchAll(/lifetime\.(\w+)/g)].map(match => match[1])).toEqual(["aborted", "aborted", "aborted"]) // setup twice (before E1, after E17) and the stop gate
    // The production cleanup has no skip path: ROLLBACK runs whenever a transaction is open, and the reader never asks the database about it.
    expect(code).not.toMatch(/inTransaction/)
    expect(code.match(/exec\(PLACEMENT_SQL\.rollback\)/g)).toHaveLength(1)
    expect(code).toContain("if (transactionOpen) try { exec(PLACEMENT_SQL.rollback) }")
  })

  test("after the owner is bound the reader does nothing by itself: no host call from time passing, a lifetime abort, dispose or state", async () => {
    const f = fixture()
    const lifetime = new AbortController()
    const reader = await f.bind(lifetime.signal)
    const snapshot = () => JSON.stringify([f.log, f.calls.lstat, f.calls.descriptors, f.calls.locks, f.calls.maps, f.calls.scans, [...f.calls.envNames].sort()])
    const settled = snapshot()
    for (const _ of [1, 2, 3]) await new Promise<void>(resolve => setTimeout(resolve, 5))
    expect(snapshot()).toBe(settled)
    expect(reader.state()).toBe("ready")
    expect(snapshot()).toBe(settled)
    lifetime.abort()
    for (const _ of [1, 2]) await Promise.resolve()
    expect(snapshot()).toBe(settled)
    expect(reader.state()).toBe("disposed")
    reader.dispose()
    expect(snapshot()).toBe(settled)
  })

  test("the fault seam cannot be reached from production: only tests and the seam import it, the production binder takes no host, and the reader carries no fault hooks", () => {
    const root = new URL("..", import.meta.url).pathname
    const files = [...new Bun.Glob("src/**/*.ts").scanSync(root), "server.ts"]
    // Import statements only: the module header and comments may name the seam.
    const importing = (module: string) => files.filter(file => new RegExp(`from\\s+"[^"]*${module}(\\.js)?"`).test(readFileSync(root + file, "utf8"))).sort()
    expect(importing("placement-qualification")).toEqual([])
    // The dashboard's placement module is the one production importer, and only of `bindPlacementReader` (its own static test pins that).
    // The plugin, the Session roots source bridge and the retained Timeline owner name the reader's TYPES only: each is handed a bound reader (or the result of one of its operations) and has no way to bind one.
    // DELIBERATE PIN UPDATE (Action e3d57090, plugin capture): the plugin names the reader's TYPE only (`SharedReader`, the parameter of the owner callback the placement
    // source calls once). It has no way to bind one, and no value import (checked below, and in session-marks-plugin-native.test.ts).
    // DELIBERATE PIN UPDATE (Action e3d57090, route assembly, ARS-025 sections 12.1 and 12.3): the dashboard route composition names the reader's TYPE only, for the
    // reader slot it is handed (`Pick<SharedReader, "readRecipients" | "state">`, exactly): no binder, no `read` or `readLookup`, no `dispose`. Its one call, the Timeline
    // owner's `source.recipients`, is reached only through the reported-recipient capability, which that composition passes as `() => false`.
    // Cross-project history also receives the bound reader. Its type-only import is checked alongside the existing consumers below.
    expect(importing("placement-reader")).toEqual(["src/cross-project-history.ts", "src/dashboard-placement.ts", "src/dashboard-routes.ts", "src/placement-qualification.ts", "src/plugin.ts", "src/roots-source-bridge.ts", "src/session-timeline-owner.ts"])
    expect(readFileSync(root + "src/plugin.ts", "utf8")).toMatch(/^import type \{ SharedReader \} from "\.\/placement-reader\.js"$/m)
    expect(readFileSync(root + "src/plugin.ts", "utf8").match(/import \{[^}]*\} from "\.\/placement-reader\.js"/g)).toBeNull()
    const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")
    for (const file of ["src/cross-project-history.ts", "src/dashboard-routes.ts", "src/roots-source-bridge.ts", "src/session-timeline-owner.ts"]) {
      const body = withoutComments(readFileSync(root + file, "utf8"))
      // Exactly one statement, a `import type { ... }`, and no other mention of the module: not a value import (also `import { type X }`, which still loads it), `export ... from`, side-effect, dynamic or `require` form.
      expect(body.match(/^import type \{[^}]*\} from "\.\/placement-reader\.js"$/gm), file).toHaveLength(1)
      expect(body.match(/placement-reader/g), file).toHaveLength(1)
    }
    // The route composition's one statement and the one reader shape it may hold, exactly. Widening the slot to `read`, `readLookup` or `dispose` fails here (and the compiler rejects any use of them).
    const routes = withoutComments(readFileSync(root + "src/dashboard-routes.ts", "utf8"))
    expect(routes.match(/^import .*placement-reader.*$/gm)).toEqual(['import type { SharedReader } from "./placement-reader.js"'])
    expect(routes.match(/\bPick<SharedReader,[^>]*>/g)).toEqual(['Pick<SharedReader, "readRecipients" | "state">'])
    expect(routes.match(/\bSharedReader\b/g)).toHaveLength(2) // the import and that one slot type
    expect(files.filter(file => /bindPlacementReaderOnHost/.test(readFileSync(root + file, "utf8"))).sort()).toEqual(["src/placement-qualification.ts", "src/placement-reader.ts"])
    expect(bindPlacementReader.length).toBe(1)
    expect(code).not.toMatch(/placement-qualification|injectPlacementFault|PlacementFault/)
    expect(JSON.parse(readFileSync(root + "package.json", "utf8")).exports).toEqual({ ".": "./server.ts", "./server": "./server.ts" })
  })

  test("one thread (ARS-026 section 2): the reader module neither imports nor creates nor posts to a Worker, and imports no thread module", () => {
    expect(code).not.toMatch(/\bWorker\b|worker_threads|node:worker|postMessage|SharedArrayBuffer|MessageChannel|BroadcastChannel|Atomics\./)
    expect([...source.matchAll(/^import .* from "([^"]+)"$/gm)].map(match => match[1])).toEqual(["bun:sqlite", "node:fs", "node:fs/promises", "node:os", "node:path", "./dispatch-activity.js", "./dispatch-recipient-lookup.js", "./placement-admission.js", "./placement-lookup.js"])
  })
})

// ADR-018 / ARS-026 section 7 item 1: the dashboard reader admits by the runtime data contract, never by release. The ADR-012 profile table remains for the
// capabilities ADR-018 section 7 leaves on it; these cases pin that it is no longer an input of the reader.
describe("version independence (ARS-026 section 7 item 1) and the remaining ADR-012 table", () => {
  const STOCK_251 = "68a16c6e3c1ee6d1872bfdc8d5f42aeedfed863cfff3fc4a69e895678d9e025b"
  const STOCK_261 = "25c545e46011ddbed9db0bd66c6fd5da406548572e51c74e4b918ed1f02761e6"
  const LABELS: unknown[] = [undefined, "", "9.9.9", "2.5.1", "2.6.1", "2.6.4", "2.7.0-rc.1", null, 264, {}]

  for (const version of LABELS) {
    test(`a conforming host reporting version ${JSON.stringify(version) ?? "absent"} binds and reads; the label decides nothing`, async () => {
      const f = fixture({ version })
      const reader = await f.bind()
      expect(reader.engine).toEqual({ sqliteVersion: "3.53.4" })
      expect(reader.read(IDS)).toMatchObject({ available: true, evidence: { sqliteVersion: "3.53.4" } })
      expect(f.log.filter(entry => entry.startsWith("path:"))).toEqual([`path:${R}`])
    })
  }
  test("the same host refuses for the same contract reason whatever version it reports: the version is never the reason", async () => {
    for (const version of LABELS) {
      const f = fixture({ version, cmdline: ["/opt/opencode", "serve", "--service"] })
      expect([version, await bindPlacementReaderOnHost(f.owner(), f.host)]).toEqual([version, { bound: false, reason: "unsupported-launch" }])
    }
  })
  test("no executable digest: an executable whose bytes match no profile binds, and the host has no hashing input at all", async () => {
    const f = fixture()
    expect(Object.keys(f.host)).not.toContain("executableSha256")
    // The executable is recognised by identity only (E17); any inode works, and nothing about it is compared with a reviewed build.
    for (const ino of [900n, 12345n]) {
      const g = fixture()
      g.world.executable = { dev: DEV, ino }
      g.world.maps = g.world.maps.map(line => line.replace(" 900 ", ` ${ino} `))
      expect((await bindPlacementReaderOnHost(g.owner(), g.host)).bound).toBe(true)
    }
  })

  test("the remaining profile table: 2.5.1 and 2.6.1, each with its one reviewed latest-channel build and SQLite 3.53.4, frozen at every level", () => {
    expect(HOST_PROFILES.map(profile => profile.version)).toEqual(["2.5.1", "2.6.1"])
    expect(HOST_PROFILES.map(profile => profile.builds.map(build => [build.sha256, build.channel, build.sqliteVersion]))).toEqual([
      [[STOCK_251, "latest", "3.53.4"]], [[STOCK_261, "latest", "3.53.4"]]])
    expect(Object.isFrozen(HOST_PROFILES)).toBe(true)
    for (const profile of HOST_PROFILES) for (const value of [profile, profile.source, profile.builds, profile.capabilities, profile.migrationIDs, ...profile.builds]) expect(Object.isFrozen(value)).toBe(true)
  })

  test("capabilities: no profile lists a dashboard capability any more (ADR-018); 2.5.1 keeps the two ADR-012 capabilities, 2.6.1 none, any other version none", () => {
    expect(hostProfile("2.5.1")!.capabilities).toEqual(["semantic-native-read", "request-local-routing"])
    expect(hostProfile("2.6.1")!.capabilities).toEqual([])
    for (const profile of HOST_PROFILES) expect(profile.capabilities.some(capability => (capability as string).startsWith("dashboard-"))).toBe(false)
    for (const version of ["2.6.1", "2.6.4", "2.7.0", "", undefined, null]) for (const capability of ["semantic-native-read", "request-local-routing"] as const)
      expect([version, capability, hostCapability(version, capability)]).toEqual([version, capability, false])
    expect(hostCapability("2.5.1", "semantic-native-read")).toBe(true)
  })

  // The serving process is judged by the arguments after its own first element: not by where the file is, what it is called, how it was reached or which
  // launcher started it. The first element is whatever the kernel recorded for the program; it is read and ignored.
  const FIRST_ELEMENTS = [
    "/opt/opencode", "opencode", "./opencode", "../bin/opencode", "/custom tools/stock261", "/tmp/links/opencode", "/usr/local/bin/oc", "/proc/self/exe",
    "/home/user/.bun/install/global/node_modules/@opencode/cli-linux-x64/bin/opencode", "/nix/store/abc-opencode-2.6.1/bin/.opencode-wrapped", "/opt/OpenCode.AppImage",
    "/usr/bin/node", "/usr/bin/bun", "bun", "node.exe", "nodejs", "BUN", "", "/", "--service", "serve", "x\tz y", "ünïcode-ö", "a".repeat(4000),
  ]
  test("the first command-line element, whatever path or name it has, never changes the outcome, and nothing of it reaches the host", async () => {
    for (const first of FIRST_ELEMENTS) {
      const f = fixture({ cmdline: [first, "serve", "--stdio", "--port", "0"] })
      const binding = await bindPlacementReaderOnHost(f.owner(), f.host)
      expect([first.slice(0, 40), binding.bound]).toEqual([first.slice(0, 40), true])
      if (binding.bound) expect(binding.reader.read(IDS).available).toBe(true)
      expect(f.log.filter(entry => entry.startsWith("path:"))).toEqual([`path:${R}`])
    }
    for (const first of ["/opt/opencode", "bun", "node", ""]) {
      for (const rest of [["serve"], ["serve", "--service"], ["serve", "--stdio", "--stdio"], []]) {
        const f = fixture({ cmdline: [first, ...rest] })
        expect([first, rest, await bindPlacementReaderOnHost(f.owner(), f.host)]).toEqual([first, rest, { bound: false, reason: "unsupported-launch" }])
      }
    }
  })

  test("ARS-026 setup order: platform, owner, launch, configuration, data directory, database, loaded code, then the engine", async () => {
    const broken = () => {
      const f = fixture({ cmdline: ["/opt/opencode", "serve"], env: { OPENCODE_DB: "x" } })
      return { f, host: { ...f.host, realpath: () => "/elsewhere" } as PlacementHost }
    }
    const a = broken()
    expect(await bindPlacementReaderOnHost(a.f.owner({ workspaceID: "wrk_1" }), { ...a.host, platform: "darwin" })).toEqual({ bound: false, reason: "platform" })
    expect(await bindPlacementReaderOnHost(a.f.owner({ workspaceID: "wrk_1" }), a.host)).toEqual({ bound: false, reason: "owner-placed" })
    expect(await bindPlacementReaderOnHost(a.f.owner(), a.host)).toEqual({ bound: false, reason: "unsupported-launch" })
    const config = fixture({ env: { OPENCODE_DB: "x" } })
    expect(await bindPlacementReaderOnHost(config.owner(), { ...config.host, realpath: () => "/elsewhere" })).toEqual({ bound: false, reason: "unsupported-config", element: "OPENCODE_DB" })
    const directory = fixture()
    directory.world.locks = []
    expect(await bindPlacementReaderOnHost(directory.owner(), { ...directory.host, realpath: () => "/elsewhere" })).toEqual({ bound: false, reason: "data-directory" })
    expect(directory.calls.lstat).toBe(0)
    const database = fixture()
    database.world.locks = []
    database.world.mapsThrows = true
    expect(await bindPlacementReaderOnHost(database.owner(), database.host)).toEqual({ bound: false, reason: "database-not-held" })
    const loaded = fixture()
    loaded.world.mapsThrows = true
    loaded.world.version = "3.0.0"
    expect(await bindPlacementReaderOnHost(loaded.owner(), loaded.host)).toEqual({ bound: false, reason: "loaded-code-unreadable" })
    expect(loaded.log).toEqual([])
  })

  test("static: no digest, version, release-channel list or executable read in the reader or the placement source; host-version.ts is no input of either", () => {
    const code = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")
    for (const file of ["placement-reader.ts", "dashboard-placement.ts"]) {
      const body = code(file)
      expect(body, file).not.toMatch(/host-version/)
      expect(body, file).not.toMatch(/[0-9a-f]{64}/)
      expect(body, file).not.toMatch(/"2\.[0-9]+\.[0-9]+"/)
      expect(body, file).not.toMatch(/hostProfile|hostCapability|HOST_PROFILES|"latest"|"beta"|"prod"|"next"/)
    }
    const reader = code("placement-reader.ts")
    expect(reader).not.toMatch(/app\.version|execPath|argv|basename|extname|which\b|\bPATH\b|cmdline\(\)\s*\[|cmdline\(\)\.(at|shift|find|filter|map|includes)|readlink/)
    // The command line is read once, and only `slice(1)` of it is used.
    expect(reader.match(/host\.cmdline\(\)/g)).toHaveLength(1)
    expect(reader).toContain("const args = cmdline.slice(1)")
    // The four environment names are the whole list; PATH is not among them.
    expect(reader).toContain('export type PlacementEnvName = "OPENCODE_DB" | "OPENCODE_DISABLE_CHANNEL_DB" | "OPENCODE_TEST_HOME" | "XDG_DATA_HOME"')
    // The patterns and thresholds are constants in source (ARS-026 section 2, "Rules").
    expect(reader).toContain("const OWNER_PLACEMENT_KEY = /workspace|placement/i")
    expect(reader).toContain("const PLACEMENT_COLUMN = /workspace|placement|location/i")
    expect(reader).toContain("const MAX_MIGRATION_ROWS = 1000")
    expect(reader).toContain("const MIN_SQLITE = Object.freeze({ minor: 53, patch: 4 })")
    expect(code("host-version.ts").match(/sha256: "[0-9a-f]{64}"/g)).toHaveLength(2)
    for (const consumer of ["plugin.ts", "semantic-native-read.ts", "request-local-model-routing.ts", "dashboard-placement.ts", "session-journal.ts", "session-catalog.ts"])
      expect(code(consumer), consumer).not.toMatch(/"2\.[56]\.[0-9]+"|QUALIFIED_OPENCODE_HOST/)
  })
})
