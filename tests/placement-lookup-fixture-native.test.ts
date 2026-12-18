// F2 groundwork (Action e3d57090). Contract: ADR-014 at 02ffa95 "F2 Isolated P1 reader fixture", cases R1-R7, plus the mandatory narrow correction
// 13a45bcb (validated native comparison inputs; the ACTUAL existing admission predicate inside the same transaction before any optional fingerprint access;
// guarded child positives need `parent_id` and `fork_session_id` as well as `slug` and `time_created`; every latch preserved; no optional-data effect on
// placement). FIXTURE ONLY: no production capability, capture or route, no native database, no live host, profile or credential. The optional statements are
// added by a test-only wrapper around the real reader's SQLite seam (`tests/helpers/placement-lookup-probe.ts`); `src/` is unchanged, so the reader's own
// allowlist still refuses them and a test pins that. Admission is `createPlacementCheck` itself, driven inside the transaction with a stub reader that serves
// the snapshot's own rows; no admission rule is re-implemented.
//
// EVIDENCE CLASS: "fixture", under the SAME gate as ADR-011's K1-K12 (`evaluateGate`): evidence only on Bun 1.4.4 / SQLite 3.53.4, Linux, a filesystem where
// /proc/locks and stat agree on the device, with the pinned candidate reader. Elsewhere the real-engine cases skip (or, with LOOM_ADR011_K_REHEARSAL=1, run as a
// REHEARSAL whose titles say "NOT EVIDENCE"). The pure cases always run. Every real-engine case runs once per host profile (2.5.1 and 2.6.1). Nothing here
// satisfies a native, W3 or W3.8 item. The table is built with ARS-023 H2's declarations (`slug TEXT NOT NULL`, `time_created INTEGER NOT NULL`, `parent_id TEXT`,
// `fork_session_id TEXT`); the real DDL's column order and any other constraint are not in the repository and are not reproduced.
//
// What this does NOT settle (the shared F2 contract is open; see the handback): the result shape, how admission reaches the reader in production (the existing
// predicate has no seam; here a stub reader feeds it), the exact fingerprint statement text, and what a contradiction must do. Each fixture choice is tested as a choice.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { createPlacementCheck } from "../src/dashboard-placement.js"
import { HOST_PROFILES } from "../src/host-version.js"
import { isPlacementSql, PLACEMENT_SQL, placementRowsSql, realPlacementHost, type PlacementHost, type PlacementReader, type PlacementResult, type PlacementUnavailable } from "../src/placement-reader.js"
import {
  CHILD_DECLARATIONS, CHILD_SQL, createLookupProbe, DEFAULT_ROWS, declares, disposeAllProbes, FINGERPRINT_DECLARATIONS, interpretChild, interpretLookup, isLookupSql, LOOKUP_MAX_IDS,
  LOOKUP_SLUG_MAX_UNITS, lookupSql, planLookup, rebuildSessions, validLookupId, validSlug, validTimeCreated,
  type ArmedLookup, type LookupEntry, type LookupObservation, type LookupProbe, type SessionRow, type SessionTable, type WorldFaults,
} from "./helpers/placement-lookup-probe.js"
import {
  ASKED, createFixture, descriptorsOf, disposeAllFixtures, evaluateGate, fileState, hashFiles, HOST_VERSIONS, ownLocks, PIN, PROJECT, recorder, useHostVersion, WORK,
  type Fixture, type FixtureOptions, type Recorder,
} from "./helpers/placement-wal-fixture.js"

const gate = evaluateGate()
const TAG = gate.mode === "evidence" ? "" : gate.mode === "rehearsal" ? " [REHEARSAL, NOT EVIDENCE]" : " [NOT RUN: evidence gate failed]"
// Every real-engine case drives the consumer's admission, so the consumer must be the pinned candidate too.
const suite = gate.mode === "off" || (gate.mode === "evidence" && !gate.consumerIsCandidate) ? describe.skip : describe
const consoleMethods = ["log", "info", "warn", "error", "debug", "trace"] as const
afterEach(() => { disposeAllProbes(); disposeAllFixtures() })

// ---------------------------------------------------------------------------------------------------------------------------------
// Pure contract (always runs; no SQLite)

