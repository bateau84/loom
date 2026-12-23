// ADR-011 (813d7e9) fixture cases K1-K12 for the placement reader candidate, on REAL SQLite files built from scratch by the test, plus clearly
// separated supplementary component cases. Every file, WAL, -shm, descriptor and POSIX lock row the reader looks at is real; the envelope
// (host labels, launch mode, environment) is injected through the test-only `bindPlacementReaderOnHost` seam.
// ADR-018 / ARS-026: no version, digest or migration inventory is an input. K1-K7 (the migration table, the guards, the schema and the eligibility
// judgement) run on databases of the 2.5.1 (75 IDs) and 2.6.1 (78 IDs) shape alike; the file and lock refusals K8-K12 run once. A refusal of the database
// the host does not hold is now an owner-setup refusal (E7, `database-not-held`), and the same facts arising after setup are per-read refusals.
//
// EVIDENCE CLASS: "fixture" only. It never satisfies a native, W3 or W3.8 item, and it is evidence only on Bun 1.4.4 / SQLite 3.53.4 with
// the candidate reader (see `evaluateGate` in the helper). On any other engine these cases are skipped, or, with LOOM_ADR011_K_REHEARSAL=1,
// run as a REHEARSAL whose titles say "NOT EVIDENCE". The only always-run tests are the gate itself and cross-checks of the test constants.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import { chmodSync, copyFileSync, existsSync, linkSync, lstatSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Database } from "bun:sqlite"
import { createPlacementCheck } from "../src/dashboard-placement.js"
import { HOST_PROFILES } from "../src/host-version.js"
import { engineVersionAdmitted, isPlacementSql, PLACEMENT_SQL, realPlacementHost, type PlacementReader, type PlacementUnavailable, type PlacementUnbound } from "../src/placement-reader.js"
import {
  ASKED, buildDatabaseFile, createFixture, DEFAULT_SESSIONS, descriptorsOf, disposeAllFixtures, evaluateGate, fileState, hashFiles, HOST_VERSIONS, inventoryOf, MIGRATION_IDS,
  MIGRATION_IDS_2_6_1, NEWEST_MIGRATION_ID, ownLocks, PIN, PROJECT, recorder, useHostVersion, WORK, type Column, type Fixture, type FixtureOptions, type Recorder, type SessionSeed,
} from "./helpers/placement-wal-fixture.js"

const gate = evaluateGate()
const TAG = gate.mode === "evidence" ? "" : gate.mode === "rehearsal" ? " [REHEARSAL, NOT EVIDENCE]" : " [NOT RUN: evidence gate failed]"
const suite = gate.mode === "off" ? describe.skip : describe
// The consumer decision (section 6) is the candidate's only if the dashboard module is too.
const consumerSuite = gate.mode === "off" || (gate.mode === "evidence" && !gate.consumerIsCandidate) ? describe.skip : describe
afterEach(disposeAllFixtures)

// ---------------------------------------------------------------------------------------------------------------------------------
// Helpers

/** The native reading of each Session as the existing admission would have supplied it (its update time is what section 6 compares). */
const NATIVE_UPDATED: Readonly<Record<string, number>> = { ses_ok: 100, ses_new: 200, ses_placed: 200, ses_moved: 200, ses_foreign: 200, ses_gone: 200 }
const native = (id: string, over: Record<string, unknown> = {}) => ({ id, projectID: PROJECT, location: { directory: WORK }, time: { created: 1, updated: NATIVE_UPDATED[id] ?? 100 }, ...over })
const EXPECTED_ADMITTED = ["ses_new", "ses_ok"]

function admission(reader: PlacementReader, ids: readonly string[] = ASKED, records: readonly Record<string, unknown>[] = ids.map(id => native(id))) {
  const reports: string[] = []
  const verdict = createPlacementCheck({ reader: () => reader, projectID: PROJECT, report: message => reports.push(message) })(records)
  return { reports, admitted: verdict.available ? [...verdict.admitted].sort() : ("unavailable" as const) }
}

async function bind(fixture: Fixture, hostOverrides?: Parameters<Fixture["host"]>[0]) {
  const rec = recorder(gate)
  const reader = await fixture.bind({ sqlite: rec.sqlite, ...(hostOverrides && { host: hostOverrides }) })
  return { reader, rec }
}

/** An available read: the rows by ID. */
function rowsOf(reader: PlacementReader, ids: readonly string[] = ASKED) {
  const result = reader.read(ids)
  if (!result.available) throw new Error(`expected an available read, got ${result.reason} (latched ${result.latched})`)
  return { result, rows: Object.fromEntries(result.rows.map(row => [row.id, row])) }
}

/** Unavailable with exactly this reason and latch state, no rows, and nothing in the answer that names a path. */
function expectUnavailable(fixture: Fixture, reader: PlacementReader, reason: PlacementUnavailable, latched: boolean, ids: readonly string[] = ASKED) {
  const result = reader.read(ids)
  expect(result).toMatchObject({ available: false, reason, latched })
  expect(result).not.toHaveProperty("rows")
  expect(reader.state()).toBe(latched ? "latched" : "ready")
  expect(JSON.stringify(result)).not.toContain(fixture.base)
  return result
}

