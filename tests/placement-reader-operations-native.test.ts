// The shared reader's three snapshot operations (`read`, `readLookup`, `readRecipients`) and the one statement path under them: what is allowed to reach SQLite for each, what may be bound,
// and what the source structurally guarantees. Always runs: no SQLite, no host, no file beyond the repository's own sources. The engine-backed behaviour is in
// `placement-lookup-fixture-native.test.ts` (F2), `ars023-dispatch-lifecycle-native.test.ts` (N_B) and `placement-reader-wal-fixture-native.test.ts` (ADR-011's own cases).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { DISPATCH_SQL } from "../src/dispatch-recipient-lookup.js"
import { CHILD_SQL, LOOKUP_SQL } from "../src/placement-lookup.js"
import { isMemorySql, isPlacementSql, isSnapshotBinding, PLACEMENT_SQL, placementRowsSql, SNAPSHOT_ALLOWLISTS } from "../src/placement-reader.js"

const root = new URL("..", import.meta.url).pathname
const source = (path: string) => readFileSync(root + path, "utf8")
/** The code only: block comments, line comments and trailing comments removed, so a word in a comment cannot satisfy or violate a structural check. */
const code = (path: string) => source(path).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "")

describe("what may be bound: a string, null or a safe integer, and nothing else", () => {
  test("accepted: text (empty included), null, and every safe integer the lookups can bind", () => {
    for (const value of ["", "ses_a", "x') OR 1=1 --", "a\u0000b", null, 0, 1, -1, 1_700_000_000_000, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]) expect(isSnapshotBinding(value), String(value)).toBe(true)
  })

  test("rejected: NaN, the infinities, a fraction, 2^53, a bigint, a boolean, undefined, an object, an array, a typed array (a blob), a symbol and a function", () => {
    const rejected: [string, unknown][] = [
      ["NaN", Number.NaN], ["Infinity", Number.POSITIVE_INFINITY], ["-Infinity", Number.NEGATIVE_INFINITY], ["1.5", 1.5], ["-0.5", -0.5], ["2^53", Number.MAX_SAFE_INTEGER + 1], ["-2^53", Number.MIN_SAFE_INTEGER - 1],
      ["bigint 5n", 5n], ["true", true], ["false", false], ["undefined", undefined], ["an object", {}], ["an array", ["a"]], ["Uint8Array", new Uint8Array(1)], ["a Date", new Date(0)],
      ["a symbol", Symbol("x")], ["a function", () => 1], ["a boxed number", Object(5)], ["a boxed string", Object("a")],
    ]
    for (const [name, value] of rejected) expect(isSnapshotBinding(value), name).toBe(false)
  })

  test("the reader applies the check at its one prepare, BEFORE the engine sees any parameter, and states no value in the refusal", () => {
    const reader = code("src/placement-reader.ts")
    expect(reader.match(/=\s*db\.prepare\(sql\)/g)).toHaveLength(1) // one prepare site for every statement of every operation
    const values = reader.slice(reader.indexOf("values: (...params) =>"))
    const guard = values.indexOf("isSnapshotBinding"), engine = values.indexOf("statement.values(")
    expect(guard).toBeGreaterThan(-1)
    expect(guard).toBeLessThan(engine)
    expect(values.slice(guard, engine)).toMatch(/throw new TypeError\("a bound value is outside the contract"\)/) // fixed text; never the value
  })
})

