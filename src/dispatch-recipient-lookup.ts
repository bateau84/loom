/**
 * ARS-023 (r7, `6269c6e`) sections B3 and B4, and the ADR-011 section 8 amendment of ADR-015: the fixed statements R1-R4 of the reported-recipient
 * lookup, the validation of one batch of candidates, the acceptance of the engine's rows, and the projection to "the one reported child, or none".
 *
 * PRIVATE AND UNCONNECTED. Nothing in `src/` imports this module (a test enforces it); it opens no database, reads no file, process or environment
 * value, starts nothing, logs nothing and writes nothing. Importing it performs no I/O. Every effect sits behind the `DispatchSnapshot` the caller
 * supplies: ONE snapshot of a read-only host connection that the ADR-011 reader owns and has already set up (`query_only`, `busy_timeout = 0`,
 * `trusted_schema = 0`, the open transaction). The reader, its latches, the ordering of snapshots, batching across an answer, ADR-013's family
 * read, ADR-014's marks and `recipientLifetime`, handles, wire shapes, the final release and every classification are NOT here (ARS-023 B2, B5-B10).
 *
 * One call is one snapshot of at most 50 candidates: R1-R3 once, then R4 once (B3: "once per snapshot, before R4"). It never throws.
 *
 * What it returns, and nothing else (ARS-023 B4 "Handling of the returned ID", D9, D22): for each candidate, in input order, the ID of the one existing
 * non-fork child of the selected Session that the persisted part names, or `null`. The row count `part_rows` stays inside this module, because it is an
 * oracle that distinguishes "ineligible" from "missing" (D9). A failure carries a fixed reason code only: never SQLite message text, never an input,
 * never an ID (OC-003).
 *
 * What it does not do: decide whether a link is shown. A returned ID is only the host's report; B6 (author classes, E(X) membership,
 * `recipientLifetime`, usable handle, exact occurrence) decides binding in the owner, at the final release.
 */

/** ARS-023 B4: at most 50 candidates per snapshot (the statement's fixed row count). */
export const DISPATCH_BATCH_SIZE = 50
const MAX_ID_UNITS = 200

/** R4's row `j` of the fixed `VALUES` list binds `?(2 + 3j)`, `?(3 + 3j)`, `?(4 + 3j)`: message ID, call ID, Loom finish status. ?1 is the selected Session. */
function lookupSql(): string {
  const values = Array.from({ length: DISPATCH_BATCH_SIZE }, (_, j) => `(${j}, ?${2 + 3 * j}, ?${3 + 3 * j}, ?${4 + 3 * j})`).join(", ")
  return `WITH k(i, mid, cid, st) AS (VALUES
  ${values}),
g AS (
  SELECT p.message_id AS mid, p.call_id AS cid, count(*) AS part_rows, min(p.ordinal) AS ord
  FROM session_part AS p
  WHERE p.session_id = ?1
    AND p.message_id IN (SELECT mid FROM k WHERE mid IS NOT NULL)
    AND p.call_id IN (SELECT cid FROM k WHERE cid IS NOT NULL)
  GROUP BY p.message_id, p.call_id),
u AS (
  SELECT k.i AS i, coalesce(g.part_rows, 0) AS part_rows,
    CASE WHEN g.part_rows = 1 THEN (
      SELECT
        CASE WHEN typeof(q.data) = 'text' THEN
          CASE WHEN json_valid(q.data, 1) = 1 THEN
            CASE WHEN json_type(q.data, '$.id') = 'text'
                  AND json_extract(q.data, '$.id') = k.cid
                  AND json_type(q.data, '$.name') = 'text'
                  AND json_extract(q.data, '$.name') = 'subagent'
                  AND json_type(q.data, '$.state.status') = 'text'
                  AND json_extract(q.data, '$.state.status') = k.st
                  AND json_type(q.data, '$.state.metadata.sessionID') = 'text'
            THEN json_extract(q.data, '$.state.metadata.sessionID') END
          END
        END
      FROM session_part AS q
      WHERE q.message_id = g.mid AND q.ordinal = g.ord AND q.session_id = ?1
        AND q.type = 'tool')
    END AS reported
  FROM k LEFT JOIN g ON g.mid = k.mid AND g.cid = k.cid
  WHERE k.mid IS NOT NULL)
SELECT u.i AS i, u.part_rows AS part_rows,
  (SELECT s.id FROM session_v2 AS s
   WHERE s.id = u.reported AND s.parent_id = ?1 AND s.fork_session_id IS NULL) AS recipient
FROM u
ORDER BY u.i`
}

