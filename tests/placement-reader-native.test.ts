// Mock-only checks of the ADR-011 sections 3-5 candidate and the ADR-012 profile mechanism. No database is opened: the host is a fake that
// reproduces the Bun/SQLite contracts the module depends on (typed-array size, status codes, close(true)
// force-finalizing every tracked statement, a connection holding R-wal and R-shm descriptors until it is really closed)
// and records every effect.
import { test, expect, describe } from "bun:test"
import { readFileSync } from "node:fs"
import { injectPlacementFault } from "../src/placement-qualification.js"
import { HOST_PROFILES, hostCapability, hostProfile } from "../src/host-version.js"
import {
  bindPlacementReader, bindPlacementReaderOnHost, databaseFileName, isMemorySql, isPlacementSql, PLACEMENT_SQL, placementRowsSql,
  type FileFacts, type FileIdentity, type HostLabels, type PlacementDatabase, type PlacementHost, type PlacementReader, type PlacementUnavailable, type SnapshotBinding,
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
  PLACEMENT_SQL.begin, PLACEMENT_SQL.migrations, PLACEMENT_SQL.sessionColumns, "ROWS", PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit,
]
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

/** The reviewed 2.5.1 stock build is the default host; `version` selects another profile and takes that profile's reviewed build, digest and inventory. */
function fixture(options: { cmdline?: string[]; env?: Record<string, string>; digest?: string; version?: string; channel?: unknown } = {}) {
  const profile = hostProfile(options.version ?? "2.5.1")!
  const app: HostLabels = { version: profile.version, channel: "channel" in options ? options.channel : profile.builds[0]!.channel }
  const owner = (extra: { workspaceID?: string; lifetime?: AbortSignal; app?: HostLabels } = {}) =>
    ({ workspaceID: extra.workspaceID, lifetime: extra.lifetime ?? new AbortController().signal, app: extra.app ?? app })
  const log: string[] = []
  const calls = { lstat: 0, descriptors: 0, locks: 0, hash: 0, envNames: new Set<string>() }
  const hooks: Hooks = {}
  const world = {
    files: new Map<string, FileFacts | undefined>([[R, facts(INO.main)], [`${R}-wal`, facts(INO.wal)], [`${R}-shm`, facts(INO.shm)]]),
    fds: [{ dev: DEV, ino: 7n }, { dev: DEV, ino: INO.main }, { dev: DEV, ino: INO.wal }, { dev: DEV, ino: INO.shm }] as FileIdentity[],
    locks: [MAIN_LOCK, SHM_LOCK, "3: FLOCK  ADVISORY  WRITE 4242 fc:01:9 0 EOF", "4: POSIX  ADVISORY  READ  777 fc:01:101 1073741826 1073742335", "garbled"],
    realpath: (path: string) => path,
    version: "3.53.4" as unknown,
    journalSizeLimit: -1 as unknown,
    journalMode: "wal" as unknown,
    migrations: [...profile.migrationIDs] as unknown[],
    columns: columns(),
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
    executableSha256: async () => { calls.hash++; return options.digest ?? profile.builds[0]!.sha256 },
    realpath: path => world.realpath(path),
    lstat: path => { calls.lstat++; hooks.lstat?.(path); return world.files.get(path) },
    descriptorTargets: () => { calls.descriptors++; if (world.descriptorsThrow) throw new Error("fd table unreadable"); return world.fds },
    locks: () => { calls.locks++; if (world.locksThrow) throw new Error("locks unreadable"); return world.locks.join("\n") },
    sqlite: { persistWalOp: PERSIST_WAL_OP, openReadOnly: path => { log.push(`path:${path}`); return database("host") }, openMemory: () => database("memory") },
  }
  const count = (prefix: string) => log.filter(entry => entry.startsWith(prefix)).length
  const hostSql = () => log.filter(entry => entry.startsWith("prepare:host:")).map(entry => entry.slice("prepare:host:".length))
  const bind = async (lifetime = new AbortController().signal) => {
    const binding = await bindPlacementReaderOnHost(owner({ lifetime }), host)
    if (!binding.bound) throw new Error(`unbound: ${binding.reason}`)
    return binding.reader
  }
  return { host, world, hooks, log, calls, count, hostSql, bind, app, owner, profile }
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

describe("binding (ADR section 1 and 2, P1 only)", () => {
  test("a stock stdio launch with the default path binds, hashing the executable once and reading no database file", async () => {
    const f = fixture()
    const reader = await f.bind()
    expect(f.calls).toMatchObject({ hash: 1, lstat: 0, descriptors: 0, locks: 0 })
    // Owner setup runs the engine probe once, on :memory:; no file is touched and no placement connection exists yet.
    expect(f.log).toEqual(["open:memory", `prepare:memory:${PLACEMENT_SQL.engineVersion}`, `values:memory:${PLACEMENT_SQL.engineVersion}`, `finalize:memory:${PLACEMENT_SQL.engineVersion}`, "close:memory:true"])
    expect(reader.engine).toEqual({ sqliteVersion: "3.53.4" })
    expect(reader.read(IDS).available).toBe(true)
    expect(reader.read(IDS).available).toBe(true)
    expect(f.calls.hash).toBe(1)
    expect([...f.calls.envNames].sort()).toEqual(["OPENCODE_DB", "OPENCODE_DISABLE_CHANNEL_DB", "OPENCODE_TEST_HOME", "XDG_DATA_HOME"])
    expect(f.log.filter(entry => entry.startsWith("path:"))).toEqual([`path:${R}`, `path:${R}`])
  })

  test("an absolute XDG_DATA_HOME moves the derived path with it and is normalized as the host does", async () => {
    const f = fixture({ env: { XDG_DATA_HOME: "/srv/data/../xdg/" } })
    f.world.files = new Map([["/srv/xdg/opencode/opencode.db", facts(INO.main)], ["/srv/xdg/opencode/opencode.db-wal", facts(INO.wal)], ["/srv/xdg/opencode/opencode.db-shm", facts(INO.shm)]])
    expect((await f.bind()).read(IDS).available).toBe(true)
    expect(f.log).toContain("path:/srv/xdg/opencode/opencode.db")
  })

  const launches: [string, string[]][] = [
    ["a bare executable", ["/opt/opencode"]], ["foreground serve", ["/opt/opencode", "serve", "--port", "0"]],
    ["service mode", ["/opt/opencode", "serve", "--service"]], ["stdio and service", ["/opt/opencode", "serve", "--stdio", "--service"]],
    ["another command", ["/opt/opencode", "run", "--stdio"]], ["an extra flag", ["/opt/opencode", "serve", "--stdio", "--extra"]],
    ["a repeated stdio", ["/opt/opencode", "serve", "--stdio", "--stdio"]], ["a repeated port", ["/opt/opencode", "serve", "--stdio", "--port", "1", "--port", "2"]],
    ["a non-numeric port", ["/opt/opencode", "serve", "--stdio", "--port", "x"]], ["a port without a value", ["/opt/opencode", "serve", "--stdio", "--port"]],
    ["a hostname that is a flag", ["/opt/opencode", "serve", "--stdio", "--hostname", "--stdio"]], ["flags before serve", ["/opt/opencode", "--stdio", "serve"]],
  ]
  for (const [name, cmdline] of launches) {
    test(`refuses ${name}`, async () => {
      const f = fixture({ cmdline })
      expect(await bindPlacementReaderOnHost(f.owner(), f.host)).toEqual({ bound: false, reason: "unsupported-launch" })
      expect(f.calls.hash).toBe(0)
    })
  }
  for (const cmdline of [["/opt/opencode", "serve", "--stdio"], ["/opt/opencode", "serve", "--stdio", "--port=0", "--hostname=127.0.0.1"], ["/opt/opencode", "serve", "--hostname", "127.0.0.1", "--stdio", "--port", "4096"]]) {
    test(`accepts ${cmdline.slice(1).join(" ")}`, async () => {
      const f = fixture({ cmdline })
      expect((await bindPlacementReaderOnHost(f.owner(), f.host)).bound).toBe(true)
    })
  }

  const configs: [string, Record<string, string>][] = [
    ["OPENCODE_DB set", { OPENCODE_DB: "/tmp/x.db" }], ["OPENCODE_DB set but empty", { OPENCODE_DB: "" }],
    ["OPENCODE_DISABLE_CHANNEL_DB set", { OPENCODE_DISABLE_CHANNEL_DB: "1" }], ["OPENCODE_TEST_HOME set", { OPENCODE_TEST_HOME: "/tmp/h" }],
    ["a relative XDG_DATA_HOME", { XDG_DATA_HOME: "relative-data" }], ["an empty XDG_DATA_HOME", { XDG_DATA_HOME: "" }],
  ]
  for (const [name, env] of configs) {
    test(`refuses ${name}`, async () => {
      const f = fixture({ env })
      expect(await bindPlacementReaderOnHost(f.owner(), f.host)).toEqual({ bound: false, reason: "unsupported-config" })
      expect(f.calls.hash).toBe(0)
    })
  }

  test("refuses a relative home directory, a non-linux platform, a placed owner, an aborted lifetime, a symlinked data directory and a foreign or unreadable executable", async () => {
    const stock = fixture()
    const bind = (host: PlacementHost, workspaceID?: string, lifetime = new AbortController().signal) => bindPlacementReaderOnHost(stock.owner({ workspaceID, lifetime }), host)
    const base = stock.host
    expect(await bind({ ...base, homedir: () => "relative/home" })).toEqual({ bound: false, reason: "unsupported-config" })
    expect(await bind({ ...base, platform: "darwin" })).toEqual({ bound: false, reason: "platform" })
    expect(await bind(base, "wrk_1")).toEqual({ bound: false, reason: "owner-placed" })
    const aborted = new AbortController()
    aborted.abort()
    expect(await bind(base, undefined, aborted.signal)).toEqual({ bound: false, reason: "stopped" })
    expect(await bind({ ...base, realpath: () => "/elsewhere" })).toEqual({ bound: false, reason: "data-directory" })
    expect(await bind({ ...base, realpath: () => { throw new Error("ENOENT") } })).toEqual({ bound: false, reason: "data-directory" })
    expect(await bind(fixture({ digest: "0".repeat(64) }).host)).toEqual({ bound: false, reason: "artifact" })
    expect(await bind({ ...base, executableSha256: async () => { throw new Error("EACCES") } })).toEqual({ bound: false, reason: "artifact" })
  })

  test("a lifetime aborted while the executable is being hashed does not bind", async () => {
    const controller = new AbortController()
    const f = fixture()
    const host = { ...f.host, executableSha256: async () => { controller.abort(); return f.profile.builds[0]!.sha256 } }
    expect(await bindPlacementReaderOnHost(f.owner({ lifetime: controller.signal }), host)).toEqual({ bound: false, reason: "stopped" })
  })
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

  test("a version other than 3.53.4 binds a reader that is latched at birth: no placement connection, no proof, no second probe", async () => {
    const f = fixture()
    f.world.version = "3.54.1"
    const reader = await f.bind()
    expect(reader.engine).toEqual({ sqliteVersion: "3.54.1", failure: "engine-version" })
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
    test(`a latched reader is bound when ${name}; no host file is read and no placement connection opens`, async () => {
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

  test("only engine-contract failures latch: busy, schema, inventory, journal mode and lock-proof failures recover on the next read", async () => {
    const f = fixture()
    const reader = await f.bind()
    const cases: [string, () => void, () => void, string][] = [
      ["schema", () => { f.world.columns = f.world.columns.filter(row => row[0] !== "workspace_id") }, () => { f.world.columns = columns() }, "schema"],
      ["journal mode", () => { f.world.journalMode = "delete" }, () => { f.world.journalMode = "wal" }, "journal-mode"],
      ["inventory", () => { f.world.migrations = [] }, () => { f.world.migrations = [...f.profile.migrationIDs] }, "migration-inventory"],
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

describe("snapshot validation (ADR section 4 steps 4-7)", () => {
  const inventory = [...hostProfile("2.5.1")!.migrationIDs]
  const present = (id: string) => inventory.filter(entry => entry !== id)
  const migrationCases: [string, () => unknown[], string][] = [
    ["a missing inventory ID", () => present("20260823191254_nullable_workspace_binding"), "migration-inventory"],
    ["an ID newer than the inventory", () => [...inventory, "20270101000000_future"], "migration-inventory"],
    ["a non-string ID", () => [...inventory, 7], "migration-inventory"],
    ["more than 1,000 rows", () => [...inventory, ...Array.from({ length: 926 }, (_, index) => `2025${String(index).padStart(10, "0")}_legacy`)], "migration-inventory"],
  ]
  for (const [name, ids, reason] of migrationCases) {
    test(`${name} is unavailable and rolled back`, async () => {
      const f = fixture()
      f.world.migrations = ids()
      unavailable(await f.bind(), reason)
      expect(f.hostSql().slice(-2)).toEqual([PLACEMENT_SQL.migrations, PLACEMENT_SQL.rollback])
    })
  }
  test("older unknown legacy IDs are allowed (database upgraded from earlier releases)", async () => {
    const f = fixture()
    f.world.migrations = ["20250101000000_legacy", ...inventory, "0001_older"]
    expect((await f.bind()).read(IDS).available).toBe(true)
  })

  const schemaCases: [string, (rows: unknown[][]) => unknown[][]][] = [
    ["id is INTEGER", rows => rows.map(row => (row[0] === "id" ? ["id", "integer", 1] : row))],
    ["id is not the primary key", rows => rows.map(row => (row[0] === "id" ? ["id", "text", 0] : row))],
    ["workspace_id is missing", rows => rows.filter(row => row[0] !== "workspace_id")],
    ["time_updated is TEXT", rows => rows.map(row => (row[0] === "time_updated" ? ["time_updated", "text", 0] : row))],
    ["a column type is not a string", rows => rows.map(row => (row[0] === "directory" ? ["directory", null, 0] : row))],
  ]
  for (const [name, change] of schemaCases) {
    test(`unavailable when ${name}`, async () => {
      const f = fixture()
      f.world.columns = change(columns())
      unavailable(await f.bind(), "schema")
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
  const edit = (change: (world: ReturnType<typeof fixture>["world"]) => void, reason: string) => async () => {
    const f = fixture()
    change(f.world)
    const reader = await f.bind()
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
      const result = unavailable(reader, "busy")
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
    f.hooks.lstat = () => controller.abort()
    unavailable(await f.bind(controller.signal), "disposed", true)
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

  test("the SQL allowlist is exactly ADR section 4 plus its read-only journal_size_limit, ROLLBACK and the :memory: version query", () => {
    expect(PLACEMENT_SQL).toEqual({
      engineVersion: "SELECT sqlite_version()", queryOnly: "PRAGMA query_only = 1", busyTimeout: "PRAGMA busy_timeout = 0", trustedSchema: "PRAGMA trusted_schema = 0",
      journalSizeLimit: "PRAGMA journal_size_limit", begin: "BEGIN", migrations: "SELECT id FROM migration LIMIT 1001",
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
    ]) expect(isPlacementSql(sql)).toBe(false)
  })

  test("every statement is prepared in one place, through the allowlist, and nothing else can run SQL, write, delete or open files", () => {
    expect(code.match(/\.prepare\(/g)).toHaveLength(1)
    // The one prepare site checks the operation's closed list FIRST (and nothing is tracked or prepared when it refuses); every list is ADR-011's own or one of the two extensions.
    expect(code).toContain("if (!allowed(sql)) throw")
    expect(code.indexOf("if (!allowed(sql)) throw")).toBeLessThan(code.indexOf("db.prepare(sql)"))
    expect(code).toContain("const placementOnly: Allowed = isPlacementSql")
    expect([...code.matchAll(/withConnection\(([^,]+), (\w+),/g)].map(match => match[2])).toEqual(["memoryOnly", "allowed"]) // the engine-version probe on :memory: only, and the one snapshot on the file
    expect(code).toContain("const memoryOnly: Allowed = isMemorySql")
    expect(code).toMatch(/withConnection\(host\.sqlite\.openMemory, memoryOnly,/)
    expect([...code.matchAll(/snapshot(?:<RecipientBatch>)?\(([^,]+), ([^,]+),/g)].map(match => `${match[1]} / ${match[2]}`)).toEqual(["ids / placementOnly", "[] / placementOnly", "lookup.ids / withLookup(request.kind)", "undefined / forRecipients"])
    for (const forbidden of [/\.query\(/, /\.run\(/, /\.serialize\(/, /Database\.deserialize/, /openSync|readFile\(|\.promises|writeFile|appendFile|unlink|rename|truncate|mkdir|chmod|copyFile|createWriteStream|\bfs\.open/, /immutable|nolock|ATTACH|wal_checkpoint|wal_autocheckpoint/, /environ/]) expect(code).not.toMatch(forbidden)
    expect(code.match(/new Database\(/g)).toHaveLength(2)
    expect(code).toContain('{ readonly: true, create: false }')
    expect([...code.matchAll(/readFileSync\(([^,)]*)/g)].map(match => match[1])).toEqual(['"/proc/self/cmdline"', '"/proc/locks"'])
    expect(code.match(/process\.env/g)).toHaveLength(1)
  })

  test("the snapshot path is synchronous: read is not async and the only awaits are the one-time executable hash", async () => {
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
    expect(code.match(/\bawait\b/g)).toHaveLength(2) // bind's digest, and the digest stream inside the real host
  })

  test("no I/O outside owner setup and reads: no timer, listener, watcher, worker or background task exists in the module, and the owner lifetime is only inspected", () => {
    expect(code).not.toMatch(/setTimeout|setInterval|setImmediate|queueMicrotask|addEventListener|\.on\(|\.once\(|\.watch\(|watchFile|\bWorker\b|Bun\.(spawn|serve|sleep)|\.unref\(|requestAnimationFrame/)
    expect([...code.matchAll(/lifetime\.(\w+)/g)].map(match => match[1])).toEqual(["aborted", "aborted", "aborted"]) // setup twice and the stop gate
    // The production cleanup has no skip path: ROLLBACK runs whenever a transaction is open, and the reader never asks the database about it.
    expect(code).not.toMatch(/inTransaction/)
    expect(code.match(/exec\(PLACEMENT_SQL\.rollback\)/g)).toHaveLength(1)
    expect(code).toContain("if (transactionOpen) try { exec(PLACEMENT_SQL.rollback) }")
  })

  test("after the owner is bound the reader does nothing by itself: no host call from time passing, a lifetime abort, dispose or state", async () => {
    const f = fixture()
    const lifetime = new AbortController()
    const reader = await f.bind(lifetime.signal)
    const snapshot = () => JSON.stringify([f.log, f.calls.lstat, f.calls.descriptors, f.calls.locks, f.calls.hash, [...f.calls.envNames].sort()])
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
    expect(importing("placement-reader")).toEqual(["src/dashboard-placement.ts", "src/dashboard-routes.ts", "src/placement-qualification.ts", "src/plugin.ts", "src/roots-source-bridge.ts", "src/session-timeline-owner.ts"])
    expect(readFileSync(root + "src/plugin.ts", "utf8")).toMatch(/^import type \{ SharedReader \} from "\.\/placement-reader\.js"$/m)
    expect(readFileSync(root + "src/plugin.ts", "utf8").match(/import \{[^}]*\} from "\.\/placement-reader\.js"/g)).toBeNull()
    const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")
    for (const file of ["src/dashboard-routes.ts", "src/roots-source-bridge.ts", "src/session-timeline-owner.ts"]) {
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
})

// ADR-012: per-version profiles of reviewed builds. The mock host reproduces what the serving process would show; every case below runs the real
// `bindPlacementReaderOnHost` and `read` against the frozen `HOST_PROFILES` table, never a test-local table.
describe("host profiles of reviewed builds (ADR-012)", () => {
  const STOCK_251 = "68a16c6e3c1ee6d1872bfdc8d5f42aeedfed863cfff3fc4a69e895678d9e025b"
  const STOCK_261 = "25c545e46011ddbed9db0bd66c6fd5da406548572e51c74e4b918ed1f02761e6"
  const VERSIONS = ["2.5.1", "2.6.1"] as const

  test("the table has exactly the 2.5.1 and 2.6.1 profiles, each with its one reviewed latest-channel build and SQLite 3.53.4, and is frozen at every level", () => {
    expect(HOST_PROFILES.map(profile => profile.version)).toEqual(["2.5.1", "2.6.1"])
    expect(HOST_PROFILES.map(profile => profile.source)).toEqual([
      { tag: "v2.5.1", commit: "d98c6c183c72d0f9aa66108721b2a27c04936df2" }, { tag: "v2.6.1", commit: "a16cfc2336b4e7a1f9ce2f0f9b218eb35c22a222" }])
    expect(HOST_PROFILES.map(profile => profile.builds.map(build => [build.sha256, build.channel, build.sqliteVersion]))).toEqual([
      [[STOCK_251, "latest", "3.53.4"]], [[STOCK_261, "latest", "3.53.4"]]])
    expect(Object.isFrozen(HOST_PROFILES)).toBe(true)
    for (const profile of HOST_PROFILES) {
      for (const value of [profile, profile.source, profile.builds, profile.capabilities, profile.migrationIDs, ...profile.builds]) expect(Object.isFrozen(value)).toBe(true)
      expect(() => { (profile.migrationIDs as string[]).push("20270101000000_x") }).toThrow()
      expect(() => { (profile.builds[0] as { sha256: string }).sha256 = "0".repeat(64) }).toThrow()
    }
  })

  test("the inventories are the 75 IDs of d98c6c18 and the 78 IDs of a16cfc23, strictly increasing, the second being the first plus three newer migrations", () => {
    const old = hostProfile("2.5.1")!.migrationIDs, next = hostProfile("2.6.1")!.migrationIDs
    expect(old).toHaveLength(75)
    expect(next).toHaveLength(78)
    for (const ids of [old, next]) { expect(new Set(ids).size).toBe(ids.length); expect([...ids].sort()).toEqual([...ids]) }
    expect(old.at(-1)).toBe("20261209143635_add_env_secret")
    expect(next.slice(0, 75)).toEqual([...old])
    expect(next.slice(75)).toEqual(["20261209191917_session_media_blobs", "20261210063519_automation_timeout", "20261211112203_session_asset"])
  })

  test("capabilities: 2.5.1 keeps all four, 2.6.1 has the dashboard only, and every other version, absent or malformed value has none", () => {
    expect(hostProfile("2.5.1")!.capabilities).toEqual(["dashboard-placement", "dashboard-family", "semantic-native-read", "request-local-routing"])
    expect(hostProfile("2.6.1")!.capabilities).toEqual(["dashboard-placement", "dashboard-family"])
    expect(hostCapability("2.6.1", "dashboard-family")).toBe(true)
    expect(hostCapability("2.6.1", "semantic-native-read")).toBe(false)
    expect(hostCapability("2.6.1", "request-local-routing")).toBe(false)
    for (const version of ["2.6.0", "2.6.2", "2.5.0", "2.5.2", "2.4.2", "2.7.0", "3.0.0", "2.6.1-dev", "2.6.1 ", " 2.6.1", "v2.6.1", "2.6", "2", "2.x", ">=2.5.1", "", "latest", undefined, null, 2.6, {}, ["2.6.1"]])
      for (const capability of ["dashboard-placement", "dashboard-family", "semantic-native-read", "request-local-routing"] as const) expect([version, hostCapability(version, capability)]).toEqual([version, false])
  })

  for (const version of VERSIONS) {
    test(`${version}: the reviewed build binds, reads the exact opencode.db and runs its own migration inventory`, async () => {
      const f = fixture({ version })
      const reader = await f.bind()
      expect(f.calls).toMatchObject({ hash: 1, lstat: 0, descriptors: 0, locks: 0 })
      expect(reader.engine).toEqual({ sqliteVersion: "3.53.4" })
      expect(reader.read(IDS)).toMatchObject({ available: true, evidence: { sqliteVersion: "3.53.4" } })
      expect(f.log.filter(entry => entry.startsWith("path:"))).toEqual([`path:${R}`])
      expect(f.world.migrations).toHaveLength(version === "2.5.1" ? 75 : 78)
    })
  }

  test("the inventory belongs to the profile: a database of the other version's migrations is refused, in both directions, and recovers when repaired", async () => {
    // A 2.6.1 host starting on a database it has not migrated cannot happen (it migrates at start), but the reader must not rely on that.
    const behind = fixture({ version: "2.6.1" })
    behind.world.migrations = [...hostProfile("2.5.1")!.migrationIDs]
    const reader261 = await behind.bind()
    unavailable(reader261, "migration-inventory")
    behind.world.migrations = [...hostProfile("2.6.1")!.migrationIDs]
    expect(reader261.read(IDS).available).toBe(true)
    // Rollback: the 2.5.1 profile on a database the 2.6.1 host migrated. Loom never changes the database; it refuses to read it.
    const ahead = fixture({ version: "2.5.1" })
    ahead.world.migrations = [...hostProfile("2.6.1")!.migrationIDs]
    const reader251 = await ahead.bind()
    unavailable(reader251, "migration-inventory")
    ahead.world.migrations = [...hostProfile("2.5.1")!.migrationIDs]
    expect(reader251.read(IDS).available).toBe(true)
    // Each of the three 2.6.1-only migrations is individually required by the 2.6.1 profile.
    for (const id of hostProfile("2.6.1")!.migrationIDs.slice(75)) {
      const f = fixture({ version: "2.6.1" })
      f.world.migrations = hostProfile("2.6.1")!.migrationIDs.filter(entry => entry !== id)
      unavailable(await f.bind(), "migration-inventory")
    }
  })

  test("a reviewed digest is admitted only under its own version: each profile refuses the other's build, before any file is read", async () => {
    for (const [version, other] of [["2.5.1", STOCK_261], ["2.6.1", STOCK_251]] as const) {
      const f = fixture({ version, digest: other })
      expect(await bindPlacementReaderOnHost(f.owner(), f.host)).toEqual({ bound: false, reason: "artifact" })
      expect(f.calls).toMatchObject({ hash: 1, lstat: 0, descriptors: 0, locks: 0 })
      expect(f.log).toEqual([])
    }
  })

  test("a profiled version with an unreviewed digest is refused as artifact, whatever it looks like", async () => {
    for (const digest of ["0".repeat(64), STOCK_251.toUpperCase(), ` ${STOCK_261}`, STOCK_261.slice(0, 63), "", "25c545e4"]) {
      for (const version of VERSIONS) {
        const f = fixture({ version, digest })
        expect([version, digest, await bindPlacementReaderOnHost(f.owner(), f.host)]).toEqual([version, digest, { bound: false, reason: "artifact" }])
      }
    }
  })

  test("the reported channel must equal the reviewed build's channel; any other value is refused as artifact", async () => {
    for (const channel of ["beta", "dev", "next", "prod", "local", "Latest", "latest ", "", undefined, null, 1, {}]) {
      for (const version of VERSIONS) {
        const f = fixture({ version, channel })
        expect([version, channel, await bindPlacementReaderOnHost(f.owner(), f.host)]).toEqual([version, channel, { bound: false, reason: "artifact" }])
        expect(f.log).toEqual([])
      }
    }
  })

  test("a version without a profile, or a malformed label, is unsupported-host: nothing is hashed, no command line or environment variable is read", async () => {
    for (const version of ["2.6.0", "2.6.2", "2.5.0", "2.7.0", "2.6.1-rc.1", "v2.6.1", "", "2.x", undefined, null, 261, {}]) {
      const f = fixture()
      const result = await bindPlacementReaderOnHost(f.owner({ app: { version, channel: "latest" } }), f.host)
      expect([version, result]).toEqual([version, { bound: false, reason: "unsupported-host" }])
      expect(f.calls.hash).toBe(0)
      expect(f.calls.envNames.size).toBe(0)
      expect(f.log).toEqual([])
    }
  })

  test("a placed owner, a foreign platform and an aborted lifetime are refused before the version is looked at", async () => {
    const f = fixture()
    const unknown = { version: "9.9.9", channel: "latest" }
    expect(await bindPlacementReaderOnHost(f.owner({ workspaceID: "wrk_1", app: unknown }), f.host)).toEqual({ bound: false, reason: "owner-placed" })
    expect(await bindPlacementReaderOnHost(f.owner({ app: unknown }), { ...f.host, platform: "darwin" })).toEqual({ bound: false, reason: "platform" })
    const aborted = new AbortController()
    aborted.abort()
    expect(await bindPlacementReaderOnHost(f.owner({ lifetime: aborted.signal, app: unknown }), f.host)).toEqual({ bound: false, reason: "stopped" })
  })

  test("ADR-012 section 2 order: host, launch, configuration, build, then the data directory", async () => {
    const unsupported = { version: "2.6.0", channel: "latest" }
    const elsewhere = (f: ReturnType<typeof fixture>): PlacementHost => ({ ...f.host, realpath: () => "/elsewhere" })
    const bad = fixture({ cmdline: ["/opt/opencode", "serve"], env: { OPENCODE_DB: "x" }, digest: "0".repeat(64) })
    expect(await bindPlacementReaderOnHost(bad.owner({ app: unsupported }), elsewhere(bad))).toEqual({ bound: false, reason: "unsupported-host" })
    expect(await bindPlacementReaderOnHost(bad.owner(), elsewhere(bad))).toEqual({ bound: false, reason: "unsupported-launch" })
    const config = fixture({ env: { OPENCODE_DB: "x" }, digest: "0".repeat(64) })
    expect(await bindPlacementReaderOnHost(config.owner(), elsewhere(config))).toEqual({ bound: false, reason: "unsupported-config" })
    expect(config.calls.hash).toBe(0)
    const build = fixture({ digest: "0".repeat(64) })
    expect(await bindPlacementReaderOnHost(build.owner(), elsewhere(build))).toEqual({ bound: false, reason: "artifact" })
    const directory = fixture()
    expect(await bindPlacementReaderOnHost(directory.owner(), elsewhere(directory))).toEqual({ bound: false, reason: "data-directory" })
  })

  // The serving process is judged by the arguments after its own first element and by the bytes it runs: not by where the file is, what it is called,
  // how it was reached or which launcher started it. The first element is whatever the kernel recorded for the program; it is read and ignored.
  const FIRST_ELEMENTS = [
    "/opt/opencode", "opencode", "./opencode", "../bin/opencode", "/custom tools/stock261", "/tmp/links/opencode", "/usr/local/bin/oc", "/proc/self/exe",
    "/home/user/.bun/install/global/node_modules/@opencode/cli-linux-x64/bin/opencode", "/nix/store/abc-opencode-2.6.1/bin/.opencode-wrapped", "/opt/OpenCode.AppImage",
    "/usr/bin/node", "/usr/bin/bun", "bun", "node.exe", "nodejs", "BUN", "", "/", "--stdio", "serve", "x\tz y", "ünïcode-ö", "a".repeat(4000),
  ]
  for (const version of VERSIONS) {
    test(`${version}: the first command-line element, whatever path or name it has, never changes the outcome, and nothing of it reaches the host`, async () => {
      const reference = fixture({ version })
      const expected = await bindPlacementReaderOnHost(reference.owner(), reference.host)
      expect(expected.bound).toBe(true)
      for (const first of FIRST_ELEMENTS) {
        const f = fixture({ version, cmdline: [first, "serve", "--stdio", "--port", "0"] })
        const binding = await bindPlacementReaderOnHost(f.owner(), f.host)
        expect([first.slice(0, 40), binding.bound]).toEqual([first.slice(0, 40), true])
        if (binding.bound) expect(binding.reader.read(IDS).available).toBe(true)
        // The only host calls are the ones every installation makes; none can carry the path or name.
        expect(f.log.filter(entry => entry.startsWith("path:"))).toEqual([`path:${R}`])
      }
      // The same bytes behind a launcher that supplies other leading elements are still judged by the rest alone.
      const wrapped = fixture({ version, cmdline: ["/bin/sh", "serve", "--stdio"] })
      expect((await bindPlacementReaderOnHost(wrapped.owner(), wrapped.host)).bound).toBe(true)
    })

    test(`${version}: a refused launch form is refused for the same reason under every first element, with no digest read`, async () => {
      for (const first of ["/opt/opencode", "bun", "node", "/usr/bin/nodejs", ""]) {
        for (const rest of [["/work/opencode/src/index.ts", "serve", "--stdio"], ["run", "serve", "--stdio"], ["serve"], ["serve", "--service"], []]) {
          const f = fixture({ version, cmdline: [first, ...rest] })
          expect([first, rest, await bindPlacementReaderOnHost(f.owner(), f.host)]).toEqual([first, rest, { bound: false, reason: "unsupported-launch" }])
          expect(f.calls.hash).toBe(0)
        }
      }
    })
  }

  test("the same reviewed bytes are admitted identically however they are installed: only the digest, the labels and the launch form decide", async () => {
    const observed: string[] = []
    for (const version of VERSIONS) {
      for (const first of ["/home/u/.bun/bin/opencode", "/custom tools/stock261", "/tmp/links/opencode", "/opt/wrappers/exec-opencode.sh"]) {
        const f = fixture({ version, cmdline: [first, "serve", "--stdio", "--port", "0"] })
        const binding = await bindPlacementReaderOnHost(f.owner(), f.host)
        observed.push(`${version} ${binding.bound ? "bound" : binding.reason}`)
      }
    }
    expect(new Set(observed)).toEqual(new Set(["2.5.1 bound", "2.6.1 bound"]))
    expect(observed).toHaveLength(8)
  })

  test("the database file name follows the host's rule for the channel: the release channels share opencode.db, any other channel has its own file", () => {
    for (const channel of ["latest", "dev", "beta", "next", "prod"]) expect(databaseFileName(channel)).toBe("opencode.db")
    expect(databaseFileName("local")).toBe("opencode-local.db")
    expect(databaseFileName("Latest")).toBe("opencode-Latest.db")
    expect(databaseFileName("feat/x y")).toBe("opencode-feat-x-y.db")
    expect(databaseFileName("a.b_c-d9")).toBe("opencode-a.b_c-d9.db")
    expect(databaseFileName("../../etc")).toBe("opencode-..-..-etc.db")
    expect(databaseFileName("")).toBe("opencode-.db")
    expect(databaseFileName("ünï\n")).toBe("opencode--n--.db") // each code unit outside [a-zA-Z0-9._-] becomes one hyphen, as the host's regular expression does
    // `beta` has no `opencode-beta.db`: the first revision of ADR-012 accepted a name the channel rule cannot produce.
    expect(databaseFileName("beta")).not.toBe("opencode-beta.db")
  })

  test("static: the profile table is the only place a digest or version is written, nothing is compared by executable path, name, PATH or the first command-line element", () => {
    const code = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")
    const reader = code("placement-reader.ts")
    expect(reader).not.toMatch(/[0-9a-f]{64}/)
    expect(reader).not.toMatch(/"2\.[0-9]+\.[0-9]+"/)
    expect(reader).not.toMatch(/execPath|argv|basename|extname|which\b|\bPATH\b|cmdline\(\)\s*\[|cmdline\(\)\.(at|shift|find|filter|map|includes)|\/proc\/self\/exe"?\s*[,)]\s*[^)]*readlink|readlink/)
    // The command line is read once, and only `slice(1)` of it is used.
    expect(reader.match(/host\.cmdline\(\)/g)).toHaveLength(1)
    expect(reader).toContain("const args = cmdline.slice(1)")
    // The four environment names are the whole list; PATH is not among them.
    expect(reader).toContain('export type PlacementEnvName = "OPENCODE_DB" | "OPENCODE_DISABLE_CHANNEL_DB" | "OPENCODE_TEST_HOME" | "XDG_DATA_HOME"')
    const table = code("host-version.ts")
    expect(table.match(/sha256: "[0-9a-f]{64}"/g)).toHaveLength(2)
    for (const consumer of ["plugin.ts", "semantic-native-read.ts", "request-local-model-routing.ts", "dashboard-placement.ts", "session-journal.ts", "session-catalog.ts"])
      expect(code(consumer), consumer).not.toMatch(/"2\.[56]\.[0-9]+"|QUALIFIED_OPENCODE_HOST/)
  })
})
