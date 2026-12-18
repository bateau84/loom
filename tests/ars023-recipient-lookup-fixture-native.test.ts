// ARS-023 r3 (cfe81ad1) Part B, "D" proof, SYNTHETIC SQLite FIXTURE LEVEL ONLY: the schema guard R1-R3 and the fixed lookup statement R4 run as
// written in the spec against throwaway in-memory databases built from scratch on the pinned engine. Companion: tests/helpers/ars023-recipient-lookup-fixture.ts.
//
// EVIDENCE CLASS: "fixture" (ADR-011 fixture rules). Evidence only on Bun 1.4.4 with sqlite_version() 3.53.4 on Linux; on any other engine the suites
// are skipped, or with LOOM_ARS023_D_REHEARSAL=1 run as a REHEARSAL whose titles say "NOT EVIDENCE". No production capability, reader, wiring or native
// database access exists here, and nothing in this file stands in for a production, generation, placement or lifecycle guarantee.
//
// COVERED (spec case): R1-R3 exact output and drift (D11 schema half); R4 column set, ordinal used internally and never returned (B4); uniqueness (D5);
// exact key and child filtering (D8 relation matrix, D3 status, D6 shape); hostile and malformed metadata as inert data (D6/D7 data half);
// prompt/result canary exclusion (D7 raw-result half); query plans on concentrated messages (D17, S-D(c) shape; plan only, no performance claim);
// R1-R4 under the reader's pragma posture (D11 `trusted_schema = 0`, query-only); a seeded differential run against an independent JS oracle.
//
// CONTRACT DEFECTS FOUND (pinned below as characterizations, titled "DEFECT" or "AMBIGUITY"; they are findings for the architect, not passes):
//   DEF-1  A malformed or BLOB `data` in the one part that carries a requested key makes R4 throw "malformed JSON" for the WHOLE 50-key batch
//          (-> `dispatch-error`, a source failure), not "that call unbound" (B8). A poison part also persists across answers.
//   AMB-1  D17 says `r` "uses the primary key" and `g` "uses session_part_session_message_idx". Measured: a rowid table plans `r` on the secondary
//          index, and a WITHOUT ROWID table after ANALYZE plans `g` on the primary key (message_id=?). The host layout is not stated (H1).
//   AMB-2  B4 "Cost" says call_id filtering "reads only the leading columns": call_id is not in the index, so every part row of each distinct message
//          costs a table-row fetch (consistent with the per-message scan, not with an index-only range scan).
//   AMB-3  D9 "bytes identical to a missing part" cannot hold for raw R4 rows (ineligible child: part_rows 1; missing part: part_rows 0), only at the wire.
//   AMB-4  R3 has no ORDER BY, so "exactly" can only mean a set; B1.4 forbids NUL in keys but B4's recipient acceptance does not mention NUL.
//   AMB-5  SQLite's JSON reader is JSON5-tolerant (single quotes, unquoted keys, comments, trailing commas), so R4 binds text that JSON.parse rejects.
//          Inert while the host writes JSON.stringify output; it matters only if "persisted part" is meant to be strict JSON.
// CHECKED AND CLEARED: declared-type case. R1 says "exactly TEXT/INTEGER"; the pinned engine canonicalises the case of standard type names, so a
// lower-case (drizzle-style) host DDL still passes R1/R3 (custom names such as `json` stay verbatim and are refused).
//
// NOT COVERED (deferred integration cases; see the todo list at the bottom): everything that needs ADR-014 marks, recipientLifetime, sealed handles,
// ADR-013 E(X), the production reader/prepare site/latches, revalidation, wire shapes, the verbatim host DDL per profile, stock proof S1-S6 and S-D.
import { afterEach, describe, expect, test } from "bun:test"
import type { Database } from "bun:sqlite"
import {
  accessLines, BATCH_SIZE, buildLookupSql, createFixture, enterReaderMode, evaluateGate, FAMILY, guardVerdict, key, LAYOUTS, lookup, LOOKUP_SQL, PART_COLUMNS,
  PIN, planOf, prng, R1_EXPECTED, R2_EXPECTED, R3_EXPECTED, readSchemaGuard, referenceLookup, REPORT_ENV, SCHEMA_GUARD_SQL, seedFamily, seedPart, seedSession,
  SESSION_COLUMNS, snapshot, subagentData, type DdlOptions, type Key, type Layout, type LookupRow,
} from "./helpers/ars023-recipient-lookup-fixture.js"

const gate = evaluateGate()
const TAG = gate.mode === "evidence" ? "" : gate.mode === "rehearsal" ? " [REHEARSAL, NOT EVIDENCE]" : " [NOT RUN: evidence gate failed]"
const suite = gate.mode === "off" ? describe.skip : describe
const report = (line: string) => { if (process.env[REPORT_ENV] === "1") console.info(`[ARS023-D] ${line}`) }

const open: Database[] = []
const fixture = (options: DdlOptions = {}) => { const db = createFixture(options); open.push(db); return db }
afterEach(() => { for (let db = open.pop(); db; db = open.pop()) db.close() })

const X = FAMILY.x
const C1 = FAMILY.child1
const C2 = FAMILY.child2
const CONTROL = key("m_ctl", "call_ctl")
const bound = (recipient: string, i = 0): LookupRow => ({ i, part_rows: 1, recipient })

/** A valid control part in the same database: every negative case below must run beside a positive that binds, so it cannot pass for an unrelated reason. */
function seedControl(db: Database) { seedPart(db, { message: "m_ctl", session: X, ordinal: 0, call: "call_ctl", data: subagentData("call_ctl", C1) }) }

