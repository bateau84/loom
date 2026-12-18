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
import { createSessionRegistry } from "../src/session-registry.js"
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
  const db = new Database(join(dir, "ledger.sqlite"))
  const connection = sqliteConnection(db)
  const store = new Store(connection)
  if (options.schema !== false) expect(installSessionMarkSchema(connection)).toBe("intact")
  let calls = 0
  const opened = {
    db, connection, store,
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
const bridgeOver = (store: SQL, reader: () => Pick<SharedReader, "readLookup" | "state"> | undefined = () => undefined, key: () => Uint8Array | null = () => KEY) =>
  createRootsSourceBridge({ reader, projectID: PROJECT, key, store })
const thrownBy = (fn: () => unknown): unknown => { try { fn() } catch (error) { return error } return undefined }
/** An error from the bridge says what rule failed and nothing the dependency threw. */
const expectFixed = (error: unknown) => {
  expect(error).toBeInstanceOf(Error)
  const { message, cause, stack, name } = error as Error
  expect(name).toBe("Error")
  expect(message).toMatch(/^Session roots source: [a-z ]+$/)
  expect(cause).toBeUndefined()
  for (const text of [message, String(stack)]) expect(text).not.toContain("CANARY")
}

// =============================================================================================================================================
// (1) The Store reads

describe("ledgerBoundary and highWater: SELECT seq FROM sqlite_sequence WHERE name = 'ledger', or 0", () => {
  test("an empty ledger is 0, each ledger row moves it, and a deleted row never lowers it", () => {
    const s = openStore()
    const bridge = bridgeOver(s.connection)
    expect(bridge.ledgerBoundary()).toBe(0)
    expect(bridge.source.highWater()).toBe(0)
    s.mark("ses_a", fp(1)); s.mark("ses_b", fp(2))
    expect(bridge.ledgerBoundary()).toBe(2)
    s.db.exec("DELETE FROM ledger WHERE seq=2")
    expect(bridge.ledgerBoundary()).toBe(2) // AUTOINCREMENT: monotone for the life of the Store
    s.mark("ses_a", fp(1))
    expect(bridge.source.highWater()).toBe(3)
    // One function serves both sides of an answer (hPre of the registry and hPost of the catalog).
    expect(bridge.source.highWater).toBe(bridge.ledgerBoundary)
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
    expectFixed(thrownBy(unreadable.source.highWater))
  })
})

describe("marksSince: a valid direct ledger author mark of the Session, under the baseline's key, with another fingerprint, in (hw, hPre]", () => {
  const baseline = (hw: number, fingerprint = fp(1), keyId = KEY_ID) => ({ fp: fingerprint, keyId, hw })

  test("contrary only for a different fingerprint inside the half-open range; the same fingerprint, the lower bound and the upper bound itself are decided exactly", () => {
    const s = openStore()
    const probe = bridgeOver(s.connection).source.marksSince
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
    const probe = bridgeOver(s.connection).source.marksSince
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
    const probe = bridgeOver(s.connection).source.marksSince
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
    expect(bridgeOver(failing(s.connection, sql => sql.includes("session_lifetime_mark"))).source.marksSince("ses_a", baseline(0), 5)).toBe("unknown")
    expect(bridgeOver(failing(s.connection, () => true, { code: "SQLITE_IOERR", errno: 10 })).source.marksSince("ses_a", baseline(0), 5)).toBe("unknown")
    const noSchema = openStore({ schema: false })
    expect(bridgeOver(noSchema.connection).source.marksSince("ses_a", baseline(0), 5)).toBe("unknown")
    expect(bridgeOver(s.connection).source.marksSince("not a valid id", baseline(0), 5)).toBe("unknown")
  })

  test("the probe is one SELECT with bound parameters, and writes nothing", () => {
    const s = openStore()
    s.mark("ses_a", fp(9))
    const seen: string[] = []
    const spying: SQL = { get inTransaction() { return s.connection.inTransaction }, exec: sql => { seen.push(sql); return s.connection.exec(sql) }, prepare: sql => { seen.push(sql); return s.connection.prepare(sql) } }
    const before = s.db.query("SELECT count(*) AS n FROM session_lifetime_mark").get()
    expect(bridgeOver(spying).source.marksSince("ses_a", baseline(0), 5)).toBe("contrary")
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatch(/^SELECT /)
    expect(seen[0]).not.toContain("ses_a")
    expect(seen[0]).toContain(` FROM ${SESSION_LIFETIME_MARK_TABLE} `) // the written-out table name is the mark module's
    expect(s.db.query("SELECT count(*) AS n FROM session_lifetime_mark").get()).toEqual(before)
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
  async function world(options: { rows?: readonly SessionRow[]; natives?: NativeRow[]; key?: boolean; wrap?: (store: SQL) => SQL } = {}) {
    const rows = options.rows ?? FIXED_ROWS
    const fixture = createFixture()
    rebuildSessions(fixture, rows)
    const reader = await fixture.bind({ sqlite: recorder(gate).sqlite })
    const s = openStore()
    let keyOn = options.key !== false
    const store = options.wrap ? options.wrap(s.connection) : s.connection
    const bridge: RootsSourceBridge = createRootsSourceBridge({ reader: () => reader, projectID: PROJECT, key: () => (keyOn ? KEY : null), store })
    const abort = new AbortController()
    const registry = createSessionRegistry({ signal: abort.signal, ledgerBoundary: bridge.ledgerBoundary })
    const hosted: NativeRow[] = options.natives ?? rows.map(row => native(row.id, { created: row.time, updated: row.updated }))
    const list: NativeSessionList = async query => {
      let offset = 0
      if ("cursor" in query) offset = Number(/^cursor-(\d+)$/.exec(query.cursor)![1])
      const slice = hosted.slice(offset, offset + query.limit)
      return { data: slice, cursor: { next: slice.length ? `cursor-${offset + slice.length}` : null } }
    }
    const isLocal = async () => true
    const inventory = createNativeFamilyInventory({ project: PROJECT, list, isLocal, signal: abort.signal })
    const reports: string[] = []
    const catalog = createRootsCatalog({ registry, inventory, get: async id => hosted.find(row => row.id === id)!, isLocal, source: bridge.source, report: message => reports.push(message) })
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
  })
})
