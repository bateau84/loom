// Reusable SYNTHETIC SQLite fixture for ARS-023 r3 (cfe81ad1) Part B: the schema guard R1-R3 and the fixed lookup statement R4.
//
// WHAT THIS IS: test code only. It builds throwaway in-memory databases from scratch and runs the SQL text of ARS-023 B3/B4 against the
// pinned engine. Nothing here is a production capability, a reader, a wiring point or a native-database access path; no OpenCode file is
// opened, copied or edited, and no live data or credential is involved.
//
// WHAT THIS IS NOT (deliberately not modelled; each is an integration obligation of the real owner and reader):
//   - ADR-014 author marks, reported-child marks, `recipientLifetime`, sealed handles, ADR-013 E(X) membership, revalidation (B2), batching
//     and yields, latches (B5), the production prepare site, or any wire shape. The child test in R4 is only `parent_id = X AND
//     fork_session_id IS NULL`; whether that child is also in E(X) is not decided here.
//   - The host's verbatim DDL. ARS-023 H1/H2 give column names, their order, the primary key, one index and ON DELETE CASCADE, but not
//     NOT NULL flags, WITHOUT ROWID or the other session_v2 columns. `ddl()` is therefore RECONSTRUCTED from H1/H2 and offered in both table
//     layouts. ADR-011's "DDL taken verbatim per profile" is an open obligation (see the deferred cases in the test file).
//   - Generation, placement or lifecycle guarantees of any kind.
//
// R1-R4 below are transcribed from the spec text (ARS-023 B3, B4). They are a COPY owned by the tests, not the production module's SQL; a
// static equality test against the production module is deferred until that module exists (D18).
import { Database } from "bun:sqlite"

export const SPEC = Object.freeze({
  id: "ARS-023 r3",
  commit: "cfe81ad1a5c1065099d508ed1c1fce8bae8cb218",
  base: "168b104d2ae716069cbcf61f6b7ac8a883184aaa",
})
/** ADR-011 fixture rules: evidence only on Bun 1.4.4 with sqlite_version() 3.53.4 on Linux. */
export const PIN = Object.freeze({ bun: "1.4.4", sqlite: "3.53.4" })
export const BATCH_SIZE = 50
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
// R1-R4 (spec text)

export const SCHEMA_GUARD_SQL = Object.freeze({
  /** R1 */ partColumns: "SELECT name, type, pk FROM pragma_table_info('session_part')",
  /** R2 */ partIndex: "SELECT seqno, name FROM pragma_index_info('session_part_session_message_idx')",
  /** R3 */ sessionColumns: "SELECT name, type FROM pragma_table_info('session_v2') WHERE name IN ('parent_id', 'fork_session_id')",
})

export const R1_EXPECTED = Object.freeze([
  { name: "message_id", type: "TEXT", pk: 1 }, { name: "session_id", type: "TEXT", pk: 0 }, { name: "ordinal", type: "INTEGER", pk: 2 },
  { name: "type", type: "TEXT", pk: 0 }, { name: "call_id", type: "TEXT", pk: 0 }, { name: "time_created", type: "INTEGER", pk: 0 },
  { name: "time_updated", type: "INTEGER", pk: 0 }, { name: "data", type: "TEXT", pk: 0 },
])
export const R2_EXPECTED = Object.freeze([{ seqno: 0, name: "session_id" }, { seqno: 1, name: "message_id" }, { seqno: 2, name: "ordinal" }])
export const R3_EXPECTED = Object.freeze([{ name: "fork_session_id", type: "TEXT" }, { name: "parent_id", type: "TEXT" }]) // compared as a set: R3 has no ORDER BY