// ---------------------------------------------------------------------------------------------------------------------------------
// Always run: the gate and facts about the transcribed text that need no engine.

describe("ARS-023 D fixture: gate and transcription facts (always run)", () => {
  test(`engine gate: ${gate.mode} (Bun ${gate.bun}, SQLite ${gate.sqlite}); ${gate.why}`, () => {
    expect(["evidence", "rehearsal", "off"]).toContain(gate.mode)
    if (gate.mode === "evidence") { expect(gate.bun).toBe(PIN.bun); expect(gate.sqlite).toBe(PIN.sqlite) }
  })

  test("R4 is one statement with 1 + 3 x 50 numbered parameters, ?1..?151", () => {
    const numbers = [...LOOKUP_SQL.matchAll(/\?(\d+)/g)].map(m => Number(m[1]))
    expect(new Set(numbers).size).toBe(1 + 3 * BATCH_SIZE)
    expect(Math.min(...numbers)).toBe(1)
    expect(Math.max(...numbers)).toBe(151)
    expect(LOOKUP_SQL).not.toContain(";")
    expect(buildLookupSql(BATCH_SIZE)).toBe(LOOKUP_SQL)
  })

  test("D18 (text only): R4 reads exactly the four JSON paths and no slug, time, content, error or output field, and no json_each", () => {
    const paths = new Set([...LOOKUP_SQL.matchAll(/'(\$\.[^']+)'/g)].map(m => m[1]))
    expect([...paths].sort()).toEqual(["$.id", "$.name", "$.state.metadata.sessionID", "$.state.status"])
    for (const forbidden of ["json_each", "json_tree", "slug", "time_created", "time_updated", "native", "content", "output", "input", "error"]) expect(LOOKUP_SQL.toLowerCase()).not.toContain(forbidden)
    expect([...LOOKUP_SQL.matchAll(/\b(?:FROM|JOIN)\s+(\w+)/g)].map(m => m[1]).sort()).toEqual(["g", "k", "k", "k", "r", "session_part", "session_part", "session_v2"])
    // The ordinal is selected inside `g` and consumed by the point lookup in `r`; it is not in the final select list.
    expect(LOOKUP_SQL).toContain("min(p.ordinal) AS ord")
    expect(LOOKUP_SQL).toContain("q.ordinal = g.ord")
    expect(LOOKUP_SQL.slice(LOOKUP_SQL.lastIndexOf("SELECT r.i"))).toBe("SELECT r.i AS i, r.part_rows AS part_rows, r.recipient AS recipient\nFROM r\nORDER BY r.i")
  })

  test("the guards are exactly three pragma reads that name no part row or JSON path", () => {
    for (const sql of Object.values(SCHEMA_GUARD_SQL)) { expect(sql).toMatch(/FROM pragma_(table|index)_info\(/); expect(sql).not.toContain("json") }
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Per-layout suites: the host's table layout is not stated by H1, so every semantic case runs on both.

for (const layout of LAYOUTS) {
  suite(`ARS-023 D fixture [${layout}]${TAG}`, () => {
    const make = (extra: DdlOptions = {}) => fixture({ layout, ...extra })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("R1-R3 schema guard (D11, schema half)", () => {
      test("the reconstructed H1/H2 schema returns exactly the spec's rows", () => {
        const db = make()
        expect(readSchemaGuard(db)).toEqual({ r1: [...R1_EXPECTED], r2: [...R2_EXPECTED], r3: expect.arrayContaining([...R3_EXPECTED]) })
        expect(guardVerdict(db)).toEqual({ r1: true, r2: true, r3: true })
      })

      const swapped = [...PART_COLUMNS]; [swapped[3], swapped[4]] = [swapped[4]!, swapped[3]!]
      // Each drift differs from the positive in ONE property; the verdict says which guard notices it and that the other two still pass.
      const drifts: [string, DdlOptions, { r1: boolean; r2: boolean; r3: boolean }][] = [
        ["data declared BLOB", { partColumns: PART_COLUMNS.map(c => c.replace("data TEXT", "data BLOB")) }, { r1: false, r2: true, r3: true }],
        ["ordinal declared TEXT", { partColumns: PART_COLUMNS.map(c => c.replace("ordinal INTEGER", "ordinal TEXT")) }, { r1: false, r2: true, r3: true }],
        ["call_id column missing", { partColumns: PART_COLUMNS.filter(c => !c.startsWith("call_id")) }, { r1: false, r2: true, r3: true }],
        ["an extra column", { partColumns: [...PART_COLUMNS, "extra TEXT"] }, { r1: false, r2: true, r3: true }],
        ["type and call_id swapped (column order)", { partColumns: swapped }, { r1: false, r2: true, r3: true }],
        ["primary key is message_id only (ordinal not in the key)", { primaryKey: "message_id" }, { r1: false, r2: true, r3: true }],
        ["primary key order is (ordinal, message_id)", { primaryKey: "ordinal, message_id" }, { r1: false, r2: true, r3: true }],
        ["index missing", { partIndex: null }, { r1: true, r2: false, r3: true }],
        ["index columns reordered", { partIndex: "CREATE INDEX session_part_session_message_idx ON session_part (message_id, session_id, ordinal)" }, { r1: true, r2: false, r3: true }],
        ["index has a fourth column", { partIndex: "CREATE INDEX session_part_session_message_idx ON session_part (session_id, message_id, ordinal, call_id)" }, { r1: true, r2: false, r3: true }],
        ["index has two columns", { partIndex: "CREATE INDEX session_part_session_message_idx ON session_part (session_id, message_id)" }, { r1: true, r2: false, r3: true }],
        ["index has another name", { partIndex: "CREATE INDEX session_part_other_idx ON session_part (session_id, message_id, ordinal)" }, { r1: true, r2: false, r3: true }],
        ["session_v2.parent_id declared INTEGER", { sessionColumns: SESSION_COLUMNS.map(c => c.replace("parent_id TEXT", "parent_id INTEGER")) }, { r1: true, r2: true, r3: false }],
        ["session_v2.fork_session_id missing", { sessionColumns: SESSION_COLUMNS.filter(c => !c.startsWith("fork_session_id")) }, { r1: true, r2: true, r3: false }],
        ["session_v2 has neither parent_id nor fork_session_id", { sessionColumns: SESSION_COLUMNS.filter(c => !c.startsWith("parent_id") && !c.startsWith("fork_session_id")) }, { r1: true, r2: true, r3: false }],
      ]
      for (const [name, options, expected] of drifts) {
        test(`drift: ${name} -> ${JSON.stringify(expected)}`, () => {
          expect(guardVerdict(make())).toEqual({ r1: true, r2: true, r3: true }) // positive control, same run
          expect(guardVerdict(make(options))).toEqual(expected)
        })
      }

      test("CHECKED, not a defect: the engine canonicalises the case of declared TEXT/INTEGER, so lower-case (drizzle-style) DDL still passes R1 and R3 exactly; custom type names stay verbatim", () => {
        const lower = (c: string) => c.replace(" TEXT", " text").replace(" INTEGER", " integer")
        const db = make({ partColumns: PART_COLUMNS.map(lower), sessionColumns: SESSION_COLUMNS.map(lower) })
        expect(readSchemaGuard(db).r1.map(r => r.type)).toEqual(R1_EXPECTED.map(r => r.type))
        expect(guardVerdict(db)).toEqual({ r1: true, r2: true, r3: true })
        seedFamily(db); seedControl(db)
        expect(lookup(db, X, [CONTROL])).toEqual([bound(C1)])
        const custom = make({ partColumns: PART_COLUMNS.map(c => c.replace("data TEXT", "data json")) })
        expect(readSchemaGuard(custom).r1.at(-1)!.type).toBe("json")
        expect(guardVerdict(custom).r1).toBe(false)
      })

      test("AMBIGUITY AMB-4: R3 returns its two rows in table order, so only a set comparison is meaningful", () => {
        const reordered = [...SESSION_COLUMNS.filter(c => !c.startsWith("parent_id") && !c.startsWith("fork_session_id")), "fork_session_id TEXT", "parent_id TEXT"]
        const names = (db: Database) => readSchemaGuard(db).r3.map(r => r.name)
        expect(names(make())).toEqual(["parent_id", "fork_session_id"])
        const db = make({ sessionColumns: reordered })
        expect(names(db)).toEqual(["fork_session_id", "parent_id"])
        expect(guardVerdict(db)).toEqual({ r1: true, r2: true, r3: true })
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
        seedPart(db, { message: "m1", session: X, ordinal: 3, call: "decoy", data: subagentData("decoy", FAMILY.child2) })
        seedPart(db, { message: "m1", session: X, ordinal: 7, call: "callB", data: subagentData("callB", C2) })
        seedPart(db, { message: "m1", session: X, ordinal: 9, call: "callC", data: subagentData("callC", C1) })
        expect(lookup(db, X, [key("m1", "callC"), key("m1", "callB"), key("m1", "nope")])).toEqual([bound(C1, 0), bound(C2, 1), { i: 2, part_rows: 0, recipient: null }])
      })

      test("the same call id at the same ordinal in two messages resolves per message", () => {
        const db = make(); seedFamily(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_k", data: subagentData("call_k", C1) })
        seedPart(db, { message: "m2", session: X, ordinal: 0, call: "call_k", data: subagentData("call_k", C2) })
        expect(lookup(db, X, [key("m2", "call_k"), key("m1", "call_k")])).toEqual([bound(C2, 0), bound(C1, 1)])
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("uniqueness (D5)", () => {
      test("two part rows of X with the same message and call id give part_rows 2 and no recipient, even when both are valid", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_k", data: subagentData("call_k", C1) })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "call_k", data: subagentData("call_k", C1) })
        expect(lookup(db, X, [CONTROL, key("m1", "call_k")])).toEqual([bound(C1, 0), { i: 1, part_rows: 2, recipient: null }])
      })

      test("uniqueness counts rows, not validity: a valid part beside an invalid one with the same key is still not unique", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_k", data: subagentData("call_k", C1) })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "call_k", type: "text", data: { type: "text" } })
        expect(lookup(db, X, [CONTROL, key("m1", "call_k")])[1]).toEqual({ i: 1, part_rows: 2, recipient: null })
      })

      test("rows of other Sessions with the same message and call id are not counted for X (fork copy, H11), and X's own row is still unique", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_k", data: subagentData("call_k", C1) })
        seedPart(db, { message: "m1", session: FAMILY.sibling, ordinal: 1, call: "call_k", data: subagentData("call_k", C1) })
        seedPart(db, { message: "m_copy", session: FAMILY.fork, ordinal: 0, call: "call_k", data: subagentData("call_k", C1) })
        expect(lookup(db, X, [CONTROL, key("m1", "call_k"), key("m_copy", "call_k")])).toEqual([bound(C1, 0), bound(C1, 1), { i: 2, part_rows: 0, recipient: null }])
        // The other Session's own lookup sees only its own row; its parent relation to the named child is what refuses it.
        expect(lookup(db, FAMILY.sibling, [key("m1", "call_k")])).toEqual([{ i: 0, part_rows: 1, recipient: null }])
        expect(lookup(db, FAMILY.fork, [key("m_copy", "call_k")])).toEqual([{ i: 0, part_rows: 1, recipient: null }])
      })

      test("keys are matched as (message, call) pairs: a pair that exists only as a cross product of the batch's messages and calls finds nothing", () => {
        const db = make(); seedFamily(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_a", data: subagentData("call_a", C1) })
        seedPart(db, { message: "m2", session: X, ordinal: 0, call: "call_b", data: subagentData("call_b", C2) })
        // (m1, call_b) and (m2, call_a) do not exist although both messages and both calls are in the batch.
        expect(lookup(db, X, [key("m1", "call_a"), key("m2", "call_b"), key("m1", "call_b"), key("m2", "call_a")])).toEqual([
          bound(C1, 0), bound(C2, 1), { i: 2, part_rows: 0, recipient: null }, { i: 3, part_rows: 0, recipient: null }])
      })

      test("one message with many keys, and one call id in many messages, stay separate; repeated keys in a batch each answer under their own i", () => {
        const db = make(); seedFamily(db)
        for (let n = 0; n < 5; n++) seedPart(db, { message: "m1", session: X, ordinal: n, call: `call_${n}`, data: subagentData(`call_${n}`, n % 2 ? C2 : C1) })
        for (let n = 0; n < 3; n++) seedPart(db, { message: `mm${n}`, session: X, ordinal: 0, call: "shared", data: subagentData("shared", n % 2 ? C2 : C1) })
        const keys = [key("m1", "call_4"), key("m1", "call_1"), key("mm1", "shared"), key("mm2", "shared"), key("m1", "call_4")]
        expect(lookup(db, X, keys)).toEqual([bound(C1, 0), bound(C2, 1), bound(C2, 2), bound(C1, 3), bound(C1, 4)])
      })

      test("AMBIGUITY AMB-3: an ineligible child and a missing part differ in raw part_rows (1 versus 0); only the wire can make them indistinguishable (D9)", () => {
        const db = make(); seedFamily(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_sib", data: subagentData("call_sib", FAMILY.sibling) })
        expect(lookup(db, X, [key("m1", "call_sib"), key("m1", "call_missing")])).toEqual([{ i: 0, part_rows: 1, recipient: null }, { i: 1, part_rows: 0, recipient: null }])
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("exact key and child filtering (D8, D3, D6)", () => {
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
        expect(lookup(db, X, [CONTROL, key("m1", "call_k")])).toEqual([bound(C1, 0), { i: 1, part_rows: 0, recipient: null }])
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
        { name: "data is SQL NULL", data: () => null, recipient: null },
      ]
      for (const shape of shapes) {
        test(`${shape.name} -> ${shape.recipient ?? "unbound (part_rows 1)"}`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          seedSession(db, { id: "123", parent: X })
          seedPart(db, { message: "m_case", session: X, ordinal: 0, call: "call_case", type: shape.type, data: shape.data("call_case") })
          expect(lookup(db, X, [CONTROL, key("m_case", "call_case", shape.status ?? "completed")])).toEqual([bound(C1, 0), { i: 1, part_rows: shape.partRows ?? 1, recipient: shape.recipient }])
        })
      }
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("hostile and malformed metadata is inert synthetic data", () => {
      const hostile = ["'; DROP TABLE session_part; --", '" OR 1=1 --', "') UNION SELECT sql FROM sqlite_master --", "$.state.metadata.sessionID", "%", "_", "\\", "a\u0000b", "💥",
        "\r\n", "x".repeat(10_000), "{{7*7}}", "<script>alert(1)</script>", "../../etc/passwd", "ses_C1\u0000junk", "');ATTACH DATABASE ':memory:' AS pwn;--"]

      test("hostile strings as sessionID values, key parameters, slugs and other fields change nothing: no write, no schema change, no error", () => {
        const db = make(); seedFamily(db); seedControl(db)
        db.run("CREATE TABLE victim (k INTEGER PRIMARY KEY, v TEXT)"); db.run("INSERT INTO victim VALUES (1, 'CANARY_VICTIM')")
        hostile.forEach((s, n) => {
          seedSession(db, { id: `ses_h${n}`, parent: "ses_NOT_X", slug: s })
          seedPart(db, { message: `mh${n}`, session: X, ordinal: 0, call: `ch${n}`, data: subagentData(`ch${n}`, s, "completed", { top: { x: s }, state: { input: s, output: s, error: s }, metadata: { other: s } }) })
          seedPart(db, { message: s, session: X, ordinal: 0, call: s, data: subagentData(s, C1, s) })
        })
        const before = snapshot(db) // the database is writable here: query-only mode would hide a write
        for (const [n, s] of hostile.entries()) {
          expect(lookup(db, X, [CONTROL, key(`mh${n}`, `ch${n}`)])).toEqual([bound(C1, 0), { i: 1, part_rows: 1, recipient: null }])
          expect(lookup(db, X, [key(s, s, s)])).toEqual([bound(C1)]) // parameters bind as text: the hostile id round-trips as a key and nothing else
          expect(lookup(db, X, [key(s, s, "completed")])).toEqual([{ i: 0, part_rows: 1, recipient: null }]) // same part, status mismatch
          expect(lookup(db, s, [CONTROL])).toEqual([{ i: 0, part_rows: 0, recipient: null }]) // hostile X: no such Session, no part
        }
        expect(snapshot(db)).toBe(before)
        expect(db.query("SELECT v FROM victim").all()).toEqual([{ v: "CANARY_VICTIM" }])
        expect(db.query("SELECT count(*) AS n FROM pragma_database_list").get()).toEqual({ n: 1 }) // nothing was ATTACHed
      })

      test("a Session whose own ID is hostile text round-trips exactly as the recipient (data, not syntax)", () => {
        const db = make(); seedFamily(db)
        const ids = ["ses_'\"; DROP TABLE x;--", "ses_%_\\", "ses_💥", "ses_a\u0000b", "ses_" + "y".repeat(190)]
        ids.forEach((id, n) => { seedSession(db, { id, parent: X }); seedPart(db, { message: "m1", session: X, ordinal: n, call: `c${n}`, data: subagentData(`c${n}`, id) }) })
        const rows = lookup(db, X, ids.map((_, n) => key("m1", `c${n}`)))
        expect(rows.map(r => r.recipient)).toEqual(ids)
        expect(rows[3]!.recipient!.length).toBe("ses_a\u0000b".length) // the NUL is preserved, not truncated
      })

      test("duplicate JSON keys do not select a non-child: the engine takes the first one (3.53.4), and only an eligible ID can be returned", () => {
        const db = make(); seedFamily(db)
        const dup = (a: string, b: string) => `{"id":"c","name":"subagent","state":{"status":"completed","metadata":{"sessionID":"${a}","sessionID":"${b}"}}}`
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "c0", data: dup(C1, FAMILY.sibling).replace('"id":"c"', '"id":"c0"') })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "c1", data: dup(FAMILY.sibling, C1).replace('"id":"c"', '"id":"c1"') })
        const rows = lookup(db, X, [key("m1", "c0"), key("m1", "c1")])
        expect(rows.every(r => r.recipient === null || ([C1, C2] as string[]).includes(r.recipient))).toBe(true)
        expect(rows.map(r => r.recipient)).toEqual([C1, null]) // characterization on the pinned engine: first key wins
      })

      test("very large but valid metadata and deep valid nesting are read without error and bind only when the four paths say so", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const huge = "z".repeat(2_000_000)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "c_big", data: subagentData("c_big", C1, "completed", { state: { output: huge } }) })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "c_deep", data: subagentData("c_deep", C1, "completed", { state: { output: JSON.parse("[".repeat(500) + "]".repeat(500)) } }) })
        expect(lookup(db, X, [CONTROL, key("m1", "c_big"), key("m1", "c_deep")])).toEqual([bound(C1, 0), bound(C1, 1), bound(C1, 2)])
      })

      // -----------------------------------------------------------------------------------------------------------------------
      const malformed: [string, string | Uint8Array][] = [
        ["empty text", ""], ["an unterminated object", "{"], ["a truncated member", '{"id":'], ["an unterminated array", "[1,2"],
        ["a bare word", "nul"], ["trailing garbage after an object", "{} trailing"], ["a BLOB that is not JSONB", new Uint8Array([1, 2, 3])],
        ["a truncated copy of a valid part", JSON.stringify(subagentData("call_bad", C1)).slice(0, 30)],
      ]
      for (const [name, data] of malformed) {
        test(`DEFECT DEF-1 (contract as written): ${name} in the key's one part makes the WHOLE batch throw, losing the valid control's answer`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          seedPart(db, { message: "m_bad", session: X, ordinal: 0, call: "call_bad", data })
          expect(lookup(db, X, [CONTROL])).toEqual([bound(C1)]) // the control binds on its own...
          expect(() => lookup(db, X, [CONTROL, key("m_bad", "call_bad")])).toThrow(/malformed JSON/) // ...and is lost when the poison key joins its batch
          expect(() => lookup(db, X, [key("m_bad", "call_bad")])).toThrow(/malformed JSON/)
        })
      }

      test("DEFECT DEF-1 scope: the throw needs the poison part to be the ONE part of a requested key; unrequested, duplicated or NULL-data parts are harmless", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_bad", session: X, ordinal: 0, call: "call_bad", data: "{oops" })
        seedPart(db, { message: "m_bad", session: X, ordinal: 1, call: "call_dup", data: "{oops" })
        seedPart(db, { message: "m_bad", session: X, ordinal: 2, call: "call_dup", data: "{oops too" })
        seedPart(db, { message: "m_bad", session: X, ordinal: 3, call: "call_null", data: null })
        seedPart(db, { message: "m_bad", session: FAMILY.sibling, ordinal: 4, call: "call_other", data: "{oops" })
        expect(lookup(db, X, [CONTROL, key("m_bad", "call_dup"), key("m_bad", "call_null"), key("m_bad", "call_other"), key("m_bad", "call_unrequested_neighbour")])).toEqual([
          bound(C1, 0), { i: 1, part_rows: 2, recipient: null }, { i: 2, part_rows: 1, recipient: null }, { i: 3, part_rows: 0, recipient: null }, { i: 4, part_rows: 0, recipient: null }])
        expect(lookup(db, X, [CONTROL])).toEqual([bound(C1)]) // the poison part sits in the same message and is not named
        // It persists: every later batch that names the key throws again (the part is never repaired by reading).
        expect(() => lookup(db, X, [key("m_bad", "call_bad")])).toThrow(/malformed JSON/)
        expect(() => lookup(db, X, [key("m_bad", "call_bad")])).toThrow(/malformed JSON/)
      })

      test("AMBIGUITY AMB-5: SQLite's JSON reader accepts JSON5, so R4 binds a part that JSON.parse rejects (inert: the host writes strict JSON)", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const json5 = `{id:'call_j5', /* comment */ name:'subagent', state:{status:'completed', metadata:{sessionID:'${C1}',},},}`
        expect(() => JSON.parse(json5)).toThrow()
        seedPart(db, { message: "m_j5", session: X, ordinal: 0, call: "call_j5", data: json5 })
        seedPart(db, { message: "m_j5", session: X, ordinal: 1, call: "call_sq", data: "{'id':1}" })
        expect(lookup(db, X, [CONTROL, key("m_j5", "call_j5"), key("m_j5", "call_sq")])).toEqual([bound(C1, 0), bound(C1, 1), { i: 2, part_rows: 1, recipient: null }])
      })

      test("the engine error text carries no part content (so the defect is an availability problem, not a leak)", () => {
        const db = make(); seedFamily(db)
        seedPart(db, { message: "m_bad", session: X, ordinal: 0, call: "call_bad", data: '{"CANARY_MALFORMED_CONTENT":' })
        let thrown: unknown
        try { lookup(db, X, [key("m_bad", "call_bad")]) } catch (error) { thrown = error }
        expect(String(thrown)).toBe("SQLiteError: malformed JSON")
      })

      // The guarded variant is NOT ARS-023 text: it is a witness that the defect has a small fix. `json_valid` is folded into a derived table so SQLite's
      // free choice of expression order cannot evaluate a JSON function on malformed text.
      test("NON-NORMATIVE amendment witness: folding json_valid into a derived table makes the malformed call unbound and keeps the batch", () => {
        const guarded = GUARDED_SQL()
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_bad", session: X, ordinal: 0, call: "call_bad", data: "{oops" })
        seedPart(db, { message: "m_bad", session: X, ordinal: 1, call: "call_blob", data: new Uint8Array([1, 2, 3]) })
        expect(lookup(db, X, [CONTROL, key("m_bad", "call_bad"), key("m_bad", "call_blob")], guarded)).toEqual([bound(C1, 0), { i: 1, part_rows: 1, recipient: null }, { i: 2, part_rows: 1, recipient: null }])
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
      }
      const keys = [key("m1", "call_ok"), key("m1", "call_err", "error"), key("m1", "call_unbound"), key("m1", "call_text"), key("m1", "call_ok", "error")]

      test("the canaries are in the database and in the parts R4 reads, yet no canary appears in any raw R4 or R1-R3 result", () => {
        const db = make(); populate(db, CANARIES)
        for (const canary of CANARIES) {
          const present = db.query("SELECT (SELECT count(*) FROM session_part WHERE data LIKE ?1) + (SELECT count(*) FROM session_v2 WHERE slug LIKE ?1) AS n").get(`%${canary}%`) as { n: number }
          expect(present.n).toBeGreaterThan(0) // positive control: the canary really is in what the statement could reach
        }
        const rows = lookup(db, X, keys)
        expect(rows).toEqual([bound(C1, 0), bound(C2, 1), { i: 2, part_rows: 1, recipient: null }, { i: 3, part_rows: 0, recipient: null }, { i: 4, part_rows: 1, recipient: null }])
        const everything = JSON.stringify([rows, readSchemaGuard(db), db.query(LOOKUP_SQL).columnNames])
        for (const canary of CANARIES) expect(everything).not.toContain(canary)
      })

      test("the answer does not depend on any field R4 does not read: the same rows result when every canary is replaced by a different string", () => {
        const a = make(); populate(a, CANARIES)
        const b = make(); populate(b, CANARIES.map((_, n) => `other_${n}`))
        expect(lookup(a, X, keys)).toEqual(lookup(b, X, keys))
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("R1-R4 under the reader's posture (D11: query_only, busy_timeout 0, trusted_schema 0)", () => {
      test("results are identical before and after, nothing is written, and a write is refused", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "call_dup", data: subagentData("call_dup", C2) })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "call_dup", data: subagentData("call_dup", C2) })
        const keys = [CONTROL, key("m1", "call_dup"), key("m1", "nope")]
        const before = { rows: lookup(db, X, keys), guard: readSchemaGuard(db), snap: snapshot(db) }
        expect(enterReaderMode(db)).toEqual({ query_only: 1, busy_timeout: 0, trusted_schema: 0, foreign_keys: 1 })
        expect({ rows: lookup(db, X, keys), guard: readSchemaGuard(db) }).toEqual({ rows: before.rows, guard: before.guard })
        expect(before.rows).toEqual([bound(C1, 0), { i: 1, part_rows: 2, recipient: null }, { i: 2, part_rows: 0, recipient: null }])
        expect(snapshot(db)).toBe(before.snap)
        expect(() => db.run("DELETE FROM session_part")).toThrow(/readonly/i)
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("differential: R4 and the guarded witness against an independent JS oracle on seeded random synthetic data", () => {
      const TRIALS = 120
      test(`${TRIALS} seeded trials agree row for row, and the corpus exercises every outcome class (a failure prints its seed)`, () => {
        const seen = { bound: 0, none: 0, many: 0, oneNull: 0 }
        const guarded = GUARDED_SQL()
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
            const data = ((): unknown => {
              switch (rng.int(12)) {
                case 0: return { id: call, name: "task", state: { status, metadata: { sessionID: target } } }
                case 1: return subagentData("someone_else", target, status)
                case 2: return subagentData(call ?? "x", 123, status)
                case 3: return { id: call, name: "subagent", state: { status } }
                case 4: return [1, 2]
                case 5: return "null"
                case 6: return null
                default: return subagentData(call ?? "x", target, status)
              }
            })()
            seedPart(db, { message, session, ordinal, call, type: rng.int(10) === 0 ? "text" : "tool", data })
            if (call !== null) made.push(key(message, call, rng.int(5) === 0 ? rng.pick(["completed", "error", "running"]) : status))
          }
          const keys: Key[] = []
          for (let n = 0, count = 1 + rng.int(BATCH_SIZE); n < count; n++) {
            const pick = rng.int(10)
            keys.push(pick < 7 && made.length > 0 ? rng.pick(made) : pick === 7 ? key(null, null, null) : pick === 8 ? key(`m${rng.int(3)}`, null) : key(`m${rng.int(4)}`, `call_${rng.int(9)}`, rng.pick(["completed", "error"])))
          }
          const expected = referenceLookup(db, X, keys)
          try {
            expect(lookup(db, X, keys)).toEqual(expected)
            expect(lookup(db, X, keys, guarded)).toEqual(expected)
          } catch (error) { throw new Error(`differential mismatch, seed ${seed} (trial ${trial}): ${String(error)}`) }
          for (const row of expected) {
            if (row.recipient !== null) seen.bound++
            else if (row.part_rows === 0) seen.none++
            else if (row.part_rows > 1) seen.many++
            else seen.oneNull++
          }
          db.close(); open.splice(open.indexOf(db), 1)
        }
        // Non-vacuous: every class occurred, so an implementation answering NULL, 0 or "bound" for everything cannot pass.
        report(`differential [${layout}] outcome classes: ${JSON.stringify(seen)}`)
        expect(seen.bound).toBeGreaterThan(50)
        expect(seen.none).toBeGreaterThan(50)
        expect(seen.many).toBeGreaterThan(20)
        expect(seen.oneNull).toBeGreaterThan(50)
      })
    })
  })
}

/** The NON-NORMATIVE guarded variant used by the amendment witness: ARS-023's R4 with `data` replaced by a json_valid-guarded derived table. */
function GUARDED_SQL(): string {
  const from = "FROM session_part AS q\n        JOIN session_v2 AS s"
  const to = "FROM (SELECT message_id, ordinal, session_id, type, CASE WHEN json_valid(data) THEN data END AS data FROM session_part) AS q\n        JOIN session_v2 AS s"
  if (!LOOKUP_SQL.includes(from)) throw new Error("the transcription changed; update the witness")
  return LOOKUP_SQL.replace(from, to)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Query plans and concentrated messages (D17; the S-D(a)(b)(c) shapes at fixture scale, plan and correctness only)

function concentrated(layout: Layout, shape: { calls: number; parts: number; pad: number; otherMessages?: number; foreign?: number }): Database {
  const db = fixture({ layout }); seedFamily(db)
  const insert = db.prepare("INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, 1, 1, ?)")
  const pad = "PADCANARY".repeat(Math.ceil(shape.pad / 9)).slice(0, shape.pad)
  db.run("BEGIN")
  for (let ordinal = 0; ordinal < shape.parts; ordinal++) {
    if (ordinal < shape.calls) insert.run("msg_big", X, ordinal, "tool", `call_${ordinal}`, JSON.stringify(subagentData(`call_${ordinal}`, ordinal % 2 ? C2 : C1, "completed", { state: { output: pad } })))
    else insert.run("msg_big", X, ordinal, "text", null, JSON.stringify({ type: "text", text: pad.slice(0, 1024) }))
  }
  for (let m = 0; m < (shape.otherMessages ?? 0); m++) for (let o = 0; o < 3; o++) insert.run(`omsg_${m}`, X, o, "tool", `ocall_${m}_${o}`, JSON.stringify(subagentData(`ocall_${m}_${o}`, C1)))
  for (let f = 0; f < (shape.foreign ?? 0); f++) insert.run(`fmsg_${f}`, FAMILY.sibling, 0, "tool", `fcall_${f}`, JSON.stringify(subagentData(`fcall_${f}`, C1)))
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

/** Measured on 3.53.4 (see the report). Numeric subquery counters are normalised. */
const expectedAccess = (layout: Layout, analyzed: boolean): string[] => [
  "SCAN 50 CONSTANT ROWS",
  layout === "without-rowid" && analyzed ? "SEARCH p USING PRIMARY KEY (message_id=?)" : "SEARCH p USING INDEX session_part_session_message_idx (session_id=? AND message_id=?)",
  "SCAN k", "SCAN k", "SCAN k",
  "SEARCH g USING AUTOMATIC COVERING INDEX (mid=? AND cid=?) LEFT-JOIN",
  layout === "without-rowid" ? "SEARCH q USING PRIMARY KEY (message_id=? AND ordinal=?)" : "SEARCH q USING INDEX session_part_session_message_idx (session_id=? AND message_id=? AND ordinal=?)",
  "SEARCH s USING INDEX sqlite_autoindex_session_v2_1 (id=?)",
]

for (const layout of LAYOUTS) {
  suite(`ARS-023 D fixture, plans and concentrated messages [${layout}]${TAG}`, () => {
    const shapes = [
      { name: "(c) 50 parallel calls in one message among 1,000 parts, 1 KiB each", calls: 50, parts: 1000, pad: 1024 },
      { name: "(c) 200 parallel calls in one message among 1,000 parts, 1 KiB each (four batches)", calls: 200, parts: 1000, pad: 1024 },
      { name: "(c) 50 parallel calls with 256 KiB of unread result text each", calls: 50, parts: 1000, pad: 256 * 1024 },
    ]
    for (const shape of shapes) {
      test(`${shape.name}: every call binds, the pad is never returned, and the plan has no full scan`, () => {
        const db = concentrated(layout, { ...shape, otherMessages: 300, foreign: 600 })
        const { rows, ms } = answerAll(db, shape.calls)
        expect(rows.length).toBe(shape.calls)
        expect(rows.every((row, n) => row.i === n && row.part_rows === 1 && row.recipient === (n % 2 ? C2 : C1))).toBe(true)
        expect(JSON.stringify(rows)).not.toContain("PADCANARY")
        const plan = planOf(db)
        expect(plan.filter(line => /^SCAN (p|q|s|session_part|session_v2)\b/.test(line))).toEqual([])
        expect(accessLines(plan)).toEqual(expectedAccess(layout, false))
        report(`${layout} ${shape.name}: ${rows.length} keys, ${Math.ceil(shape.calls / BATCH_SIZE)} batch(es), ${ms.toFixed(2)} ms total in-memory (not an S-D measurement)`)
      })
    }

    test("(a) 50 keys over 50 distinct messages and (b) 50 calls naming one child: correct, one batch each", () => {
      const db = concentrated(layout, { calls: 100, parts: 100, pad: 1024, otherMessages: 400 })
      expect(lookup(db, X, Array.from({ length: 50 }, (_, m) => key(`omsg_${m}`, `ocall_${m}_${m % 3}`))).every(r => r.recipient === C1 && r.part_rows === 1)).toBe(true)
      const one = Array.from({ length: 50 }, (_, n) => key("msg_big", `call_${n * 2}`)) // even ordinals all name C1
      expect(lookup(db, X, one).every(r => r.recipient === C1)).toBe(true)
    })

    test("the access path does not depend on how much data the database holds (small and concentrated fixtures plan identically before any ANALYZE)", () => {
      const small = fixture({ layout }); seedFamily(small)
      const big = concentrated(layout, { calls: 200, parts: 1000, pad: 1024, otherMessages: 300, foreign: 600 })
      expect(accessLines(planOf(small))).toEqual(accessLines(planOf(big)))
      expect(accessLines(planOf(big))).toEqual(expectedAccess(layout, false))
    })

    test(`after ANALYZE on the concentrated fixture the plan keeps one equality probe per message${layout === "without-rowid" ? " but g moves to the primary key (AMBIGUITY AMB-1)" : ""}`, () => {
      const db = concentrated(layout, { calls: 200, parts: 1000, pad: 1024, otherMessages: 300, foreign: 600 })
      db.run("ANALYZE")
      expect((db.query("SELECT count(*) AS n FROM sqlite_stat1").get() as { n: number }).n).toBeGreaterThan(0)
      const plan = planOf(db)
      expect(plan.filter(line => /^SCAN (p|q|s|session_part|session_v2)\b/.test(line))).toEqual([])
      expect(accessLines(plan)).toEqual(expectedAccess(layout, true))
      expect(answerAll(db, 200).rows.every((row, n) => row.recipient === (n % 2 ? C2 : C1))).toBe(true)
    })

    test("AMBIGUITY AMB-1/AMB-2: r reaches the part through a full-key probe, but only a WITHOUT ROWID table uses the primary key; call_id is in no index, so g fetches a table row per part", () => {
      const db = fixture({ layout }); seedFamily(db)
      const plan = accessLines(planOf(db))
      const q = plan.find(line => line.startsWith("SEARCH q "))!
      expect(q).toMatch(/message_id=\? AND ordinal=\?\)$/)
      expect(q.includes("USING PRIMARY KEY")).toBe(layout === "without-rowid")
      expect(plan.find(line => line.startsWith("SEARCH p "))).not.toContain("COVERING")
      const indexed = (db.query("SELECT name FROM pragma_index_info('session_part_session_message_idx') ORDER BY seqno").all() as { name: string }[]).map(r => r.name)
      expect(indexed).not.toContain("call_id")
    })
  })
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Deferred integration cases: NOT proven here. Each needs a component this fixture deliberately does not contain.
describe("ARS-023 D: deferred integration cases (not covered by this fixture)", () => {
  test.todo("D1, D2, D8 (hook-before/after rewrite), D10, D19-D25: need ADR-014 author marks, reported-child marks, recipientLifetime, sealed handles and ADR-013 E(X)", () => {})
  test.todo("D7 channels: canary scan of the Loom store, logs, responses, URLs and the production prepare-site probe (only the raw-result half exists here)", () => {})
  test.todo("D9: ineligible child versus missing part byte-identical AT THE WIRE after token mapping (raw R4 rows differ by design, see AMB-3)", () => {})
  test.todo("D11 production half: `dispatch-schema` reads no part row, trusted_schema=0 set by the production reader, Bun-tracked statements reach zero before close", () => {})
  test.todo("D12/D13: `dispatch-error` and `dispatch-result` classification, non-latching, injected close throw; DEF-1 decides whether a malformed part is a source failure", () => {})
  test.todo("D14-D16: chain and order, notes, revalidation between batches (needs the owner, ADR-013 family read and the Loom snapshot)", () => {})
  test.todo("D18 production static checks: one prepare site, allowlist lists R1-R4, text equality of the production SQL with this transcription, ARS-023 code writes nothing to the Store", () => {})
  test.todo("Verbatim host DDL per profile (OpenCode 2.5.1 and 2.6.1) and ADR-011 W7 fixture rules; layout (rowid or WITHOUT ROWID), NOT NULL flags and declared-type case are reconstructed here", () => {})
  test.todo("Stock proof S1-S6 and S-D cost (p99 25 ms target, host request latency, Loom memory): nothing here is a performance or host-safety measurement", () => {})
})
