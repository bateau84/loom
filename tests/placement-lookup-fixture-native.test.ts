// F2 optional lookup (Action e3d57090). Authority: ARS-024 at 1f0af5e section 8 "F2 production lookup interface" (rules 1-8, T7, V28, V34, V35 and its F2 conformance list), with the
// owner rulings of handoff 99c7d6c3 (a slug that contains U+FFFD is absence; a parent time mismatch in the guarded child statement is absence, not the private `mismatch`). ADR-014 R1-R8
// stay in force. This file tests `src/placement-lookup.ts`, the pure F2 unit, and the reader operation that runs it, `readLookup` of `src/placement-reader.ts`. Only the reader imports the
// unit (a test below pins that); no plugin, route or capture reaches `readLookup` yet. Admission is `src/placement-admission.ts`, the one predicate `createPlacementCheck` also uses.
//
// Two layers. (1) The pure contract (always runs): the unit's public interface driven with a scripted `exec` seam and the snapshot's rows as test input, including the R8 negative controls
// (a different after-close result given to `settle`). (2) The real reader (`tests/helpers/placement-lookup-probe.ts` only records and injects faults at the SQLite seam): the production
// `readLookup` on a test-owned synthetic WAL fixture, inside the reader's own transaction, with the reader's own admission, tracked prepare, finalization, close and release. Because the
// reader gives `settle` the same rows it showed the lookup, an R8 DISAGREEMENT cannot be constructed at layer (2); it is exercised at layer (1). Test-owned synthetic fixtures only: no
// native OpenCode database, profile, host or credential.
//
// RESULT MODEL (section 8): per ID a lookup is `slug`, or the private `mismatch` (stored creation time non-null and DIFFERENT from the native one), or ABSENCE, which has no entry. Absence
// covers a NULL stored time, no row, an invalid slug (including a lone surrogate or U+FFFD), an invalid ID or native time, a requested-but-absent Session and one that was never requested:
// production does not tell them apart (rule 8), so neither does the adapter. Only the probe's raw engine rows and bound calls can, and the tests assert them.
//
// EVIDENCE CLASS: "fixture", under the SAME gate as ADR-011's K1-K12 (`evaluateGate`): evidence only on Bun 1.4.4 / SQLite 3.53.4, Linux, a filesystem where /proc/locks and stat agree on the
// device, with the pinned candidate reader and consumer. Elsewhere the real-engine cases skip (or, with LOOM_ADR011_K_REHEARSAL=1, run as a REHEARSAL whose titles say "NOT EVIDENCE"). The
// pure cases always run. Every real-engine case runs once per host profile (2.5.1 and 2.6.1). Nothing here satisfies a native, W3 or W3.8 item. The table is built with ARS-023 H2's declarations
// (`slug TEXT NOT NULL`, `time_created INTEGER NOT NULL`, `parent_id TEXT`, `fork_session_id TEXT`); the real DDL's column order and any other constraint are not in the repository.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { readFileSync } from "node:fs"
import { createPlacementCheck } from "../src/dashboard-placement.js"
import { HOST_PROFILES } from "../src/host-version.js"
import { CHILD_SQL, isLookupSql, LOOKUP_SQL, placementLookup, type LookupExec, type LookupRequest, type LookupResult, type NativeRecord } from "../src/placement-lookup.js"
import { isPlacementSql, PLACEMENT_SQL, placementRowsSql, realPlacementHost, type PlacementHost, type PlacementReader, type PlacementResult, type PlacementRow, type PlacementUnavailable } from "../src/placement-reader.js"
import { createLookupProbe, DEFAULT_ROWS, disposeAllProbes, rebuildSessions, type ArmedLookup, type LookupProbe, type SessionRow, type SessionTable, type WorldFaults } from "./helpers/placement-lookup-probe.js"
import {
  ASKED, createFixture, descriptorsOf, disposeAllFixtures, evaluateGate, fileState, hashFiles, HOST_VERSIONS, ownLocks, PIN, PROJECT, recorder, useHostVersion, WORK,
  type Fixture, type FixtureOptions,
} from "./helpers/placement-wal-fixture.js"

const gate = evaluateGate()
const TAG = gate.mode === "evidence" ? "" : gate.mode === "rehearsal" ? " [REHEARSAL, NOT EVIDENCE]" : " [NOT RUN: evidence gate failed]"
// Every real-engine case drives the consumer's admission, so the consumer must be the pinned candidate too.
const suite = gate.mode === "off" || (gate.mode === "evidence" && !gate.consumerIsCandidate) ? describe.skip : describe
const consoleMethods = ["log", "info", "warn", "error", "debug", "trace"] as const
afterEach(() => { disposeAllProbes(); disposeAllFixtures() })

const text = (value: unknown) => JSON.stringify(value)
/** The released results as `{ id, state, slug? }` entries, in request order. Absence has no entry. */
const entriesOf = (results: LookupResult): { id: string; state: string; slug?: string }[] => [...results].map(([id, state]) => ({ id, ...state }))
const slugOf = (id: string, slug: string): { id: string; state: string; slug?: string } => ({ id, state: "slug", slug })
const mismatchOf = (id: string): { id: string; state: string; slug?: string } => ({ id, state: "mismatch" })

// ---------------------------------------------------------------------------------------------------------------------------------
// Pure contract (always runs; no SQLite). The adapter's public interface, a scripted `exec`, and the snapshot's rows as test input.

type Call = readonly [sql: string, params: readonly (string | number)[]]
const FULL_COLUMNS: readonly (readonly unknown[])[] = [
  ["id", "TEXT", 1], ["project_id", "TEXT", 0], ["workspace_id", "TEXT", 0], ["directory", "TEXT", 0], ["time_updated", "INTEGER", 0],
  ["slug", "TEXT", 0], ["time_created", "INTEGER", 0], ["parent_id", "TEXT", 0], ["fork_session_id", "TEXT", 0],
]
const withoutColumns = (...names: string[]) => FULL_COLUMNS.filter(column => !names.includes(String(column[0])))
const retyped = (name: string, type: string) => FULL_COLUMNS.map(column => (column[0] === name ? [name, type, 0] : column))
type RecordFacts = { created?: unknown; updated?: unknown; projectID?: unknown; directory?: unknown }
const record = (id: string, over: RecordFacts = {}): NativeRecord => ({
  id, projectID: "projectID" in over ? over.projectID : PROJECT, location: { directory: "directory" in over ? over.directory : WORK },
  time: { created: "created" in over ? over.created : 1, updated: "updated" in over ? over.updated : 100 },
})
const rowFor = (id: string, over: Partial<PlacementRow> = {}): PlacementRow => ({ id, projectID: PROJECT, workspaceType: "null", directory: WORK, timeUpdated: 100, ...over })
const ordinaryRequest = (...sessions: NativeRecord[]): LookupRequest => ({ kind: "ordinary", sessions })
const childRequest = (child: NativeRecord, parent: NativeRecord): LookupRequest => ({ kind: "reported-child", child, parent })
const available = (rows: readonly PlacementRow[]): PlacementResult => ({ available: true, rows, evidence: {} })

/** Drives one lookup in its two phases: inside the snapshot (the rows, the columns, the scripted `exec`), then `settle` with the reader's own result. */
function drive(request: LookupRequest, rows: readonly PlacementRow[], script: (call: Call) => readonly (readonly unknown[])[] = () => [], columns: readonly (readonly unknown[])[] = FULL_COLUMNS) {
  const calls: Call[] = []
  const exec: LookupExec = (sql, params) => { calls.push([sql, [...params]]); return script([sql, params]) }
  const lookup = placementLookup(request, PROJECT)
  const pending = lookup.inSnapshot({ ids: lookup.ids, rows, columns }, exec)
  return { lookup, pending, calls, settled: () => pending.settle(available(rows)) }
}
const coherent = (id: string) => [[`${id}-slug`, 0]]

