// Reusable SYNTHETIC SQLite fixture for ARS-023 Part B: it runs the PRODUCTION statements R1-R4 (src/dispatch-recipient-lookup.ts) against the pinned engine.
//
// WHAT THIS IS: test code only. It builds throwaway in-memory databases from scratch and runs the production SQL text of ARS-023 B3/B4 (r7, 6269c6e)
// against the pinned engine. Nothing here is a production capability, a reader, a wiring point or a native-database access path; no OpenCode database,
// file or process is opened, copied or edited, and no live data or credential is involved.
//
// ONE SQL TEXT. At a74473d and 17d8efb this file kept its own transcription of R1-R4. The production module now owns the text, and this file imports
// it, so the fixture exercises the implementation that will ship and cannot drift from it. The text is pinned against the approved spec by
// tests/dispatch-recipient-lookup-native.test.ts. The test-side acceptance double of B4's result rule is gone for the same reason: the production
// function `readReportedRecipients` is exercised through `snapshotOf` instead.
//
// DDL PROVENANCE. `session_part` and its index are the two statements of migration 20261029002625_session_part, byte for byte, embedded from the
// published @opencode/core 2.5.1 and 2.6.1 builds (ars023-host-ddl.ts; identical in both). The three `session_part` search triggers and the
// search tables and view they reach are the host's own SQL text for the compact layout. `session_v2` and `session_message` are a RECONSTRUCTION of
// only the columns that R3, R4, the foreign keys and the triggers touch (the real tables are built by a chain of 75 migrations that is not
// reproduced); that part is not verbatim and is labelled so wherever it matters.
//
// WHAT THIS IS NOT (deliberately not modelled; each is an integration obligation of the real owner and reader):
//   - ADR-014 author marks, reported-child marks, `recipientLifetime`, sealed handles, ADR-013 E(X) membership, revalidation (B2), batching and
//     yields, latches (B5), the production reader and its prepare site, or any wire shape. The child test in R4 is only `parent_id = X AND fork_session_id IS NULL`.
//   - The message and session search triggers (R1-R4 reach none of them).
//   - Generation, placement or lifecycle guarantees of any kind.
import { Database } from "bun:sqlite"
import {
  DISPATCH_BATCH_SIZE, DISPATCH_SCHEMA_ROWS, DISPATCH_SQL, readReportedRecipients, type DispatchBatchResult, type DispatchCandidate, type DispatchSnapshot,
} from "../../src/dispatch-recipient-lookup.js"
import {
  SEARCH_DOCUMENT_TABLE, SEARCH_FTS_TABLE, SEARCH_SOURCE_VIEW, SESSION_PART_SEARCH_TRIGGERS, SESSION_PART_STATEMENTS,
} from "./ars023-host-ddl.js"

export const SPEC = Object.freeze({
  id: "ARS-023 r7",
  commit: "6269c6ec06614e22cc6d74af49140abc90b58168",
  base: "168b104d2ae716069cbcf61f6b7ac8a883184aaa",
})
/** ADR-011 fixture rules: evidence only on Bun 1.4.4 with sqlite_version() 3.53.4 on Linux. */
export const PIN = Object.freeze({ bun: "1.4.4", sqlite: "3.53.4" })
export const BATCH_SIZE = DISPATCH_BATCH_SIZE
export const REHEARSAL_ENV = "LOOM_ARS023_D_REHEARSAL"
export const REPORT_ENV = "LOOM_ARS023_D_REPORT"

export type Gate = Readonly<{ mode: "evidence" | "rehearsal" | "off"; bun: string; sqlite: string; why: string }>

