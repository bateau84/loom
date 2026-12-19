// ARS-023 r7 with amendment 2 (2b1d7dc; contains amendment 1 ed15467, D26 exact text) B3/B4: the PRIVATE component (reached only through the shared reader's `readRecipients`) src/dispatch-recipient-lookup.ts, exercised as production code.
//
// WHAT RUNS HERE: the real module (never a copy of its SQL, never a stand-in for it) over disposable in-memory SQLite databases built by the reviewed
// fixture (tests/helpers/ars023-recipient-lookup-fixture.ts, host DDL byte for byte, `session_v2`/`session_message` reconstructed) on the pinned engine
// (Bun 1.4.4, SQLite 3.53.4, Linux). Without the pin the engine suites are skipped, or with LOOM_ARS023_D_REHEARSAL=1 run as a REHEARSAL (NOT EVIDENCE).
// The only seam is `snapshotOf`: a wrapper over `db.prepare` that observes, tampers with or faults the engine's answer (D12's "reader double"). It lets a
// test inject a structural violation or a finalize throw, which the engine itself never produces; it replaces nothing that the module does.
//
// EVIDENCE CLASS: component, synthetic. NOT covered, and not claimed (each is an obligation of the real owner and reader; see the todo list at the bottom):
// the ADR-011 reader and its connection, latches, ordering across snapshots, E(X), marks, `recipientLifetime`, handles, wire, the stock host (S1-S6, S-D).
import { readFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { afterEach, describe, expect, test } from "bun:test"
import type { Database } from "bun:sqlite"
import * as lookupModule from "../src/dispatch-recipient-lookup.js"
import {
  DISPATCH_BATCH_SIZE, DISPATCH_SCHEMA_ROWS, DISPATCH_SQL, isDispatchSql, readReportedRecipients, type DispatchBatchResult, type DispatchCandidate, type DispatchFailure,
} from "../src/dispatch-recipient-lookup.js"
import {
  APPROVED_REPORTED_CASE, containment, createFixture, edit, enterReaderMode, evaluateGate, FAMILY, Jsonb, key, lookup, parseCase, PROFILES, prng, readBatch, referenceLookup,
  reportedExpression, seedFamily, seedPart, seedSession, SESSION_V2_COLUMNS, snapshot, snapshotOf, subagentData, totalChanges, verbatimPartStatements, type DdlOptions, type Key, type ProfileId,
} from "./helpers/ars023-recipient-lookup-fixture.js"

const gate = evaluateGate()
const suite = gate.mode === "off" ? describe.skip : describe
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex")

const X = FAMILY.x
const C1 = FAMILY.child1
const C2 = FAMILY.child2
const CONTROL = key("m_ctl", "call_ctl")
const BROKEN = (failure: DispatchFailure, latch = false): DispatchBatchResult => ({ ok: false, failure, latch })
const REFUSED_INPUT = BROKEN("dispatch-input")
/** Runs `run` with `Array.prototype[index] = value`, then removes it. A check that reads `array[index]` instead of testing for an OWN element would see `value` in a hole. */
function withPrototypeElement<T>(index: number, value: unknown, run: () => T): T {
  Object.defineProperty(Array.prototype, index, { value, configurable: true, writable: true })
  try { return run() } finally { delete (Array.prototype as unknown as Record<number, unknown>)[index] }
}
/** B4 "Exact text across the binding", restated independently of the module and using the runtime's own `isWellFormed`. */
const exactOracle = (value: unknown): boolean =>
  typeof value === "string" && value.length >= 1 && value.length <= 200 && (value as string & { isWellFormed(): boolean }).isWellFormed() && !value.includes("\u0000") && !value.includes("\ufffd")
/** Keys that are not exact: each must be refused by the binder, and never reach a statement. */
const BAD_TEXT: readonly [string, string][] = [
  ["a lone high surrogate", "c\ud800"], ["a different lone high surrogate", "c\udbff"], ["a lone low surrogate", "c\udc00"], ["a reversed pair", "c\ude00\ud83d"],
  ["a lone surrogate at the start", "\ud800c"], ["U+FFFD", "c\ufffd"], ["U+FFFD alone", "\ufffd"], ["a NUL", "c\u0000"], ["201 code units", "c".repeat(201)], ["the empty string", ""],
]
/** Exact non-ASCII text round-trips and binds (D26). */
const EXACT_TEXT: readonly [string, string][] = [["an accented letter", "c_\u00e9"], ["an astral character", "c_\u{1F600}"], ["200 units of astral pairs", "\u{1F600}".repeat(100)], ["a CJK name", "c_\u65e5\u672c"]]

// ---------------------------------------------------------------------------------------------------------------------------------
// Always run: the text, the closed surface and the "reached only through the reader" facts. No engine.

/** sha256 of each statement as the approved ARS-023 r7 amendment 2 text gives it (R4 with its elided row list expanded to the 50 fixed rows). Checked against the Git blob 2b1d7dc by a script outside the repository. R1-R3 are unchanged since 6269c6e. */
const SPEC_SHA256 = Object.freeze({
  partColumns: "1a50c5903f5163e8f3ff8ed2678df5aed8c3c396c2cd4d1e38e37d00c1389942",
  partIndex: "2adc6dde52fffb28ce0c60c5d0619a8a2df865dcb0ffe30d10b01f3c7ef76d77",
  sessionColumns: "f38331fa16dbb70491f6fd03180872402eb7a4674ed2524fe703420c4f203098",
  lookup: "30e25e4f43ced5bfcb25860f57cb06e5dccf4fac9caa9deca4a19f311fb36f9e",
})

const root = new URL("..", import.meta.url).pathname
const moduleSource = readFileSync(root + "src/dispatch-recipient-lookup.ts", "utf8")
/** The module without comments (the header may name things the code must not do). */
const moduleCode = moduleSource.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")

describe("dispatch-recipient-lookup: statements and surface (always run)", () => {
  test(`engine gate: ${gate.mode} (Bun ${gate.bun}, SQLite ${gate.sqlite}); ${gate.why}`, () => {
    expect(["evidence", "rehearsal", "off"]).toContain(gate.mode)
  })

  test("D18: the production R1-R4 are the approved B3/B4 text byte for byte (pinned by digest; R4 is 50 fixed rows, ?1..?151, one statement)", () => {
    for (const name of Object.keys(SPEC_SHA256) as (keyof typeof SPEC_SHA256)[]) expect([name, sha256(DISPATCH_SQL[name])]).toEqual([name, SPEC_SHA256[name]])
    const numbers = [...DISPATCH_SQL.lookup.matchAll(/\?(\d+)/g)].map(m => Number(m[1]))
    expect(new Set(numbers).size).toBe(1 + 3 * DISPATCH_BATCH_SIZE)
    expect([Math.min(...numbers), Math.max(...numbers)]).toEqual([1, 151])
    expect(DISPATCH_BATCH_SIZE).toBe(50)
    for (const sql of Object.values(DISPATCH_SQL)) expect(sql).not.toContain(";")
  })

  test("B3's expected rows are the spec's rows, in the spec's order (written here independently of the module)", () => {
    expect(DISPATCH_SCHEMA_ROWS).toEqual({
      partColumns: [["message_id", "TEXT", 1], ["session_id", "TEXT", 0], ["ordinal", "INTEGER", 2], ["type", "TEXT", 0], ["call_id", "TEXT", 0], ["time_created", "INTEGER", 0], ["time_updated", "INTEGER", 0], ["data", "TEXT", 0]],
      partIndex: [[0, "session_id"], [1, "message_id"], [2, "ordinal"]],
      sessionColumns: [["fork_session_id", "TEXT"], ["parent_id", "TEXT"]],
    })
  })

  test("the allowlist is exactly R1-R4: no neighbour, whitespace variant, concatenation or other statement passes", () => {
    for (const sql of Object.values(DISPATCH_SQL)) expect(isDispatchSql(sql)).toBe(true)
    for (const sql of ["", "SELECT 1", "PRAGMA query_only = 1", DISPATCH_SQL.lookup + ";", DISPATCH_SQL.lookup + " ", " " + DISPATCH_SQL.partColumns, DISPATCH_SQL.partIndex.toLowerCase(),
      DISPATCH_SQL.sessionColumns.replace("ORDER BY name", ""), DISPATCH_SQL.lookup.replace("?1", "'ses_X'"), "SELECT * FROM session_part"]) expect(isDispatchSql(sql)).toBe(false)
    expect(Object.isFrozen(DISPATCH_SQL)).toBe(true)
    expect(Object.isFrozen(DISPATCH_SCHEMA_ROWS)).toBe(true)
  })

  test("D18: no statement reads slug, time_created, time_updated, a JSON table function, content or native fields; R1-R3 are ordered pragma reads", () => {
    for (const sql of Object.values(DISPATCH_SQL)) {
      expect(sql.toLowerCase()).not.toMatch(/slug|time_created|time_updated|json_each|json_tree|json_group|jsonb|\binput\b|\boutput\b|\berror\b|\bcontent\b|\bnative\b/)
    }
    for (const sql of [DISPATCH_SQL.partColumns, DISPATCH_SQL.partIndex, DISPATCH_SQL.sessionColumns]) { expect(sql).toMatch(/^SELECT [\w, ]+ FROM pragma_(table|index)_info\(/); expect(sql).toMatch(/ORDER BY (cid|seqno|name)$/); expect(sql).not.toContain("json") }
    // R4's whole data-reading expression: three nested CASEs, every q.data read inside them (the fixture's structural check, now on the production text).
    expect(parseCase(reportedExpression(DISPATCH_SQL.lookup).expression)).toEqual(APPROVED_REPORTED_CASE)
    expect(containment(DISPATCH_SQL.lookup)).toEqual({ ok: true, problems: [] })
    expect([...new Set([...DISPATCH_SQL.lookup.matchAll(/'(\$\.[^']+)'/g)].map(m => m[1]))].sort()).toEqual(["$.id", "$.name", "$.state.metadata.sessionID", "$.state.status"])
  })

  test("D18 (amendment 2): the raw-U+0000 byte test sits between typeof and json_valid, on the BLOB cast of the stored value; the recipient carries its own byte test; nothing else casts", () => {
    const sql = DISPATCH_SQL.lookup
    const typeofAt = sql.indexOf("typeof(q.data) = 'text'"), byteAt = sql.indexOf("instr(CAST(q.data AS BLOB), x'00') = 0"), validAt = sql.indexOf("json_valid(q.data, 1) = 1"), pathAt = sql.indexOf("json_type(q.data")
    expect([typeofAt, byteAt, validAt, pathAt].every(at => at > 0) && typeofAt < byteAt && byteAt < validAt && validAt < pathAt).toBe(true)
    expect(sql.match(/instr\(/g)?.length).toBe(2)
    expect(sql.match(/\bCAST\(/g)?.length).toBe(2)
    expect(sql).toContain("AND instr(CAST(s.id AS BLOB), x'00') = 0) AS recipient") // inside the recipient subquery, so a NUL-bearing ID never leaves the engine
    expect(sql).not.toMatch(/char\(0\)/) // the byte test is on a BLOB, never on text: instr(text, char(0)) cannot see the stored bytes
  })

  test("the module's closed surface: five names, nothing that opens, configures, logs or injects", () => {
    expect(Object.keys(lookupModule).sort()).toEqual(["DISPATCH_BATCH_SIZE", "DISPATCH_SCHEMA_ROWS", "DISPATCH_SQL", "isDispatchSql", "readReportedRecipients"])
    expect(readReportedRecipients.length).toBe(3)
  })

  test("D18/D25/OC-003 static: no import, one prepare site, no I/O, process, environment, timer, logging, event subscription or progress capture", () => {
    expect(moduleCode).not.toMatch(/\bimport\b|\brequire\s*\(|\bexport\s+\*|\bexport\s+\{[^}]*\}\s+from/)
    expect(moduleCode.match(/\.prepare\(/g)?.length).toBe(1)
    expect(moduleCode).not.toMatch(/\b(?:console|process|Bun|fetch|setTimeout|setInterval|setImmediate|queueMicrotask|Promise|async|await|Date|performance|globalThis|eval|Function|Reflect|Proxy)\b/)
    expect(moduleCode).not.toMatch(/session\.tool\.progress|event\.subscribe|\.subscribe\(|\.close\(|\.rollback\(|\.transaction\(|\bwriteFileSync|\bappendFile|\bopenSync|\bnew Database\b|\bBEGIN\b|\bCOMMIT\b|\bINSERT\b|\bUPDATE\b|\bDELETE\b|\bDROP\b|\bALTER\b|\bPRAGMA\s+\w+\s*=/i)
    expect(moduleCode).not.toMatch(/\bdb\.(?:query|run|exec)\(|\.all\(|\.get\(|\.run\(/) // statements are prepared, run with `values`, finalized: never the cached `query` path
  })

  test("REACHED ONLY THROUGH THE READER: no module of src/ other than placement-reader.ts, and not server.ts, imports it; the plugin and capture never reach the reader operation, and the route composition reaches it only through the Timeline owner's `source.recipients`, which its disabled capability keeps unasked", () => {
    const files = [...new Bun.Glob("src/**/*.ts").scanSync(root), "server.ts"].filter(file => file !== "src/dispatch-recipient-lookup.ts")
    const importing = files.filter(file => /dispatch-recipient-lookup/.test(readFileSync(root + file, "utf8"))).sort()
    expect(importing).toEqual(["src/placement-reader.ts"])
    // The reader's `readRecipients` is the one use, and no module outside the reader calls it, except the route composition's one closure (below); the consumer and the plugin use only `read`.
    const code = (file: string) => readFileSync(root + file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")
    expect(files.filter(file => /readReportedRecipients/.test(readFileSync(root + file, "utf8"))).sort()).toEqual(["src/placement-reader.ts"])
    // The retained Timeline owner is handed the operation as `source.recipients`; its one code mention is the type-level derivation of the candidate shape from the reader's operation, never a call.
    // DELIBERATE PIN UPDATE (Action e3d57090, route assembly, ARS-025 sections 12.1 and 12.3): the dashboard route composition builds that `source.recipients` for the Timeline owner
    // from the reader slot it is handed (`Pick<SharedReader, "readRecipients" | "state">`, pinned in tests/placement-reader-native.test.ts). It is the one other module naming the operation.
    expect(files.filter(file => /\breadRecipients\b/.test(code(file))).sort()).toEqual(["src/dashboard-routes.ts", "src/placement-reader.ts", "src/session-timeline-owner.ts"])
    expect(code("src/session-timeline-owner.ts").match(/\breadRecipients\b[^\n]*/g)).toEqual(['readRecipients"]>[1][number]'])
    expect(files.filter(file => /\breadRecipients\s*\(|\.readRecipients\b/.test(code(file))).sort()).toEqual(["src/dashboard-routes.ts", "src/placement-reader.ts"])
    // The composition's one call is inside the closure that asks a live slot only, and the capability that would make the owner call it is DISABLED there: passed once, explicitly,
    // as `() => false` (only a `true` enables it, ARS-025 section 12.3; no host profile does). Enabling it, or a second call site, fails here.
    const routes = code("src/dashboard-routes.ts")
    expect(routes.match(/\.readRecipients\(/g)).toHaveLength(1)
    expect(routes).toContain('reader && reader.state() !== "disposed" ? reader.readRecipients(session, candidates)')
    expect(routes.match(/recipientCapability[^\n]*/g)).toEqual(["recipientCapability: () => false,"])
    expect(JSON.parse(readFileSync(root + "package.json", "utf8")).exports).toEqual({ ".": "./server.ts", "./server": "./server.ts" })
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// Input validation needs no engine: a refusal prepares nothing.

describe("batch input validation: outside the contract is refused before anything is prepared (always run, no engine)", () => {
  const never = { prepare: () => { throw new Error("prepared") } }
  const ok = (over: Partial<DispatchCandidate> = {}): DispatchCandidate => ({ messageID: "m1", callID: "c1", status: "completed", ...over })
  const units = (n: number) => "m".repeat(n)
  const hostile = (): unknown => ({ get messageID(): string { throw new Error("CANARY_ACCESSOR") }, callID: "c", status: "completed" })
  const cases: [string, unknown, unknown][] = [
    ["an empty batch", X, []], ["51 candidates", X, Array.from({ length: 51 }, () => ok())], ["not an array", X, { length: 1, 0: ok() }], ["null candidates", X, null], ["undefined candidates", X, undefined],
    ["a string as the batch", X, "m1"], ["a null candidate", X, [ok(), null]], ["a primitive candidate", X, [ok(), "m1"]], ["a sparse batch", X, [ok(), , ok()]],
    ["an empty message ID", X, [ok({ messageID: "" })]], ["an empty call ID", X, [ok({ callID: "" })]], ["a 201-unit message ID", X, [ok({ messageID: units(201) })]], ["a 201-unit call ID", X, [ok({ callID: units(201) })]],
    ["a NUL in the message ID", X, [ok({ messageID: "m\u00001" })]], ["a leading NUL in the call ID", X, [ok({ callID: "\u0000c" })]], ["a numeric message ID", X, [{ ...ok(), messageID: 1 }]],
    ["a missing call ID", X, [{ messageID: "m", status: "completed" }]], ["null message ID", X, [{ ...ok(), messageID: null }]], ["status running", X, [ok({ status: "running" as "completed" })]],
    ["status in other case", X, [ok({ status: "Completed" as "completed" })]], ["null status", X, [{ ...ok(), status: null }]], ["a status object", X, [{ ...ok(), status: { toString: () => "completed" } }]],
    ["an empty session", "", [ok()]], ["a 201-unit session", units(201), [ok()]], ["a NUL in the session", "ses_\u0000X", [ok()]], ["a numeric session", 7, [ok()]], ["a null session", null, [ok()]],
    ...BAD_TEXT.flatMap(([name, text]): [string, unknown, unknown][] => [
      [`${name} as the message ID`, X, [ok({ messageID: text })]], [`${name} as the call ID`, X, [ok({ callID: text })]], [`${name} as the Session`, text, [ok()]],
    ]),
    ["a throwing accessor", X, [ok(), hostile()]], ["a throwing Proxy batch", X, new Proxy([ok()], { get() { throw new Error("CANARY_PROXY") } })],
    ["a valid candidate after an invalid one in the middle of 50", X, Array.from({ length: 50 }, (_, n) => (n === 30 ? ok({ callID: "" }) : ok({ callID: `c${n}` })))],
  ]
  for (const [name, session, candidates] of cases) {
    test(`${name} -> dispatch-input, nothing prepared, nothing echoed`, () => {
      const result = readReportedRecipients(never, session as string, candidates as DispatchCandidate[])
      expect(result).toEqual(REFUSED_INPUT)
      expect(JSON.stringify(result)).not.toMatch(/CANARY|ses_|m1|c1/)
    })
  }

  test("the accepted edges are not refused here: 1 and 50 candidates, 1 and 200 code units, status completed and error (the engine suites then run them)", () => {
    let prepares = 0
    const probe = { prepare: () => { prepares++; throw new Error("stop after the first prepare") } }
    for (const candidates of [[ok()], Array.from({ length: 50 }, (_, n) => ok({ callID: `c${n}` })), [ok({ messageID: "m", callID: "c", status: "error" })], [ok({ messageID: units(200), callID: units(200) })], [ok({ messageID: "😀".repeat(100), callID: "x" })],
      ...EXACT_TEXT.map(([, text]) => [ok({ messageID: text, callID: text })])]) {
      expect(readReportedRecipients(probe, units(200), candidates)).toEqual(BROKEN("dispatch-error")) // reached the engine, which the probe refuses
    }
    expect(prepares).toBe(5 + EXACT_TEXT.length)
  })
})

// ---------------------------------------------------------------------------------------------------------------------------------
// The engine suites: the real module on disposable synthetic databases.

type Variant = Readonly<{ name: string; profile: ProfileId }>
const VARIANTS: readonly Variant[] = PROFILES.map(profile => ({ name: `profile ${profile}, verbatim rowid DDL`, profile }))
const tag = gate.mode === "evidence" ? "" : gate.mode === "rehearsal" ? " [REHEARSAL, NOT EVIDENCE]" : " [NOT RUN: evidence gate failed]"

const open: Database[] = []
/** Closing with `true` throws when a statement is still unfinalized: every test therefore also proves that the code under test finalized what it prepared. */
const track = (db: Database) => { open.push(db); return db }
afterEach(() => { for (let db = open.pop(); db; db = open.pop()) db.close(true) })

for (const variant of VARIANTS) {
  const make = (extra: DdlOptions = {}) => track(createFixture({ profile: variant.profile, ...extra }))
  const [partTable, partIndex] = verbatimPartStatements(variant.profile)
  const withParts = (table: string, index: string | null = partIndex) => ({ partStatements: index === null ? [table] : [table, index] })
  const seedControl = (db: Database) => seedPart(db, { message: "m_ctl", session: X, ordinal: 0, call: "call_ctl", data: subagentData("call_ctl", C1) })
  /** A database in the reader's posture: query_only, no busy wait, trusted_schema off (ADR-011 section 4), as the reader sets it before any statement of this module. */
  const reading = (db: Database) => { expect(enterReaderMode(db)).toEqual({ query_only: 1, busy_timeout: 0, trusted_schema: 0, foreign_keys: 1 }); return db }
  const prepared = () => { const sqls: string[] = []; return { sqls, hooks: { prepared: (sql: string) => { sqls.push(sql) } } } }
  const ALL = [DISPATCH_SQL.partColumns, DISPATCH_SQL.partIndex, DISPATCH_SQL.sessionColumns, DISPATCH_SQL.lookup]
  const OK = (...recipients: (string | null)[]): DispatchBatchResult => ({ ok: true, provisional: true, recipients })

  suite(`dispatch-recipient-lookup [${variant.name}]${tag}`, () => {
    // -------------------------------------------------------------------------------------------------------------------------
    describe("the projection: the one reported child, or none (B4, B6 steps 1-2 only)", () => {
      test("D1-like: a unique, valid, agreeing part names an existing non-fork child of X -> that ID; calls repeat to one child and stay distinct; an other child differs", () => {
        const db = make(); seedFamily(db)
        seedPart(db, { message: "m1", session: X, ordinal: 0, call: "ca", data: subagentData("ca", C1) })
        seedPart(db, { message: "m1", session: X, ordinal: 1, call: "cb", data: subagentData("cb", C1) })
        seedPart(db, { message: "m2", session: X, ordinal: 0, call: "cc", data: subagentData("cc", C2, "error") })
        reading(db)
        const { sqls, hooks } = prepared()
        expect(readBatch(db, X, [key("m1", "ca"), key("m1", "cb"), key("m2", "cc", "error")], hooks)).toEqual(OK(C1, C1, C2))
        expect(sqls).toEqual(ALL) // R1, R2, R3 once, then R4 once
      })

      test("the result is in input order and carries the recipient only: no part_rows, no key, no count, whatever the engine knew", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_dup", session: X, ordinal: 0, call: "call_dup", data: subagentData("call_dup", C1) })
        seedPart(db, { message: "m_dup", session: X, ordinal: 1, call: "call_dup", data: subagentData("call_dup", C1) })
        const raw: unknown[][][] = []
        const result = readBatch(reading(db), X, [key("m_dup", "call_dup"), CONTROL, key("m_none", "call_none")], { rows: (sql, rows) => { if (sql === DISPATCH_SQL.lookup) raw.push(rows); return rows } })
        expect(result).toEqual(OK(null, C1, null))
        expect(Object.keys(result)).toEqual(["ok", "provisional", "recipients"])
        expect(JSON.stringify(result)).not.toContain("part_rows")
        expect(raw[0]).toEqual([[0, 2, null], [1, 1, C1], [2, 0, null]]) // the engine distinguished "two parts" from "none"; the output cannot
      })

      test("D9 (component half): every ineligibility is byte-identical to a missing part", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const ineligible: [string, unknown][] = [
          ["X itself", subagentData("i0", X)], ["X's parent", subagentData("i1", FAMILY.parent)], ["X's sibling", subagentData("i2", FAMILY.sibling)], ["a grandchild", subagentData("i3", FAMILY.grandchild)],
          ["a fork", subagentData("i4", FAMILY.fork)], ["a child that is itself a fork", subagentData("i5", FAMILY.forkChild)], ["an unrelated Session", subagentData("i6", FAMILY.unrelated)],
          ["a Session that does not exist", subagentData("i7", "ses_MISSING")], ["a numeric sessionID", subagentData("i8", 42)], ["no sessionID", subagentData("i9", undefined)],
          ["a status that disagrees", subagentData("i10", C1, "error")], ["another tool name", { ...subagentData("i11", C1), name: "task" }], ["another call id inside the part", subagentData("elsewhere", C1)],
        ]
        ineligible.forEach(([, data], n) => seedPart(db, { message: "m_i", session: X, ordinal: n, call: `i${n}`, data }))
        reading(db)
        const missing = JSON.stringify(readBatch(db, X, [CONTROL, key("m_i", "never_written")]))
        ineligible.forEach(([name], n) => expect([name, JSON.stringify(readBatch(db, X, [CONTROL, key("m_i", `i${n}`)]))]).toEqual([name, missing]))
        expect(missing).toBe(JSON.stringify(OK(C1, null)))
      })

      test("a part of another Session or another message with the same call id is not X's: unbound; the part type must be tool", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_o", session: FAMILY.sibling, ordinal: 0, call: "call_o", data: subagentData("call_o", C1) }) // H11-like copy owned by another Session
        seedPart(db, { message: "m_t", session: X, ordinal: 0, call: "call_t", type: "text", data: subagentData("call_t", C1) })
        expect(readBatch(reading(db), X, [CONTROL, key("m_o", "call_o"), key("m_t", "call_t"), key("m_other", "call_o")])).toEqual(OK(C1, null, null, null))
        expect(readBatch(db, FAMILY.sibling, [key("m_o", "call_o")])).toEqual(OK(null)) // it names C1, which is not the sibling's child
      })

      test("uniqueness before validity (D5): two parts with one key, a valid one and a malformed one, or two malformed ones, are unbound without an error, and the control still binds", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_d", session: X, ordinal: 0, call: "call_d", data: subagentData("call_d", C1) })
        seedPart(db, { message: "m_d", session: X, ordinal: 1, call: "call_d", data: "{oops" })
        seedPart(db, { message: "m_e", session: X, ordinal: 0, call: "call_e", data: "{oops" })
        seedPart(db, { message: "m_e", session: X, ordinal: 1, call: "call_e", data: new Uint8Array([1, 2]) })
        seedPart(db, { message: "m_f", session: X, ordinal: 0, call: "call_f", data: subagentData("call_f", C1) })
        seedPart(db, { message: "m_f", session: X, ordinal: 1, call: "call_f", type: "text", data: "not even a tool part" }) // any type counts
        expect(readBatch(reading(db), X, [key("m_d", "call_d"), key("m_e", "call_e"), key("m_f", "call_f"), CONTROL])).toEqual(OK(null, null, null, C1))
      })

      const malformed: [string, string | Uint8Array | Jsonb][] = [
        ["empty text", ""], ["an unterminated object", "{"], ["a truncated member", '{"id":'], ["a bare word", "nul"], ["trailing garbage", "{} trailing"], ["a BLOB that is not JSONB", new Uint8Array([1, 2, 3])],
        ["a valid JSONB BLOB", new Jsonb(JSON.stringify(subagentData("call_bad", C1)))], ["JSON5 (single quotes)", `{'id':'call_bad','name':'subagent','state':{'status':'completed','metadata':{'sessionID':'${C1}'}}}`],
        ["JSON5 (a trailing comma)", `{"id":"call_bad","name":"subagent","state":{"status":"completed","metadata":{"sessionID":"${C1}",}}}`], ["nesting beyond SQLite's JSON limit", `{"id":"call_bad","x":${"[".repeat(1500)}${"]".repeat(1500)}}`],
      ]
      for (const [name, data] of malformed) {
        test(`DEF-1/AMB-5: ${name} leaves only its own call unbound, in either order, in a full batch (no throw, no dispatch-error)`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          seedPart(db, { message: "m_bad", session: X, ordinal: 0, call: "call_bad", data })
          reading(db)
          expect(readBatch(db, X, [CONTROL, key("m_bad", "call_bad")])).toEqual(OK(C1, null))
          expect(readBatch(db, X, [key("m_bad", "call_bad"), CONTROL])).toEqual(OK(null, C1))
          const full = Array.from({ length: DISPATCH_BATCH_SIZE }, (_, n) => (n === 24 ? key("m_bad", "call_bad") : CONTROL))
          expect(readBatch(db, X, full)).toEqual(OK(...full.map((_, n) => (n === 24 ? null : C1))))
        })
      }

      test("a full batch: 50 distinct calls over many messages come back one per candidate in order; 1 candidate leaves 49 NULL rows unbound; duplicates of one key give the same answer each", () => {
        const db = make(); seedFamily(db)
        const keys: Key[] = []
        for (let n = 0; n < DISPATCH_BATCH_SIZE; n++) {
          seedPart(db, { message: `m${n % 7}`, session: X, ordinal: n, call: `c${n}`, data: n % 5 === 0 ? "{oops" : subagentData(`c${n}`, n % 2 ? C2 : C1) })
          keys.push(key(`m${n % 7}`, `c${n}`))
        }
        reading(db)
        const expected = keys.map((_, n) => (n % 5 === 0 ? null : n % 2 ? C2 : C1))
        const { sqls, hooks } = prepared()
        const bound: (readonly (string | null)[])[] = []
        expect(readBatch(db, X, keys, { ...hooks, bound: (sql, params) => { if (sql === DISPATCH_SQL.lookup) bound.push(params) } })).toEqual(OK(...expected))
        expect(sqls).toEqual(ALL)
        expect(bound[0]!.length).toBe(151)
        expect(bound[0]!.slice(0, 4)).toEqual([X, "m0", "c0", "completed"])
        expect(readBatch(db, X, [keys[1]!])).toEqual(OK(C2))
        expect(readBatch(db, X, [keys[1]!, keys[2]!, keys[1]!, keys[0]!, keys[1]!])).toEqual(OK(C2, C1, C2, null, C2))
      })

      test("the Session is data, never syntax: hostile session and key text binds as a parameter and only ever matches itself", () => {
        const db = make(); seedFamily(db)
        const hostileX = "ses_'\"; DROP TABLE session_part;--", hostileChild = "ses_%_\\ \u{1F4A5}"
        seedSession(db, { id: hostileX }); seedSession(db, { id: hostileChild, parent: hostileX })
        const message = "m'\"; --", call = "c%_\\"
        seedPart(db, { message, session: hostileX, ordinal: 0, call, data: subagentData(call, hostileChild) })
        const before = snapshot(db)
        expect(readBatch(reading(db), hostileX, [key(message, call), key(message, "c%"), key("m%", call)])).toEqual(OK(hostileChild, null, null))
        expect(snapshot(db)).toBe(before)
      })

      const units = (n: number) => "ses_" + "y".repeat(n - 4)
      const idCases: [string, string, boolean][] = [
        ["1 code unit", "a", true], ["200 code units (the maximum)", units(200), true], ["201 code units", units(201), false], ["a much longer ID", units(5000), false],
        ["100 astral characters (200 UTF-16 units)", "😀".repeat(100), true], ["101 astral characters (202 UTF-16 units)", "😀".repeat(101), false],
        ["an embedded NUL", "ses_a\u0000b", false], ["a trailing NUL", "ses_a\u0000", false], ["a leading NUL", "\u0000ses_a", false], ["the empty string", "", false],
      ]
      test("AMB-4/D12: a returned ID outside 1-200 UTF-16 units or holding U+0000 leaves exactly that call unbound; it is never dispatch-result and never truncated", () => {
        const db = make(); seedFamily(db); seedControl(db)
        idCases.forEach(([, id], n) => { seedSession(db, { id, parent: X }); seedPart(db, { message: "m_len", session: X, ordinal: n, call: `c${n}`, data: subagentData(`c${n}`, id) }) })
        expect(readBatch(reading(db), X, [CONTROL, ...idCases.map((_, n) => key("m_len", `c${n}`))])).toEqual(OK(C1, ...idCases.map(([, id, usable]) => (usable ? id : null))))
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("R1-R3 schema guard (D11)", () => {
      test("the verbatim host DDL (lower-case text/integer) passes, and the three guards run once each, in order, before R4", () => {
        const { sqls, hooks } = prepared()
        const db = make(); seedFamily(db); seedControl(db)
        expect(readBatch(reading(db), X, [CONTROL], hooks)).toEqual(OK(C1))
        expect(sqls).toEqual(ALL)
      })

      const swapped = edit(partTable, "          `type` text NOT NULL,\n          `call_id` text,\n", "          `call_id` text,\n          `type` text NOT NULL,\n")
      const drifts: [string, DdlOptions, number][] = [ // [name, options, how many statements are prepared before the refusal: R1 = 1, R2 = 2, R3 = 3]
        ["data declared blob", withParts(edit(partTable, "`data` text NOT NULL", "`data` blob NOT NULL")), 1],
        ["data declared with a custom type name", withParts(edit(partTable, "`data` text NOT NULL", "`data` json NOT NULL")), 1],
        ["ordinal declared text", withParts(edit(partTable, "`ordinal` integer NOT NULL", "`ordinal` text NOT NULL")), 1],
        ["call_id column missing", withParts(edit(partTable, "          `call_id` text,\n", "")), 1],
        ["an extra column", withParts(edit(partTable, "          `data` text NOT NULL,\n", "          `data` text NOT NULL,\n          `extra` text,\n")), 1],
        ["type and call_id swapped", withParts(swapped), 1],
        ["primary key is message_id only", withParts(edit(partTable, "PRIMARY KEY(`message_id`, `ordinal`)", "PRIMARY KEY(`message_id`)")), 1],
        ["index missing", withParts(partTable, null), 2],
        ["index columns reordered", withParts(partTable, edit(partIndex, "(`session_id`,`message_id`,`ordinal`)", "(`message_id`,`session_id`,`ordinal`)")), 2],
        ["index has a fourth column", withParts(partTable, edit(partIndex, "`ordinal`)", "`ordinal`,`call_id`)")), 2],
        ["index has two columns", withParts(partTable, edit(partIndex, ",`ordinal`)", ")")), 2],
        ["session_v2.parent_id declared integer", { sessionColumns: SESSION_V2_COLUMNS.map(c => c.replace("`parent_id` text", "`parent_id` integer")) }, 3],
        ["session_v2.fork_session_id missing", { sessionColumns: SESSION_V2_COLUMNS.filter(c => !c.startsWith("`fork_session_id`")) }, 3],
        ["session_v2 has neither family column", { sessionColumns: SESSION_V2_COLUMNS.filter(c => !c.startsWith("`parent_id`") && !c.startsWith("`fork_session_id`")) }, 3],
      ]
      for (const [name, options, count] of drifts) {
        test(`drift: ${name} -> dispatch-schema after ${count} statement(s); R4 is never prepared, so no part row is read; the same data under the verbatim DDL binds`, () => {
          const positive = make(); seedFamily(positive); seedControl(positive)
          expect(readBatch(reading(positive), X, [CONTROL])).toEqual(OK(C1))
          const db = make(options)
          const { sqls, hooks } = prepared()
          expect(readBatch(db, X, [CONTROL], hooks)).toEqual(BROKEN("dispatch-schema"))
          expect(sqls).toEqual(ALL.slice(0, count))
          expect(sqls).not.toContain(DISPATCH_SQL.lookup)
        })
      }

      test("the engine's rows must be exactly B3's, in order, by position: reordered, missing, extra, retyped and named-object rows are all dispatch-schema", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const guard = (sql: string, change: (rows: unknown[][]) => unknown[][]) => readBatch(reading(db), X, [CONTROL], { rows: (s, rows) => (s === sql ? change(rows) : rows) })
        expect(guard(DISPATCH_SQL.sessionColumns, rows => [...rows].reverse())).toEqual(BROKEN("dispatch-schema")) // R3 not in ORDER BY name order (AMB-4)
        expect(guard(DISPATCH_SQL.partColumns, rows => rows.slice(1))).toEqual(BROKEN("dispatch-schema"))
        expect(guard(DISPATCH_SQL.partColumns, rows => [...rows, ["extra", "TEXT", 0]])).toEqual(BROKEN("dispatch-schema"))
        expect(guard(DISPATCH_SQL.partColumns, rows => rows.map(([name, type, pk], n) => (n === 7 ? [name, "text", pk] : [name, type, pk])))).toEqual(BROKEN("dispatch-schema")) // exact, not case-folded
        expect(guard(DISPATCH_SQL.partColumns, rows => rows.map(([name, type, pk], n) => (n === 0 ? [name, type, "1"] : [name, type, pk])))).toEqual(BROKEN("dispatch-schema"))
        expect(guard(DISPATCH_SQL.partIndex, rows => rows.map(([seqno, name]) => [String(seqno), name]))).toEqual(BROKEN("dispatch-schema"))
        expect(guard(DISPATCH_SQL.partIndex, rows => rows.map(([seqno, name]) => ({ seqno, name }) as unknown as unknown[]))).toEqual(BROKEN("dispatch-schema"))
        for (const sql of [DISPATCH_SQL.partColumns, DISPATCH_SQL.partIndex, DISPATCH_SQL.sessionColumns]) {
          expect(guard(sql, rows => rows.map(row => [...row, "extra"]))).toEqual(BROKEN("dispatch-schema")) // a wider row is not the spec's row
          expect(guard(sql, rows => rows.map(row => row.slice(0, -1)))).toEqual(BROKEN("dispatch-schema")) // nor a narrower one
        }
        expect(guard(DISPATCH_SQL.sessionColumns, () => [])).toEqual(BROKEN("dispatch-schema"))
        expect(guard(DISPATCH_SQL.sessionColumns, () => null as unknown as unknown[][])).toEqual(BROKEN("dispatch-schema"))
        expect(readBatch(db, X, [CONTROL])).toEqual(OK(C1)) // the control: untouched rows pass
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("R4 result acceptance (B4): batch level is dispatch-result, per call is only that call", () => {
      const tamper = (db: Database, keys: readonly Key[], change: (rows: unknown[][]) => unknown[][]) => readBatch(db, X, keys, { rows: (sql, rows) => (sql === DISPATCH_SQL.lookup ? change(rows) : rows) })
      const rowsOf = (...r: [unknown, unknown, unknown][]) => r.map(row => [...row])
      test("each structural violation is dispatch-result and non-latching, whatever else the batch held", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const keys = [CONTROL, key("m_ctl", "call_ctl")]
        const violations: [string, (rows: unknown[][]) => unknown[][]][] = [
          ["a missing i", rows => [[undefined, ...rows[0]!.slice(1)], rows[1]!]], ["a repeated i", () => rowsOf([0, 1, C1], [0, 1, C1])], ["rows out of order", () => rowsOf([1, 1, C1], [0, 1, C1])],
          ["a non-integer part_rows", () => rowsOf([0, 1.5, C1], [1, 1, C1])], ["a negative part_rows", () => rowsOf([0, -1, null], [1, 1, C1])], ["a string part_rows", () => rowsOf([0, "1", C1], [1, 1, C1])],
          ["a bigint part_rows", () => rowsOf([0, 1n, C1], [1, 1, C1])], ["a numeric recipient", () => rowsOf([0, 1, 7], [1, 1, C1])], ["a recipient with part_rows 2", () => rowsOf([0, 2, C1], [1, 1, C1])],
          ["a recipient with part_rows 0", () => rowsOf([0, 0, C1], [1, 1, C1])], ["a missing row", rows => [rows[0]!]], ["an extra row", rows => [...rows, [2, 0, null]]], ["a 2-cell row", () => rowsOf([0, 1, C1], [1, 1, C1]).map(r => r.slice(0, 2))],
          ["a 4-cell row", () => rowsOf([0, 1, C1], [1, 1, C1]).map(r => [...r, "x"])], ["a named-object row", () => [{ i: 0, part_rows: 1, recipient: C1 }, { i: 1, part_rows: 1, recipient: C1 }] as unknown as unknown[][]],
          ["not an array", () => undefined as unknown as unknown[][]],
        ]
        for (const [name, change] of violations) expect([name, tamper(reading(db), keys, change)]).toEqual([name, BROKEN("dispatch-result")])
        expect(tamper(db, keys, rows => rows)).toEqual(OK(C1, C1)) // the untouched rows pass
      })

      test("per call: an unusable non-null recipient unbinds that call only, even beside a violation-free batch; null stays null", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const keys = [CONTROL, key("a", "a"), key("b", "b"), key("c", "c"), key("d", "d"), key("e", "e")]
        const over = "x".repeat(201)
        expect(tamper(reading(db), keys, () => rowsOf([0, 1, C1], [1, 1, over], [2, 1, "a\u0000b"], [3, 1, ""], [4, 0, null], [5, 1, "x".repeat(200)])))
          .toEqual(OK(C1, null, null, null, null, "x".repeat(200)))
      })

      test("the engine's own rows, untampered, never violate the contract on any data in this file's corpora (a control for the tampering tests)", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_dup", session: X, ordinal: 0, call: "call_dup", data: "{oops" })
        seedPart(db, { message: "m_dup", session: X, ordinal: 1, call: "call_dup", data: "{oops" })
        expect(readBatch(reading(db), X, [CONTROL, key("m_dup", "call_dup"), key("zz", "zz")])).toEqual(OK(C1, null, null))
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("failures: fixed codes, non-latching except a finalize throw, nothing echoed (D12, B5)", () => {
      const CANARY = "CANARY_SQLITE_TEXT_/home/secret/ses_X_msg_9f3a"
      for (const [name, sql] of [["R1", DISPATCH_SQL.partColumns], ["R2", DISPATCH_SQL.partIndex], ["R3", DISPATCH_SQL.sessionColumns], ["R4", DISPATCH_SQL.lookup]] as const) {
        test(`an engine or source fault on ${name} is dispatch-error, no latch, and its message text is never read into the result`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          const result = readBatch(reading(db), X, [CONTROL], { failValues: s => (s === sql ? Object.assign(new Error(CANARY), { code: "SQLITE_IOERR", errno: 10 }) : undefined) })
          expect(result).toEqual(BROKEN("dispatch-error"))
          expect(JSON.stringify(result)).not.toContain("CANARY")
        })
        test(`a prepare failure on ${name} is dispatch-error, no latch`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          const result = readBatch(reading(db), X, [CONTROL], { prepared: s => { if (s === sql) throw new Error(CANARY) } })
          expect(result).toEqual(BROKEN("dispatch-error"))
        })
        test(`a finalize throw on ${name} latches (lifecycle-failure), releases no rows, and nothing more is prepared after it; the statement itself was still finalized`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          const { sqls, hooks } = prepared()
          const result = readBatch(reading(db), X, [CONTROL], { ...hooks, failFinalize: s => (s === sql ? new Error(CANARY) : undefined) })
          expect(result).toEqual(BROKEN("lifecycle-failure", true))
          expect(sqls).toEqual(ALL.slice(0, ALL.indexOf(sql) + 1))
          expect(JSON.stringify(result)).not.toMatch(/CANARY|ses_|call_/)
        })
      }

      test("a finding that latches is never lost to one that does not: finalize throw plus a fault, a schema drift or a structural violation is still lifecycle-failure", () => {
        const db = make(); seedFamily(db); seedControl(db)
        expect(readBatch(reading(db), X, [CONTROL], { failValues: s => (s === DISPATCH_SQL.lookup ? new Error("x") : undefined), failFinalize: s => (s === DISPATCH_SQL.lookup ? new Error("y") : undefined) })).toEqual(BROKEN("lifecycle-failure", true))
        expect(readBatch(db, X, [CONTROL], { rows: (s, rows) => (s === DISPATCH_SQL.lookup ? [] : rows), failFinalize: s => (s === DISPATCH_SQL.lookup ? new Error("y") : undefined) })).toEqual(BROKEN("lifecycle-failure", true))
        const drifted = make({ sessionColumns: SESSION_V2_COLUMNS.filter(c => !c.startsWith("`fork_session_id`")) })
        expect(readBatch(drifted, X, [CONTROL], { failFinalize: s => (s === DISPATCH_SQL.sessionColumns ? new Error("y") : undefined) })).toEqual(BROKEN("lifecycle-failure", true))
      })

      test("a real engine error with no injection (a closed database) is dispatch-error, and a failed batch does not poison the next one on a healthy connection", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const dead = createFixture({ profile: variant.profile }); dead.close()
        expect(readBatch(dead, X, [CONTROL])).toEqual(BROKEN("dispatch-error"))
        expect(readBatch(reading(db), X, [CONTROL], { failValues: s => (s === DISPATCH_SQL.lookup ? new Error("x") : undefined) })).toEqual(BROKEN("dispatch-error"))
        expect(readBatch(db, X, [CONTROL])).toEqual(OK(C1)) // non-latching: the component keeps no state
      })

      test("D7/OC-003 canaries: prompt, result, error and slug text inside parts is never read, returned or reachable from the raw R4 rows", () => {
        const canaries = ["CANARY_PROMPT_7f3a", "CANARY_RESULT_91bc", "CANARY_ERROR_22de", "CANARY_NATIVE_8e44", "CANARY_SLUG_0b97"]
        const db = make(); seedFamily(db)
        seedSession(db, { id: "ses_CANARY_CHILD", parent: X, slug: canaries[4]!, title: "CANARY_TITLE" })
        const data = subagentData("call_c", "ses_CANARY_CHILD", "completed", { top: { input: { prompt: canaries[0] }, output: canaries[1], error: canaries[2], native: canaries[3] }, state: { input: canaries[0], output: canaries[1], error: canaries[2] }, metadata: { prompt: canaries[0] } })
        seedPart(db, { message: "m_c", session: X, ordinal: 0, call: "call_c", data })
        const raw: unknown[][][] = []
        const result = readBatch(reading(db), X, [key("m_c", "call_c")], { rows: (sql, rows) => { raw.push(rows); return rows } })
        expect(result).toEqual(OK("ses_CANARY_CHILD"))
        const everything = JSON.stringify([result, raw.slice(-1)]).replaceAll("ses_CANARY_CHILD", "")
        for (const canary of canaries) expect(everything).not.toContain(canary)
        expect(raw.at(-1)).toEqual([[0, 1, "ses_CANARY_CHILD"]])
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("raw U+0000 in stored TEXT and in a returned ID (amendment 2; concern a413586d; D6)", () => {
      const valid = (call: string, to = C1) => JSON.stringify(subagentData(call, to))
      const nulCases: [string, (call: string) => string][] = [
        ["(a) a complete valid report, then a raw U+0000 and junk", call => valid(call) + "\u0000junk"],
        ["(a') a complete valid report, then only a raw U+0000", call => valid(call) + "\u0000"],
        ["(b) a valid report whose $.id value holds a raw U+0000 byte", call => valid(call).replace(`"id":"${call}"`, `"id":"${call}\u0000x"`)],
        ["(c) a raw U+0000 as the first byte", call => "\u0000" + valid(call)],
        ["a raw U+0000 inside the sessionID value", call => valid(call).replace(`"${C1}"`, `"${C1}\u0000x"`)],
        ["a raw U+0000 in the middle of the report", call => valid(call).replace('"name":"subagent"', '"name":"subagent"\u0000')],
      ]
      for (const [name, text] of nulCases) {
        test(`${name}: [control, bad] gives [C1, null] with no error, raw part_rows 1 (the reviewer's false match [C1, C1] is gone)`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          seedPart(db, { message: "m_nul", session: X, ordinal: 0, call: "call_nul", data: text("call_nul") })
          reading(db)
          expect(readBatch(db, X, [CONTROL, key("m_nul", "call_nul")])).toEqual(OK(C1, null))
          expect(readBatch(db, X, [key("m_nul", "call_nul"), CONTROL])).toEqual(OK(null, C1))
          expect(lookup(db, X, [CONTROL, key("m_nul", "call_nul")])).toEqual([{ i: 0, part_rows: 1, recipient: C1 }, { i: 1, part_rows: 1, recipient: null }])
        })
      }

      test("PRECONDITIONS of (a), asserted on the stored value: length(data) < length(CAST(data AS BLOB)) and json_valid(data, 1) = 1, so json_valid alone cannot see the NUL; the pre-amendment shape of R4 would have bound it", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_nul", session: X, ordinal: 0, call: "call_nul", data: valid("call_nul") + "\u0000junk" })
        const stored = db.query("SELECT length(data) AS chars, length(CAST(data AS BLOB)) AS bytes, json_valid(data, 1) AS strict, typeof(data) AS kind FROM session_part WHERE call_id = 'call_nul'").get() as { chars: number; bytes: number; strict: number; kind: string }
        expect(stored.kind).toBe("text")
        expect(stored.chars).toBeLessThan(stored.bytes)
        expect(stored.strict).toBe(1)
        // The discriminating regression: R4 without the byte guard (the text of 9fc39336 / 6269c6e) really does bind this part. Test-side text only; never run by production code.
        const withoutGuard = DISPATCH_SQL.lookup.replace("CASE WHEN instr(CAST(q.data AS BLOB), x'00') = 0 THEN", "CASE WHEN 1 = 1 THEN")
        expect(withoutGuard).not.toBe(DISPATCH_SQL.lookup)
        expect(lookup(reading(db), X, [CONTROL, key("m_nul", "call_nul")], withoutGuard).map(r => r.recipient)).toEqual([C1, C1])
        expect(lookup(db, X, [CONTROL, key("m_nul", "call_nul")]).map(r => r.recipient)).toEqual([C1, null])
      })

      test("the guard is on the stored bytes, not the text: a NUL-free report with raw non-ASCII bytes still binds, and an escaped \\u0000 elsewhere in the value does not trip it", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_ok", session: X, ordinal: 0, call: "call_ok", data: JSON.stringify({ ...subagentData("call_ok", C1), note: "café \u{1F600}" }) })
        seedPart(db, { message: "m_ok", session: X, ordinal: 1, call: "call_esc", data: valid("call_esc").replace('"type":"tool"', '"type":"tool","note":"a\\u0000b"') })
        expect(valid("call_esc")).not.toBe(valid("call_esc").replace('"type":"tool"', '"type":"tool","note":"a\\u0000b"'))
        expect(readBatch(reading(db), X, [CONTROL, key("m_ok", "call_ok"), key("m_ok", "call_esc")])).toEqual(OK(C1, C1, C1))
      })

      test("ESCAPED \\u0000 (the separate case): an $.id of \"c\\u0000\" and a sessionID of \"ses_C1\\u0000x\" are unbound, with a hostile session_v2 row of that ID under X present, and the control still binds", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedSession(db, { id: "ses_C1\u0000x", parent: X }) // the hostile ID that the escaped sessionID names
        seedPart(db, { message: "m_esc", session: X, ordinal: 0, call: "c", data: '{"id":"c\\u0000","name":"subagent","state":{"status":"completed","metadata":{"sessionID":"ses_C1"}}}' })
        seedPart(db, { message: "m_esc", session: X, ordinal: 1, call: "c2", data: '{"id":"c2","name":"subagent","state":{"status":"completed","metadata":{"sessionID":"ses_C1\\u0000x"}}}' })
        reading(db)
        expect(readBatch(db, X, [CONTROL, key("m_esc", "c"), key("m_esc", "c2")])).toEqual(OK(C1, null, null))
        // Raw: the escaped id never equals the key; the NUL-bearing child never leaves the engine (the recipient guard), though its part was counted.
        expect(lookup(db, X, [CONTROL, key("m_esc", "c"), key("m_esc", "c2")])).toEqual([{ i: 0, part_rows: 1, recipient: C1 }, { i: 1, part_rows: 1, recipient: null }, { i: 2, part_rows: 1, recipient: null }])
      })

      test("RECIPIENT GUARD: a child of X whose ID holds a raw U+0000, named by an otherwise valid part, is NULL in the engine; the control in the same batch binds", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const hostile = "ses_C1\u0000tail"
        seedSession(db, { id: hostile, parent: X })
        seedPart(db, { message: "m_h", session: X, ordinal: 0, call: "call_h", data: subagentData("call_h", hostile) })
        reading(db)
        expect(lookup(db, X, [CONTROL, key("m_h", "call_h")])).toEqual([{ i: 0, part_rows: 1, recipient: C1 }, { i: 1, part_rows: 1, recipient: null }])
        const withoutGuard = DISPATCH_SQL.lookup.replace("\n     AND instr(CAST(s.id AS BLOB), x'00') = 0) AS recipient", ") AS recipient")
        expect(withoutGuard).not.toBe(DISPATCH_SQL.lookup)
        expect(lookup(db, X, [CONTROL, key("m_h", "call_h")], withoutGuard)[1]!.recipient).toBe(hostile) // the engine would have returned it: the guard is what stops it before the driver
        expect(readBatch(db, X, [CONTROL, key("m_h", "call_h")])).toEqual(OK(C1, null))
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("D26 exact text across the binding (amendment 1): inputs, X, and returned IDs, each beside exact controls", () => {
      test("the module's exact rule is the spec's: 1-200 well-formed UTF-16 units, no U+0000, no U+FFFD (agrees with isWellFormed on a corpus, via the binder)", () => {
        const corpus = ["", "a", "c_é", "\u{1F600}", "\ud800", "\udc00", "a\ud800", "\ud800a", "😀", "\ude00\ud83d", "�", "a�b", "\u0000", "a\u0000", "x".repeat(200), "x".repeat(201), "\u{1F600}".repeat(100), "\u{1F600}".repeat(100) + "\ud800", "\ud83d".repeat(2), "日本", "a​", "\u{10FFFF}"]
        let refusals = 0
        for (const text of corpus) {
          const probe = { prepare: () => { throw new Error("reached the engine") } }
          const refused = JSON.stringify(readReportedRecipients(probe, X, [{ messageID: text, callID: "c", status: "completed" }])) === JSON.stringify(REFUSED_INPUT)
          expect([JSON.stringify(text), refused]).toEqual([JSON.stringify(text), !exactOracle(text)])
          if (refused) refusals++
        }
        expect(refusals).toBeGreaterThan(8) // not vacuous
      })

      for (const [name, text] of BAD_TEXT) {
        test(`mixed controls: ${name} as a key (message or call) or as X, at the first, middle and last position of 50, refuses the whole batch before anything is prepared or bound`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          for (const position of [0, 24, 49]) {
            for (const field of ["messageID", "callID"] as const) {
              const candidates: DispatchCandidate[] = Array.from({ length: DISPATCH_BATCH_SIZE }, (_, n) => ({ messageID: "m_ctl", callID: "call_ctl", status: "completed", ...(n === position ? { [field]: text } : {}) }))
              const { sqls, hooks } = prepared(); let bound = 0
              expect(readReportedRecipients(snapshotOf(db, { ...hooks, bound: () => { bound++ } }), X, candidates)).toEqual(REFUSED_INPUT)
              expect([sqls, bound]).toEqual([[], 0])
            }
          }
          const { sqls, hooks } = prepared()
          expect(readReportedRecipients(snapshotOf(db, hooks), text, [{ messageID: "m_ctl", callID: "call_ctl", status: "completed" }])).toEqual(REFUSED_INPUT) // X
          expect(sqls).toEqual([])
          expect(readBatch(db, X, [CONTROL])).toEqual(OK(C1)) // the exact control, with nothing wrong with the connection, binds
        })
      }

      test("the original false match: a part stored with call_id 'c\\ufffd', and keys 'c\\ud800' / 'c\\udbff' / 'c\\ufffd': none reaches a statement; an exact control in the same call binds (the engine, given the key, DID bind it)", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_f", session: X, ordinal: 0, call: "c�", data: subagentData("c�", C1) })
        reading(db)
        // Characterization of the hazard, below the component: handing the key straight to R4 does bind through U+FFFD.
        expect(lookup(db, X, [key("m_f", "c\ud800"), key("m_f", "c\udbff")]).map(r => r.recipient)).toEqual([C1, C1])
        for (const text of ["c\ud800", "c\udbff", "c�"]) {
          const { sqls, hooks } = prepared()
          expect(readReportedRecipients(snapshotOf(db, hooks), X, [{ messageID: "m_ctl", callID: "call_ctl", status: "completed" }, { messageID: "m_f", callID: text, status: "completed" }])).toEqual(REFUSED_INPUT)
          expect(sqls).toEqual([])
        }
        expect(readBatch(db, X, [CONTROL])).toEqual(OK(C1))
      })

      test("a part whose data holds \"id\":\"c\\ud800\" as an ESCAPE, read with an exact key: unbound, no error, control binds", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_e", session: X, ordinal: 0, call: "c_x", data: '{"id":"c\\ud800","name":"subagent","state":{"status":"completed","metadata":{"sessionID":"ses_C1"}}}' })
        seedPart(db, { message: "m_e", session: X, ordinal: 1, call: "c_y", data: '{"id":"c_y","name":"subagent","state":{"status":"completed","metadata":{"sessionID":"ses_C1\\ud800"}}}' })
        expect(readBatch(reading(db), X, [CONTROL, key("m_e", "c_x"), key("m_e", "c_y")])).toEqual(OK(C1, null, null))
      })

      for (const [name, text] of EXACT_TEXT) {
        test(`exact non-ASCII round-trips and binds: ${name} as the call ID, the message ID, and the child ID`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          const child = "ses_" + Array.from(text).slice(0, 6).join("")
          expect(exactOracle(text) && exactOracle(child)).toBe(true)
          seedSession(db, { id: child, parent: X })
          seedPart(db, { message: text, session: X, ordinal: 0, call: text, data: subagentData(text, child) })
          expect(readBatch(reading(db), X, [CONTROL, key(text, text)])).toEqual(OK(C1, child))
        })
      }

      test("returned IDs, mixed with exact controls: only the inexact calls are unbound; U+FFFD, 201 units and a raw NUL, and (injected) lone surrogates, never become dispatch-result", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const children: [string, string, boolean][] = [
          ["accented", "ses_é", true], ["astral", "ses_\u{1F600}", true], ["U+FFFD stored as real text", "ses_�", false], ["201 units", "ses_" + "y".repeat(197), false],
          ["U+FFFD in the middle", "ses_a�b", false], ["CJK", "ses_日本", true],
        ]
        children.forEach(([, id], n) => { seedSession(db, { id, parent: X }); seedPart(db, { message: "m_r", session: X, ordinal: n, call: `r${n}`, data: subagentData(`r${n}`, id) }) })
        const keys = [CONTROL, ...children.map((_, n) => key("m_r", `r${n}`)), CONTROL]
        expect(readBatch(reading(db), X, keys)).toEqual(OK(C1, ...children.map(([, id, exact]) => (exact ? id : null)), C1))
        // Lone surrogates cannot be stored (the binding turns them into U+FFFD), so they are injected into the engine's own rows.
        const injected = readBatch(db, X, keys, { rows: (sql, rows) => (sql === DISPATCH_SQL.lookup ? rows.map((row, n) => (n === 1 ? [row[0], row[1], "ses_\ud800"] : n === 2 ? [row[0], row[1], "\udc00ses_"] : row)) : rows) })
        expect(injected).toEqual(OK(C1, null, null, ...children.slice(2).map(([, id, exact]) => (exact ? id : null)), C1))
      })

      test("an invalid-UTF-8 child ID (a fixture row written as a cast BLOB) named by an otherwise valid part decodes with U+FFFD: that call is unbound and the rest of the batch is bound, not dispatch-result", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const rawId = new Uint8Array([0x73, 0x65, 0x73, 0x5f, 0xff, 0xfe]) // "ses_" then bytes that are not UTF-8
        db.run("INSERT INTO session_v2 (id, slug, time_created, parent_id) VALUES (CAST(? AS TEXT), 'slug-bad', 1, ?)", [rawId, X])
        const json = new TextEncoder().encode('{"id":"call_u","name":"subagent","state":{"status":"completed","metadata":{"sessionID":"')
        const tail = new TextEncoder().encode('"}}}')
        const data = new Uint8Array([...json, ...rawId, ...tail])
        db.run("INSERT OR IGNORE INTO session_message (id, session_id, type, data) VALUES ('m_u', ?, 'synthetic', '{}')", [X])
        db.run("INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data) VALUES ('m_u', ?, 0, 'tool', 'call_u', 1, 1, CAST(? AS TEXT))", [X, data])
        reading(db)
        const raw = lookup(db, X, [CONTROL, key("m_u", "call_u")])
        const result = readBatch(db, X, [CONTROL, key("m_u", "call_u")])
        // Whether this engine's strict JSON accepts the invalid bytes decides what the raw rows show; the Loom result must be [C1, null] either way, and never a dispatch-result.
        expect(raw[0]).toEqual({ i: 0, part_rows: 1, recipient: C1 })
        expect(raw[1]!.recipient === null || raw[1]!.recipient.includes("�")).toBe(true)
        expect(result).toEqual(OK(C1, null))
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("dense comparison (amendment 2; concern 77fdb4c8; D11, D12): a hole is never a checked element", () => {
      const guardOf = (sql: string, change: (rows: unknown[][]) => unknown[]) => {
        const db = make(); seedFamily(db); seedControl(db)
        const { sqls, hooks } = prepared()
        const result = readBatch(reading(db), X, [CONTROL], { ...hooks, rows: (s, rows) => (s === sql ? (change(rows) as unknown[][]) : rows) })
        return { result, sqls }
      }
      const without = (rows: readonly unknown[], index: number) => { const copy = [...rows]; delete copy[index]; return copy } // same length, one own element fewer
      const guards: [string, string, number][] = [["R1", DISPATCH_SQL.partColumns, 1], ["R2", DISPATCH_SQL.partIndex, 2], ["R3", DISPATCH_SQL.sessionColumns, 3]]
      for (const [name, sql, count] of guards) {
        test(`${name}: a sparse row array (an index deleted, length kept; none left; one row with a hole; an extra row; a non-array row) is dispatch-schema, and R4 is never prepared`, () => {
          const cases: [string, (rows: unknown[][]) => unknown[]][] = [
            ["index 0 deleted", rows => without(rows, 0)], ["the last index deleted", rows => without(rows, rows.length - 1)], ["an empty array of the right length", rows => new Array(rows.length)],
            ["a hole in a row", rows => rows.map((row, n) => (n === 0 ? without(row, 0) : row))], ["a hole in the last cell of a row", rows => rows.map((row, n) => (n === 0 ? without(row, row.length - 1) : row))],
            ["a row of the right length with no cells", rows => rows.map((row, n) => (n === 0 ? new Array(row.length) : row))], ["an extra row", rows => [...rows, rows[0]!]], ["an extra cell", rows => rows.map((row, n) => (n === 0 ? [...row, 1] : row))],
            ["a string row", rows => rows.map((row, n) => (n === 0 ? "abcdef" : row))], ["a number row", rows => rows.map((row, n) => (n === 0 ? 7 : row))], ["a null row", rows => rows.map((row, n) => (n === 0 ? null : row))],
            ["an array-like object row", rows => rows.map((row, n) => (n === 0 ? { ...row, length: row.length } : row))],
          ]
          for (const [what, change] of cases) {
            const { result, sqls } = guardOf(sql, change)
            expect([what, result]).toEqual([what, BROKEN("dispatch-schema")])
            expect([what, sqls]).toEqual([what, ALL.slice(0, count)])
          }
        })
        test(`${name}: a hole filled from the prototype (Array.prototype[i] = the expected row) is still a hole: own elements only`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          const expected = DISPATCH_SCHEMA_ROWS[name === "R1" ? "partColumns" : name === "R2" ? "partIndex" : "sessionColumns"]
          const result = withPrototypeElement(1, [...expected[1]!], () => readBatch(reading(db), X, [CONTROL], { rows: (s, rows) => (s === sql ? (without(rows, 1) as unknown[][]) : rows) }))
          expect(result).toEqual(BROKEN("dispatch-schema"))
          expect(Object.hasOwn(Array.prototype, 1)).toBe(false) // the pollution was removed
        })
      }

      for (const [name, sql, count] of guards) {
        test(`${name}: a CELL that is a hole filled from the prototype (Array.prototype[0] = the expected cell) is still a hole`, () => {
          const db = make(); seedFamily(db); seedControl(db)
          const expected = DISPATCH_SCHEMA_ROWS[name === "R1" ? "partColumns" : name === "R2" ? "partIndex" : "sessionColumns"]
          const result = withPrototypeElement(0, expected[0]![0], () => readBatch(reading(db), X, [CONTROL], { rows: (s, rows) => (s === sql ? (rows.map((row, n) => (n === 0 ? without(row, 0) : row)) as unknown[][]) : rows) }))
          expect(result).toEqual(BROKEN("dispatch-schema"))
          expect(Object.hasOwn(Array.prototype, 0)).toBe(false)
        })
      }

      test("R4 (D12): a ROW that is a hole filled from the prototype (Array.prototype[1] = a valid row) is dispatch-result, not the prototype's row", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const keys = [CONTROL, key("m_ctl", "call_ctl"), CONTROL]
        const result = withPrototypeElement(1, [1, 1, C1], () => readBatch(reading(db), X, keys, { rows: (s, rows) => (s === DISPATCH_SQL.lookup ? (without(rows, 1) as unknown[][]) : rows) }))
        expect(result).toEqual(BROKEN("dispatch-result"))
        expect(Object.hasOwn(Array.prototype, 1)).toBe(false)
      })

      test("R4 (D12): a sparse row array, a hole in a row, a missing i/part_rows/recipient cell and a prototype-filled hole are dispatch-result; nothing binds; non-latching", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const keys = [CONTROL, key("m_ctl", "call_ctl"), CONTROL]
        const via = (change: (rows: unknown[][]) => unknown[]) => readBatch(reading(db), X, keys, { rows: (s, rows) => (s === DISPATCH_SQL.lookup ? (change(rows) as unknown[][]) : rows) })
        const cases: [string, (rows: unknown[][]) => unknown[]][] = [
          ["index 1 deleted", rows => without(rows, 1)], ["an empty array of the right length", rows => new Array(rows.length)], ["the last index deleted", rows => without(rows, 2)],
          ["a hole in the i cell", rows => rows.map((row, n) => (n === 1 ? without(row, 0) : row))], ["a hole in the part_rows cell", rows => rows.map((row, n) => (n === 1 ? without(row, 1) : row))],
          ["a hole in the recipient cell", rows => rows.map((row, n) => (n === 1 ? without(row, 2) : row))], ["a row with no cells", rows => rows.map((row, n) => (n === 1 ? new Array(3) : row))],
          ["an extra row", rows => [...rows, [3, 0, null]]], ["an extra cell", rows => rows.map((row, n) => (n === 1 ? [...row, "x"] : row))], ["a non-array row", rows => rows.map((row, n) => (n === 1 ? "012" : row))],
        ]
        for (const [what, change] of cases) expect([what, via(change)]).toEqual([what, BROKEN("dispatch-result")])
        // A recipient cell that is a hole would read as undefined; the prototype-filled variant would read as a valid child ID if the check were not own-element.
        const filled = withPrototypeElement(2, C1, () => via(rows => rows.map((row, n) => (n === 1 ? without(row, 2) : row))))
        expect(filled).toEqual(BROKEN("dispatch-result"))
        expect(via(rows => rows)).toEqual(OK(C1, C1, C1)) // the untouched rows pass
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("provisional results and the component boundary (amendment 2; D13). The reader's release after close is NOT here", () => {
      test("a success is marked provisional, and carries nothing else", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const result = readBatch(reading(db), X, [CONTROL])
        expect(result).toEqual({ ok: true, provisional: true, recipients: [C1] })
        expect(Object.keys(result)).toEqual(["ok", "provisional", "recipients"])
      })

      test("the component touches its snapshot only through `prepare` (four statements, in order); it cannot close, roll back or release, and finalizes every statement before it returns", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const touched: (string | symbol)[] = []
        const { sqls, hooks } = prepared()
        const watched = new Proxy(snapshotOf(db, hooks), { get: (target, property) => { touched.push(property); return Reflect.get(target, property) } })
        const result = readReportedRecipients(watched, X, [{ messageID: "m_ctl", callID: "call_ctl", status: "completed" }])
        expect(result).toEqual({ ok: true, provisional: true, recipients: [C1] })
        expect(sqls).toEqual(ALL)
        expect(touched).toEqual(["prepare", "prepare", "prepare", "prepare"])
        reading(db); db.close(true); open.splice(open.indexOf(db), 1) // close(true) throws when a statement is still unfinalized: none is
      })

      test("a finalize throw after accepted rows releases nothing: lifecycle-failure with latch true and no recipients, whichever statement it is on", () => {
        for (const sql of ALL) {
          const db = make(); seedFamily(db); seedControl(db)
          const result = readBatch(reading(db), X, [CONTROL], { failFinalize: s => (s === sql ? new Error("x") : undefined) })
          expect([sql === DISPATCH_SQL.lookup, result]).toEqual([sql === DISPATCH_SQL.lookup, BROKEN("lifecycle-failure", true)])
          expect("recipients" in result).toBe(false)
        }
      })
    })

    // -------------------------------------------------------------------------------------------------------------------------
    describe("effects and the differential oracle", () => {
      test("D18 effects: a mixed run writes nothing (schema and rows byte-identical, total_changes unchanged), under query_only and trusted_schema = 0, and every statement is finalized", () => {
        const db = make(); seedFamily(db); seedControl(db)
        seedPart(db, { message: "m_bad", session: X, ordinal: 0, call: "call_bad", data: "{oops" })
        reading(db)
        const before = snapshot(db), changes = totalChanges(db)
        for (let n = 0; n < 5; n++) {
          readBatch(db, X, [CONTROL, key("m_bad", "call_bad"), key("nope", "nope")])
          readBatch(db, X, [CONTROL], { rows: (sql, rows) => (sql === DISPATCH_SQL.lookup ? [] : rows) })
        }
        expect(snapshot(db)).toBe(before)
        expect(totalChanges(db)).toBe(changes) // and afterEach closes with close(true), which throws when a statement was left unfinalized
      })

      test("the search triggers on session_part exist in the fixture DDL and never fire during a lookup", () => {
        const db = make(); seedFamily(db); seedControl(db)
        const triggers = (db.query("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'session_part' ORDER BY name").all() as { name: string }[]).map(t => t.name)
        expect(triggers).toEqual(["session_search_part_delete", "session_search_part_insert", "session_search_part_update"])
        const documents = () => (db.query("SELECT count(*) AS n FROM session_search_document").get() as { n: number }).n
        const before = documents()
        readBatch(reading(db), X, [CONTROL])
        expect(documents()).toBe(before)
      })

      const TRIALS = 60
      test(`${TRIALS} seeded trials: the production result equals an independent strict-JSON oracle row for row, then the per-call ID rule; every outcome class occurs (a failure prints its seed)`, () => {
        const seen = { bound: 0, none: 0, many: 0, oneNull: 0 }
        const usable = (id: string | null) => (exactOracle(id) ? id : null)
        const CALLS = ["call_0", "call_1", "call_2", "call_3", "call_4", "call_5", "call_6", "call_7", "c_\u00e9", "c_\u{1F600}"]
        for (let trial = 0; trial < TRIALS; trial++) {
          const seed = 0x70a023 + trial
          const rng = prng(seed)
          const db = make(); seedFamily(db); seedSession(db, { id: "ses_" + "L".repeat(201), parent: X }); seedSession(db, { id: "ses_nul\u0000", parent: X })
          for (const id of ["ses_\u00e9", "ses_\u{1F600}", "ses_\ufffd"]) seedSession(db, { id, parent: X })
          const targets = [C1, C2, X, FAMILY.parent, FAMILY.sibling, FAMILY.grandchild, FAMILY.fork, FAMILY.forkChild, FAMILY.unrelated, "ses_MISSING", "ses_" + "L".repeat(201), "ses_nul\u0000", "ses_\u00e9", "ses_\u{1F600}", "ses_\ufffd"]
          const ordinals = new Map<string, number>(), made: Key[] = []
          for (let n = 0, count = 4 + rng.int(26); n < count; n++) {
            const message = `m${rng.int(3)}`, ordinal = ordinals.get(message) ?? 0
            ordinals.set(message, ordinal + 1)
            const call = rng.pick(CALLS), status = rng.pick(["completed", "error", "running"]), target = rng.pick(targets)
            const valid = subagentData(call, target, status)
            const data = ((): unknown => {
              switch (rng.int(15)) {
                case 0: return { id: call, name: "task", state: { status, metadata: { sessionID: target } } }
                case 1: return subagentData("someone_else", target, status)
                case 2: return subagentData(call, 123, status)
                case 3: return "{oops"
                case 4: return `{id:'${call}',name:'subagent',state:{status:'${status}',metadata:{sessionID:'${target}'}}}`
                case 5: return new Uint8Array([1, 2])
                case 6: return new Jsonb(JSON.stringify(valid))
                case 7: return JSON.stringify(valid, null, 2)
                case 8: return JSON.stringify(valid) + "\u0000junk" // a raw U+0000 after a complete report (concern a413586d)
                case 9: return "\u0000" + JSON.stringify(valid)
                case 10: return JSON.stringify(valid).replace('"name":"subagent"', '"name":"subagent"\u0000') // a raw U+0000 inside the report
                default: return valid
              }
            })()
            seedPart(db, { message, session: rng.int(10) < 8 ? X : FAMILY.sibling, ordinal, call, type: rng.int(10) === 0 ? "text" : "tool", data })
            made.push(key(message, call, rng.int(5) === 0 ? rng.pick(["completed", "error"]) : status === "running" ? "completed" : status))
          }
          const keys: Key[] = []
          for (let n = 0, count = 1 + rng.int(DISPATCH_BATCH_SIZE); n < count; n++) keys.push(rng.int(10) < 7 ? rng.pick(made) : key(`m${rng.int(4)}`, rng.pick([...CALLS, "call_8"]), rng.pick(["completed", "error"])))
          const oracle = referenceLookup(db, X, keys)
          try { expect(readBatch(reading(db), X, keys)).toEqual(OK(...oracle.map(row => usable(row.recipient)))) } catch (error) { throw new Error(`differential mismatch, seed ${seed} (trial ${trial}): ${String(error)}`) }
          for (const row of oracle) { if (row.recipient !== null) seen.bound++; else if (row.part_rows === 0) seen.none++; else if (row.part_rows > 1) seen.many++; else seen.oneNull++ }
          db.close(true); open.splice(open.indexOf(db), 1)
        }
        for (const [name, count] of Object.entries(seen)) expect([name, count > 20]).toEqual([name, true])
      })
    })
  })
}

describe("ARS-023 component: deferred obligations (not covered; never qualified by this file)", () => {
  test.todo("the real ADR-011 reader: the connection, query_only/busy_timeout/trusted_schema/BEGIN set before R1, per-snapshot ordering and yields, latch on finalize/rollback/close/host-lock rows, and the prepare site of the production reader", () => {})
  test.todo("D11 production half and D13: Bun-tracked statements reach zero before close on the REAL reader's connection; an injected close throw gives Catalog unavailable next", () => {})
  test.todo("D1, D2, D8 (hook-before/after rewrite), D10, D19-D25 integration: ADR-014 marks and recipientLifetime, ADR-013 E(X), handles, wire, the owner's exact-occurrence rule (B2) and B6 binding", () => {})
  test.todo("D9 at the wire after handle mapping, and D22 canary scan of the Store, logs, URLs, browser state and derived reports", () => {})
  test.todo("D14-D16a: chain modes F1-F8, final-only classification W1/W2, E1-E6 and Y1-Y7 (owner-side)", () => {})
  test.todo("stock proof S1-S6 and S-D cost on stock hosts (p99 25 ms per turn, host request latency, memory)", () => {})
})
