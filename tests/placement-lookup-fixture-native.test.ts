// F2 groundwork (Action e3d57090). Contract: ARS-024 at 58b3f0b section 8 "F2 production lookup interface" (rules 1-8, T7, V28 and its F2 conformance list), which settles
// the disagreement between ADR-014 rule 3.1 and section 6 at 79c8f60 and follows ad0f76b; ADR-014 R1-R8 (a136c15, unchanged at 79c8f60) stay in force. Earlier corrections kept:
// 13a45bcb (validated native comparison inputs; the ACTUAL existing admission predicate inside the same transaction before any optional access; parent AND child admitted
// independently), b1750ffb / 1cf29c30 (the native `time.created` is BOUND IN THE SQL PREDICATE, so no slug is projected before coherence) and ad0f76b (a reported-child read
// issues no ordinary statement). FIXTURE ONLY: no production capability, capture or route, no native database, no live host, profile or credential. The optional statements
// are added by a test-only wrapper around the real reader's SQLite seam (`tests/helpers/placement-lookup-probe.ts`); `src/` is unchanged, so the reader's own allowlist
// still refuses them and a test pins that. Admission is `createPlacementCheck` itself, driven inside the transaction with a stub reader that serves the snapshot's own rows
// (production would share one pure function); no admission rule is re-implemented. R8 compares that in-snapshot decision with the existing after-close decision on every
// fixture of this file.
//
// RESULT MODEL (section 8): per ID a lookup is `slug`, or the private `mismatch` (stored creation time non-null and DIFFERENT from the native one), or ABSENCE, which has no entry.
// Absence covers a NULL stored time, no row, an invalid slug (including a lone surrogate), an invalid ID or native time, a requested-but-absent Session and an unread one:
// production does not tell them apart (rule 8), so neither do the entries. Only this probe's raw engine rows and bound calls can, and the tests assert them.
//
// EVIDENCE CLASS: "fixture", under the SAME gate as ADR-011's K1-K12 (`evaluateGate`): evidence only on Bun 1.4.4 / SQLite 3.53.4, Linux, a filesystem where
// /proc/locks and stat agree on the device, with the pinned candidate reader. Elsewhere the real-engine cases skip (or, with LOOM_ADR011_K_REHEARSAL=1, run as a
// REHEARSAL whose titles say "NOT EVIDENCE"). The pure cases always run. Every real-engine case runs once per host profile (2.5.1 and 2.6.1). Nothing here
// satisfies a native, W3 or W3.8 item. The table is built with ARS-023 H2's declarations (`slug TEXT NOT NULL`, `time_created INTEGER NOT NULL`, `parent_id TEXT`,
// `fork_session_id TEXT`); the real DDL's column order and any other constraint are not in the repository and are not reproduced.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { createPlacementCheck } from "../src/dashboard-placement.js"
import { HOST_PROFILES } from "../src/host-version.js"
import { isPlacementSql, PLACEMENT_SQL, placementRowsSql, realPlacementHost, type PlacementHost, type PlacementReader, type PlacementResult, type PlacementUnavailable } from "../src/placement-reader.js"
import {
  CHILD_DECLARATIONS, CHILD_SQL, createLookupProbe, DEFAULT_ROWS, declares, disposeAllProbes, FINGERPRINT_DECLARATIONS, interpretChild, interpretLookup, isLookupSql, LOOKUP_MAX_IDS,
  LOOKUP_SLUG_MAX_UNITS, LOOKUP_SQL, planLookup, rebuildSessions, sameAdmission, validLookupId, validSlug, validTimeCreated,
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
  test("the optional statements are exactly the two fixed texts of ARS-024 section 8 rule 1: the native creation time is a bound predicate, the child shape binds the parent's time and the explicit fork filter; nothing else is accepted as them and the reader's allowlist refuses both", () => {
    expect(LOOKUP_SQL).toBe("SELECT CASE WHEN time_created = ?2 THEN slug END, time_created IS NOT NULL AND time_created <> ?2 FROM session_v2 WHERE id = ?1")
    expect(CHILD_SQL).toBe("SELECT CASE WHEN c.time_created = ?2 THEN c.slug END, c.time_created IS NOT NULL AND c.time_created <> ?2 FROM session_v2 c WHERE c.id = ?1 AND c.parent_id = ?3 AND c.fork_session_id IS NULL AND EXISTS (SELECT 1 FROM session_v2 p WHERE p.id = ?3 AND p.time_created = ?4)")
    for (const sql of [LOOKUP_SQL, CHILD_SQL]) {
      expect(isLookupSql(sql)).toBe(true)
      expect(isPlacementSql(sql)).toBe(false)
      expect(sql).toMatch(/CASE WHEN (?:c\.)?time_created = \?2 THEN (?:c\.)?slug END/) // a slug is selected only under the bound creation time
      expect(sql).not.toMatch(/\bp\.slug\b/) // the parent's slug is never projected
    }
    expect(LOOKUP_MAX_IDS).toBe(50)
    for (const variant of [
      "SELECT slug FROM session_v2 WHERE id = ? AND time_created = ?", // the ad0f76b / ADR-014 3.1 shape: no mismatch signal
      "SELECT time_created = ?, CASE WHEN time_created = ? THEN slug END FROM session_v2 WHERE id = ?", // the 79c8f60 section 6 shape, superseded
      "SELECT slug, time_created FROM session_v2 WHERE id = ?1", // an unguarded projection
      "SELECT CASE WHEN time_created = ?2 THEN slug END FROM session_v2 WHERE id = ?1",
      LOOKUP_SQL.replace("THEN slug END", "THEN slug ELSE slug END"),
      LOOKUP_SQL.replace("<>", "="),
      LOOKUP_SQL.replace("IS NOT NULL AND ", ""), // a NULL stored time must not be a mismatch
      LOOKUP_SQL + ";",
      LOOKUP_SQL + " ",
      LOOKUP_SQL.toLowerCase(),
      CHILD_SQL.replace(" AND c.fork_session_id IS NULL", ""),
      CHILD_SQL.replace("p.time_created = ?4", "p.id = ?3"), // the parent's creation time not bound
      CHILD_SQL.replace("EXISTS (SELECT 1", "EXISTS (SELECT p.slug"),
      CHILD_SQL.replace("c.parent_id = ?3", "c.parent_id IS NOT NULL"),
      CHILD_SQL.replace(" AND EXISTS (SELECT 1 FROM session_v2 p WHERE p.id = ?3 AND p.time_created = ?4)", ""),
    ]) expect(isLookupSql(variant), variant).toBe(false)
  })

  test("value validity at the boundaries (ADR-014 a136c15 section 1: id is a `uid`, slug 1-256 units without U+0000, time a safe non-negative integer)", () => {
    expect(LOOKUP_SLUG_MAX_UNITS).toBe(256)
    const ids: [unknown, boolean][] = [["a", true], ["ses_0123456789", true], ["a".repeat(120), true], ["a".repeat(121), false], ["", false], ["a\u0000b", false], ["_a", false], ["a b", false], ["x') OR 1=1 --", false], [1, false], [null, false], [new Uint8Array(1), false]]
    for (const [value, ok] of ids) expect(validLookupId(value), String(value)).toBe(ok)
    const slugs: [unknown, boolean][] = [["a", true], ["s".repeat(256), true], ["s".repeat(257), false], ["", false], ["\u0000", false], ["a\u0000b", false], ["😀".repeat(128), true], ["😀".repeat(129), false], [5, false], [1.5, false], [null, false], [new Uint8Array([97]), false], [" ", true], ["\ud800", false], ["a\udc00b", false], ["\udbff\ud800", false], ["\ud83d\ude00", true], ["x\ud83d", false]]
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

  const created = (entries: Record<string, unknown>) => new Map(Object.entries(entries))
  const rowsOf = (entries: Record<string, readonly unknown[]>) => new Map(Object.entries(entries))
  const entriesOf = (observation: LookupObservation | ReturnType<typeof interpretChild>): readonly LookupEntry[] => {
    if (observation.status !== "released") throw new Error(`expected a released lookup, got ${JSON.stringify(observation)}`)
    return observation.entries
  }

  test("narrow input: the admitted IDs only, de-duplicated in order; an invalid ID, or an ID whose native creation time is not a valid creation time, is absent and never bound", () => {
    const times = created({ b: 2, a: 1, c: 3, bad: "7", neg: -1, frac: 1.5, unsafe: Number.MAX_SAFE_INTEGER + 1, zero: 0 })
    expect(planLookup(["b", "a", "b", "c"], times)).toEqual([{ id: "b", created: 2 }, { id: "a", created: 1 }, { id: "c", created: 3 }])
    expect(planLookup(["a", "a\u0000", "x".repeat(121), "_x"], times)).toEqual([{ id: "a", created: 1 }])
    expect(planLookup(["bad", "neg", "frac", "unsafe", "missing", "zero"], times)).toEqual([{ id: "zero", created: 0 }])
    expect(planLookup([], times)).toEqual([])
  })

  test("a row is judged by two columns only: a mismatch flag of 1 is the private mismatch (and carries no slug); a flag of 0 is a slug if valid, else absence; no row is absence", () => {
    const ids = ["ok", "gone", "mismatch", "null_time", "slug_null", "slug_empty", "slug_long", "slug_nul", "slug_lone", "astral", "zero"]
    const plan = planLookup(ids, created(Object.fromEntries(ids.map(id => [id, 5]))))
    const observation = interpretLookup(plan, rowsOf({
      ok: [["calm-heron", 0]], gone: [], mismatch: [[null, 1]], null_time: [[null, 0]], slug_null: [[null, 0]], slug_empty: [["", 0]], slug_long: [["s".repeat(257), 0]],
      slug_nul: [["a\u0000b", 0]], slug_lone: [["a\ud800b", 0]], astral: [["\ud83d\ude00".repeat(128), 0]], zero: [["a", 0]],
    }))
    expect(entriesOf(observation)).toEqual([
      { id: "ok", state: "slug", slug: "calm-heron" },
      { id: "mismatch", state: "mismatch" },
      { id: "astral", state: "slug", slug: "\ud83d\ude00".repeat(128) },
      { id: "zero", state: "slug", slug: "a" },
    ])
    // An ID with no execution recorded is absent too (its statement returned nothing).
    expect(entriesOf(interpretLookup(planLookup(["ok"], created({ ok: 5 })), new Map()))).toEqual([])
  })

  test("no creation time and no mismatching slug is ever an output: a result carries the slug or the bare mismatch state, and a row that projects a slug WITH a mismatch is a contradiction", () => {
    const secret = "slug-that-must-not-be-projected"
    const plan = planLookup(["a"], created({ a: 7 }))
    expect(JSON.stringify(entriesOf(interpretLookup(plan, rowsOf({ a: [[null, 1]] }))))).toBe('[{"id":"a","state":"mismatch"}]')
    expect(interpretLookup(plan, rowsOf({ a: [[secret, 1]] }))).toEqual({ status: "none", reason: "contradiction", contradiction: "row-shape" })
    expect(interpretChild("a", [[secret, 1]])).toEqual({ status: "none", reason: "contradiction", contradiction: "row-shape" })
    expect(JSON.stringify(interpretLookup(plan, rowsOf({ a: [[secret, 1]] })))).not.toContain(secret)
  })

  test("a contradiction makes every result of the read absent: a repeated row (the ID is a primary key), a row of another shape, a non-array row, or a flag that is not 0 or 1", () => {
    const plan = planLookup(["a", "b"], created({ a: 1, b: 2 }))
    const cases: [string, Record<string, readonly unknown[]>, string][] = [
      ["a repeated row, identical", { a: [["s", 0], ["s", 0]], b: [["t", 0]] }, "duplicate-row"],
      ["a repeated row, different values", { a: [["s", 0], [null, 1]], b: [["t", 0]] }, "duplicate-row"],
      ["an empty row", { a: [[]], b: [["t", 0]] }, "row-shape"],
      ["a one-column row (the superseded shape)", { a: [["s"]], b: [["t", 0]] }, "row-shape"],
      ["a three-column row", { a: [["s", 0, 1]], b: [["t", 0]] }, "row-shape"],
      ["a non-array row", { a: [{ slug: "s" }], b: [["t", 0]] }, "row-shape"],
      ["a flag of 2", { a: [["s", 2]], b: [["t", 0]] }, "row-shape"],
      ["a flag of null", { a: [["s", null]], b: [["t", 0]] }, "row-shape"],
      ["a flag of true", { a: [["s", true]], b: [["t", 0]] }, "row-shape"],
      ["the second ID's row is bad", { a: [["s", 0]], b: [["t", "x"]] }, "row-shape"],
    ]
    for (const [name, rows, code] of cases) expect(interpretLookup(plan, rowsOf(rows)), name).toEqual({ status: "none", reason: "contradiction", contradiction: code as never })
  })

  test("the child statement returns at most one row: none is absence (a non-child, a fork, another parent, a parent whose time differs), a mismatch is the private state, two rows is a contradiction", () => {
    expect(interpretChild("c", [])).toEqual({ status: "released", entries: [] })
    expect(interpretChild("c", [["s", 0]])).toEqual({ status: "released", entries: [{ id: "c", state: "slug", slug: "s" }] })
    expect(interpretChild("c", [[null, 1]])).toEqual({ status: "released", entries: [{ id: "c", state: "mismatch" }] })
    expect(interpretChild("c", [[null, 0]])).toEqual({ status: "released", entries: [] })
    expect(interpretChild("c", [["", 0]])).toEqual({ status: "released", entries: [] }) // an invalid slug is absence
    expect(interpretChild("c", [["s", 0], ["s", 0]])).toEqual({ status: "none", reason: "contradiction", contradiction: "duplicate-row" })
    expect(interpretChild("c", [["s"]])).toEqual({ status: "none", reason: "contradiction", contradiction: "row-shape" })
    expect(interpretChild("c", [[]])).toEqual({ status: "none", reason: "contradiction", contradiction: "row-shape" })
  })

  test("R8 reconciliation: both decisions must admit exactly the same IDs; one unavailable and the other not, or any difference, is a disagreement; two unavailable agree", () => {
    const set = (...ids: string[]) => new Set(ids)
    expect(sameAdmission(set("a", "b"), set("b", "a"))).toBe(true)
    expect(sameAdmission(set(), set())).toBe(true)
    expect(sameAdmission(undefined, undefined)).toBe(true)
    for (const [left, right] of [[set("a"), set("a", "b")], [set("a", "b"), set("a")], [set("a"), set("b")], [set("a"), undefined], [undefined, set("a")], [set(), undefined]] as const) {
      expect(sameAdmission(left, right), `${[...(left ?? [])]} vs ${[...(right ?? [])]}`).toBe(false)
    }
  })

  test("observations carry the IDs the caller supplied and a slug or the bare mismatch state, never an invalid value", () => {
    const secret = "slug-with-secret-material"
    const observation = interpretLookup(planLookup(["a", "b", "c"], created({ a: 1, b: 1, c: "x" })), rowsOf({ a: [[secret.repeat(20), 0]], b: [[null, 1]] }))
    expect(JSON.stringify(observation)).not.toContain(secret)
    expect(entriesOf(observation)).toEqual([{ id: "b", state: "mismatch" }])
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
/** The two decisions' admitted IDs, sorted: the predicate's set order is not a contract. */
const sortedAdmission = (probe: LookupProbe) => { const { inSnapshot, afterClose } = probe.lastAdmitted(); return { inSnapshot: inSnapshot && [...inSnapshot].sort(), afterClose: afterClose && [...afterClose].sort() } }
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
            { id: "ses_ok", state: "slug", slug: "brave-otter" },
            { id: "ses_new", state: "slug", slug: "calm-heron" },
          ],
        })
        expect(child).toEqual({ status: "none", reason: "not-requested" })
        expectPlacementUnchanged(placement, baseline)
        expect(Object.keys(expectAvailable(placement).evidence).sort()).toEqual(Object.keys(baseline.evidence).sort()) // no new evidence property
        expect(placement).toMatchObject({ available: true, evidence: { sqliteVersion: PIN.sqlite, persistWal: { setStatus: 0, queryStatus: 0, flag: 1 }, journalSizeLimit: -1 } })
        // One prepared statement, run once per admitted ID, each time bound with that ID's own native creation time.
        expect(probe.stats()).toEqual({ prepared: 1, finalized: 1, bound: [["ses_ok", 1_700_000_000_000], ["ses_new", 1_700_000_100_000]], sql: [LOOKUP_SQL] })
        expect(probe.engineRows()).toEqual([[["brave-otter", 0]], [["calm-heron", 0]]]) // the engine projected the slug and the mismatch flag only; the creation time never left SQL
        expect(rec.statements).toEqual([...COMMON_STATEMENTS(ASKED.length), LOOKUP_SQL, PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit])
        expect(sortedAdmission(probe)).toEqual({ inSnapshot: [...ADMITTED].sort(), afterClose: [...ADMITTED].sort() }) // R8 on the baseline fixture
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
          ["extra row", arm({ fingerprint: { rows: rows => [...rows, ["quiet-fox"]] } }), "none", "contradiction"],
          ["malformed row", arm({ fingerprint: { rows: () => [["a", "b"]] } }), "none", "contradiction"],
          ["no row at all (every predicate selects nothing)", arm({ fingerprint: { rows: () => [] } }), "released"],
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
          { id: "ses_ok", state: "slug", slug: "brave-otter" }, // not 'changed-slug'
          { id: "ses_new", state: "slug", slug: "calm-heron" }, // still admitted: its placement is judged in the snapshot
        ]) // ses_late did not exist in that snapshot: no row, not admitted, no entry
        expect(expectAvailable(first.placement).rows.map(row => row.id).sort()).toEqual(["ses_foreign", "ses_moved", "ses_new", "ses_ok", "ses_placed"])
        rec.hooks.afterValues = undefined
        // The native side still holds the old creation time of ses_ok and a default one for ses_late: the snapshot now says 7 and 9, so the CASE yields no slug and the
        // mismatch flag is set: the private `mismatch` result, and no slug out of SQL.
        const stale = probe.read(reader, asked, arm({ native: natives(asked) }))
        expect(stale.lookup).toEqual({ status: "released", entries: [{ id: "ses_ok", state: "mismatch" }, { id: "ses_late", state: "mismatch" }] }) // stored and non-null, so a positive mismatch, not absence
        expect(probe.engineRows().slice(-2)).toEqual([[[null, 1]], [[null, 1]]]) // the engine itself projected no slug
        CREATED.set("ses_ok", 7); CREATED.set("ses_late", 9)
        const second = probe.read(reader, asked, arm({ native: natives(asked) }))
        expect(entriesOf(second.lookup)).toEqual([
          { id: "ses_ok", state: "slug", slug: "changed-slug" },
          { id: "ses_late", state: "slug", slug: "late-owl" }, // ses_new is now placed in a workspace: refused, so no entry and no read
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
          // A request is ordinary (fingerprint statement) or child-only (guarded statement), never both.
          const { placement, lookup, child } = probe.read(reader, ids, arm({ native: natives(ids), ...(which === "fingerprint" ? { fingerprint: fault } : { child: { id: "ses_kid", parent: "ses_ok" }, childFaults: fault }) }))
          expect(placement, which).toMatchObject({ available: false, reason: "lifecycle-failure", latched: true })
          expect(placement).not.toHaveProperty("rows")
          expect(lookup).toEqual({ status: "withheld", reason: "placement-unavailable" })
          expect(child).toEqual({ status: "withheld", reason: "placement-unavailable" })
          expect(probe.stats().finalized).toBe(1) // the engine did finalize the one optional statement; the reader is told a finalize failed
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
        expect(probe.stats().bound).toEqual([["ses_ok", 1_700_000_000_000], ["ses_new", 1_700_000_100_000]]) // ses_placed (workspace), ses_moved (directory), ses_foreign (project) and ses_gone (no row) were never bound
        expect(rec.statements.filter(isOptionalStatement)).toEqual([LOOKUP_SQL])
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
        expect(entriesOf(lookup)).toEqual([{ id: "ses_a", state: "slug", slug: "a-slug" }, { id: "ses_e", state: "slug", slug: "e-slug" }])
        expect(probe.stats().bound).toEqual([["ses_a", 1], ["ses_e", 5]])
      })

      test(`an incoherent creation time projects no slug, and a POSITIVE mismatch is told from absence: the native value is bound in the predicate, so the engine's own rows carry a slug only for a coherent Session${TAG}`, async () => {
        const fixture = build()
        const { probe, reader } = await bindProbe(fixture)
        const OK = 1_700_000_000_000, NEW = 1_700_000_100_000
        const ok = (id: string, slug: string): LookupEntry => ({ id, state: "slug", slug })
        const mismatch = (id: string): LookupEntry => ({ id, state: "mismatch" })
        type Variant = [name: string, times: Record<string, unknown>, entries: LookupEntry[], bound: unknown[][], raw: unknown[][][]]
        const variants: Variant[] = [
          ["both coherent", { ses_ok: OK, ses_new: NEW }, [ok("ses_ok", "brave-otter"), ok("ses_new", "calm-heron")], [["ses_ok", OK], ["ses_new", NEW]], [[["brave-otter", 0]], [["calm-heron", 0]]]],
          ["stale native time for one", { ses_ok: OK - 1, ses_new: NEW }, [mismatch("ses_ok"), ok("ses_new", "calm-heron")], [["ses_ok", OK - 1], ["ses_new", NEW]], [[[null, 1]], [["calm-heron", 0]]]],
          ["off by one for both", { ses_ok: OK + 1, ses_new: NEW + 1 }, [mismatch("ses_ok"), mismatch("ses_new")], [["ses_ok", OK + 1], ["ses_new", NEW + 1]], [[[null, 1]], [[null, 1]]]],
          ["swapped between the two Sessions", { ses_ok: NEW, ses_new: OK }, [mismatch("ses_ok"), mismatch("ses_new")], [["ses_ok", NEW], ["ses_new", OK]], [[[null, 1]], [[null, 1]]]],
          ["zero is a valid native time, and it differs", { ses_ok: 0, ses_new: NEW }, [mismatch("ses_ok"), ok("ses_new", "calm-heron")], [["ses_ok", 0], ["ses_new", NEW]], [[[null, 1]], [["calm-heron", 0]]]],
          ["a native time that is not a number: absent, nothing bound", { ses_ok: String(OK), ses_new: NEW }, [ok("ses_new", "calm-heron")], [["ses_new", NEW]], [[["calm-heron", 0]]]],
          ["negative or fractional native times: both absent, no statement", { ses_ok: -OK, ses_new: NEW + 0.5 }, [], [], []],
          ["a missing native time: absent, nothing bound", { ses_ok: undefined, ses_new: NEW }, [ok("ses_new", "calm-heron")], [["ses_new", NEW]], [[["calm-heron", 0]]]],
        ]
        for (const [name, times, entries, bound, raw] of variants) {
          const records = natives().map(record => (record.id in times ? native(record.id, { time: { created: times[record.id], updated: NATIVE_UPDATED[record.id] ?? 100 } }) : record))
          const calls = probe.stats().bound.length, seen = probe.engineRows().length
          const { lookup } = probe.read(reader, ASKED, arm({ native: records }))
          expect(lookup, name).toEqual({ status: "released", entries })
          expect(probe.stats().bound.slice(calls), `${name}: bound`).toEqual(bound)
          expect(probe.engineRows().slice(seen), `${name}: raw engine rows`).toEqual(raw)
          // A slug only for a coherent entry: the mismatching and absent Sessions' slugs never left the engine, and no creation time did either.
          for (const slug of ["brave-otter", "calm-heron"]) if (!entries.some(entry => entry.state === "slug" && entry.slug === slug)) expect(JSON.stringify(probe.engineRows().slice(seen)), `${name}: ${slug}`).not.toContain(slug)
          expect(JSON.stringify(lookup), name).not.toMatch(/time|created|1700000/)
        }
      })

      test(`an admitted ID that is not a valid lookup ID is never bound and is absent (no entry); hostile IDs are only parameters of the placement read${TAG}`, async () => {
        const hostile = "x') OR 1=1 --"
        const rows: SessionRow[] = [{ id: "ses_a", updated: 100, slug: "a-slug", time: 1 }, { id: hostile, updated: 100, slug: "h-slug", time: 2 }, { id: "ses_nul\u0000x", updated: 100, slug: "n-slug", time: 3 }]
        const fixture = build(rows)
        const { probe, reader, rec } = await bindProbe(fixture)
        const ids = rows.map(row => row.id)
        const { lookup, placement } = probe.read(reader, ids, arm({ native: ids.map(id => native(id)) }))
        expect(entriesOf(lookup)).toEqual([{ id: "ses_a", state: "slug", slug: "a-slug" }]) // the other two are absent: no entry, nothing bound
        expect(probe.stats().bound).toEqual([["ses_a", 1]])
        expect(expectAvailable(placement).rows).toHaveLength(3)
        expect(rec.statements.filter(isOptionalStatement)).toEqual([LOOKUP_SQL])
        expect((fixture.holder().query("SELECT count(*) FROM session_v2").values()[0]![0])).toBe(3) // nothing ran as SQL
      })

      test(`SQL boundary: one read prepares exactly the placement statements plus the optional ones, after the rows and before the journal-mode check; no other table, column or verb${TAG}`, async () => {
        const fixture = build([...DEFAULT_ROWS, { id: "ses_kid", updated: 100, parent: "ses_ok", slug: "kid-slug", time: 5 }])
        const { probe, reader, rec } = await bindProbe(fixture)
        const ids = [...ASKED, "ses_kid"]
        probe.read(reader, ids, arm({ native: natives(ids) })) // an ordinary request
        probe.read(reader, ids, arm({ native: natives(ids), child: { id: "ses_kid", parent: "ses_ok" } })) // a child-only request
        const read = [...COMMON_STATEMENTS(ids.length)], tail = [PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit]
        expect(rec.statements).toEqual([...read, LOOKUP_SQL, ...tail, ...read, CHILD_SQL, ...tail]) // one optional statement per read, never both
        for (const sql of rec.statements) expect(isPlacementSql(sql) !== isLookupSql(sql), sql).toBe(true)
        expect(rec.statements.filter(sql => !isPlacementSql(sql))).toEqual([LOOKUP_SQL, CHILD_SQL])
        const named = rec.statements.join("\n").match(/\b(?:FROM|JOIN)\s+([A-Za-z_][A-Za-z0-9_]*(?:\([^)]*\))?)/g)!.map(match => match.replace(/^(?:FROM|JOIN)\s+/, ""))
        expect([...new Set(named)].sort()).toEqual(["migration", "pragma_table_info('session_v2')", "session_v2"])
        expect(rec.statements.join("\n")).not.toMatch(/\b(?:credential|env_secret|account|machine|permission|message|part|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|ATTACH|wal_checkpoint)\b/i)
        expect(probe.stats().bound).toEqual([["ses_ok", 1_700_000_000_000], ["ses_new", 1_700_000_100_000], ["ses_kid", 5], ["ses_kid", 5, "ses_ok", 1_700_000_000_000]])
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

      test(`positive control: a child of the dispatching Session, admitted in the snapshot, gets its inputs from the guarded statement alone, run in this transaction${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader, rec } = await bindProbe(fixture)
        const { placement, lookup, child } = probe.read(reader, ids, none("ses_child"))
        expect(child).toEqual({ status: "released", entries: [{ id: "ses_child", state: "slug", slug: "child-slug" }] })
        expect(lookup).toEqual({ status: "none", reason: "child-only-request" }) // the ordinary fingerprint statement did not run, so r's slug was projected once, guarded
        expect(probe.stats().sql).toEqual([CHILD_SQL])
        expect(probe.stats().bound).toEqual([["ses_child", 11, X, 10]]) // r, r's own native creation time, X, X's own native creation time (V28): both times bound
        expect(probe.engineRows()).toEqual([[["child-slug", 0]]]) // the slug is r's alone; the parent's slug is never projected
        expect(rec.statements.filter(isOptionalStatement)).toEqual([CHILD_SQL])
        const plain = await bindPlain(fixture)
        expect(text(placement)).toBe(text(expectAvailable(plain.reader.read(ids))))
      })

      test(`R4 table: for the positive control and EVERY negative, the bound calls and the engine's raw rows show that only the guarded statement ran and no slug but the eligible child's ever left SQL${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        type Case = Readonly<{ name: string; id: string; parent: string; created?: unknown; parentCreated?: unknown; child: unknown; bound: readonly (readonly unknown[])[]; raw: readonly unknown[] }>
        const absent = { status: "released", entries: [] } // no row, a non-child, a fork, a NULL time, an invalid native time: all absence, no entry
        const mismatch = (id: string) => ({ status: "released", entries: [{ id, state: "mismatch" }] })
        const slugOf = (id: string, slug: string) => ({ status: "released", entries: [{ id, state: "slug", slug }] })
        const none = (reason: string) => ({ status: "none", reason })
        const ran = (id: string, created: number, parent = X, parentCreated = 10) => [[id, created, parent, parentCreated]]
        const cases: readonly Case[] = [
          { name: "POSITIVE CONTROL: an eligible child", id: "ses_child", parent: X, child: slugOf("ses_child", "child-slug"), bound: ran("ses_child", 11), raw: [[["child-slug", 0]]] },
          { name: "a child of another parent", id: "ses_other_child", parent: X, child: absent, bound: ran("ses_other_child", 14), raw: [[]] },
          { name: "a fork (parent_id null, fork_session_id set)", id: "ses_fork", parent: X, child: absent, bound: ran("ses_fork", 15), raw: [[]] },
          { name: "a HYBRID fork (parent_id X and fork_session_id set): only the explicit fork guard excludes it", id: "ses_hybrid", parent: X, child: absent, bound: ran("ses_hybrid", 16), raw: [[]] },
          { name: "a non-child", id: "ses_nonchild", parent: X, child: absent, bound: ran("ses_nonchild", 17), raw: [[]] },
          { name: "the parent itself as r", id: X, parent: X, child: absent, bound: ran(X, 10), raw: [[]] },
          { name: "an admitted Session with no relation to X", id: "ses_elsewhere", parent: X, child: absent, bound: ran("ses_elsewhere", 18), raw: [[]] },
          { name: "an eligible child with a stale native creation time: a positive mismatch, told from absence, and no slug", id: "ses_child", parent: X, created: 12, child: mismatch("ses_child"), bound: ran("ses_child", 12), raw: [[[null, 1]]] },
          { name: "an eligible child whose PARENT's native creation time is stale: the guard selects no row, so absence (no parent slug, no mismatch)", id: "ses_child", parent: X, parentCreated: 11, child: absent, bound: ran("ses_child", 11, X, 11), raw: [[]] },
          { name: "an eligible child whose parent's native creation time is invalid: nothing is run", id: "ses_child", parent: X, parentCreated: "10", child: absent, bound: [], raw: [] },
          { name: "an unadmitted child (placed in a workspace)", id: "ses_child_placed", parent: X, child: none("not-admitted"), bound: [], raw: [] },
          { name: "an unadmitted child (another project)", id: "ses_child_other_project", parent: X, child: none("not-admitted"), bound: [], raw: [] },
          { name: "an ID that was not read", id: "ses_unread", parent: X, child: none("not-admitted"), bound: [], raw: [] },
          { name: "an ID that is not in the database", id: "ses_missing", parent: X, child: none("not-admitted"), bound: [], raw: [] },
          { name: "KID OF A PLACED PARENT: the child is admitted, its parent is not", id: "ses_kid_of_placed", parent: "ses_parent_placed", child: none("parent-not-admitted"), bound: [], raw: [] },
          { name: "an eligible child asked under a parent that was not read", id: "ses_child", parent: "ses_unread", child: none("parent-not-admitted"), bound: [], raw: [] },
          { name: "an invalid child ID", id: "x') OR 1=1 --", parent: X, child: none("invalid-ids"), bound: [], raw: [] },
          { name: "an invalid parent ID", id: "ses_child", parent: "a\u0000b", child: none("invalid-ids"), bound: [], raw: [] },
          { name: "an eligible child with a missing native creation time", id: "ses_child", parent: X, created: undefined, child: absent, bound: [], raw: [] },
          { name: "POSITIVE CONTROL AGAIN, on the same reader after every negative", id: "ses_child", parent: X, child: slugOf("ses_child", "child-slug"), bound: ran("ses_child", 11), raw: [[["child-slug", 0]]] },
        ]
        const everySlug = rows.map(row => String(row.slug))
        for (const c of cases) {
          const calls = probe.stats().bound.length, sqls = probe.stats().sql.length, seen = probe.engineRows().length
          const records = ids.map(i => ("created" in c && i === c.id ? native(i, { time: { created: c.created, updated: 100 } }) : "parentCreated" in c && i === c.parent ? native(i, { time: { created: c.parentCreated, updated: 100 } }) : native(i)))
          const { child, lookup, placement } = probe.read(reader, ids, arm({ native: records, child: { id: c.id, parent: c.parent } }))
          const bound = probe.stats().bound.slice(calls), raw = probe.engineRows().slice(seen)
          expect(child, c.name).toEqual(c.child as never)
          expect(bound, `${c.name}: bound calls`).toEqual(c.bound as never)
          expect(raw, `${c.name}: raw engine rows`).toEqual(c.raw as never)
          // Only the guarded statement can have run, and the ordinary fingerprint statement never did, so no other Session's slug was projected.
          expect(probe.stats().sql.slice(sqls), c.name).toEqual(c.bound.length ? [CHILD_SQL] : [])
          expect(lookup, c.name).toEqual({ status: "none", reason: "child-only-request" })
          const crossed = JSON.stringify(raw)
          for (const slug of everySlug) if (!(c.raw.length && JSON.stringify(c.raw).includes(`"${slug}"`))) expect(crossed, `${c.name}: ${slug}`).not.toContain(`"${slug}"`)
          expect(placement.available, c.name).toBe(true)
        }
        expect(reader.state()).toBe("ready")
      })

      test(`a child-only request never runs the ordinary fingerprint statement, and an ordinary request carries no child: no unguarded projection of any child's slug${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader, rec } = await bindProbe(fixture)
        const all = ids.map(i => native(i))
        // Child-only, for each Session whose slug an UNGUARDED read would have projected (a fork, a hybrid, another parent's child, a child of a placed parent).
        for (const id of ["ses_fork", "ses_hybrid", "ses_other_child", "ses_kid_of_placed"]) {
          const seen = probe.engineRows().length, before = rec.statements.length
          const { lookup } = probe.read(reader, ids, arm({ native: all, child: { id, parent: X } }))
          expect(lookup, id).toEqual({ status: "none", reason: "child-only-request" })
          expect(rec.statements.slice(before).filter(sql => sql === LOOKUP_SQL), id).toEqual([])
          expect(JSON.stringify(probe.engineRows().slice(seen)), id).not.toMatch(/-slug/)
        }
        // An ordinary request is the other kind: it has no child and no guarded statement.
        const before = rec.statements.length
        const ordinary = probe.read(reader, ids, arm({ native: all }))
        expect(ordinary.child).toEqual({ status: "none", reason: "not-requested" })
        expect(rec.statements.slice(before).filter(isOptionalStatement)).toEqual([LOOKUP_SQL])
        expect(ordinary.lookup.status).toBe("released")
      })

      test(`nothing for: another parent, a fork, a child that is also marked a fork, a Session with no parent, the parent itself, a Session that does not exist; no statement distinguishes them${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        for (const id of ["ses_other_child", "ses_fork", "ses_hybrid", "ses_nonchild", X, "ses_elsewhere"]) {
          const { child } = probe.read(reader, ids, none(id))
          expect(child, id).toEqual({ status: "released", entries: [] })
          expect(text(child), id).not.toMatch(/slug|-slug/)
        }
        // A child of another parent is only reachable with that parent: asking as X gets nothing, asking as its own parent gets it.
        expect(probe.read(reader, ids, arm({ native: ids.map(i => native(i)), child: { id: "ses_other_child", parent: "ses_elsewhere" } })).child)
          .toEqual({ status: "released", entries: [{ id: "ses_other_child", state: "slug", slug: "other-parent-slug" }] })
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
        expect(probe.read(reader, ids, asChild("ses_child", X)).child).toEqual({ status: "released", entries: [{ id: "ses_child", state: "slug", slug: "child-slug" }] }) // both admitted: read
      })

      test(`BOTH creation times are bound for the child shape: a stale child time is the private mismatch, a stale parent time is absence with no parent slug, an invalid native time of either runs nothing, and no mismatching slug leaves SQL${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        const withTimes = (childTime: unknown, parentTime: unknown) => arm({
          native: ids.map(i => (i === "ses_child" ? native(i, { time: { created: childTime, updated: 100 } }) : i === X ? native(i, { time: { created: parentTime, updated: 100 } }) : native(i))),
          child: { id: "ses_child", parent: X },
        })
        const MISMATCH = { status: "released", entries: [{ id: "ses_child", state: "mismatch" }] }, ABSENT = { status: "released", entries: [] }
        type Row = [name: string, childTime: unknown, parentTime: unknown, child: unknown, bound: unknown[][], raw: unknown[][][]]
        const variants: Row[] = [
          ["child stale", 12, 10, MISMATCH, [["ses_child", 12, X, 10]], [[[null, 1]]]],
          ["child off by one below", 10, 10, MISMATCH, [["ses_child", 10, X, 10]], [[[null, 1]]]],
          ["child zero", 0, 10, MISMATCH, [["ses_child", 0, X, 10]], [[[null, 1]]]],
          ["parent stale: the EXISTS selects nothing, so the child row is not returned at all (absence, not mismatch)", 11, 9, ABSENT, [["ses_child", 11, X, 9]], [[]]],
          ["parent equal to the child's time", 11, 11, ABSENT, [["ses_child", 11, X, 11]], [[]]],
          ["both stale: absence, because the parent guard fails first in the predicate", 12, 9, ABSENT, [["ses_child", 12, X, 9]], [[]]],
          ["child text", "11", 10, ABSENT, [], []], ["child fraction", 11.5, 10, ABSENT, [], []], ["child negative", -11, 10, ABSENT, [], []], ["child missing", undefined, 10, ABSENT, [], []],
          ["parent text", 11, "10", ABSENT, [], []], ["parent fraction", 11, 10.5, ABSENT, [], []], ["parent negative", 11, -10, ABSENT, [], []], ["parent missing", 11, undefined, ABSENT, [], []],
          ["both coherent", 11, 10, { status: "released", entries: [{ id: "ses_child", state: "slug", slug: "child-slug" }] }, [["ses_child", 11, X, 10]], [[["child-slug", 0]]]],
        ]
        for (const [name, childTime, parentTime, expected, bound, raw] of variants) {
          const calls = probe.stats().bound.length, seen = probe.engineRows().length
          const { child, lookup } = probe.read(reader, ids, withTimes(childTime, parentTime))
          expect(child, name).toEqual(expected as never)
          expect(lookup, name).toEqual({ status: "none", reason: "child-only-request" })
          expect(probe.stats().bound.slice(calls), `${name}: bound`).toEqual(bound)
          expect(probe.engineRows().slice(seen), `${name}: raw`).toEqual(raw)
          const out = JSON.stringify([probe.engineRows().slice(seen), child])
          expect(out, name).not.toContain("parent-slug") // the parent's slug is never projected, matching or not
          if (JSON.stringify(expected).includes("mismatch") || JSON.stringify(expected) === JSON.stringify(ABSENT)) expect(out, name).not.toContain("child-slug") // the mismatching slug never left the engine
        }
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
          const { placement, child } = probe.read(reader, ids, none("ses_child"))
          expect(child, JSON.stringify(table)).toEqual({ status: "none", reason: "undeclared" })
          expect(probe.read(reader, ids, arm({ native: ids.map(i => native(i)) })).lookup.status, JSON.stringify(table)).toBe("released") // slug TEXT and time_created INTEGER are still declared
          expect(probe.stats().sql.includes(CHILD_SQL)).toBe(false)
          expect(text(placement)).toBe(text(expectAvailable(plain.reader.read(ids))))
          disposeAllFixtures()
        }
      })

      test(`a child with a missing or invalid slug is absence, a stored NULL time is absence (not a mismatch), and a stored non-null time that differs is the private mismatch${TAG}`, async () => {
        const relaxed: SessionRow[] = [
          { id: X, updated: 100, slug: "p", time: 1 },
          { id: "kid_ok", updated: 100, parent: X, slug: "s", time: 2 },
          { id: "kid_null", updated: 100, parent: X, slug: null, time: 2 },
          { id: "kid_empty", updated: 100, parent: X, slug: "", time: 2 },
          { id: "kid_lone", updated: 100, parent: X, slug: { sql: "char(55357)" }, time: 2 }, // an ill-formed encoding of a lone surrogate
          { id: "kid_neg", updated: 100, parent: X, slug: "s", time: -1 },
          { id: "kid_time_null", updated: 100, parent: X, slug: "s", time: null },
          { id: "kid_time_text", updated: 100, parent: X, slug: "s", time: "abc" },
        ]
        const fixture = build(relaxed, { strict: false })
        const { probe, reader } = await bindProbe(fixture)
        const relaxedIds = relaxed.map(row => row.id)
        const records = relaxedIds.map(i => native(i, i === X || i === "kid_ok" || i === "kid_null" || i === "kid_empty" || i === "kid_lone" ? {} : { time: { created: 2, updated: 100 } }))
        const expected: Record<string, [entries: unknown[], raw: unknown[]]> = {
          kid_ok: [[{ id: "kid_ok", state: "slug", slug: "s" }], [["s", 0]]],
          kid_null: [[], [[null, 0]]], kid_empty: [[], [["", 0]]], kid_lone: [[{ id: "kid_lone", state: "slug", slug: "\ufffd\ufffd\ufffd" }], [["\ufffd\ufffd\ufffd", 0]]], // SQLite cannot return a lone surrogate: the driver decodes the ill-formed bytes to U+FFFD, a valid slug; the lone-surrogate rule is a pure-contract case
          kid_neg: [[{ id: "kid_neg", state: "mismatch" }], [[null, 1]]],       // stored -1 is non-null and differs from the native 2
          kid_time_null: [[], [[null, 0]]],                                     // stored NULL is neither coherent nor a mismatch: absence
          kid_time_text: [[{ id: "kid_time_text", state: "mismatch" }], [[null, 1]]],
        }
        for (const [id, [entries, raw]] of Object.entries(expected)) {
          const seen = probe.engineRows().length
          expect(probe.read(reader, relaxedIds, arm({ native: records, child: { id, parent: X } })).child, id).toEqual({ status: "released", entries } as never)
          expect(probe.engineRows().slice(seen), id).toEqual([raw] as never)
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
          ["a malformed row", { rows: () => [["one", "two"]] }, { status: "none", reason: "contradiction", contradiction: "row-shape" }],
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
    describe("R8 the in-snapshot predicate and the after-close placement decision admit the same IDs, on every fixture", () => {
      type Fixture8 = Readonly<{ name: string; rows?: readonly SessionRow[]; table?: SessionTable; legacy?: true; ids?: readonly string[]; records?: (ids: readonly string[]) => readonly Record<string, unknown>[]; unavailable?: true }>
      const hostile = "x') OR 1=1 --"
      const fixtures: readonly Fixture8[] = [
        { name: "the default fixture (admitted, placed, moved, foreign, gone)" },
        { name: "placed, moved, foreign and newer-than-native Sessions", rows: [
          { id: "ses_a", updated: 100, slug: "a-slug", time: 1 }, { id: "ses_b", updated: 100, workspace: "wrk_1", slug: "b-slug", time: 2 }, { id: "ses_c", updated: 100, directory: "/elsewhere", slug: "c-slug", time: 3 },
          { id: "ses_d", updated: 100, project: "prj_other", slug: "d-slug", time: 4 }, { id: "ses_e", updated: 900, slug: "e-slug", time: 5 },
        ] },
        { name: "hostile and NUL-bearing IDs", rows: [{ id: "ses_a", updated: 100, slug: "a-slug", time: 1 }, { id: hostile, updated: 100, slug: "h-slug", time: 2 }, { id: "ses_nul\u0000x", updated: 100, slug: "n-slug", time: 3 }] },
        { name: "parents, children, a fork and a placed parent", rows: [
          { id: "ses_parent", updated: 100, slug: "p-slug", time: 10 }, { id: "ses_child", updated: 100, parent: "ses_parent", slug: "c-slug", time: 11 },
          { id: "ses_fork", updated: 100, parent: null, fork: "ses_source", slug: "f-slug", time: 12 }, { id: "ses_pp", updated: 100, workspace: "wrk_1", slug: "pp-slug", time: 13 },
        ] },
        { name: "relaxed columns holding NULL slug and NULL creation time", rows: [{ id: "ses_a", updated: 100, slug: null, time: 1 }, { id: "ses_b", updated: 100, slug: "b", time: null }], table: { strict: false } },
        { name: "one Session whose update and creation times are 0", rows: [{ id: "ses_zero", updated: 0, slug: "z-slug", time: 0 }], records: ids => ids.map(id => native(id, { time: { created: 0, updated: 0 } })) },
        { name: "the five-column legacy fixture (no fingerprint columns)", legacy: true },
        { name: "native record older than the snapshot's row is newer-allowed; a native update NEWER than the row is the contradiction: both decisions unavailable", unavailable: true,
          records: ids => ids.map(id => native(id, id === "ses_ok" ? { time: { created: createdOf(id), updated: 9999 } } : {})) },
        { name: "an asked Session with no row in the database", ids: [...ASKED, "ses_unasked"] },
        { name: "two native records of one Session that agree", records: ids => [...ids.map(id => native(id)), native("ses_ok")] },
        { name: "two native records of one Session that disagree: both decisions unavailable", unavailable: true, records: ids => [...ids.map(id => native(id)), native("ses_ok", { time: { created: createdOf("ses_ok"), updated: 101 } })] },
        { name: "a native record with a missing directory: both decisions unavailable", unavailable: true, records: ids => ids.map(id => (id === "ses_new" ? native(id, { location: {} }) : native(id))) },
      ]
      for (const f of fixtures) {
        test(`${f.name}: same admitted set, and the same as a plain reader's existing decision${TAG}`, async () => {
          const fixture = f.legacy ? createFixture() : build(f.rows ?? DEFAULT_ROWS, f.table)
          const ids = f.ids ?? (f.rows ? f.rows.map(row => row.id) : ASKED)
          const records = f.records ? f.records(ids) : ids.map(id => native(id))
          const plain = await bindPlain(fixture)
          const { probe, reader } = await bindProbe(fixture)
          const previous = createPlacementCheck({ reader: () => plain.reader, projectID: PROJECT, report: () => {} })(records) // the existing decision, as before this change
          const { placement, lookup } = probe.read(reader, ids, arm({ native: records }))
          const { inSnapshot, afterClose } = sortedAdmission(probe)
          expect(probe.parityChecks()).toBe(1)
          expect(inSnapshot).toEqual(afterClose)
          expect(inSnapshot).toEqual(previous.available ? [...previous.admitted].sort() : undefined)
          if (f.unavailable) {
            expect(previous.available).toBe(false)
            expect(inSnapshot).toBeUndefined()
            expect(lookup).toEqual({ status: "none", reason: "admission-unavailable" }) // agreement on unavailable, not a disagreement
          } else {
            expect(previous.available).toBe(true)
            expect(lookup.status === "none" && lookup.reason === "admission-disagreement").toBe(false)
          }
          expect(placement.available).toBe(true)
          expect(reader.state()).toBe("ready")
        })
      }

      test(`a disagreement discards every fingerprint of the call, whichever decision is the stricter, and changes nothing about placement${TAG}`, async () => {
        const fixture = build([...DEFAULT_ROWS, { id: "ses_kid", updated: 100, parent: "ses_ok", slug: "kid-slug", time: 5 }])
        const plain = await bindPlain(fixture)
        const { probe, reader } = await bindProbe(fixture)
        const ids = [...ASKED, "ses_kid"]
        const baseline = text(expectAvailable(plain.reader.read(ids)))
        const child = { id: "ses_kid", parent: "ses_ok" }
        const all = natives(ids)
        const stricter = all.map(record => (record.id === "ses_ok" ? native("ses_ok", { projectID: "prj_other" }) : record)) // after close, ses_ok is refused
        const unusable = all.map(record => (record.id === "ses_ok" ? native("ses_ok", { time: { created: 1, updated: 9999 } }) : record)) // after close, the whole decision is unavailable
        const cases: [string, Partial<ArmedLookup>][] = [
          ["the after-close decision refuses an ID the snapshot admitted", { afterCloseNative: stricter }],
          ["the after-close decision is unavailable and the snapshot's is not", { afterCloseNative: unusable }],
          ["the snapshot's decision is unavailable and the after-close one is not", { native: unusable, afterCloseNative: all }],
        ]
        for (const [name, over] of cases) {
          const seen = probe.engineRows().length
          const result = probe.read(reader, ids, arm({ native: all, child, ...over }))
          expect(result.lookup, name).toEqual({ status: "none", reason: "admission-disagreement" })
          expect(result.child, name).toEqual({ status: "none", reason: "admission-disagreement" })
          expect(text(result), name).not.toMatch(/-slug|brave-otter|calm-heron/)
          expect(text(result.placement), name).toBe(baseline)
          expect(reader.state(), name).toBe("ready")
          expect(probe.engineRows().length >= seen, name).toBe(true)
        }
        // The same call with one native read feeding both decisions releases normally.
        expect(probe.read(reader, ids, arm({ native: all, child })).child.status).toBe("released")
        expect(probe.read(reader, ids, arm({ native: all })).lookup.status).toBe("released")
        expect(probe.stats().prepared).toBe(probe.stats().finalized)
      })

      test(`a placement that is unavailable has no after-close decision to compare: nothing is released and no parity check is made${TAG}`, async () => {
        const fixture = build()
        const { probe, reader } = await bindProbe(fixture)
        const { placement, lookup } = probe.read(reader, ASKED, arm(), { close: "refuse-once" })
        expect(placement).toMatchObject({ available: false, reason: "close-failed", latched: true })
        expect(lookup).toEqual({ status: "withheld", reason: "placement-unavailable" })
        expect(probe.parityChecks()).toBe(0)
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
          const { placement, lookup } = probe.read(reader, ASKED, arm())
          const { child } = probe.read(reader, ASKED, arm({ child: { id: "ses_new", parent: "ses_ok" } }))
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
          probe.read(reader, ids, arm({ native: natives(ids) })),
          probe.read(reader, ids, arm({ native: natives(ids), child: { id: "ses_kid", parent: "ses_ok" } })),
          probe.read(reader, ids, arm({ native: natives(ids), fingerprint: { prepare: leaky } })),
          probe.read(reader, ids, arm({ native: natives(ids), fingerprint: { values: leaky } })),
          probe.read(reader, ids, arm({ native: natives(ids), childFaults: { values: leaky }, child: { id: "ses_kid", parent: "ses_ok" } })),
          probe.read(reader, ids, arm({ native: natives(ids), fingerprint: { rows: rows => [...rows, ["quiet-fox"]] } })),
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
        const { placement, lookup } = probe.read(reader, ASKED, arm())
        const { child } = probe.read(reader, ASKED, arm({ child: { id: "ses_new", parent: "ses_ok" } }))
        expect(lookup).toEqual({ status: "none", reason: "undeclared" })
        expect(child).toEqual({ status: "none", reason: "undeclared" })
        expectPlacementUnchanged(placement, baseline)
        expect(probe.stats()).toEqual({ prepared: 0, finalized: 0, bound: [], sql: [] })
        const onePlacementRead = [...COMMON_STATEMENTS(ASKED.length), PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit]
        expect(rec.statements).toEqual([...onePlacementRead, ...onePlacementRead]) // exactly the placement read, twice (the ordinary and the child-only request), nothing added
        expect(reader.state()).toBe("ready")
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("values on a real engine (declared TEXT / INTEGER; the missing-value rows need nullable columns)", () => {
      test(`every stored value is judged against the native creation time in SQL: a coherent valid slug is released, a positive mismatch is the private state, and a NULL time, no row, an invalid slug or an invalid native time is absence; the placement answer is unchanged by every one${TAG}`, async () => {
        type Expect = ["slug", string] | ["mismatch"] | ["absent"]
        // [id, stored row, the native creation time the caller holds (undefined: the engine-stored value as the registry knows it), expected result, raw engine row or null when no statement runs]
        const rows: [string, SessionRow, unknown, Expect, unknown[] | null][] = [
          ["v_ok", { id: "v_ok", slug: "a", time: 0 }, 0, ["slug", "a"], ["a", 0]],
          ["v_slug256", { id: "v_slug256", slug: "s".repeat(256), time: 1 }, 1, ["slug", "s".repeat(256)], ["s".repeat(256), 0]],
          ["v_slug257", { id: "v_slug257", slug: "s".repeat(257), time: 1 }, 1, ["absent"], ["s".repeat(257), 0]],
          ["v_astral128", { id: "v_astral128", slug: "😀".repeat(128), time: 1 }, 1, ["slug", "😀".repeat(128)], ["😀".repeat(128), 0]],
          ["v_astral129", { id: "v_astral129", slug: "😀".repeat(129), time: 1 }, 1, ["absent"], ["😀".repeat(129), 0]],
          ["v_slug_empty", { id: "v_slug_empty", slug: "", time: 1 }, 1, ["absent"], ["", 0]],
          ["v_slug_nul", { id: "v_slug_nul", slug: { sql: "'a' || char(0) || 'b'" }, time: 1 }, 1, ["absent"], ["a\u0000b", 0]],
          ["v_slug_null", { id: "v_slug_null", slug: null, time: 1 }, 1, ["absent"], [null, 0]],
          ["v_slug_blob", { id: "v_slug_blob", slug: new Uint8Array([97, 98]), time: 1 }, 1, ["absent"], [new Uint8Array([97, 98]), 0]],
          // A NULL stored time is ABSENCE, never a mismatch (T7: mismatch needs a non-null stored time).
          ["v_time_null", { id: "v_time_null", slug: "a", time: null }, 1, ["absent"], [null, 0]],
          // A stored value that is non-null and differs from the native 1 is the private mismatch, whatever its type or range.
          ["v_time_neg", { id: "v_time_neg", slug: "a", time: -1 }, 1, ["mismatch"], [null, 1]],
          ["v_time_real", { id: "v_time_real", slug: "a", time: { sql: "1.5" } }, 1, ["mismatch"], [null, 1]],
          ["v_time_text", { id: "v_time_text", slug: "a", time: "abc" }, 1, ["mismatch"], [null, 1]],
          ["v_time_blob", { id: "v_time_blob", slug: "a", time: new Uint8Array([1]) }, 1, ["mismatch"], [null, 1]],
          ["v_time_2p53", { id: "v_time_2p53", slug: "a", time: { sql: "9007199254740992" } }, 1, ["mismatch"], [null, 1]],
          ["v_time_int64max", { id: "v_time_int64max", slug: "a", time: { sql: "9223372036854775807" } }, 1, ["mismatch"], [null, 1]],
          ["v_both_null_neg", { id: "v_both_null_neg", slug: null, time: -1 }, 1, ["mismatch"], [null, 1]], // a NULL slug does not hide a positive mismatch
          ["v_both_empty_null", { id: "v_both_empty_null", slug: "", time: null }, 1, ["absent"], [null, 0]],
          // The caller's native time is itself invalid: nothing is bound and nothing is read, whatever is stored.
          ["v_native_2p53", { id: "v_native_2p53", slug: "a", time: { sql: "9007199254740992" } }, 9007199254740992, ["absent"], null],
          ["v_native_int64", { id: "v_native_int64", slug: "a", time: { sql: "9223372036854775807" } }, 9223372036854775807, ["absent"], null],
          ["v_native_neg", { id: "v_native_neg", slug: "a", time: -1 }, -1, ["absent"], null],
          ["v_native_text", { id: "v_native_text", slug: "a", time: 5 }, "5", ["absent"], null],
          ["v_time_max_safe", { id: "v_time_max_safe", slug: "a", time: { sql: "9007199254740991" } }, 9007199254740991, ["slug", "a"], ["a", 0]],
          ["v_hostile_slug", { id: "v_hostile_slug", slug: "x'; DROP TABLE session_v2;--", time: 3 }, 3, ["slug", "x'; DROP TABLE session_v2;--"], ["x'; DROP TABLE session_v2;--", 0]], // slug text is data, never interpreted
          // Affinity at work: TEXT keeps an integer as text, INTEGER converts numeric text and an exactly integral real. Both inputs are then valid and coherent.
          ["v_slug_int", { id: "v_slug_int", slug: { sql: "5" }, time: 1 }, 1, ["slug", "5"], ["5", 0]],
          ["v_time_numeric_text", { id: "v_time_numeric_text", slug: "a", time: "17" }, 17, ["slug", "a"], ["a", 0]],
          ["v_time_integral_real", { id: "v_time_integral_real", slug: "a", time: { sql: "2.0" } }, 2, ["slug", "a"], ["a", 0]],
        ]
        const ids = rows.map(([id]) => id)
        const fixture = build(rows.map(([, seed]) => ({ ...seed, updated: 100 })), { strict: false })
        const plain = await bindPlain(fixture)
        const { probe, reader } = await bindProbe(fixture)
        const asked = [...ids, "v_no_row"]
        const nativeOf = new Map(rows.map(([id, , time]) => [id, time]))
        const records = asked.map(id => native(id, nativeOf.has(id) ? { time: { created: nativeOf.get(id), updated: 100 } } : {}))
        const baseline = text(expectAvailable(plain.reader.read(asked)))
        const seen = probe.engineRows().length
        const { placement, lookup } = probe.read(reader, asked, arm({ native: records }))
        expect(text(placement)).toBe(baseline)
        const byId = new Map(entriesOf(lookup).map(entry => [entry.id, entry]))
        for (const [id, seed, , expected] of rows) {
          const entry = byId.get(id)
          if (expected[0] === "absent") expect(entry, `${id} ${JSON.stringify(seed)}`).toBeUndefined() // absence has no entry
          else if (expected[0] === "mismatch") expect(entry, `${id} ${JSON.stringify(seed)}`).toEqual({ id, state: "mismatch" })
          else expect(entry, `${id} ${JSON.stringify(seed)}`).toEqual({ id, state: "slug", slug: expected[1] })
        }
        // The engine's own raw rows tell the cases apart that production cannot: executed IDs only, in supplied order.
        const executed = rows.filter(([, , , , raw]) => raw !== null)
        expect(probe.engineRows().slice(seen).map(rowsOfOne => rowsOfOne[0]), "raw engine rows").toEqual(executed.map(([, , , , raw]) => raw) as never)
        expect(probe.stats().bound.slice(-executed.length).map(call => call[0])).toEqual(executed.map(([id]) => id))
        expect(byId.has("v_no_row")).toBe(false) // asked, supplied, no row: not admitted, so no entry at all
        expect((fixture.holder().query("SELECT count(*) FROM session_v2").values()[0]![0])).toBe(ids.length) // the hostile slug never ran as SQL
      })

      test(`requested-but-absent and unread are ONE result to every consumer (no entry, rule 8); only this probe's bound calls and raw rows tell them apart, and a mismatch is never mistaken for either${TAG}`, async () => {
        const fixture = build([
          { id: "u_gap", updated: 100, slug: "gap", time: null },    // stored time NULL
          { id: "u_stale", updated: 100, slug: "stale", time: 4 },   // stored 4, native 9: private mismatch
          { id: "u_ok", updated: 100, slug: "fine", time: 6 },       // coherent
        ], { strict: false })
        const { probe, reader } = await bindProbe(fixture)
        const records = new Map([["u_gap", native("u_gap", { time: { created: 3, updated: 100 } })], ["u_stale", native("u_stale", { time: { created: 9, updated: 100 } })], ["u_ok", native("u_ok")]])
        // A call supplies native records for exactly the Sessions it asks about.
        const read = (asked: string[]) => {
          const calls = probe.stats().bound.length, seen = probe.engineRows().length
          const { lookup } = probe.read(reader, asked, arm({ native: asked.map(id => records.get(id)!) }))
          return { entries: entriesOf(lookup), bound: probe.stats().bound.slice(calls), raw: probe.engineRows().slice(seen) }
        }
        const ofGap = (entries: readonly LookupEntry[]) => entries.find(entry => entry.id === "u_gap")
        const requestedButAbsent = read(["u_gap", "u_ok"]) // u_gap is requested; its stored time is NULL
        const unread = read(["u_ok"]) // u_gap is not asked about at all
        expect(ofGap(requestedButAbsent.entries)).toBeUndefined() // no entry in either case: a consumer cannot tell them apart
        expect(ofGap(unread.entries)).toBeUndefined()
        expect(requestedButAbsent.entries).toEqual(unread.entries)
        // The probe can: the statement ran for u_gap with its native time bound, and the engine returned a row with no slug and NO mismatch flag. For the unread one nothing ran.
        expect(requestedButAbsent.bound).toEqual([["u_gap", 3], ["u_ok", 6]])
        expect(requestedButAbsent.raw).toEqual([[[null, 0]], [["fine", 0]]])
        expect(unread.bound).toEqual([["u_ok", 6]])
        expect(unread.raw).toEqual([[["fine", 0]]])
        // A mismatch is the only non-slug entry. It carries no slug, and the engine never returned the stored one.
        const mismatch = read(["u_stale", "u_ok"])
        expect(mismatch.entries).toEqual([{ id: "u_stale", state: "mismatch" }, { id: "u_ok", state: "slug", slug: "fine" }])
        expect(mismatch.raw).toEqual([[[null, 1]], [["fine", 0]]])
        expect(JSON.stringify(mismatch)).not.toContain("stale-slug")
        expect(JSON.stringify(mismatch.raw)).not.toContain('"stale"')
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
        const ordinary = () => arm({ native: natives(ids) })
        const childOnly = () => arm({ native: natives(ids), child: { id: "ses_kid", parent: "ses_ok" } })
        probe.read(reader, ids, ordinary()) // the first read may leave one deferred read-only descriptor of R; the baseline is taken after it
        probe.read(reader, ids, childOnly())
        const paths = [fixture.R, fixture.wal]
        const before = {
          hashes: hashFiles(paths), states: paths.map(fileState), files: fixture.files(),
          locks: { main: ownLocks(fixture.R), shm: ownLocks(fixture.shm), wal: ownLocks(fixture.wal) },
          fds: { main: descriptorsOf(fixture.R), wal: descriptorsOf(fixture.wal), shm: descriptorsOf(fixture.shm) },
        }
        expect(before.locks.main).toEqual(["POSIX READ 1073741826-1073742335"])
        for (let read = 0; read < 15; read++) {
          expect(probe.read(reader, ids, ordinary()).lookup.status).toBe("released")
          expect(probe.read(reader, ids, childOnly()).child.status).toBe("released")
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