/** The positive control, in the same run: available, the pinned reads, the expected rows, the expected admissions. */
async function expectPositive(options: FixtureOptions | undefined, bound?: { fixture: Fixture; reader: PlacementReader }, arm?: (fixture: Fixture) => void) {
  const fixture = bound?.fixture ?? createFixture(options)
  const reader = bound?.reader ?? (await bind(fixture)).reader
  arm?.(fixture) // the positive's own one-property setup (K12 symlink: a hard link to the same held inode)
  expect(reader.engine).toEqual({ sqliteVersion: PIN.sqlite })
  const { result, rows } = rowsOf(reader)
  expect(Object.keys(rows).sort()).toEqual(["ses_foreign", "ses_moved", "ses_new", "ses_ok", "ses_placed"]) // ses_gone has no row
  expect(rows.ses_ok).toEqual({ id: "ses_ok", projectID: PROJECT, workspaceType: "null", directory: WORK, timeUpdated: 100 })
  expect(rows.ses_placed!.workspaceType).toBe("text")
  expect(result.evidence).toMatchObject({ sqliteVersion: PIN.sqlite, persistWal: { setStatus: 0, queryStatus: 0, flag: 1 }, journalSizeLimit: -1 })
  expect(result.evidence.release!.wal.after).toBe(result.evidence.release!.wal.before)
  expect(result.evidence.release!.shm.after).toBe(result.evidence.release!.shm.before)
  expect(admission(reader).admitted).toEqual(EXPECTED_ADMITTED)
  expect(reader.state()).toBe("ready")
  // The holder is what the fixture rules say it is: this process holds SHARED on R and the byte-128 lock on R-shm, and nothing on R-wal.
  expect(ownLocks(fixture.R)).toEqual(["POSIX READ 1073741826-1073742335"])
  expect(ownLocks(fixture.shm)).toContain("POSIX READ 128-128")
  expect(ownLocks(fixture.wal)).toEqual([])
}

type Negative = Readonly<{
  /** The positive control's fixture (default fixture when omitted). */
  positive?: FixtureOptions
  /** Applied to the positive control before its read, for a positive that differs from the negative only by what `arm` does. */
  positiveArm?: (fixture: Fixture) => void
  /** The negative fixture: differs from the positive in ONE property. Defaults to the positive. */
  negative?: FixtureOptions
  /** A one-property change to the negative's files after it was built and the reader was bound, before the read. */
  arm?: (fixture: Fixture, rec: Recorder) => void
  reason: PlacementUnavailable
  latched?: boolean
  /** The refusal came from section 3 or the gate: no SQLite connection of any kind opened on the database, no file created. */
  opensNothing?: boolean
  host?: Parameters<Fixture["host"]>[0]
}>
/** A negative refused at owner setup (ARS-026 phase "setup"): unbound with this reason, and no SQLite connection of any kind, no file created. */
async function discriminateSetup(c: Readonly<{ positive?: FixtureOptions; negative?: FixtureOptions; host?: Parameters<Fixture["host"]>[0]; reason: PlacementUnbound }>) {
  await expectPositive(c.positive)
  disposeAllFixtures()
  const fixture = createFixture(c.negative ?? c.positive)
  const rec = recorder(gate)
  const before = fixture.files()
  expect(await fixture.binding({ sqlite: rec.sqlite, ...(c.host && { host: c.host }) })).toEqual({ bound: false, reason: c.reason })
  expect(rec.opens).toEqual([])
  expect(rec.memoryOpens).toBe(0) // refused before E8
  expect(fixture.files()).toEqual(before)
  return { fixture }
}
async function discriminate(c: Negative) {
  await expectPositive(c.positive, undefined, c.positiveArm)
  disposeAllFixtures()
  const fixture = createFixture(c.negative ?? c.positive)
  const { reader, rec } = await bind(fixture, c.host)
  const before = fixture.files()
  c.arm?.(fixture, rec)
  const afterArm = fixture.files()
  const result = expectUnavailable(fixture, reader, c.reason, c.latched ?? false)
  if (c.opensNothing) {
    expect(rec.opens).toEqual([])
    expect(fixture.files()).toEqual(afterArm) // no sidecar, journal or any other file was created by the refused read
  }
  return { fixture, reader, rec, result, before }
}

const legacyIds = (count: number) => Array.from({ length: count }, (_, index) => `20250101${String(index).padStart(6, "0")}_legacy_${index}`)
const sessions = (...extra: SessionSeed[]): SessionSeed[] => [...DEFAULT_SESSIONS, ...extra]

// ---------------------------------------------------------------------------------------------------------------------------------
// The gate and the constants (always run)

