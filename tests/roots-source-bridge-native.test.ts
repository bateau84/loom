// The `RootsSource` bridge (`src/roots-source-bridge.ts`) over the REAL components: the shared placement reader's `readLookup` on a test-owned synthetic WAL
// fixture (the evidence gate of `tests/helpers/placement-wal-fixture.ts` applies), the real `SessionRegistry`, the real `createRootsCatalog` over the real
// `NativeFamilyInventory`, and a synthetic Loom Store (a disposable SQLite file, written through the Store's own write paths and, for shapes no writer can produce,
// through direct synthetic inserts). Only the host's session list/get and the owner's path check are faked. No native or live database, key, data or route is touched.
//
// Three layers. (1) The Store reads (`ledgerBoundary`, `marksSince`): no reader, always runs. (2) The snapshot over the real reader, plus the shapes a real reader cannot
// produce (an R8 disagreement, a lookup that released nothing) over a scripted reader. (3) Whole answers: roots pages and select, through the bridge and the registry.
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createNativeFamilyInventory, type NativeSessionList } from "../src/native-family-inventory.js"
import { LOOKUP_SQL } from "../src/placement-lookup.js"
import { PLACEMENT_SQL, placementRowsSql, type LookupRead, type PlacementRow, type SharedReader } from "../src/placement-reader.js"
import { createRootsSourceBridge, type RootsSourceBridge } from "../src/roots-source-bridge.js"
import { NATIVE_PAGE_LIMIT } from "../src/session-catalog.js"
import { computeSessionFingerprint } from "../src/session-fingerprint.js"
import { installSessionMarkSchema, SESSION_LIFETIME_MARK_TABLE, sessionKeyId } from "../src/session-lifetime-marks.js"
import { createSessionRegistry, type SessionRegistry } from "../src/session-registry.js"
import { createRootsCatalog, type RootsPage, type RootsSnapshot } from "../src/session-roots-catalog.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store, type SQL } from "../src/store.js"
import { DEFAULT_ROWS, rebuildSessions, type SessionRow } from "./helpers/placement-lookup-probe.js"
import { createFixture, disposeAllFixtures, evaluateGate, HOST_VERSIONS, PROJECT, recorder, useHostVersion, WORK } from "./helpers/placement-wal-fixture.js"

const gate = evaluateGate()
const TAG = gate.mode === "evidence" ? "" : gate.mode === "rehearsal" ? " [REHEARSAL, NOT EVIDENCE]" : " [NOT RUN: evidence gate failed]"
const suite = gate.mode === "off" || (gate.mode === "evidence" && !gate.consumerIsCandidate) ? describe.skip : describe

const KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1)
const OTHER_KEY = Uint8Array.from({ length: 32 }, (_, i) => 200 - i)
const KEY_ID = sessionKeyId(KEY)
const OTHER_KEY_ID = sessionKeyId(OTHER_KEY)
const FIXED_REPORT = "Dashboard Session roots read failed"
const CANARY = "CANARY_do_not_report_/home/secret/ses_leak"
const HEX64 = /^[a-f0-9]{64}$/
const fp = (fill: number) => new Uint8Array(32).fill(fill)
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex")
const same = (a: Uint8Array | null | undefined, b: Uint8Array) => a !== null && a !== undefined && Buffer.compare(a, b) === 0

// ---- a synthetic Loom Store -------------------------------------------------------------------------------------------------------