describe("F2 placement lookup, adapter contract (scripted exec seam; no database; always runs)", () => {
  test("the two statements are exactly the fixed texts of ARS-024 section 8 rule 1: the native creation time is a bound predicate, the child shape binds the parent's time and the explicit fork filter; nothing else is accepted as them and the reader's allowlist refuses both", () => {
    expect(LOOKUP_SQL).toBe("SELECT CASE WHEN time_created = ?2 THEN slug END, time_created IS NOT NULL AND time_created <> ?2 FROM session_v2 WHERE id = ?1")
    expect(CHILD_SQL).toBe("SELECT CASE WHEN c.time_created = ?2 THEN c.slug END, c.time_created IS NOT NULL AND c.time_created <> ?2 FROM session_v2 c WHERE c.id = ?1 AND c.parent_id = ?3 AND c.fork_session_id IS NULL AND EXISTS (SELECT 1 FROM session_v2 p WHERE p.id = ?3 AND p.time_created = ?4)")
    for (const sql of [LOOKUP_SQL, CHILD_SQL]) {
      expect(isLookupSql(sql)).toBe(true)
      expect(isPlacementSql(sql)).toBe(false)
      expect(sql).toMatch(/CASE WHEN (?:c\.)?time_created = \?2 THEN (?:c\.)?slug END/) // a slug is selected only under the bound creation time
      expect(sql).not.toMatch(/\bp\.slug\b/) // the parent's slug is never projected
    }
    for (const variant of [
      "SELECT slug FROM session_v2 WHERE id = ? AND time_created = ?", // the ADR-014 3.1 shape: no mismatch signal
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

  test("the placement read is for exactly the request's Sessions: ordinary IDs once each in order, a reported child and its parent, nothing for a record without an ID; a read for any other list gives no statement at all", () => {
    const ids = (request: LookupRequest) => placementLookup(request, PROJECT).ids
    expect(ids(ordinaryRequest(record("b"), record("a"), record("b"), { projectID: PROJECT } as NativeRecord, { id: 7 } as NativeRecord))).toEqual(["b", "a"])
    expect(ids(childRequest(record("c"), record("p")))).toEqual(["c", "p"])
    expect(ids(childRequest(record("x"), record("x")))).toEqual(["x"])
    const request = ordinaryRequest(record("a"), record("b"))
    const lookup = placementLookup(request, PROJECT)
    for (const asked of [["a"], ["b", "a"], ["a", "b", "c"], []]) {
      const calls: Call[] = []
      const pending = lookup.inSnapshot({ ids: asked, rows: [rowFor("a"), rowFor("b")], columns: FULL_COLUMNS }, (sql, params) => { calls.push([sql, params]); return coherent("a") })
      expect(calls, asked.join()).toEqual([])
      expect(pending.admitted, asked.join()).toBeUndefined()
      expect(pending.settle(available([rowFor("a"), rowFor("b")])).size, asked.join()).toBe(0)
    }
  })

  test("no statement runs unless the existing admission is available: an unexpected row, a row older than its native record, an incomplete or conflicting native record, each voids the WHOLE snapshot for every ID", () => {
    const base = [rowFor("a"), rowFor("b")]
    const cases: [string, LookupRequest, readonly PlacementRow[]][] = [
      ["a row older than its native record", ordinaryRequest(record("a", { updated: 101 }), record("b")), base],
      ["an unexpected row", ordinaryRequest(record("a"), record("b")), [...base, rowFor("zzz")]],
      ["a native record without a numeric update time", ordinaryRequest(record("a", { updated: "100" }), record("b")), base],
      ["a native record with a fractional update time", ordinaryRequest(record("a", { updated: 100.5 }), record("b")), base],
      ["a native record without a directory", ordinaryRequest({ ...record("a"), location: {} }, record("b")), base],
      ["two records of one Session that disagree", ordinaryRequest(record("a"), record("b"), record("a", { updated: 99 })), base],
      ["a reported child whose parent's record is older than its row", childRequest(record("a"), record("b", { updated: 101 })), base],
    ]
    for (const [name, request, rows] of cases) {
      const run = drive(request, rows, () => coherent("a"))
      expect(run.pending.admitted, name).toBeUndefined()
      expect(run.calls, name).toEqual([])
      expect(run.settled().size, name).toBe(0)
    }
    // The permitted neighbours: a native update time NEWER than the row's is the same Session updated since the native read, and two agreeing records are one.
    const run = drive(ordinaryRequest(record("a", { updated: 99 }), record("b"), record("b")), base, () => coherent("x"))
    expect([...run.pending.admitted!].sort()).toEqual(["a", "b"])
    expect(run.calls.map(call => call[1][0])).toEqual(["a", "b"])
  })

  test("per-row admission is the existing predicate: a workspace, another project or another directory is refused (no statement for it), the others still run", () => {
    const rows = [rowFor("ok"), rowFor("placed", { workspaceType: "text" }), rowFor("foreign", { projectID: "prj_other" }), rowFor("moved", { directory: "/elsewhere" }), rowFor("nullproject", { projectID: null }), rowFor("gone")]
    const request = ordinaryRequest(...["ok", "placed", "foreign", "moved", "nullproject", "gone", "norow"].map(id => record(id)))
    const run = drive(request, rows.slice(0, 5), ({ 1: params }) => coherent(String(params[0])))
    expect([...run.pending.admitted!]).toEqual(["ok"])
    expect(run.calls).toEqual([[LOOKUP_SQL, ["ok", 1]]])
    expect(entriesOf(run.settled())).toEqual([slugOf("ok", "ok-slug")])
  })

  test("value validity at the boundaries: an ID must be a `uid`, a native creation time a safe non-negative integer; anything else is absence and is never bound", () => {
    const ids: [string, boolean][] = [["a", true], ["ses_0123456789", true], ["a".repeat(120), true], ["a".repeat(121), false], ["_a", false], ["a b", false], ["x') OR 1=1 --", false], ["a\u0000b", false]]
    const idRun = drive(ordinaryRequest(...ids.map(([id]) => record(id))), ids.map(([id]) => rowFor(id)), ({ 1: params }) => coherent(String(params[0])))
    expect(idRun.calls.map(call => call[1][0])).toEqual(ids.filter(([, ok]) => ok).map(([id]) => id))
    const times: [string, unknown, boolean][] = [
      ["zero", 0, true], ["one", 1, true], ["max_safe", Number.MAX_SAFE_INTEGER, true], ["two_53", Number.MAX_SAFE_INTEGER + 1, false], ["negative", -1, false], ["fraction", 1.5, false], ["nan", Number.NaN, false],
      ["infinity", Number.POSITIVE_INFINITY, false], ["text", "5", false], ["bigint", 5n, false], ["null", null, false], ["missing", undefined, false], ["bytes", new Uint8Array(1), false],
    ]
    const timeRun = drive(ordinaryRequest(...times.map(([name, created]) => record(name, { created }))), times.map(([name]) => rowFor(name)), ({ 1: params }) => coherent(String(params[0])))
    expect(timeRun.calls.map(call => call[1][0])).toEqual(times.filter(([, , ok]) => ok).map(([name]) => name))
  })

  test("numeric binding is modelled as it is: the native creation time reaches the statement as a NUMBER (never text), the ID as a string, in the order the statement numbers them", () => {
    const ordinary = drive(ordinaryRequest(record("a", { created: 0 }), record("b", { created: Number.MAX_SAFE_INTEGER }), record("c", { created: 1_700_000_000_000 })), [rowFor("a"), rowFor("b"), rowFor("c")], ({ 1: params }) => coherent(String(params[0])))
    expect(ordinary.calls).toEqual([[LOOKUP_SQL, ["a", 0]], [LOOKUP_SQL, ["b", Number.MAX_SAFE_INTEGER]], [LOOKUP_SQL, ["c", 1_700_000_000_000]]])
    for (const [, params] of ordinary.calls) { expect(typeof params[0]).toBe("string"); expect(typeof params[1]).toBe("number") }
    const child = drive(childRequest(record("c", { created: 11 }), record("p", { created: 10 })), [rowFor("c"), rowFor("p")], () => coherent("c"))
    expect(child.calls).toEqual([[CHILD_SQL, ["c", 11, "p", 10]]]) // ?1 child, ?2 its time, ?3 parent, ?4 its time
    expect(child.calls[0]![1].map(value => typeof value)).toEqual(["string", "number", "string", "number"])
  })

  test("two records of one ID that disagree on ANY fact (creation time included) are not one observation: the lookup is a CONFLICT, no statement runs for any ID, and nothing is released; agreeing records are one", () => {
    // Absence is evidence ("no such Session"); a contradiction is not, so it is never turned into absence for that ID or for the others.
    const created = drive(ordinaryRequest(record("a", { created: 1 }), record("b", { created: 2 }), record("a", { created: 3 })), [rowFor("a"), rowFor("b")], ({ 1: params }) => coherent(String(params[0])))
    expect(created.pending.conflict).toBe(true)
    expect(created.calls).toEqual([])
    expect(created.settled().size).toBe(0)
    for (const [name, other] of [["project", { projectID: "prj_other" }], ["directory", { directory: "/elsewhere" }], ["update time", { updated: 99 }], ["creation time", { created: 3 }]] as const) {
      const run = drive(ordinaryRequest(record("a"), record("b"), record("a", other)), [rowFor("a"), rowFor("b")], ({ 1: params }) => coherent(String(params[0])))
      expect(run.pending.conflict, name).toBe(true)
      expect(run.calls, name).toEqual([])
      expect(run.settled().size, name).toBe(0)
    }
    const agreeing = drive(ordinaryRequest(record("a", { created: 3 }), record("a", { created: 3 })), [rowFor("a")], () => coherent("a"))
    expect(agreeing.pending.conflict).toBe(false)
    expect(agreeing.calls).toEqual([[LOOKUP_SQL, ["a", 3]]])
    expect(drive(childRequest(record("c", { created: 1 }), record("c", { created: 2 })), [rowFor("c")], () => coherent("c")).pending.conflict).toBe(true) // the same ID as child and parent, disagreeing
  })

  test("declarations: TEXT slug and INTEGER time_created (ARS-023 H2), plus TEXT parent_id and fork_session_id for the child statement; case-insensitive; anything else gives no statement", () => {
    const ordinary = (columns: readonly (readonly unknown[])[]) => drive(ordinaryRequest(record("a")), [rowFor("a")], () => coherent("a"), columns).calls.length
    const reported = (columns: readonly (readonly unknown[])[]) => drive(childRequest(record("c"), record("p")), [rowFor("c"), rowFor("p")], () => coherent("c"), columns).calls.length
    expect(ordinary(FULL_COLUMNS)).toBe(1)
    expect(reported(FULL_COLUMNS)).toBe(1)
    expect(ordinary([["slug", "text", 0], ["time_created", "integer", 0]])).toBe(1)
    for (const [name, columns] of [
      ["no slug", withoutColumns("slug")], ["no time_created", withoutColumns("time_created")], ["slug INTEGER", retyped("slug", "INTEGER")], ["slug untyped", retyped("slug", "")],
      ["time_created TEXT", retyped("time_created", "TEXT")], ["time_created REAL", retyped("time_created", "REAL")], ["time_created NUMERIC", retyped("time_created", "NUMERIC")], ["no columns at all", []],
    ] as const) {
      expect(ordinary(columns), name).toBe(0)
      expect(reported(columns), name).toBe(0)
    }
    for (const [name, columns] of [["no parent_id", withoutColumns("parent_id")], ["no fork_session_id", withoutColumns("fork_session_id")], ["parent_id INTEGER", retyped("parent_id", "INTEGER")], ["fork_session_id INTEGER", retyped("fork_session_id", "INTEGER")]] as const) {
      expect(reported(columns), name).toBe(0)
      expect(ordinary(columns), name).toBe(1) // the ordinary statement does not need the child columns
    }
  })

  test("a row is judged by two columns only: a flag of 1 is the private mismatch (no slug), a flag of 0 is a slug if valid, else absence; no row is absence; and V34: a slug containing U+FFFD is absence", () => {
    const slugs: [string, unknown, boolean][] = [
      ["plain", "calm-heron", true], ["one unit", "a", true], ["256 units", "s".repeat(256), true], ["257 units", "s".repeat(257), false], ["empty", "", false], ["NUL alone", "\u0000", false], ["NUL inside", "a\u0000b", false],
      ["128 astral", "😀".repeat(128), true], ["129 astral", "😀".repeat(129), false], ["space", " ", true], ["lone high", "\ud800", false], ["lone low inside", "a\udc00b", false], ["reversed pair", "\udbff\ud800", false],
      ["a pair", "😀", true], ["high at end", "x\ud83d", false], ["number", 5, false], ["fraction", 1.5, false], ["null", null, false], ["bytes", new Uint8Array([97]), false],
      // V34: SQLite returns ill-formed stored bytes decoded to U+FFFD; a text that contains it is a lossy input whether it was decoded or stored.
      ["U+FFFD alone (decoded ill-formed byte)", "\uFFFD", false], ["three U+FFFD (a decoded ill-formed surrogate encoding)", "\uFFFD\uFFFD\uFFFD", false], ["a genuine U+FFFD inside", "a\uFFFDb", false], ["U+FFFD at the end", "ab\uFFFD", false],
      ["U+FFFE is not U+FFFD", "a￾b", true], ["U+FFFC is not U+FFFD", "a￼b", true],
    ]
    const ids = slugs.map((_, index) => `s${index}`)
    const run = drive(ordinaryRequest(...ids.map(id => record(id))), ids.map(id => rowFor(id)), ({ 1: params }) => [[slugs[ids.indexOf(String(params[0]))]![1], 0]])
    expect(entriesOf(run.settled()), "released").toEqual(slugs.flatMap(([, value, ok], index) => (ok ? [slugOf(`s${index}`, value as string)] : [])))
    const shapes = drive(ordinaryRequest(record("flag1"), record("flag0null"), record("none")), [rowFor("flag1"), rowFor("flag0null"), rowFor("none")], ({ 1: params }) => ({ flag1: [[null, 1]], flag0null: [[null, 0]], none: [] } as Record<string, unknown[][]>)[String(params[0])]!)
    expect(entriesOf(shapes.settled())).toEqual([mismatchOf("flag1")])
  })

  test("a result is a slug or the bare mismatch state: no creation time, and a row that projects a slug WITH a mismatch is a contradiction that voids the read", () => {
    const secret = "slug-that-must-not-be-projected"
    const rows = [rowFor("a")]
    expect(text(entriesOf(drive(ordinaryRequest(record("a", { created: 7 })), rows, () => [[null, 1]]).settled()))).toBe('[{"id":"a","state":"mismatch"}]')
    for (const mixed of [[[secret, 1]], [[secret, 1], [secret, 1]]]) {
      const run = drive(ordinaryRequest(record("a")), rows, () => mixed)
      expect(run.settled().size).toBe(0)
      expect(text([...run.settled()])).not.toContain(secret)
    }
    const long = drive(ordinaryRequest(record("a", { created: 1_700_000_000_000 })), rows, () => [[secret.repeat(20), 0]])
    expect(text([...long.settled()])).not.toContain(secret) // an invalid slug (257+ units) never crosses
  })

  test("a contradiction or a failure makes EVERY result of the read absent, even those already read: two rows for a primary key, a row of another shape, a flag that is not 0 or 1, an exception from preparing or stepping; no further statement runs", () => {
    const rows = [rowFor("a"), rowFor("b"), rowFor("c")]
    const bad: [string, (id: string) => readonly (readonly unknown[])[]][] = [
      ["a repeated row", () => [["s", 0], ["s", 0]]], ["a repeated row, different values", () => [["s", 0], [null, 1]]], ["an empty row", () => [[]]], ["a one-column row", () => [["s"]]],
      ["a three-column row", () => [["s", 0, 1]]], ["a non-array row", () => [{ slug: "s" } as never]], ["a flag of 2", () => [["s", 2]]], ["a flag of null", () => [["s", null]]], ["a flag of true", () => [["s", true]]],
      ["a thrown prepare or step", () => { throw new Error("injected: busy") }],
    ]
    for (const [name, second] of bad) {
      const run = drive(ordinaryRequest(record("a"), record("b"), record("c")), rows, ({ 1: params }) => (params[0] === "b" ? second("b") : coherent(String(params[0]))))
      expect(run.settled().size, name).toBe(0)
      expect(run.calls.map(call => call[1][0]), name).toEqual(["a", "b"]) // a stops at the failure; the third ID is never run
    }
    const reported = drive(childRequest(record("c"), record("p")), [rowFor("c"), rowFor("p")], () => [["s", 0], ["s", 0]])
    expect(reported.settled().size).toBe(0)
    // Absence per ID is not a failure: no row, a NULL slug and an invalid slug leave the others released.
    const absent = drive(ordinaryRequest(record("a"), record("b"), record("c")), rows, ({ 1: params }) => (params[0] === "a" ? [] : params[0] === "b" ? [[null, 0]] : coherent("c")))
    expect(entriesOf(absent.settled())).toEqual([slugOf("c", "c-slug")])
  })

  test("a reported-child request runs ONLY the guarded statement, once, and only when the child AND its parent are admitted in the same snapshot, both IDs are valid and both native creation times are valid; the parent's slug is never asked for", () => {
    // The snapshot holds exactly the rows the request names (a row for any other ID voids the whole snapshot); "norow..." IDs have none, "placed" is in a workspace.
    const rowsOf = (request: LookupRequest) => placementLookup(request, PROJECT).ids.filter(id => !id.startsWith("norow")).map(id => rowFor(id, id === "placed" ? { workspaceType: "text" } : {}))
    const run = (request: LookupRequest) => drive(request, rowsOf(request), () => coherent("c"))
    const positive = run(childRequest(record("c", { created: 11 }), record("p", { created: 10 })))
    expect(positive.calls).toEqual([[CHILD_SQL, ["c", 11, "p", 10]]])
    expect(entriesOf(positive.settled())).toEqual([slugOf("c", "c-slug")])
    for (const [name, request] of [
      ["child not admitted", childRequest(record("placed"), record("p"))],
      ["parent not admitted", childRequest(record("c"), record("placed"))],
      ["requested-but-absent child (no row)", childRequest(record("norow"), record("p"))],
      ["requested-but-absent parent (no row)", childRequest(record("c"), record("norow"))],
      ["invalid child ID", childRequest(record("x') OR 1=1 --"), record("p"))],
      ["invalid parent ID", childRequest(record("c"), record("a\u0000b"))],
      ["invalid child time", childRequest(record("c", { created: "11" }), record("p"))],
      ["invalid parent time", childRequest(record("c"), record("p", { created: -1 }))],
      ["missing child time", childRequest(record("c", { created: undefined }), record("p"))],
    ] as const) {
      const out = run(request)
      expect(out.calls, name).toEqual([])
      expect(out.settled().size, name).toBe(0)
    }
    // The ordinary statement is not a way to read the child: no request kind runs both.
    for (const request of [childRequest(record("c"), record("p")), ordinaryRequest(record("c"), record("p"))]) {
      const kinds = new Set(run(request).calls.map(call => call[0]))
      expect(kinds.size).toBe(1)
      expect([...kinds][0]).toBe(request.kind === "ordinary" ? LOOKUP_SQL : CHILD_SQL)
    }
  })

  test("V35: whatever the guarded statement says about the PARENT, the result is about the child alone: no row (a stale parent time, another parent, a fork) is absence, and no entry ever names the parent", () => {
    const rows = [rowFor("c"), rowFor("p")]
    const stale = drive(childRequest(record("c", { created: 11 }), record("p", { created: 9 })), rows, () => [])
    expect(stale.calls).toEqual([[CHILD_SQL, ["c", 11, "p", 9]]])
    expect(stale.settled().size).toBe(0)
    const mismatch = drive(childRequest(record("c", { created: 12 }), record("p", { created: 10 })), rows, () => [[null, 1]])
    expect(entriesOf(mismatch.settled())).toEqual([mismatchOf("c")]) // the CHILD's own stored time differs
    expect([...mismatch.settled().keys()]).toEqual(["c"])
  })

  test("R8 settle: results are kept only for IDs both decisions admitted, any difference between the decisions discards every result, a refused placement releases nothing, and placement never depends on the lookup", () => {
    const rows = [rowFor("a"), rowFor("b")]
    const request = ordinaryRequest(record("a"), record("b"))
    const run = drive(request, rows, ({ 1: params }) => coherent(String(params[0])))
    expect(entriesOf(run.pending.settle(available(rows)))).toEqual([slugOf("a", "a-slug"), slugOf("b", "b-slug")])
    const stricter = available([rowFor("a", { projectID: "prj_other" }), rowFor("b")]) // after close the reader's rows refuse a
    const unavailable = available([rowFor("a", { timeUpdated: 1 }), rowFor("b")]) // after close a row is older than its native record: the whole decision is unavailable
    const looser = available([rowFor("a"), rowFor("b"), rowFor("zzz")]) // an unexpected row after close
    for (const [name, placement] of [["after-close refuses an admitted ID", stricter], ["after-close is unavailable", unavailable], ["after-close has an unexpected row", looser]] as const) {
      expect(run.pending.settle(placement).size, name).toBe(0)
    }
    const refused: PlacementResult = { available: false, reason: "close-failed", latched: true, evidence: {} }
    expect(run.pending.settle(refused).size).toBe(0)
    // The reverse disagreement: the snapshot's decision is unavailable and the after-close one is not.
    const inverse = drive(ordinaryRequest(record("a", { updated: 101 }), record("b")), rows, ({ 1: params }) => coherent(String(params[0])))
    expect(inverse.pending.admitted).toBeUndefined()
    expect(inverse.pending.settle(available([rowFor("a", { timeUpdated: 101 }), rowFor("b")])).size).toBe(0)
    // Two unavailable decisions agree, and release nothing because nothing ran.
    expect(inverse.pending.settle(unavailable).size).toBe(0)
    // Positive control after every negative, on a fresh lookup of the same request.
    expect(drive(request, rows, ({ 1: params }) => coherent(String(params[0]))).settled().size).toBe(2)
  })

  test("the module is bounded and reached only through the reader: only src/placement-reader.ts imports it, it imports only the pure admission and the ID validator (never the reader or the consumer), it holds no state, does no I/O and logs nothing", () => {
    const root = new URL("..", import.meta.url).pathname
    const files = [...new Bun.Glob("src/**/*.ts").scanSync(root), "server.ts"]
    const importers = files.filter(file => /from\s+"[^"]*placement-lookup(\.js)?"/.test(readFileSync(root + file, "utf8")))
    expect(importers).toEqual(["src/placement-reader.ts"])
    const source = readFileSync(root + "src/placement-lookup.ts", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")
    expect([...source.matchAll(/^import .*$/gm)].map(match => match[0])).toEqual(['import { admitSnapshot, collectNativeFacts, SNAPSHOT_IDS, type AdmissionRow, type AdmissionScope, type NativeRecord } from "./placement-admission.js"', 'import { uid } from "./model.js"'])
    expect(source).not.toMatch(/dashboard-placement|createPlacementCheck/)
    expect(source).not.toMatch(/placement-reader|bindPlacementReader|PLACEMENT_SQL|placement-qualification|injectPlacementFault|bun:|node:|process\.|console\.|Database|\bfs\b|setTimeout|JSON\.|Bun\./)
    expect(source).not.toMatch(/^(let|var|export let|const \w+ = new (Map|Set))/m)
    expect(source).not.toMatch(/\bawait\b|\basync\b/)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Real SQLite, inside the real reader's snapshot

const NATIVE_UPDATED: Readonly<Record<string, number>> = { ses_ok: 100, ses_new: 200, ses_placed: 200, ses_moved: 200, ses_foreign: 200, ses_gone: 200 }
/** What the native side says each Session's `time.created` is: the registry `build` fills from the rows, so a native record is coherent with its row unless a test says otherwise. */
const CREATED = new Map<string, number>()
const createdOf = (id: string) => CREATED.get(id) ?? 1
const native = (id: string, over: Record<string, unknown> = {}) => ({ id, projectID: PROJECT, location: { directory: WORK }, time: { created: createdOf(id), updated: NATIVE_UPDATED[id] ?? 100 }, ...over })
const natives = (ids: readonly string[] = ASKED) => ids.map(id => native(id))
const ordinary = (ids: readonly string[] = ASKED, records: readonly NativeRecord[] = natives(ids)): LookupRequest => ({ kind: "ordinary", sessions: records })
const reported = (child: string, parent: string, over: { child?: NativeRecord; parent?: NativeRecord } = {}): LookupRequest => ({ kind: "reported-child", child: over.child ?? native(child), parent: over.parent ?? native(parent) })
const ADMITTED = ["ses_ok", "ses_new"] as const
const SENSITIVE = ["brave-otter", "calm-heron", "quiet-fox", "red-lynx", "gold-owl", "1700000000000", "1700000100000"]
const arm = (request: LookupRequest, over: Partial<ArmedLookup> = {}): ArmedLookup => ({ request, projectID: PROJECT, ...over })
/** The IDs the placement read must be asked for: exactly the request's. */
const askedFor = (request: LookupRequest) => placementLookup(request, PROJECT).ids
/** One armed read of exactly the request's Sessions. */
const lookup = (probe: LookupProbe, reader: PlacementReader, request: LookupRequest, over: Partial<ArmedLookup> = {}, world?: WorldFaults) => probe.read(reader, askedFor(request), arm(request, over), world)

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
function expectAvailable(result: PlacementResult) {
  if (!result.available) throw new Error(`expected an available placement read, got ${result.reason} (latched ${result.latched})`)
  return result
}
/** The existing admission over a result the reader returned, as an independent after-close oracle: the production function, fed one placement read. */
function existingDecision(result: PlacementResult, records: readonly NativeRecord[], ids: readonly string[]): readonly string[] | undefined {
  const stub: PlacementReader = { engine: {}, read: asked => (asked.join() === ids.join() ? result : { available: false, reason: "invalid-ids", latched: false, evidence: {} }), dispose: () => {}, state: () => "ready" }
  const verdict = createPlacementCheck({ reader: () => stub, projectID: PROJECT, report: () => {} })(records)
  return verdict.available ? [...verdict.admitted].sort() : undefined
}
const COMMON_STATEMENTS = (idCount: number) => [PLACEMENT_SQL.queryOnly, PLACEMENT_SQL.busyTimeout, PLACEMENT_SQL.trustedSchema, PLACEMENT_SQL.journalSizeLimit, PLACEMENT_SQL.begin, PLACEMENT_SQL.migrations, PLACEMENT_SQL.workspaceColumns, PLACEMENT_SQL.sessionColumns, placementRowsSql(idCount)]

for (const version of HOST_VERSIONS) {
  suite(`F2 placement lookup in the real placement snapshot, host profile ${version} (fixture)${TAG}`, () => {
    beforeEach(() => useHostVersion(version))
    const expectPlacementUnchanged = (placement: PlacementResult, baseline: PlacementResult) => expect(text(placement)).toBe(text(baseline))

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R1 placement output is byte-identical with the optional statements on, off, and failing without a latch", () => {
      test(`positive: the existing admission inside the transaction admits ses_ok and ses_new; they get their inputs; the placement answer is byte-identical to a plain read${TAG}`, async () => {
        const fixture = build()
        const plain = await bindPlain(fixture)
        const { probe, reader, rec } = await bindProbe(fixture)
        const baseline = expectAvailable(plain.reader.read(ASKED))
        const { placement, results, inSnapshot, lookup: outcome } = lookup(probe, reader, ordinary())
        expect(entriesOf(results)).toEqual([slugOf("ses_ok", "brave-otter"), slugOf("ses_new", "calm-heron")])
        expect(outcome).toMatchObject({ available: true })
        expect(inSnapshot).toBe(true)
        expectPlacementUnchanged(placement, baseline)
        expect(Object.keys(expectAvailable(placement).evidence).sort()).toEqual(Object.keys(baseline.evidence).sort()) // no new evidence property
        expect(placement).toMatchObject({ available: true, evidence: { sqliteVersion: PIN.sqlite, persistWal: { setStatus: 0, queryStatus: 0, flag: 1 }, journalSizeLimit: -1 } })
        // One statement run per admitted ID, each time bound with that ID's own native creation time (a number), prepared and finalized by the composition's exec.
        expect(probe.stats()).toEqual({ prepared: 2, finalized: 2, bound: [["ses_ok", 1_700_000_000_000], ["ses_new", 1_700_000_100_000]], sql: [LOOKUP_SQL, LOOKUP_SQL] })
        expect(probe.engineRows()).toEqual([[["brave-otter", 0]], [["calm-heron", 0]]]) // the engine projected the slug and the mismatch flag only; the creation time never left SQL
        expect(rec.statements).toEqual([...COMMON_STATEMENTS(ASKED.length), LOOKUP_SQL, LOOKUP_SQL, PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit])
        // R8 on the baseline fixture: the statements ran for exactly the IDs the existing after-close decision (the production function over the reader's own result) admits.
        expect(existingDecision(placement, natives(), ASKED)).toEqual([...ADMITTED].sort())
        expect([...new Set(probe.stats().bound.map(call => call[0]))].sort()).toEqual([...ADMITTED].sort())
        expect(reader.state()).toBe("ready")
      })

      test(`off, on, failing at prepare, failing at run, contradictory rows, no row at all and an unavailable admission all leave the placement answer byte-identical, unlatched${TAG}`, async () => {
        const fixture = build()
        const plain = await bindPlain(fixture)
        const { probe, reader } = await bindProbe(fixture)
        const baseline = text(expectAvailable(plain.reader.read(ASKED)))
        const olderThanNative = ordinary(ASKED, natives().map(item => (item.id === "ses_ok" ? native("ses_ok", { time: { created: 1, updated: 9999 } }) : item)))
        const variants: [string, ArmedLookup | undefined, readonly string[], number][] = [
          ["off", undefined, [], 0],
          ["on", arm(ordinary()), ["ses_ok", "ses_new"], 2],
          ["prepare fails", arm(ordinary(), { statement: { prepare: new Error("injected prepare") } }), [], 0],
          ["run fails", arm(ordinary(), { statement: { values: new Error("injected run") } }), [], 1],
          ["extra row", arm(ordinary(), { statement: { rows: rows => [...rows, ["quiet-fox"]] } }), [], 1],
          ["malformed row", arm(ordinary(), { statement: { rows: () => [["a", "b"]] } }), [], 1],
          ["no row at all (every predicate selects nothing)", arm(ordinary(), { statement: { rows: () => [] } }), [], 2],
          ["admission unavailable (older than native)", arm(olderThanNative), [], 0],
        ]
        for (const [name, armed, released, executions] of variants) {
          const before = probe.stats().bound.length
          const { placement, results } = probe.read(reader, ASKED, armed)
          expect(text(placement), name).toBe(baseline)
          expect([...results.keys()], name).toEqual([...released])
          expect(probe.stats().bound.length - before, name).toBe(executions) // how many statements were actually run, so a contained failure is told from absence
          expect(reader.state(), name).toBe("ready")
        }
        // The reader is still the same reader after all of this:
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
        const first = lookup(probe, reader, ordinary(asked))
        expect(committed).toBe(true)
        expect(entriesOf(first.results)).toEqual([
          slugOf("ses_ok", "brave-otter"), // not 'changed-slug'
          slugOf("ses_new", "calm-heron"), // still admitted: its placement is judged in the snapshot
        ]) // ses_late did not exist in that snapshot: no row, not admitted, no entry
        expect(expectAvailable(first.placement).rows.map(row => row.id).sort()).toEqual(["ses_foreign", "ses_moved", "ses_new", "ses_ok", "ses_placed"])
        rec.hooks.afterValues = undefined
        // The native side still holds the old creation time of ses_ok and a default one for ses_late: the snapshot now says 7 and 9, so the CASE yields no slug and the
        // mismatch flag is set: the private `mismatch` result, and no slug out of SQL.
        const seen = probe.engineRows().length
        const stale = lookup(probe, reader, ordinary(asked))
        expect(entriesOf(stale.results)).toEqual([mismatchOf("ses_ok"), mismatchOf("ses_late")]) // stored and non-null, so a positive mismatch, not absence
        expect(probe.engineRows().slice(seen)).toEqual([[[null, 1]], [[null, 1]]]) // the engine itself projected no slug
        CREATED.set("ses_ok", 7); CREATED.set("ses_late", 9)
        const second = lookup(probe, reader, ordinary(asked))
        expect(entriesOf(second.results)).toEqual([slugOf("ses_ok", "changed-slug"), slugOf("ses_late", "late-owl")]) // ses_new is now placed in a workspace: refused, so no entry and no read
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
      // ARS-026 E10: the one migration-table fact that refuses is more than 1,000 rows (no ID list is compared).
      const overfull = () => Array.from({ length: 1001 }, (_, index) => [`m${index}`])
      const unreadableAfterClose = (flags: Flags) => ({ descriptorTargets: () => { if (flags.descriptorsThrow) throw new Error("unreadable"); return real.descriptorTargets() } })
      const lockLossAfterClose = (flags: Flags) => ({ locks: () => (flags.locksLost ? dropOwnLocks(real.locks()) : real.locks()) })
      const dropOwnLocks = (lockText: string) => lockText.split("\n").filter(line => !new RegExp(`\\s${process.pid}\\s`).test(line)).join("\n")

      const cases: readonly Case[] = [
        { name: "baseline (nothing wrong)", expected: "available" },
        // closure and cleanup (latching)
        { name: "a finalize that throws during the snapshot (migrations statement)", world: { finalizeThrow: { [PLACEMENT_SQL.migrations]: new Error("injected finalize") } }, expected: { reason: "lifecycle-failure", latched: true } },
        { name: "a finalize that throws on the placement rows statement", world: { finalizeThrow: { "@rows": new Error("injected finalize") } }, expected: { reason: "lifecycle-failure", latched: true } },
        { name: "a finalize that throws on the journal-mode statement", world: { finalizeThrow: { [PLACEMENT_SQL.journalMode]: new Error("injected finalize") } }, expected: { reason: "lifecycle-failure", latched: true } },
        { name: "a rollback that throws after a refused snapshot", world: { rows: { [PLACEMENT_SQL.migrations]: overfull }, valuesThrow: { [PLACEMENT_SQL.rollback]: new Error("injected rollback") } }, expected: { reason: "lifecycle-failure", latched: true } },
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
        { name: "a migration table of 1,001 rows (ARS-026 E10)", world: { rows: { [PLACEMENT_SQL.migrations]: overfull } }, expected: { reason: "migration-table", latched: false } },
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

      type ProbeRun = Readonly<{ placement: PlacementResult; released: readonly string[]; reached: boolean; statements: number }>
      type Run = Readonly<{ first: ProbeRun; second: ProbeRun; state: string; opens: number; engineFailure: string | undefined }>
      const normalize = (result: PlacementResult) => {
        const copy = JSON.parse(JSON.stringify(result))
        delete copy.evidence?.files // the file identities differ between the two fixtures; everything else must not
        return JSON.stringify(copy)
      }
      async function run(c: Case, withOptional: boolean): Promise<Run> {
        const fixture = c.fixture ? c.fixture() : build()
        const flags: Flags = { descriptorsThrow: false, locksLost: false }
        // ARS-026 E7: owner setup proves the live connection on the real host, so a host fault of a case applies from the first read on, not at setup.
        let live = false
        const override = c.host?.(flags)
        const gated = override && Object.fromEntries(Object.entries(override).map(([key, fault]) =>
          [key, (...args: unknown[]) => (live ? (fault as (...a: unknown[]) => unknown) : (real[key as keyof PlacementHost] as (...a: unknown[]) => unknown))(...args)])) as Partial<PlacementHost>
        const { probe, reader, rec } = await bindProbe(fixture, gated, c.probeOptions)
        live = true
        c.before?.(reader)
        const ids = c.ids ?? ASKED
        const armed = withOptional ? arm(ordinary(ids)) : undefined
        const one = (faults?: WorldFaults): ProbeRun => {
          const before = rec.statements.length, optionalBefore = probe.stats().prepared
          const result = probe.read(reader, ids, armed, faults)
          return { placement: result.placement, released: [...result.results.keys()], reached: rec.statements.slice(before).includes(PLACEMENT_SQL.journalMode), statements: probe.stats().prepared - optionalBefore }
        }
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
          // What the optional read does with it: statements run only when the reader reached the optional point (before the journal-mode check, which every such read then prepares),
          // and results are released only when placement succeeded.
          const placed = withOptional.first.placement.available
          if (!withOptional.first.reached) expect(withOptional.first.statements).toBe(0)
          if (placed) expect(withOptional.first.released).toEqual(["ses_ok", "ses_new"])
          else expect(withOptional.first.released).toEqual([]) // withheld, whatever it read
          // And the lookup-free arm never produced anything optional.
          expect(without.first.statements).toBe(0)
          expect(without.first.released).toEqual([])
        })
      }

      test(`the optional statement's own finalize failing is a finalize failure of the connection: lifecycle-failure, latched, the connection closed, nothing released, the next read refuses without opening${TAG}`, async () => {
        for (const kind of ["ordinary", "reported-child"] as const) {
          const fixture = build([...DEFAULT_ROWS, { id: "ses_kid", updated: 100, parent: "ses_ok", slug: "kid-slug", time: 5 }])
          const { probe, reader, rec } = await bindProbe(fixture)
          const before = { wal: descriptorsOf(fixture.wal).length, shm: descriptorsOf(fixture.shm).length }
          const request = kind === "ordinary" ? ordinary([...ASKED, "ses_kid"]) : reported("ses_kid", "ses_ok")
          const statement = { finalize: new Error("injected finalize") }
          const { placement, results, inSnapshot } = lookup(probe, reader, request, { statement })
          expect(placement, kind).toMatchObject({ available: false, reason: "lifecycle-failure", latched: true })
          expect(placement).not.toHaveProperty("rows")
          expect(inSnapshot).toBe(true) // the statements did run: the failure is a cleanup failure, not an absence
          expect(probe.stats().prepared).toBe(1) // the reader latched at the first failed finalize and prepared nothing more on that connection (an ordinary request had three IDs to read)
          expect(results.size).toBe(0)
          expect(probe.stats().finalized).toBe(probe.stats().prepared) // the engine did finalize every optional statement; the reader is told a finalize failed
          expect({ wal: descriptorsOf(fixture.wal).length, shm: descriptorsOf(fixture.shm).length }).toEqual(before) // and the placement connection was closed regardless
          const opens = rec.opens.length
          expect(lookup(probe, reader, ordinary([...ASKED, "ses_kid"])).placement).toMatchObject({ available: false, reason: "latched", latched: true })
          expect(rec.opens.length).toBe(opens)
          disposeAllFixtures()
        }
      })

      test(`optional failures are contained and never latch; mandatory cleanup failures latch and withhold everything: the two classes, side by side${TAG}`, async () => {
        const stale = ordinary(ASKED, natives().map(item => (item.id === "ses_ok" ? native("ses_ok", { time: { created: 5, updated: 100 } }) : item)))
        const optional: [string, ArmedLookup, readonly string[]][] = [
          ["prepare fails", arm(ordinary(), { statement: { prepare: new Error("p") } }), []],
          ["run fails", arm(ordinary(), { statement: { values: new Error("v") } }), []],
          ["contradictory rows", arm(ordinary(), { statement: { rows: rows => [...rows, ...rows] } }), []],
          ["admission unavailable (a native record without a directory)", arm(ordinary(ASKED, natives().map(item => (item.id === "ses_ok" ? native("ses_ok", { location: {} }) : item)))), []],
          ["native records in conflict", arm(ordinary(ASKED, [...natives(), native("ses_ok", { time: { created: 1, updated: 101 } })])), []],
          ["incoherent time (the private mismatch, which is an entry)", arm(stale), ["ses_ok", "ses_new"]],
          ["child statement fails", arm(reported("ses_new", "ses_ok"), { statement: { values: new Error("v") } }), []],
        ]
        const fixture = build()
        const plain = await bindPlain(fixture)
        const { probe, reader } = await bindProbe(fixture)
        for (const [name, armed, released] of optional) {
          const { placement, results } = probe.read(reader, askedFor(armed.request), armed)
          expect(text(placement), name).toBe(text(expectAvailable(plain.reader.read(askedFor(armed.request))))) // the plain read of the same Sessions
          expect(placement, name).toMatchObject({ available: true })
          expect([...results.keys()], name).toEqual([...released])
          expect(reader.state(), name).toBe("ready")
        }
        expect(probe.stats().prepared).toBe(probe.stats().finalized)
        const mandatory: [string, ArmedLookup, WorldFaults, string][] = [
          ["the optional statement's finalize fails", arm(ordinary(), { statement: { finalize: new Error("f") } }), {}, "lifecycle-failure"],
          ["the close is refused", arm(ordinary()), { close: "refuse-once" }, "close-failed"],
          ["the connection is left open", arm(ordinary()), { close: "leak" }, "close-residue"],
        ]
        for (const [name, armed, world, reason] of mandatory) {
          const other = build()
          const second = await bindProbe(other)
          const { placement, results, inSnapshot } = second.probe.read(second.reader, ASKED, armed, world)
          expect(placement, name).toMatchObject({ available: false, reason, latched: true })
          expect(inSnapshot, name).toBe(true) // the statements ran and read slugs ...
          expect(second.probe.engineRows().length, name).toBeGreaterThan(0)
          expect(results.size, name).toBe(0) // ... and none is released
          expect(second.reader.state(), name).toBe("latched")
          second.probe.releaseLeaked()
          disposeAllFixtures()
        }
      })

      test(`a real residue on R-wal while the optional read succeeded: close-residue, latched, withheld; closing the connection restores the descriptor count${TAG}`, async () => {
        const fixture = build()
        const { probe, reader } = await bindProbe(fixture)
        const before = descriptorsOf(fixture.wal).length
        const { placement, results } = lookup(probe, reader, ordinary(), {}, { close: "leak" })
        try {
          expect(placement).toMatchObject({ available: false, reason: "close-residue", latched: true })
          expect(results.size).toBe(0)
          expect(descriptorsOf(fixture.wal).length).toBe(before + 1) // the real descriptor the reader's release check saw
          expect(placement.evidence.release!.wal.after).toBe(placement.evidence.release!.wal.before + 1)
          expect(probe.stats()).toMatchObject({ prepared: 2, finalized: 2 }) // the optional statements themselves were finalized: the residue is the connection, not a statement
        } finally {
          expect(probe.releaseLeaked()).toBe(1)
        }
        expect(descriptorsOf(fixture.wal).length).toBe(before)
        expect(reader.state()).toBe("latched") // closing it by hand does not un-latch the owner's source
      })

      test(`a failing optional statement together with a refused close: the cleanup outcome is the one reported, and nothing is released${TAG}`, async () => {
        const fixture = build()
        const { probe, reader } = await bindProbe(fixture)
        const { placement, results } = lookup(probe, reader, ordinary(), { statement: { values: new Error("injected run failure") } }, { close: "refuse-once" })
        expect(placement).toMatchObject({ available: false, reason: "close-failed", latched: true })
        expect(results.size).toBe(0)
      })

      test(`something that is not a request never throws, opens no connection and prepares nothing: an unavailable placement with no IDs, and a lookup that says why${TAG}`, async () => {
        const fixture = build()
        const { probe, reader, rec } = await bindProbe(fixture)
        const shared = reader
        for (const bad of [null, undefined, {}, { kind: "ordinary" }, { kind: "ordinary", sessions: null }, { kind: "reported-child" }, { kind: "bogus" }, "ordinary"] as unknown[]) {
          const result = shared.readLookup(bad as LookupRequest, PROJECT)
          expect(result.placement, text(bad)).toMatchObject({ available: false, reason: "invalid-ids", latched: false })
          expect(result.lookup, text(bad)).toEqual({ available: false, reason: "placement-unavailable" })
        }
        expect(rec.opens).toHaveLength(0)
        expect(probe.stats()).toEqual({ prepared: 0, finalized: 0, bound: [], sql: [] })
        expect(reader.state()).toBe("ready")
        expect(lookup(probe, reader, ordinary()).results.size).toBe(2) // the reader is untouched
      })

      test(`a refusal before the optional point (schema) means the optional statements never run${TAG}`, async () => {
        const fixture = build(DEFAULT_ROWS, { updated: "TEXT" })
        const { probe, reader, rec } = await bindProbe(fixture)
        for (const request of [ordinary(), reported("ses_ok", "ses_new")]) {
          const { placement, results, inSnapshot } = lookup(probe, reader, request)
          expect(placement).toMatchObject({ available: false, reason: "schema", latched: false })
          expect(results.size).toBe(0)
          expect(inSnapshot).toBe(false)
        }
        expect(probe.stats()).toEqual({ prepared: 0, finalized: 0, bound: [], sql: [] })
        expect(rec.statements.some(isLookupSql)).toBe(false)
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R3 results are for admitted supplied IDs only; admission is the existing predicate over validated native inputs, in the transaction", () => {
      test(`only the Sessions the existing admission admits are bound or returned; refused, absent and unsupplied Sessions never are${TAG}`, async () => {
        const fixture = build()
        const { probe, reader, rec } = await bindProbe(fixture)
        const { results, placement } = lookup(probe, reader, ordinary())
        expect(entriesOf(results).map(entry => entry.id)).toEqual([...ADMITTED])
        expect(probe.stats().bound).toEqual([["ses_ok", 1_700_000_000_000], ["ses_new", 1_700_000_100_000]]) // ses_placed (workspace), ses_moved (directory), ses_foreign (project) and ses_gone (no row) were never bound
        expect(rec.statements.filter(isLookupSql)).toEqual([LOOKUP_SQL, LOOKUP_SQL])
        for (const refused of ["quiet-fox", "red-lynx", "gold-owl", "ses_placed", "ses_moved", "ses_foreign", "ses_gone"]) expect(text(entriesOf(results))).not.toContain(refused)
        // Placement itself still reports the refused rows exactly as before: the optional read decides nothing about them.
        expect(expectAvailable(placement).rows.map(row => row.id).sort()).toEqual(["ses_foreign", "ses_moved", "ses_new", "ses_ok", "ses_placed"])
      })

      test(`the verdict is the existing predicate's: a decision computed by createPlacementCheck over the plain read's rows selects exactly the bound IDs${TAG}`, async () => {
        const fixture = build()
        const plain = await bindPlain(fixture)
        const { probe, reader } = await bindProbe(fixture)
        const verdict = createPlacementCheck({ reader: () => plain.reader, projectID: PROJECT, report: () => {} })(natives())
        expect(verdict.available).toBe(true)
        const { results } = lookup(probe, reader, ordinary())
        expect(entriesOf(results).map(entry => entry.id)).toEqual(ASKED.filter(id => verdict.available && verdict.admitted.has(id)))
      })

      test(`validated native comparison inputs: an incomplete native record, a native update time newer than the snapshot's, or two records of one Session that disagree make the admission unavailable, so nothing optional is read; a CONFLICT is told from absence by the reader${TAG}`, async () => {
        const fixture = build()
        const { probe, reader } = await bindProbe(fixture)
        const baseline = text(expectAvailable(probe.read(reader, ASKED).placement))
        const swap = (id: string, over: Record<string, unknown>) => natives().map(item => (item.id === id ? native(id, over) : item))
        // [name, request, the reader's lookup outcome]. The reader asks for exactly the request's IDs, so a request/placement ID skew cannot be built here: it is the pure layer's case.
        const unavailable = { available: true }, conflict = { available: false, reason: "native-records-conflict" }
        const bad: [string, LookupRequest, typeof unavailable | typeof conflict][] = [
          ["a non-numeric update time", ordinary(ASKED, swap("ses_ok", { time: { created: 1, updated: "100" } })), unavailable],
          ["a fractional update time", ordinary(ASKED, swap("ses_ok", { time: { created: 1, updated: 100.5 } })), unavailable],
          ["a missing directory", ordinary(ASKED, swap("ses_ok", { location: {} })), unavailable],
          ["a missing project", ordinary(ASKED, swap("ses_ok", { projectID: undefined })), unavailable],
          ["an update time newer than the snapshot's row (the binding contradiction)", ordinary(ASKED, swap("ses_ok", { time: { created: 1, updated: 101 } })), unavailable],
          ["two records of one Session that disagree on the update time", ordinary(ASKED, [...natives(), native("ses_ok", { time: { created: 1, updated: 101 } })]), conflict],
          ["two records of one Session that disagree on the creation time only", ordinary(ASKED, [...natives(), native("ses_ok", { time: { created: 2, updated: 100 } })]), conflict],
          ["two records of one Session that disagree on the project", ordinary(ASKED, [...natives(), native("ses_ok", { projectID: "prj_other" })]), conflict],
          ["a reported child whose child and parent records are one Session that disagrees", reported("ses_ok", "ses_ok", { parent: native("ses_ok", { time: { created: 9, updated: 100 } }) }), conflict],
        ]
        for (const [name, request, expected] of bad) {
          const before = probe.stats().prepared
          const { placement, results, lookup: outcome } = lookup(probe, reader, request)
          expect(outcome, name).toMatchObject(expected)
          expect(results.size, name).toBe(0)
          expect(probe.stats().prepared, name).toBe(before)
          expect(placement.available, name).toBe(true) // the snapshot was taken; the reader's own answer is untouched (refusing the whole snapshot is the consumer's decision, not an optional read's)
          if (request.kind === "ordinary") expect(text(placement), name).toBe(baseline)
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
        const { results } = lookup(probe, reader, ordinary(rows.map(row => row.id)))
        expect(entriesOf(results)).toEqual([slugOf("ses_a", "a-slug"), slugOf("ses_e", "e-slug")])
        expect(probe.stats().bound).toEqual([["ses_a", 1], ["ses_e", 5]])
      })

      test(`an incoherent creation time projects no slug, and a POSITIVE mismatch is told from absence: the native value is bound in the predicate, so the engine's own rows carry a slug only for a coherent Session${TAG}`, async () => {
        const fixture = build()
        const { probe, reader } = await bindProbe(fixture)
        const OK = 1_700_000_000_000, NEW = 1_700_000_100_000
        type Variant = [name: string, times: Record<string, unknown>, entries: unknown[], bound: unknown[][], raw: unknown[][][]]
        const variants: Variant[] = [
          ["both coherent", { ses_ok: OK, ses_new: NEW }, [slugOf("ses_ok", "brave-otter"), slugOf("ses_new", "calm-heron")], [["ses_ok", OK], ["ses_new", NEW]], [[["brave-otter", 0]], [["calm-heron", 0]]]],
          ["stale native time for one", { ses_ok: OK - 1, ses_new: NEW }, [mismatchOf("ses_ok"), slugOf("ses_new", "calm-heron")], [["ses_ok", OK - 1], ["ses_new", NEW]], [[[null, 1]], [["calm-heron", 0]]]],
          ["off by one for both", { ses_ok: OK + 1, ses_new: NEW + 1 }, [mismatchOf("ses_ok"), mismatchOf("ses_new")], [["ses_ok", OK + 1], ["ses_new", NEW + 1]], [[[null, 1]], [[null, 1]]]],
          ["swapped between the two Sessions", { ses_ok: NEW, ses_new: OK }, [mismatchOf("ses_ok"), mismatchOf("ses_new")], [["ses_ok", NEW], ["ses_new", OK]], [[[null, 1]], [[null, 1]]]],
          ["zero is a valid native time, and it differs", { ses_ok: 0, ses_new: NEW }, [mismatchOf("ses_ok"), slugOf("ses_new", "calm-heron")], [["ses_ok", 0], ["ses_new", NEW]], [[[null, 1]], [["calm-heron", 0]]]],
          ["a native time that is not a number: absent, nothing bound", { ses_ok: String(OK), ses_new: NEW }, [slugOf("ses_new", "calm-heron")], [["ses_new", NEW]], [[["calm-heron", 0]]]],
          ["negative or fractional native times: both absent, no statement", { ses_ok: -OK, ses_new: NEW + 0.5 }, [], [], []],
          ["a missing native time: absent, nothing bound", { ses_ok: undefined, ses_new: NEW }, [slugOf("ses_new", "calm-heron")], [["ses_new", NEW]], [[["calm-heron", 0]]]],
        ]
        for (const [name, times, entries, bound, raw] of variants) {
          const records = natives().map(item => (item.id in times ? native(item.id, { time: { created: times[item.id], updated: NATIVE_UPDATED[item.id] ?? 100 } }) : item))
          const calls = probe.stats().bound.length, seen = probe.engineRows().length
          const { results } = lookup(probe, reader, ordinary(ASKED, records))
          expect(entriesOf(results), name).toEqual(entries as never)
          expect(probe.stats().bound.slice(calls), `${name}: bound`).toEqual(bound)
          expect(probe.engineRows().slice(seen), `${name}: raw engine rows`).toEqual(raw)
          // A slug only for a coherent entry: the mismatching and absent Sessions' slugs never left the engine, and no creation time did either.
          for (const slug of ["brave-otter", "calm-heron"]) if (!entriesOf(results).some(entry => entry.state === "slug" && entry.slug === slug)) expect(text(probe.engineRows().slice(seen)), `${name}: ${slug}`).not.toContain(slug)
          expect(text(entriesOf(results)), name).not.toMatch(/time|created|1700000/)
        }
      })

      test(`an admitted ID that is not a valid lookup ID is never bound and is absent (no entry); hostile IDs are only parameters of the placement read${TAG}`, async () => {
        const hostile = "x') OR 1=1 --"
        const rows: SessionRow[] = [{ id: "ses_a", updated: 100, slug: "a-slug", time: 1 }, { id: hostile, updated: 100, slug: "h-slug", time: 2 }, { id: "ses_nul\u0000x", updated: 100, slug: "n-slug", time: 3 }]
        const fixture = build(rows)
        const { probe, reader, rec } = await bindProbe(fixture)
        const request = ordinary(rows.map(row => row.id))
        const { results, placement } = lookup(probe, reader, request)
        expect(entriesOf(results)).toEqual([slugOf("ses_a", "a-slug")]) // the other two are absent: no entry, nothing bound
        expect(existingDecision(placement, request.kind === "ordinary" ? request.sessions : [], askedFor(request))).toEqual([...rows.map(row => row.id)].sort()) // they ARE admitted by placement: validity is a separate, later check
        expect(probe.stats().bound).toEqual([["ses_a", 1]])
        expect(expectAvailable(placement).rows).toHaveLength(3)
        expect(rec.statements.filter(isLookupSql)).toEqual([LOOKUP_SQL])
        expect((fixture.holder().query("SELECT count(*) FROM session_v2").values()[0]![0])).toBe(3) // nothing ran as SQL
      })

      test(`SQL boundary: one read prepares exactly the placement statements plus the optional ones, after the rows and before the journal-mode check; no other table, column or verb${TAG}`, async () => {
        const fixture = build([...DEFAULT_ROWS, { id: "ses_kid", updated: 100, parent: "ses_ok", slug: "kid-slug", time: 5 }])
        const { probe, reader, rec } = await bindProbe(fixture)
        const ids = [...ASKED, "ses_kid"]
        lookup(probe, reader, ordinary(ids)) // an ordinary request: three admitted IDs, one statement each
        lookup(probe, reader, reported("ses_kid", "ses_ok")) // a reported-child request: the child and its parent only
        const tail = [PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit]
        expect(rec.statements).toEqual([...COMMON_STATEMENTS(ids.length), LOOKUP_SQL, LOOKUP_SQL, LOOKUP_SQL, ...tail, ...COMMON_STATEMENTS(2), CHILD_SQL, ...tail]) // one kind per read, never both
        for (const sql of rec.statements) expect(isPlacementSql(sql) !== isLookupSql(sql), sql).toBe(true)
        expect(rec.statements.filter(sql => !isPlacementSql(sql))).toEqual([LOOKUP_SQL, LOOKUP_SQL, LOOKUP_SQL, CHILD_SQL])
        const named = rec.statements.join("\n").match(/\b(?:FROM|JOIN)\s+([A-Za-z_][A-Za-z0-9_]*(?:\([^)]*\))?)/g)!.map(match => match.replace(/^(?:FROM|JOIN)\s+/, ""))
        // ARS-026 E15 (guard G1) adds the column read of the workspace table; no row of it is ever read.
        expect([...new Set(named)].sort()).toEqual(["migration", "pragma_table_info('session_v2')", "pragma_table_info('workspace')", "session_v2"])
        expect(rec.statements.join("\n")).not.toMatch(/\b(?:credential|env_secret|account|machine|permission|message|part|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|ATTACH|wal_checkpoint)\b/i)
        expect(probe.stats().bound).toEqual([["ses_ok", 1_700_000_000_000], ["ses_new", 1_700_000_100_000], ["ses_kid", 5], ["ses_kid", 5, "ses_ok", 1_700_000_000_000]])
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R4 the guarded child shape returns nothing for a non-child, a fork, another parent or an unadmitted ID", () => {
      const X = "ses_parent"
      const hostile = "x') OR 1=1 --", nul = "ses_nul\u0000p"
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
        { id: hostile, updated: 100, parent: X, slug: "hostile-child-slug", time: 21 }, // admitted, but not a valid lookup ID
        { id: nul, updated: 100, slug: "nul-parent-slug", time: 22 },
        { id: "ses_kid_of_nul", updated: 100, parent: nul, slug: "kid-of-nul-slug", time: 23 },
      ]
      const ids = rows.map(row => row.id)
      const here = (id: string, parent: string = X) => reported(id, parent)

      test(`positive control: a child of the dispatching Session, admitted in the snapshot, gets its inputs from the guarded statement alone, run in this transaction${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader, rec } = await bindProbe(fixture)
        const { placement, results } = lookup(probe, reader, here("ses_child"))
        expect(entriesOf(results)).toEqual([slugOf("ses_child", "child-slug")])
        expect(probe.stats().sql).toEqual([CHILD_SQL]) // the ordinary statement did not run, so r's slug was projected once, guarded
        expect(probe.stats().bound).toEqual([["ses_child", 11, X, 10]]) // r, r's own native creation time, X, X's own native creation time (V28): both times bound
        expect(probe.engineRows()).toEqual([[["child-slug", 0]]]) // the slug is r's alone; the parent's slug is never projected
        expect(rec.statements.filter(isLookupSql)).toEqual([CHILD_SQL])
        const plain = await bindPlain(fixture)
        expect(text(placement)).toBe(text(expectAvailable(plain.reader.read(askedFor(here("ses_child"))))))
      })

      test(`R4 table: for the positive control and EVERY negative, the bound calls and the engine's raw rows show that only the guarded statement ran and no slug but the eligible child's ever left SQL${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        type Case = Readonly<{ name: string; id: string; parent: string; created?: unknown; parentCreated?: unknown; entries: readonly unknown[]; bound: readonly (readonly unknown[])[]; raw: readonly unknown[] }>
        const ran = (id: string, created: number, parent = X, parentCreated = 10) => [[id, created, parent, parentCreated]]
        const cases: readonly Case[] = [
          { name: "POSITIVE CONTROL: an eligible child", id: "ses_child", parent: X, entries: [slugOf("ses_child", "child-slug")], bound: ran("ses_child", 11), raw: [[["child-slug", 0]]] },
          { name: "a child of another parent", id: "ses_other_child", parent: X, entries: [], bound: ran("ses_other_child", 14), raw: [[]] },
          { name: "a fork (parent_id null, fork_session_id set)", id: "ses_fork", parent: X, entries: [], bound: ran("ses_fork", 15), raw: [[]] },
          { name: "a HYBRID fork (parent_id X and fork_session_id set): only the explicit fork guard excludes it", id: "ses_hybrid", parent: X, entries: [], bound: ran("ses_hybrid", 16), raw: [[]] },
          { name: "a non-child", id: "ses_nonchild", parent: X, entries: [], bound: ran("ses_nonchild", 17), raw: [[]] },
          { name: "the parent itself as r", id: X, parent: X, entries: [], bound: ran(X, 10), raw: [[]] },
          { name: "an admitted Session with no relation to X", id: "ses_elsewhere", parent: X, entries: [], bound: ran("ses_elsewhere", 18), raw: [[]] },
          { name: "an eligible child with a stale native creation time: a positive mismatch, told from absence, and no slug", id: "ses_child", parent: X, created: 12, entries: [mismatchOf("ses_child")], bound: ran("ses_child", 12), raw: [[[null, 1]]] },
          { name: "V35: an eligible child whose PARENT's native creation time is stale: the guard selects no row, so absence (no parent slug, no mismatch, no entry)", id: "ses_child", parent: X, parentCreated: 11, entries: [], bound: ran("ses_child", 11, X, 11), raw: [[]] },
          { name: "an eligible child whose parent's native creation time is invalid: nothing is run", id: "ses_child", parent: X, parentCreated: "10", entries: [], bound: [], raw: [] },
          { name: "an unadmitted child (placed in a workspace)", id: "ses_child_placed", parent: X, entries: [], bound: [], raw: [] },
          { name: "an unadmitted child (another project)", id: "ses_child_other_project", parent: X, entries: [], bound: [], raw: [] },
          { name: "a requested-but-absent child (the snapshot has no such row)", id: "ses_missing", parent: X, entries: [], bound: [], raw: [] },
          { name: "KID OF A PLACED PARENT: the child is admitted, its parent is not", id: "ses_kid_of_placed", parent: "ses_parent_placed", entries: [], bound: [], raw: [] },
          { name: "an eligible child asked under a requested-but-absent parent", id: "ses_child", parent: "ses_unread", entries: [], bound: [], raw: [] },
          { name: "an admitted child whose ID is not a valid lookup ID", id: hostile, parent: X, entries: [], bound: [], raw: [] },
          { name: "an admitted parent whose ID is not a valid lookup ID", id: "ses_kid_of_nul", parent: nul, entries: [], bound: [], raw: [] },
          { name: "an eligible child with a missing native creation time", id: "ses_child", parent: X, created: undefined, entries: [], bound: [], raw: [] },
          { name: "POSITIVE CONTROL AGAIN, on the same reader after every negative", id: "ses_child", parent: X, entries: [slugOf("ses_child", "child-slug")], bound: ran("ses_child", 11), raw: [[["child-slug", 0]]] },
        ]
        const everySlug = rows.map(row => String(row.slug))
        for (const c of cases) {
          const calls = probe.stats().bound.length, sqls = probe.stats().sql.length, seen = probe.engineRows().length
          const request = reported(c.id, c.parent, {
            ...("created" in c && { child: native(c.id, { time: { created: c.created, updated: 100 } }) }),
            ...("parentCreated" in c && { parent: native(c.parent, { time: { created: c.parentCreated, updated: 100 } }) }),
          })
          const { results, placement } = lookup(probe, reader, request)
          const bound = probe.stats().bound.slice(calls), raw = probe.engineRows().slice(seen)
          expect(entriesOf(results), c.name).toEqual(c.entries as never)
          expect(bound, `${c.name}: bound calls`).toEqual(c.bound as never)
          expect(raw, `${c.name}: raw engine rows`).toEqual(c.raw as never)
          // Only the guarded statement can have run, and the ordinary statement never did, so no other Session's slug was projected.
          expect(probe.stats().sql.slice(sqls), c.name).toEqual(c.bound.length ? [CHILD_SQL] : [])
          const crossed = text(raw)
          for (const slug of everySlug) if (!(c.raw.length && text(c.raw).includes(`"${slug}"`))) expect(crossed, `${c.name}: ${slug}`).not.toContain(`"${slug}"`)
          expect(placement.available, c.name).toBe(true)
        }
        expect(ids.length).toBe(rows.length)
        expect(reader.state()).toBe("ready")
      })

      test(`a reported-child request never runs the ordinary statement, and an ordinary request never the guarded one: no unguarded projection of any child's slug${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader, rec } = await bindProbe(fixture)
        // For each Session whose slug an UNGUARDED read would have projected (a fork, a hybrid, another parent's child).
        for (const id of ["ses_fork", "ses_hybrid", "ses_other_child"]) {
          const seen = probe.engineRows().length, before = rec.statements.length
          lookup(probe, reader, here(id))
          expect(rec.statements.slice(before).filter(sql => sql === LOOKUP_SQL), id).toEqual([])
          expect(text(probe.engineRows().slice(seen)), id).not.toMatch(/-slug/)
        }
        // An ordinary request is the other kind: it has no guarded statement.
        const before = rec.statements.length
        const ordinaryRead = lookup(probe, reader, ordinary(ids.slice(0, 10)))
        expect(rec.statements.slice(before).filter(sql => sql === CHILD_SQL)).toEqual([])
        expect(ordinaryRead.results.size).toBeGreaterThan(0)
      })

      test(`nothing for: another parent, a fork, a child that is also marked a fork, a Session with no parent, the parent itself, a Session unrelated to X; no statement distinguishes them${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        for (const id of ["ses_other_child", "ses_fork", "ses_hybrid", "ses_nonchild", X, "ses_elsewhere"]) {
          const { results } = lookup(probe, reader, here(id))
          expect(results.size, id).toBe(0)
          expect(text(entriesOf(results)), id).not.toMatch(/slug|-slug/)
        }
        // A child of another parent is only reachable with that parent: asking as X gets nothing, asking as its own parent gets it.
        expect(entriesOf(lookup(probe, reader, here("ses_other_child", "ses_elsewhere")).results)).toEqual([slugOf("ses_other_child", "other-parent-slug")])
      })

      test(`both the child and its parent are admitted independently in this snapshot: a child of a Session placement refuses gets no statement, and neither does a refused child of an admitted parent${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        const before = probe.stats().sql.filter(sql => sql === CHILD_SQL).length
        expect(lookup(probe, reader, here("ses_kid_of_placed", "ses_parent_placed")).results.size).toBe(0)
        expect(lookup(probe, reader, here("ses_child_placed")).results.size).toBe(0)
        expect(lookup(probe, reader, here("ses_child", "ses_unread")).results.size).toBe(0) // a parent that is requested but has no row
        expect(probe.stats().sql.filter(sql => sql === CHILD_SQL).length).toBe(before)
        expect(entriesOf(lookup(probe, reader, here("ses_child")).results)).toEqual([slugOf("ses_child", "child-slug")]) // both admitted: read
      })

      test(`BOTH creation times are bound for the child shape: a stale child time is the private mismatch, a stale parent time is absence with no parent slug (V35), an invalid native time of either runs nothing, and no mismatching slug leaves SQL${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        const withTimes = (childTime: unknown, parentTime: unknown) => reported("ses_child", X, { child: native("ses_child", { time: { created: childTime, updated: 100 } }), parent: native(X, { time: { created: parentTime, updated: 100 } }) })
        const MISMATCH = [mismatchOf("ses_child")], ABSENT: unknown[] = []
        type Row = [name: string, childTime: unknown, parentTime: unknown, entries: unknown[], bound: unknown[][], raw: unknown[][][]]
        const variants: Row[] = [
          ["child stale", 12, 10, MISMATCH, [["ses_child", 12, X, 10]], [[[null, 1]]]],
          ["child off by one below", 10, 10, MISMATCH, [["ses_child", 10, X, 10]], [[[null, 1]]]],
          ["child zero", 0, 10, MISMATCH, [["ses_child", 0, X, 10]], [[[null, 1]]]],
          ["parent stale: the EXISTS selects nothing, so the child row is not returned at all (absence, not mismatch)", 11, 9, ABSENT, [["ses_child", 11, X, 9]], [[]]],
          ["parent equal to the child's time", 11, 11, ABSENT, [["ses_child", 11, X, 11]], [[]]],
          ["both stale: absence, because the parent guard fails first in the predicate", 12, 9, ABSENT, [["ses_child", 12, X, 9]], [[]]],
          ["child text", "11", 10, ABSENT, [], []], ["child fraction", 11.5, 10, ABSENT, [], []], ["child negative", -11, 10, ABSENT, [], []], ["child missing", undefined, 10, ABSENT, [], []],
          ["parent text", 11, "10", ABSENT, [], []], ["parent fraction", 11, 10.5, ABSENT, [], []], ["parent negative", 11, -10, ABSENT, [], []], ["parent missing", 11, undefined, ABSENT, [], []],
          ["both coherent", 11, 10, [slugOf("ses_child", "child-slug")], [["ses_child", 11, X, 10]], [[["child-slug", 0]]]],
        ]
        for (const [name, childTime, parentTime, entries, bound, raw] of variants) {
          const calls = probe.stats().bound.length, seen = probe.engineRows().length
          const { results } = lookup(probe, reader, withTimes(childTime, parentTime))
          expect(entriesOf(results), name).toEqual(entries as never)
          expect(probe.stats().bound.slice(calls), `${name}: bound`).toEqual(bound)
          expect(probe.engineRows().slice(seen), `${name}: raw`).toEqual(raw)
          const out = text([probe.engineRows().slice(seen), entriesOf(results)])
          expect(out, name).not.toContain("parent-slug") // the parent's slug is never projected, matching or not
          expect([...results.keys()].every(id => id === "ses_child"), name).toBe(true) // and no entry ever names the parent
          if (!entries.some(entry => (entry as { state: string }).state === "slug")) expect(out, name).not.toContain("child-slug") // an incoherent child's slug never left the engine
        }
      })

      test(`an unadmitted ID gets nothing and no statement: placed in a workspace, owned by another project, or requested but absent from the snapshot; an invalid ID gets none either${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        for (const id of ["ses_child_placed", "ses_child_other_project", "ses_missing"]) {
          const before = probe.stats().sql.filter(sql => sql === CHILD_SQL).length
          const { results, placement } = lookup(probe, reader, here(id))
          expect(results.size, id).toBe(0)
          expect(placement.available, id).toBe(true)
          expect(probe.stats().sql.filter(sql => sql === CHILD_SQL).length, id).toBe(before)
        }
        // An empty ID is not a placement ID at all: the reader refuses the read (ADR-011), so there is no snapshot and nothing runs.
        const before = probe.stats().prepared
        const refused = lookup(probe, reader, here("", X))
        expect(refused.placement).toMatchObject({ available: false, reason: "invalid-ids", latched: false })
        expect(refused.results.size).toBe(0)
        expect(probe.stats().prepared).toBe(before)
        // Valid for the placement read, not a lookup ID: admitted, never bound.
        for (const request of [here(hostile), here("ses_kid_of_nul", nul)]) expect(lookup(probe, reader, request).results.size).toBe(0)
        expect(probe.stats().prepared).toBe(before)
      })

      test(`the child shape needs all four columns: without parent_id or fork_session_id, or with another declared type, the child read has no statement while the ordinary read is unaffected${TAG}`, async () => {
        for (const table of [{ parent: null }, { fork: null }, { parent: "" }, { fork: "INTEGER" }, { parent: "INTEGER" }] as SessionTable[]) {
          const fixture = build(rows.map(row => ({ ...row, parent: table.parent === null ? undefined : row.parent, fork: table.fork === null ? undefined : row.fork })), table)
          const { probe, reader } = await bindProbe(fixture)
          const plain = await bindPlain(fixture)
          const request = here("ses_child")
          const { placement, results } = lookup(probe, reader, request)
          expect(results.size, text(table)).toBe(0)
          expect(probe.stats().sql, text(table)).toEqual([])
          expect(text(placement)).toBe(text(expectAvailable(plain.reader.read(askedFor(request)))))
          expect(lookup(probe, reader, ordinary(["ses_child", X])).results.size, text(table)).toBe(2) // slug TEXT and time_created INTEGER are still declared
          disposeAllFixtures()
        }
      })

      test(`a child with a missing or invalid slug is absence, a stored NULL time is absence (not a mismatch), a stored non-null time that differs is the private mismatch, and V34: a stored U+FFFD, decoded or genuine, is absence${TAG}`, async () => {
        const relaxed: SessionRow[] = [
          { id: X, updated: 100, slug: "p", time: 1 },
          { id: "kid_ok", updated: 100, parent: X, slug: "s", time: 2 },
          { id: "kid_null", updated: 100, parent: X, slug: null, time: 2 },
          { id: "kid_empty", updated: 100, parent: X, slug: "", time: 2 },
          { id: "kid_lone", updated: 100, parent: X, slug: { sql: "char(55357)" }, time: 2 }, // an ill-formed encoding of a lone surrogate: three U+FFFD out of the driver
          { id: "kid_byte", updated: 100, parent: X, slug: { sql: "CAST(x'ff' AS TEXT)" }, time: 2 }, // one ill-formed byte
          { id: "kid_fffd", updated: 100, parent: X, slug: "a\uFFFDb", time: 2 }, // a well-formed, stored U+FFFD
          { id: "kid_neg", updated: 100, parent: X, slug: "s", time: -1 },
          { id: "kid_time_null", updated: 100, parent: X, slug: "s", time: null },
          { id: "kid_time_text", updated: 100, parent: X, slug: "s", time: "abc" },
        ]
        const fixture = build(relaxed, { strict: false })
        const { probe, reader } = await bindProbe(fixture)
        const coherentKids = ["kid_ok", "kid_null", "kid_empty", "kid_lone", "kid_byte", "kid_fffd"]
        const expected: Record<string, [entries: unknown[], raw: unknown[]]> = {
          kid_ok: [[slugOf("kid_ok", "s")], ["s", 0]],
          kid_null: [[], [null, 0]], kid_empty: [[], ["", 0]],
          kid_lone: [[], ["\uFFFD\uFFFD\uFFFD", 0]], // V34: SQLite cannot return a lone surrogate; the driver decodes the ill-formed bytes to U+FFFD, which is absence
          kid_byte: [[], ["\uFFFD", 0]],
          kid_fffd: [[], ["a\uFFFDb", 0]], // V34: a genuine U+FFFD is absence too
          kid_neg: [[mismatchOf("kid_neg")], [null, 1]], // stored -1 is non-null and differs from the native 2
          kid_time_null: [[], [null, 0]], // stored NULL is neither coherent nor a mismatch: absence
          kid_time_text: [[mismatchOf("kid_time_text")], [null, 1]],
        }
        const createdFor = (id: string) => (id === X ? 1 : 2)
        const natives2 = (id: string) => ({ id, projectID: PROJECT, location: { directory: WORK }, time: { created: createdFor(id), updated: 100 } })
        for (const [id, [entries, raw]] of Object.entries(expected)) {
          const seen = probe.engineRows().length
          expect(entriesOf(lookup(probe, reader, { kind: "reported-child", child: natives2(id), parent: natives2(X) }).results), id).toEqual(entries as never)
          expect(probe.engineRows().slice(seen), id).toEqual([[raw]] as never)
        }
        // The same stored values through the ordinary statement: absence for each U+FFFD case, and the placement answer is untouched.
        const plain = await bindPlain(fixture)
        const ordinaryIds = [X, ...coherentKids]
        const { placement, results } = lookup(probe, reader, ordinary(ordinaryIds, ordinaryIds.map(natives2)))
        expect(entriesOf(results)).toEqual([slugOf(X, "p"), slugOf("kid_ok", "s")])
        expect(text(placement)).toBe(text(expectAvailable(plain.reader.read(ordinaryIds))))
      })

      test(`the guarded statement failing (prepare, run, two rows, a malformed row) is contained: nothing latches, placement is unchanged, and the finalize accounting still balances${TAG}`, async () => {
        const fixture = build(rows)
        const { probe, reader } = await bindProbe(fixture)
        const plain = await bindPlain(fixture)
        const request = here("ses_child")
        const baseline = text(expectAvailable(plain.reader.read(askedFor(request))))
        const variants: [string, NonNullable<ArmedLookup["statement"]>][] = [
          ["prepare fails", { prepare: new Error("p") }],
          ["run fails", { values: new Error("v") }],
          ["two rows", { rows: rows2 => [...rows2, ...rows2] }],
          ["a malformed row", { rows: () => [["one", "two"]] }],
        ]
        for (const [name, statement] of variants) {
          const { placement, results } = lookup(probe, reader, request, { statement })
          expect(results.size, name).toBe(0)
          expect(text(placement), name).toBe(baseline)
          expect(reader.state(), name).toBe("ready")
        }
        expect(probe.stats().prepared).toBe(probe.stats().finalized)
        expect(entriesOf(lookup(probe, reader, request).results)).toEqual([slugOf("ses_child", "child-slug")]) // and the next read is whole
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R8 the in-snapshot predicate and the after-close placement decision admit the same IDs, on every fixture", () => {
      type Fixture8 = Readonly<{ name: string; rows?: readonly SessionRow[]; table?: SessionTable; legacy?: true; request?: (ids: readonly string[]) => LookupRequest; ids?: readonly string[]; unavailable?: true; conflict?: true }>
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
        { name: "one Session whose update and creation times are 0", rows: [{ id: "ses_zero", updated: 0, slug: "z-slug", time: 0 }], request: ids => ordinary(ids, ids.map(id => native(id, { time: { created: 0, updated: 0 } }))) },
        { name: "the five-column legacy fixture (no fingerprint columns)", legacy: true },
        { name: "native update NEWER than the snapshot's row is the contradiction: both decisions unavailable", unavailable: true,
          request: ids => ordinary(ids, ids.map(id => native(id, id === "ses_ok" ? { time: { created: createdOf(id), updated: 9999 } } : {}))) },
        { name: "an asked Session with no row in the database", ids: [...ASKED, "ses_unasked"] },
        { name: "two native records of one Session that agree", request: ids => ordinary(ids, [...ids.map(id => native(id)), native("ses_ok")]) },
        { name: "two native records of one Session that disagree: both decisions unavailable", unavailable: true, conflict: true, request: ids => ordinary(ids, [...ids.map(id => native(id)), native("ses_ok", { time: { created: createdOf("ses_ok"), updated: 101 } })]) },
        { name: "a native record with a missing directory: both decisions unavailable", unavailable: true, request: ids => ordinary(ids, ids.map(id => (id === "ses_new" ? native(id, { location: {} }) : native(id)))) },
        { name: "a reported child over its parent", rows: [{ id: "ses_parent", updated: 100, slug: "p-slug", time: 10 }, { id: "ses_child", updated: 100, parent: "ses_parent", slug: "c-slug", time: 11 }], request: () => reported("ses_child", "ses_parent") },
      ]
      for (const f of fixtures) {
        test(`${f.name}: the in-snapshot decision, the existing after-close decision over what the reader returned, and a plain reader's existing decision admit the same IDs${TAG}`, async () => {
          const fixture = f.legacy ? createFixture() : build(f.rows ?? DEFAULT_ROWS, f.table)
          const wanted = f.ids ?? (f.rows ? f.rows.map(row => row.id) : ASKED)
          const request = f.request ? f.request(wanted) : ordinary(wanted)
          const ids = askedFor(request)
          const records = request.kind === "ordinary" ? request.sessions : [request.child, request.parent]
          const plain = await bindPlain(fixture)
          const { probe, reader } = await bindProbe(fixture)
          const previous = createPlacementCheck({ reader: () => plain.reader, projectID: PROJECT, report: () => {} })(records) // the existing decision, as before this change
          const { placement, results, inSnapshot, lookup: outcome } = probe.read(reader, ids, arm(request))
          expect(inSnapshot).toBe(true)
          const afterClose = existingDecision(placement, records, ids) // an independent, test-side evaluation of the production function over the reader's own result
          expect(afterClose).toEqual(previous.available ? [...previous.admitted].sort() : undefined)
          // The in-snapshot decision is not returned by the reader, so it is shown by what it did: the optional statements were bound for exactly IDs the after-close decision admits.
          const bound = [...new Set(probe.stats().bound.map(call => String(call[0])))]
          if (f.unavailable) {
            expect(previous.available).toBe(false)
            expect(afterClose).toBeUndefined()
            expect(results.size).toBe(0) // agreement on unavailable: nothing ran, nothing released
            expect(probe.stats().prepared).toBe(0)
            // A conflict is the one unavailable cause the reader names; the others are the admission's, and show only as no statement and no result.
            expect(outcome).toMatchObject(f.conflict ? { available: false, reason: "native-records-conflict" } : { available: true })
          } else {
            expect(previous.available).toBe(true)
            expect(outcome).toMatchObject({ available: true })
            for (const id of bound) expect(afterClose).toContain(id) // a bound ID is one both decisions admit
            for (const id of results.keys()) expect(afterClose).toContain(id) // and so is a released one
          }
          expect(placement.available).toBe(true)
          expect(reader.state()).toBe("ready")
        })
      }

      test(`an unusable native decision runs no statement and changes nothing about placement, for both request kinds; each negative has its positive control (the disagreement controls are the pure layer's: the reader gives settle the very rows it showed the lookup)${TAG}`, async () => {
        const fixture = build([...DEFAULT_ROWS, { id: "ses_kid", updated: 100, parent: "ses_ok", slug: "kid-slug", time: 5 }])
        const plain = await bindPlain(fixture)
        const { probe, reader } = await bindProbe(fixture)
        const requests: [string, LookupRequest][] = [["ordinary", ordinary([...ASKED, "ses_kid"])], ["reported-child", reported("ses_kid", "ses_ok")]]
        for (const [kind, request] of requests) {
          const baseline = text(expectAvailable(plain.reader.read(askedFor(request))))
          // The native decision is unavailable (a record newer than... older than its row): the read still takes its snapshot, runs no statement and releases nothing.
          const unusable = request.kind === "ordinary"
            ? ordinary(askedFor(request), natives(askedFor(request)).map(item => (item.id === "ses_ok" ? native("ses_ok", { time: { created: 1, updated: 9999 } }) : item)))
            : reported("ses_kid", "ses_ok", { parent: native("ses_ok", { time: { created: 1, updated: 9999 } }) })
          const prepared = probe.stats().prepared
          const inverse = lookup(probe, reader, unusable)
          expect(inverse.inSnapshot, kind).toBe(true)
          expect(inverse.results.size, kind).toBe(0)
          expect(probe.stats().prepared, kind).toBe(prepared)
          expect(text(inverse.placement), kind).toBe(baseline)
          // Positive control: a usable native decision releases normally, with the same placement answer.
          const seen = probe.engineRows().length
          const positive = lookup(probe, reader, request)
          expect(positive.results.size, kind).toBeGreaterThan(0)
          expect(probe.engineRows().length, kind).toBeGreaterThan(seen)
          expect(text(positive.placement), kind).toBe(baseline)
          expect(reader.state(), kind).toBe("ready")
        }
        expect(probe.stats().prepared).toBe(probe.stats().finalized)
      })

      test(`a placement that is unavailable has no after-close decision to compare: the statements ran, nothing is released, and the cleanup outcome is the reader's${TAG}`, async () => {
        const fixture = build()
        const { probe, reader } = await bindProbe(fixture)
        const { placement, results, inSnapshot } = lookup(probe, reader, ordinary(), {}, { close: "refuse-once" })
        expect(placement).toMatchObject({ available: false, reason: "close-failed", latched: true })
        expect(inSnapshot).toBe(true)
        expect(probe.engineRows().length).toBeGreaterThan(0)
        expect(results.size).toBe(0)
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R5 a missing or different column declaration gives no statement and placement is unaffected", () => {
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
          const { placement, results } = lookup(probe, reader, ordinary())
          const child = lookup(probe, reader, reported("ses_new", "ses_ok"))
          expect(results.size, name).toBe(0)
          expect(child.results.size, name).toBe(0)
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
        expect(lookup(probe, reader, ordinary()).results.size).toBe(2)
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R6 no slug or time in evidence, errors or logs", () => {
      test(`nothing the optional read sees appears in a placement answer, in any result that is not a released entry, in a reported reason or in a console call${TAG}`, async () => {
        const fixture = build([...DEFAULT_ROWS, { id: "ses_kid", updated: 100, parent: "ses_ok", slug: "kid-slug", time: 5 }])
        const { probe, reader } = await bindProbe(fixture)
        const spies = consoleMethods.map(method => spyOn(console, method).mockImplementation(() => {}))
        const ids = [...ASKED, "ses_kid"]
        const leaky = new Error(`${fixture.R} brave-otter 1700000000000 secret-token ${fixture.base}`)
        const reads = [
          lookup(probe, reader, ordinary(ids)),
          lookup(probe, reader, reported("ses_kid", "ses_ok")),
          lookup(probe, reader, ordinary(ids), { statement: { prepare: leaky } }),
          lookup(probe, reader, ordinary(ids), { statement: { values: leaky } }),
          lookup(probe, reader, reported("ses_kid", "ses_ok"), { statement: { values: leaky } }),
          lookup(probe, reader, ordinary(ids), { statement: { rows: rows => [...rows, ["quiet-fox"]] } }),
          lookup(probe, reader, ordinary(ids), { statement: { finalize: leaky } }), // latches: the rest of this test reads a latched source
          lookup(probe, reader, ordinary(ids)),
        ]
        const sensitive = [...SENSITIVE, "kid-slug", "secret-token", fixture.base, fixture.R]
        try {
          for (const { placement, results } of reads) {
            for (const value of sensitive) expect(text(placement), value).not.toContain(value) // evidence, reasons, rows
            if (results.size === 0) for (const value of sensitive) expect(text(entriesOf(results)), value).not.toContain(value)
          }
          expect(reads[0]!.results.size).toBeGreaterThan(0)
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
        const stub: PlacementReader = { engine: {}, read: asked => probe.read(reader, asked).placement, dispose: () => {}, state: () => "ready" }
        createPlacementCheck({ reader: () => stub, projectID: PROJECT, report: message => reports.push(message) })(natives().map(item => (item.id === "ses_ok" ? native("ses_ok", { time: { created: 1, updated: 9999 } }) : item)))
        expect(reports).toEqual(["Dashboard placement admission unavailable (older-than-native)"])
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("R7 the five-column legacy fixture gives no statement and placement is unchanged", () => {
      test(`the existing fixture's session_v2 (id, project_id, workspace_id, directory, time_updated only): undeclared, nothing prepared, byte-identical placement, ready${TAG}`, async () => {
        const fixture = createFixture() // not rebuilt: exactly what ADR-011's K cases read
        const plain = await bindPlain(fixture)
        const { probe, reader, rec } = await bindProbe(fixture)
        const baseline = expectAvailable(plain.reader.read(ASKED))
        const { placement, results } = lookup(probe, reader, ordinary())
        const child = lookup(probe, reader, reported("ses_new", "ses_ok"))
        expect(results.size).toBe(0)
        expect(child.results.size).toBe(0)
        expectPlacementUnchanged(placement, baseline)
        expect(probe.stats()).toEqual({ prepared: 0, finalized: 0, bound: [], sql: [] })
        expect(rec.statements).toEqual([
          ...COMMON_STATEMENTS(ASKED.length), PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit, // the ordinary request
          ...COMMON_STATEMENTS(2), PLACEMENT_SQL.journalMode, PLACEMENT_SQL.commit, // the reported-child request: its own two IDs
        ])
        expect(reader.state()).toBe("ready")
      })
    })

    // -----------------------------------------------------------------------------------------------------------------------------
    describe("values on a real engine (declared TEXT / INTEGER; the missing-value rows need nullable columns)", () => {
      test(`every stored value is judged against the native creation time in SQL: a coherent valid slug is released, a positive mismatch is the private state, and a NULL time, no row, an invalid slug (V34: U+FFFD included) or an invalid native time is absence; the placement answer is unchanged by every one${TAG}`, async () => {
        type Expect = ["slug", string] | ["mismatch"] | ["absent"]
        // [id, stored row, the native creation time the caller holds, expected result, raw engine row or null when no statement runs]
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
          // V34: ill-formed stored bytes arrive as U+FFFD, and a stored U+FFFD is the same text: both are absence.
          ["v_slug_ill_formed", { id: "v_slug_ill_formed", slug: { sql: "char(55357)" }, time: 1 }, 1, ["absent"], ["\uFFFD\uFFFD\uFFFD", 0]],
          ["v_slug_byte_ff", { id: "v_slug_byte_ff", slug: { sql: "CAST(x'ff' AS TEXT)" }, time: 1 }, 1, ["absent"], ["\uFFFD", 0]],
          ["v_slug_fffd", { id: "v_slug_fffd", slug: "a\uFFFDb", time: 1 }, 1, ["absent"], ["a\uFFFDb", 0]],
          ["v_slug_fffe", { id: "v_slug_fffe", slug: "a￾b", time: 1 }, 1, ["slug", "a￾b"], ["a￾b", 0]],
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
          ["v_time_max_safe_minus1", { id: "v_time_max_safe_minus1", slug: "a", time: { sql: "9007199254740990" } }, 9007199254740991, ["mismatch"], [null, 1]], // numeric binding at the edge: one apart is a mismatch, not equal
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
        const { placement, results } = lookup(probe, reader, ordinary(asked, records))
        expect(text(placement)).toBe(baseline)
        const byId = new Map(entriesOf(results).map(entry => [entry.id, entry]))
        for (const [id, seed, , expected] of rows) {
          const entry = byId.get(id)
          if (expected[0] === "absent") expect(entry, `${id} ${text(seed)}`).toBeUndefined() // absence has no entry
          else if (expected[0] === "mismatch") expect(entry, `${id} ${text(seed)}`).toEqual({ id, state: "mismatch" })
          else expect(entry, `${id} ${text(seed)}`).toEqual({ id, state: "slug", slug: expected[1] })
        }
        // The engine's own raw rows tell the cases apart that production cannot: executed IDs only, in supplied order.
        const executed = rows.filter(([, , , , raw]) => raw !== null)
        expect(probe.engineRows().slice(seen).map(rowsOfOne => rowsOfOne[0]), "raw engine rows").toEqual(executed.map(([, , , , raw]) => raw) as never)
        expect(probe.stats().bound.slice(-executed.length).map(call => call[0])).toEqual(executed.map(([id]) => id))
        expect(byId.has("v_no_row")).toBe(false) // asked, supplied, no row: not admitted, so no entry at all
        expect((fixture.holder().query("SELECT count(*) FROM session_v2").values()[0]![0])).toBe(ids.length) // the hostile slug never ran as SQL
      })

      test(`requested-but-absent and never-requested are ONE result to every consumer (no entry, rule 8); only this probe's bound calls and raw rows tell them apart, and a mismatch is never mistaken for either${TAG}`, async () => {
        const fixture = build([
          { id: "u_gap", updated: 100, slug: "gap", time: null }, // stored time NULL
          { id: "u_stale", updated: 100, slug: "stale", time: 4 }, // stored 4, native 9: private mismatch
          { id: "u_ok", updated: 100, slug: "fine", time: 6 }, // coherent
        ], { strict: false })
        const { probe, reader } = await bindProbe(fixture)
        const records = new Map([["u_gap", native("u_gap", { time: { created: 3, updated: 100 } })], ["u_stale", native("u_stale", { time: { created: 9, updated: 100 } })], ["u_ok", native("u_ok")], ["u_nowhere", native("u_nowhere")]])
        // A call supplies native records for exactly the Sessions it asks about.
        const read = (asked: string[]) => {
          const calls = probe.stats().bound.length, seen = probe.engineRows().length
          const { results } = lookup(probe, reader, ordinary(asked, asked.map(id => records.get(id)!)))
          return { entries: entriesOf(results), bound: probe.stats().bound.slice(calls), raw: probe.engineRows().slice(seen) }
        }
        const requestedButAbsent = read(["u_gap", "u_ok"]) // u_gap is requested; its stored time is NULL
        const unread = read(["u_ok"]) // u_gap is not asked about at all
        const noRow = read(["u_nowhere", "u_ok"]) // u_nowhere is requested and there is no row for it in the snapshot
        const noEntryFor = (entries: readonly { id: string }[], id: string) => entries.find(entry => entry.id === id)
        expect(noEntryFor(requestedButAbsent.entries, "u_gap")).toBeUndefined() // no entry in any of the three cases: a consumer cannot tell them apart
        expect(noEntryFor(unread.entries, "u_gap")).toBeUndefined()
        expect(noEntryFor(noRow.entries, "u_nowhere")).toBeUndefined()
        expect(requestedButAbsent.entries).toEqual(unread.entries)
        expect(noRow.entries).toEqual(unread.entries)
        // The probe can: the statement ran for u_gap with its native time bound, and the engine returned a row with no slug and NO mismatch flag. For the unread one, and for the one with no row, nothing ran.
        expect(requestedButAbsent.bound).toEqual([["u_gap", 3], ["u_ok", 6]])
        expect(requestedButAbsent.raw).toEqual([[[null, 0]], [["fine", 0]]])
        expect(unread.bound).toEqual([["u_ok", 6]])
        expect(unread.raw).toEqual([[["fine", 0]]])
        expect(noRow.bound).toEqual([["u_ok", 6]])
        expect(noRow.raw).toEqual([[["fine", 0]]])
        // A mismatch is the only non-slug entry. It carries no slug, and the engine never returned the stored one.
        const mismatch = read(["u_stale", "u_ok"])
        expect(mismatch.entries).toEqual([mismatchOf("u_stale"), slugOf("u_ok", "fine")])
        expect(mismatch.raw).toEqual([[[null, 1]], [["fine", 0]]])
        expect(text(mismatch)).not.toContain("stale-slug")
        expect(text(mismatch.raw)).not.toContain('"stale"')
      })

      test(`a requested-but-absent child and a requested-but-absent parent are absence too: no statement, no entry, the same placement answer as a read that never asked${TAG}`, async () => {
        const fixture = build([{ id: "p", updated: 100, slug: "ps", time: 1 }, { id: "c", updated: 100, parent: "p", slug: "cs", time: 2 }])
        const { probe, reader } = await bindProbe(fixture)
        const plain = await bindPlain(fixture)
        const present = lookup(probe, reader, reported("c", "p"))
        expect(entriesOf(present.results)).toEqual([slugOf("c", "cs")]) // positive control
        const prepared = probe.stats().prepared
        for (const [name, child, parent] of [["absent child", "gone_child", "p"], ["absent parent", "c", "gone_parent"], ["both absent", "gone_child", "gone_parent"]] as const) {
          const request = reported(child, parent)
          const { placement, results, lookup: outcome } = lookup(probe, reader, request)
          expect(results.size, name).toBe(0)
          expect(outcome, name).toMatchObject({ available: true }) // refusal of an absent Session is absence, not "unavailable" (and not a conflict)
          expect(text(placement), name).toBe(text(expectAvailable(plain.reader.read(askedFor(request)))))
        }
        expect(probe.stats().prepared).toBe(prepared)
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
        const ordinaryRead = () => lookup(probe, reader, ordinary(ids))
        const childRead = () => lookup(probe, reader, reported("ses_kid", "ses_ok"))
        ordinaryRead() // the first read may leave one deferred read-only descriptor of R; the baseline is taken after it
        childRead()
        const paths = [fixture.R, fixture.wal]
        const before = {
          hashes: hashFiles(paths), states: paths.map(fileState), files: fixture.files(),
          locks: { main: ownLocks(fixture.R), shm: ownLocks(fixture.shm), wal: ownLocks(fixture.wal) },
          fds: { main: descriptorsOf(fixture.R), wal: descriptorsOf(fixture.wal), shm: descriptorsOf(fixture.shm) },
        }
        const statementsBefore = probe.stats().prepared
        expect(before.locks.main).toEqual(["POSIX READ 1073741826-1073742335"])
        for (let read = 0; read < 15; read++) {
          expect(ordinaryRead().results.size).toBe(3)
          expect(childRead().results.size).toBe(1)
        }
        expect(hashFiles(paths)).toEqual(before.hashes)
        expect(paths.map(fileState)).toEqual(before.states)
        expect(fixture.files()).toEqual(before.files)
        expect({ main: ownLocks(fixture.R), shm: ownLocks(fixture.shm), wal: ownLocks(fixture.wal) }).toEqual(before.locks)
        expect({ main: descriptorsOf(fixture.R), wal: descriptorsOf(fixture.wal), shm: descriptorsOf(fixture.shm) }).toEqual(before.fds)
        expect(probe.stats().prepared - statementsBefore).toBe(15 * (3 + 1)) // three ordinary statements and one guarded statement per round
        expect(probe.stats().prepared).toBe(probe.stats().finalized)
      })
    })
  })
}

describe("F2 placement lookup fixture gate (always runs)", () => {
  test(`gate: ${gate.summary}`, () => {
    expect(["evidence", "rehearsal", "off"]).toContain(gate.mode)
    expect(HOST_PROFILES.map(profile => profile.version)).toEqual([...HOST_VERSIONS]) // both profiles are the ones the real-engine cases run for
  })

  test(`the reader, its profile table and the consumer the composition drives are the pinned candidate's (consumer: ${gate.consumerIsCandidate}); anything else makes every real-engine case a non-evidence skip`, () => {
    if (gate.mode === "evidence") expect(gate.readerIsCandidate).toBe(true)
    else expect(gate.pinnedEngine && gate.readerIsCandidate && gate.filesystem === "device agrees" && process.platform === "linux").toBe(false)
    expect(suite === describe.skip).toBe(gate.mode === "off" || (gate.mode === "evidence" && !gate.consumerIsCandidate))
  })
})