describe("ADR-011 fixture gate", () => {
  test(`gate: ${gate.summary}`, () => {
    // A recorded observation, not a pass for K1-K12: this test passes on every engine and says so in its title.
    expect(["evidence", "rehearsal", "off"]).toContain(gate.mode)
    if (gate.mode === "evidence") expect(gate.pinnedEngine && gate.readerIsCandidate).toBe(true)
    else expect(gate.pinnedEngine && gate.readerIsCandidate && gate.filesystem === "device agrees" && process.platform === "linux").toBe(false)
  })

  test("the test constants agree with the frozen profile table's (the 75-ID literal was independently compared with the published @opencode/core 2.5.1 migration.gen.js; see its provenance comment)", () => {
    expect(HOST_PROFILES.map(profile => profile.version)).toEqual([...HOST_VERSIONS])
    expect(MIGRATION_IDS).toHaveLength(75)
    expect(MIGRATION_IDS_2_6_1).toHaveLength(78)
    for (const profile of HOST_PROFILES) {
      const version = profile.version as (typeof HOST_VERSIONS)[number]
      expect([...profile.migrationIDs]).toEqual([...inventoryOf(version)])
      expect([...inventoryOf(version)].sort()).toEqual([...inventoryOf(version)])
      expect(profile.builds.map(build => [build.channel, build.sqliteVersion])).toEqual([["latest", PIN.sqlite]])
    }
    expect(MIGRATION_IDS.at(-1)).toBe(NEWEST_MIGRATION_ID)
  })

  for (const version of HOST_VERSIONS) test.skipIf(process.platform !== "linux")(`owner setup on the REAL engine, with no stand-in (${version}): the reader is ready on SQLite 3.53.4 and latched at birth (engine-version) on any other version`, async () => {
    const fixture = createFixture({ version })
    const reader = await fixture.bind() // the real sqlite of the real host: nothing replaced
    if (gate.sqlite === PIN.sqlite) {
      expect(reader.engine).toEqual({ sqliteVersion: PIN.sqlite })
      expect(reader.state()).toBe("ready")
    } else if (engineVersionAdmitted(gate.sqlite)) {
      expect(reader.engine).toEqual({ sqliteVersion: gate.sqlite }) // ARS-026 E8: any SQLite 3 at or after 3.53.4
      expect(reader.state()).toBe("ready")
    } else {
      expect(reader.engine).toEqual({ sqliteVersion: gate.sqlite, failure: "engine-version" })
      expect(reader.state()).toBe("latched")
      expectUnavailable(fixture, reader, "latched", true)
    }
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// K1-K5 (W7): the schema and the migration inventory, decided only from what SQLite returns for the section 4 statements

for (const version of HOST_VERSIONS) {
  // One run per profile: the fixtures, their digest, labels and default inventory follow `version`.
  suite(`K1-K5 migration inventory and schema (W7, fixture, ${version})${TAG}`, () => {
    const inventory = inventoryOf(version), newest = inventory.at(-1)!
    beforeEach(() => useHostVersion(version))
    afterAll(() => useHostVersion("2.5.1"))
    // E10: the table must be readable, and its contents are compared with no list (ADR-018: "older or newer migration lists no longer matter").
    for (const [name, migrations] of [
      ["one pinned migration ID missing", inventory.filter(candidate => candidate !== inventory[37])],
      ["an ID sorting after the newest", [...inventory, "20270101000000_future"]],
      ["the newest ID with a suffix", [...inventory, `${newest}z`]],
      ["older unknown IDs beside the list (the synthetic shape of an upgraded database)", ["0001_pre_release", "20250101000000_legacy_seed", "20260601120000_unknown_between_pinned_ids", ...legacyIds(3), ...inventory]],
      ["an empty migration table", []],
    ] as const) {
      test(`K1 E10 ${name} is available: no list is compared${TAG}`, async () => {
        await expectPositive({ migrations })
      })
    }

    test(`K3 E10 1,001 migration rows are migration-table and 1,000 are not; deleting one row recovers${TAG}`, async () => {
      const { fixture, reader } = await discriminate({
        positive: { migrations: [...legacyIds(1000 - inventory.length), ...inventory] }, // 1,000 rows
        negative: { migrations: [...legacyIds(1001 - inventory.length), ...inventory] }, // 1,001 rows
        reason: "migration-table",
      })
      expect(fixture.holder().query("SELECT count(*) AS n FROM migration").get()).toEqual({ n: 1001 })
      fixture.write("DELETE FROM migration WHERE id = ?", legacyIds(1)[0]!)
      expect(rowsOf(reader).result.available).toBe(true)
    })

    test(`E15 (guard G1) a database without a workspace table is workspace-table, not latched; creating it recovers on the same reader${TAG}`, async () => {
      const { fixture, reader } = await discriminate({ negative: { workspaceTable: false }, reason: "workspace-table" })
      fixture.write("CREATE TABLE workspace (id TEXT PRIMARY KEY)")
      expect(rowsOf(reader).result.available).toBe(true)
    })
    test(`E15 (guard G1) a workspace table without id is workspace-table${TAG}`, async () => {
      await discriminate({ negative: { workspaceTable: false }, arm: fixture => fixture.write("CREATE TABLE workspace (provider TEXT, binding TEXT)"), reason: "workspace-table" })
    })
    for (const column of ["workspace_ref", "PlacementID", "location_id"]) {
      test(`E16 (guard G2) an added session_v2 column ${column} is placement-column naming it; time_busy is available${TAG}`, async () => {
        const { result } = await discriminate({ arm: fixture => fixture.write(`ALTER TABLE session_v2 ADD COLUMN ${column} TEXT`), reason: "placement-column" })
        expect(result).toMatchObject({ detail: { column, found: null } })
      })
    }
    test(`E16 (guard G2) an added column time_busy is available${TAG}`, async () => {
      const fixture = createFixture()
      const { reader } = await bind(fixture)
      fixture.write("ALTER TABLE session_v2 ADD COLUMN time_busy INTEGER")
      await expectPositive(undefined, { fixture, reader })
    })

    const COLUMNS: Column[] = ["id", "project_id", "workspace_id", "directory", "time_updated"]
    // `id` becomes BLOB (its seeds are text, which an INTEGER primary key would refuse); the others swap TEXT and INTEGER.
    const CHANGED: Record<Column, string> = { id: "BLOB", project_id: "INTEGER", workspace_id: "INTEGER", directory: "INTEGER", time_updated: "TEXT" }
    // Each K5 negative seeds the same Sessions as its positive (a missing column keeps the rows of the remaining columns), so only the schema differs.
    const sameRows = (fixture: Fixture) => expect(fixture.holder().query("SELECT count(*) AS n FROM session_v2").get()).toEqual({ n: DEFAULT_SESSIONS.length })
    for (const column of COLUMNS) {
      test(`K5 ${column} declared ${CHANGED[column]} instead of its pinned type is a schema refusal, not latched${TAG}`, async () => {
        sameRows((await discriminate({ negative: { schema: { types: { [column]: CHANGED[column] } } }, reason: "schema" })).fixture)
      })
      test(`K5 ${column} missing is a schema refusal, not latched${TAG}`, async () => {
        sameRows((await discriminate({ negative: { schema: { types: { [column]: null } } }, reason: "schema" })).fixture)
      })
    }
    test(`K5 id declared TEXT but not the primary key is a schema refusal, not latched${TAG}`, async () => {
      sameRows((await discriminate({ negative: { schema: { idPrimaryKey: false } }, reason: "schema" })).fixture)
    })
    test(`K5 (positive variant) lower-case declared types are the same types and are available${TAG}`, async () => {
      const fixture = createFixture({ schema: { types: { id: "text", project_id: "text", workspace_id: "text", directory: "text", time_updated: "integer" } } })
      await expectPositive(undefined, { fixture, reader: (await bind(fixture)).reader })
    })
  })
}

// ---------------------------------------------------------------------------------------------------------------------------------
// K6-K7 (W7, section 6): the consumer's judgement over the real reader and a real snapshot

for (const version of HOST_VERSIONS) {
  // One run per profile: the fixtures, their digest, labels and default inventory follow `version`.
  consumerSuite(`K6-K7 eligibility over a real snapshot (section 6, fixture, ${version})${TAG}`, () => {
    beforeEach(() => useHostVersion(version))
    afterAll(() => useHostVersion("2.5.1"))
    test(`K6 a time_updated older than the supplied native reading makes the WHOLE snapshot unavailable, even for rows already refused; the reader is not latched${TAG}`, async () => {
      await expectPositive(undefined) // equal (ses_ok 100/100) and newer (ses_new 300/200) rows are admitted
      disposeAllFixtures()
      const fixture = createFixture({ sessions: sessions().map(seed => (seed.id === "ses_ok" ? { ...seed, updated: 99 } : seed)) }) // native reading: 100
      const { reader } = await bind(fixture)
      const older = admission(reader)
      expect(older.admitted).toBe("unavailable")
      expect(older.reports).toEqual(["Dashboard placement admission unavailable (older-than-native)"])
      expect(reader.state()).toBe("ready") // the contradiction is the consumer's verdict; nothing latched in the reader
      // The older row alone caused it: the other rows are not admitted either, and a refused (placed) row that is older voids the snapshot too.
      expect(admission(reader, ["ses_new", "ses_placed"]).admitted).toEqual(["ses_new"])
      fixture.write("UPDATE session_v2 SET time_updated = 100 WHERE id = 'ses_ok'")
      expect(admission(reader).admitted).toEqual(EXPECTED_ADMITTED) // the next read starts from nothing
      fixture.write("UPDATE session_v2 SET time_updated = 150 WHERE id = 'ses_placed'") // older than its native 200, and refused anyway
      const placedOlder = admission(reader)
      expect(placedOlder.admitted).toBe("unavailable")
      expect(placedOlder.reports).toEqual(["Dashboard placement admission unavailable (older-than-native)"])
    })

    // One property per deviating Session; the control row of the same fixture stays eligible, and a fixture without the deviation admits both.
    // `row` is what the snapshot must show for the deviating Session (undefined: no row), so the refusal is the consumer's verdict on a READY, AVAILABLE snapshot.
    const deviations: [string, SessionSeed | undefined, Record<string, unknown> | undefined][] = [
      ["a non-null workspace_id", { id: "ses_x", updated: 100, workspace: "wrk_1" }, { workspaceType: "text", projectID: PROJECT, directory: WORK }],
      ["an empty-string workspace_id (typeof text, not null)", { id: "ses_x", updated: 100, workspace: "" }, { workspaceType: "text", projectID: PROJECT, directory: WORK }],
      ["another directory", { id: "ses_x", updated: 100, directory: "/work/elsewhere" }, { workspaceType: "null", projectID: PROJECT, directory: "/work/elsewhere" }],
      ["another project", { id: "ses_x", updated: 100, project: "prj_other" }, { workspaceType: "null", projectID: "prj_other", directory: WORK }],
      ["no row at all (deleted)", undefined, undefined],
    ]
    const expectReady = (reader: PlacementReader, rec: Recorder, snapshots: number) => {
      expect(reader.state()).toBe("ready") // not latched, not disposed
      expect(rec.opens).toHaveLength(snapshots) // one snapshot per admission, each of which opened and closed cleanly
      expect(rec.closes).toBe(snapshots)
    }
    for (const [name, deviating, row] of deviations) {
      test(`K7 ${name}: that Session is refused and the other in the same snapshot is unaffected, on a ready reader and an available snapshot${TAG}`, async () => {
        const control = createFixture({ sessions: [{ id: "ses_ok", updated: 100 }, { id: "ses_x", updated: 100 }] })
        const { reader: controlReader, rec: controlRec } = await bind(control)
        expect(admission(controlReader, ["ses_ok", "ses_x"])).toEqual({ reports: [], admitted: ["ses_ok", "ses_x"] })
        expectReady(controlReader, controlRec, 1)
        const fixture = createFixture({ sessions: [{ id: "ses_ok", updated: 100 }, ...(deviating ? [deviating] : [])] })
        const { reader, rec } = await bind(fixture)
        // The reader's own answer first: available, ready, with the deviating row exactly as seeded.
        const seen = rowsOf(reader, ["ses_ok", "ses_x"])
        expect(seen.rows.ses_ok).toMatchObject({ workspaceType: "null", projectID: PROJECT, directory: WORK })
        if (row) expect(seen.rows.ses_x).toMatchObject(row)
        else expect(seen.rows.ses_x).toBeUndefined()
        expectReady(reader, rec, 1)
        expect(admission(reader, ["ses_ok", "ses_x"])).toEqual({ reports: [], admitted: ["ses_ok"] }) // an available verdict that omits only the deviating Session
        expectReady(reader, rec, 2)
      })
    }

    test(`K7 more than 50 IDs: the reader refuses 51 before any effect (not latched), takes 50, and the consumer splits a long list into snapshots of at most 50${TAG}`, async () => {
      const many = Array.from({ length: 120 }, (_, index) => `ses_${String(index).padStart(3, "0")}`)
      const fixture = createFixture({ sessions: many.map(id => ({ id, updated: 100 })) })
      const { reader, rec } = await bind(fixture)
      const filesBefore = fixture.files()
      for (const ids of [many.slice(0, 51), [], [""], [5 as unknown as string]]) expectUnavailable(fixture, reader, "invalid-ids", false, ids)
      expect(rec.opens).toEqual([])
      expect(fixture.files()).toEqual(filesBefore)
      expect(Object.keys(rowsOf(reader, many.slice(0, 50)).rows)).toHaveLength(50)
      expect(rec.rowParams).toEqual([50])
      const verdict = admission(reader, many, many.map(id => native(id)))
      expect(verdict).toEqual({ reports: [], admitted: [...many].sort() })
      expect(rec.rowParams).toEqual([50, 50, 50, 20]) // the earlier 50-ID read, then 50 + 50 + 20
      expect(rec.opens).toHaveLength(4)
    })
  })
}

// ---------------------------------------------------------------------------------------------------------------------------------
// K8-K12 (W2 fixture cases): the refusals that depend only on the reader's own process state

suite(`K8-K12 section 3 refusals on real files, descriptors and lock rows (W2, fixture)${TAG}`, () => {
  test(`K8 a rollback-mode database (no -wal, no -shm) is refused by the setup proof (E7, database-not-held) before any open and nothing is created${TAG}`, async () => {
    const { fixture } = await discriminateSetup({ negative: { journal: "delete" }, reason: "database-not-held" })
    expect(fixture.files()).toEqual(["opencode.db"])
  })

  test(`K9 R-journal present is refused before any open; removing it recovers on the same reader${TAG}`, async () => {
    const { fixture, reader } = await discriminate({ arm: fixture => writeFileSync(fixture.journal, ""), reason: "file-identity", opensNothing: true })
    rmSync(fixture.journal)
    expect(rowsOf(reader).result.available).toBe(true)
  })

  test(`K10 R replaced by rename while the holder keeps the old inode is refused (descriptors), before any open, not latched, and stays refused${TAG}`, async () => {
    let oldInode: bigint | undefined
    const { fixture, reader } = await discriminate({
      arm: fixture => {
        oldInode = fileState(fixture.R).ino
        renameSync(buildDatabaseFile(fixture, "replacement.db"), fixture.R) // a complete database, rebuilt from scratch, now at R
      },
      reason: "descriptors", opensNothing: true,
    })
    expect(fileState(fixture.R).ino).not.toBe(oldInode!)
    expectUnavailable(fixture, reader, "descriptors", false) // the next read decides again from the same process state
  })

  for (const [name, target] of [["R-wal", (f: Fixture) => f.wal], ["R-shm", (f: Fixture) => f.shm]] as const) {
    test(`K11 ${name} replaced between check and close (test-only pause) is unavailable after the close with no latch; the reader's close does not delete the replacement; the next read refuses${TAG}`, async () => {
      let paused = false
      const { fixture, reader, rec } = await discriminate({
        arm: (fixture, rec) => { rec.hooks.beforeClose = () => { if (!paused) { paused = true; fixture.replace(target(fixture)) } } },
        reason: "post-close-identity",
      })
      expect(paused).toBe(true)
      expect(rec.opens).toHaveLength(1) // the snapshot did open, and was discarded after close
      expect(existsSync(target(fixture))).toBe(true) // PERSIST_WAL: the reader's close deleted nothing, so the replacement is still there
      expect(statSync(target(fixture)).size).toBe(0)
      rec.hooks.beforeClose = undefined
      expectUnavailable(fixture, reader, "descriptors", false) // the replacement is not held by anyone
    })
  }

  test(`K12 no live lock, case 1: the holder closed, so SQLite removed -wal and -shm; refused at setup (E7, database-not-held) before any open${TAG}`, async () => {
    const { fixture } = await discriminateSetup({ negative: { holder: "none" }, reason: "database-not-held" })
    expect(fixture.files()).toEqual(["opencode.db"])
  })

  test(`K12 no live lock, case 2: -wal and -shm persist and this process holds plain descriptors of all three files but no connection: refused at setup (E7, database-not-held) before any open${TAG}`, async () => {
    const { fixture } = await discriminateSetup({ negative: { holder: "descriptors-only" }, reason: "database-not-held" })
    expect(fixture.files()).toEqual(["opencode.db", "opencode.db-shm", "opencode.db-wal"]) // all three were there; the reader added nothing
    expect(ownLocks(fixture.R)).toEqual([])
  })

  // R is renamed AFTER the holder opened it, so the holder keeps the inode and R-wal / R-shm stay at their names. The negative then puts a symlink at R;
  // the positive puts a hard link to the same inode there. Both leave every sidecar, descriptor and lock row intact and R's target regular, sound and held,
  // so the symlink is the only difference.
  const target = (fixture: Fixture) => join(fixture.data, "real.db")
  const moveHeldR = (fixture: Fixture) => renameSync(fixture.R, target(fixture))
  test(`K12 R a symlink to the held database, with intact sidecars, is refused (file-identity) before any open; a hard link to the same inode is the matching positive${TAG}`, async () => {
    const { fixture, reader } = await discriminate({
      positiveArm: fixture => {
        moveHeldR(fixture)
        linkSync(target(fixture), fixture.R)
        expect(lstatSync(fixture.R).isSymbolicLink()).toBe(false)
        expect(statSync(fixture.R).ino).toBe(statSync(target(fixture)).ino)
      },
      arm: fixture => {
        moveHeldR(fixture)
        symlinkSync("real.db", fixture.R)
        expect(lstatSync(fixture.R).isSymbolicLink()).toBe(true)
        // The target is not the reason: regular, ours, not group- or other-writable, non-empty, held by this process with the SHARED lock.
        const facts = lstatSync(target(fixture), { bigint: true })
        expect(facts.isFile()).toBe(true)
        expect(Number(facts.mode) & 0o022).toBe(0)
        expect(facts.size > 0n).toBe(true)
        expect(statSync(fixture.R, { bigint: true }).ino).toBe(facts.ino) // R resolves to the very inode the holder keeps
        expect(descriptorsOf(target(fixture))).toHaveLength(1)
        expect(ownLocks(target(fixture))).toEqual(["POSIX READ 1073741826-1073742335"])
        // The sidecars are intact at R's names: regular, held, with the byte-128 lock; nothing is absent.
        for (const sidecar of [fixture.wal, fixture.shm]) {
          expect(lstatSync(sidecar).isFile()).toBe(true)
          expect(descriptorsOf(sidecar).length).toBeGreaterThan(0)
        }
        expect(ownLocks(fixture.shm)).toContain("POSIX READ 128-128")
        expect(fixture.files()).toEqual(["opencode.db", "opencode.db-shm", "opencode.db-wal", "real.db"])
      },
      reason: "file-identity", opensNothing: true,
    })
    // The symlink alone caused it: replacing it by a hard link to the same inode recovers on the same reader.
    rmSync(fixture.R)
    linkSync(target(fixture), fixture.R)
    expect(rowsOf(reader).result.available).toBe(true)
  })

  for (const [name, path, mode] of [
    ["R group-writable", (f: Fixture) => f.R, 0o664], ["R other-writable", (f: Fixture) => f.R, 0o646],
    ["R-wal group-writable", (f: Fixture) => f.wal, 0o664], ["R-wal other-writable", (f: Fixture) => f.wal, 0o666],
    ["R-shm group-writable", (f: Fixture) => f.shm, 0o664], ["R-shm other-writable", (f: Fixture) => f.shm, 0o646],
  ] as const) {
    test(`K12 ${name} is refused (file-identity) before any open; restoring 0600 recovers${TAG}`, async () => {
      const { fixture, reader } = await discriminate({ arm: fixture => chmodSync(path(fixture), mode), reason: "file-identity", opensNothing: true })
      chmodSync(path(fixture), 0o600)
      expect(rowsOf(reader).result.available).toBe(true)
    })
  }

  test(`K12 owner mismatch: only through the test-only lstat reader (a real foreign owner needs privileges the test does not have); NOT a real-file observation${TAG}`, async () => {
    const real = realPlacementHost()
    for (const which of ["R", "R-wal", "R-shm"] as const) {
      const foreign = { lstat: (path: string) => { const facts = real.lstat(path); return facts && path.endsWith(which === "R" ? "opencode.db" : `opencode.db-${which.slice(2)}`) ? { ...facts, uid: facts.uid + 1 } : facts } }
      // At setup the proof of the only held candidate fails, so nothing binds (E7); after setup the same fact is the per-read refusal.
      await discriminateSetup({ host: foreign, reason: "database-not-held" })
      disposeAllFixtures()
      const fixture = createFixture()
      let owned = true
      const { reader } = await bind(fixture, { lstat: path => { const facts = real.lstat(path); return facts && !owned && path.endsWith(which === "R" ? "opencode.db" : `opencode.db-${which.slice(2)}`) ? { ...facts, uid: facts.uid + 1 } : facts } })
      owned = false
      expectUnavailable(fixture, reader, "file-identity", false)
      disposeAllFixtures()
    }
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// SUPPLEMENTARY component cases. NOT K1-K12; same evidence class (fixture) and the same gate. None of them satisfies W3, W3.8 or any native item.

suite(`SUPPLEMENTARY (not a K case): consistency of one snapshot, effects on the files, limits${TAG}`, () => {
  test("service rejects a second live OpenCode root even when each candidate would qualify on its own", async () => {
    const host = { cmdline: () => ["opencode", "serve", "--service"] }
    const first = createFixture()
    const one = await bind(first, host)
    await expectPositive(undefined, { fixture: first, reader: one.reader })
    one.reader.dispose()
    const second = createFixture()
    for (const fixture of [first, second]) {
      const rec = recorder(gate)
      expect(await fixture.binding({ host, sqlite: rec.sqlite })).toEqual({ bound: false, reason: "database-ambiguous" })
    }
    first.dispose()
    const remaining = await bind(second, host)
    await expectPositive(undefined, { fixture: second, reader: remaining.reader })
  })

  test(`S1 a change committed after acquisition is not in that answer and is in the next one, in both directions (section 6 table; W5's consequence, not W5)${TAG}`, async () => {
    const fixture = createFixture()
    const { reader, rec } = await bind(fixture)
    let done = false
    rec.hooks.afterValues = sql => {
      if (sql !== PLACEMENT_SQL.migrations || done) return
      done = true // the snapshot is fixed by this statement: the host commits now
      fixture.write("UPDATE session_v2 SET workspace_id = 'wrk_9' WHERE id = 'ses_ok'") // placed into a workspace
      fixture.write("UPDATE session_v2 SET workspace_id = NULL WHERE id = 'ses_placed'") // removed from one
    }
    expect(admission(reader).admitted).toEqual(EXPECTED_ADMITTED) // ses_ok still shown, ses_placed still refused
    expect(done).toBe(true)
    rec.hooks.afterValues = undefined
    expect(admission(reader).admitted).toEqual(["ses_new", "ses_placed"]) // each following fresh read shows the later state
  })

  test(`S2 an uncommitted write of the holder is invisible to a snapshot and does not block it; its commit is seen by the next read${TAG}`, async () => {
    const fixture = createFixture()
    const { reader } = await bind(fixture)
    fixture.holder().run("BEGIN IMMEDIATE")
    fixture.write("UPDATE session_v2 SET workspace_id = 'wrk_1' WHERE id = 'ses_ok'")
    expect(rowsOf(reader).rows.ses_ok!.workspaceType).toBe("null")
    fixture.holder().run("COMMIT")
    expect(rowsOf(reader).rows.ses_ok!.workspaceType).toBe("text")
  })

  test(`S3 effects across 25 reads: no byte of R or R-wal changes, no file appears, the holder's lock rows are identical, R-wal and R-shm gain no descriptor, at most one read-only descriptor of R appears at the first read and stays${TAG}`, async () => {
    const fixture = createFixture()
    const { reader } = await bind(fixture)
    const paths = [fixture.R, fixture.wal]
    const locksBefore = { main: ownLocks(fixture.R), shm: ownLocks(fixture.shm), wal: ownLocks(fixture.wal) }
    expect(locksBefore.main).toEqual(["POSIX READ 1073741826-1073742335"])
    expect(locksBefore.shm).toContain("POSIX READ 128-128")
    expect(locksBefore.wal).toEqual([]) // SQLite never locks the WAL file itself
    const before = { hashes: hashFiles(paths), states: paths.map(fileState), files: fixture.files(), fds: { main: descriptorsOf(fixture.R), wal: descriptorsOf(fixture.wal), shm: descriptorsOf(fixture.shm) } }
    expect(before.fds.main).toHaveLength(1)
    let firstReadDescriptors: { fd: number; accmode: number }[] | undefined
    for (let read = 0; read < 25; read++) {
      expect(reader.read(ASKED).available).toBe(true)
      if (read === 0) firstReadDescriptors = descriptorsOf(fixture.R)
      expect(descriptorsOf(fixture.R)).toEqual(firstReadDescriptors!)
      expect(descriptorsOf(fixture.wal)).toEqual(before.fds.wal)
      expect(descriptorsOf(fixture.shm)).toEqual(before.fds.shm)
    }
    const added = firstReadDescriptors!.filter(entry => !before.fds.main.some(known => known.fd === entry.fd))
    expect(added.length).toBeLessThanOrEqual(1)
    for (const entry of added) expect(entry.accmode).toBe(0) // O_RDONLY, as section 5 states
    expect({ main: ownLocks(fixture.R), shm: ownLocks(fixture.shm), wal: ownLocks(fixture.wal) }).toEqual(locksBefore)
    expect(fixture.files()).toEqual(before.files)
    expect(paths.map(fileState)).toEqual(before.states) // inode, size, mtime and ctime
    expect(hashFiles(paths)).toEqual(before.hashes)
  })

  test(`S4 after many reads the holder's own shutdown still leaves R only, and the database passes integrity_check and keeps its rows${TAG}`, async () => {
    const fixture = createFixture()
    const { reader } = await bind(fixture)
    for (let read = 0; read < 10; read++) expect(reader.read(ASKED).available).toBe(true)
    fixture.holder().close(true)
    expect(fixture.files()).toEqual(["opencode.db"])
    const copy = join(fixture.base, "copy.db")
    copyFileSync(fixture.R, copy)
    const db = new Database(copy, { readonly: true })
    try {
      expect(db.query("PRAGMA integrity_check").values()).toEqual([["ok"]])
      expect(db.query("SELECT count(*) AS n FROM session_v2").get()).toEqual({ n: DEFAULT_SESSIONS.length })
    } finally { db.close(true) }
  })

  test(`S5 a connection in ANOTHER process holds R: this process holds none of the files, so owner setup refuses (E7, database-not-held) and creates nothing (the reader must run inside the host)${TAG}`, async () => {
    const fixture = createFixture({ holder: "none" })
    const script = 'import { Database } from "bun:sqlite"; const db = new Database(process.argv[1]); db.run("PRAGMA journal_mode = WAL"); db.query("SELECT count(*) FROM migration").values(); console.log("ready"); await new Promise(resolve => process.stdin.once("data", resolve)); db.close(true)'
    const child = Bun.spawn([process.execPath, "-e", script, fixture.R], { stdin: "pipe", stdout: "pipe", stderr: "pipe" })
    try {
      const reader = child.stdout.getReader()
      expect(new TextDecoder().decode((await reader.read()).value)).toContain("ready")
      expect(fixture.files()).toEqual(["opencode.db", "opencode.db-shm", "opencode.db-wal"])
      const filesBefore = fixture.files()
      const rec = recorder(gate)
      expect(await fixture.binding({ sqlite: rec.sqlite })).toEqual({ bound: false, reason: "database-not-held" })
      expect(rec.opens).toEqual([])
      expect(rec.memoryOpens).toBe(0)
      expect(fixture.files()).toEqual(filesBefore)
    } finally {
      child.stdin.write("done\n"); child.stdin.end()
      expect(await child.exited).toBe(0)
    }
  })

  test(`S6 STATED RESIDUAL (ADR section 3), characterized, not defended: R replaced by a file that ANOTHER in-process connection holds in WAL passes the proof, which is why section 2's trust model exists${TAG}`, async () => {
    const fixture = createFixture()
    const { reader } = await bind(fixture)
    const replacement = buildDatabaseFile(fixture, "other.db", { sessions: [{ id: "ses_ok", updated: 100 }] })
    const second = new Database(replacement)
    try {
      second.run("PRAGMA journal_mode = WAL")
      second.query("SELECT count(*) FROM migration").values()
      for (const suffix of ["", "-wal", "-shm"]) {
        renameSync(`${fixture.R}${suffix}`, `${fixture.R}.old${suffix}`)
        renameSync(`${replacement}${suffix}`, `${fixture.R}${suffix}`)
      }
      const { rows } = rowsOf(reader, ["ses_ok", "ses_new"])
      expect(Object.keys(rows)).toEqual(["ses_ok"]) // it read the replacement's content, not the original holder's
    } finally { second.close(true) }
  })

  test(`S7 row shapes on a real engine: NULL project and directory come back as null, a time_updated beyond 2^53 is a row-shape refusal, hostile and repeated IDs are only parameters${TAG}`, async () => {
    const hostile = "x' OR '1'='1"
    const fixture = createFixture({ sessions: [{ id: "ses_null", project: null, directory: null, updated: 7 }, { id: hostile, updated: 8 }, { id: "ses_big", updated: 1 }] })
    const { reader, rec } = await bind(fixture)
    const { rows } = rowsOf(reader, ["ses_null", hostile, "ses_null", "ses_never; DROP TABLE session_v2"])
    expect(rows.ses_null).toEqual({ id: "ses_null", projectID: null, workspaceType: "null", directory: null, timeUpdated: 7 })
    expect(rows[hostile]!.timeUpdated).toBe(8)
    expect(Object.keys(rows).sort()).toEqual([hostile, "ses_null"].sort())
    expect(rec.statements.every(isPlacementSql)).toBe(true) // exactly the placement-connection list: ADR-011 section 4 plus the row arities, never the :memory: connection's `sqlite_version()`
    expect(rec.statements).not.toContain(PLACEMENT_SQL.engineVersion)
    fixture.write("UPDATE session_v2 SET time_updated = 9007199254740993 WHERE id = 'ses_big'")
    expectUnavailable(fixture, reader, "row-shape", false, ["ses_big"])
    expect(rowsOf(reader, ["ses_null"]).result.available).toBe(true) // not latched
  })

  test(`S8 dispose latches before anything else: no connection, no file, no descriptor change afterwards${TAG}`, async () => {
    const fixture = createFixture()
    const { reader, rec } = await bind(fixture)
    expect(reader.read(ASKED).available).toBe(true)
    const before = { fds: descriptorsOf(fixture.R).length + descriptorsOf(fixture.wal).length + descriptorsOf(fixture.shm).length, opens: rec.opens.length, files: fixture.files() }
    reader.dispose()
    for (const _ of [1, 2]) expect(reader.read(ASKED)).toMatchObject({ available: false, reason: "disposed", latched: true })
    expect(rec.opens).toHaveLength(before.opens)
    expect(fixture.files()).toEqual(before.files)
    expect(descriptorsOf(fixture.R).length + descriptorsOf(fixture.wal).length + descriptorsOf(fixture.shm).length).toBe(before.fds)
  })
})

consumerSuite(`SUPPLEMENTARY (not a K case): nothing to place asks the reader's state and never takes a snapshot (section 7)${TAG}`, () => {
  test(`S9 a ready reader confirms an empty verdict without any connection; a disposed reader makes the same question unavailable${TAG}`, async () => {
    const fixture = createFixture()
    const { reader, rec } = await bind(fixture)
    const filesBefore = fixture.files()
    for (const records of [[], [{ title: "not a session" }, { id: 7 }]]) expect(admission(reader, [], records)).toEqual({ reports: [], admitted: [] })
    expect(rec.opens).toEqual([]) // no zero-ID read, no connection of any kind on the database
    expect(fixture.files()).toEqual(filesBefore)
    reader.dispose()
    for (const records of [[], [{ title: "not a session" }]]) expect(admission(reader, [], records)).toEqual({ reports: ["Dashboard placement admission unavailable (disposed)"], admitted: "unavailable" })
    expect(rec.opens).toEqual([])
  })
})