type StoreFixture = ReturnType<typeof openStore>
const openStores = new Set<StoreFixture>()
function openStore(options: { schema?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "loom-roots-bridge-"))
  const path = join(dir, "ledger.sqlite")
  const db = new Database(path)
  // The real Store's own settings (`src/store.ts`): WAL, so a writer on another connection is not blocked by a reader's snapshot.
  db.exec("PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL")
  expect((db.query("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode).toBe("wal")
  const connection = sqliteConnection(db)
  const store = new Store(connection)
  if (options.schema !== false) expect(installSessionMarkSchema(connection)).toBe("intact")
  let calls = 0
  const opened = {
    db, connection, store, path,
    /** An independent writer: its own connection and its own Store on the same file, as a second Loom process would have. */
    second() {
      const other = new Database(path)
      other.exec("PRAGMA busy_timeout=2000")
      const otherStore = new Store(sqliteConnection(other))
      let n = 0
      return {
        db: other,
        mark(session: string, fingerprint: Uint8Array, keyId: Uint8Array = KEY_ID): number {
          const started = otherStore.startObservation({ session_id: session, agent: "fixture-engineer" }, {
            phase: "started", tool: "bash", message_id: "msg", call_id: `second-${++n}`, correlation_key: `second-key-${n}`, observer_epoch: "epoch", input_digest: "d".repeat(64), capture_gap: false,
          }, { author: { fp: fingerprint, keyId } })
          return (other.query("SELECT seq FROM ledger WHERE id=?").get(started.id) as { seq: number }).seq
        },
        close() { other.close(true) },
      }
    },
    /** One ledger row of `session` with a direct author mark (`fp`, `keyId`): the Store's own write path. Returns the ledger `seq`. */
    mark(session: string, fingerprint: Uint8Array, keyId: Uint8Array = KEY_ID): number {
      const started = store.startObservation({ session_id: session, agent: "fixture-engineer" }, {
        phase: "started", tool: "bash", message_id: "msg", call_id: `c${++calls}`, correlation_key: `key-${calls}`, observer_epoch: "epoch", input_digest: "d".repeat(64), capture_gap: false,
      }, { author: { fp: fingerprint, keyId } })
      return (db.query("SELECT seq FROM ledger WHERE id=?").get(started.id) as { seq: number }).seq
    },
    /** A mark row exactly as given, even one the table's own CHECKs would refuse (a writer that bypassed them): the shape the probe must not trust. */
    rawMark(seq: number | string, session: string, over: { fp?: unknown; keyId?: unknown; kind?: string } = {}) {
      db.exec("PRAGMA ignore_check_constraints=ON")
      try {
        db.query("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('ledger',?,'author',?,?,?,?,'none',NULL)")
          .run(seq as never, session, ("fp" in over ? over.fp : fp(1)) as never, ("keyId" in over ? over.keyId : KEY_ID) as never, over.kind ?? "direct")
      } finally { db.exec("PRAGMA ignore_check_constraints=OFF") }
    },
    close() { openStores.delete(opened); db.close(true); rmSync(dir, { recursive: true, force: true }) },
  }
  openStores.add(opened)
  return opened
}
/** A connection whose statements throw `error` when `when(sql)` holds. */
const failing = (real: SQL, when: (sql: string) => boolean, error: unknown = new Error(CANARY)): SQL => ({
  get inTransaction() { return real.inTransaction },
  exec: sql => real.exec(sql),
  prepare: sql => { if (when(sql)) throw error; return real.prepare(sql) },
})
afterEach(() => { for (const opened of [...openStores]) opened.close(); disposeAllFixtures() })

const readerStub = (read: () => LookupRead, state: () => "ready" | "latched" | "disposed" = () => "ready"): Pick<SharedReader, "readLookup" | "state"> => ({ readLookup: read, state })
const bridgeOver = (store: SQL, reader: () => Pick<SharedReader, "readLookup" | "state"> | undefined = () => undefined, key: () => Uint8Array | null = () => KEY, onUnclosed?: () => void) =>
  createRootsSourceBridge({ reader, projectID: PROJECT, key, store, ...(onUnclosed && { onUnclosed }) })
/** A reader that is ready and must never be asked: what an empty answer needs from its source, and nothing more. */
const readyReader = (): Pick<SharedReader, "readLookup" | "state"> => readerStub(() => { throw new Error("no read expected") })
/** The intervening-mark probe exists only inside the answer's Store snapshot: one `decide` per question. */
const probing = (store: SQL) => {
  const { source } = bridgeOver(store)
  return (id: string, baseline: Readonly<{ fp: Uint8Array; keyId: Uint8Array; hw: number }>, hPre: number) => source.decide(snapshot => snapshot.marksSince(id, baseline, hPre))
}
/** Every statement the Store connection is asked to run, in order: `BEGIN`, `COMMIT`, `ROLLBACK` as B, C, R; the two bridge reads as S (the ledger boundary) and M (the marks). */
const labelOf = (sql: string) => (sql === "BEGIN" ? "B" : sql === "COMMIT" ? "C" : sql === "ROLLBACK" ? "R" : sql.includes("sqlite_sequence") ? "S" : sql.includes("session_lifetime_mark") ? "M" : sql)
const traced = (real: SQL, log: string[], hooks: { before?: (label: string) => void } = {}): SQL => ({
  get inTransaction() { return real.inTransaction },
  exec: sql => { hooks.before?.(labelOf(sql)); log.push(labelOf(sql)); return real.exec(sql) },
  prepare: sql => { hooks.before?.(labelOf(sql)); log.push(labelOf(sql)); return real.prepare(sql) },
})
const thrownBy = (fn: () => unknown): unknown => { try { fn() } catch (error) { return error } return undefined }
/** An error from the bridge says what rule failed and nothing the dependency threw. */
const expectFixed = (error: unknown) => {
  expect(error).toBeInstanceOf(Error)
  const { message, cause, stack, name } = error as Error
  expect(name).toBe("Error")
  expect(message).toMatch(/^Session roots source: [A-Za-z ]+$/)
  expect(cause).toBeUndefined()
  for (const text of [message, String(stack)]) expect(text).not.toContain("CANARY")
}

// =============================================================================================================================================
// (1) The Store reads

describe("ledgerBoundary and hPost: SELECT seq FROM sqlite_sequence WHERE name = 'ledger', or 0", () => {
  test("an empty ledger is 0, each ledger row moves it, and a deleted row never lowers it", () => {
    const s = openStore()
    const bridge = bridgeOver(s.connection)
    expect(bridge.ledgerBoundary()).toBe(0)
    expect(bridge.source.decide(snapshot => snapshot.hPost)).toBe(0)
    s.mark("ses_a", fp(1)); s.mark("ses_b", fp(2))
    expect(bridge.ledgerBoundary()).toBe(2)
    s.db.exec("DELETE FROM ledger WHERE seq=2")
    expect(bridge.ledgerBoundary()).toBe(2) // AUTOINCREMENT: monotone for the life of the Store
    s.mark("ses_a", fp(1))
    expect(bridge.source.decide(snapshot => snapshot.hPost)).toBe(3)
    // One statement serves both sides of an answer: hPre of the registry (autocommit, before a native read) and hPost (first read of the snapshot).
    expect(bridge.source.decide(snapshot => snapshot.hPost)).toBe(bridge.ledgerBoundary())
  })

  test("a boundary that is not a count, or cannot be read, is a fixed-message refusal, never a number", () => {
    const s = openStore()
    s.mark("ses_a", fp(1))
    for (const bad of ["'x'", "-1", "1.5", "NULL"]) {
      s.db.exec(`UPDATE sqlite_sequence SET seq=${bad} WHERE name='ledger'`)
      expectFixed(thrownBy(() => bridgeOver(s.connection).ledgerBoundary()))
    }
    const unreadable = bridgeOver(failing(s.connection, sql => sql.includes("sqlite_sequence")))
    expectFixed(thrownBy(unreadable.ledgerBoundary))
    expectFixed(thrownBy(() => unreadable.source.decide(() => "never run")))
  })
})

describe("marksSince: a valid direct ledger author mark of the Session, under the baseline's key, with another fingerprint, in (hw, hPre]", () => {
  const baseline = (hw: number, fingerprint = fp(1), keyId = KEY_ID) => ({ fp: fingerprint, keyId, hw })

  test("contrary only for a different fingerprint inside the half-open range; the same fingerprint, the lower bound and the upper bound itself are decided exactly", () => {
    const s = openStore()
    const probe = probing(s.connection)
    const a1 = s.mark("ses_a", fp(1))
    const a2 = s.mark("ses_a", fp(1))
    const b = s.mark("ses_a", fp(9))
    expect([a1, a2, b]).toEqual([1, 2, 3])
    expect(probe("ses_a", baseline(1), 2)).toBe("clear") // (1, 2]: the same fingerprint
    expect(probe("ses_a", baseline(1), 3)).toBe("contrary") // hPre is inclusive
    expect(probe("ses_a", baseline(2), 2)).toBe("clear") // an empty range
    expect(probe("ses_a", baseline(2), 3)).toBe("contrary")
    expect(probe("ses_a", baseline(3), 9)).toBe("clear") // hw is exclusive: the mark at seq 3 is the baseline's own
    expect(probe("ses_a", baseline(0), 2)).toBe("clear")
    expect(probe("ses_a", baseline(0), 3)).toBe("contrary")
    expect(probe("ses_a", baseline(5), 2)).toBe("clear") // an inverted range holds nothing
    // Against a baseline of fp(9): seq 2 (fp 1) differs, seq 3 (fp 9) is the baseline's own.
    expect(probe("ses_a", baseline(1, fp(9)), 3)).toBe("contrary")
    expect(probe("ses_a", baseline(2, fp(9)), 3)).toBe("clear")
  })

  test("other Sessions, other keys, copied marks and other roles are not evidence about this lifetime", () => {
    const s = openStore()
    const probe = probing(s.connection)
    s.mark("ses_other", fp(9))
    s.mark("ses_a", fp(9), OTHER_KEY_ID) // incomparable, not different
    const selection = s.mark("ses_a", fp(1))
    s.db.query("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('ledger',?,'selection','ses_a',?,?,'copied',NULL,NULL)").run(selection, fp(7), KEY_ID)
    s.rawMark(40, "ses_a", { fp: fp(8), kind: "copied" }) // a copied author mark describes an earlier occurrence
    s.db.query("INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('focus','ses_a','author','ses_a',?,?,'direct',NULL,0)").run(fp(6), KEY_ID)
    expect(probe("ses_a", baseline(0), 100)).toBe("clear")
    expect(probe("ses_other", baseline(0, fp(1)), 100)).toBe("contrary")
  })

  test("a malformed or ambiguous qualifying mark in the range is unknown, even beside a valid contrary one; outside the range it is ignored", () => {
    const s = openStore()
    const probe = probing(s.connection)
    s.rawMark(5, "ses_a", { fp: new Uint8Array(5) })
    expect(probe("ses_a", baseline(0), 4)).toBe("clear") // seq 5 is beyond hPre
    expect(probe("ses_a", baseline(5), 9)).toBe("clear") // and not after hw
    expect(probe("ses_a", baseline(0), 5)).toBe("unknown")
    s.rawMark(6, "ses_a", { fp: fp(9) }) // valid and contrary, but the stored history cannot be trusted
    expect(probe("ses_a", baseline(5), 6)).toBe("contrary")
    expect(probe("ses_a", baseline(0), 6)).toBe("unknown")
    s.rawMark(7, "ses_b", { keyId: new Uint8Array(3) }) // a malformed key id of a qualifying mark
    expect(probe("ses_b", baseline(0), 7)).toBe("unknown")
    s.rawMark(8.5 as unknown as number, "ses_c") // not an integer seq
    expect(probe("ses_c", baseline(8), 9)).toBe("unknown")
  })

  test("a failed or impossible read is unknown, never clear and never contrary, and says nothing", () => {
    const s = openStore()
    s.mark("ses_a", fp(9))
    expect(probing(failing(s.connection, sql => sql.includes("session_lifetime_mark")))("ses_a", baseline(0), 5)).toBe("unknown")
    expect(probing(failing(s.connection, sql => sql.includes("session_lifetime_mark"), { code: "SQLITE_IOERR", errno: 10 }))("ses_a", baseline(0), 5)).toBe("unknown")
    const noSchema = openStore({ schema: false })
    expect(probing(noSchema.connection)("ses_a", baseline(0), 5)).toBe("unknown")
    expect(probing(s.connection)("not a valid id", baseline(0), 5)).toBe("unknown")
  })

  test("the probe is one SELECT with bound parameters, and writes nothing", () => {
    const s = openStore()
    s.mark("ses_a", fp(9))
    const seen: string[] = []
    const spying: SQL = { get inTransaction() { return s.connection.inTransaction }, exec: sql => { seen.push(sql); return s.connection.exec(sql) }, prepare: sql => { seen.push(sql); return s.connection.prepare(sql) } }
    const before = s.db.query("SELECT count(*) AS n FROM session_lifetime_mark").get()
    expect(probing(spying)("ses_a", baseline(0), 5)).toBe("contrary")
    // The snapshot, its first read, the one probe, the close: and nothing else.
    expect(seen.map(labelOf)).toEqual(["B", "S", "M", "C"])
    const marks = seen[2]!
    expect(marks).toMatch(/^SELECT /)
    expect(marks).not.toContain("ses_a")
    expect(marks).toContain(` FROM ${SESSION_LIFETIME_MARK_TABLE} `) // the written-out table name is the mark module's
    expect(s.db.query("SELECT count(*) AS n FROM session_lifetime_mark").get()).toEqual(before)
  })
})


// =============================================================================================================================================
// One actual synchronous Store snapshot (ARS-024 section 3): `decide`

describe("decide: hPost, the probes and the decision run in ONE Store read snapshot, begun and ended inside one synchronous call", () => {
  const baseline = (hw: number, fingerprint = fp(1), keyId = KEY_ID) => ({ fp: fingerprint, keyId, hw })
  const free = (s: StoreFixture) => expect(s.db.inTransaction).toBe(false)

  test("it begins a read transaction, takes hPost first, runs the decision inside it and ends it before returning the decision's own value", () => {
    const s = openStore()
    s.mark("ses_a", fp(1)); s.mark("ses_a", fp(9))
    const log: string[] = []
    const bridge = bridgeOver(traced(s.connection, log))
    const states: boolean[] = []
    const value = bridge.source.decide(snapshot => {
      states.push(s.db.inTransaction)
      expect(snapshot.hPost).toBe(2)
      expect(snapshot.marksSince("ses_a", baseline(0), 2)).toBe("contrary")
      states.push(s.db.inTransaction)
      return { decided: true }
    })
    expect(value).toEqual({ decided: true })
    expect(states).toEqual([true, true])
    expect(log).toEqual(["B", "S", "M", "C"])
    free(s)
    expect(Object.isFrozen(bridge.source)).toBe(true)
    expect("highWater" in bridge.source || "marksSince" in bridge.source).toBe(false) // a read outside a snapshot is not offered
  })

  test("an independent second writer cannot change what the snapshot reads, and is not blocked by it; its row is read by the next snapshot", () => {
    const s = openStore()
    s.mark("ses_a", fp(1)) // seq 1: the baseline's own fingerprint
    const writer = s.second()
    try {
      const bridge = bridgeOver(s.connection)
      const inside = bridge.source.decide(snapshot => {
        expect(snapshot.hPost).toBe(1) // the first read fixed the snapshot
        const seq = writer.mark("ses_a", fp(9)) // another connection commits another lifetime's mark, here, between hPost and the probe
        expect(seq).toBe(2)
        expect((writer.db.query("SELECT max(seq) AS seq FROM ledger").get() as { seq: number }).seq).toBe(2) // committed and visible to its own connection
        return {
          probe: snapshot.marksSince("ses_a", baseline(0), 999), // 999 is far above what exists: only the snapshot keeps seq 2 out
          rawMax: (s.db.query("SELECT max(seq) AS seq FROM ledger").get() as { seq: number }).seq,
          rawMarks: (s.db.query("SELECT count(*) AS n FROM session_lifetime_mark").get() as { n: number }).n,
        }
      })
      expect(inside).toEqual({ probe: "clear", rawMax: 1, rawMarks: 1 })
      free(s)
      // The same question in the next snapshot sees what the writer committed.
      expect(bridge.source.decide(snapshot => [snapshot.hPost, snapshot.marksSince("ses_a", baseline(0), 999)])).toEqual([2, "contrary"])
      // A write committed before the snapshot began is part of it.
      writer.mark("ses_a", fp(1))
      expect(bridge.source.decide(snapshot => snapshot.hPost)).toBe(3)
    } finally { writer.close() }
  })

  test("it never joins a transaction it did not begin: a connection in one, or one that cannot say, is refused before any statement, and left as found", () => {
    const s = openStore()
    const log: string[] = []
    const bridge = bridgeOver(traced(s.connection, log))
    s.db.exec("BEGIN")
    let ran = false
    expectFixed(thrownBy(() => bridge.source.decide(() => { ran = true })))
    expect(ran).toBe(false)
    expect(log).toEqual([]) // not even BEGIN: no COMMIT or ROLLBACK of somebody else's transaction
    expect(s.db.inTransaction).toBe(true)
    s.db.exec("ROLLBACK")
    const mute: SQL = { exec: sql => { log.push(sql); return s.connection.exec(sql) }, prepare: sql => s.connection.prepare(sql) } // no `inTransaction` at all
    expectFixed(thrownBy(() => bridgeOver(mute).source.decide(() => { ran = true })))
    expect(ran).toBe(false)
    expect(log).toEqual([])
    expect(bridge.source.decide(() => "free again")).toBe("free again")
  })

  test("a decision that throws, a failed hPost read and a failed BEGIN each end in a fixed-message refusal with the connection free, and the value is never returned", () => {
    const s = openStore()
    s.mark("ses_a", fp(1))
    const log: string[] = []
    let calls = 0
    const throwing = () => { calls++; throw new Error(CANARY) }
    expectFixed(thrownBy(() => bridgeOver(traced(s.connection, log)).source.decide(throwing)))
    expect([calls, log]).toEqual([1, ["B", "S", "R"]])
    free(s)
    log.length = 0
    // The first read fails: the decision is never run.
    expectFixed(thrownBy(() => bridgeOver(traced(failing(s.connection, sql => sql.includes("sqlite_sequence")), log)).source.decide(throwing)))
    expect([calls, log]).toEqual([1, ["B", "S", "R"]]) // `traced` is outside `failing`, so the refused prepare is still logged
    free(s)
    log.length = 0
    // BEGIN itself fails: nothing is open, so nothing is rolled back.
    const noBegin: SQL = { get inTransaction() { return s.connection.inTransaction }, exec: sql => { log.push(labelOf(sql)); if (sql === "BEGIN") throw new Error(CANARY); return s.connection.exec(sql) }, prepare: sql => s.connection.prepare(sql) }
    expectFixed(thrownBy(() => bridgeOver(noBegin).source.decide(throwing)))
    expect([calls, log]).toEqual([1, ["B"]])
    free(s)
  })

  test("a decision that is not synchronous, or that ends the transaction itself, is not one snapshot: refused and rolled back", () => {
    const s = openStore()
    const bridge = bridgeOver(s.connection)
    expectFixed(thrownBy(() => bridge.source.decide(() => Promise.resolve("later"))))
    free(s) // the transaction did not wait for the promise
    expectFixed(thrownBy(() => bridge.source.decide(() => { s.db.exec("COMMIT"); return "released" })))
    free(s)
    expectFixed(thrownBy(() => bridge.source.decide(() => { s.db.exec("ROLLBACK"); throw new Error(CANARY) })))
    free(s)
    expect(bridge.source.decide(() => "still works")).toBe("still works")
  })

  test("a COMMIT that fails is rolled back and refused: the decision's value is not returned, and the bridge is not latched", () => {
    const s = openStore()
    const log: string[] = []
    let failCommit = true
    const flaky: SQL = { get inTransaction() { return s.connection.inTransaction }, exec: sql => { log.push(labelOf(sql)); if (sql === "COMMIT" && failCommit) throw new Error(CANARY); return s.connection.exec(sql) }, prepare: sql => s.connection.prepare(sql) }
    const bridge = bridgeOver(flaky)
    let decided = 0
    expectFixed(thrownBy(() => bridge.source.decide(() => ++decided)))
    expect([decided, log]).toEqual([1, ["B", "C", "R"]])
    free(s)
    failCommit = false
    log.length = 0
    expect(bridge.source.decide(() => ++decided)).toBe(2)
    expect(log).toEqual(["B", "C"])
  })

  test("a transaction that cannot be ended latches the bridge: the failure is refused, and nothing is begun again", () => {
    const s = openStore()
    const log: string[] = []
    const stuck: SQL = { get inTransaction() { return s.connection.inTransaction }, exec: sql => { log.push(labelOf(sql)); if (sql === "COMMIT" || sql === "ROLLBACK") throw new Error(CANARY); return s.connection.exec(sql) }, prepare: sql => s.connection.prepare(sql) }
    const bridge = bridgeOver(stuck)
    let decided = 0
    expectFixed(thrownBy(() => bridge.source.decide(() => ++decided)))
    expect(log).toEqual(["B", "C", "R"])
    expect(s.db.inTransaction).toBe(true) // the fixture's own connection still holds it: the bridge reported it instead of hiding it
    log.length = 0
    expectFixed(thrownBy(() => bridge.source.decide(() => ++decided)))
    expect([decided, log]).toEqual([1, []]) // latched: no BEGIN, no decision
    expectFixed(thrownBy(() => bridge.ledgerBoundary())) // and no hPre either: the registry cannot start an answer on a connection that may hold a lock
    expect(log).toEqual([])
    s.db.exec("ROLLBACK")
  })

  test("REGRESSION (reviewer 599dfac0): after COMMIT and ROLLBACK both fail, a second WAL writer's row is not read as hPre, the Store is not touched again, and the stuck transaction is left to its owner", () => {
    const s = openStore()
    s.mark("ses_a", fp(1)) // seq 1
    const writer = s.second()
    try {
      const log: string[] = []
      let stuck = false
      const connection: SQL = {
        get inTransaction() { return s.connection.inTransaction },
        exec: sql => { log.push(labelOf(sql)); if (stuck && (sql === "COMMIT" || sql === "ROLLBACK")) throw new Error(CANARY); return s.connection.exec(sql) },
        prepare: sql => { log.push(labelOf(sql)); return s.connection.prepare(sql) },
      }
      let handoffs = 0
      const bridge = bridgeOver(connection, readyReader, () => KEY, () => { handoffs++ })
      expect(bridge.ledgerBoundary()).toBe(1)
      expect(bridge.unclosed()).toBe(false)
      stuck = true
      expectFixed(thrownBy(() => bridge.source.decide(() => "decided")))
      expect(log.slice(-4)).toEqual(["B", "S", "C", "R"])
      expect([handoffs, bridge.unclosed(), s.db.inTransaction]).toEqual([1, true, true])
      // The independent writer commits seq 2 into the WAL while the stuck reader holds its snapshot.
      expect(writer.mark("ses_a", fp(9))).toBe(2)
      log.length = 0
      // Every way in is refused with a fixed message, and none reaches the Store: not the exported hPre, not a snapshot, not an empty answer's source.
      expectFixed(thrownBy(() => bridge.ledgerBoundary()))
      expectFixed(thrownBy(() => bridge.source.decide(() => "again")))
      expect(bridge.source.snapshot([])).toEqual({ placement: { available: false }, lookups: new Map() })
      expect(log).toEqual([])
      expect(handoffs).toBe(1) // told once, however often it is asked afterwards
      // The stuck transaction, and any later one, belong to whoever owns them: the bridge neither ends nor joins them, and does not recover by itself.
      s.db.exec("ROLLBACK")
      s.db.exec("BEGIN")
      expectFixed(thrownBy(() => bridge.ledgerBoundary()))
      expectFixed(thrownBy(() => bridge.source.decide(() => "again")))
      expect([log, s.db.inTransaction]).toEqual([[], true])
      s.db.exec("ROLLBACK")
      expectFixed(thrownBy(() => bridge.ledgerBoundary())) // free again, still latched: only the owner's retirement and a new bridge end this
      expect([log, handoffs]).toEqual([[], 1])
      expect(bridgeOver(s.connection).ledgerBoundary()).toBe(2) // a new bridge, as a new owner lifetime would have, reads the committed Store
    } finally { writer.close() }
  })

  test("the handoff: the owner is told once, synchronously, after the latch is set, and its failure changes nothing; the bridge itself never closes, retires or retries", () => {
    const s = openStore()
    const order: string[] = []
    const stuck: SQL = { get inTransaction() { return s.connection.inTransaction }, exec: sql => { if (sql === "COMMIT" || sql === "ROLLBACK") throw new Error(CANARY); return s.connection.exec(sql) }, prepare: sql => s.connection.prepare(sql) }
    const bridge = bridgeOver(stuck, readyReader, () => KEY, () => { order.push(bridge.unclosed() ? "latched-when-told" : "not-latched"); throw new Error(CANARY) })
    expectFixed(thrownBy(() => bridge.source.decide(() => "decided")))
    expect(order).toEqual(["latched-when-told"])
    expectFixed(thrownBy(() => bridge.source.decide(() => "decided")))
    expect(order).toHaveLength(1)
    expect(s.db.inTransaction).toBe(true) // still the owner's to retire: the bridge only reported it
    s.db.exec("ROLLBACK")
    // No handoff for what it does not need: a free connection, a foreign transaction, a COMMIT that failed but was rolled back.
    let told = 0
    const calm = bridgeOver(s.connection, readyReader, () => KEY, () => { told++ })
    s.db.exec("BEGIN")
    expectFixed(thrownBy(() => calm.ledgerBoundary()))
    expectFixed(thrownBy(() => calm.source.decide(() => 1)))
    s.db.exec("ROLLBACK")
    expect(calm.ledgerBoundary()).toBe(0)
    expect([told, calm.unclosed()]).toEqual([0, false])
  })

  test("hPre is refused while the connection is occupied or cannot say, without a statement, and without latching: it recovers when the other transaction ends", () => {
    const s = openStore()
    s.mark("ses_a", fp(1))
    const log: string[] = []
    const bridge = bridgeOver({ get inTransaction() { return s.connection.inTransaction }, exec: sql => { log.push(labelOf(sql)); return s.connection.exec(sql) }, prepare: sql => { log.push(labelOf(sql)); return s.connection.prepare(sql) } })
    s.db.exec("BEGIN")
    expectFixed(thrownBy(() => bridge.ledgerBoundary()))
    expect([log, s.db.inTransaction]).toEqual([[], true]) // the other owner's transaction is untouched
    s.db.exec("ROLLBACK")
    expect(bridge.ledgerBoundary()).toBe(1)
    expect(log).toEqual(["S"])
    // An adapter that cannot report, or whose report throws (the shared owner retired it), is never taken for free.
    const mute: SQL = { exec: sql => s.connection.exec(sql), prepare: sql => { log.push("touched"); return s.connection.prepare(sql) } }
    expectFixed(thrownBy(() => bridgeOver(mute).ledgerBoundary()))
    const retired: SQL = { get inTransaction(): boolean { throw new Error(CANARY) }, exec: () => { log.push("touched"); throw new Error(CANARY) }, prepare: () => { log.push("touched"); throw new Error(CANARY) } }
    const gone = bridgeOver(retired, readyReader)
    expectFixed(thrownBy(() => gone.ledgerBoundary()))
    expectFixed(thrownBy(() => gone.source.decide(() => 1)))
    expect(log).toEqual(["S"])
  })
})

// =============================================================================================================================================
// (2) The snapshot

const created = (id: string) => DEFAULT_ROWS.find(row => row.id === id)!.time as number
const slugOf = (id: string) => DEFAULT_ROWS.find(row => row.id === id)!.slug as string
const expectedFp = (id: string, key = KEY) => {
  const result = computeSessionFingerprint(key, { id, slug: slugOf(id), timeCreated: created(id) })
  if (result.kind !== "fingerprint") throw new Error("fixture: no fingerprint")
  return result.fingerprint
}
const native = (id: string, over: { created?: unknown; updated?: unknown; projectID?: unknown; directory?: unknown; title?: unknown } = {}) => ({
  id,
  projectID: "projectID" in over ? over.projectID : PROJECT,
  title: "title" in over ? over.title : `Title ${id.replace(/^ses_/, "")}`,
  time: { created: "created" in over ? over.created : created(id), updated: "updated" in over ? over.updated : (DEFAULT_ROWS.find(row => row.id === id)?.updated ?? 100) },
  location: { directory: "directory" in over ? over.directory : WORK },
}) as Record<string, unknown>
const ASKED = ["ses_ok", "ses_new", "ses_placed", "ses_moved", "ses_foreign", "ses_gone"]
const natives = (ids: readonly string[] = ASKED) => ids.map(id => (id === "ses_gone" ? native(id, { created: 1 }) : native(id)))
const COMMON = (ids: number) => [PLACEMENT_SQL.queryOnly, PLACEMENT_SQL.busyTimeout, PLACEMENT_SQL.trustedSchema, PLACEMENT_SQL.journalSizeLimit, PLACEMENT_SQL.begin, PLACEMENT_SQL.migrations, PLACEMENT_SQL.sessionColumns, placementRowsSql(ids)]

for (const version of HOST_VERSIONS) {
  suite(`snapshot over the real shared reader, host profile ${version}${TAG}`, () => {
    beforeEach(() => useHostVersion(version))
    async function setup(rows: readonly SessionRow[] = DEFAULT_ROWS, key: () => Uint8Array | null = () => KEY, wrap: (store: SQL) => SQL = store => store) {
      const fixture = createFixture()
      rebuildSessions(fixture, rows)
      const rec = recorder(gate)
      const reader = await fixture.bind({ sqlite: rec.sqlite })
      const s = openStore()
      const bridge = createRootsSourceBridge({ reader: () => reader, projectID: PROJECT, key, store: wrap(s.connection) })
      return { fixture, rec, reader, s, bridge }
    }

    test(`placement is admission over the snapshot's own rows, each admitted Session carries its own evidence, and no SQL of placement or lookup is run by the bridge${TAG}`, async () => {
      const seen: string[] = []
      const { rec, bridge } = await setup(DEFAULT_ROWS, () => KEY, real => ({ get inTransaction() { return real.inTransaction }, exec: sql => { seen.push(sql); return real.exec(sql) }, prepare: sql => { seen.push(sql); return real.prepare(sql) } }))
      const snapshot = bridge.source.snapshot(natives())
      expect(snapshot.placement).toEqual({ available: true, admitted: new Set(["ses_ok", "ses_new"]) })
      expect([...snapshot.lookups.keys()].sort()).toEqual(["ses_new", "ses_ok"]) // only admitted IDs: a refused, placed or foreign Session has no entry
      for (const id of ["ses_ok", "ses_new"]) {
        const entry = snapshot.lookups.get(id)!
        expect(entry.lookup).toBe("slug")
        expect(same(entry.cur?.fp, expectedFp(id).fp) && same(entry.cur?.keyId, KEY_ID)).toBe(true)
      }
      expect(Object.keys(snapshot)).toEqual(["placement", "lookups"])
      // One placement snapshot of exactly the records, with the reader's own two lookup statements inside it and nothing else.
      expect(rec.statements).toEqual([...COMMON(ASKED.length), LOOKUP_SQL, LOOKUP_SQL, PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit])
      expect(seen).toEqual([]) // the snapshot never reads the Store
    })

    test(`a fingerprint needs the key: with K off every admitted Session is still a slug, with no evidence${TAG}`, async () => {
      const { bridge } = await setup(DEFAULT_ROWS, () => null)
      const snapshot = bridge.source.snapshot(natives())
      expect([...snapshot.lookups].map(([id, entry]) => [id, entry.lookup, entry.cur]).sort()).toEqual([["ses_new", "slug", null], ["ses_ok", "slug", null]])
      // A key that cannot fingerprint (not 32 bytes) gives the same: absence of evidence, never an error and never a difference.
      const bad = (await setup(DEFAULT_ROWS, () => new Uint8Array(5))).bridge.source.snapshot(natives())
      expect([...bad.lookups.values()].map(entry => entry.cur)).toEqual([null, null])
      // Another key is another key id, so one lifetime is two incomparable fingerprints.
      const other = (await setup(DEFAULT_ROWS, () => OTHER_KEY)).bridge.source.snapshot(natives())
      expect(same(other.lookups.get("ses_ok")?.cur?.keyId, OTHER_KEY_ID)).toBe(true)
      expect(same(other.lookups.get("ses_ok")?.cur?.fp, expectedFp("ses_ok", OTHER_KEY).fp)).toBe(true)
    })

    test(`the key is read at every snapshot and never kept: turning it off or on takes effect on the next call${TAG}`, async () => {
      let on = true
      const { bridge } = await setup(DEFAULT_ROWS, () => (on ? KEY : null))
      expect(bridge.source.snapshot(natives(["ses_ok"])).lookups.get("ses_ok")?.cur).not.toBeNull()
      on = false
      expect(bridge.source.snapshot(natives(["ses_ok"])).lookups.get("ses_ok")).toEqual({ lookup: "slug", cur: null })
      on = true
      expect(same(bridge.source.snapshot(natives(["ses_ok"])).lookups.get("ses_ok")?.cur?.fp, expectedFp("ses_ok").fp)).toBe(true)
    })

    test(`slug, mismatch and absent are told apart, and a mismatch has no evidence${TAG}`, async () => {
      const rows: SessionRow[] = [
        { id: "ses_ok", updated: 100, slug: "brave-otter", time: 1_700_000_000_000 },
        { id: "ses_clash", updated: 100, slug: "calm-heron", time: 1_700_000_100_000 },
        { id: "ses_badslug", updated: 100, slug: "bad�slug", time: 1_700_000_200_000 },
      ]
      const { bridge, rec } = await setup(rows)
      const snapshot = bridge.source.snapshot([
        native("ses_ok", { created: 1_700_000_000_000 }), native("ses_clash", { created: 1_700_000_100_999 }), native("ses_badslug", { created: 1_700_000_200_000 }), native("ses_unseeded", { created: 7 }),
      ])
      expect([...snapshot.placement.available ? snapshot.placement.admitted : []].sort()).toEqual(["ses_badslug", "ses_clash", "ses_ok"])
      expect([...snapshot.lookups].map(([id, entry]) => [id, entry.lookup, entry.cur === null]).sort()).toEqual([["ses_badslug", "absent", true], ["ses_clash", "mismatch", true], ["ses_ok", "slug", false]])
      expect(rec.statements.filter(sql => sql === LOOKUP_SQL)).toHaveLength(3)
    })

    test(`an unavailable placement is unavailable: a disposed or unbound reader, a contradiction, a row older than its record, and too many Sessions for one snapshot${TAG}`, async () => {
      const { reader, rec, s } = await setup()
      const unavailable: RootsSnapshot = { placement: { available: false }, lookups: new Map() }
      expect(createRootsSourceBridge({ reader: () => undefined, projectID: PROJECT, key: () => KEY, store: s.connection }).source.snapshot(natives())).toEqual(unavailable)
      const bridge = createRootsSourceBridge({ reader: () => reader, projectID: PROJECT, key: () => KEY, store: s.connection })
      // Two records of one Session that disagree on updated time: decided by the admission's own collection, before any read.
      const before = rec.statements.length
      expect(bridge.source.snapshot([native("ses_ok"), native("ses_ok", { updated: 5 })])).toEqual(unavailable)
      expect(bridge.source.snapshot([{ id: "ses_ok" }])).toEqual(unavailable) // an incomplete native record is unknown, not a shorter list
      expect(rec.statements).toHaveLength(before)
      // ... and on creation time: the reader's conflict, nothing released for any ID.
      expect(bridge.source.snapshot([native("ses_ok"), native("ses_ok", { created: 5 }), native("ses_new")])).toEqual(unavailable)
      // A row whose update time is older than its native record cannot come from this database (ADR-011 section 6): the whole snapshot is void.
      expect(bridge.source.snapshot([native("ses_ok", { updated: 5_000 })])).toEqual(unavailable)
      // More Sessions than one snapshot holds: there is no second snapshot to run the lookup in, so none is made.
      const many = Array.from({ length: 51 }, (_, i) => native(`ses_many_${i}`, { created: 1 }))
      const statements = rec.statements.length
      expect(bridge.source.snapshot(many)).toEqual(unavailable)
      expect(rec.statements).toHaveLength(statements)
      reader.dispose()
      expect(bridge.source.snapshot(natives())).toEqual(unavailable)
    })

    test(`no records need no snapshot but still need a source that can answer; an admitted-nothing page is available and empty${TAG}`, async () => {
      const { reader, rec, s } = await setup()
      const bridge = createRootsSourceBridge({ reader: () => reader, projectID: PROJECT, key: () => KEY, store: s.connection })
      expect(bridge.source.snapshot([])).toEqual({ placement: { available: true, admitted: new Set() }, lookups: new Map() })
      expect(bridge.source.snapshot([{ notASession: true }])).toEqual({ placement: { available: true, admitted: new Set() }, lookups: new Map() })
      expect(rec.statements).toEqual([]) // nothing was read
      const refused = bridge.source.snapshot([native("ses_placed"), native("ses_moved"), native("ses_foreign")])
      expect(refused.placement).toEqual({ available: true, admitted: new Set() })
      expect(refused.lookups.size).toBe(0)
      reader.dispose()
      expect(bridge.source.snapshot([])).toEqual({ placement: { available: false }, lookups: new Map() })
    })

    test(`nothing is kept between calls: a Session moved after the first snapshot is no longer admitted by the second, and a changed slug is another fingerprint${TAG}`, async () => {
      const { fixture, bridge } = await setup()
      const first = bridge.source.snapshot(natives(["ses_ok", "ses_new"]))
      expect(first.placement).toEqual({ available: true, admitted: new Set(["ses_ok", "ses_new"]) })
      fixture.write("UPDATE session_v2 SET workspace_id = ? WHERE id = ?", "wrk_1", "ses_ok")
      fixture.write("UPDATE session_v2 SET slug = ? WHERE id = ?", "renamed", "ses_new")
      const second = bridge.source.snapshot(natives(["ses_ok", "ses_new"]))
      expect(second.placement).toEqual({ available: true, admitted: new Set(["ses_new"]) })
      expect(second.lookups.has("ses_ok")).toBe(false)
      expect(same(second.lookups.get("ses_new")?.cur?.fp, first.lookups.get("ses_new")!.cur!.fp)).toBe(false)
      expect(same(second.lookups.get("ses_new")?.cur?.keyId, KEY_ID)).toBe(true)
      expect(first.placement.available && first.placement.admitted.has("ses_ok")).toBe(true) // the earlier answer is a value: it is not rewritten
    })

    test(`the result is a snapshot of its own call: repeated records of one Session count once, and the order of records does not change what is admitted${TAG}`, async () => {
      const { bridge } = await setup()
      const once = bridge.source.snapshot(natives(["ses_ok", "ses_new"]))
      const twice = bridge.source.snapshot([...natives(["ses_new", "ses_ok"]), native("ses_ok")])
      expect(twice.placement).toEqual(once.placement)
      expect([...twice.lookups.keys()].sort()).toEqual([...once.lookups.keys()].sort())
      expect(same(twice.lookups.get("ses_ok")?.cur?.fp, once.lookups.get("ses_ok")!.cur!.fp)).toBe(true)
    })
  })
}

// A real reader cannot produce an R8 disagreement or a lookup that released nothing for an admitted Session (`placement-lookup-fixture-native.test.ts` explains why), so these shapes
// are scripted: the bridge's only duty is to read what the reader released, and to treat what it did not release as absent.
describe("the snapshot over a scripted reader", () => {
  const rows = (...ids: string[]): PlacementRow[] => ids.map(id => ({ id, projectID: PROJECT, workspaceType: "null", directory: WORK, timeUpdated: 100 }))
  const placement = (...ids: string[]) => ({ available: true as const, rows: rows(...ids), evidence: {} })
  const record = (id: string) => native(id, { created: 1, updated: 100 })
  const store = () => openStore().connection

  test("a lookup that released nothing (R8: the two admissions differed) leaves every admitted Session absent, with placement untouched", () => {
    const reader = readerStub(() => ({ placement: placement("ses_a", "ses_b"), lookup: { available: true, results: new Map() } }))
    const snapshot = bridgeOver(store(), () => reader).source.snapshot([record("ses_a"), record("ses_b")])
    expect(snapshot.placement).toEqual({ available: true, admitted: new Set(["ses_a", "ses_b"]) })
    expect([...snapshot.lookups].map(([id, entry]) => [id, entry.lookup, entry.cur])).toEqual([["ses_a", "absent", null], ["ses_b", "absent", null]])
  })

  test("an entry for a Session that placement did not admit is not carried, and an unavailable placement or lookup is unavailable", () => {
    const results = new Map<string, { state: "slug"; slug: string }>([["ses_a", { state: "slug", slug: "s" }], ["ses_ghost", { state: "slug", slug: "g" }]])
    const out = (lookup: LookupRead["lookup"], given: LookupRead["placement"] = placement("ses_a")) => bridgeOver(store(), () => readerStub(() => ({ placement: given, lookup }))).source.snapshot([record("ses_a")])
    const ok = out({ available: true, results })
    expect([...ok.lookups.keys()]).toEqual(["ses_a"])
    const unavailable: RootsSnapshot = { placement: { available: false }, lookups: new Map() }
    expect(out({ available: false, reason: "native-records-conflict" })).toEqual(unavailable)
    expect(out({ available: false, reason: "placement-unavailable" })).toEqual(unavailable)
    expect(out({ available: true, results }, { available: false, reason: "busy", latched: false, evidence: {} })).toEqual(unavailable)
    // A row for a Session the records never named voids the whole snapshot.
    expect(out({ available: true, results }, placement("ses_a", "ses_unasked"))).toEqual(unavailable)
  })

  test("a state that is not ready cannot answer even an empty request", () => {
    for (const state of ["latched", "disposed"] as const)
      expect(bridgeOver(store(), () => readerStub(() => { throw new Error("no read expected") }, () => state)).source.snapshot([]).placement).toEqual({ available: false })
  })

  test("a dependency that throws is a fixed-message refusal that names nothing of what it threw", () => {
    const boom = (): never => { throw new Error(CANARY) }
    expectFixed(thrownBy(() => bridgeOver(store(), boom).source.snapshot([record("ses_a")])))
    expectFixed(thrownBy(() => bridgeOver(store(), () => readerStub(boom)).source.snapshot([record("ses_a")])))
    expectFixed(thrownBy(() => bridgeOver(store(), () => readerStub(() => ({ placement: placement("ses_a"), lookup: { available: true, results: new Map([["ses_a", { state: "slug", slug: "s" }]]) } })), boom).source.snapshot([record("ses_a")])))
  })
})

// =============================================================================================================================================
// (3) Whole answers

const FIXED_ROWS: readonly SessionRow[] = DEFAULT_ROWS
suite(`roots pages and select through the bridge, the real registry and the real catalog${TAG}`, () => {
  beforeEach(() => useHostVersion("2.5.1"))

  type NativeRow = ReturnType<typeof native>
  async function world(options: { rows?: readonly SessionRow[]; natives?: NativeRow[]; key?: boolean; wrap?: (store: SQL) => SQL; trace?: string[]; onNative?: (s: StoreFixture) => void; onUnclosed?: () => void } = {}) {
    const rows = options.rows ?? FIXED_ROWS
    const fixture = createFixture()
    rebuildSessions(fixture, rows)
    const reader = await fixture.bind({ sqlite: recorder(gate).sqlite })
    const s = openStore()
    let keyOn = options.key !== false
    const store = options.wrap ? options.wrap(s.connection) : s.connection
    const bridge: RootsSourceBridge = createRootsSourceBridge({ reader: () => reader, projectID: PROJECT, key: () => (keyOn ? KEY : null), store, ...(options.onUnclosed && { onUnclosed: options.onUnclosed }) })
    const abort = new AbortController()
    const registry = createSessionRegistry({ signal: abort.signal, ledgerBoundary: bridge.ledgerBoundary })
    const hosted: NativeRow[] = options.natives ?? rows.map(row => native(row.id, { created: row.time, updated: row.updated }))
    const list: NativeSessionList = async query => {
      options.onNative?.(s)
      let offset = 0
      if ("cursor" in query) offset = Number(/^cursor-(\d+)$/.exec(query.cursor)![1])
      const slice = hosted.slice(offset, offset + query.limit)
      return { data: slice, cursor: { next: slice.length ? `cursor-${offset + slice.length}` : null } }
    }
    const isLocal = async () => true
    const inventory = createNativeFamilyInventory({ project: PROJECT, list, isLocal, signal: abort.signal })
    const reports: string[] = []
    // The decision itself, seen from outside: the catalog must call it inside the Store snapshot (D+ and E+), never outside (D-, E-).
    const observed: SessionRegistry = {
      ...registry,
      issueAnswer: input => {
        options.trace?.push(s.db.inTransaction ? "D+" : "D-")
        try { return registry.issueAnswer(input) } finally { options.trace?.push(s.db.inTransaction ? "E+" : "E-") }
      },
    }
    const get = async (id: string) => { options.onNative?.(s); return hosted.find(row => row.id === id)! }
    const catalog = createRootsCatalog({ registry: observed, inventory, get, isLocal, source: bridge.source, report: message => reports.push(message) })
    const ok = async (continuation?: string): Promise<RootsPage> => {
      const page = await catalog.page(continuation)
      if (page === "unavailable") throw new Error("expected a page")
      return page
    }
    return { fixture, reader, s, bridge, abort, registry, catalog, reports, ok, hosted, setKey: (on: boolean) => { keyOn = on } }
  }
  const handles = (page: RootsPage) => page.rows.map(row => row.handle)

  test("admitted roots are named by handles that stay while nothing changed, and only admitted roots are shown", async () => {
    const w = await world()
    const first = await w.ok()
    expect(first.rows.map(row => row.title)).toEqual(["Title ok", "Title new"])
    expect(first).toMatchObject({ coverage: "end-reached", empty: false })
    for (const row of first.rows) expect(row.handle).toMatch(HEX64)
    const second = await w.ok()
    expect(handles(second)).toEqual(handles(first)) // T2: the fingerprint is equal and the probe is clear
    expect(w.registry.size()).toEqual({ ids: 2, generations: 2 })
    expect(await w.catalog.select(handles(first)[1]!)).toEqual({ title: "Title new" })
    expect(w.reports).toEqual([])
  })

  test("a Session whose fingerprint changed under the same ID and creation time is another lifetime: the old handle is changed, the new one serves", async () => {
    const w = await world()
    const first = await w.ok()
    w.fixture.write("UPDATE session_v2 SET slug = ? WHERE id = ?", "renamed-otter", "ses_ok")
    const second = await w.ok()
    expect(handles(second)[0]).not.toBe(handles(first)[0])
    expect(handles(second)[1]).toBe(handles(first)[1])
    expect(await w.catalog.select(handles(first)[0]!)).toBe("changed")
    expect(await w.catalog.select(handles(second)[0]!)).toEqual({ title: "Title ok" })
  })

  test("a direct author mark of another fingerprint written after the baseline, under the same key, changes the lifetime even when the fingerprint looks equal", async () => {
    const w = await world()
    const first = await w.ok()
    expect(w.bridge.ledgerBoundary()).toBe(0) // the baseline's own high-water mark
    w.s.mark("ses_ok", expectedFp("ses_ok").fp) // the same fingerprint: nothing intervened
    expect(handles(await w.ok())).toEqual(handles(first))
    w.s.mark("ses_new", fp(9), OTHER_KEY_ID) // another key is incomparable: nothing intervened
    w.s.mark("ses_other", fp(9)) // another Session's
    expect(handles(await w.ok())).toEqual(handles(first))
    w.s.mark("ses_ok", fp(9)) // another lifetime wrote after the baseline
    const third = await w.ok()
    expect(handles(third)[0]).not.toBe(handles(first)[0])
    expect(handles(third)[1]).toBe(handles(first)[1])
    expect(await w.catalog.select(handles(first)[0]!)).toBe("changed")
    expect(await w.catalog.select(handles(third)[0]!)).toEqual({ title: "Title ok" })
  })

  test("a malformed mark in the range lowers a handle to unverified without losing it, even beside a valid contrary mark", async () => {
    const w = await world()
    const first = await w.ok()
    w.s.db.exec("INSERT INTO ledger(seq,id,session_id,kind,data) VALUES(1,'led-1','ses_ok','claim','{}'),(2,'led-2','ses_ok','claim','{}')")
    w.s.rawMark(1, "ses_ok", { fp: new Uint8Array(5) })
    expect(handles(await w.ok())).toEqual(handles(first)) // unknown: neither a match nor a difference
    w.s.rawMark(2, "ses_ok", { fp: fp(9) })
    expect(handles(await w.ok())).toEqual(handles(first)) // the stored order cannot be trusted, so even this mark is not believed
    expect(w.reports).toEqual([])
  })

  test("with K off nothing is fingerprinted, every handle is unverified and still valid until a creation time changes", async () => {
    const w = await world({ key: false })
    const first = await w.ok()
    w.fixture.write("UPDATE session_v2 SET slug = ? WHERE id = ?", "renamed-otter", "ses_ok")
    expect(handles(await w.ok())).toEqual(handles(first))
    // A new creation time (in the host's record and in the database it is read against) is another lifetime even without a fingerprint.
    w.fixture.write("UPDATE session_v2 SET time_created = ? WHERE id = ?", 5, "ses_ok")
    w.hosted[0]!.time = { created: 5, updated: 100 }
    const third = await w.ok()
    expect(handles(third)[0]).not.toBe(handles(first)[0])
    expect(handles(third)[1]).toBe(handles(first)[1])
  })

  test("a mismatch (the stored creation time is another) makes the whole answer unavailable and issues nothing", async () => {
    const w = await world()
    w.hosted[0]!.time = { created: created("ses_ok") + 1, updated: 100 }
    expect(await w.catalog.page()).toBe("unavailable")
    expect(w.reports).toEqual([])
  })

  test("no stale admission: a Session moved after an answer is not admitted by the next, select of its handle is unavailable, and an unbound or disposed reader answers nothing", async () => {
    const w = await world()
    const first = await w.ok()
    w.fixture.write("UPDATE session_v2 SET directory = ? WHERE id = ?", "/work/elsewhere", "ses_ok")
    const second = await w.ok()
    expect(second.rows.map(row => row.title)).toEqual(["Title new"])
    expect(await w.catalog.select(handles(first)[0]!)).toBe("unavailable")
    expect(await w.catalog.select(handles(first)[1]!)).toEqual({ title: "Title new" })
    w.reader.dispose()
    expect(await w.catalog.page()).toBe("unavailable")
    expect(await w.catalog.select(handles(first)[1]!)).toBe("unavailable")
    expect(w.reports).toEqual([]) // an unavailable source is an expected answer, not a failure of the owner
  })

  test("more roots than one snapshot holds are served page by page, each page one snapshot of at most 50 Sessions", async () => {
    const rows: SessionRow[] = Array.from({ length: 120 }, (_, i) => ({ id: `ses_r${String(i).padStart(3, "0")}`, updated: 100, slug: `slug-${i}`, time: 1_700_000_000_000 + i }))
    const w = await world({ rows })
    const first = await w.ok()
    expect(first.rows).toHaveLength(NATIVE_PAGE_LIMIT)
    expect(first.coverage).toBe("more-available")
    const second = await w.ok(first.continuation!)
    const third = await w.ok(second.continuation!)
    const all = [first, second, third].flatMap(handles)
    expect(all).toHaveLength(120)
    expect(new Set(all).size).toBe(120)
    // A repeat of the whole listing keeps every handle.
    expect([...handles(await w.ok()), ...handles(await w.ok(first.continuation!)), ...handles(await w.ok(second.continuation!))]).toEqual(all)
    expect(w.registry.size()).toEqual({ ids: 120, generations: 120 })
  })

  test("a failure of the ledger boundary is one fixed report and an unavailable page; a failure of the probe is only unknown", async () => {
    const flag = { broken: false }
    const w = await world({ wrap: real => failing(real, sql => flag.broken && sql.includes("sqlite_sequence")) })
    await w.ok()
    flag.broken = true
    expect(await w.catalog.page()).toBe("unavailable")
    expect(w.reports).toEqual([FIXED_REPORT])
    // The probe's failure is only unknown: the page is still served, the handles stay, and nothing is reported.
    const p = await world({ wrap: real => failing(real, sql => sql.includes("session_lifetime_mark")) })
    const first = await p.ok()
    expect(handles(await p.ok())).toEqual(handles(first))
    expect(p.reports).toEqual([])
  })

  test("a ledger boundary that goes backwards is the registry's refusal: one fixed report, an unavailable page, and the boundary is never remembered or corrected by the bridge", async () => {
    const w = await world()
    w.s.mark("ses_x", fp(1)); w.s.mark("ses_x", fp(2))
    const first = await w.ok()
    expect(w.bridge.ledgerBoundary()).toBe(2)
    w.s.db.exec("UPDATE sqlite_sequence SET seq = 1 WHERE name = 'ledger'") // a Store that was restored or reset under a live owner
    expect(w.bridge.ledgerBoundary()).toBe(1) // the bridge reports what the Store says
    expect(await w.catalog.page()).toBe("unavailable")
    expect(await w.catalog.select(handles(first)[0]!)).toBe("unavailable")
    expect(new Set(w.reports)).toEqual(new Set([FIXED_REPORT]))
  })

  // ---- one Store snapshot per answer (ARS-024 section 3) -------------------------------------------------------------------------------

  test("hPre is read before each native read, outside any transaction; hPost, the probes and the registry's decision share one snapshot that is begun and ended inside one synchronous call, on page and on select", async () => {
    const trace: string[] = []
    const w = await world({ trace, wrap: real => traced(real, trace), onNative: s => trace.push(s.db.inTransaction ? "L+" : "L") })
    const first = await w.ok()
    // S L: hPre, then the native read. Twice (a page of 5 and the empty one that ends the listing). Then B S: the snapshot and its first read, D+ ... E+: the decision, C.
    expect(trace).toEqual(["S", "L", "S", "L", "B", "S", "D+", "E+", "C"])
    trace.length = 0
    const second = await w.ok()
    expect(handles(second)).toEqual(handles(first))
    expect(trace).toEqual(["S", "L", "S", "L", "B", "S", "D+", "M", "M", "E+", "C"]) // the two probes are inside the decision, which is inside the snapshot
    trace.length = 0
    expect(await w.catalog.select(handles(first)[0]!)).toEqual({ title: "Title ok" })
    expect(trace).toEqual(["S", "L", "B", "S", "D+", "M", "E+", "C"])
    expect(w.s.db.inTransaction).toBe(false) // nothing is left open between answers
    expect(w.reports).toEqual([])
  })

  test("an owner that ends inside the snapshot gets no page and no title: the transaction is closed, nothing is reported, and nothing is released", async () => {
    for (const via of ["page", "select"] as const) {
      const trace: string[] = []
      let armed = false
      let end = () => {}
      const w = await world({ trace, wrap: real => traced(real, trace, { before: label => { if (armed && label === "M") { armed = false; end() } } }) })
      end = () => w.abort.abort()
      const first = await w.ok()
      armed = true
      trace.length = 0
      const outcome = via === "page" ? await w.catalog.page() : await w.catalog.select(handles(first)[1]!)
      expect(outcome).toBe("unavailable")
      expect(trace.slice(-3)).toEqual(["M", "E+", "C"]) // the snapshot was still closed, by the decision's own return
      expect(w.s.db.inTransaction).toBe(false)
      expect(w.reports).toEqual([]) // an owner that ended is not a failure to report
      expect(await w.catalog.page()).toBe("unavailable")
    }
  })

  test("a Store snapshot that cannot be taken, read or closed refuses the whole answer: one fixed report, no row, no title, no continuation", async () => {
    const rows: SessionRow[] = Array.from({ length: 120 }, (_, i) => ({ id: `ses_r${String(i).padStart(3, "0")}`, updated: 100, slug: `slug-${i}`, time: 1_700_000_000_000 + i }))
    const state = { readFails: false, commitFails: false, beginFails: false }
    const flaky = (real: SQL): SQL => ({
      get inTransaction() { return real.inTransaction },
      exec: sql => {
        if (sql === "COMMIT" && state.commitFails) throw new Error(CANARY)
        if (sql === "BEGIN" && state.beginFails) throw new Error(CANARY)
        return real.exec(sql)
      },
      prepare: sql => { if (state.readFails && sql.includes("sqlite_sequence") && real.inTransaction === true) throw new Error(CANARY); return real.prepare(sql) },
    })
    const w = await world({ rows, wrap: flaky })
    const good = await w.ok()
    expect(good.rows).toHaveLength(NATIVE_PAGE_LIMIT)
    for (const failure of ["readFails", "commitFails", "beginFails"] as const) {
      w.reports.length = 0
      state[failure] = true
      // Nothing of the 50 admitted rows is released, even though the native and placement reads all succeeded.
      expect(await w.catalog.page()).toBe("unavailable")
      expect(await w.catalog.page(good.continuation!)).toBe("unavailable")
      expect(await w.catalog.select(good.rows[3]!.handle)).toBe("unavailable")
      expect(w.reports).toEqual([FIXED_REPORT, FIXED_REPORT, FIXED_REPORT])
      expect(w.s.db.inTransaction).toBe(false)
      state[failure] = false
      // Recovered: the same Sessions have the same handles, so nothing that failed was ever shown.
      expect(handles(await w.ok())).toEqual(handles(good))
      expect(await w.catalog.select(good.rows[3]!.handle)).toEqual({ title: "Title r003" })
    }
    expect(w.reports.every(message => message === FIXED_REPORT)).toBe(true)
  })

  test("a decision made in a snapshot that failed to close is not released, and a connection that cannot be freed stops every later answer instead of being reused", async () => {
    let stuck = false
    const w = await world({ wrap: real => ({
      get inTransaction() { return real.inTransaction },
      exec: sql => { if (stuck && (sql === "COMMIT" || sql === "ROLLBACK")) throw new Error(CANARY); return real.exec(sql) },
      prepare: sql => real.prepare(sql),
    }) })
    const first = await w.ok()
    stuck = true
    expect(await w.catalog.page()).toBe("unavailable")
    expect(w.s.db.inTransaction).toBe(true) // the owner's own connection still holds it: reported by the refusal, not hidden
    stuck = false
    w.s.db.exec("ROLLBACK") // the test frees what the bridge could not
    expect(await w.catalog.page()).toBe("unavailable") // latched: a connection that may have held a lock is not quietly reused
    expect(await w.catalog.select(first.rows[0]!.handle)).toBe("unavailable")
    expect(w.reports.length).toBeGreaterThanOrEqual(3)
    expect(new Set(w.reports)).toEqual(new Set([FIXED_REPORT]))
  })

  test("a transaction somebody else holds on the Store connection is never joined, committed or rolled back: the answer is unavailable and the foreign transaction is left as it was", async () => {
    const trace: string[] = []
    const w = await world({ trace, wrap: real => traced(real, trace) })
    const first = await w.ok()
    w.s.db.exec("BEGIN")
    trace.length = 0
    expect(await w.catalog.page()).toBe("unavailable")
    expect(await w.catalog.select(first.rows[0]!.handle)).toBe("unavailable")
    expect(trace.filter(label => label === "B" || label === "C" || label === "R")).toEqual([])
    expect(w.s.db.inTransaction).toBe(true)
    expect(new Set(w.reports)).toEqual(new Set([FIXED_REPORT]))
    w.s.db.exec("ROLLBACK")
    expect(handles(await w.ok())).toEqual(handles(first))
  })

  test("an independent second writer: a contrary mark committed between answers, or in the middle of one, changes the lifetime exactly once and is never half seen", async () => {
    const writerOf = (w: { s: StoreFixture }) => w.s.second()
    // Between answers.
    const between = await world()
    const writer = writerOf(between)
    try {
      const first = await between.ok()
      writer.mark("ses_ok", fp(9))
      const second = await between.ok()
      expect(handles(second)[0]).not.toBe(handles(first)[0])
      expect(handles(second)[1]).toBe(handles(first)[1])
      expect(await between.catalog.select(handles(first)[0]!)).toBe("changed")
    } finally { writer.close() }
    // In the middle of an answer's own snapshot: that answer decides on the Store it began with; the next one sees the mark.
    const trace: string[] = []
    let mid: ReturnType<StoreFixture["second"]> | undefined
    let armed = false
    const w = await world({ trace, wrap: real => traced(real, trace, { before: label => { if (armed && label === "M") { armed = false; mid!.mark("ses_ok", fp(9)) } } }) })
    mid = writerOf(w)
    try {
      const first = await w.ok()
      armed = true
      const during = await w.ok()
      expect(armed).toBe(false) // the write really happened inside the snapshot
      expect(handles(during)).toEqual(handles(first))
      const after = await w.ok()
      expect(handles(after)[0]).not.toBe(handles(first)[0])
      expect(handles(after)[1]).toBe(handles(first)[1])
      expect(await w.catalog.select(handles(first)[0]!)).toBe("changed")
      expect(await w.catalog.select(handles(after)[0]!)).toEqual({ title: "Title ok" })
      expect(w.reports).toEqual([])
    } finally { mid.close() }
  })

  test("REGRESSION (reviewer 599dfac0) through the real catalog: after a Store snapshot that cannot be closed, even an EMPTY native page is unavailable, nothing touches the Store, and the stuck transaction is not touched", async () => {
    // Control: an unlatched owner serves an empty listing, so the unavailable answers below are the latch's and nothing else's.
    const control = await world({ natives: [] })
    expect(await control.ok()).toMatchObject({ status: "ok", rows: [], empty: true })
    const log: string[] = []
    let stuck = false
    let handoffs = 0
    const w = await world({ onUnclosed: () => { handoffs++ }, wrap: real => traced({
      get inTransaction() { return real.inTransaction },
      exec: sql => { if (stuck && (sql === "COMMIT" || sql === "ROLLBACK")) throw new Error(CANARY); return real.exec(sql) },
      prepare: sql => real.prepare(sql),
    }, log) })
    const first = await w.ok()
    stuck = true
    expect(await w.catalog.page()).toBe("unavailable")
    expect(handoffs).toBe(1)
    expect(w.s.db.inTransaction).toBe(true)
    const writer = w.s.second()
    try {
      expect(writer.mark("ses_ok", fp(9))).toBe(1) // another connection commits while the stuck snapshot is open
      w.hosted.splice(0) // the host now lists nothing: an answer that needs no snapshot and no registry decision
      log.length = 0
      w.reports.length = 0
      expect(await w.catalog.page()).toBe("unavailable") // not { status: "ok", rows: [], empty: true }
      expect(await w.catalog.select(first.rows[0]!.handle)).toBe("unavailable")
      expect(log).toEqual([]) // not one statement, so no BEGIN, COMMIT, ROLLBACK or read after the latch
      expect(handoffs).toBe(1)
      expect(w.s.db.inTransaction).toBe(true) // still its owner's: reported, not hidden and not ended here
      expect(new Set(w.reports)).toEqual(new Set([FIXED_REPORT]))
      expect(w.reports).toHaveLength(2)
    } finally {
      writer.close()
      w.s.db.exec("ROLLBACK")
    }
  })

  test("an occupied connection (another owner's transaction) refuses an empty native page too, leaves that transaction alone, and recovers when it ends", async () => {
    const log: string[] = []
    let handoffs = 0
    const w = await world({ onUnclosed: () => { handoffs++ }, wrap: real => traced(real, log) })
    await w.ok()
    w.hosted.splice(0)
    expect(await w.catalog.page()).toMatchObject({ status: "ok", rows: [], empty: true })
    w.s.db.exec("BEGIN")
    log.length = 0
    expect(await w.catalog.page()).toBe("unavailable")
    expect(log.filter(label => label === "B" || label === "C" || label === "R")).toEqual([])
    expect(w.s.db.inTransaction).toBe(true)
    w.s.db.exec("ROLLBACK")
    expect(await w.catalog.page()).toMatchObject({ status: "ok", rows: [], empty: true })
    expect(handoffs).toBe(0) // an occupied connection is not an unclosed transaction of ours
  })

  test("an owner whose lifetime ended answers nothing, and a new owner has new handles", async () => {
    const w = await world()
    const first = await w.ok()
    w.abort.abort()
    expect(await w.catalog.page()).toBe("unavailable")
    expect(await w.catalog.select(handles(first)[0]!)).toBe("unavailable")
    expect(w.bridge.ledgerBoundary()).toBe(0) // the bridge owns no lifetime of its own: it is a pure reader
    const again = await world()
    expect(handles(await again.ok()).some(handle => handles(first).includes(handle))).toBe(false)
  })

  test("the wire is the catalog's closed key sets: no slug, fingerprint, key id, ID, count or time reaches a response or a report", async () => {
    const w = await world()
    const first = await w.ok()
    w.s.mark("ses_ok", fp(9))
    const second = await w.ok()
    const selected = await w.catalog.select(handles(second)[0]!)
    const body = JSON.stringify({ first, second, selected, changed: await w.catalog.select(handles(first)[0]!), reports: w.reports })
    for (const leaked of [...DEFAULT_ROWS.map(row => String(row.slug)), ...DEFAULT_ROWS.map(row => String(row.time)), "ses_ok", "ses_new", hex(KEY_ID), hex(expectedFp("ses_ok").fp), hex(expectedFp("ses_ok").keyId), WORK, PROJECT, "slug", "fp", "keyId", "seq", "hw"])
      expect(body).not.toContain(leaked)
    expect(Object.keys(first)).toEqual(["status", "rows", "continuation", "coverage", "empty"])
    for (const row of first.rows) expect(Object.keys(row)).toEqual(["handle", "title"])
  })
})

// =============================================================================================================================================
// Static: what the module is and is not

describe("the bridge as a module", () => {
  const root = join(import.meta.dir, "..")
  const own = readFileSync(join(root, "src", "roots-source-bridge.ts"), "utf8")
  const code = own.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")

  test("it is isolated: nothing imports it, and it binds no reader, opens no file or connection and starts nothing", () => {
    const sources = readdirSync(join(root, "src"), { recursive: true, withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith(".ts")).map(e => join(e.parentPath, e.name))
    expect(sources.filter(file => /roots-source-bridge/.test(readFileSync(file, "utf8")) && !file.endsWith("roots-source-bridge.ts"))).toEqual([])
    expect(readFileSync(join(root, "server.ts"), "utf8")).not.toContain("roots-source-bridge")
    expect(code).not.toMatch(/bindPlacementReader|node:fs|node:child_process|bun:sqlite|setTimeout|setInterval|addEventListener|process\.env|console\./)
    expect(code).not.toMatch(/\basync\b|\bawait\b|Promise/) // synchronous, like the registry and the catalog's source contract
  })

  test("it writes no SQL of placement or of the F2 lookup, and only two SELECT statements of its own", () => {
    expect(code).not.toMatch(/session_v2|workspace_id|project_id|time_updated|time_created|PLACEMENT_SQL|LOOKUP_SQL|CHILD_SQL|\bPRAGMA\b|\bINSERT\b|\bUPDATE\b|\bDELETE\b/i)
    expect([...code.matchAll(/"(SELECT [^"]*)"/g)].map(match => match[1]!.split(" ").slice(0, 4).join(" "))).toEqual(["SELECT seq FROM sqlite_sequence", "SELECT subject, subject_id AS"])
    // The snapshot is a plain deferred read transaction: no write lock is taken, no savepoint, no pragma.
    expect(code).toMatch(/begin: "BEGIN", commit: "COMMIT", rollback: "ROLLBACK"/)
    expect(code).not.toMatch(/BEGIN IMMEDIATE|BEGIN EXCLUSIVE|SAVEPOINT/)
  })
})