describe("the closed statement list of each operation", () => {
  const ENGINE = PLACEMENT_SQL.engineVersion
  /** The file connection's section 4 statements and the 50 row arities: NOT the engine-version query, which belongs to the :memory: connection alone (ADR-011 2b1d7dc section 8). */
  const placement = [...Object.values(PLACEMENT_SQL).filter(sql => sql !== ENGINE), ...Array.from({ length: 50 }, (_, index) => placementRowsSql(index + 1))]
  const dispatch = Object.values(DISPATCH_SQL)
  const neither = ["", "SELECT 1", "SELECT slug FROM session_v2", `${LOOKUP_SQL};`, `${CHILD_SQL} `, LOOKUP_SQL.toLowerCase(), "INSERT INTO session_v2 (id) VALUES ('x')", "PRAGMA wal_checkpoint", "ATTACH DATABASE 'x' AS y", placementRowsSql(51)]

  test("memory: `SELECT sqlite_version()` and nothing else; every file statement, F2 statement and dispatch statement is refused on it (ADR-011 section 8, one direction)", () => {
    const allowed = SNAPSHOT_ALLOWLISTS.memory
    expect(allowed(ENGINE)).toBe(true)
    for (const sql of [...placement, LOOKUP_SQL, CHILD_SQL, ...dispatch, ...neither]) expect(allowed(sql), sql).toBe(false)
    expect(allowed).toBe(isMemorySql)
  })

  test("the engine-version query is on NO file-connection list (the other direction): not placement, not lookup of either kind, not recipients", () => {
    expect(SNAPSHOT_ALLOWLISTS.placement(ENGINE)).toBe(false)
    expect(SNAPSHOT_ALLOWLISTS.lookup("ordinary")(ENGINE)).toBe(false)
    expect(SNAPSHOT_ALLOWLISTS.lookup("reported-child")(ENGINE)).toBe(false)
    expect(SNAPSHOT_ALLOWLISTS.recipients(ENGINE)).toBe(false)
    expect(isPlacementSql(ENGINE)).toBe(false)
    // and no statement is on a file list and the memory list at once
    for (const sql of [ENGINE, ...placement, LOOKUP_SQL, CHILD_SQL, ...dispatch]) {
      const file = [SNAPSHOT_ALLOWLISTS.placement(sql), SNAPSHOT_ALLOWLISTS.lookup("ordinary")(sql), SNAPSHOT_ALLOWLISTS.lookup("reported-child")(sql), SNAPSHOT_ALLOWLISTS.recipients(sql)].some(Boolean)
      expect(file && SNAPSHOT_ALLOWLISTS.memory(sql), sql).toBe(false)
    }
  })

  test("placement: ADR-011's statements and the 50 placement-rows arities, and no F2 or dispatch statement", () => {
    const allowed = SNAPSHOT_ALLOWLISTS.placement
    for (const sql of placement) expect(allowed(sql), sql).toBe(true)
    for (const sql of [ENGINE, LOOKUP_SQL, CHILD_SQL, ...dispatch, ...neither]) expect(allowed(sql), sql).toBe(false)
    expect(allowed).toBe(isPlacementSql) // the plain read is exactly the statement list ADR-011 pinned
  })

  test("lookup: the placement list plus EXACTLY ONE F2 statement, chosen by request kind: the ordinary statement is not a way to read a reported child, nor the guarded one to read ordinary Sessions", () => {
    const ordinary = SNAPSHOT_ALLOWLISTS.lookup("ordinary"), child = SNAPSHOT_ALLOWLISTS.lookup("reported-child")
    for (const sql of placement) { expect(ordinary(sql), sql).toBe(true); expect(child(sql), sql).toBe(true) }
    expect([ordinary(LOOKUP_SQL), ordinary(CHILD_SQL)]).toEqual([true, false])
    expect([child(LOOKUP_SQL), child(CHILD_SQL)]).toEqual([false, true])
    for (const sql of [ENGINE, ...dispatch, ...neither]) { expect(ordinary(sql), sql).toBe(false); expect(child(sql), sql).toBe(false) }
  })

  test("recipients: ADR-011's statements WITHOUT the placement-rows statement, plus R1-R4 and nothing else", () => {
    const allowed = SNAPSHOT_ALLOWLISTS.recipients
    for (const sql of placement) expect(allowed(sql), sql).toBe(sql.startsWith("SELECT id, project_id") ? false : true)
    for (const sql of dispatch) expect(allowed(sql), sql).toBe(true)
    for (const sql of [ENGINE, LOOKUP_SQL, CHILD_SQL, ...neither]) expect(allowed(sql), sql).toBe(false)
  })
})