/**
 * Every statement this module may prepare, fixed strings (ARS-023 B3, B4). Nothing else reaches SQLite, and no statement is built from input.
 * The compared type names are upper case because the pinned engine reports them so (the host DDL declares lower case).
 */
export const DISPATCH_SQL = Object.freeze({
  /** R1 */ partColumns: "SELECT name, type, pk FROM pragma_table_info('session_part') ORDER BY cid",
  /** R2 */ partIndex: "SELECT seqno, name FROM pragma_index_info('session_part_session_message_idx') ORDER BY seqno",
  /** R3 */ sessionColumns: "SELECT name, type FROM pragma_table_info('session_v2') WHERE name IN ('parent_id', 'fork_session_id') ORDER BY name",
  /** R4 */ lookup: lookupSql(),
})
const ALLOWED_SQL: ReadonlySet<string> = new Set(Object.values(DISPATCH_SQL))
export const isDispatchSql = (sql: string) => ALLOWED_SQL.has(sql)

type Cell = string | number
/** B3: "must return exactly" these rows, in this (ORDER BY) order. R1 rows are (name, type, pk), R2 rows (seqno, name), R3 rows (name, type). */
export const DISPATCH_SCHEMA_ROWS: Readonly<{
  partColumns: readonly (readonly [name: string, type: string, pk: number])[]
  partIndex: readonly (readonly [seqno: number, name: string])[]
  sessionColumns: readonly (readonly [name: string, type: string])[]
}> = Object.freeze({
  partColumns: Object.freeze([
    ["message_id", "TEXT", 1], ["session_id", "TEXT", 0], ["ordinal", "INTEGER", 2], ["type", "TEXT", 0],
    ["call_id", "TEXT", 0], ["time_created", "INTEGER", 0], ["time_updated", "INTEGER", 0], ["data", "TEXT", 0],
  ] as const),
  partIndex: Object.freeze([[0, "session_id"], [1, "message_id"], [2, "ordinal"]] as const),
  sessionColumns: Object.freeze([["fork_session_id", "TEXT"], ["parent_id", "TEXT"]] as const),
})
const GUARDS = [
  [DISPATCH_SQL.partColumns, DISPATCH_SCHEMA_ROWS.partColumns],
  [DISPATCH_SQL.partIndex, DISPATCH_SCHEMA_ROWS.partIndex],
  [DISPATCH_SQL.sessionColumns, DISPATCH_SCHEMA_ROWS.sessionColumns],
] as const

/** The part of the host connection's statement this module uses. `bun:sqlite`'s `Statement` has this shape. */
export interface DispatchStatement { values(...params: (string | null)[]): unknown[][]; finalize(): void }
/** One snapshot of the reader's connection. Statements come from `prepare` (this module's one prepare site) and are finalized right after use. */
export interface DispatchSnapshot { prepare(sql: string): DispatchStatement }

/** B1 conditions 2 and 4 on the row-local fields the lookup needs. The Loom finish status is bound so the persisted status must agree (B4). */
export type DispatchCandidate = Readonly<{ messageID: string; callID: string; status: "completed" | "error" }>

/**
 * `dispatch-input`: the caller supplied something outside the contract; nothing was prepared and nothing was read.
 * `dispatch-schema`, `dispatch-error`, `dispatch-result`: B3, B5 and B4 "Result acceptance". None of them latches (B5).
 * `lifecycle-failure`: a statement's `finalize` threw. ADR-011 latches the reader on it, for every route; this module only reports it, with no rows.
 */
export type DispatchFailure = "dispatch-input" | "dispatch-schema" | "dispatch-error" | "dispatch-result" | "lifecycle-failure"
export type DispatchBatchResult =
  | Readonly<{ ok: true; recipients: readonly (string | null)[] }>
  | Readonly<{ ok: false; failure: DispatchFailure; latch: boolean }>

/** B1 condition 4 and B4 "per-call": 1 to 200 UTF-16 code units, no U+0000. Applied to the Loom-side keys, to the selected Session, and to the returned child ID. */
const usableId = (value: unknown): value is string => typeof value === "string" && value.length >= 1 && value.length <= MAX_ID_UNITS && !value.includes("\u0000")

/**
 * R4's bound parameters and the number of bound rows, or `undefined`. Each value is read once, so the validated values are the bound values even if
 * an input object is live (an accessor, a Proxy); a read that throws is the caller's `try`.
 */
