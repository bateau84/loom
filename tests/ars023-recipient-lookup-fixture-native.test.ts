// ARS-023 r6 (915d301) Part B, "D" proof, SYNTHETIC SQLite FIXTURE LEVEL ONLY: the schema guard R1-R3 and the fixed lookup statement R4 run as written in
// the spec against throwaway in-memory databases built from scratch on the pinned engine. Companions: tests/helpers/ars023-recipient-lookup-fixture.ts and
// the generated host SQL text in tests/helpers/ars023-host-ddl.ts. This revises the third-revision fixture a74473d as the spec's "Fixture handoff" asks.
//
// EVIDENCE CLASS: "fixture" (ADR-011 fixture rules). Evidence only on Bun 1.4.4 with sqlite_version() 3.53.4 on Linux; on any other engine the suites are
// skipped, or with LOOM_ARS023_D_REHEARSAL=1 run as a REHEARSAL whose titles say "NOT EVIDENCE". The evidence layout is the host's rowid table, run once per
// published profile (2.5.1 and 2.6.1; their session_part DDL is byte-identical). WITHOUT ROWID runs are rehearsals and never evidence. No production
// capability, reader, wiring or native database access exists here, and nothing in this file stands in for a production, generation, placement or
// lifecycle guarantee.
//
// UPDATE (component slice): the statements R1-R4 and B3's expected rows are no longer transcribed in this fixture. They are the PRODUCTION module's
// (src/dispatch-recipient-lookup.ts, ARS-023 r7 6269c6e), imported by tests/helpers/ars023-recipient-lookup-fixture.ts, so every case below runs the text that
// will ship. Item 1 below is therefore settled by the production module's own digest test (tests/dispatch-recipient-lookup-native.test.ts), and the test-side
// acceptance double of item 4 is gone: its rule is the production code's, asserted there and, for the length/NUL half, in "NUL and length" below.
//
// WHAT CHANGED SINCE a74473d (the handoff's nine items):
//   1 R1-R4 are B3/B4 of r6 byte for byte (checked against the spec text by a script outside the repository).
//   2 DEF-1 is a pass: a malformed, BLOB or JSONB part leaves only its own call unbound; uniqueness counts every part first ("bad duplicate" cases).
//   3 AMB-5 is a pass: R4 accepts strict RFC-8259 text only; JSON5 and over-deep text give NULL.
//   4 AMB-4: R1-R3 are ordered (R3: fork_session_id, parent_id). Raw R4 returns an over-long or NUL-bearing child ID unchanged; the per-call rejection is
//     asserted against a reader DOUBLE of B4's acceptance rule (the double restates the rule; the production owner must implement it).
//   5 AMB-3 stays a characterization (raw part_rows 1 versus 0); D9's wire equivalence stays an integration case.
//   6 AMB-1/AMB-2: verbatim rowid DDL; D17's plan lines are asserted before and after ANALYZE; "r uses the primary key" is retired.
//   7 The differential oracle parses strictly (JSON.parse on text only; BLOB, JSON5 and depth over 1000 give NULL); duplicate member names are outside it.
//   8 Mutations that must be killed are run by a script outside the repository (typeof guard, flag 6, json_* hoisted out of the innermost CASE, g filtered
//     by json_valid, R3 without ORDER BY), in addition to the earlier fifteen.
//   9 The todo cases stay deferred; D12's "DEF-1 decides" note is settled (part content is never a source failure).
//
// NOT COVERED (deferred integration cases; see the todo list at the bottom): ADR-014 marks, recipientLifetime, sealed handles, ADR-013 E(X), the production
// reader/prepare site/latches, revalidation, wire shapes, the full 75-migration host schema, stock proof S1-S6 and S-D.
import { createHash } from "node:crypto"
import { afterEach, describe, expect, test } from "bun:test"
import type { Database } from "bun:sqlite"
import type { DispatchBatchResult } from "../src/dispatch-recipient-lookup.js"
import {
  SEARCH_DOCUMENT_TABLE, SEARCH_FTS_TABLE, SEARCH_INDEXED_TYPES, SEARCH_SOURCE_VIEW, SESSION_PART_SEARCH_TRIGGERS, SESSION_PART_STATEMENTS,
} from "./helpers/ars023-host-ddl.js"
import {
  accessLines, APPROVED_REPORTED_CASE, asWithoutRowid, BATCH_SIZE, containment, createFixture, edit, parseCase, reportedExpression, enterReaderMode, evaluateGate, FAMILY, guardVerdict, Jsonb, key,
  LOOKUP_SQL, lookup, planOf, PROFILES, prng, R1_EXPECTED, R2_EXPECTED, R3_EXPECTED, readBatch, readSchemaGuard, referenceLookup, REPORT_ENV, SCHEMA_GUARD_SQL, seedFamily, seedPart,
  seedSession, SESSION_V2_COLUMNS, snapshot, subagentData, totalChanges, verbatimPartStatements, type DdlOptions, type Key, type Layout, type LookupRow, type ProfileId,
} from "./helpers/ars023-recipient-lookup-fixture.js"

const gate = evaluateGate()
const suite = gate.mode === "off" ? describe.skip : describe
const report = (line: string) => { if (process.env[REPORT_ENV] === "1") console.info(`[ARS023-D] ${line}`) }

type Variant = Readonly<{ name: string; profile: ProfileId; layout: Layout; evidence: boolean }>
const VARIANTS: readonly Variant[] = [
  ...PROFILES.map((profile): Variant => ({ name: `profile ${profile}, verbatim rowid DDL`, profile, layout: "rowid", evidence: true })),
  { name: "REHEARSAL, NOT EVIDENCE: WITHOUT ROWID", profile: "2.5.1", layout: "without-rowid", evidence: false },
]
const tagOf = (variant: Variant) => (variant.evidence ? (gate.mode === "evidence" ? "" : gate.mode === "rehearsal" ? " [REHEARSAL, NOT EVIDENCE]" : " [NOT RUN: evidence gate failed]") : gate.mode === "off" ? " [NOT RUN: evidence gate failed]" : "")

const open: Database[] = []
const track = (db: Database) => { open.push(db); return db }
afterEach(() => { for (let db = open.pop(); db; db = open.pop()) db.close() })

const X = FAMILY.x
const C1 = FAMILY.child1
const C2 = FAMILY.child2
const CONTROL = key("m_ctl", "call_ctl")
const bound = (recipient: string, i = 0): LookupRow => ({ i, part_rows: 1, recipient })
const unbound = (i: number, partRows = 1): LookupRow => ({ i, part_rows: partRows, recipient: null })
const nest = (n: number) => "[".repeat(n) + "]".repeat(n)

/** A valid control part in the same database: every negative case must run beside a positive that binds, so it cannot pass for an unrelated reason. */
function seedControl(db: Database) { seedPart(db, { message: "m_ctl", session: X, ordinal: 0, call: "call_ctl", data: subagentData("call_ctl", C1) }) }

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex")
/** Tamper tripwire for the embedded host SQL text; regenerate ars023-host-ddl.ts and these two values together, after re-checking the staged packages. */
const PART_SQL_SHA256 = "a4f86bb91ba875dc170e4836405da626185c899d80b6e2a0fed9ffbb2a8f95d8"
const SEARCH_SQL_SHA256 = "c61c85c05fc106ae2dab0275c88748e135fad5f72c483c2a740e44af805e48b0"

// ---------------------------------------------------------------------------------------------------------------------------------
// Always run: the gate and facts about the transcribed text that need no engine.

