// ARS-023 B3-B5, D13 and D18 (r7 with amendment 2, 2b1d7dc), QUALIFICATION ONLY: the reviewed lookup component (src/dispatch-recipient-lookup.ts, unchanged) run inside the
// one shared ADR-011 reader lifecycle (src/placement-reader.ts, unchanged) by tests/helpers/ars023-dispatch-reader-composition.ts. Nothing here is production wiring, a
// profile activation, a runtime hook, dashboard wiring, retention or release.
//
// EVIDENCE CLASS "fixture", as tests/placement-reader-wal-fixture-native.test.ts: a REAL SQLite database file in WAL mode, built from scratch by the test in a private
// directory, with a second connection in this process (the "holder") that owns SHARED and the -shm byte-128 lock the way the host does. The shared reader's own file
// proof, descriptor counts, lock rows and release check are real. Faults are injected at the reader's connection (a throwing finalize, rollback, close, a tampered row)
// and at the host's observations after the close (a lost lock row, an extra descriptor, an unreadable descriptor table, a changed identity). Evidence only on Bun 1.4.4 with
// sqlite_version() 3.53.4, on Linux, with the candidate reader (see `evaluateGate`); otherwise the engine-backed suites skip, or run as a REHEARSAL whose titles say so.
//
// SYNTHETIC DATA ONLY. Every Session, message, part and ID below is invented. No installed or native database, no host process and no credential is touched.
import { afterEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { readFileSync, statSync } from "node:fs"
import { DISPATCH_BATCH_SIZE, DISPATCH_SQL, type DispatchCandidate } from "../src/dispatch-recipient-lookup.js"
import {
  isPlacementSql, PLACEMENT_SQL, placementRowsSql,
  type FileFacts, type FileIdentity, type PlacementDatabase, type PlacementHost, type PlacementSqlite, type PlacementUnavailable,
} from "../src/placement-reader.js"
import { bindDispatchReaderOnHost, isCompositionSql, type ComposedRead, type DispatchReader } from "./helpers/ars023-dispatch-reader-composition.js"
import { SESSION_PART_STATEMENTS } from "./helpers/ars023-host-ddl.js"
import { SESSION_MESSAGE_COLUMNS, seedPart, subagentData } from "./helpers/ars023-recipient-lookup-fixture.js"
import {
  createFixture, descriptorsOf, disposeAllFixtures, evaluateGate, fileState, hashFiles, HOST_VERSIONS, ownLocks, PROJECT, recorder, WORK,
  type Fixture, type HostVersion, type Recorder,
} from "./helpers/placement-wal-fixture.js"

const root = new URL("../", import.meta.url).pathname
const text = (path: string) => readFileSync(root + path, "utf8")
const sha256 = (path: string) => createHash("sha256").update(readFileSync(root + path)).digest("hex")

// ---------------------------------------------------------------------------------------------------------------------------------
// Always run: what the composition may and may not be (D18) and which sources it is composed from.

describe("ARS-023 lifecycle composition: sources, allowlist and static surface (always run)", () => {
  test("the lookup component is the reviewed one, byte for byte (67430a2d: blob 64db739b)", () => {
    expect(sha256("src/dispatch-recipient-lookup.ts")).toBe("aacc56b28d06019c8f4e5730e97d7842c084ffaa95d1838aa0f4a7f67c0ee7ff")
  })

  test("the shared reader is the candidate this composition was qualified against: any change to it is a joint-contract event, not a silent drift", () => {
    expect(evaluateGate().readerIsCandidate).toBe(true)
  })

  test("the exact SQL allowlist: the composition admits ADR-011's statements and R1-R4, and nothing else", () => {
    const dispatch = Object.values(DISPATCH_SQL)
    expect(dispatch).toHaveLength(4)
    for (const sql of dispatch) {
      expect(isCompositionSql(sql)).toBe(true)
      expect(isPlacementSql(sql)).toBe(false) // R1-R4 are not placement statements: the union is what lets them in
    }
    for (const sql of [...Object.values(PLACEMENT_SQL), ...Array.from({ length: 50 }, (_, index) => placementRowsSql(index + 1))]) expect(isCompositionSql(sql)).toBe(true)
    expect(isCompositionSql(placementRowsSql(51))).toBe(false)
    for (const sql of [
      "", "SELECT 1", "SELECT slug FROM session_v2", "SELECT data FROM session_part", `${DISPATCH_SQL.partColumns};`, `${DISPATCH_SQL.lookup} `, DISPATCH_SQL.lookup.replace("json_valid(q.data, 1)", "json_valid(q.data)"),
      "INSERT INTO session_part (message_id) VALUES ('x')", "PRAGMA journal_size_limit = 0", "PRAGMA wal_checkpoint", "ATTACH DATABASE 'x' AS y", "SELECT json_each.value FROM json_each('[]')",
    ]) expect(isCompositionSql(sql)).toBe(false)
  })

  test("D18 static: one prepare site in the composition and one in the shared reader; no logging, no I/O, no environment, no write statement, no second lifecycle", () => {
    const composition = text("tests/helpers/ars023-dispatch-reader-composition.ts")
    const code = composition.split("\n").filter(line => !/^\s*\/\//.test(line)).join("\n")
    expect(code.match(/\.prepare\(/g)).toHaveLength(1)
    expect(code).not.toMatch(/console\.|process\.|Bun\.|require\(|import\(|node:|new Database|\.run\(|\.exec\(|\.query\(|\.iterate\(|\.get\(|\.all\(/)
    // No second lifecycle: the composition never begins, commits, rolls back, proves, samples or latches (those words belong to the shared reader), and writes no SQL of its own.
    expect(code).not.toMatch(/\bBEGIN\b|\bCOMMIT\b|\bROLLBACK\b|\bINSERT\b|\bUPDATE\b|\bDELETE\b|\bDROP\b|\bALTER\b|\bPRAGMA\b|\bATTACH\b|\blatched\s*=|descriptorTargets|\.locks\(|\.lstat\(/)
    // Its only calls on the connection are pass-throughs: one close, one fileControl, one finalize (the reporting of a lookup finalize failure to the shared reader's own finalize path).
    expect(code.match(/\.close\(/g)).toHaveLength(1)
    expect(code.match(/\.fileControl\(/g)).toHaveLength(1)
    expect(code.match(/\.finalize\(/g)).toHaveLength(1)
    const imports = [...code.matchAll(/from "([^"]+)"/g)].map(match => match[1]).sort()
    expect(imports).toEqual(["../../src/dispatch-recipient-lookup.js", "../../src/placement-reader.js"])
    const reader = text("src/placement-reader.ts")
    expect(reader.match(/=\s*db\.prepare\(sql\)/g)).toHaveLength(1)
  })

  test("nothing under src/ or the package entry imports the composition, and no tracked non-test file does", () => {
    const files = [...new Bun.Glob("src/**/*.ts").scanSync(root), "server.ts"]
    expect(files.filter(file => /ars023-dispatch-reader-composition|bindDispatchReaderOnHost/.test(readFileSync(root + file, "utf8")))).toEqual([])
    const tests = [...new Bun.Glob("tests/**/*.ts").scanSync(root)].filter(file => /ars023-dispatch-reader-composition/.test(readFileSync(root + file, "utf8"))).sort()
    expect(tests).toEqual(["tests/ars023-dispatch-lifecycle-native.test.ts"])
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Engine-backed fixture

const gate = evaluateGate()
const TAG = gate.mode === "evidence" ? "" : gate.mode === "rehearsal" ? " [REHEARSAL, NOT EVIDENCE]" : " [NOT RUN: evidence gate failed]"
const suite = gate.mode === "off" ? describe.skip : describe

const X = "ses_X", C1 = "ses_C1", C2 = "ses_C2", OTHER = "ses_OTHER", CFORK = "ses_CFORK"
const CANARY = "CANARY-ERR-SECRET"
/** The candidates, and what the lookup must say for each: a child, a child, a non-child, a fork child, a part that does not exist. */
const CANDIDATES: readonly DispatchCandidate[] = [
  { messageID: "m1", callID: "k1", status: "completed" },
  { messageID: "m2", callID: "k2", status: "completed" },
  { messageID: "m3", callID: "k3", status: "completed" },
  { messageID: "m4", callID: "k4", status: "completed" },
  { messageID: "m5", callID: "k5", status: "completed" },
]
const EXPECTED: readonly (string | null)[] = [C1, C2, null, null, null]
const RECIPIENT_IDS = /ses_C1|ses_C2|ses_OTHER|ses_CFORK/
const HEALTHY_STATEMENTS = [
  PLACEMENT_SQL.queryOnly, PLACEMENT_SQL.busyTimeout, PLACEMENT_SQL.trustedSchema, PLACEMENT_SQL.journalSizeLimit, PLACEMENT_SQL.begin, PLACEMENT_SQL.migrations, PLACEMENT_SQL.sessionColumns,
  placementRowsSql(1), DISPATCH_SQL.partColumns, DISPATCH_SQL.partIndex, DISPATCH_SQL.sessionColumns, DISPATCH_SQL.lookup, PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit,
]
const LOOKUP_STATEMENTS = Object.values(DISPATCH_SQL)

/** The shared reader's connection, behind a host-side fault plan. Every field is read when the fault point is reached, so a test arms and disarms it between reads. */
type Faults = {
  rows?: (sql: string, rows: unknown[][]) => unknown[][] | undefined
  failValues?: (sql: string, nth: number) => unknown
  /** `after`: the engine finalizes, then the call throws. `leak`: it throws without finalizing (the statement stays live until the connection closes). */
  failFinalize?: (sql: string, nth: number) => "after" | "leak" | undefined
  /** `before`: the call throws before it reaches the engine, so the connection stays open. */
  failClose?: (nth: number) => "before" | undefined
  fileControl?: (op: number, arg: Int32Array) => number | undefined
}
function faulting(sqlite: PlacementSqlite, faults: Faults, opened: PlacementDatabase[]): PlacementSqlite {
  return {
    ...sqlite,
    openReadOnly: path => {
      const db = sqlite.openReadOnly(path)
      opened.push(db)
      const values = new Map<string, number>(), finalizes = new Map<string, number>()
      const bump = (counts: Map<string, number>, key: string) => { const next = (counts.get(key) ?? 0) + 1; counts.set(key, next); return next }
      let closes = 0
      return {
        fileControl: (op, arg) => faults.fileControl?.(op, arg) ?? db.fileControl(op, arg),
        prepare: sql => {
          const statement = db.prepare(sql)
          return {
            values: (...params) => {
              const fault = faults.failValues?.(sql, bump(values, sql))
              if (fault !== undefined) throw fault
              const rows = statement.values(...params)
              return faults.rows?.(sql, rows) ?? rows
            },
            finalize: () => {
              const mode = faults.failFinalize?.(sql, bump(finalizes, sql))
              if (mode === "leak") throw new Error(`${CANARY} injected finalize failure, statement not finalized`)
              statement.finalize()
              if (mode === "after") throw new Error(`${CANARY} injected finalize failure`)
            },
          }
        },
        close: throwOnError => {
          if (faults.failClose?.(++closes) === "before") throw new Error(`${CANARY} injected close failure`)
          db.close(throwOnError)
        },
      }
    },
  }
}

/** What the host observes after the close, as a function of the call number within one read (1 = the proof before the open, 2 = the check after the close). */
type World = {
  locks?: (call: number, real: string) => string
  descriptors?: (call: number, real: readonly FileIdentity[]) => readonly FileIdentity[]
  lstat?: (call: number, path: string, real: FileFacts | undefined) => FileFacts | undefined
}

const live: Context[] = []
type Context = Readonly<{
  version: HostVersion
  fixture: Fixture
  rec: Recorder
  faults: Faults
  world: World
  reader: DispatchReader
  /** `held()` as seen at the host's post-close lock sample, or `undefined` if the read never got there. */
  heldAtPostClose(): number | undefined
  /** One read with the host-call counters reset. */
  go(candidates?: readonly DispatchCandidate[], selected?: string): ComposedRead
  opened: PlacementDatabase[]
}>
afterEach(() => {
  const contexts = live.splice(0)
  // D18, over every case of the matrix: whatever reached SQLite on a placement connection was on the exact allowlist, and no statement outside it was ever prepared.
  const unlisted = contexts.flatMap(context => context.rec.statements.filter(sql => !isCompositionSql(sql)))
  for (const context of contexts) for (const db of context.opened) { try { db.close(true) } catch { /* already closed, or the leaked connection of a case that closes it itself */ } }
  disposeAllFixtures()
  expect(unlisted).toEqual([])
})

function dispatchFixture(version: HostVersion): Fixture {
  const fixture = createFixture({ version, sessions: [] })
  const db = fixture.holder()
  // The two columns the lookup's schema guard (R3) reads, the message table, and the host's verbatim session_part table and index (the search triggers are not reproduced).
  db.run("ALTER TABLE session_v2 ADD COLUMN `parent_id` text")
  db.run("ALTER TABLE session_v2 ADD COLUMN `fork_session_id` text")
  db.run(`CREATE TABLE session_message (${SESSION_MESSAGE_COLUMNS.join(", ")})`)
  for (const statement of SESSION_PART_STATEMENTS) db.run(statement)
  const session = (id: string, parent: string | null, fork: string | null = null) =>
    db.run("INSERT INTO session_v2 (id, project_id, workspace_id, directory, time_updated, parent_id, fork_session_id) VALUES (?, ?, NULL, ?, 100, ?, ?)", [id, PROJECT, WORK, parent, fork])
  session("ses_P", null)
  session(X, "ses_P")
  session(C1, X)
  session(C2, X)
  session(OTHER, null)
  session(CFORK, X, C1)
  const part = (message: string, call: string, recipient: string) => seedPart(db, { message, session: X, ordinal: 0, call, data: subagentData(call, recipient) })
  part("m1", "k1", C1)
  part("m2", "k2", C2)
  part("m3", "k3", OTHER)
  part("m4", "k4", CFORK)
  return fixture
}

async function setup(version: HostVersion): Promise<Context> {
  const fixture = dispatchFixture(version)
  const rec = recorder(gate)
  const faults: Faults = {}
  const world: World = {}
  const opened: PlacementDatabase[] = []
  const real = fixture.host()
  const calls = { locks: 0, descriptors: 0, lstat: 0 }
  let heldAtPostClose: number | undefined
  const state: { reader?: DispatchReader } = {}
  const host: PlacementHost = {
    ...real,
    sqlite: faulting(rec.sqlite, faults, opened),
    locks: () => {
      const call = ++calls.locks
      if (call === 2) heldAtPostClose = state.reader?.held()
      const raw = real.locks()
      return world.locks ? world.locks(call, raw) : raw
    },
    descriptorTargets: () => {
      const call = ++calls.descriptors
      const raw = real.descriptorTargets()
      return world.descriptors ? world.descriptors(call, raw) : raw
    },
    lstat: path => {
      const call = ++calls.lstat
      const raw = real.lstat(path)
      return world.lstat ? world.lstat(call, path, raw) : raw
    },
  }
  const binding = await bindDispatchReaderOnHost({ workspaceID: undefined, lifetime: new AbortController().signal, app: { version, channel: "latest" } }, host)
  if (!binding.bound) throw new Error(`the composition did not bind (${binding.reason})`)
  state.reader = binding.reader
  const context: Context = {
    version, fixture, rec, faults, world, reader: binding.reader, opened,
    heldAtPostClose: () => heldAtPostClose,
    go: (candidates = CANDIDATES, selected = X) => {
      calls.locks = calls.descriptors = calls.lstat = 0
      heldAtPostClose = undefined
      return binding.reader.read(selected, candidates)
    },
  }
  live.push(context)
  return context
}

// ---- assertions -------------------------------------------------------------------------------------------------------------------------------

const json = (value: unknown) => JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? String(item) : item))
/** Nothing of a provisional result, and no engine or injected message text, anywhere in an answer. */
function expectNoLeak(result: unknown) {
  expect(json(result)).not.toMatch(RECIPIENT_IDS)
  expect(json(result)).not.toContain(CANARY)
}
function expectReleased(result: ComposedRead, recipients: readonly (string | null)[] = EXPECTED) {
  expect(result.placement.available).toBe(true)
  expect(result.batch).toEqual({ released: true, recipients })
}
function expectMandatory(result: ComposedRead, reason: PlacementUnavailable, latched: boolean) {
  expect(result.placement).toMatchObject({ available: false, reason, latched })
  expect(result.batch).toEqual({ released: false, cause: "mandatory", reason, latched })
  expect(result.placement).not.toHaveProperty("rows")
  expectNoLeak(result)
}
function expectOptional(result: ComposedRead, failure: "dispatch-input" | "dispatch-schema" | "dispatch-error" | "dispatch-result") {
  expect(result.placement.available).toBe(true) // the shared snapshot was clean: a lookup failure never turns a placement success into unavailable
  expect(result.batch).toEqual({ released: false, cause: "optional", failure })
  expectNoLeak({ batch: result.batch })
}
const lookupPrepared = (context: Context) => context.rec.statements.filter(sql => LOOKUP_STATEMENTS.includes(sql))
const walCounts = (fixture: Fixture) => ({ wal: descriptorsOf(fixture.wal).length, shm: descriptorsOf(fixture.shm).length, locks: [ownLocks(fixture.R), ownLocks(fixture.shm)] })

/** After a latch: no later connection, no later statement, and the same refusal for every route. */
function expectLatchedForGood(context: Context) {
  const opens = context.rec.opens.length, statements = context.rec.statements.length
  for (let attempt = 0; attempt < 2; attempt++) {
    const next = context.go()
    expect(next.placement).toMatchObject({ available: false, reason: "latched", latched: true })
    expect(next.batch).toEqual({ released: false, cause: "mandatory", reason: "latched", latched: true })
    expectNoLeak(next)
  }
  expect(context.reader.state()).toBe("latched")
  expect(context.rec.opens.length).toBe(opens)
  expect(context.rec.statements.length).toBe(statements)
  expect(context.reader.held()).toBe(0)
}
/** After a failure that does not latch: the next read of the same reader releases exactly the accepted results, on a clean host state. */
function expectCleanRecovery(context: Context, before: ReturnType<typeof walCounts>) {
  expect(context.reader.state()).toBe("ready")
  expect(walCounts(context.fixture)).toEqual(before)
  expectReleased(context.go())
  expect(walCounts(context.fixture)).toEqual(before)
  expect(context.reader.held()).toBe(0)
}

for (const version of HOST_VERSIONS) {
  suite(`ARS-023 B3-B5 / D13 / D18 shared lifecycle, ${version}${TAG}`, () => {
    // -- the healthy path ----------------------------------------------------------------------------------------------------------------

    test(`a clean snapshot releases exactly the accepted results; R1-R4 run once each, between the placement rows and journal_mode, on the shared reader's connection${TAG}`, async () => {
      const context = await setup(version)
      const before = walCounts(context.fixture)
      const result = context.go()
      expectReleased(result)
      expect(result.placement).toMatchObject({ available: true, rows: [{ id: X, projectID: PROJECT, directory: WORK }], evidence: { release: { wal: { before: 1, after: 1 }, shm: { before: 1, after: 1 } } } })
      expect(context.rec.statements).toEqual(HEALTHY_STATEMENTS) // one prepare per statement; nothing else; R4 once
      expect(context.rec.opens).toHaveLength(1)
      expect(context.rec.closes).toBe(1)
      expect(context.heldAtPostClose()).toBe(1) // the provisional result existed through the close and the post-close checks, and was still unreleased
      expect(context.reader.held()).toBe(0)
      expect(walCounts(context.fixture)).toEqual(before)
    })

    test(`50 candidates are one snapshot, 51 are not a lookup (dispatch-input after one shared snapshot with no lookup statement prepared)${TAG}`, async () => {
      const context = await setup(version)
      const fifty = Array.from({ length: DISPATCH_BATCH_SIZE }, (_, index): DispatchCandidate => ({ messageID: `n${index}`, callID: `c${index}`, status: "completed" }))
      expectReleased(context.go(fifty), fifty.map(() => null))
      expect(lookupPrepared(context)).toEqual(LOOKUP_STATEMENTS)
      const statements = context.rec.statements.length
      expectOptional(context.go([...fifty, { messageID: "n50", callID: "c50", status: "completed" }]), "dispatch-input")
      expect(lookupPrepared(context)).toEqual(LOOKUP_STATEMENTS) // none added
      expect(context.rec.statements.length - statements).toBe(HEALTHY_STATEMENTS.length - LOOKUP_STATEMENTS.length)
      expectCleanRecovery(context, walCounts(context.fixture))
    })

    test(`nothing is cached or reused across reads: each read answers from its own snapshot, a changed part is seen by the next read, and the composition holds no result between reads${TAG}`, async () => {
      const context = await setup(version)
      expectReleased(context.go())
      expect(context.reader.held()).toBe(0)
      expectReleased(context.go([CANDIDATES[4]!]), [null]) // a different batch gets only its own answer
      expectReleased(context.go([CANDIDATES[1]!, CANDIDATES[0]!]), [C2, C1])
      context.fixture.write("UPDATE session_part SET data = json_set(data, '$.state.metadata.sessionID', ?) WHERE message_id = 'm1'", C2)
      expectReleased(context.go(), [C2, C2, null, null, null])
      context.fixture.write("DELETE FROM session_part WHERE message_id = 'm2'")
      expectReleased(context.go(), [C2, null, null, null, null])
      expect(context.reader.held()).toBe(0)
    })

    test(`writes nothing: after 12 reads, healthy and failing, no byte of R or R-wal changed, no file appeared, the holder's lock rows and the sidecar descriptors are as before${TAG}`, async () => {
      const context = await setup(version)
      const paths = [context.fixture.R, context.fixture.wal]
      const files = context.fixture.files()
      const before = { hashes: hashFiles(paths), states: paths.map(fileState), counts: walCounts(context.fixture) }
      for (let read = 0; read < 12; read++) {
        if (read % 3 === 1) context.faults.failValues = sql => (sql === DISPATCH_SQL.lookup ? Object.assign(new Error(CANARY), { code: "SQLITE_IOERR" }) : undefined)
        else context.faults.failValues = undefined
        const result = context.go()
        if (read % 3 === 1) expectOptional(result, "dispatch-error")
        else expectReleased(result)
      }
      expect(hashFiles(paths)).toEqual(before.hashes)
      expect(paths.map(fileState)).toEqual(before.states)
      expect(context.fixture.files()).toEqual(files)
      expect(walCounts(context.fixture)).toEqual(before.counts)
    })

    // -- optional lookup failures: the shared snapshot stays clean -----------------------------------------------------------------------

    const optionalCases: readonly (readonly [name: string, failure: "dispatch-input" | "dispatch-schema" | "dispatch-error" | "dispatch-result", arm: (context: Context) => void, disarm: (context: Context) => void, statements: readonly string[]])[] = [
      ["a key outside the exact-text rule (a lone surrogate)", "dispatch-input", () => {}, () => {}, []],
      ["R1 does not match: a column was added to session_part", "dispatch-schema",
        context => context.fixture.write("ALTER TABLE session_part ADD COLUMN extra text"), context => context.fixture.write("ALTER TABLE session_part DROP COLUMN extra"), [DISPATCH_SQL.partColumns]],
      ["R2 does not match: the index lost its ordinal column", "dispatch-schema",
        context => { context.fixture.write("DROP INDEX session_part_session_message_idx"); context.fixture.write("CREATE INDEX session_part_session_message_idx ON session_part (session_id, message_id)") },
        context => { context.fixture.write("DROP INDEX session_part_session_message_idx"); context.fixture.write("CREATE INDEX session_part_session_message_idx ON session_part (session_id, message_id, ordinal)") },
        [DISPATCH_SQL.partColumns, DISPATCH_SQL.partIndex]],
      ["R3 returns a short row set", "dispatch-schema",
        context => { context.faults.rows = (sql, rows) => (sql === DISPATCH_SQL.sessionColumns ? rows.slice(1) : undefined) }, context => { context.faults.rows = undefined },
        [DISPATCH_SQL.partColumns, DISPATCH_SQL.partIndex, DISPATCH_SQL.sessionColumns]],
      ["R4 throws an engine error whose message carries a secret", "dispatch-error",
        context => { context.faults.failValues = sql => (sql === DISPATCH_SQL.lookup ? Object.assign(new Error(`${CANARY} ses_C1`), { code: "SQLITE_IOERR" }) : undefined) }, context => { context.faults.failValues = undefined }, LOOKUP_STATEMENTS],
      ["R4 returns rows that break its contract", "dispatch-result",
        context => { context.faults.rows = (sql, rows) => (sql === DISPATCH_SQL.lookup ? rows.map((row, index) => (index === 2 ? [7, 0, null] : row)) : undefined) }, context => { context.faults.rows = undefined }, LOOKUP_STATEMENTS],
      ["R4 reports a recipient for a part that does not exist", "dispatch-result",
        context => { context.faults.rows = (sql, rows) => (sql === DISPATCH_SQL.lookup ? rows.map((row, index) => (index === 4 ? [4, 0, C1] : row)) : undefined) }, context => { context.faults.rows = undefined }, LOOKUP_STATEMENTS],
    ]
    for (const [name, failure, arm, disarm, statements] of optionalCases) {
      test(`optional failure: ${name} is ${failure}; the placement part stays available, nothing latches, no secret or ID is in the answer, and the next read releases${TAG}`, async () => {
        const context = await setup(version)
        const before = walCounts(context.fixture)
        arm(context)
        const result = context.go(failure === "dispatch-input" ? [{ ...CANDIDATES[0]!, callID: "c\ud800" }, CANDIDATES[1]!] : CANDIDATES)
        expectOptional(result, failure)
        expect(lookupPrepared(context)).toEqual([...statements]) // a failed guard stops R4: no part row is read
        expect(context.reader.state()).toBe("ready")
        expect(context.heldAtPostClose()).toBe(0) // an optional failure leaves nothing provisional
        disarm(context)
        expectCleanRecovery(context, before)
      })
    }

    // -- mandatory failures after the lookup succeeded: every provisional result is discarded --------------------------------------------

    type Mandatory = readonly [name: string, reason: PlacementUnavailable, latched: boolean, arm: (context: Context) => void]
    const identityOfWal = (context: Context): FileIdentity => { const stats = statSync(context.fixture.wal, { bigint: true }); return { dev: stats.dev, ino: stats.ino } }
    const mandatoryAfterLookup: readonly Mandatory[] = [
      ["finalize of the shared reader's COMMIT throws", "lifecycle-failure", true, context => { context.faults.failFinalize = sql => (sql === PLACEMENT_SQL.commit ? "after" : undefined) }],
      ["finalize of the shared reader's journal_mode throws", "lifecycle-failure", true, context => { context.faults.failFinalize = sql => (sql === PLACEMENT_SQL.journalMode ? "after" : undefined) }],
      ["finalize of R4 throws after the engine finalized it (the component reports lifecycle-failure; only the shared reader latches)", "lifecycle-failure", true,
        context => { context.faults.failFinalize = sql => (sql === DISPATCH_SQL.lookup ? "after" : undefined) }],
      ["finalize of R3 throws without finalizing (a leaked lookup statement is released by the forced close, not left as residue)", "lifecycle-failure", true,
        context => { context.faults.failFinalize = sql => (sql === DISPATCH_SQL.sessionColumns ? "leak" : undefined) }],
      ["ROLLBACK throws after journal_mode was refused (the transaction is open)", "lifecycle-failure", true, context => {
        context.faults.rows = (sql, rows) => (sql === PLACEMENT_SQL.journalMode ? [["delete"]] : undefined)
        context.faults.failValues = sql => (sql === PLACEMENT_SQL.rollback ? new Error(CANARY) : undefined)
      }],
      ["the first close throws before the engine (the shared recovery finalizes and closes again)", "close-failed", true, context => { context.faults.failClose = nth => (nth === 1 ? "before" : undefined) }],
      ["both closes throw before the engine (the connection is still open)", "close-residue", true, context => { context.faults.failClose = () => "before" }],
      ["a host lock row is lost after the close", "post-close-locks", true,
        context => { context.world.locks = (call, raw) => (call === 2 ? raw.split("\n").filter(line => !new RegExp(`\\s${process.pid}\\s.*\\s128\\s+128\\s*$`).test(line)).join("\n") : raw) }],
      ["an extra descriptor of R-wal is open after the close", "close-residue", true,
        context => { const wal = identityOfWal(context); context.world.descriptors = (call, raw) => (call === 2 ? [...raw, wal] : raw) }],
      ["the descriptor table cannot be read after the close", "release-unverifiable", true,
        context => { context.world.descriptors = (call, raw) => { if (call === 2) throw new Error(`${CANARY} /proc`); return raw } }],
      ["R changed identity after the close (no latch, but no release)", "post-close-identity", false,
        context => { context.world.lstat = (call, path, raw) => (call >= 5 && path === context.fixture.R && raw ? { ...raw, ino: raw.ino + 1n } : raw) }],
      ["journal_mode is not wal after the lookup (a snapshot refusal, no latch)", "journal-mode", false,
        context => { context.faults.rows = (sql, rows) => (sql === PLACEMENT_SQL.journalMode ? [["delete"]] : undefined) }],
      ["COMMIT reports busy", "busy", false, context => { context.faults.failValues = sql => (sql === PLACEMENT_SQL.commit ? Object.assign(new Error(CANARY), { code: "SQLITE_BUSY" }) : undefined) }],
    ]
    for (const [name, reason, latched, arm] of mandatoryAfterLookup) {
      test(`mandatory failure after a successful lookup: ${name} gives ${reason}${latched ? ", latched" : ", not latched"}; every provisional result is discarded${TAG}`, async () => {
        const context = await setup(version)
        const before = walCounts(context.fixture)
        arm(context)
        const result = context.go()
        expectMandatory(result, reason, latched)
        // The lookup really ran first (so there was something to discard), except where the fault is a lookup statement's own finalize.
        if (!name.includes("R3")) expect(lookupPrepared(context)).toEqual(LOOKUP_STATEMENTS)
        // The provisional result existed through the close and the post-close samples, except where the fault is the lookup's own finalize (then the component already refused to produce one).
        expect(context.heldAtPostClose()).toBe(/\bR[34]\b/.test(name) ? 0 : 1)
        expect(context.reader.held()).toBe(0)
        if (reason === "close-residue" && name.startsWith("both closes")) {
          expect(descriptorsOf(context.fixture.wal).length).toBe(before.wal + 1) // the leaked connection really holds the WAL
          for (const db of context.opened) db.close(true) // the case's own cleanup: the shared latch never releases it
          expect(descriptorsOf(context.fixture.wal).length).toBe(before.wal)
        }
        if (latched) {
          expectLatchedForGood(context)
          expect(walCounts(context.fixture)).toEqual(before)
        } else {
          Object.assign(context.faults, { rows: undefined, failValues: undefined })
          context.world.lstat = undefined
          expectCleanRecovery(context, before)
        }
      })
    }

    test(`mandatory failure before the lookup: an engine-contract failure (persist-wal) latches, no lookup statement is ever prepared, and no result existed to release${TAG}`, async () => {
      const context = await setup(version)
      context.faults.fileControl = () => 12
      const result = context.go()
      expectMandatory(result, "persist-wal", true)
      expect(lookupPrepared(context)).toEqual([])
      expect(context.heldAtPostClose()).toBe(0)
      context.faults.fileControl = undefined
      expectLatchedForGood(context)
    })

    test(`mandatory failure before the lookup: a placement row-shape refusal runs no lookup statement, does not latch, and the next read releases${TAG}`, async () => {
      const context = await setup(version)
      const before = walCounts(context.fixture)
      context.faults.rows = sql => (sql === placementRowsSql(1) ? [[X, PROJECT, "null", WORK, "not a number"]] : undefined)
      expectMandatory(context.go(), "row-shape", false)
      expect(lookupPrepared(context)).toEqual([])
      context.faults.rows = undefined
      expectCleanRecovery(context, before)
    })

    test(`the shared reader's refusals before any connection (invalid selected ID, disposed) are mandatory and prepare nothing${TAG}`, async () => {
      const context = await setup(version)
      const statements = context.rec.statements.length
      expectMandatory(context.go(CANDIDATES, ""), "invalid-ids", false)
      expect(context.rec.statements.length).toBe(statements)
      context.reader.dispose()
      expect(context.reader.state()).toBe("disposed")
      expectMandatory(context.go(), "disposed", true) // the shared reader reports a disposed source as latched
      expect(context.rec.statements.length).toBe(statements)
    })

    // -- precedence: a mandatory finding beats an optional one, whichever is found first ---------------------------------------------------

    test(`precedence: an optional lookup failure never hides a latching finding after it, and the latch is the outcome rather than dispatch-result${TAG}`, async () => {
      for (const [optional, arm] of [
        ["dispatch-error", (context: Context) => { context.faults.failValues = sql => (sql === DISPATCH_SQL.lookup ? Object.assign(new Error(CANARY), { code: "SQLITE_IOERR" }) : undefined) }],
        ["dispatch-result", (context: Context) => { context.faults.rows = (sql, rows) => (sql === DISPATCH_SQL.lookup ? rows.slice(1) : undefined) }],
        ["dispatch-schema", (context: Context) => { context.faults.rows = (sql, rows) => (sql === DISPATCH_SQL.partColumns ? [] : undefined) }],
      ] as const) {
        const context = await setup(version)
        arm(context)
        context.faults.failFinalize = sql => (sql === PLACEMENT_SQL.commit ? "after" : undefined)
        const result = context.go()
        expectMandatory(result, "lifecycle-failure", true)
        expect(json(result)).not.toContain(optional)
        expectLatchedForGood(context)
      }
    })

    test(`precedence: a lookup finalize failure and an extra WAL descriptor together report the more serious post-close reason, and latch once${TAG}`, async () => {
      const context = await setup(version)
      context.faults.failFinalize = sql => (sql === DISPATCH_SQL.partIndex ? "after" : undefined)
      const wal = identityOfWal(context)
      context.world.descriptors = (call, raw) => (call === 2 ? [...raw, wal] : raw)
      expectMandatory(context.go(), "close-residue", true)
      expectLatchedForGood(context)
    })

    // -- the provisional result is unusable until release; the shared reader keeps its own contract -------------------------------------------

    test(`a reentrant read from inside the shared proof is refused by the shared reader, arms nothing, and leaves the outer read to release${TAG}`, async () => {
      const context = await setup(version)
      let inner: ComposedRead | undefined
      context.world.locks = (call, raw) => { if (call === 1) inner = context.reader.read(X, CANDIDATES); return raw }
      const outer = context.go()
      expect(inner).toBeDefined()
      expectMandatory(inner!, "reentrant", false)
      expectReleased(outer)
      expect(context.reader.held()).toBe(0)
    })

    test(`logs and output: no read, healthy or failing, writes a byte to the console or to stdout/stderr, and no ID or injected message is retained or reported${TAG}`, async () => {
      const written: string[] = []
      const original = { out: process.stdout.write, err: process.stderr.write, console: { ...console } }
      const capture = (chunk: unknown) => { written.push(String(chunk)); return true }
      const watch = <T>(run: () => T): T => {
        process.stdout.write = capture as typeof process.stdout.write
        process.stderr.write = capture as typeof process.stderr.write
        for (const method of ["log", "info", "warn", "error", "debug", "trace"] as const) console[method] = (...args: unknown[]) => { written.push(args.map(String).join(" ")) }
        try { return run() } finally { process.stdout.write = original.out; process.stderr.write = original.err; Object.assign(console, original.console) }
      }
      const context = await setup(version)
      const results: ComposedRead[] = []
      results.push(watch(() => context.go()))
      context.faults.failValues = sql => (sql === DISPATCH_SQL.lookup ? Object.assign(new Error(`${CANARY} ses_C1`), { code: "SQLITE_IOERR" }) : undefined)
      results.push(watch(() => context.go()))
      context.faults.failValues = undefined
      results.push(watch(() => context.go([{ ...CANDIDATES[0]!, messageID: "m�" }])))
      context.faults.failFinalize = sql => (sql === DISPATCH_SQL.lookup ? "after" : undefined)
      results.push(watch(() => context.go()))
      results.push(watch(() => context.go()))
      expect(written).toEqual([])
      expect(results.map(result => result.batch.released)).toEqual([true, false, false, false, false])
      expect(results[1]!.batch).toEqual({ released: false, cause: "optional", failure: "dispatch-error" })
      expect(results[2]!.batch).toEqual({ released: false, cause: "optional", failure: "dispatch-input" })
      expect(results[3]!.batch).toMatchObject({ cause: "mandatory", reason: "lifecycle-failure", latched: true })
      expect(results[4]!.batch).toMatchObject({ cause: "mandatory", reason: "latched" })
      for (const result of results.slice(1)) expectNoLeak(result)
      expect(context.reader.held()).toBe(0)
    })
  })
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Deliberately not covered here (each stays an obligation of the integration, owner named; none is closed by this file).

describe("ARS-023 lifecycle composition: obligations that remain (not qualified by this file)", () => {
  test.todo("a reader operation `recipients` of the real ADR-011 reader (F2 owner, placement-reader.ts): its own snapshot without the step 6 placement rows, the lookup prepared through the reader's `exec` and tracked-statement list, and the release performed by the reader", () => {})
  test.todo("D13 on the real owner path: an injected close throw gives Catalog unavailable next, and nothing binds, no E(X) test or handle uses a discarded result (needs ADR-013, ADR-014, B6 and the owner)", () => {})
  test.todo("B1 per-key exclusion of keys outside the exact-text rule before the lookup (the integration; the component's dispatch-input is the only defence until then)", () => {})
  test.todo("D18 on the production owner: ARS-023 owner code writes nothing to the Store, and no log, URL, browser state or derived report holds a key, ID or slug (D22)", () => {})
  test.todo("S5 host safety on stock builds: ADR-011 W3 comparisons with concentrated batches, and S-D cost", () => {})
})