/** Evidence on the pinned engine; a REHEARSAL (titles say NOT EVIDENCE) when the env var asks for it; otherwise the suites are skipped. */
export function evaluateGate(env: Readonly<Record<string, string | undefined>> = process.env): Gate {
  const probe = new Database(":memory:")
  let sqlite: string
  try { sqlite = (probe.query("SELECT sqlite_version() AS v").get() as { v: string }).v } finally { probe.close() }
  const bun = Bun.version
  if (process.platform === "linux" && bun === PIN.bun && sqlite === PIN.sqlite) return { mode: "evidence", bun, sqlite, why: "pinned engine" }
  const why = `engine is Bun ${bun} / SQLite ${sqlite} on ${process.platform}; the pin is Bun ${PIN.bun} / SQLite ${PIN.sqlite} on linux`
  return { mode: env[REHEARSAL_ENV] === "1" ? "rehearsal" : "off", bun, sqlite, why }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// R1-R4: the production statements and B3's expected rows (the same objects the production module compares against), re-exported under the fixture's names.

export const SCHEMA_GUARD_SQL = Object.freeze({
  /** R1 */ partColumns: DISPATCH_SQL.partColumns,
  /** R2 */ partIndex: DISPATCH_SQL.partIndex,
  /** R3 */ sessionColumns: DISPATCH_SQL.sessionColumns,
})
// The fixture reads rows by name (`.all()`); the production module compares positional rows (`.values()`). Same cells, two shapes.
export const R1_EXPECTED = Object.freeze(DISPATCH_SCHEMA_ROWS.partColumns.map(([name, type, pk]) => ({ name, type, pk })))
export const R2_EXPECTED = Object.freeze(DISPATCH_SCHEMA_ROWS.partIndex.map(([seqno, name]) => ({ seqno, name })))
/** In ORDER BY name order. */
export const R3_EXPECTED = Object.freeze(DISPATCH_SCHEMA_ROWS.sessionColumns.map(([name, type]) => ({ name, type })))
export const LOOKUP_SQL = DISPATCH_SQL.lookup

// ---------------------------------------------------------------------------------------------------------------------------------
// CONTAINMENT of the whole approved expression (ARS-023 B4: "every json_type and json_extract sits in the innermost CASE").
// Behaviour cannot show this: SQLite evaluates a conjunct moved into an outer CASE or AND just as safely on the pinned engine, so a hoist that is
// harmless today can become a batch-wide `malformed JSON` error on another engine. The shape of the text is therefore checked, exactly, here.

export type CasePart = string | CaseNode
export type CaseNode = Readonly<{ when: readonly CasePart[]; then: readonly CasePart[]; otherwise: readonly CasePart[] | null }>

/** Parses one `CASE WHEN .. THEN .. [ELSE ..] END` (nesting allowed, quoted strings opaque) into a tree whose leaf text has whitespace collapsed. Throws on anything else. */
export function parseCase(text: string): CaseNode {
  const tokens = [...text.matchAll(/'(?:[^']|'')*'|\b(?:CASE|WHEN|THEN|ELSE|END)\b|[\s\S]/g)].map(m => m[0])
  let at = 0
  const skipSpace = () => { while (at < tokens.length && /^\s$/.test(tokens[at]!)) at++ }
  const parse = (): CaseNode => {
    if (tokens[at++] !== "CASE") throw new Error("expected CASE")
    skipSpace()
    if (tokens[at++] !== "WHEN") throw new Error("expected WHEN after CASE (only searched CASE is approved)")
    const slots: { when: CasePart[]; then: CasePart[]; otherwise: CasePart[] | null } = { when: [], then: [], otherwise: null }
    let current: CasePart[] = slots.when
    let buffer = ""
    const flush = () => { const leaf = buffer.replace(/\s+/g, " ").trim(); if (leaf !== "") current.push(leaf); buffer = "" }
    for (;;) {
      const token = tokens[at]
      if (token === undefined) throw new Error("unterminated CASE")
      if (token === "CASE") { flush(); current.push(parse()); continue }
      at++
      if (token === "THEN") { flush(); current = slots.then; continue }
      if (token === "ELSE") { flush(); slots.otherwise = []; current = slots.otherwise; continue }
      if (token === "END") { flush(); return { when: slots.when, then: slots.then, otherwise: slots.otherwise } }
      if (token === "WHEN") throw new Error("a second WHEN: only one-branch CASE is approved")
      buffer += token
    }
  }
  skipSpace()
  const node = parse()
  skipSpace()
  if (at !== tokens.length) throw new Error("text after the CASE")
  return node
}

/** The scalar expression that reads `q.data`: from the first `CASE WHEN typeof(q.data)` to the `FROM session_part AS q` that follows it. */
export function reportedExpression(sql: string): { before: string; expression: string; after: string } {
  const start = sql.indexOf("CASE WHEN typeof(q.data)")
  const end = start < 0 ? -1 : sql.indexOf("FROM session_part AS q", start)
  if (start < 0 || end < 0) throw new Error("the reported-recipient expression was not found")
  return { before: sql.slice(0, start), expression: sql.slice(start, end), after: sql.slice(end) }
}

/**
 * B4's approved expression as a tree (amendment 2, 2b1d7dc): typeof guard -> raw-U+0000 byte guard on the BLOB cast -> strict json_valid guard -> seven typed
 * conditions and the one extraction, with no ELSE anywhere.
 */
export const APPROVED_REPORTED_CASE: CaseNode = {
  when: ["typeof(q.data) = 'text'"],
  then: [{
    when: ["instr(CAST(q.data AS BLOB), x'00') = 0"],
    then: [{
      when: ["json_valid(q.data, 1) = 1"],
      then: [{
        when: [[
          "json_type(q.data, '$.id') = 'text'", "json_extract(q.data, '$.id') = k.cid",
          "json_type(q.data, '$.name') = 'text'", "json_extract(q.data, '$.name') = 'subagent'",
          "json_type(q.data, '$.state.status') = 'text'", "json_extract(q.data, '$.state.status') = k.st",
          "json_type(q.data, '$.state.metadata.sessionID') = 'text'",
        ].join(" AND ")],
        then: ["json_extract(q.data, '$.state.metadata.sessionID')"],
        otherwise: null,
      }],
      otherwise: null,
    }],
    otherwise: null,
  }],
  otherwise: null,
}

export type Containment = Readonly<{ ok: boolean; problems: readonly string[] }>
/**
 * Whether `sql` reads `q.data` only through the approved expression: exactly that tree, and no `q.data`, `json_*`, `typeof` or `jsonb` anywhere else in the statement
 * (so no path read, extraction or validity test can sit in the outer CASEs, in `g`, in a join, or after the CASE).
 */
export function containment(sql: string): Containment {
  const problems: string[] = []
  try {
    const { before, expression, after } = reportedExpression(sql)
    const tree = parseCase(expression)
    if (JSON.stringify(tree) !== JSON.stringify(APPROVED_REPORTED_CASE)) problems.push(`the CASE tree differs from the approved one: ${JSON.stringify(tree)}`)
    for (const [where, text] of [["before the expression", before], ["after the expression", after]] as const) {
      const stray = text.match(/q\.data|\bjson\w*\(|\btypeof\(/gi)
      if (stray) problems.push(`${where}: ${[...new Set(stray)].join(", ")}`)
    }
    if ((expression.match(/q\.data/g) ?? []).length !== 11) problems.push("the expression does not read q.data exactly eleven times (typeof, the byte test, json_valid, seven conditions, one extraction)")
  } catch (error) { problems.push(String(error)) }
  return { ok: problems.length === 0, problems }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Host schema for the fixture

export type ProfileId = "2.5.1" | "2.6.1"
/** Both published profiles. Their `session_part` migration is byte-identical (see ars023-host-ddl.ts), so each profile's evidence is its own run of the same text. */
export const PROFILES: readonly ProfileId[] = ["2.5.1", "2.6.1"]
export const verbatimPartStatements = (_profile: ProfileId): readonly [string, string] => SESSION_PART_STATEMENTS

/** The evidence layout is the host's rowid table. WITHOUT ROWID is a rehearsal-only variant of the same statements (neither profile uses it). */
export type Layout = "rowid" | "without-rowid"

/** RECONSTRUCTED, not verbatim: only the columns R3, R4, the foreign keys and the search triggers touch. Lower-case types as drizzle emits them. */
export const SESSION_V2_COLUMNS: readonly string[] = [
  "`id` text PRIMARY KEY NOT NULL", "`slug` text NOT NULL", "`time_created` integer NOT NULL", "`title` text", "`parent_id` text", "`fork_session_id` text",
]
/** RECONSTRUCTED, not verbatim: the foreign-key target of session_part.message_id and the table the part triggers read. */
export const SESSION_MESSAGE_COLUMNS: readonly string[] = ["`id` text PRIMARY KEY NOT NULL", "`session_id` text NOT NULL", "`type` text NOT NULL", "`data` text NOT NULL"]

/** Replace `from` with `to` in a statement and fail loudly when nothing changed, so a drift case can never silently be the positive control. */
export function edit(statement: string, from: string, to: string): string {
  if (!statement.includes(from)) throw new Error(`drift pattern not found: ${JSON.stringify(from)}`)
  return statement.replace(from, to)
}
export function asWithoutRowid(statement: string): string {
  const changed = statement.replace(/\);\s*$/, ") WITHOUT ROWID;")
  if (changed === statement) throw new Error("not a CREATE TABLE statement ending in ');'")
  return changed
}

export type DdlOptions = Readonly<{
  profile?: ProfileId
  layout?: Layout
  /** Replaces the verbatim table and index statements (used to build drift cases from the verbatim text). */
  partStatements?: readonly string[]
  sessionColumns?: readonly string[]
  /** `false` omits the search tables, view and triggers. */
  searchObjects?: boolean
}>

export function ddl(options: DdlOptions = {}): string[] {
  const { profile = "2.5.1", layout = "rowid", sessionColumns = SESSION_V2_COLUMNS, searchObjects = true } = options
  const parts = [...(options.partStatements ?? verbatimPartStatements(profile))]
  if (layout === "without-rowid") parts[0] = asWithoutRowid(parts[0]!)
  const statements = [`CREATE TABLE \`session_v2\` (${sessionColumns.join(", ")})`, `CREATE TABLE \`session_message\` (${SESSION_MESSAGE_COLUMNS.join(", ")})`, ...parts]
  if (searchObjects) {
    statements.push(SEARCH_DOCUMENT_TABLE, SEARCH_FTS_TABLE, SEARCH_SOURCE_VIEW)
    for (const [name, body] of Object.entries(SESSION_PART_SEARCH_TRIGGERS)) statements.push(`CREATE TRIGGER ${name} ${body}`)
  }
  return statements
}

/** A throwaway in-memory database with H3's `foreign_keys = ON`. The caller owns `close()`. */
export function createFixture(options: DdlOptions = {}): Database {
  const db = new Database(":memory:")
  db.run("PRAGMA foreign_keys = ON")
  for (const statement of ddl(options)) db.run(statement)
  return db
}

/** The reader's connection posture (ADR-011 section 4): query-only, no busy wait, no trusted schema. Call after seeding. */
export function enterReaderMode(db: Database) {
  db.run("PRAGMA query_only = 1")
  db.run("PRAGMA busy_timeout = 0")
  db.run("PRAGMA trusted_schema = 0")
  const read = (name: string) => Object.values(db.query(`PRAGMA ${name}`).get() as Record<string, unknown>)[0]
  return { query_only: read("query_only"), busy_timeout: read("busy_timeout"), trusted_schema: read("trusted_schema"), foreign_keys: read("foreign_keys") }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Synthetic data

export type SessionSeed = Readonly<{ id: string; parent?: string | null; fork?: string | null; slug?: string; created?: number; title?: string | null }>
export function seedSession(db: Database, s: SessionSeed): void {
  db.run("INSERT INTO session_v2 (id, slug, time_created, title, parent_id, fork_session_id) VALUES (?, ?, ?, ?, ?, ?)", [s.id, s.slug ?? `slug-${s.id}`, s.created ?? 1, s.title ?? null, s.parent ?? null, s.fork ?? null])
}

/** Marks text that is stored through SQLite's own `jsonb()`, i.e. a valid JSONB BLOB. */
export class Jsonb { constructor(readonly text: string) {} }

/**
 * `data`: a string is stored as text, a Uint8Array as a BLOB, `Jsonb` as a valid JSONB BLOB, null as NULL, anything else as JSON text (the host stores the whole
 * part, H4). The part's message row (a `synthetic` message, which no search trigger reacts to) is created on first use because the host's foreign key needs it.
 */
export type PartSeed = Readonly<{ message: string; session: string; ordinal: number; call: string | null; type?: string; data: unknown }>
export function seedPart(db: Database, p: PartSeed): void {
  db.run("INSERT OR IGNORE INTO session_message (id, session_id, type, data) VALUES (?, ?, 'synthetic', '{}')", [p.message, p.session])
  const sql = (value: string) => `INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, 1, 1, ${value})`
  const head = [p.message, p.session, p.ordinal, p.type ?? "tool", p.call]
  if (p.data instanceof Jsonb) db.run(sql("jsonb(?)"), [...head, p.data.text])
  else db.run(sql("?"), [...head, p.data === null || typeof p.data === "string" || p.data instanceof Uint8Array ? p.data : JSON.stringify(p.data)] as (string | number | Uint8Array | null)[])
}

/** A persisted `subagent` tool part shaped as far as R4 reads it (`$.id`, `$.name`, `$.state.status`, `$.state.metadata.sessionID`). */
export function subagentData(call: string, sessionID: unknown, status: unknown = "completed", more: Readonly<{ top?: Record<string, unknown>; state?: Record<string, unknown>; metadata?: Record<string, unknown> }> = {}) {
  return { ...more.top, id: call, type: "tool", name: "subagent", state: { ...more.state, status, metadata: { ...more.metadata, sessionID } } }
}

/** One family around X, covering every relation B4 must separate (D8). */
export const FAMILY = Object.freeze({
  x: "ses_X", parent: "ses_P", child1: "ses_C1", child2: "ses_C2", sibling: "ses_SIB", grandchild: "ses_GC", fork: "ses_FORK",
  /** A child of X that is itself marked as a fork of another Session. */
  forkChild: "ses_CFORK", unrelated: "ses_OTHER",
})
export function seedFamily(db: Database): typeof FAMILY {
  const f = FAMILY
  seedSession(db, { id: f.parent })
  seedSession(db, { id: f.x, parent: f.parent })
  seedSession(db, { id: f.child1, parent: f.x })
  seedSession(db, { id: f.child2, parent: f.x })
  seedSession(db, { id: f.sibling, parent: f.parent })
  seedSession(db, { id: f.grandchild, parent: f.child1 })
  seedSession(db, { id: f.fork, fork: f.x }) // H11: a fork has parent_id NULL
  seedSession(db, { id: f.forkChild, parent: f.x, fork: f.child1 })
  seedSession(db, { id: f.unrelated })
  return f
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Running R1-R4

export type Key = Readonly<{ message: string | null; call: string | null; status: string | null }>
export const key = (message: string | null, call: string | null, status: string | null = "completed"): Key => ({ message, call, status })
export type LookupRow = Readonly<{ i: number; part_rows: number; recipient: string | null }>

/** Binds up to 50 keys (the rest NULL, as the spec's unused rows) and returns the raw R4 rows. Throws whatever SQLite throws. */
export function lookup(db: Database, x: string, keys: readonly Key[], sql: string = LOOKUP_SQL): LookupRow[] {
  if (keys.length > BATCH_SIZE) throw new Error(`a batch holds at most ${BATCH_SIZE} keys`)
  return db.query(sql).all(...lookupParams(x, keys)) as LookupRow[]
}
export function lookupParams(x: string, keys: readonly Key[]): (string | null)[] {
  const params: (string | null)[] = [x]
  for (let j = 0; j < BATCH_SIZE; j++) params.push(keys[j]?.message ?? null, keys[j]?.call ?? null, keys[j]?.status ?? null)
  return params
}

export function readSchemaGuard(db: Database) {
  return {
    r1: db.query(SCHEMA_GUARD_SQL.partColumns).all() as { name: string; type: string; pk: number }[],
    r2: db.query(SCHEMA_GUARD_SQL.partIndex).all() as { seqno: number; name: string }[],
    r3: db.query(SCHEMA_GUARD_SQL.sessionColumns).all() as { name: string; type: string }[],
  }
}

/** The guard's comparison as ARS-023 B3 words it: "exactly" the listed rows in the listed (ORDER BY) order. */
export function guardVerdict(db: Database) {
  const { r1, r2, r3 } = readSchemaGuard(db)
  return {
    r1: JSON.stringify(r1) === JSON.stringify(R1_EXPECTED),
    r2: JSON.stringify(r2) === JSON.stringify(R2_EXPECTED),
    r3: JSON.stringify(r3) === JSON.stringify(R3_EXPECTED),
  }
}

/** `EXPLAIN QUERY PLAN` detail lines of R4 (numeric subquery counters normalised to N). */
export function planOf(db: Database, sql: string = LOOKUP_SQL): string[] {
  return (db.query(`EXPLAIN QUERY PLAN ${sql}`).all(...lookupParams("ses_X", [])) as { detail: string }[]).map(row => row.detail.replace(/SUBQUERY \d+/, "SUBQUERY N"))
}
/** Only the table-access lines of a plan (what D17 is about). */
export const accessLines = (plan: readonly string[]) => plan.filter(line => /^(SEARCH|SCAN) /.test(line))

/** Every ordinary table's rows plus the schema, as one string: equal before and after means nothing was written, dropped or altered. Virtual and shadow tables are covered by `total_changes()`. */
export function snapshot(db: Database): string {
  const tables = (db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'session_search%' ORDER BY name").all() as { name: string }[]).map(t => t.name)
  const out: unknown[] = [db.query("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name").all()]
  for (const table of tables) out.push([table, db.query(`SELECT * FROM "${table}"`).all()])
  return JSON.stringify(out)
}
export const totalChanges = (db: Database) => (db.query("SELECT total_changes() AS n").get() as { n: number }).n

// ---------------------------------------------------------------------------------------------------------------------------------
// The production function over a real fixture database. `snapshotOf` is the ONLY seam: it wraps `db.prepare` (statements are finalized by the code under
// test, so `db.close(true)` in a test proves none was leaked) and lets a test observe what is prepared, tamper with an engine result, or throw from
// `values` / `finalize`, which is the injected-fault half of D12. It is not a stand-in for the production reader.

export type SnapshotHooks = Readonly<{
  /** Called with every statement text, before it is prepared. */
  prepared?: (sql: string) => void
  /** Called with the parameters the code under test bound to a statement. */
  bound?: (sql: string, params: readonly (string | null)[]) => void
  /** May replace the rows of one statement (a structural violation, a reordered guard). */
  rows?: (sql: string, rows: unknown[][]) => unknown[][]
  /** Throws instead of running the statement (an engine or source fault). */
  failValues?: (sql: string) => unknown
  /** Throws from `finalize` of the statement (an ADR-011 latch condition). */
  failFinalize?: (sql: string) => unknown
}>
export function snapshotOf(db: Database, hooks: SnapshotHooks = {}): DispatchSnapshot {
  return {
    prepare(sql) {
      hooks.prepared?.(sql)
      const statement = db.prepare(sql)
      return {
        values(...params) {
          hooks.bound?.(sql, params)
          const fault = hooks.failValues?.(sql)
          if (fault !== undefined) throw fault
          const rows = statement.values(...params) as unknown[][]
          return hooks.rows ? hooks.rows(sql, rows) : rows
        },
        finalize() {
          statement.finalize()
          const fault = hooks.failFinalize?.(sql)
          if (fault !== undefined) throw fault
        },
      }
    },
  }
}
export const candidatesOf = (keys: readonly Key[]): DispatchCandidate[] =>
  keys.map(k => ({ messageID: k.message as string, callID: k.call as string, status: k.status as DispatchCandidate["status"] }))
/** The production batch, end to end, on a fixture database. */
export function readBatch(db: Database, x: string, keys: readonly Key[], hooks: SnapshotHooks = {}): DispatchBatchResult {
  return readReportedRecipients(snapshotOf(db, hooks), x, candidatesOf(keys))
}

// ---------------------------------------------------------------------------------------------------------------------------------
// ORACLE: an independent restatement of B4's prose rules in plain JavaScript over the same rows. It shares no SQL with R4 and is used only for
// differential checks. Strict parsing: `JSON.parse` on TEXT only; BLOBs (JSONB or not), JSON5 and text nested deeper than SQLite's JSON limit (1000)
// give "no recipient". Inputs with duplicate member names at one of the four paths are outside the comparison (SQLite takes the first, `JSON.parse`
// the last; the host writes `JSON.stringify` output, which has none), and are pinned separately as a characterization.
export const SQLITE_JSON_MAX_DEPTH = 1000
const depthOf = (value: unknown): number => (typeof value === "object" && value !== null ? 1 + Math.max(0, ...Object.values(value).map(depthOf)) : 0)

export function referenceLookup(db: Database, x: string, keys: readonly Key[]): LookupRow[] {
  const parts = db.query("SELECT message_id, session_id, ordinal, type, call_id, data FROM session_part").all() as { message_id: string; session_id: string; ordinal: number; type: string; call_id: string | null; data: unknown }[]
  const sessions = new Map((db.query("SELECT id, parent_id, fork_session_id FROM session_v2").all() as { id: string; parent_id: string | null; fork_session_id: string | null }[]).map(s => [s.id, s]))
  const parse = (data: unknown): unknown => {
    if (typeof data !== "string") return undefined
    try { const value: unknown = JSON.parse(data); return depthOf(value) > SQLITE_JSON_MAX_DEPTH ? undefined : value } catch { return undefined }
  }
  const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
  const rows: LookupRow[] = []
  keys.forEach((k, i) => {
    if (k.message === null) return
    const matching = k.call === null ? [] : parts.filter(p => p.session_id === x && p.message_id === k.message && p.call_id === k.call)
    let recipient: string | null = null
    if (matching.length === 1) {
      const part = matching[0]!
      const root = obj(parse(part.data)), state = obj(root?.state), metadata = obj(state?.metadata)
      const sid = metadata?.sessionID
      if (part.type === "tool" && typeof root?.id === "string" && root.id === k.call && typeof root.name === "string" && root.name === "subagent" &&
        typeof state?.status === "string" && state.status === k.status && typeof sid === "string") {
        const child = sessions.get(sid)
        if (child && child.parent_id === x && child.fork_session_id === null) recipient = child.id
      }
    }
    rows.push({ i, part_rows: matching.length, recipient })
  })
  return rows
}

/** Small deterministic PRNG (mulberry32) so a failing differential trial is replayable from its printed seed. */
export function prng(seed: number) {
  let a = seed >>> 0
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]! }
}