describe("ARS-023 D fixture: gate and transcription facts (always run)", () => {
  test(`engine gate: ${gate.mode} (Bun ${gate.bun}, SQLite ${gate.sqlite}); ${gate.why}`, () => {
    expect(["evidence", "rehearsal", "off"]).toContain(gate.mode)
    if (gate.mode === "evidence") { expect(gate.bun).toBe("1.4.4"); expect(gate.sqlite).toBe("3.53.4") }
  })

  test("R4 is one statement with 1 + 3 x 50 numbered parameters, ?1..?151", () => {
    const numbers = [...LOOKUP_SQL.matchAll(/\?(\d+)/g)].map(m => Number(m[1]))
    expect(new Set(numbers).size).toBe(1 + 3 * BATCH_SIZE)
    expect(Math.min(...numbers)).toBe(1)
    expect(Math.max(...numbers)).toBe(151)
    expect(LOOKUP_SQL).not.toContain(";")
  })

  test("D18 (text only): R4 reads exactly B4's column list and four JSON paths, and every json_type/json_extract sits inside the innermost CASE", () => {
    const paths = new Set([...LOOKUP_SQL.matchAll(/'(\$\.[^']+)'/g)].map(m => m[1]))
    expect([...paths].sort()).toEqual(["$.id", "$.name", "$.state.metadata.sessionID", "$.state.status"])
    for (const forbidden of ["json_each", "json_tree", "slug", "time_created", "time_updated", "native", "content", "output", "input", "error"]) expect(LOOKUP_SQL.toLowerCase()).not.toContain(forbidden)
    expect([...LOOKUP_SQL.matchAll(/\b(?:FROM|JOIN)\s+(\w+)/g)].map(m => m[1]).sort()).toEqual(["g", "k", "k", "k", "session_part", "session_part", "session_v2", "u"])
    const columns = (alias: string) => [...new Set([...LOOKUP_SQL.matchAll(new RegExp(`\\b${alias}\\.(\\w+)`, "g"))].map(m => m[1]!))].sort()
    expect(columns("p")).toEqual(["call_id", "message_id", "ordinal", "session_id"])
    expect(columns("q")).toEqual(["data", "message_id", "ordinal", "session_id", "type"])
    expect(columns("s")).toEqual(["fork_session_id", "id", "parent_id"])
    // The only whole-value functions on `data` are typeof, the byte test (CAST to BLOB, only inside instr) and json_valid(..., 1); `g` never touches `data`.
    const uses = [...LOOKUP_SQL.matchAll(/(\w+)\(q\.data/g)].map(m => m[1])
    expect([...new Set(uses)].sort()).toEqual(["CAST", "json_extract", "json_type", "json_valid", "typeof"])
    expect([...LOOKUP_SQL.matchAll(/instr\(CAST\(q\.data AS BLOB\), x'00'\) = 0/g)].length).toBe(1)
    expect(LOOKUP_SQL.match(/\bCAST\(/g)?.length).toBe(2) // the data byte test and the recipient byte test, nothing else
    expect([...LOOKUP_SQL.matchAll(/json_valid\(q\.data[^)]*\)/g)].map(m => m[0])).toEqual(["json_valid(q.data, 1)"])
    const innermost = LOOKUP_SQL.indexOf("CASE WHEN json_valid(q.data, 1) = 1 THEN")
    const firstPath = Math.min(LOOKUP_SQL.indexOf("json_type(q.data"), LOOKUP_SQL.indexOf("json_extract(q.data"))
    expect(innermost).toBeGreaterThan(LOOKUP_SQL.indexOf("CASE WHEN typeof(q.data) = 'text' THEN"))
    expect(firstPath).toBeGreaterThan(innermost)
    const g = LOOKUP_SQL.slice(LOOKUP_SQL.indexOf("g AS ("), LOOKUP_SQL.indexOf("u AS ("))
    expect(g).not.toMatch(/json|data/)
    // The ordinal is selected inside `g` and consumed by the full-key probe in `u`; it is not in the final select list.
    expect(g).toContain("min(p.ordinal) AS ord")
    expect(LOOKUP_SQL).toContain("q.ordinal = g.ord")
    expect(LOOKUP_SQL.slice(LOOKUP_SQL.lastIndexOf("SELECT u.i"))).toBe("SELECT u.i AS i, u.part_rows AS part_rows,\n  (SELECT s.id FROM session_v2 AS s\n   WHERE s.id = u.reported AND s.parent_id = ?1 AND s.fork_session_id IS NULL\n     AND instr(CAST(s.id AS BLOB), x'00') = 0) AS recipient\nFROM u\nORDER BY u.i")
  })

  test("D18 containment: the whole approved expression is exactly four nested CASEs, every q.data read is inside them, and nothing else in R4 reads data", () => {
    expect(parseCase(reportedExpression(LOOKUP_SQL).expression)).toEqual(APPROVED_REPORTED_CASE)
    expect(containment(LOOKUP_SQL)).toEqual({ ok: true, problems: [] })
    expect((reportedExpression(LOOKUP_SQL).expression.match(/q\.data/g) ?? []).length).toBe(11)
    // The checker's own limits, on text alone: shapes it must refuse (each also passes a first-path-only check).
    for (const differs of [
      "CASE WHEN typeof(q.data) = 'text' THEN CASE WHEN json_valid(q.data, 1) = 1 THEN json_extract(q.data, '$.id') END END", // one level short
      "CASE WHEN typeof(q.data) = 'text' THEN CASE WHEN json_valid(q.data, 1) = 1 THEN CASE WHEN 1 = 1 THEN 1 END END ELSE 0 END", // an ELSE
    ]) expect(JSON.stringify(parseCase(differs))).not.toBe(JSON.stringify(APPROVED_REPORTED_CASE))
    for (const unparseable of ["CASE typeof(q.data) WHEN 'text' THEN 1 END", "CASE WHEN 1 THEN 2 WHEN 3 THEN 4 END", "CASE WHEN 1 THEN 2", "CASE WHEN 1 THEN 2 END tail"]) expect(() => parseCase(unparseable)).toThrow()
    expect(containment(`${LOOKUP_SQL}\n-- json_extract(q.data, '$.x')`).ok).toBe(false) // a stray read after the expression
    expect(containment(LOOKUP_SQL.replace("min(p.ordinal) AS ord", "min(p.ordinal) AS ord, json_valid(p.data, 1) AS v")).ok).toBe(false) // a data read in g
  })

  test("R1-R3 are three ordered pragma reads that name no part row or JSON path", () => {
    for (const sql of Object.values(SCHEMA_GUARD_SQL)) { expect(sql).toMatch(/FROM pragma_(table|index)_info\(/); expect(sql).toMatch(/ORDER BY (cid|seqno|name)$/); expect(sql).not.toContain("json") }
  })

  test("the embedded host SQL is the verbatim text: both profiles share one session_part migration, lower-case host types, a rowid table, call_id in no index", () => {
    expect(verbatimPartStatements("2.5.1")).toEqual(verbatimPartStatements("2.6.1"))
    const [table, index] = SESSION_PART_STATEMENTS
    expect(table).toContain("`message_id` text NOT NULL")
    expect(table).toContain("`data` text NOT NULL")
    expect(table).toContain("`call_id` text,")
    expect(table).toContain("PRIMARY KEY(`message_id`, `ordinal`)")
    expect(table).not.toContain("WITHOUT ROWID")
    expect(index).toBe("CREATE INDEX `session_part_session_message_idx` ON `session_part` (`session_id`,`message_id`,`ordinal`);")
    expect(sha256(SESSION_PART_STATEMENTS.join("\u0000"))).toBe(PART_SQL_SHA256)
    expect(sha256([SEARCH_INDEXED_TYPES, SEARCH_DOCUMENT_TABLE, SEARCH_FTS_TABLE, SEARCH_SOURCE_VIEW, ...Object.entries(SESSION_PART_SEARCH_TRIGGERS).flat()].join("\u0000"))).toBe(SEARCH_SQL_SHA256)
    expect(Object.keys(SESSION_PART_SEARCH_TRIGGERS)).toEqual(["session_search_part_insert", "session_search_part_update", "session_search_part_delete"])
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Containment, shown with engine evidence: behaviour-preserving hoists of json_type/json_extract out of the innermost CASE (B4 forbids every one of them).
// Each hoist returns exactly the rows of the approved R4 on the pinned engine, so no behavioural test could ever see it; the shape check must.

type Hoist = Readonly<{ name: string; edits: readonly (readonly [string, string])[] }>
const HOISTS: readonly Hoist[] = [
  { name: "the final recipient json_extract moved out of the innermost CASE", edits: [
    ["CASE WHEN json_type(q.data, '$.id') = 'text'\n", "CASE WHEN CASE WHEN json_type(q.data, '$.id') = 'text'\n"],
    ["\n              THEN json_extract(q.data, '$.state.metadata.sessionID') END", "\n              THEN 1 END = 1\n              THEN json_extract(q.data, '$.state.metadata.sessionID') END"],
  ] },
  { name: "json_type($.state.status) moved to the json_valid CASE", edits: [
    ["\n                    AND json_type(q.data, '$.state.status') = 'text'", ""],
    ["CASE WHEN json_valid(q.data, 1) = 1 THEN", "CASE WHEN json_valid(q.data, 1) = 1 AND json_type(q.data, '$.state.status') = 'text' THEN"],
  ] },
  { name: "json_extract($.id) = k.cid moved to the json_valid CASE", edits: [
    ["\n                    AND json_extract(q.data, '$.id') = k.cid", ""],
    ["CASE WHEN json_valid(q.data, 1) = 1 THEN", "CASE WHEN json_valid(q.data, 1) = 1 AND json_extract(q.data, '$.id') = k.cid THEN"],
  ] },
  { name: "json_type($.state.metadata.sessionID), the last condition, moved to the json_valid CASE", edits: [
    ["\n                    AND json_type(q.data, '$.state.metadata.sessionID') = 'text'", ""],
    ["CASE WHEN json_valid(q.data, 1) = 1 THEN", "CASE WHEN json_valid(q.data, 1) = 1 AND json_type(q.data, '$.state.metadata.sessionID') = 'text' THEN"],
  ] },
  { name: "an ELSE NULL added to the innermost CASE", edits: [
    ["\n              THEN json_extract(q.data, '$.state.metadata.sessionID') END", "\n              THEN json_extract(q.data, '$.state.metadata.sessionID') ELSE NULL END"],
  ] },
  // Amendment 2's byte guard. json_valid never raises, so the order of the two guards cannot change a row; only the shape check can see it.
  { name: "the raw-U+0000 byte guard moved after json_valid", edits: [
    ["CASE WHEN instr(CAST(q.data AS BLOB), x'00') = 0 THEN\n            CASE WHEN json_valid(q.data, 1) = 1 THEN", "CASE WHEN json_valid(q.data, 1) = 1 THEN\n            CASE WHEN instr(CAST(q.data AS BLOB), x'00') = 0 THEN"],
  ] },
  { name: "the raw-U+0000 byte guard folded into the json_valid CASE", edits: [
    ["CASE WHEN instr(CAST(q.data AS BLOB), x'00') = 0 THEN\n            CASE WHEN json_valid(q.data, 1) = 1 THEN", "CASE WHEN 1 = 1 THEN\n            CASE WHEN json_valid(q.data, 1) = 1 AND instr(CAST(q.data AS BLOB), x'00') = 0 THEN"],
  ] },
]
const hoisted = (hoist: Hoist): string => hoist.edits.reduce((sql, [from, to]) => {
  const occurrences = sql.split(from).length - 1
  if (occurrences !== 1) throw new Error(`hoist pattern found ${occurrences} times: ${JSON.stringify(from.slice(0, 70))}`)
  return sql.replace(from, () => to)
}, LOOKUP_SQL)

suite(`ARS-023 D fixture: containment of the whole R4 expression${gate.mode === "evidence" ? "" : ` [${gate.mode === "rehearsal" ? "REHEARSAL, NOT EVIDENCE" : "NOT RUN: evidence gate failed"}]`}`, () => {
  const corpus = (db: Database): Key[] => {
    seedFamily(db); seedControl(db)
    const part = (call: string, data: unknown, extra: { type?: string } = {}) => seedPart(db, { message: "m_h", session: X, ordinal: seq++, call, data, ...extra })
    let seq = 0
    part("c_ok", subagentData("c_ok", C1))
    part("c_err", subagentData("c_err", C2, "error"))
    part("c_task", { id: "c_task", name: "task", state: { status: "completed", metadata: { sessionID: C1 } } })
    part("c_id", subagentData("other", C1))
    part("c_run", subagentData("c_run", C1, "running"))
    part("c_num", subagentData("c_num", 123))
    part("c_nostate", { id: "c_nostate", name: "subagent" })
    part("c_bad", "{oops")
    part("c_j5", `{id:'c_j5',name:'subagent',state:{status:'completed',metadata:{sessionID:'${C1}'}}}`)
    part("c_blob", new Uint8Array([1, 2, 3]))
    part("c_bytes", new TextEncoder().encode(JSON.stringify(subagentData("c_bytes", C1))))
    part("c_jsonb", new Jsonb(JSON.stringify(subagentData("c_jsonb", C1))))
    part("c_sib", subagentData("c_sib", FAMILY.sibling))
    part("c_txt", subagentData("c_txt", C1), { type: "text" })
    part("c_dup", subagentData("c_dup", C1)); part("c_dup", "{oops")
    part("c_nul", JSON.stringify(subagentData("c_nul", C1)) + "\u0000junk") // raw U+0000 after a complete report: json_valid alone accepts it (concern a413586d)
    seedSession(db, { id: "123", parent: X })
    return [CONTROL, ...["c_ok", "c_err", "c_task", "c_id", "c_run", "c_num", "c_nostate", "c_bad", "c_j5", "c_blob", "c_bytes", "c_jsonb", "c_sib", "c_txt", "c_dup", "c_nul", "c_missing"].map(call => key("m_h", call, call === "c_err" ? "error" : "completed"))]
  }

  test("the approved R4 passes the containment check, and the corpus is not vacuous (several keys bind, many do not)", () => {
    expect(containment(LOOKUP_SQL)).toEqual({ ok: true, problems: [] })
    const db = track(createFixture()); const keys = corpus(db)
    const rows = lookup(db, X, keys)
    expect(rows.filter(r => r.recipient !== null).length).toBe(3) // control, c_ok, c_err
    expect(rows.filter(r => r.recipient === null && r.part_rows === 1).length).toBe(13) // 12 earlier shapes and the NUL-suffixed part
    expect(rows.filter(r => r.part_rows === 2).length).toBe(1)
    expect(rows.filter(r => r.part_rows === 0).length).toBe(1)
  })

  for (const hoist of HOISTS) {
    test(`${hoist.name}: identical rows on the pinned engine, and the containment check rejects it`, () => {
      const sql = hoisted(hoist)
      expect(sql).not.toBe(LOOKUP_SQL)
      const db = track(createFixture()); const keys = corpus(db)
      expect(lookup(db, X, keys, sql)).toEqual(lookup(db, X, keys)) // no test of behaviour can tell them apart
      const verdict = containment(sql)
      expect(verdict.ok).toBe(false)
      expect(verdict.problems.length).toBeGreaterThan(0)
    })
  }
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Per-variant suites: both published profiles on the verbatim rowid DDL, plus the WITHOUT ROWID rehearsal.

for (const variant of VARIANTS) {
  const make = (extra: DdlOptions = {}) => track(createFixture({ profile: variant.profile, layout: variant.layout, ...extra }))
  const [partTable, partIndex] = verbatimPartStatements(variant.profile)
  const withParts = (table: string, index: string | null = partIndex) => ({ partStatements: index === null ? [table] : [table, index] })

  suite(`ARS-023 D fixture [${variant.name}]${tagOf(variant)}`, () => {
    // -------------------------------------------------------------------------------------------------------------------------
    describe("R1-R3 schema guard (D11, schema half)", () => {
      test("the verbatim host DDL (lower-case text/integer) returns exactly the spec's rows in the spec's order", () => {
        const db = make()
        expect(readSchemaGuard(db)).toEqual({ r1: [...R1_EXPECTED], r2: [...R2_EXPECTED], r3: [...R3_EXPECTED] })
        expect(guardVerdict(db)).toEqual({ r1: true, r2: true, r3: true })
        expect(db.query("SELECT sql FROM sqlite_master WHERE name = 'session_part'").get()).toEqual({ sql: expect.stringContaining("`data` text NOT NULL") }) // lower-case is what the host declares
      })

      const swapped = edit(partTable, "          `type` text NOT NULL,\n          `call_id` text,\n", "          `call_id` text,\n          `type` text NOT NULL,\n")
      // Each drift differs from the verbatim positive in ONE property; the verdict says which guard notices it and that the other two still pass.
      const drifts: [string, DdlOptions, { r1: boolean; r2: boolean; r3: boolean }][] = [
        ["data declared blob", withParts(edit(partTable, "`data` text NOT NULL", "`data` blob NOT NULL")), { r1: false, r2: true, r3: true }],
        ["data declared with a custom type name (json is not canonicalised)", withParts(edit(partTable, "`data` text NOT NULL", "`data` json NOT NULL")), { r1: false, r2: true, r3: true }],
        ["ordinal declared text", withParts(edit(partTable, "`ordinal` integer NOT NULL", "`ordinal` text NOT NULL")), { r1: false, r2: true, r3: true }],
        ["call_id column missing", withParts(edit(partTable, "          `call_id` text,\n", "")), { r1: false, r2: true, r3: true }],
        ["an extra column", withParts(edit(partTable, "          `data` text NOT NULL,\n", "          `data` text NOT NULL,\n          `extra` text,\n")), { r1: false, r2: true, r3: true }],
        ["type and call_id swapped (column order)", withParts(swapped), { r1: false, r2: true, r3: true }],
        ["primary key is message_id only (ordinal not in the key)", withParts(edit(partTable, "PRIMARY KEY(`message_id`, `ordinal`)", "PRIMARY KEY(`message_id`)")), { r1: false, r2: true, r3: true }],
        ["primary key order is (ordinal, message_id)", withParts(edit(partTable, "PRIMARY KEY(`message_id`, `ordinal`)", "PRIMARY KEY(`ordinal`, `message_id`)")), { r1: false, r2: true, r3: true }],
        ["index missing", withParts(partTable, null), { r1: true, r2: false, r3: true }],
        ["index columns reordered", withParts(partTable, edit(partIndex, "(`session_id`,`message_id`,`ordinal`)", "(`message_id`,`session_id`,`ordinal`)")), { r1: true, r2: false, r3: true }],
        ["index has a fourth column", withParts(partTable, edit(partIndex, "`ordinal`)", "`ordinal`,`call_id`)")), { r1: true, r2: false, r3: true }],
        ["index has two columns", withParts(partTable, edit(partIndex, ",`ordinal`)", ")")), { r1: true, r2: false, r3: true }],
        ["index has another name", withParts(partTable, edit(partIndex, "`session_part_session_message_idx`", "`session_part_other_idx`")), { r1: true, r2: false, r3: true }],
        ["session_v2.parent_id declared integer", { sessionColumns: SESSION_V2_COLUMNS.map(c => c.replace("`parent_id` text", "`parent_id` integer")) }, { r1: true, r2: true, r3: false }],
        ["session_v2.fork_session_id missing", { sessionColumns: SESSION_V2_COLUMNS.filter(c => !c.startsWith("`fork_session_id`")) }, { r1: true, r2: true, r3: false }],
        ["session_v2 has neither parent_id nor fork_session_id", { sessionColumns: SESSION_V2_COLUMNS.filter(c => !c.startsWith("`parent_id`") && !c.startsWith("`fork_session_id`")) }, { r1: true, r2: true, r3: false }],
      ]
      for (const [name, options, expected] of drifts) {
        test(`drift: ${name} -> ${JSON.stringify(expected)}`, () => {
          expect(guardVerdict(make())).toEqual({ r1: true, r2: true, r3: true }) // positive control, same run
          expect(guardVerdict(make(options))).toEqual(expected)
        })
      }

      test("CHECKED, not a defect: the engine canonicalises the case of declared text/integer, so the host's lower-case DDL passes R1 and R3 exactly", () => {
        const db = make()
        expect(readSchemaGuard(db).r1.map(r => r.type)).toEqual(R1_EXPECTED.map(r => r.type))
        expect(readSchemaGuard(db).r3.map(r => r.type)).toEqual(["TEXT", "TEXT"])
      })

      test("AMB-4 resolved: R3's rows arrive as fork_session_id then parent_id whatever the table's column order; R1 follows cid order", () => {
        const reordered = [...SESSION_V2_COLUMNS.filter(c => !c.startsWith("`parent_id`") && !c.startsWith("`fork_session_id`")), "`parent_id` text", "`fork_session_id` text"]
        const db = make({ sessionColumns: reordered })
        expect(readSchemaGuard(db).r3.map(r => r.name)).toEqual(["fork_session_id", "parent_id"])
        expect(guardVerdict(db)).toEqual({ r1: true, r2: true, r3: true })
        // The same rows without ORDER BY come back in table order: the ORDER BY is what the guard relies on.
        expect((db.query("SELECT name FROM pragma_table_info('session_v2') WHERE name IN ('parent_id', 'fork_session_id')").all() as { name: string }[]).map(r => r.name)).toEqual(["parent_id", "fork_session_id"])
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("R4 result shape and the ordinal (B4)", () => {
      test("the result has exactly the columns i, part_rows, recipient; ordinal, data and slug are never returned", () => {
        const db = make(); seedFamily(db); seedControl(db)
        expect(db.query(LOOKUP_SQL).columnNames).toEqual(["i", "part_rows", "recipient"])
        expect(Object.keys(lookup(db, X, [CONTROL])[0]!)).toEqual(["i", "part_rows", "recipient"])
      })

      test("only bound key rows are returned, in ascending i; unused rows (NULL) and rows with a NULL message produce nothing", () => {
        const db = make(); seedFamily(db); seedControl(db)
        expect(lookup(db, X, [])).toEqual([])
        expect(lookup(db, X, [key(null, null, null), CONTROL, key(null, "call_ctl"), key("m_ctl", "call_ctl")])).toEqual([bound(C1, 1), bound(C1, 3)])
        const full = lookup(db, X, Array.from({ length: BATCH_SIZE }, () => CONTROL))
        expect(full.map(r => r.i)).toEqual(Array.from({ length: BATCH_SIZE }, (_, i) => i))
        expect(full.every(r => r.part_rows === 1 && r.recipient === C1)).toBe(true)
        expect(() => lookup(db, X, Array.from({ length: BATCH_SIZE + 1 }, () => CONTROL))).toThrow(/at most 50/)
      })

      test("ordinal selects the one part: keys at ordinals 0, 7 and 9 of one message resolve to their own parts, beside decoys at other ordinals", () => {
        const db = make(); seedFamily(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: null, type: "text", data: { type: "text", text: "hello" } })
        seedPart(db, { message: "m1", session: X, ordinal: 3, call: "decoy", data: subagentData("decoy", C2) })
        seedPart(db, { message: "m1", session: X, ordinal: 7, call: "callB", data: subagentData("callB", C2) })
        seedPart(db, { message: "m1", session: X, ordinal: 9, call: "callC", data: subagentData("callC", C1) })
        expect(lookup(db, X, [key("m1", "callC"), key("m1", "callB"), key("m1", "nope")])).toEqual([bound(C1, 0), bound(C2, 1), unbound(2, 0)])
      })

      test("the same call id at the same ordinal in two messages resolves per message", () => {
        const db = make(); seedFamily(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_k", data: subagentData("call_k", C1) })
        seedPart(db, { message: "m2", session: X, ordinal: 0, call: "call_k", data: subagentData("call_k", C2) })
        expect(lookup(db, X, [key("m2", "call_k"), key("m1", "call_k")])).toEqual([bound(C2, 0), bound(C1, 1)])
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("uniqueness before validity (D5)", () => {
      test("two part rows of X with the same message and call id give part_rows 2 and no recipient, even when both are valid", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_k", data: subagentData("call_k", C1) })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "call_k", data: subagentData("call_k", C1) })
        expect(lookup(db, X, [CONTROL, key("m1", "call_k")])).toEqual([bound(C1, 0), unbound(1, 2)])
      })

      test("bad duplicate: one valid and one malformed part with the same key give part_rows 2 and NULL, never the valid one's recipient", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_k", data: subagentData("call_k", C1) })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "call_k", data: "{oops" })
        seedPart(db, { message: "m2", session: X, ordinal: 0, call: "call_b", data: new Uint8Array([1, 2, 3]) }) // BLOB twin
        seedPart(db, { message: "m2", session: X, ordinal: 1, call: "call_b", data: subagentData("call_b", C2) })
        seedPart(db, { message: "m3", session: X, ordinal: 0, call: "call_j", data: `{id:'call_j',name:'subagent',state:{status:'completed',metadata:{sessionID:'${C1}'}}}` }) // JSON5 twin
        seedPart(db, { message: "m3", session: X, ordinal: 1, call: "call_j", data: subagentData("call_j", C1) })
        expect(lookup(db, X, [CONTROL, key("m1", "call_k"), key("m2", "call_b"), key("m3", "call_j")])).toEqual([bound(C1, 0), unbound(1, 2), unbound(2, 2), unbound(3, 2)])
      })

      test("two malformed parts with one key give part_rows 2 and NULL with no error, in a batch whose control still binds", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_k", data: "{oops" })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "call_k", data: "[1,2" })
        expect(lookup(db, X, [CONTROL, key("m1", "call_k")])).toEqual([bound(C1, 0), unbound(1, 2)])
      })

      test("uniqueness counts rows of any type: a valid part beside a text part with the same key is still not unique", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_k", data: subagentData("call_k", C1) })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "call_k", type: "text", data: { type: "text" } })
        expect(lookup(db, X, [CONTROL, key("m1", "call_k")])[1]).toEqual(unbound(1, 2))
      })

      test("rows of other Sessions with the same message and call id are not counted for X (fork copy, H11), and X's own row is still unique", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_k", data: subagentData("call_k", C1) })
        seedPart(db, { message: "m1", session: FAMILY.sibling, ordinal: 1, call: "call_k", data: subagentData("call_k", C1) })
        seedPart(db, { message: "m_copy", session: FAMILY.fork, ordinal: 0, call: "call_k", data: subagentData("call_k", C1) })
        expect(lookup(db, X, [CONTROL, key("m1", "call_k"), key("m_copy", "call_k")])).toEqual([bound(C1, 0), bound(C1, 1), unbound(2, 0)])
        // The other Session's own lookup sees only its own row; its relation to the named child is what refuses it.
        expect(lookup(db, FAMILY.sibling, [key("m1", "call_k")])).toEqual([unbound(0)])
        expect(lookup(db, FAMILY.fork, [key("m_copy", "call_k")])).toEqual([unbound(0)])
      })

      test("keys are matched as (message, call) pairs: a pair that exists only as a cross product of the batch's messages and calls finds nothing", () => {
        const db = make(); seedFamily(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_a", data: subagentData("call_a", C1) })
        seedPart(db, { message: "m2", session: X, ordinal: 0, call: "call_b", data: subagentData("call_b", C2) })
        expect(lookup(db, X, [key("m1", "call_a"), key("m2", "call_b"), key("m1", "call_b"), key("m2", "call_a")])).toEqual([bound(C1, 0), bound(C2, 1), unbound(2, 0), unbound(3, 0)])
      })

      test("one message with many keys, and one call id in many messages, stay separate; repeated keys in a batch each answer under their own i", () => {
        const db = make(); seedFamily(db)
        for (let n = 0; n < 5; n++) seedPart(db, { message: "m1", session: X, ordinal: n, call: `call_${n}`, data: subagentData(`call_${n}`, n % 2 ? C2 : C1) })
        for (let n = 0; n < 3; n++) seedPart(db, { message: `mm${n}`, session: X, ordinal: 0, call: "shared", data: subagentData("shared", n % 2 ? C2 : C1) })
        const keys = [key("m1", "call_4"), key("m1", "call_1"), key("mm1", "shared"), key("mm2", "shared"), key("m1", "call_4")]
        expect(lookup(db, X, keys)).toEqual([bound(C1, 0), bound(C2, 1), bound(C2, 2), bound(C1, 3), bound(C1, 4)])
      })

      test("AMB-3 stays a characterization: an ineligible child and a missing part differ in raw part_rows (1 versus 0); only the wire can make them equivalent (D9)", () => {
        const db = make(); seedFamily(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_sib", data: subagentData("call_sib", FAMILY.sibling) })
        expect(lookup(db, X, [key("m1", "call_sib"), key("m1", "call_missing")])).toEqual([unbound(0, 1), unbound(1, 0)])
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("exact key and child filtering (D8, D3)", () => {
      const relations: [string, string, string | null][] = [
        ["a non-fork child of X", C1, C1],
        ["another non-fork child of X (hook before Loom's may redirect to it; the label limits the claim)", C2, C2],
        ["X itself", X, null],
        ["X's parent", FAMILY.parent, null],
        ["X's sibling", FAMILY.sibling, null],
        ["X's grandchild", FAMILY.grandchild, null],
        ["a fork of X (parent_id NULL, fork_session_id = X)", FAMILY.fork, null],
        ["a child of X that is itself marked as a fork", FAMILY.forkChild, null],
        ["an unrelated Session", FAMILY.unrelated, null],
        ["a Session ID that does not exist", "ses_MISSING", null],
        ["an ID differing only in case", "SES_C1", null],
        ["an ID with a trailing space", "ses_C1 ", null],
      ]
      for (const [name, target, expected] of relations) {
        test(`relation: the persisted report names ${name} -> ${expected ?? "NULL"}`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_k", data: subagentData("call_k", target) })
          expect(lookup(db, X, [CONTROL, key("m1", "call_k")])).toEqual([bound(C1, 0), { i: 1, part_rows: 1, recipient: expected }])
        })
      }

      test("a part that is not X's is never read for X: the key finds no part, and X's lookup is not redirected by another Session's report", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m1", session: FAMILY.sibling, ordinal: 0, call: "call_k", data: subagentData("call_k", C1) })
        expect(lookup(db, X, [CONTROL, key("m1", "call_k")])).toEqual([bound(C1, 0), unbound(1, 0)])
      })

      test("status is part of the key: a Loom finish status that differs from the persisted one leaves part_rows 1 and no recipient (D3)", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_ok", data: subagentData("call_ok", C1, "completed") })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "call_err", data: subagentData("call_err", C2, "error") })
        const rows = lookup(db, X, [CONTROL, key("m1", "call_ok", "completed"), key("m1", "call_ok", "error"), key("m1", "call_err", "error"), key("m1", "call_err", "completed"),
          key("m1", "call_ok", "Completed"), key("m1", "call_ok", ""), key("m1", "call_ok", null)])
        expect(rows.map(r => r.recipient)).toEqual([C1, C1, null, C2, null, null, null, null])
        expect(rows.map(r => r.part_rows)).toEqual([1, 1, 1, 1, 1, 1, 1, 1])
      })

      test("message and call ids are matched literally: wildcard, quote, backslash, empty and NUL-bearing ids bind only themselves", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const ids = ["m%", "m_", "m'x", 'm"x', "m\\x", "", "a\u0000b", "💥", "x".repeat(200)]
        ids.forEach((id, n) => seedPart(db, { message: id, session: X, ordinal: 0, call: `c${n}`, data: subagentData(`c${n}`, n % 2 ? C2 : C1) }))
        ids.forEach((id, n) => expect(lookup(db, X, [key(id, `c${n}`)])).toEqual([bound(n % 2 ? C2 : C1)]))
        // Near misses: a wildcard or prefix of a stored id must not match it.
        expect(lookup(db, X, [key("m%", "c1"), key("mx", "c0"), key("m", "c0"), key("a", "c6"), key("a\u0000", "c6"), key("%", "c0"), key("m_", "c0")]).map(r => r.part_rows)).toEqual([0, 0, 0, 0, 0, 0, 0])
        const calls = ["c%", "c_", "c'x", "", "a\u0000b"]
        calls.forEach((id, n) => seedPart(db, { message: "mc", session: X, ordinal: n, call: id, data: subagentData(id, C1) }))
        calls.forEach(id => expect(lookup(db, X, [key("mc", id)])).toEqual([bound(C1)]))
        expect(lookup(db, X, [key("mc", "c"), key("mc", "%"), key("mc", "a"), key("mc", "c%x")]).map(r => r.part_rows)).toEqual([0, 0, 0, 0])
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("shape of the persisted part (D6): every reject sits beside a control that binds", () => {
      type Shape = { name: string; type?: string; data: (call: string) => unknown; status?: string; recipient: string | null; partRows?: number }
      const base = (call: string, over: Record<string, unknown> = {}, state: Record<string, unknown> = {}, metadata: Record<string, unknown> = { sessionID: C1 }) =>
        ({ id: call, type: "tool", name: "subagent", state: { status: "completed", ...state, metadata }, ...over })
      const shapes: Shape[] = [
        { name: "positive: error status matched by the key", data: call => subagentData(call, C2, "error"), status: "error", recipient: C2 },
        { name: "positive: unrelated extra fields, unicode and pretty-printed JSON", data: call => `{\n  "id": "${call}", "name": "subagent", "emoji": "💥", "state": { "status": "completed", "metadata": { "sessionID": "${C2}", "n": [1, {"a": null}] } }, "z": 1\n}`, recipient: C2 },
        { name: "positive: leading and trailing whitespace around strict JSON", data: call => ` \n\t${JSON.stringify(subagentData(call, C2))}\r\n `, recipient: C2 },
        { name: "column type 'text' with otherwise valid data", type: "text", data: call => subagentData(call, C1), recipient: null },
        { name: "column type 'TOOL'", type: "TOOL", data: call => subagentData(call, C1), recipient: null },
        { name: "column type empty", type: "", data: call => subagentData(call, C1), recipient: null },
        { name: "$.id differs from the key", data: () => subagentData("other_call", C1), recipient: null },
        { name: "$.id missing", data: () => base("x", { id: undefined }), recipient: null },
        { name: "$.id is a number", data: () => base("x", { id: 7 }), recipient: null },
        { name: "$.id is null", data: () => base("x", { id: null }), recipient: null },
        { name: "$.id is an object", data: call => base("x", { id: { v: call } }), recipient: null },
        { name: "$.name is 'task'", data: call => base(call, { name: "task" }), recipient: null },
        { name: "$.name is 'Subagent'", data: call => base(call, { name: "Subagent" }), recipient: null },
        { name: "$.name has a leading space", data: call => base(call, { name: " subagent" }), recipient: null },
        { name: "$.name has a trailing space", data: call => base(call, { name: "subagent " }), recipient: null },
        { name: "$.name is a number", data: call => base(call, { name: 1 }), recipient: null },
        { name: "$.name is missing", data: call => base(call, { name: undefined }), recipient: null },
        { name: "$.name is an array", data: call => base(call, { name: ["subagent"] }), recipient: null },
        { name: "$.state.status is 'running'", data: call => base(call, {}, { status: "running" }), recipient: null },
        { name: "$.state.status is 'Completed'", data: call => base(call, {}, { status: "Completed" }), recipient: null },
        { name: "$.state.status is a number", data: call => base(call, {}, { status: 1 }), recipient: null },
        { name: "$.state.status is null", data: call => base(call, {}, { status: null }), recipient: null },
        { name: "$.state.status is missing", data: call => base(call, {}, { status: undefined }), recipient: null },
        { name: "$.state is missing", data: call => ({ id: call, type: "tool", name: "subagent" }), recipient: null },
        { name: "$.state is a string", data: call => base(call, { state: "completed" }), recipient: null },
        { name: "$.state is an array", data: call => base(call, { state: [] }), recipient: null },
        { name: "$.state.metadata is missing", data: call => ({ id: call, name: "subagent", state: { status: "completed" } }), recipient: null },
        { name: "$.state.metadata is a string", data: call => ({ id: call, name: "subagent", state: { status: "completed", metadata: "ses_C1" } }), recipient: null },
        { name: "$.state.metadata is an array", data: call => ({ id: call, name: "subagent", state: { status: "completed", metadata: [C1] } }), recipient: null },
        { name: "sessionID missing", data: call => base(call, {}, {}, {}), recipient: null },
        { name: "sessionID null", data: call => base(call, {}, {}, { sessionID: null }), recipient: null },
        { name: "sessionID is the number 123 and a child with id '123' exists", data: call => base(call, {}, {}, { sessionID: 123 }), recipient: null },
        { name: "sessionID true", data: call => base(call, {}, {}, { sessionID: true }), recipient: null },
        { name: "sessionID is an object holding a valid child ID", data: call => base(call, {}, {}, { sessionID: { id: C1 } }), recipient: null },
        { name: "sessionID is an array holding a valid child ID", data: call => base(call, {}, {}, { sessionID: [C1] }), recipient: null },
        { name: "sessionID empty string", data: call => base(call, {}, {}, { sessionID: "" }), recipient: null },
        { name: "sessionID lower-cased", data: call => base(call, {}, {}, { sessionID: "ses_c1" }), recipient: null },
        { name: "sessionID with a leading space", data: call => base(call, {}, {}, { sessionID: " ses_C1" }), recipient: null },
        { name: "sessionID with a trailing space", data: call => base(call, {}, {}, { sessionID: "ses_C1 " }), recipient: null },
        { name: "sessionID with a NUL suffix (an embedded NUL does not truncate to a valid ID)", data: call => base(call, {}, {}, { sessionID: "ses_C1\u0000" }), recipient: null },
        { name: "sessionID '<valid ID> NUL <other valid ID>'", data: call => base(call, {}, {}, { sessionID: "ses_C1\u0000ses_C2" }), recipient: null },
        { name: "sessionID names no Session", data: call => base(call, {}, {}, { sessionID: "ses_MISSING" }), recipient: null },
        { name: "decoy: sessionID at the root only", data: call => ({ id: call, name: "subagent", sessionID: C1, state: { status: "completed", metadata: {} } }), recipient: null },
        { name: "decoy: sessionID in $.state only", data: call => ({ id: call, name: "subagent", state: { status: "completed", sessionID: C1, metadata: {} } }), recipient: null },
        { name: "decoy: sessionID in $.metadata (not under state)", data: call => ({ id: call, name: "subagent", metadata: { sessionID: C1 }, state: { status: "completed" } }), recipient: null },
        { name: "decoy: key spelled sessionId", data: call => base(call, {}, {}, { sessionId: C1 }), recipient: null },
        { name: "decoy: a root key literally named 'state.metadata.sessionID'", data: call => ({ id: call, name: "subagent", "state.metadata.sessionID": C1, state: { status: "completed", metadata: {} } }), recipient: null },
        { name: "root is a JSON array", data: () => [{ id: "x" }], recipient: null },
        { name: "root is the JSON text 'null'", data: () => "null", recipient: null },
        { name: "root is a JSON string", data: () => '"subagent"', recipient: null },
        { name: "root is a JSON number", data: () => "42", recipient: null },
        { name: "root is an empty object", data: () => ({}), recipient: null },
      ]
      for (const shape of shapes) {
        test(`${shape.name} -> ${shape.recipient ?? "unbound (part_rows 1)"}`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          seedSession(db, { id: "123", parent: X })
          seedPart(db, { message: "m_case", session: X, ordinal: 0, call: "call_case", type: shape.type, data: shape.data("call_case") })
          expect(lookup(db, X, [CONTROL, key("m_case", "call_case", shape.status ?? "completed")])).toEqual([bound(C1, 0), { i: 1, part_rows: shape.partRows ?? 1, recipient: shape.recipient }])
        })
      }

      test("the host schema cannot hold a part with NULL data (data is text NOT NULL), so that case never reaches R4", () => {
        const db = make(); seedFamily(db)
        expect(() => seedPart(db, { message: "m1", session: X, ordinal: 0, call: "c", data: null })).toThrow(/NOT NULL/)
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("strict JSON and malformed parts are per call, never per batch (DEF-1, AMB-5 resolved)", () => {
      const strict = (call: string) => JSON.stringify(subagentData(call, C1))
      const malformed: [string, string | Uint8Array][] = [
        ["empty text", ""], ["an unterminated object", "{"], ["a truncated member", '{"id":'], ["an unterminated array", "[1,2"], ["a bare word", "nul"],
        ["trailing garbage after an object", "{} trailing"], ["a BLOB that is not JSONB", new Uint8Array([1, 2, 3])], ["a truncated copy of a valid part", strict("call_bad").slice(0, 30)],
        ["a BOM before otherwise valid JSON", "﻿" + strict("call_bad")], ["a raw control character inside a string", strict("call_bad").replace('"subagent"', '"sub\tagent"')],
      ]
      for (const [name, data] of malformed) {
        test(`malformed: ${name} -> no throw, part_rows 1, NULL; the control in the same batch still binds`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          seedPart(db, { message: "m_bad", session: X, ordinal: 0, call: "call_bad", data })
          expect(lookup(db, X, [CONTROL, key("m_bad", "call_bad")])).toEqual([bound(C1, 0), unbound(1)])
          expect(lookup(db, X, [key("m_bad", "call_bad"), CONTROL])).toEqual([unbound(0), bound(C1, 1)]) // order in the batch is irrelevant
        })
      }

      test("one batch of 50 with a poison part in the middle: the other 49 keys keep their answers", () => {
        const db = make(); seedFamily(db)
        for (let n = 0; n < BATCH_SIZE; n++) seedPart(db, { message: "m1", session: X, ordinal: n, call: `c${n}`, data: n === 25 ? "{oops" : subagentData(`c${n}`, n % 2 ? C2 : C1) })
        const rows = lookup(db, X, Array.from({ length: BATCH_SIZE }, (_, n) => key("m1", `c${n}`)))
        expect(rows.length).toBe(BATCH_SIZE)
        rows.forEach((row, n) => expect(row).toEqual(n === 25 ? unbound(25) : bound(n % 2 ? C2 : C1, n)))
      })

      test("a poison part never throws on any later read either: it is the same answer each time, with no repair by reading", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_bad", session: X, ordinal: 0, call: "call_bad", data: "{oops" })
        const before = snapshot(db)
        for (let n = 0; n < 3; n++) expect(lookup(db, X, [CONTROL, key("m_bad", "call_bad")])).toEqual([bound(C1, 0), unbound(1)])
        expect(snapshot(db)).toBe(before)
      })

      const json5: [string, (call: string) => string][] = [
        ["single-quoted strings and keys", call => `{'id':'${call}','name':'subagent','state':{'status':'completed','metadata':{'sessionID':'${C1}'}}}`],
        ["unquoted keys", call => `{id:"${call}",name:"subagent",state:{status:"completed",metadata:{sessionID:"${C1}"}}}`],
        ["a block comment", call => `{"id":"${call}",/*c*/"name":"subagent","state":{"status":"completed","metadata":{"sessionID":"${C1}"}}}`],
        ["a line comment", call => `{"id":"${call}",\n// c\n"name":"subagent","state":{"status":"completed","metadata":{"sessionID":"${C1}"}}}`],
        ["a trailing comma", call => `{"id":"${call}","name":"subagent","state":{"status":"completed","metadata":{"sessionID":"${C1}",}}}`],
        ["a hexadecimal number elsewhere", call => `{"id":"${call}","name":"subagent","n":0x10,"state":{"status":"completed","metadata":{"sessionID":"${C1}"}}}`],
      ]
      for (const [name, text] of json5) {
        test(`JSON5: ${name} -> NULL even though every path would match; the strict twin binds`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          seedPart(db, { message: "m_j5", session: X, ordinal: 0, call: "call_j5", data: text("call_j5") })
          seedPart(db, { message: "m_j5", session: X, ordinal: 1, call: "call_strict", data: strict("call_strict") })
          expect(JSON.stringify(JSON.parse(strict("call_strict")))).toBe(strict("call_strict")) // the twin is strict JSON
          expect(() => JSON.parse(text("call_j5"))).toThrow()
          expect(lookup(db, X, [CONTROL, key("m_j5", "call_j5"), key("m_j5", "call_strict")])).toEqual([bound(C1, 0), unbound(1), bound(C1, 2)])
        })
      }

      test("a valid JSONB BLOB gives NULL (typeof is not text) and a text part is the only accepted form", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_b", session: X, ordinal: 0, call: "call_jsonb", data: new Jsonb(strict("call_jsonb")) })
        expect(db.query("SELECT typeof(data) AS t, json_valid(data, 8) AS jsonb_valid FROM session_part WHERE call_id = 'call_jsonb'").get()).toEqual({ t: "blob", jsonb_valid: 1 }) // it IS valid JSONB
        expect(lookup(db, X, [CONTROL, key("m_b", "call_jsonb")])).toEqual([bound(C1, 0), unbound(1)])
      })

      test("a BLOB holding the UTF-8 bytes of valid strict JSON gives NULL: json_valid(x, 1) alone accepts it, so only the typeof guard keeps a non-text value from binding", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_b", session: X, ordinal: 0, call: "call_bytes", data: new TextEncoder().encode(strict("call_bytes")) })
        expect(db.query("SELECT typeof(data) AS t, json_valid(data, 1) AS strict_valid FROM session_part WHERE call_id = 'call_bytes'").get()).toEqual({ t: "blob", strict_valid: 1 }) // the trap is real on this engine
        expect(lookup(db, X, [CONTROL, key("m_b", "call_bytes")])).toEqual([bound(C1, 0), unbound(1)])
      })

      test("depth: valid RFC-8259 text nested to SQLite's limit (1000) binds, one level deeper is NULL with no error; the earlier 500-deep and 2 MB cases still bind", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const withOutput = (n: number) => JSON.stringify(subagentData("c", C1, "completed", { state: { output: JSON.parse(nest(n)) } }))
        const depth = (n: number, call: string) => withOutput(n).replace('"id":"c"', `"id":"${call}"`)
        // root object (1) + state (2) + metadata is a sibling at depth 3; output's array adds n levels below state: total depth = 2 + n
        seedPart(db, { message: "m_d", session: X, ordinal: 0, call: "c998", data: depth(998, "c998") })
        seedPart(db, { message: "m_d", session: X, ordinal: 1, call: "c999", data: depth(999, "c999") })
        seedPart(db, { message: "m_d", session: X, ordinal: 2, call: "c2000", data: depth(2000, "c2000") })
        seedPart(db, { message: "m_d", session: X, ordinal: 3, call: "c500", data: depth(500, "c500") })
        seedPart(db, { message: "m_d", session: X, ordinal: 4, call: "cbig", data: JSON.stringify(subagentData("cbig", C1, "completed", { state: { output: "z".repeat(2_000_000) } })) })
        expect(lookup(db, X, [CONTROL, key("m_d", "c998"), key("m_d", "c999"), key("m_d", "c2000"), key("m_d", "c500"), key("m_d", "cbig")])).toEqual([bound(C1, 0), bound(C1, 1), unbound(2), unbound(3), bound(C1, 4), bound(C1, 5)])
      })

      test("strict-JSON parity: json_valid(x, 1) agrees with JSON.parse on 30 forms; the only disagreement is nesting beyond 1000, which the spec makes NULL", () => {
        const db = make()
        const forms: [string, string][] = [
          ["object", '{"a":1}'], ["whitespace", ' \n\t{"a":1}\r\n '], ["BOM", "﻿{}"], ["empty", ""], ["whitespace only", "  "], ["lone surrogate escape", '{"a":"\\ud800"}'],
          ["raw control char", '{"a":"x\ty"}'], ["escaped NUL", '{"a":"\\u0000"}'], ["raw NUL", '{"a":"x\u0000y"}'], ["leading zero", '{"a":01}'], ["minus zero", '{"a":-0}'],
          ["big exponent", '{"a":1e999}'], ["plus sign", '{"a":+1}'], ["leading dot", '{"a":.5}'], ["hex", '{"a":0x1}'], ["NaN", '{"a":NaN}'], ["Infinity", '{"a":Infinity}'],
          ["trailing comma", '{"a":1,}'], ["single quote", "{'a':1}"], ["unquoted key", "{a:1}"], ["comment", '{"a":1/*c*/}'], ["duplicate keys", '{"a":1,"a":2}'],
          ["scalar string", '"x"'], ["scalar null", "null"], ["number", "42"], ["unicode escape", '{"a":"\\u00e9"}'], ["bad escape", '{"a":"\\x"}'], ["truncated", '{"a":'],
          ["depth 100", nest(100)], ["depth 1000", nest(1000)],
        ]
        for (const [name, text] of forms) {
          const sqlite = (db.query("SELECT json_valid(?1, 1) AS v").get(text) as { v: number }).v === 1
          let js = true
          try { JSON.parse(text) } catch { js = false }
          expect([name, sqlite]).toEqual([name, js])
        }
        for (const [n, valid] of [[1000, true], [1001, false], [2000, false]] as const) {
          expect([n, (db.query("SELECT json_valid(?1, 1) AS v").get(nest(n)) as { v: number }).v === 1]).toEqual([n, valid])
          expect(() => JSON.parse(nest(n))).not.toThrow() // JSON.parse alone would accept it: the limit is SQLite's
        }
      })

      test("duplicate member names at a path: SQLite takes the FIRST (pinned characterization; JSON.parse takes the last; the host writes none), and only an eligible ID can come out", () => {
        const db = make(); seedFamily(db)
        const dup = (call: string, a: string, b: string) => `{"id":"${call}","name":"subagent","state":{"status":"completed","metadata":{"sessionID":"${a}","sessionID":"${b}"}}}`
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "c0", data: dup("c0", C1, FAMILY.sibling) })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "c1", data: dup("c1", FAMILY.sibling, C1) })
        expect(JSON.parse(dup("c1", FAMILY.sibling, C1)).state.metadata.sessionID).toBe(C1) // JSON.parse would read the last one
        const rows = lookup(db, X, [key("m1", "c0"), key("m1", "c1")])
        expect(rows.every(r => r.recipient === null || ([C1, C2] as string[]).includes(r.recipient))).toBe(true)
        expect(rows.map(r => r.recipient)).toEqual([C1, null])
      })

      test("the engine raises no error for any of these (a dispatch-error would need an injected engine or source fault, never part content)", () => {
        const db = make(); seedFamily(db); seedControl(db)
        malformed.forEach(([, data], n) => seedPart(db, { message: "m_all", session: X, ordinal: n, call: `bad${n}`, data }))
        json5.forEach(([, text], n) => seedPart(db, { message: "m_all", session: X, ordinal: 100 + n, call: `j5${n}`, data: text(`j5${n}`) }))
        const keys = [CONTROL, ...malformed.map((_, n) => key("m_all", `bad${n}`)), ...json5.map((_, n) => key("m_all", `j5${n}`))].slice(0, BATCH_SIZE)
        const rows = lookup(db, X, keys)
        expect(rows.length).toBe(keys.length)
        expect(rows[0]).toEqual(bound(C1, 0))
        expect(rows.slice(1).every(r => r.recipient === null && r.part_rows === 1)).toBe(true)
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("hostile metadata is inert synthetic data", () => {
      const hostile = ["'; DROP TABLE session_part; --", '" OR 1=1 --', "') UNION SELECT sql FROM sqlite_master --", "$.state.metadata.sessionID", "%", "_", "\\", "a\u0000b", "💥",
        "\r\n", "x".repeat(10_000), "{{7*7}}", "<script>alert(1)</script>", "../../etc/passwd", "ses_C1\u0000junk", "');ATTACH DATABASE ':memory:' AS pwn;--"]

      test("hostile strings as sessionID values, key parameters, slugs and other fields change nothing: no write, no schema change, no error", () => {
        const db = make(); seedFamily(db); seedControl(db)
        db.run("CREATE TABLE victim (k INTEGER PRIMARY KEY, v TEXT)"); db.run("INSERT INTO victim VALUES (1, 'CANARY_VICTIM')")
        hostile.forEach((s, n) => {
          seedSession(db, { id: `ses_h${n}`, parent: "ses_NOT_X", slug: s, title: s })
          seedPart(db, { message: `mh${n}`, session: X, ordinal: 0, call: `ch${n}`, data: subagentData(`ch${n}`, s, "completed", { top: { x: s }, state: { input: s, output: s, error: s }, metadata: { other: s } }) })
          seedPart(db, { message: s, session: X, ordinal: 0, call: s, data: subagentData(s, C1, s) })
        })
        const before = { snap: snapshot(db), changes: totalChanges(db) } // the database is writable here: query-only mode would hide a write
        for (const [n, s] of hostile.entries()) {
          expect(lookup(db, X, [CONTROL, key(`mh${n}`, `ch${n}`)])).toEqual([bound(C1, 0), unbound(1)])
          expect(lookup(db, X, [key(s, s, s)])).toEqual([bound(C1)]) // parameters bind as text: the hostile id round-trips as a key and nothing else
          expect(lookup(db, X, [key(s, s, "completed")])).toEqual([unbound(0)]) // same part, status mismatch
          expect(lookup(db, s, [CONTROL])).toEqual([unbound(0, 0)]) // hostile X: no such Session, no part
        }
        expect(snapshot(db)).toBe(before.snap)
        expect(totalChanges(db)).toBe(before.changes)
        expect(db.query("SELECT v FROM victim").all()).toEqual([{ v: "CANARY_VICTIM" }])
        expect(db.query("SELECT count(*) AS n FROM pragma_database_list").get()).toEqual({ n: 1 }) // nothing was ATTACHed
      })

      test("a Session whose own ID is hostile text round-trips exactly as the raw recipient (data, not syntax)", () => {
        const db = make(); seedFamily(db)
        const ids = ["ses_'\"; DROP TABLE x;--", "ses_%_\\", "ses_💥", "ses_a\u0000b", "ses_" + "y".repeat(190)]
        ids.forEach((id, n) => { seedSession(db, { id, parent: X }); seedPart(db, { message: "m1", session: X, ordinal: n, call: `c${n}`, data: subagentData(`c${n}`, id) }) })
        const rows = lookup(db, X, ids.map((_, n) => key("m1", `c${n}`)))
        // Amendment 2's recipient guard: an ID holding a raw U+0000 byte stays inside the engine (NULL), with its part still counted; every other hostile ID is returned unchanged.
        expect(rows.map(r => r.recipient)).toEqual(ids.map(id => (id.includes("\u0000") ? null : id)))
        expect(rows.map(r => r.part_rows)).toEqual(ids.map(() => 1))
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("NUL and length of the returned ID (AMB-4 resolved): raw R4 returns it unchanged (a raw U+0000 ID stays in the engine), Loom's per-call acceptance unbinds it", () => {
      const units = (n: number) => "ses_" + "y".repeat(n - 4)
      const cases: [string, string, boolean][] = [
        ["1 code unit", "a", true], ["200 code units (the maximum)", units(200), true], ["201 code units", units(201), false], ["a much longer ID", units(5000), false],
        ["100 astral characters (200 UTF-16 units)", "😀".repeat(100), true], ["101 astral characters (202 UTF-16 units, 101 code points)", "😀".repeat(101), false],
        ["an embedded NUL", "ses_a\u0000b", false], ["a trailing NUL", "ses_a\u0000", false], ["a leading NUL", "\u0000ses_a", false], ["the empty string", "", false],
      ]
      test("each ID is a real child of X named by an otherwise valid part: raw R4 returns it unchanged; the PRODUCTION acceptance keeps or unbinds only that call; the rest of the batch stays bound", () => {
        const db = make(); seedFamily(db); seedControl(db)
        cases.forEach(([, id], n) => { seedSession(db, { id, parent: X }); seedPart(db, { message: "m_len", session: X, ordinal: n, call: `c${n}`, data: subagentData(`c${n}`, id) }) })
        const keys = [CONTROL, ...cases.map((_, n) => key("m_len", `c${n}`))]
        const rows = lookup(db, X, keys)
        // raw SQL: unchanged and never truncated, except an ID with a raw U+0000 byte, which the recipient guard keeps inside the engine (NULL); part_rows stays 1
        expect(rows.map(r => r.recipient)).toEqual([C1, ...cases.map(([, id]) => (id.includes("\u0000") ? null : id))])
        expect(rows.every(r => r.part_rows === 1)).toBe(true)
        // A bad ID is never a dispatch-result: exactly that call is unbound.
        expect(readBatch(db, X, keys)).toEqual({ ok: true, provisional: true, recipients: [C1, ...cases.map(([, id, ok]) => (ok ? id : null))] })
      })

      test("a structural violation is a dispatch-result for the whole batch: injected into otherwise real rows", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const keys = [CONTROL, key("m_ctl", "call_ctl")]
        expect(readBatch(db, X, keys)).toEqual({ ok: true, provisional: true, recipients: [C1, C1] })
        const tamper = (change: (rows: unknown[][]) => unknown[][]) => readBatch(db, X, keys, { rows: (sql, rows) => (sql === LOOKUP_SQL ? change(rows) : rows) })
        const broken: DispatchBatchResult = { ok: false, failure: "dispatch-result", latch: false }
        expect(tamper(rows => [[undefined, ...rows[0]!.slice(1)], rows[1]!])).toEqual(broken)
        expect(tamper(rows => [[rows[0]![0], 1.5, rows[0]![2]], rows[1]!])).toEqual(broken)
        expect(tamper(rows => [rows[0]!])).toEqual(broken)
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("prompt and result canary exclusion (D7, raw-result half)", () => {
      const CANARIES = ["CANARY_PROMPT_7f3a", "CANARY_RESULT_91bc", "CANARY_ERROR_22de", "CANARY_TEXT_5c10", "CANARY_NATIVE_8e44", "CANARY_SLUG_0b97", "CANARY_OTHERMETA_a1d3", "CANARY_TITLE_6f02"]
      const populate = (db: Database, c: readonly string[]) => {
        seedFamily(db)
        db.run("UPDATE session_v2 SET slug = ?", [c[5]!])
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: null, type: "text", data: { type: "text", text: c[3] } })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "call_ok", data: subagentData("call_ok", C1, "completed", { top: { native: { slug: c[4] } }, state: { input: { prompt: c[0] }, output: c[1], title: c[7] }, metadata: { other: c[6] } }) })
        seedPart(db, { message: "m1", session: X, ordinal: 2, call: "call_err", data: subagentData("call_err", C2, "error", { state: { input: { prompt: c[0] }, error: c[2] }, metadata: { other: c[6] } }) })
        seedPart(db, { message: "m1", session: X, ordinal: 3, call: "call_unbound", data: subagentData("call_unbound", FAMILY.sibling, "completed", { state: { input: { prompt: c[0] }, output: c[1] } }) })
        seedPart(db, { message: "m1", session: X, ordinal: 4, call: "call_bad", data: `{"CANARY_MALFORMED_CONTENT":` })
      }
      const keys = [key("m1", "call_ok"), key("m1", "call_err", "error"), key("m1", "call_unbound"), key("m1", "call_text"), key("m1", "call_ok", "error"), key("m1", "call_bad")]

      test("the canaries are in the database and in the parts R4 reads, yet no canary appears in any raw R4 or R1-R3 result", () => {
        const db = make(); populate(db, CANARIES)
        for (const canary of CANARIES) {
          const present = db.query("SELECT (SELECT count(*) FROM session_part WHERE data LIKE ?1) + (SELECT count(*) FROM session_v2 WHERE slug LIKE ?1) AS n").get(`%${canary}%`) as { n: number }
          expect(present.n).toBeGreaterThan(0) // positive control: the canary really is in what the statement could reach
        }
        const rows = lookup(db, X, keys)
        expect(rows).toEqual([bound(C1, 0), bound(C2, 1), unbound(2), unbound(3, 0), unbound(4), unbound(5)])
        const everything = JSON.stringify([rows, readSchemaGuard(db), db.query(LOOKUP_SQL).columnNames])
        for (const canary of [...CANARIES, "CANARY_MALFORMED_CONTENT"]) expect(everything).not.toContain(canary)
      })

      test("the answer does not depend on any field R4 does not read: the same rows result when every canary is replaced by a different string", () => {
        const a = make(); populate(a, CANARIES)
        const b = make(); populate(b, CANARIES.map((_, n) => `other_${n}`))
        expect(lookup(a, X, keys)).toEqual(lookup(b, X, keys))
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("R1-R4 under the reader's posture and the host's search triggers (D11)", () => {
      test("results are identical before and after query_only/trusted_schema=0, nothing is written, and a write is refused", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_dup", data: subagentData("call_dup", C2) })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "call_dup", data: subagentData("call_dup", C2) })
        const keys = [CONTROL, key("m1", "call_dup"), key("m1", "nope")]
        const before = { rows: lookup(db, X, keys), guard: readSchemaGuard(db), snap: snapshot(db), changes: totalChanges(db) }
        expect(enterReaderMode(db)).toEqual({ query_only: 1, busy_timeout: 0, trusted_schema: 0, foreign_keys: 1 })
        expect({ rows: lookup(db, X, keys), guard: readSchemaGuard(db) }).toEqual({ rows: before.rows, guard: before.guard })
        expect(before.rows).toEqual([bound(C1, 0), unbound(1, 2), unbound(2, 0)])
        expect(snapshot(db)).toBe(before.snap)
        expect(totalChanges(db)).toBe(before.changes)
        expect(() => db.run("DELETE FROM session_part")).toThrow(/readonly/i)
      })

      test("the three session_part search triggers exist, R1-R4 never fire them, and a write to a finished assistant message does (positive control)", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const triggers = () => (db.query("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all() as { name: string }[]).map(t => t.name)
        expect(triggers()).toEqual(["session_search_part_delete", "session_search_part_insert", "session_search_part_update"])
        db.run("INSERT INTO session_message (id, session_id, type, data) VALUES ('m_fin', ?, 'assistant', ?)", [X, '{"time":{"completed":1}}'])
        const documents = () => (db.query("SELECT count(*) AS n FROM session_search_document").get() as { n: number }).n
        const before = { docs: documents(), changes: totalChanges(db) }
        lookup(db, X, [CONTROL, key("m_fin", "nothing")]); readSchemaGuard(db)
        enterReaderMode(db); lookup(db, X, [CONTROL]); readSchemaGuard(db)
        expect({ docs: documents(), changes: totalChanges(db) }).toEqual(before)

        const live = make(); seedFamily(live)
        live.run("INSERT INTO session_message (id, session_id, type, data) VALUES ('m_fin', ?, 'assistant', ?)", [X, '{"time":{"completed":1}}'])
        expect((live.query("SELECT count(*) AS n FROM session_search_document").get() as { n: number }).n).toBe(0)
        seedPart(live, { message: "m_fin", session: X, ordinal: 0, call: null, type: "text", data: { type: "text", text: "hello" } })
        expect(live.query("SELECT source_id FROM session_search_document").all()).toEqual([{ source_id: "m_fin" }]) // the trigger ran, so the fixture's triggers are live
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("differential: R4 against an independent strict-JSON JS oracle on seeded random synthetic data", () => {
      const TRIALS = 120
      test(`${TRIALS} seeded trials agree row for row, and the corpus exercises every outcome class (a failure prints its seed)`, () => {
        const seen = { bound: 0, none: 0, many: 0, oneNull: 0, malformedOrOther: 0 }
        for (let trial = 0; trial < TRIALS; trial++) {
          const seed = 0xa5023 + trial
          const rng = prng(seed)
          const db = make(); seedFamily(db); seedSession(db, { id: "123", parent: X })
          const targets = [C1, C2, X, FAMILY.parent, FAMILY.sibling, FAMILY.grandchild, FAMILY.fork, FAMILY.forkChild, FAMILY.unrelated, "ses_MISSING", "123"]
          const ordinals = new Map<string, number>()
          const made: Key[] = []
          for (let n = 0, count = 4 + rng.int(26); n < count; n++) {
            const message = `m${rng.int(3)}`, ordinal = ordinals.get(message) ?? 0
            ordinals.set(message, ordinal + 1)
            const session = rng.int(10) < 8 ? X : rng.pick([FAMILY.sibling, FAMILY.fork, C1])
            const call = rng.int(12) === 0 ? null : `call_${rng.int(7)}`
            const status = rng.pick(["completed", "error", "running"])
            const target = rng.pick(targets)
            const valid = subagentData(call ?? "x", target, status)
            let malformedClass = false
            const data = ((): unknown => {
              switch (rng.int(16)) {
                case 0: return { id: call, name: "task", state: { status, metadata: { sessionID: target } } }
                case 1: return subagentData("someone_else", target, status)
                case 2: return subagentData(call ?? "x", 123, status)
                case 3: return { id: call, name: "subagent", state: { status } }
                case 4: return [1, 2]
                case 5: return "null"
                case 6: malformedClass = true; return "{oops"
                case 7: malformedClass = true; return `{id:'${call ?? "x"}',name:'subagent',state:{status:'${status}',metadata:{sessionID:'${target}',},},}` // JSON5
                case 8: malformedClass = true; return new Uint8Array([1, 2])
                case 9: malformedClass = true; return new Jsonb(JSON.stringify(valid))
                case 10: return JSON.stringify(valid, null, 2)
                case 11: malformedClass = true; return new TextEncoder().encode(JSON.stringify(valid)) // strict JSON text bytes stored as a BLOB
                default: return valid
              }
            })()
            if (malformedClass) seen.malformedOrOther++
            seedPart(db, { message, session, ordinal, call, type: rng.int(10) === 0 ? "text" : "tool", data })
            if (call !== null) made.push(key(message, call, rng.int(5) === 0 ? rng.pick(["completed", "error", "running"]) : status))
          }
          const keys: Key[] = []
          for (let n = 0, count = 1 + rng.int(BATCH_SIZE); n < count; n++) {
            const pick = rng.int(10)
            keys.push(pick < 7 && made.length > 0 ? rng.pick(made) : pick === 7 ? key(null, null, null) : pick === 8 ? key(`m${rng.int(3)}`, null) : key(`m${rng.int(4)}`, `call_${rng.int(9)}`, rng.pick(["completed", "error"])))
          }
          const expected = referenceLookup(db, X, keys)
          try { expect(lookup(db, X, keys)).toEqual(expected) } catch (error) { throw new Error(`differential mismatch, seed ${seed} (trial ${trial}): ${String(error)}`) }
          for (const row of expected) {
            if (row.recipient !== null) seen.bound++
            else if (row.part_rows === 0) seen.none++
            else if (row.part_rows > 1) seen.many++
            else seen.oneNull++
          }
          db.close(); open.splice(open.indexOf(db), 1)
        }
        // Non-vacuous: every class occurred, so an implementation answering NULL, 0 or "bound" for everything cannot pass.
        report(`differential [${variant.name}] outcome classes: ${JSON.stringify(seen)}`)
        expect(seen.bound).toBeGreaterThan(50)
        expect(seen.none).toBeGreaterThan(50)
        expect(seen.many).toBeGreaterThan(20)
        expect(seen.oneNull).toBeGreaterThan(50)
        expect(seen.malformedOrOther).toBeGreaterThan(50)
      })
    })
  })
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Query plans and concentrated messages (D17; the S-D(a)(b)(c) shapes at fixture scale, plan and correctness only)

function concentrated(db: Database, shape: { calls: number; parts: number; pad: number; otherMessages?: number; foreign?: number }): Database {
  seedFamily(db)
  const message = db.prepare("INSERT OR IGNORE INTO session_message (id, session_id, type, data) VALUES (?, ?, 'synthetic', '{}')")
  const insert = db.prepare("INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, 1, 1, ?)")
  const pad = "PADCANARY".repeat(Math.ceil(shape.pad / 9)).slice(0, shape.pad)
  db.run("BEGIN")
  message.run("msg_big", X)
  for (let ordinal = 0; ordinal < shape.parts; ordinal++) {
    if (ordinal < shape.calls) insert.run("msg_big", X, ordinal, "tool", `call_${ordinal}`, JSON.stringify(subagentData(`call_${ordinal}`, ordinal % 2 ? C2 : C1, "completed", { state: { output: pad } })))
    else insert.run("msg_big", X, ordinal, "text", null, JSON.stringify({ type: "text", text: pad.slice(0, 1024) }))
  }
  for (let m = 0; m < (shape.otherMessages ?? 0); m++) { message.run(`omsg_${m}`, X); for (let o = 0; o < 3; o++) insert.run(`omsg_${m}`, X, o, "tool", `ocall_${m}_${o}`, JSON.stringify(subagentData(`ocall_${m}_${o}`, C1))) }
  for (let f = 0; f < (shape.foreign ?? 0); f++) { message.run(`fmsg_${f}`, FAMILY.sibling); insert.run(`fmsg_${f}`, FAMILY.sibling, 0, "tool", `fcall_${f}`, JSON.stringify(subagentData(`fcall_${f}`, C1))) }
  db.run("COMMIT")
  return db
}

/** Every call of the concentrated message answered through consecutive 50-key batches, by candidate index. */
function answerAll(db: Database, calls: number): { rows: LookupRow[]; ms: number } {
  const rows: LookupRow[] = []
  const started = performance.now()
  for (let start = 0; start < calls; start += BATCH_SIZE) {
    const keys = Array.from({ length: Math.min(BATCH_SIZE, calls - start) }, (_, n) => key("msg_big", `call_${start + n}`))
    for (const row of lookup(db, X, keys)) rows.push({ ...row, i: start + row.i })
  }
  return { rows, ms: performance.now() - started }
}

/** The access lines D17 asserts, as a regex set: `g` on the named index (not covering); `u` a single-row probe on the full key through either accepted path; `recipient` an equality probe on session_v2.id. */
function expectD17(plan: readonly string[]) {
  expect(plan.filter(line => /^SCAN (p|q|s|session_part|session_v2)\b/.test(line))).toEqual([])
  const access = accessLines(plan)
  expect(access.filter(line => line.startsWith("SEARCH p "))).toEqual(["SEARCH p USING INDEX session_part_session_message_idx (session_id=? AND message_id=?)"])
  const u = access.filter(line => line.startsWith("SEARCH q "))
  expect(u.length).toBe(1)
  expect(u[0]).toMatch(/^SEARCH q USING (INDEX session_part_session_message_idx \(session_id=\? AND message_id=\? AND ordinal=\?\)|INDEX sqlite_autoindex_session_part_1 \(message_id=\? AND ordinal=\?\))$/)
  expect(access.filter(line => line.startsWith("SEARCH s "))).toEqual(["SEARCH s USING INDEX sqlite_autoindex_session_v2_1 (id=?)"])
  expect(access.some(line => line.includes("COVERING INDEX") && line.startsWith("SEARCH p "))).toBe(false)
}

/** Measured on 3.53.4 (see the report); characterization of the whole access list, which D17 does not require beyond expectD17. */
const expectedAccess = (layout: Layout, analyzed: boolean): string[] => [
  "SCAN 50 CONSTANT ROWS",
  layout === "without-rowid" && analyzed ? "SEARCH p USING PRIMARY KEY (message_id=?)" : "SEARCH p USING INDEX session_part_session_message_idx (session_id=? AND message_id=?)",
  "SCAN k", "SCAN k", "SCAN k",
  "SEARCH g USING AUTOMATIC COVERING INDEX (mid=? AND cid=?) LEFT-JOIN",
  "SEARCH s USING INDEX sqlite_autoindex_session_v2_1 (id=?)",
  layout === "without-rowid" ? "SEARCH q USING PRIMARY KEY (message_id=? AND ordinal=?)" : "SEARCH q USING INDEX sqlite_autoindex_session_part_1 (message_id=? AND ordinal=?)",
]

for (const variant of VARIANTS) {
  const make = () => track(createFixture({ profile: variant.profile, layout: variant.layout }))
  suite(`ARS-023 D fixture, plans and concentrated messages [${variant.name}]${tagOf(variant)}`, () => {
    const shapes = [
      { name: "(c) 50 parallel calls in one message among 1,000 parts, 1 KiB each", calls: 50, parts: 1000, pad: 1024 },
      { name: "(c) 200 parallel calls in one message among 1,000 parts, 1 KiB each (four batches)", calls: 200, parts: 1000, pad: 1024 },
      { name: "(c) 50 parallel calls with 256 KiB of unread result text each", calls: 50, parts: 1000, pad: 256 * 1024 },
    ]
    for (const shape of shapes) {
      test(`${shape.name}: every call binds, the pad is never returned, and D17's plan lines hold`, () => {
        const db = concentrated(make(), { ...shape, otherMessages: 300, foreign: 600 })
        const { rows, ms } = answerAll(db, shape.calls)
        expect(rows.length).toBe(shape.calls)
        expect(rows.every((row, n) => row.i === n && row.part_rows === 1 && row.recipient === (n % 2 ? C2 : C1))).toBe(true)
        expect(JSON.stringify(rows)).not.toContain("PADCANARY")
        const plan = planOf(db)
        if (variant.evidence) expectD17(plan)
        expect(accessLines(plan)).toEqual(expectedAccess(variant.layout, false))
        report(`${variant.name} ${shape.name}: ${rows.length} keys, ${Math.ceil(shape.calls / BATCH_SIZE)} batch(es), ${ms.toFixed(2)} ms total in-memory (not an S-D measurement)`)
      })
    }

    test("(a) 50 keys over 50 distinct messages and (b) 50 calls naming one child: correct, one batch each", () => {
      const db = concentrated(make(), { calls: 100, parts: 100, pad: 1024, otherMessages: 400 })
      expect(lookup(db, X, Array.from({ length: 50 }, (_, m) => key(`omsg_${m}`, `ocall_${m}_${m % 3}`))).every(r => r.recipient === C1 && r.part_rows === 1)).toBe(true)
      const one = Array.from({ length: 50 }, (_, n) => key("msg_big", `call_${n * 2}`)) // even ordinals all name C1
      expect(lookup(db, X, one).every(r => r.recipient === C1)).toBe(true)
    })

    test("the access path does not depend on how much data the database holds (small and concentrated fixtures plan identically before any ANALYZE)", () => {
      const small = make(); seedFamily(small)
      const big = concentrated(make(), { calls: 200, parts: 1000, pad: 1024, otherMessages: 300, foreign: 600 })
      expect(accessLines(planOf(small))).toEqual(accessLines(planOf(big)))
      expect(accessLines(planOf(big))).toEqual(expectedAccess(variant.layout, false))
    })

    test(`after ANALYZE on the concentrated fixture the plan keeps one equality probe per message${variant.layout === "without-rowid" ? " but g moves to the primary key (rehearsal only)" : ""}`, () => {
      const db = concentrated(make(), { calls: 200, parts: 1000, pad: 1024, otherMessages: 300, foreign: 600 })
      db.run("ANALYZE")
      expect((db.query("SELECT count(*) AS n FROM sqlite_stat1").get() as { n: number }).n).toBeGreaterThan(0)
      const plan = planOf(db)
      if (variant.evidence) expectD17(plan)
      expect(accessLines(plan)).toEqual(expectedAccess(variant.layout, true))
      expect(answerAll(db, 200).rows.every((row, n) => row.recipient === (n % 2 ? C2 : C1))).toBe(true)
    })

    test("call_id is in no index (B4 cost): g fetches a table row for every part of each requested message, and the g probe is not covering", () => {
      const db = make(); seedFamily(db)
      const plan = accessLines(planOf(db))
      expect(plan.find(line => line.startsWith("SEARCH p "))).not.toContain("COVERING")
      const indexed = (db.query("SELECT group_concat(name) AS names FROM pragma_index_info('session_part_session_message_idx')").get() as { names: string }).names
      expect(indexed.split(",")).not.toContain("call_id")
      const all = (db.query("SELECT i.name AS idx, c.name AS col FROM sqlite_master AS i, pragma_index_info(i.name) AS c WHERE i.type = 'index' AND i.tbl_name = 'session_part'").all() as { idx: string; col: string }[])
      expect(all.filter(r => r.col === "call_id")).toEqual([]) // in no index of the table at all
    })
  })
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Deferred integration cases: NOT proven here. Each needs a component this fixture deliberately does not contain.
describe("ARS-023 D: deferred integration cases (not covered by this fixture)", () => {
  test.todo("D1, D2, D8 (hook-before/after rewrite), D10, D19-D25: need ADR-014 author marks, reported-child marks, recipientLifetime, sealed handles and ADR-013 E(X)", () => {})
  test.todo("D7 channels: canary scan of the Loom store, logs, responses, URLs and the production prepare-site probe (only the raw-result half exists here)", () => {})
  test.todo("D9: ineligible child versus missing part byte-identical AT THE WIRE after handle mapping, and part_rows reaching no output (raw R4 rows differ by design, see AMB-3)", () => {})
  test.todo("D11 production half: trusted_schema=0 set by the production READER, Bun-tracked statements reach zero before close on the reader's connection (the component's own half is in dispatch-recipient-lookup-native.test.ts)", () => {})
  test.todo("D12/D13 production half: the real READER's handling of the component's failure codes, its latch and an injected close throw (the component's classification is in dispatch-recipient-lookup-native.test.ts)", () => {})
  test.todo("D14-D16: chain modes, notes, final-only classification and revalidation (needs the owner, ADR-013 family read and the Loom snapshots)", () => {})
  test.todo("D18 production static checks on the READER and the owner: one prepare site there, ARS-023 owner code writes nothing to the Store (the component's own checks are in dispatch-recipient-lookup-native.test.ts)", () => {})
  test.todo("Verbatim full host schema: session_v2 and session_message here are reconstructions of the touched columns (the real tables come from 75 migrations); the message and session search triggers are not reproduced", () => {})
  test.todo("Stock proof S1-S6 and S-D cost (p99 25 ms target, host request latency, Loom memory): nothing here is a performance or host-safety measurement", () => {})
})