describe("F2 optional statements, pure contract (no database; always runs)", () => {
  test("the optional statements are one fixed text per ID count (1 to 50) and the one guarded child text; nothing else is accepted as them and the reader's allowlist refuses all", () => {
    expect(lookupSql(1)).toBe("SELECT id, slug, time_created FROM session_v2 WHERE id IN (?)")
    expect(lookupSql(3)).toBe("SELECT id, slug, time_created FROM session_v2 WHERE id IN (?, ?, ?)")
    expect(CHILD_SQL).toBe("SELECT slug, time_created FROM session_v2 WHERE id = ? AND parent_id = ? AND fork_session_id IS NULL")
    for (let count = 1; count <= LOOKUP_MAX_IDS; count++) {
      expect(isLookupSql(lookupSql(count))).toBe(true)
      expect(isPlacementSql(lookupSql(count))).toBe(false)
    }
    expect(isLookupSql(CHILD_SQL)).toBe(true)
    expect(isPlacementSql(CHILD_SQL)).toBe(false)
    for (const count of [0, 51, -1, 1.5, Number.NaN]) expect(() => lookupSql(count)).toThrow(RangeError)
    for (const variant of [
      "SELECT id, slug, time_created FROM session_v2 WHERE id IN (?);",
      "select id, slug, time_created from session_v2 where id in (?)",
      "SELECT * FROM session_v2 WHERE id IN (?)",
      "SELECT id, slug, time_created, project_id FROM session_v2 WHERE id IN (?)",
      "SELECT id, slug FROM session_v2 WHERE id IN (?)",
      "SELECT id, slug, time_created FROM session WHERE id IN (?)",
      "SELECT id, slug, time_created FROM session_v2 WHERE id IN (?) OR 1",
      "SELECT id, slug, time_created FROM session_v2",
      lookupSql(LOOKUP_MAX_IDS) + " ",
      lookupSql(LOOKUP_MAX_IDS).replace("?", "'x'"),
      "SELECT slug, time_created FROM session_v2 WHERE id = ? AND parent_id = ?", // the ADR-014 section 7 text without the fork guard is NOT the fixture's statement
      "SELECT slug, time_created FROM session_v2 WHERE id = ? OR parent_id = ? AND fork_session_id IS NULL",
      "SELECT slug, time_created, parent_id FROM session_v2 WHERE id = ? AND parent_id = ? AND fork_session_id IS NULL",
    ]) expect(isLookupSql(variant), variant).toBe(false)
  })

  test("value validity at the boundaries (ADR-014 02ffa95 section 1: id is a `uid`, slug 1-256 units without U+0000, time a safe non-negative integer)", () => {
    expect(LOOKUP_SLUG_MAX_UNITS).toBe(256)
    const ids: [unknown, boolean][] = [["a", true], ["ses_0123456789", true], ["a".repeat(120), true], ["a".repeat(121), false], ["", false], ["a\u0000b", false], ["_a", false], ["a b", false], ["x') OR 1=1 --", false], [1, false], [null, false], [new Uint8Array(1), false]]
    for (const [value, ok] of ids) expect(validLookupId(value), String(value)).toBe(ok)
    const slugs: [unknown, boolean][] = [["a", true], ["s".repeat(256), true], ["s".repeat(257), false], ["", false], ["\u0000", false], ["a\u0000b", false], ["😀".repeat(128), true], ["😀".repeat(129), false], [5, false], [1.5, false], [null, false], [new Uint8Array([97]), false], [" ", true]]
    for (const [value, ok] of slugs) expect(validSlug(value)).toBe(ok)
    const times: [unknown, boolean][] = [[0, true], [1, true], [Number.MAX_SAFE_INTEGER, true], [Number.MAX_SAFE_INTEGER + 1, false], [-1, false], [1.5, false], [Number.NaN, false], [Number.POSITIVE_INFINITY, false], ["5", false], [5n, false], [null, false], [new Uint8Array(1), false]]
    for (const [value, ok] of times) expect(validTimeCreated(value)).toBe(ok)
  })

  test("declarations: TEXT slug and INTEGER time_created (ARS-023 H2), plus TEXT parent_id and fork_session_id for the child statement; case-insensitive; anything else is undeclared", () => {
    const columns = (...pairs: [string, string][]) => pairs.map(([name, type]) => [name, type, 0])
    const base: [string, string][] = [["id", "TEXT"], ["slug", "TEXT"], ["time_created", "INTEGER"]]
    expect(declares(columns(...base), FINGERPRINT_DECLARATIONS)).toBe(true)
    expect(declares(columns(["slug", "text"], ["time_created", "integer"]), FINGERPRINT_DECLARATIONS)).toBe(true)
    for (const bad of [[["time_created", "INTEGER"]], [["slug", "TEXT"]], [["slug", ""], ["time_created", "INTEGER"]], [["slug", "INTEGER"], ["time_created", "INTEGER"]], [["slug", "TEXT"], ["time_created", "TEXT"]], [["slug", "TEXT"], ["time_created", "REAL"]]] as [string, string][][]) {
      expect(declares(columns(...bad), FINGERPRINT_DECLARATIONS), JSON.stringify(bad)).toBe(false)
    }
    const full: [string, string][] = [...base, ["parent_id", "TEXT"], ["fork_session_id", "TEXT"]]
    expect(declares(columns(...full), CHILD_DECLARATIONS)).toBe(true)
    expect(declares(columns(...base, ["parent_id", "TEXT"]), CHILD_DECLARATIONS)).toBe(false)
    expect(declares(columns(...base, ["fork_session_id", "TEXT"]), CHILD_DECLARATIONS)).toBe(false)
    expect(declares(columns(...base, ["parent_id", "TEXT"], ["fork_session_id", "INTEGER"]), CHILD_DECLARATIONS)).toBe(false)
    expect(declares(columns(...full), FINGERPRINT_DECLARATIONS)).toBe(true) // the fingerprint statement does not need the child columns
  })

  test("narrow input: the admitted IDs only, de-duplicated in order, an invalid ID is never bound and keeps its place", () => {
    expect(planLookup(["b", "a", "b", "c"])).toEqual({ bind: ["b", "a", "c"], unique: ["b", "a", "c"] })
    expect(planLookup(["a", "a\u0000", "x".repeat(121), "_x"])).toEqual({ bind: ["a"], unique: ["a", "a\u0000", "x".repeat(121), "_x"] })
    expect(planLookup([])).toEqual({ bind: [], unique: [] })
  })

  const plan = (...ids: string[]) => ({ bind: ids, unique: ids })
  const entriesOf = (observation: LookupObservation): readonly LookupEntry[] => {
    if (observation.status !== "released") throw new Error(`expected a released lookup, got ${JSON.stringify(observation)}`)
    return observation.entries
  }

  const created = (entries: Record<string, unknown>) => new Map(Object.entries(entries))

  test("missing and invalid fields give a fixed code per ID and never an input; time_created is judged first, so its code wins when both fields are faulty", () => {
    const ids = ["ok", "no_slug", "bad_slug", "no_time", "bad_time", "both", "both2", "zero"]
    const observation = interpretLookup(plan(...ids), new Set(ids), [
      ["ok", "calm-heron", 5], ["no_slug", null, 5], ["bad_slug", "", 5], ["no_time", "a", null], ["bad_time", "a", -1],
      ["both", null, -1], ["both2", "", null], ["zero", "a", 0],
    ], created({ ok: 5, no_slug: 5, bad_slug: 5, no_time: 5, bad_time: 5, both: 5, both2: 5, zero: 0 }))
    expect(entriesOf(observation)).toEqual([
      { id: "ok", inputs: { slug: "calm-heron", timeCreated: 5 } },
      { id: "no_slug", absent: "slug-null" },
      { id: "bad_slug", absent: "slug-invalid" },
      { id: "no_time", absent: "time-null" },
      { id: "bad_time", absent: "time-invalid" },
      { id: "both", absent: "time-invalid" },
      { id: "both2", absent: "time-null" },
      { id: "zero", inputs: { slug: "a", timeCreated: 0 } },
    ])
  })

  test("time_created coherence comes before the slug is projected: a time that differs from the validated native time.created, or a native time that is not valid, releases no slug, whatever the slug is", () => {
    const secret = "slug-that-must-not-be-projected"
    const ids = ["same", "differs", "native_missing", "native_text", "native_negative", "native_fraction", "native_unsafe", "both_bad"]
    const observation = interpretLookup(plan(...ids), new Set(ids), ids.map(id => [id, id === "both_bad" ? "" : secret, 7]), created({
      same: 7, differs: 8, native_text: "7", native_negative: -7, native_fraction: 7.5, native_unsafe: Number.MAX_SAFE_INTEGER + 1, both_bad: 8,
    }))
    expect(entriesOf(observation)).toEqual([
      { id: "same", inputs: { slug: secret, timeCreated: 7 } },
      { id: "differs", absent: "time-incoherent" },
      { id: "native_missing", absent: "native-time-invalid" },
      { id: "native_text", absent: "native-time-invalid" },
      { id: "native_negative", absent: "native-time-invalid" },
      { id: "native_fraction", absent: "native-time-invalid" },
      { id: "native_unsafe", absent: "native-time-invalid" },
      { id: "both_bad", absent: "time-incoherent" }, // the slug is never judged, so its fault is not even reported
    ])
    const refused = entriesOf(observation).filter(entry => entry.id !== "same")
    expect(JSON.stringify(refused)).not.toContain(secret)
    // No native facts at all (the default) is the same refusal, not a pass.
    expect(entriesOf(interpretLookup(plan("same"), new Set(["same"]), [["same", secret, 7]]))).toEqual([{ id: "same", absent: "native-time-invalid" }])
  })

  test("an invalid admitted ID keeps its place with id-invalid and is not looked up; the other IDs are unaffected", () => {
    const observation = interpretLookup({ bind: ["a"], unique: ["a", "a\u0000"] }, new Set(["a"]), [["a", "s", 1]], created({ a: 1 }))
    expect(entriesOf(observation)).toEqual([{ id: "a", inputs: { slug: "s", timeCreated: 1 } }, { id: "a\u0000", absent: "id-invalid" }])
  })

  test("a contradiction releases nothing for any ID: an unrequested row, a repeated row, a malformed row, or the two statements disagreeing on which IDs exist", () => {
    const cases: [string, ReturnType<typeof plan>, string[], unknown[][], string][] = [
      ["unrequested row", plan("a"), ["a"], [["a", "s", 1], ["b", "s", 1]], "unrequested-row"],
      ["a non-string ID", plan("a"), ["a"], [[7, "s", 1]], "unrequested-row"],
      ["a repeated row, identical", plan("a"), ["a"], [["a", "s", 1], ["a", "s", 1]], "duplicate-row"],
      ["a repeated row, different values", plan("a"), ["a"], [["a", "s", 1], ["a", "t", 2]], "duplicate-row"],
      ["a short row", plan("a"), ["a"], [["a", "s"]], "row-shape"],
      ["a long row", plan("a"), ["a"], [["a", "s", 1, 2]], "row-shape"],
      ["placement has the row, the statement does not", plan("a", "b"), ["a", "b"], [["a", "s", 1]], "presence-disagreement"],
      ["the statement has the row, placement does not", plan("a", "b"), ["a"], [["a", "s", 1], ["b", "s", 1]], "presence-disagreement"],
    ]
    for (const [name, lookupPlan, present, rows, code] of cases) {
      expect(interpretLookup(lookupPlan, new Set(present), rows), name).toEqual({ status: "none", reason: "contradiction", contradiction: code as never })
    }
  })

  test("the child statement returns at most one row: none is no-row (a non-child, a fork and another parent are indistinguishable), two is a contradiction, a malformed one too", () => {
    const native = created({ c: 5 })
    expect(interpretChild("c", [], native)).toEqual({ status: "released", entry: { id: "c", absent: "no-row" } })
    expect(interpretChild("c", [["s", 5]], native)).toEqual({ status: "released", entry: { id: "c", inputs: { slug: "s", timeCreated: 5 } } })
    expect(interpretChild("c", [[null, 5]], native)).toEqual({ status: "released", entry: { id: "c", absent: "slug-null" } })
    expect(interpretChild("c", [["s", -1]], native)).toEqual({ status: "released", entry: { id: "c", absent: "time-invalid" } })
    expect(interpretChild("c", [["s", 6]], native)).toEqual({ status: "released", entry: { id: "c", absent: "time-incoherent" } })
    expect(interpretChild("c", [["s", 5]])).toEqual({ status: "released", entry: { id: "c", absent: "native-time-invalid" } })
    expect(interpretChild("c", [["s", 5], ["s", 5]])).toEqual({ status: "none", reason: "contradiction", contradiction: "duplicate-row" })
    expect(interpretChild("c", [["s"]])).toEqual({ status: "none", reason: "contradiction", contradiction: "row-shape" })
  })

  test("observations carry fixed codes and the IDs the caller supplied, never an invalid value", () => {
    const secret = "slug-with-secret-material"
    const observation = interpretLookup(plan("a", "b"), new Set(["a", "b"]), [["a", secret.repeat(20), 1], ["b", "ok", -5]], created({ a: 1, b: 1 }))
    expect(JSON.stringify(observation)).not.toContain(secret)
    expect(entriesOf(observation)).toEqual([{ id: "a", absent: "slug-invalid" }, { id: "b", absent: "time-invalid" }])
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Real SQLite, inside the real reader's snapshot

const NATIVE_UPDATED: Readonly<Record<string, number>> = { ses_ok: 100, ses_new: 200, ses_placed: 200, ses_moved: 200, ses_foreign: 200, ses_gone: 200 }
/** The native reading of a Session as the existing admission is given it (its update time is what the predicate compares). */
/** What the native side says each Session's `time.created` is: the registry `build` fills from the rows, so a native record is coherent with its row unless a test says otherwise. */
const CREATED = new Map<string, number>()
const createdOf = (id: string) => CREATED.get(id) ?? 1
const native = (id: string, over: Record<string, unknown> = {}) => ({ id, projectID: PROJECT, location: { directory: WORK }, time: { created: createdOf(id), updated: NATIVE_UPDATED[id] ?? 100 }, ...over })
const natives = (ids: readonly string[] = ASKED) => ids.map(id => native(id))
const ADMITTED = ["ses_ok", "ses_new"] as const
const SENSITIVE = ["brave-otter", "calm-heron", "quiet-fox", "red-lynx", "gold-owl", "1700000000000", "1700000100000"]
const text = (value: unknown) => JSON.stringify(value)
const arm = (over: Partial<ArmedLookup> = {}): ArmedLookup => ({ native: natives(), projectID: PROJECT, ...over })

/** The number the engine stores for a seeded `time_created` (affinity INTEGER), when it is a valid one. */
function nativeTime(seed: SessionRow["time"] | undefined): number | undefined {
  const value = typeof seed === "object" && seed !== null && "sql" in seed ? Number(seed.sql) : typeof seed === "string" ? Number(seed) : seed
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}
function build(rows: readonly SessionRow[] = DEFAULT_ROWS, table?: SessionTable, fixtureOptions?: FixtureOptions): Fixture {
  const fixture = createFixture(fixtureOptions)
  rebuildSessions(fixture, rows, table)
  CREATED.clear()
  for (const row of rows) { const time = nativeTime(row.time); if (time !== undefined) CREATED.set(row.id, time) }
  return fixture
}
/** A reader on this fixture that goes through the probe's wrapper (optional statements armed per read), with its own recorder. */
async function bindProbe(fixture: Fixture, host?: Partial<PlacementHost>, probeOptions?: Parameters<typeof createLookupProbe>[1]) {
  const rec = recorder(gate)
  const probe = createLookupProbe(rec, probeOptions)
  const reader = await fixture.bind({ sqlite: probe.sqlite, ...(host && { host }) })
  return { rec, probe, reader }
}
/** The reader as production binds it: no wrapper at all. Same fixture, so its answers are directly comparable to a probe reader's. */
async function bindPlain(fixture: Fixture) {
  const rec = recorder(gate)
  return { rec, reader: await fixture.bind({ sqlite: rec.sqlite }) }
}
function entriesOf(lookup: LookupObservation): readonly LookupEntry[] {
  if (lookup.status !== "released") throw new Error(`expected a released lookup, got ${JSON.stringify(lookup)}`)
  return lookup.entries
}
function expectAvailable(result: PlacementResult) {
  if (!result.available) throw new Error(`expected an available placement read, got ${result.reason} (latched ${result.latched})`)
  return result
}
const isOptionalStatement = (sql: string) => isLookupSql(sql)
const COMMON_STATEMENTS = (idCount: number) => [PLACEMENT_SQL.queryOnly, PLACEMENT_SQL.busyTimeout, PLACEMENT_SQL.trustedSchema, PLACEMENT_SQL.journalSizeLimit, PLACEMENT_SQL.begin, PLACEMENT_SQL.migrations, PLACEMENT_SQL.sessionColumns, placementRowsSql(idCount)]

for (const version of HOST_VERSIONS) {
  suite(`F2 optional statements in the real placement snapshot, host profile ${version} (fixture)${TAG}`, () => {
    beforeEach(() => useHostVersion(version))
    const expectPlacementUnchanged = (placement: PlacementResult, baseline: PlacementResult) => expect(text(placement)).toBe(text(baseline))

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R1 placement output is byte-identical with the optional statements on, off, and failing without a latch", () => {
      test(`positive: the existing admission inside the transaction admits ses_ok and ses_new; they get their inputs; the placement answer is byte-identical to a plain read${TAG}`, async () => {
        const fixture = build()
        const plain = await bindPlain(fixture)
        const { probe, reader, rec } = await bindProbe(fixture)
        const baseline = expectAvailable(plain.reader.read(ASKED))
        const { placement, lookup, child } = probe.read(reader, ASKED, arm())
        expect(lookup).toEqual({
          status: "released",
          entries: [
            { id: "ses_ok", inputs: { slug: "brave-otter", timeCreated: 1_700_000_000_000 } },
            { id: "ses_new", inputs: { slug: "calm-heron", timeCreated: 1_700_000_100_000 } },
          ],
        })
        expect(child).toEqual({ status: "none", reason: "not-requested" })
        expectPlacementUnchanged(placement, baseline)
        expect(Object.keys(expectAvailable(placement).evidence).sort()).toEqual(Object.keys(baseline.evidence).sort()) // no new evidence property
        expect(placement).toMatchObject({ available: true, evidence: { sqliteVersion: PIN.sqlite, persistWal: { setStatus: 0, queryStatus: 0, flag: 1 }, journalSizeLimit: -1 } })
        expect(probe.stats()).toEqual({ prepared: 1, finalized: 1, bound: [[...ADMITTED]], sql: [lookupSql(2)] })
        expect(rec.statements).toEqual([...COMMON_STATEMENTS(ASKED.length), lookupSql(2), PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit])
        // The rows the admission was fed are the rows the reader returned: nothing in between changed them.
        expect(probe.lastAdmissionRows()).toEqual(expectAvailable(placement).rows)
        expect(reader.state()).toBe("ready")
      })

      test(`off, on, failing at prepare, failing at run, contradictory rows, an unavailable admission and undeclared columns all leave the placement answer byte-identical, unlatched${TAG}`, async () => {
        const fixture = build()
        const plain = await bindPlain(fixture)
        const { probe, reader } = await bindProbe(fixture)
        const baseline = text(expectAvailable(plain.reader.read(ASKED)))
        const variants: [string, ArmedLookup | undefined, LookupObservation["status"], string?][] = [
          ["off", undefined, "none", "not-requested"],
          ["on", arm(), "released"],
          ["prepare fails", arm({ fingerprint: { prepare: new Error("injected prepare") } }), "none", "statement-error"],
          ["run fails", arm({ fingerprint: { values: new Error("injected run") } }), "none", "statement-error"],
          ["extra row", arm({ fingerprint: { rows: rows => [...rows, ["ses_placed", "quiet-fox", 1]] } }), "none", "contradiction"],
          ["missing row", arm({ fingerprint: { rows: rows => rows.slice(1) } }), "none", "contradiction"],
          ["admission unavailable (older than native)", arm({ native: natives().map(record => (record.id === "ses_ok" ? native("ses_ok", { time: { created: 1, updated: 9999 } }) : record)) }), "none", "admission-unavailable"],
        ]
        for (const [name, armed, status, reason] of variants) {
          const { placement, lookup } = probe.read(reader, ASKED, armed)
          expect(text(placement), name).toBe(baseline)
          expect(lookup.status, name).toBe(status)
          if (reason) expect(lookup, name).toMatchObject({ reason })
          expect(reader.state(), name).toBe("ready")
        }
        // Undeclared columns are a separate fixture (R5), checked there. The reader is still the same reader after all of this:
        expect(text(probe.read(reader, ASKED).placement)).toBe(baseline)
        expect(probe.stats().prepared).toBe(probe.stats().finalized)
      })

      test(`the same snapshot: a host commit after the placement rows reaches neither the admission nor the statements, and the next read sees it${TAG}`, async () => {
        const fixture = build()
        const { probe, reader, rec } = await bindProbe(fixture)
        const asked = [...ASKED, "ses_late"]
        let committed = false
        rec.hooks.afterValues = sql => {
          if (!sql.startsWith("SELECT id, project_id") || committed) return
          committed = true // the placement rows are read; the host now changes an admitted row, a Session's placement and adds one
          fixture.write("UPDATE session_v2 SET slug = 'changed-slug', time_created = 7 WHERE id = 'ses_ok'")
          fixture.write("UPDATE session_v2 SET workspace_id = 'wrk_9' WHERE id = 'ses_new'")
          fixture.write("INSERT INTO session_v2 (id, project_id, workspace_id, directory, time_updated, slug, time_created) VALUES ('ses_late', ?, NULL, '/work/atlas', 500, 'late-owl', 9)", PROJECT)
        }
        const first = probe.read(reader, asked, arm({ native: natives(asked) }))
        expect(committed).toBe(true)
        expect(entriesOf(first.lookup)).toEqual([
          { id: "ses_ok", inputs: { slug: "brave-otter", timeCreated: 1_700_000_000_000 } }, // not 'changed-slug'
          { id: "ses_new", inputs: { slug: "calm-heron", timeCreated: 1_700_000_100_000 } }, // still admitted: its placement is judged in the snapshot
        ]) // ses_late did not exist in that snapshot: no row, not admitted, no entry
        expect(expectAvailable(first.placement).rows.map(row => row.id).sort()).toEqual(["ses_foreign", "ses_moved", "ses_new", "ses_ok", "ses_placed"])
        rec.hooks.afterValues = undefined
        // The native side still holds the old creation time of ses_ok: the snapshot now says 7, so the pair is incoherent and no slug is projected.
        const stale = probe.read(reader, asked, arm({ native: natives(asked) }))
        expect(stale.lookup).toEqual({ status: "released", entries: [{ id: "ses_ok", absent: "time-incoherent" }, { id: "ses_late", absent: "time-incoherent" }] })
        CREATED.set("ses_ok", 7); CREATED.set("ses_late", 9)
        const second = probe.read(reader, asked, arm({ native: natives(asked) }))
        expect(entriesOf(second.lookup)).toEqual([
          { id: "ses_ok", inputs: { slug: "changed-slug", timeCreated: 7 } },
          { id: "ses_late", inputs: { slug: "late-owl", timeCreated: 9 } }, // ses_new is now placed in a workspace: refused, so no entry and no read
        ])
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R2 every latch and closure case of ADR-011 is unchanged with the optional statements present", () => {
      type Flags = { descriptorsThrow: boolean; locksLost: boolean }
      type Case = Readonly<{
        name: string
        /** Faults of the first read only; a function gets the per-run flags the host overrides read, and the fixture. */
        world?: WorldFaults | ((flags: Flags, fixture: Fixture) => WorldFaults)
        host?: (flags: Flags) => Partial<PlacementHost>
        before?: (reader: PlacementReader) => void
        probeOptions?: Parameters<typeof createLookupProbe>[1]
        ids?: readonly string[]
        fixture?: () => Fixture
        /** The reader's answer, from ADR-011 itself, asserted on the read WITHOUT the optional statements. */
        expected: Readonly<{ reason: PlacementUnavailable; latched: boolean }> | "available"
        /** The refusal comes before any connection opens: nothing is opened, so the optional statements cannot even be reached. */
        opensNothing?: boolean
      }>
      const real = realPlacementHost()
      const busy = Object.assign(new Error("injected busy"), { code: "SQLITE_BUSY" })
      const dropFirst = (rows: unknown[][]) => rows.slice(1)
      const unreadableAfterClose = (flags: Flags) => ({ descriptorTargets: () => { if (flags.descriptorsThrow) throw new Error("unreadable"); return real.descriptorTargets() } })
      const lockLossAfterClose = (flags: Flags) => ({ locks: () => (flags.locksLost ? dropOwnLocks(real.locks()) : real.locks()) })
      const dropOwnLocks = (text: string) => text.split("\n").filter(line => !new RegExp(`\\s${process.pid}\\s`).test(line)).join("\n")

      const cases: readonly Case[] = [
        { name: "baseline (nothing wrong)", expected: "available" },
        // closure and cleanup (latching)
        { name: "a finalize that throws during the snapshot (migrations statement)", world: { finalizeThrow: { [PLACEMENT_SQL.migrations]: new Error("injected finalize") } }, expected: { reason: "lifecycle-failure", latched: true } },
        { name: "a finalize that throws on the placement rows statement", world: { finalizeThrow: { "@rows": new Error("injected finalize") } }, expected: { reason: "lifecycle-failure", latched: true } },
        { name: "a finalize that throws on the journal-mode statement", world: { finalizeThrow: { [PLACEMENT_SQL.journalMode]: new Error("injected finalize") } }, expected: { reason: "lifecycle-failure", latched: true } },
        { name: "a rollback that throws after a refused snapshot", world: { rows: { [PLACEMENT_SQL.migrations]: dropFirst }, valuesThrow: { [PLACEMENT_SQL.rollback]: new Error("injected rollback") } }, expected: { reason: "lifecycle-failure", latched: true } },
        { name: "a first close refused before the engine (the recovery really releases)", world: { close: "refuse-once" }, expected: { reason: "close-failed", latched: true } },
        { name: "a close that throws after the engine closed", world: { close: "throw-after-close" }, expected: { reason: "close-failed", latched: true } },
        { name: "both closes refused, the connection stays open (residue)", world: { close: "refuse-twice" }, expected: { reason: "close-residue", latched: true } },
        { name: "a recovery close that returns normally while the connection stays open", world: { close: "leak" }, expected: { reason: "close-residue", latched: true } },
        { name: "a close that reports success and does nothing", world: { close: "silent-leak" }, expected: { reason: "close-residue", latched: true } },
        { name: "an unreadable descriptor table after the close", host: unreadableAfterClose, world: flags => ({ onClose: () => { flags.descriptorsThrow = true } }), expected: { reason: "release-unverifiable", latched: true } },
        { name: "the host's lock rows lost after the close", host: lockLossAfterClose, world: flags => ({ onClose: () => { flags.locksLost = true } }), expected: { reason: "post-close-locks", latched: true } },
        { name: "a residue and a lost lock row together (the residue is reported)", host: lockLossAfterClose, world: flags => ({ close: "leak", onClose: () => { flags.locksLost = true } }), expected: { reason: "close-residue", latched: true } },
        { name: "a refused first close and an unreadable /proc after it (the unverifiable release is reported)", host: unreadableAfterClose, world: flags => ({ close: "refuse-once", onClose: () => { flags.descriptorsThrow = true } }), expected: { reason: "release-unverifiable", latched: true } },
        // engine contract (latching)
        { name: "fileControl returns a non-zero status", world: { fileControl: "nonzero" }, expected: { reason: "persist-wal", latched: true } },
        { name: "fileControl throws", world: { fileControl: "throw" }, expected: { reason: "persist-wal", latched: true } },
        { name: "the PERSIST_WAL read-back is not 1", world: { fileControl: "flag-zero" }, expected: { reason: "persist-wal", latched: true } },
        { name: "a non-negative journal_size_limit", world: { rows: { [PLACEMENT_SQL.journalSizeLimit]: () => [[100]] } }, expected: { reason: "journal-size-limit", latched: true } },
        { name: "a wrong SQLite version at owner setup", probeOptions: { engineVersion: "3.0.0" }, expected: { reason: "latched", latched: true }, opensNothing: true },
        // non-latching refusals after the open
        { name: "SQLITE_BUSY", world: { valuesThrow: { [PLACEMENT_SQL.migrations]: busy } }, expected: { reason: "busy", latched: false } },
        { name: "the open fails", world: { open: new Error("injected open") }, expected: { reason: "open-failed", latched: false } },
        { name: "a migration inventory missing an ID", world: { rows: { [PLACEMENT_SQL.migrations]: dropFirst } }, expected: { reason: "migration-inventory", latched: false } },
        { name: "a schema that is not the pinned one (time_updated TEXT)", fixture: () => build(DEFAULT_ROWS, { updated: "TEXT" }), expected: { reason: "schema", latched: false } },
        { name: "a journal mode that is not wal", world: { rows: { [PLACEMENT_SQL.journalMode]: () => [["delete"]] } }, expected: { reason: "journal-mode", latched: false } },
        { name: "a row of the wrong shape", world: { rows: { "@rows": rows => rows.map(row => [row[0], row[1], row[2], row[3], 1.5]) } }, expected: { reason: "row-shape", latched: false } },
        { name: "R-shm replaced between the proof and the close (no latch)", world: (_flags, fixture) => { let done = false; return { onClose: () => { if (!done) { done = true; fixture.replace(fixture.shm) } } } }, expected: { reason: "post-close-identity", latched: false } },
        // section 3 and gates (nothing opened)
        { name: "a file owned by another user (file identity)", host: () => ({ lstat: path => { const facts = real.lstat(path); return facts && { ...facts, uid: facts.uid + 1 } } }), expected: { reason: "file-identity", latched: false }, opensNothing: true },
        { name: "no descriptor of the database in this process", host: () => ({ descriptorTargets: () => [] }), expected: { reason: "descriptors", latched: false }, opensNothing: true },
        { name: "no lock rows", host: () => ({ locks: () => "" }), expected: { reason: "locks", latched: false }, opensNothing: true },
        { name: "an unreadable descriptor table before the open", host: () => ({ descriptorTargets: () => { throw new Error("unreadable") } }), expected: { reason: "proc-unreadable", latched: false }, opensNothing: true },
        { name: "a disposed reader", before: reader => reader.dispose(), expected: { reason: "disposed", latched: true }, opensNothing: true },
        { name: "no IDs", ids: [], expected: { reason: "invalid-ids", latched: false }, opensNothing: true },
        { name: "51 IDs", ids: Array.from({ length: 51 }, (_, index) => `ses_${index}`), expected: { reason: "invalid-ids", latched: false }, opensNothing: true },
      ]

      type Run = Readonly<{ first: ProbeRun; second: ProbeRun; state: string; opens: number; engineFailure: string | undefined }>
      type ProbeRun = Readonly<{ placement: PlacementResult; lookup: LookupObservation["status"]; child: string }>
      const normalize = (result: PlacementResult) => {
        const copy = JSON.parse(JSON.stringify(result))
        delete copy.evidence?.files // the file identities differ between the two fixtures; everything else must not
        return JSON.stringify(copy)
      }
      async function run(c: Case, withOptional: boolean): Promise<Run> {
        const fixture = c.fixture ? c.fixture() : build()
        const flags: Flags = { descriptorsThrow: false, locksLost: false }
        const { probe, reader, rec } = await bindProbe(fixture, c.host?.(flags), c.probeOptions)
        c.before?.(reader)
        const ids = c.ids ?? ASKED
        const armed = withOptional ? arm({ native: natives(ids) }) : undefined
        const one = (faults?: WorldFaults): ProbeRun => { const result = probe.read(reader, ids, armed, faults); return { placement: result.placement, lookup: result.lookup.status, child: result.child.status } }
        const first = one(typeof c.world === "function" ? c.world(flags, fixture) : c.world)
        const second = one()
        const state = reader.state()
        const out = { first, second, state, opens: rec.opens.length, engineFailure: reader.engine.failure }
        probe.releaseLeaked()
        disposeAllFixtures()
        return out
      }

      for (const c of cases) {
        test(`${c.name}: the same reason and latch state, the same state afterwards, the same next read, with or without the optional statements${TAG}`, async () => {
          const without = await run(c, false)
          const withOptional = await run(c, true)
          // ADR-011's own outcome, on the read without the optional statements.
          if (c.expected === "available") expect(without.first.placement.available).toBe(true)
          else expect(without.first.placement).toMatchObject({ available: false, reason: c.expected.reason, latched: c.expected.latched })
          // Unchanged with them present: result, state, connections opened, and the following read.
          expect(normalize(withOptional.first.placement)).toBe(normalize(without.first.placement))
          expect(normalize(withOptional.second.placement)).toBe(normalize(without.second.placement))
          expect(withOptional.state).toBe(without.state)
          expect(withOptional.opens).toBe(without.opens)
          expect(withOptional.engineFailure).toBe(without.engineFailure)
          if (c.opensNothing) expect(withOptional.opens).toBe(0)
          // What the optional read does with it: released only when placement succeeded; otherwise withheld, whatever it read.
          const available = withOptional.first.placement.available
          expect(withOptional.first.lookup === "withheld").toBe(!available)
          expect(withOptional.first.child === "withheld").toBe(!available)
          if (available) expect(withOptional.first.lookup).toBe("released")
          // And the lookup-free arm never produced any optional observation.
          expect(without.first.lookup === "withheld" || without.first.lookup === "none").toBe(true)
        })
      }

      test(`the optional statements' own finalize failing is a finalize failure of the connection: lifecycle-failure, latched, the connection closed, lookup withheld, the next read refuses without opening${TAG}`, async () => {
        for (const which of ["fingerprint", "child"] as const) {
          const fixture = build([...DEFAULT_ROWS, { id: "ses_kid", updated: 100, parent: "ses_ok", slug: "kid-slug", time: 5 }])
          const { probe, reader, rec } = await bindProbe(fixture)
          const before = { wal: descriptorsOf(fixture.wal).length, shm: descriptorsOf(fixture.shm).length }
          const ids = [...ASKED, "ses_kid"]
          const fault = { finalize: new Error("injected finalize") }
          const { placement, lookup, child } = probe.read(reader, ids, arm({ native: natives(ids), child: { id: "ses_kid", parent: "ses_ok" }, ...(which === "fingerprint" ? { fingerprint: fault } : { childFaults: fault }) }))
          expect(placement, which).toMatchObject({ available: false, reason: "lifecycle-failure", latched: true })
          expect(placement).not.toHaveProperty("rows")
          expect(lookup).toEqual({ status: "withheld", reason: "placement-unavailable" })
          expect(child).toEqual({ status: "withheld", reason: "placement-unavailable" })
          expect(probe.stats().finalized).toBe(2) // the engine did finalize both; the reader is told a finalize failed
          expect({ wal: descriptorsOf(fixture.wal).length, shm: descriptorsOf(fixture.shm).length }).toEqual(before) // and the placement connection was closed regardless
          const opens = rec.opens.length
          expect(probe.read(reader, ids, arm({ native: natives(ids) })).placement).toMatchObject({ available: false, reason: "latched", latched: true })
          expect(rec.opens.length).toBe(opens)
          disposeAllFixtures()
        }
      })

      test(`optional failures are contained and never latch; mandatory cleanup failures latch and withhold everything: the two classes, side by side${TAG}`, async () => {
        const staleNative = natives().map(record => (record.id === "ses_ok" ? native("ses_ok", { time: { created: 5, updated: 100 } }) : record))
        const optional: [string, ArmedLookup][] = [
          ["prepare fails", arm({ fingerprint: { prepare: new Error("p") } })],
          ["run fails", arm({ fingerprint: { values: new Error("v") } })],
          ["contradictory rows", arm({ fingerprint: { rows: rows => rows.slice(1) } })],
          ["admission unavailable", arm({ native: [] })],
          ["incoherent time", arm({ native: staleNative })],
          ["child statement fails", arm({ child: { id: "ses_new", parent: "ses_ok" }, childFaults: { values: new Error("v") } })],
        ]
        const fixture = build()
        const plain = await bindPlain(fixture)
        const { probe, reader } = await bindProbe(fixture)
        const baseline = text(expectAvailable(plain.reader.read(ASKED)))
        for (const [name, armed] of optional) {
          const { placement, lookup } = probe.read(reader, ASKED, armed)
          expect(text(placement), name).toBe(baseline)
          expect(placement, name).toMatchObject({ available: true })
          expect(lookup.status === "released" || lookup.status === "none", name).toBe(true)
          expect(reader.state(), name).toBe("ready")
        }
        expect(probe.stats().prepared).toBe(probe.stats().finalized)
        const mandatory: [string, WorldFaults | ArmedLookup, string][] = [
          ["the optional statement's finalize fails", arm({ fingerprint: { finalize: new Error("f") } }), "lifecycle-failure"],
          ["the close is refused", {}, "close-failed"],
          ["the connection is left open", {}, "close-residue"],
        ]
        const worlds: WorldFaults[] = [{}, { close: "refuse-once" }, { close: "leak" }]
        for (const [index, [name, armed, reason]] of mandatory.entries()) {
          const other = build()
          const second = await bindProbe(other)
          const { placement, lookup } = second.probe.read(second.reader, ASKED, index === 0 ? (armed as ArmedLookup) : arm(), worlds[index])
          expect(placement, name).toMatchObject({ available: false, reason, latched: true })
          expect(lookup, name).toEqual({ status: "withheld", reason: "placement-unavailable" })
          expect(second.reader.state(), name).toBe("latched")
          second.probe.releaseLeaked()
          disposeAllFixtures()
        }
      })

      test(`a real residue on R-wal while the optional read succeeded: close-residue, latched, withheld; closing the connection restores the descriptor count${TAG}`, async () => {
        const fixture = build()
        const { probe, reader } = await bindProbe(fixture)
        const before = descriptorsOf(fixture.wal).length
        const { placement, lookup } = probe.read(reader, ASKED, arm(), { close: "leak" })
        try {
          expect(placement).toMatchObject({ available: false, reason: "close-residue", latched: true })
          expect(lookup).toEqual({ status: "withheld", reason: "placement-unavailable" })
          expect(descriptorsOf(fixture.wal).length).toBe(before + 1) // the real descriptor the reader's release check saw
          expect(placement.evidence.release!.wal.after).toBe(placement.evidence.release!.wal.before + 1)
          expect(probe.stats().finalized).toBe(1) // the optional statement itself was finalized: the residue is the connection, not the statement
        } finally {
          expect(probe.releaseLeaked()).toBe(1)
        }
        expect(descriptorsOf(fixture.wal).length).toBe(before)
        expect(reader.state()).toBe("latched") // closing it by hand does not un-latch the owner's source
      })

      test(`a failing optional statement together with a refused close: the cleanup outcome is the one reported, and nothing is released${TAG}`, async () => {
        const fixture = build()
        const { probe, reader } = await bindProbe(fixture)
        const { placement, lookup } = probe.read(reader, ASKED, arm({ fingerprint: { values: new Error("injected run failure") } }), { close: "refuse-once" })
        expect(placement).toMatchObject({ available: false, reason: "close-failed", latched: true })
        expect(lookup).toEqual({ status: "withheld", reason: "placement-unavailable" })
      })

      test(`a refusal before the optional point (schema) means the optional statements never run${TAG}`, async () => {
        const fixture = build(DEFAULT_ROWS, { updated: "TEXT" })
        const { probe, reader, rec } = await bindProbe(fixture)
        const { placement, lookup, child } = probe.read(reader, ASKED, arm({ child: { id: "ses_ok", parent: "ses_new" } }))
        expect(placement).toMatchObject({ available: false, reason: "schema", latched: false })
        expect(lookup).toEqual({ status: "withheld", reason: "placement-unavailable" })
        expect(child).toEqual({ status: "withheld", reason: "placement-unavailable" })
        expect(probe.stats()).toEqual({ prepared: 0, finalized: 0, bound: [], sql: [] })
        expect(rec.statements.some(isOptionalStatement)).toBe(false)
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R3 rows are returned only for admitted supplied IDs; admission is the existing predicate over validated native inputs, in the transaction", () => {
      test(`only the Sessions the existing admission admits are bound or returned; refused, absent and unsupplied Sessions never are${TAG}`, async () => {
        const fixture = build()
        const { probe, reader, rec } = await bindProbe(fixture)
        const { lookup, placement } = probe.read(reader, ASKED, arm())
        expect(entriesOf(lookup).map(entry => entry.id)).toEqual([...ADMITTED])
        expect(probe.stats().bound).toEqual([[...ADMITTED]]) // ses_placed (workspace), ses_moved (directory), ses_foreign (project) and ses_gone (no row) were never asked about
        expect(rec.statements.filter(isOptionalStatement)).toEqual([lookupSql(2)])
        for (const refused of ["quiet-fox", "red-lynx", "gold-owl", "ses_placed", "ses_moved", "ses_foreign", "ses_gone"]) expect(text(lookup)).not.toContain(refused)
        // Placement itself still reports the refused rows exactly as before: the optional read decides nothing about them.
        expect(expectAvailable(placement).rows.map(row => row.id).sort()).toEqual(["ses_foreign", "ses_moved", "ses_new", "ses_ok", "ses_placed"])
      })

      test(`the verdict is the existing predicate's: a result computed by createPlacementCheck over the plain read's rows selects exactly the bound IDs${TAG}`, async () => {
        const fixture = build()
        const plain = await bindPlain(fixture)
        const { probe, reader } = await bindProbe(fixture)
        const verdict = createPlacementCheck({ reader: () => plain.reader, projectID: PROJECT, report: () => {} })(natives())
        expect(verdict.available).toBe(true)
        const { lookup } = probe.read(reader, ASKED, arm())
        expect(entriesOf(lookup).map(entry => entry.id)).toEqual(ASKED.filter(id => verdict.available && verdict.admitted.has(id)))
      })

      test(`validated native comparison inputs: an incomplete or conflicting native record, a native update time newer than the snapshot's, or other IDs make the admission unavailable, so nothing optional is read${TAG}`, async () => {
        const fixture = build()
        const { probe, reader } = await bindProbe(fixture)
        const baseline = text(expectAvailable(probe.read(reader, ASKED).placement))
        const bad: [string, readonly Record<string, unknown>[]][] = [
          ["a non-numeric update time", natives().map(record => (record.id === "ses_ok" ? native("ses_ok", { time: { created: 1, updated: "100" } }) : record))],
          ["a fractional update time", natives().map(record => (record.id === "ses_ok" ? native("ses_ok", { time: { created: 1, updated: 100.5 } }) : record))],
          ["a missing directory", natives().map(record => (record.id === "ses_ok" ? native("ses_ok", { location: {} }) : record))],
          ["a missing project", natives().map(record => (record.id === "ses_ok" ? native("ses_ok", { projectID: undefined }) : record))],
          ["two records of one Session that disagree", [...natives(), native("ses_ok", { time: { created: 1, updated: 101 } })]],
          ["an update time newer than the snapshot's row (the binding contradiction)", natives().map(record => (record.id === "ses_ok" ? native("ses_ok", { time: { created: 1, updated: 101 } }) : record))],
          ["a Session the placement read was not asked for", [...natives(), native("ses_unasked")]],
        ]
        for (const [name, records] of bad) {
          const before = probe.stats().prepared
          const { placement, lookup, child } = probe.read(reader, ASKED, arm({ native: records, child: { id: "ses_ok", parent: "ses_new" } }))
          expect(lookup, name).toEqual({ status: "none", reason: "admission-unavailable" })
          expect(child, name).toEqual({ status: "none", reason: "admission-unavailable" })
          expect(probe.stats().prepared, name).toBe(before)
          expect(text(placement), name).toBe(baseline) // the reader's own answer is untouched; refusing the whole snapshot is the consumer's decision, not an optional read's
        }
      })

      test(`a Session placed into a workspace, moved, or owned by another project between the native read and the snapshot is judged in the snapshot: refused, never read${TAG}`, async () => {
        const rows: SessionRow[] = [
          { id: "ses_a", updated: 100, slug: "a-slug", time: 1 },
          { id: "ses_b", updated: 100, workspace: "wrk_1", slug: "b-slug", time: 2 }, // placed after the native read
          { id: "ses_c", updated: 100, directory: "/elsewhere", slug: "c-slug", time: 3 }, // moved
          { id: "ses_d", updated: 100, project: "prj_other", slug: "d-slug", time: 4 },
          { id: "ses_e", updated: 900, slug: "e-slug", time: 5 }, // updated since the native read: still the same Session, newer is allowed
        ]
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        const ids = rows.map(row => row.id)
        const { lookup } = probe.read(reader, ids, arm({ native: ids.map(id => native(id)) }))
        expect(entriesOf(lookup)).toEqual([{ id: "ses_a", inputs: { slug: "a-slug", timeCreated: 1 } }, { id: "ses_e", inputs: { slug: "e-slug", timeCreated: 5 } }])
        expect(probe.stats().bound).toEqual([["ses_a", "ses_e"]])
      })

      test(`an admitted ID that is not a valid lookup ID is never bound and keeps its place with id-invalid; hostile IDs are only parameters of the placement read${TAG}`, async () => {
        const hostile = "x') OR 1=1 --"
        const rows: SessionRow[] = [{ id: "ses_a", updated: 100, slug: "a-slug", time: 1 }, { id: hostile, updated: 100, slug: "h-slug", time: 2 }, { id: "ses_nul\u0000x", updated: 100, slug: "n-slug", time: 3 }]
        const fixture = build(rows)
        const { probe, reader, rec } = await bindProbe(fixture)
        const ids = rows.map(row => row.id)
        const { lookup, placement } = probe.read(reader, ids, arm({ native: ids.map(id => native(id)) }))
        expect(entriesOf(lookup)).toEqual([{ id: "ses_a", inputs: { slug: "a-slug", timeCreated: 1 } }, { id: hostile, absent: "id-invalid" }, { id: "ses_nul\u0000x", absent: "id-invalid" }])
        expect(probe.stats().bound).toEqual([["ses_a"]])
        expect(expectAvailable(placement).rows).toHaveLength(3)
        expect(rec.statements.filter(isOptionalStatement)).toEqual([lookupSql(1)])
        expect((fixture.holder().query("SELECT count(*) FROM session_v2").values()[0]![0])).toBe(3) // nothing ran as SQL
      })

      test(`SQL boundary: one read prepares exactly the placement statements plus the optional ones, after the rows and before the journal-mode check; no other table, column or verb${TAG}`, async () => {
        const fixture = build([...DEFAULT_ROWS, { id: "ses_kid", updated: 100, parent: "ses_ok", slug: "kid-slug", time: 5 }])
        const { probe, reader, rec } = await bindProbe(fixture)
        const ids = [...ASKED, "ses_kid"]
        probe.read(reader, ids, arm({ native: natives(ids), child: { id: "ses_kid", parent: "ses_ok" } }))
        expect(rec.statements).toEqual([...COMMON_STATEMENTS(ids.length), lookupSql(3), CHILD_SQL, PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit])
        for (const sql of rec.statements) expect(isPlacementSql(sql) !== isLookupSql(sql), sql).toBe(true)
        expect(rec.statements.filter(sql => !isPlacementSql(sql))).toEqual([lookupSql(3), CHILD_SQL])
        const named = rec.statements.join("\n").match(/\b(?:FROM|JOIN)\s+([A-Za-z_][A-Za-z0-9_]*(?:\([^)]*\))?)/g)!.map(match => match.replace(/^(?:FROM|JOIN)\s+/, ""))
        expect([...new Set(named)].sort()).toEqual(["migration", "pragma_table_info('session_v2')", "session_v2"])
        expect(rec.statements.join("\n")).not.toMatch(/\b(?:credential|env_secret|account|machine|permission|message|part|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|ATTACH|wal_checkpoint)\b/i)
        expect(probe.stats().bound).toEqual([["ses_ok", "ses_new", "ses_kid"], ["ses_kid", "ses_ok"]])
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R4 the guarded child variant returns nothing for a non-child, a fork, another parent or an unadmitted ID", () => {
      const X = "ses_parent"
      const rows: SessionRow[] = [
        { id: X, updated: 100, slug: "parent-slug", time: 10 },
        { id: "ses_child", updated: 100, parent: X, slug: "child-slug", time: 11 },
        { id: "ses_child_placed", updated: 100, parent: X, workspace: "wrk_1", slug: "placed-slug", time: 12 }, // a child of X that placement refuses
        { id: "ses_child_other_project", updated: 100, parent: X, project: "prj_other", slug: "otherproj-slug", time: 13 },
        { id: "ses_other_child", updated: 100, parent: "ses_elsewhere", slug: "other-parent-slug", time: 14 }, // another parent
        { id: "ses_fork", updated: 100, parent: null, fork: "ses_source", slug: "fork-slug", time: 15 }, // a fork stores parent_id null
        { id: "ses_hybrid", updated: 100, parent: X, fork: "ses_source", slug: "hybrid-slug", time: 16 }, // the host never writes it; the fork guard still excludes it
        { id: "ses_nonchild", updated: 100, parent: null, fork: null, slug: "nonchild-slug", time: 17 },
        { id: "ses_elsewhere", updated: 100, slug: "elsewhere-slug", time: 18 },
        { id: "ses_parent_placed", updated: 100, workspace: "wrk_1", slug: "parent-placed-slug", time: 19 }, // a parent that placement refuses
        { id: "ses_kid_of_placed", updated: 100, parent: "ses_parent_placed", slug: "kid-of-placed-slug", time: 20 }, // an admitted child of it
      ]
      const ids = rows.map(row => row.id)
      const none = (id: string, over: Partial<ArmedLookup> = {}) => arm({ native: ids.map(i => native(i)), child: { id, parent: X }, ...over })

      test(`a child of the dispatching Session, admitted in the snapshot, gets its inputs; the fingerprint statement and the child statement agree and both run in this transaction${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader, rec } = await bindProbe(fixture)
        const { placement, lookup, child } = probe.read(reader, ids, none("ses_child"))
        expect(child).toEqual({ status: "released", entry: { id: "ses_child", inputs: { slug: "child-slug", timeCreated: 11 } } })
        expect(entriesOf(lookup).find(entry => entry.id === "ses_child")).toEqual({ id: "ses_child", inputs: { slug: "child-slug", timeCreated: 11 } })
        expect(probe.stats().sql.slice(-1)).toEqual([CHILD_SQL])
        expect(probe.stats().bound.slice(-1)).toEqual([["ses_child", X]])
        expect(rec.statements.filter(isOptionalStatement)).toHaveLength(2)
        const plain = await bindPlain(fixture)
        expect(text(placement)).toBe(text(expectAvailable(plain.reader.read(ids))))
      })

      test(`nothing for: another parent, a fork, a child that is also marked a fork, a Session with no parent, the parent itself, a Session that does not exist; no statement distinguishes them${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        for (const id of ["ses_other_child", "ses_fork", "ses_hybrid", "ses_nonchild", X, "ses_elsewhere"]) {
          const { child } = probe.read(reader, ids, none(id))
          expect(child, id).toEqual({ status: "released", entry: { id, absent: "no-row" } })
          expect(text(child), id).not.toMatch(/slug|-slug/)
        }
        // A child of another parent is only reachable with that parent: asking as X gets nothing, asking as its own parent gets it.
        expect(probe.read(reader, ids, arm({ native: ids.map(i => native(i)), child: { id: "ses_other_child", parent: "ses_elsewhere" } })).child)
          .toEqual({ status: "released", entry: { id: "ses_other_child", inputs: { slug: "other-parent-slug", timeCreated: 14 } } })
      })

      test(`both the child and its parent are admitted independently in this snapshot: a child of a Session placement refuses gets no statement, and neither does a refused child of an admitted parent${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        const asChild = (id: string, parent: string) => arm({ native: ids.map(i => native(i)), child: { id, parent } })
        const before = probe.stats().sql.filter(sql => sql === CHILD_SQL).length
        expect(probe.read(reader, ids, asChild("ses_kid_of_placed", "ses_parent_placed")).child).toEqual({ status: "none", reason: "parent-not-admitted" })
        expect(probe.read(reader, ids, asChild("ses_child_placed", X)).child).toEqual({ status: "none", reason: "not-admitted" })
        expect(probe.read(reader, ids, asChild("ses_child", "ses_unread")).child).toEqual({ status: "none", reason: "parent-not-admitted" }) // a parent that was not read at all
        expect(probe.stats().sql.filter(sql => sql === CHILD_SQL).length).toBe(before)
        expect(probe.read(reader, ids, asChild("ses_child", X)).child).toMatchObject({ status: "released", entry: { inputs: { slug: "child-slug" } } }) // both admitted: read
      })

      test(`the child's time_created must equal the validated native time.created of r before its slug is projected; a stale, missing or invalid native fact projects nothing${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        const withCreated = (created: unknown) => arm({ native: ids.map(i => (i === "ses_child" ? native(i, { time: { created, updated: 100 } }) : native(i))), child: { id: "ses_child", parent: X } })
        for (const [name, value, absent] of [["stale", 12, "time-incoherent"], ["text", "11", "native-time-invalid"], ["fraction", 11.5, "native-time-invalid"], ["negative", -11, "native-time-invalid"], ["missing", undefined, "native-time-invalid"]] as const) {
          const { child, lookup } = probe.read(reader, ids, withCreated(value))
          expect(child, name).toEqual({ status: "released", entry: { id: "ses_child", absent } })
          expect(entriesOf(lookup).find(entry => entry.id === "ses_child"), name).toEqual({ id: "ses_child", absent })
          expect(text([child, lookup]), name).not.toContain('"slug":"child-slug"')
        }
        expect(probe.read(reader, ids, withCreated(11)).child).toMatchObject({ status: "released", entry: { inputs: { slug: "child-slug", timeCreated: 11 } } })
      })

      test(`an unadmitted ID gets nothing and no statement: placed in a workspace, owned by another project, absent from the read, or absent from the database${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        for (const id of ["ses_child_placed", "ses_child_other_project", "ses_unread", "ses_missing"]) {
          const before = probe.stats().sql.filter(sql => sql === CHILD_SQL).length
          const { child } = probe.read(reader, ids, none(id))
          expect(child, id).toEqual({ status: "none", reason: "not-admitted" })
          expect(probe.stats().sql.filter(sql => sql === CHILD_SQL).length, id).toBe(before)
        }
        // A pair that is not valid IDs never reaches the engine either.
        for (const pair of [{ id: "", parent: X }, { id: "ses_child", parent: "" }, { id: "ses_child", parent: "a\u0000b" }, { id: "x') OR 1=1 --", parent: X }]) {
          expect(probe.read(reader, ids, arm({ native: ids.map(i => native(i)), child: pair })).child, JSON.stringify(pair)).toEqual({ status: "none", reason: "invalid-ids" })
        }
      })

      test(`the child positive needs all four columns: without parent_id or fork_session_id, or with another declared type, the child read is undeclared while the fingerprint read is unaffected${TAG}`, async () => {
        for (const table of [{ parent: null }, { fork: null }, { parent: "" }, { fork: "INTEGER" }, { parent: "INTEGER" }] as SessionTable[]) {
          const fixture = build(rows.map(row => ({ ...row, parent: table.parent === null ? undefined : row.parent, fork: table.fork === null ? undefined : row.fork })), table)
          const { probe, reader } = await bindProbe(fixture)
          const plain = await bindPlain(fixture)
          const { placement, lookup, child } = probe.read(reader, ids, none("ses_child"))
          expect(child, JSON.stringify(table)).toEqual({ status: "none", reason: "undeclared" })
          expect(lookup.status, JSON.stringify(table)).toBe("released") // slug TEXT and time_created INTEGER are still declared
          expect(probe.stats().sql.includes(CHILD_SQL)).toBe(false)
          expect(text(placement)).toBe(text(expectAvailable(plain.reader.read(ids))))
          disposeAllFixtures()
        }
      })

      test(`a child with a missing or invalid slug or time is released as that fixed absence code, never as inputs${TAG}`, async () => {
        const relaxed: SessionRow[] = [
          { id: X, updated: 100, slug: "p", time: 1 },
          { id: "kid_null", updated: 100, parent: X, slug: null, time: 2 },
          { id: "kid_empty", updated: 100, parent: X, slug: "", time: 2 },
          { id: "kid_neg", updated: 100, parent: X, slug: "s", time: -1 },
          { id: "kid_time_null", updated: 100, parent: X, slug: "s", time: null },
        ]
        const fixture = build(relaxed, { strict: false })
        const { probe, reader } = await bindProbe(fixture)
        const relaxedIds = relaxed.map(row => row.id)
        const expected: Record<string, string> = { kid_null: "slug-null", kid_empty: "slug-invalid", kid_neg: "time-invalid", kid_time_null: "time-null" }
        for (const [id, absent] of Object.entries(expected)) {
          expect(probe.read(reader, relaxedIds, arm({ native: relaxedIds.map(i => native(i)), child: { id, parent: X } })).child, id).toEqual({ status: "released", entry: { id, absent: absent as never } })
        }
      })

      test(`the child statement failing (prepare, run, two rows) is contained: nothing latches, placement is unchanged, and the finalize accounting still balances${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        const plain = await bindPlain(fixture)
        const baseline = text(expectAvailable(plain.reader.read(ids)))
        const variants: [string, ArmedLookup["childFaults"], unknown][] = [
          ["prepare fails", { prepare: new Error("p") }, { status: "none", reason: "statement-error" }],
          ["run fails", { values: new Error("v") }, { status: "none", reason: "statement-error" }],
          ["two rows", { rows: rows2 => [...rows2, ...rows2] }, { status: "none", reason: "contradiction", contradiction: "duplicate-row" }],
          ["a malformed row", { rows: () => [["only-one"]] }, { status: "none", reason: "contradiction", contradiction: "row-shape" }],
        ]
        for (const [name, childFaults, expected] of variants) {
          const { placement, child } = probe.read(reader, ids, none("ses_child", { ...(childFaults && { childFaults }) }))
          expect(child, name).toEqual(expected as never)
          expect(text(placement), name).toBe(baseline)
          expect(reader.state(), name).toBe("ready")
        }
        expect(probe.stats().prepared).toBe(probe.stats().finalized)
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R5 a missing or different column declaration gives no fingerprint and placement is unaffected", () => {
      test(`slug or time_created absent, undeclared or declared with another type: no statement is prepared, nothing is released, the placement answer is byte-identical${TAG}`, async () => {
        const tables: [string, SessionTable][] = [
          ["slug absent", { slug: null }], ["time_created absent", { time: null }], ["both absent", { slug: null, time: null }],
          ["slug without a declared type", { slug: "" }], ["time_created without a declared type", { time: "" }],
          ["slug INTEGER", { slug: "INTEGER" }], ["slug BLOB", { slug: "BLOB" }], ["time_created TEXT", { time: "TEXT" }], ["time_created REAL", { time: "REAL" }], ["time_created NUMERIC", { time: "NUMERIC" }],
        ]
        for (const [name, table] of tables) {
          const fixture = build(DEFAULT_ROWS, { ...table, strict: false })
          const plain = await bindPlain(fixture)
          const { probe, reader } = await bindProbe(fixture)
          const baseline = expectAvailable(plain.reader.read(ASKED))
          const { placement, lookup, child } = probe.read(reader, ASKED, arm({ child: { id: "ses_new", parent: "ses_ok" } }))
          expect(lookup, name).toEqual({ status: "none", reason: "undeclared" })
          expect(child, name).toEqual({ status: "none", reason: "undeclared" })
          expectPlacementUnchanged(placement, baseline)
          expect(probe.stats(), name).toEqual({ prepared: 0, finalized: 0, bound: [], sql: [] })
          expect(reader.state(), name).toBe("ready")
          expectPlacementUnchanged(probe.read(reader, ASKED).placement, baseline) // and the next, optional-free read is untouched
          disposeAllFixtures()
        }
      })

      test(`lower-case declarations are the same declarations (SQLite reports what the DDL says; the reader's own schema check is case-insensitive)${TAG}`, async () => {
        const fixture = build(DEFAULT_ROWS, { slug: "text", time: "integer" })
        const { probe, reader } = await bindProbe(fixture)
        expect(entriesOf(probe.read(reader, ASKED, arm()).lookup)).toHaveLength(2)
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R6 no slug or time in evidence, errors or logs", () => {
      test(`nothing the optional read sees appears in a placement answer, in any observation that is not a released entry, in a reported reason or in a console call${TAG}`, async () => {
        const fixture = build([...DEFAULT_ROWS, { id: "ses_kid", updated: 100, parent: "ses_ok", slug: "kid-slug", time: 5 }])
        const { probe, reader } = await bindProbe(fixture)
        const spies = consoleMethods.map(method => spyOn(console, method).mockImplementation(() => {}))
        const ids = [...ASKED, "ses_kid"]
        const leaky = new Error(`${fixture.R} brave-otter 1700000000000 secret-token ${fixture.base}`)
        const reads = [
          probe.read(reader, ids, arm({ native: natives(ids), child: { id: "ses_kid", parent: "ses_ok" } })),
          probe.read(reader, ids, arm({ native: natives(ids), fingerprint: { prepare: leaky } })),
          probe.read(reader, ids, arm({ native: natives(ids), fingerprint: { values: leaky }, childFaults: { values: leaky }, child: { id: "ses_kid", parent: "ses_ok" } })),
          probe.read(reader, ids, arm({ native: natives(ids), fingerprint: { rows: rows => [...rows, ["ses_placed", "quiet-fox", 1_700_000_200_000]] } })),
          probe.read(reader, ids, arm({ native: natives(ids), fingerprint: { finalize: leaky } })), // latches: the rest of this test reads a latched source
          probe.read(reader, ids, arm({ native: natives(ids) })),
        ]
        const sensitive = [...SENSITIVE, "kid-slug", "secret-token", fixture.base, fixture.R]
        try {
          for (const { placement, lookup, child } of reads) {
            for (const value of sensitive) expect(text(placement), value).not.toContain(value) // evidence, reasons, rows
            if (lookup.status !== "released") for (const value of sensitive) expect(text(lookup), value).not.toContain(value)
            if (child.status !== "released") for (const value of sensitive) expect(text(child), value).not.toContain(value)
          }
          expect(reads[0]!.lookup.status).toBe("released")
          for (const spy of spies) expect(spy).not.toHaveBeenCalled()
        } finally {
          for (const spy of spies) spy.mockRestore()
        }
      })

      test(`the existing admission's own reports carry fixed reason codes only, never a value of the snapshot${TAG}`, async () => {
        const fixture = build()
        const { probe, reader } = await bindProbe(fixture)
        // Same predicate, same inputs, observed directly: its report channel is the only place it could name anything.
        const reports: string[] = []
        const stub: PlacementReader = { engine: {}, read: ids => probe.read(reader, ids).placement, dispose: () => {}, state: () => "ready" }
        createPlacementCheck({ reader: () => stub, projectID: PROJECT, report: message => reports.push(message) })(natives().map(record => (record.id === "ses_ok" ? native("ses_ok", { time: { created: 1, updated: 9999 } }) : record)))
        expect(reports).toEqual(["Dashboard placement admission unavailable (older-than-native)"])
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R7 the five-column legacy fixture gives no fingerprint and placement is unchanged", () => {
      test(`the existing fixture's session_v2 (id, project_id, workspace_id, directory, time_updated only): undeclared, nothing prepared, byte-identical placement, ready${TAG}`, async () => {
        const fixture = createFixture() // not rebuilt: exactly what ADR-011's K cases read
        const plain = await bindPlain(fixture)
        const { probe, reader, rec } = await bindProbe(fixture)
        const baseline = expectAvailable(plain.reader.read(ASKED))
        const { placement, lookup, child } = probe.read(reader, ASKED, arm({ child: { id: "ses_new", parent: "ses_ok" } }))
        expect(lookup).toEqual({ status: "none", reason: "undeclared" })
        expect(child).toEqual({ status: "none", reason: "undeclared" })
        expectPlacementUnchanged(placement, baseline)
        expect(probe.stats()).toEqual({ prepared: 0, finalized: 0, bound: [], sql: [] })
        expect(rec.statements).toEqual([...COMMON_STATEMENTS(ASKED.length), PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit]) // exactly the placement read, nothing added
        expect(reader.state()).toBe("ready")
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("values on a real engine (declared TEXT / INTEGER; the missing-value rows need nullable columns)", () => {
      test(`each missing or invalid column value gives its fixed code; the placement answer is unchanged by every one${TAG}`, async () => {
        const rows: [string, SessionRow, LookupEntry | "inputs"][] = [
          ["v_ok", { id: "v_ok", slug: "a", time: 0 }, "inputs"],
          ["v_slug256", { id: "v_slug256", slug: "s".repeat(256), time: 1 }, "inputs"],
          ["v_slug257", { id: "v_slug257", slug: "s".repeat(257), time: 1 }, { id: "v_slug257", absent: "slug-invalid" }],
          ["v_astral128", { id: "v_astral128", slug: "😀".repeat(128), time: 1 }, "inputs"],
          ["v_astral129", { id: "v_astral129", slug: "😀".repeat(129), time: 1 }, { id: "v_astral129", absent: "slug-invalid" }],
          ["v_slug_empty", { id: "v_slug_empty", slug: "", time: 1 }, { id: "v_slug_empty", absent: "slug-invalid" }],
          ["v_slug_nul", { id: "v_slug_nul", slug: { sql: "'a' || char(0) || 'b'" }, time: 1 }, { id: "v_slug_nul", absent: "slug-invalid" }],
          ["v_slug_null", { id: "v_slug_null", slug: null, time: 1 }, { id: "v_slug_null", absent: "slug-null" }],
          ["v_slug_blob", { id: "v_slug_blob", slug: new Uint8Array([97, 98]), time: 1 }, { id: "v_slug_blob", absent: "slug-invalid" }],
          ["v_time_null", { id: "v_time_null", slug: "a", time: null }, { id: "v_time_null", absent: "time-null" }],
          ["v_time_neg", { id: "v_time_neg", slug: "a", time: -1 }, { id: "v_time_neg", absent: "time-invalid" }],
          ["v_time_real", { id: "v_time_real", slug: "a", time: { sql: "1.5" } }, { id: "v_time_real", absent: "time-invalid" }],
          ["v_time_text", { id: "v_time_text", slug: "a", time: "abc" }, { id: "v_time_text", absent: "time-invalid" }],
          ["v_time_blob", { id: "v_time_blob", slug: "a", time: new Uint8Array([1]) }, { id: "v_time_blob", absent: "time-invalid" }],
          ["v_time_max_safe", { id: "v_time_max_safe", slug: "a", time: { sql: "9007199254740991" } }, "inputs"],
          ["v_time_2p53", { id: "v_time_2p53", slug: "a", time: { sql: "9007199254740992" } }, { id: "v_time_2p53", absent: "time-invalid" }],
          ["v_time_2p53p1", { id: "v_time_2p53p1", slug: "a", time: { sql: "9007199254740993" } }, { id: "v_time_2p53p1", absent: "time-invalid" }],
          ["v_time_int64max", { id: "v_time_int64max", slug: "a", time: { sql: "9223372036854775807" } }, { id: "v_time_int64max", absent: "time-invalid" }],
          ["v_both_null_neg", { id: "v_both_null_neg", slug: null, time: -1 }, { id: "v_both_null_neg", absent: "time-invalid" }],
          ["v_both_empty_null", { id: "v_both_empty_null", slug: "", time: null }, { id: "v_both_empty_null", absent: "time-null" }],
          ["v_hostile_slug", { id: "v_hostile_slug", slug: "x'; DROP TABLE session_v2;--", time: 3 }, "inputs"],
          // Affinity at work: TEXT keeps an integer as text, INTEGER converts numeric text and an exactly integral real. Both inputs are then valid.
          ["v_slug_int", { id: "v_slug_int", slug: { sql: "5" }, time: 1 }, { id: "v_slug_int", inputs: { slug: "5", timeCreated: 1 } }],
          ["v_time_numeric_text", { id: "v_time_numeric_text", slug: "a", time: "17" }, { id: "v_time_numeric_text", inputs: { slug: "a", timeCreated: 17 } }],
          ["v_time_integral_real", { id: "v_time_integral_real", slug: "a", time: { sql: "2.0" } }, { id: "v_time_integral_real", inputs: { slug: "a", timeCreated: 2 } }],
        ]
        const ids = rows.map(([id]) => id)
        const fixture = build(rows.map(([, seed]) => ({ ...seed, updated: 100 })), { strict: false })
        const plain = await bindPlain(fixture)
        const { probe, reader } = await bindProbe(fixture)
        const asked = [...ids, "v_no_row"]
        const baseline = text(expectAvailable(plain.reader.read(asked)))
        const { placement, lookup } = probe.read(reader, asked, arm({ native: asked.map(id => native(id)) }))
        expect(text(placement)).toBe(baseline)
        const byId = new Map(entriesOf(lookup).map(entry => [entry.id, entry]))
        for (const [id, seed, expected] of rows) {
          if (expected !== "inputs") expect(byId.get(id), `${id} ${JSON.stringify(seed)}`).toEqual(expected)
          else {
            const entry = byId.get(id)!
            expect("inputs" in entry, id).toBe(true)
            if (id === "v_ok") expect(entry).toEqual({ id, inputs: { slug: "a", timeCreated: 0 } })
            if (id === "v_time_max_safe") expect(entry).toEqual({ id, inputs: { slug: "a", timeCreated: Number.MAX_SAFE_INTEGER } })
            if (id === "v_hostile_slug") expect(entry).toEqual({ id, inputs: { slug: "x'; DROP TABLE session_v2;--", timeCreated: 3 } }) // slug text is data, never interpreted
            if (id === "v_slug256") expect((entry as { inputs: { slug: string } }).inputs.slug).toHaveLength(256)
          }
        }
        expect(byId.has("v_no_row")).toBe(false) // asked, supplied, no row: not admitted, so no entry at all
        expect((fixture.holder().query("SELECT count(*) FROM session_v2").values()[0]![0])).toBe(ids.length) // the hostile slug never ran as SQL
      })

      test(`the strict (NOT NULL) pinned table cannot hold a missing value at all: a NULL slug or time_created is refused by the engine before any reader sees it${TAG}`, async () => {
        expect(() => build([{ id: "ses_a", updated: 100, slug: null, time: 1 }])).toThrow()
        disposeAllFixtures()
        expect(() => build([{ id: "ses_a", updated: 100, slug: "a", time: null }])).toThrow()
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("effects on the host's files", () => {
      test(`across 15 reads with the optional statements: no byte of R or R-wal changes, no file appears, lock rows and R-wal / R-shm descriptors are identical${TAG}`, async () => {
        const fixture = build([...DEFAULT_ROWS, { id: "ses_kid", updated: 100, parent: "ses_ok", slug: "kid-slug", time: 5 }])
        const { probe, reader } = await bindProbe(fixture)
        const ids = [...ASKED, "ses_kid"]
        const armed = () => arm({ native: natives(ids), child: { id: "ses_kid", parent: "ses_ok" } })
        probe.read(reader, ids, armed()) // the first read may leave one deferred read-only descriptor of R; the baseline is taken after it
        const paths = [fixture.R, fixture.wal]
        const before = {
          hashes: hashFiles(paths), states: paths.map(fileState), files: fixture.files(),
          locks: { main: ownLocks(fixture.R), shm: ownLocks(fixture.shm), wal: ownLocks(fixture.wal) },
          fds: { main: descriptorsOf(fixture.R), wal: descriptorsOf(fixture.wal), shm: descriptorsOf(fixture.shm) },
        }
        expect(before.locks.main).toEqual(["POSIX READ 1073741826-1073742335"])
        for (let read = 0; read < 15; read++) {
          const { lookup, child } = probe.read(reader, ids, armed())
          expect([lookup.status, child.status]).toEqual(["released", "released"])
        }
        expect(hashFiles(paths)).toEqual(before.hashes)
        expect(paths.map(fileState)).toEqual(before.states)
        expect(fixture.files()).toEqual(before.files)
        expect({ main: ownLocks(fixture.R), shm: ownLocks(fixture.shm), wal: ownLocks(fixture.wal) }).toEqual(before.locks)
        expect({ main: descriptorsOf(fixture.R), wal: descriptorsOf(fixture.wal), shm: descriptorsOf(fixture.shm) }).toEqual(before.fds)
        expect(probe.stats()).toMatchObject({ prepared: 32, finalized: 32 })
      })
    })
  })
}

describe("F2 optional statements fixture gate (always runs)", () => {
  test(`gate: ${gate.summary}`, () => {
    expect(["evidence", "rehearsal", "off"]).toContain(gate.mode)
    expect(HOST_PROFILES.map(profile => profile.version)).toEqual([...HOST_VERSIONS]) // both profiles are the ones the real-engine cases run for
  })

  test(`the reader, its profile table and the consumer the probe drives are the pinned candidate's (consumer: ${gate.consumerIsCandidate}); anything else makes every real-engine case a non-evidence skip`, () => {
    if (gate.mode === "evidence") expect(gate.readerIsCandidate).toBe(true)
    else expect(gate.pinnedEngine && gate.readerIsCandidate && gate.filesystem === "device agrees" && process.platform === "linux").toBe(false)
    expect(suite === describe.skip).toBe(gate.mode === "off" || (gate.mode === "evidence" && !gate.consumerIsCandidate))
  })
})