describe("the module graph and the finalize latch, structurally", () => {
  const imports = (path: string) => [...code(path).matchAll(/^import .*?from "([^"]+)"/gm)].map(match => match[1]).sort()

  test("the pure admission imports nothing and does no I/O; the F2 unit imports only it and the ID validator; the consumer imports neither the lookup nor the dispatch component", () => {
    expect(imports("src/placement-admission.ts")).toEqual([])
    expect(code("src/placement-admission.ts")).not.toMatch(/\bimport\b|\bawait\b|\basync\b|console\.|process\.|Bun\.|node:|^(let|var|export let) /m)
    expect(imports("src/placement-lookup.ts")).toEqual(["./model.js", "./placement-admission.js"])
    expect(imports("src/dashboard-placement.ts")).toEqual(["./placement-admission.js", "./placement-reader.js", "./session-catalog.js"])
    expect(imports("src/dispatch-recipient-lookup.ts")).toEqual([]) // the reviewed component is self-contained
  })

  test("the reader is the only importer of the two lookups, and neither of them reaches back to it (no cycle)", () => {
    const files = [...new Bun.Glob("src/**/*.ts").scanSync(root), "server.ts"]
    const importing = (module: string) => files.filter(file => file !== `src/${module}.ts` && new RegExp(`from "\\./${module}\\.js"`).test(source(file))).sort()
    expect(importing("placement-lookup")).toEqual(["src/placement-reader.ts"])
    expect(importing("dispatch-recipient-lookup")).toEqual(["src/placement-reader.ts"])
    // The one admission predicate: the placement check, the lookup's in-snapshot decision and, after close, the Session roots source bridge (src/roots-source-bridge.ts) that judges the rows the reader returned.
    // The reader itself names only its scope type (`AdmissionScope`), so that `readLookup` takes the same scope its caller's after-close decision uses (R8).
    // The two Session owners are pure LIMIT consumers: each takes the snapshot size `SNAPSHOT_IDS` and nothing else, so a batch limit never needs a private lookup (or the reader) at runtime.
    // Cross-project history applies the same whole-database admission predicate before publishing or resolving an origin.
    expect(importing("placement-admission")).toEqual(["src/cross-project-history.ts", "src/dashboard-placement.ts", "src/placement-lookup.ts", "src/placement-reader.ts", "src/roots-source-bridge.ts", "src/session-statistics-owner.ts", "src/session-timeline-owner.ts"])
    for (const owner of ["src/session-statistics-owner.ts", "src/session-timeline-owner.ts"]) expect(code(owner).match(/^import .* from "\.\/placement-admission\.js"$/gm), owner).toEqual(['import { SNAPSHOT_IDS } from "./placement-admission.js"'])
    for (const module of ["placement-lookup", "dispatch-recipient-lookup", "placement-admission"]) expect(code(`src/${module}.ts`)).not.toMatch(/placement-reader|dashboard-placement/)
  })

  test("a finalize that throws marks the connection faulted BEFORE it rethrows, in the one tracked finalize every statement uses; the participant prepares nothing once faulted", () => {
    const reader = code("src/placement-reader.ts")
    expect(reader.match(/faulted = true; throw error/g)).toHaveLength(1)
    expect(reader).toMatch(/finalize: \(\) => \{\s*try \{ statement\.finalize\(\) \} catch \(error\) \{ faulted = true; throw error \}\s*\}/)
    // The one place a participant gets a statement from refuses once the connection is faulted; both of its entry points go through that check.
    expect(reader.match(/if \(faulted\) throw new Error\("a finalize failed: nothing more is prepared"\)/g)).toHaveLength(2)
    // The finalize failure is a latch condition by itself, also when it is the reason an optional operation stopped.
    expect(reader).toMatch(/LATCHING[^\n]*"lifecycle-failure"/)
  })

  test("release only after finalize, close and every post-close check: the lookup's settle and the recipients batch are read from a Taken that exists only for an available snapshot", () => {
    const reader = code("src/placement-reader.ts")
    const afterSnapshot = reader.slice(reader.indexOf("const snapshot = "))
    // `pending` leaves `snapshot` only on the available branch, after inspectAfter; every refusal returns without it.
    expect(afterSnapshot.indexOf("const after = inspectAfter(")).toBeLessThan(afterSnapshot.indexOf("pending: used.value.pending"))
    expect(afterSnapshot.match(/pending: used\.value\.pending/g)).toHaveLength(1)
    expect(afterSnapshot).toMatch(/if \(reason === undefined && used\.ok\) return \{ available: true,/)
    // `settle` is called from readLookup only on an available Taken, with the reader's own result.
    expect(reader).toMatch(/if \(!taken\.available\) return \{ placement: taken\.result, lookup: \{ available: false, reason: "placement-unavailable" \} \}/)
    expect(reader).toMatch(/taken\.pending\.settle\(taken\.result\)/)
  })
})