/** R4 with `rows` fixed key rows (spec: 50, generated at build time). Parameters: ?1 = X, then (message_id, call_id, status) per row. */
export function buildLookupSql(rows: number = BATCH_SIZE): string {
  const values = Array.from({ length: rows }, (_, j) => `(${j}, ?${2 + 3 * j}, ?${3 + 3 * j}, ?${4 + 3 * j})`).join(", ")
  return `WITH k(i, mid, cid, st) AS (VALUES
  ${values}),
g AS (
  SELECT p.message_id AS mid, p.call_id AS cid, count(*) AS part_rows, min(p.ordinal) AS ord
  FROM session_part AS p
  WHERE p.session_id = ?1
    AND p.message_id IN (SELECT mid FROM k WHERE mid IS NOT NULL)
    AND p.call_id IN (SELECT cid FROM k WHERE cid IS NOT NULL)
  GROUP BY p.message_id, p.call_id),
r AS (
  SELECT k.i AS i, coalesce(g.part_rows, 0) AS part_rows,
    CASE WHEN g.part_rows = 1 THEN (
      SELECT s.id FROM session_part AS q
        JOIN session_v2 AS s ON s.id = json_extract(q.data, '$.state.metadata.sessionID')
      WHERE q.message_id = g.mid AND q.ordinal = g.ord AND q.session_id = ?1
        AND q.type = 'tool'
        AND json_type(q.data, '$.id') = 'text' AND json_extract(q.data, '$.id') = k.cid
        AND json_type(q.data, '$.name') = 'text' AND json_extract(q.data, '$.name') = 'subagent'
        AND json_type(q.data, '$.state.status') = 'text' AND json_extract(q.data, '$.state.status') = k.st
        AND json_type(q.data, '$.state.metadata.sessionID') = 'text'
        AND s.parent_id = ?1 AND s.fork_session_id IS NULL)
    END AS recipient
  FROM k LEFT JOIN g ON g.mid = k.mid AND g.cid = k.cid
  WHERE k.mid IS NOT NULL)
SELECT r.i AS i, r.part_rows AS part_rows, r.recipient AS recipient
FROM r
ORDER BY r.i`
}
export const LOOKUP_SQL = buildLookupSql()

// ---------------------------------------------------------------------------------------------------------------------------------
// Reconstructed host schema (ARS-023 H1/H2; see the header: NOT verbatim)

export type Layout = "rowid" | "without-rowid"
export const LAYOUTS: readonly Layout[] = ["rowid", "without-rowid"]

export const PART_COLUMNS: readonly string[] = [
  "message_id TEXT NOT NULL", "session_id TEXT NOT NULL", "ordinal INTEGER NOT NULL", "type TEXT NOT NULL", "call_id TEXT",
  "time_created INTEGER NOT NULL", "time_updated INTEGER NOT NULL", "data TEXT",
]
export const SESSION_COLUMNS: readonly string[] = ["id TEXT PRIMARY KEY", "slug TEXT NOT NULL", "time_created INTEGER NOT NULL", "parent_id TEXT", "fork_session_id TEXT"]
export const PART_INDEX = "CREATE INDEX session_part_session_message_idx ON session_part (session_id, message_id, ordinal)"

export type DdlOptions = Readonly<{
  layout?: Layout
  partColumns?: readonly string[]
  sessionColumns?: readonly string[]
  primaryKey?: string
  /** `null` creates no index. */
  partIndex?: string | null
}>