function bindingsOf(session: unknown, candidates: unknown): Readonly<{ bound: (string | null)[]; count: number }> | undefined {
  if (!usableId(session) || !Array.isArray(candidates)) return undefined
  const count = candidates.length
  if (count < 1 || count > DISPATCH_BATCH_SIZE) return undefined
  const bound: (string | null)[] = [session]
  for (let j = 0; j < DISPATCH_BATCH_SIZE; j++) {
    if (j >= count) { bound.push(null, null, null); continue } // unused rows bind NULL (B4)
    const candidate: unknown = candidates[j]
    if (typeof candidate !== "object" || candidate === null) return undefined
    const { messageID, callID, status } = candidate as Partial<Record<keyof DispatchCandidate, unknown>>
    if (!usableId(messageID) || !usableId(callID) || (status !== "completed" && status !== "error")) return undefined
    bound.push(messageID, callID, status)
  }
  return { bound, count }
}

const sameRows = (rows: unknown, expected: readonly (readonly Cell[])[]) =>
  Array.isArray(rows) && rows.length === expected.length &&
  rows.every((row, n) => Array.isArray(row) && row.length === expected[n]!.length && expected[n]!.every((cell, c) => row[c] === cell))

type Accepted = Readonly<{ ok: true; recipients: readonly (string | null)[] }> | Readonly<{ ok: false; failure: "dispatch-result" }>
/**
 * B4 "Result acceptance (after close)". Batch level, any failure is `dispatch-result`: one row per bound key, `i` covering them once and in order,
 * `part_rows` an integer >= 0, `recipient` null or a string, and null whenever `part_rows` is not 1. Per call, a non-null recipient that is not
 * 1 to 200 UTF-16 code units without U+0000 leaves that call alone unbound. `part_rows` is dropped here.
 */
function accept(rows: unknown, count: number): Accepted {
  const broken: Accepted = { ok: false, failure: "dispatch-result" }
  if (!Array.isArray(rows) || rows.length !== count) return broken
  const recipients: (string | null)[] = []
  for (let k = 0; k < count; k++) {
    const row: unknown = rows[k]
    if (!Array.isArray(row) || row.length !== 3) return broken
    const [i, partRows, recipient] = row as unknown[]
    if (i !== k) return broken
    if (typeof partRows !== "number" || !Number.isSafeInteger(partRows) || partRows < 0) return broken
    if (recipient !== null && typeof recipient !== "string") return broken
    if (recipient !== null && partRows !== 1) return broken
    recipients.push(usableId(recipient) ? recipient : null)
  }
  return { ok: true, recipients }
}

/**
 * One snapshot of the reported-recipient lookup for `candidates` (1 to 50) of the selected Session `session` (ARS-023 B3, B4).
 * Order of effects: validate the input (nothing is prepared on a refusal); R1, R2, R3, each compared with B3's rows (the first mismatch is
 * `dispatch-schema` and R4 is never prepared, so no part row is read); then R4. A throw from any statement is `dispatch-error`. A `finalize` throw
 * is `lifecycle-failure` with `latch: true` whatever else happened, and releases no rows: a finding that latches is never lost to one that does not.
 */
export function readReportedRecipients(snapshot: DispatchSnapshot, session: string, candidates: readonly DispatchCandidate[]): DispatchBatchResult {
  const refuse = (failure: Exclude<DispatchFailure, "lifecycle-failure">): DispatchBatchResult => ({ ok: false, failure, latch: false })
  let input: ReturnType<typeof bindingsOf>
  try { input = bindingsOf(session, candidates) } catch { input = undefined } // a hostile accessor on an input is still an input outside the contract
  if (input === undefined) return refuse("dispatch-input")
  const { bound: params, count } = input
  let finalizeFailed = false
  const exec = (sql: string, bound: readonly (string | null)[]): unknown[][] => {
    if (!isDispatchSql(sql)) throw new Error("SQL is not on the dispatch allowlist")
    if (finalizeFailed) throw new Error("a finalize failed: nothing more is prepared on this snapshot")
    const statement = snapshot.prepare(sql) // the one prepare site
    try {
      return statement.values(...bound)
    } finally {
      try { statement.finalize() } catch { finalizeFailed = true }
    }
  }
  let outcome: DispatchBatchResult
  try {
    outcome = refuse("dispatch-schema")
    if (GUARDS.every(([sql, expected]) => sameRows(exec(sql, []), expected))) {
      const accepted = accept(exec(DISPATCH_SQL.lookup, params), count)
      outcome = accepted.ok ? accepted : refuse(accepted.failure)
    }
  } catch {
    outcome = refuse("dispatch-error") // the engine or the source; message text is never read
  }
  return finalizeFailed ? { ok: false, failure: "lifecycle-failure", latch: true } : outcome
}