export function ddl(options: DdlOptions = {}): string[] {
  const { layout = "rowid", partColumns = PART_COLUMNS, sessionColumns = SESSION_COLUMNS, primaryKey = "message_id, ordinal", partIndex = PART_INDEX } = options
  const statements = [
    `CREATE TABLE session_v2 (${sessionColumns.join(", ")})`,
    `CREATE TABLE session_part (${partColumns.join(", ")}, PRIMARY KEY (${primaryKey}), FOREIGN KEY (session_id) REFERENCES session_v2 (id) ON DELETE CASCADE)${layout === "without-rowid" ? " WITHOUT ROWID" : ""}`,
  ]
  if (partIndex !== null) statements.push(partIndex)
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

export type SessionSeed = Readonly<{ id: string; parent?: string | null; fork?: string | null; slug?: string; created?: number }>
export function seedSession(db: Database, s: SessionSeed): void {
  db.run("INSERT INTO session_v2 (id, slug, time_created, parent_id, fork_session_id) VALUES (?, ?, ?, ?, ?)", [s.id, s.slug ?? `slug-${s.id}`, s.created ?? 1, s.parent ?? null, s.fork ?? null])
}

/** `data`: a string is stored as text, a Uint8Array as a BLOB, null as NULL, anything else as JSON text (the host stores the whole part, H4). */
export type PartSeed = Readonly<{ message: string; session: string; ordinal: number; call: string | null; type?: string; data: unknown }>
export function seedPart(db: Database, p: PartSeed): void {
  const data = p.data === null || typeof p.data === "string" || p.data instanceof Uint8Array ? p.data : JSON.stringify(p.data)
  db.run("INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, 1, 1, ?)", [p.message, p.session, p.ordinal, p.type ?? "tool", p.call, data as string | Uint8Array | null])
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

/** The guard's comparison as ARS-023 B3 words it ("must return exactly"); R3 is compared as a set because it has no ORDER BY. */
export function guardVerdict(db: Database) {
  const { r1, r2, r3 } = readSchemaGuard(db)
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
  return {
    r1: JSON.stringify(r1) === JSON.stringify(R1_EXPECTED),
    r2: JSON.stringify(r2) === JSON.stringify(R2_EXPECTED),
    r3: JSON.stringify([...r3].sort(byName)) === JSON.stringify([...R3_EXPECTED].sort(byName)),
  }
}

/** `EXPLAIN QUERY PLAN` detail lines of R4 (numeric subquery counters normalised to N). */
export function planOf(db: Database, sql: string = LOOKUP_SQL): string[] {
  return (db.query(`EXPLAIN QUERY PLAN ${sql}`).all(...lookupParams("ses_X", [])) as { detail: string }[]).map(row => row.detail.replace(/SUBQUERY \d+/, "SUBQUERY N"))
}
/** Only the table-access lines of a plan (what D17 is about). */
export const accessLines = (plan: readonly string[]) => plan.filter(line => /^(SEARCH|SCAN) /.test(line))

/** Every table's rows plus the schema, as one string: equal before and after means nothing was written, dropped or altered. */
export function snapshot(db: Database): string {
  const tables = (db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map(t => t.name)
  const out: unknown[] = [db.query("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name").all()]
  for (const table of tables) out.push([table, db.query(`SELECT * FROM "${table}"`).all()])
  return JSON.stringify(out)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// ORACLE: an independent restatement of B4's prose rules in plain JavaScript over the same rows. It shares no SQL with R4 and is used only
// for differential checks. It does not parse malformed JSON (that case is pinned separately) and follows JSON.parse semantics, so inputs with
// duplicate object keys must not be generated for it.

export function referenceLookup(db: Database, x: string, keys: readonly Key[]): LookupRow[] {
  const parts = db.query("SELECT message_id, session_id, ordinal, type, call_id, data FROM session_part").all() as { message_id: string; session_id: string; ordinal: number; type: string; call_id: string | null; data: string | null }[]
  const sessions = new Map((db.query("SELECT id, parent_id, fork_session_id FROM session_v2").all() as { id: string; parent_id: string | null; fork_session_id: string | null }[]).map(s => [s.id, s]))
  const rows: LookupRow[] = []
  keys.forEach((k, i) => {
    if (k.message === null) return
    const matching = k.call === null ? [] : parts.filter(p => p.session_id === x && p.message_id === k.message && p.call_id === k.call)
    let recipient: string | null = null
    if (matching.length === 1) {
      const part = matching[0]!
      const data: unknown = part.data === null ? null : JSON.parse(part.data)
      const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
      const root = obj(data), state = obj(root?.state), metadata = obj(state?.metadata)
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
