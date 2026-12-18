/**
 * ARS-024 section 7 inputs, read from the Store: the stored private marks and the tie evidence that `src/session-window.ts` classifies under an
 * issued reference (O2 and O3). ISOLATED OWNER MODULE: nothing imports it yet. No route, handler, startup step or capture uses it, and it
 * writes nothing. Every function is synchronous and read-only, so a caller runs it in the same synchronous block as the rest of its answer.
 *
 * What it returns are STORED ROWS in the shape `session-window` takes (`subject`, `subjectId`, `role`, `sessionId`, `kind`, `fp`, `keyId`,
 * `basis`, `ledgerHw`). Which rows count as history, and what a mark means, is decided by `session-window` from the row itself, never by a
 * label attached here (ADR-014 section 4). A private mark never leaves the owner (OC-003, ARS-024 I5): errors and results here carry fixed
 * codes, never a fingerprint, key, slug or ID.
 *
 * Without the private tables (default-off: no capture ever ran) there are no marks. That is a valid, empty history, not an error; a table
 * that exists but is not exactly the installed shape is `defective` and the read is unavailable.
 */
import { classificationAdmitted, classifiedLedgerSQL } from "./semantic-reader.js"
import { compareFingerprints, directHistory } from "./session-fingerprint.js"
import type { MarksProbe, MarksSince } from "./session-registry.js"
import { inspectSessionMarkSchema, SESSION_LIFETIME_MARK_TABLE } from "./session-lifetime-marks.js"
import type { SQL } from "./store.js"

/** Rows read for one Session. Beyond it the read is `limit`: a bounded history is never silently truncated. */
export const REFERENCE_READ_LIMITS = Object.freeze({ marks: 100_000, ledgerRows: 50_000, plans: 20_000 })

export type StoredMarkRow = Readonly<Record<string, unknown>>
export type MarkReadFailure = "defective" | "limit" | "classified" | "read-error"

const bytes = (value: unknown): Uint8Array | undefined => value instanceof Uint8Array ? Uint8Array.from(value) : undefined
function markRow(row: Record<string, unknown>): StoredMarkRow {
  return Object.freeze({ subject: row.subject, subjectId: row.subject_id, role: row.role, sessionId: row.session_id, kind: row.kind,
    fp: bytes(row.fp), keyId: bytes(row.key_id), basis: row.basis, ledgerHw: row.ledger_hw })
}
const MARK_COLUMNS = "subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw"
/**
 * The direct ledger author marks of one Session in `(hw, hPre]`, with the field names `directHistory` reads and no row cutoff: the same selection as
 * `MARKS_SQL` of the Session roots source bridge (`createRootsSourceBridge`), over the same table, bound to (Session, hw, hPre). A mark of another key is selected on purpose: whether
 * the qualifying marks are well formed is judged over every key (`directHistory`), and only the baseline's key is compared.
 */
const MARKS_SINCE_SQL = `SELECT subject, subject_id AS subjectId, role, session_id AS sessionId, kind, fp, key_id AS keyId FROM ${SESSION_LIFETIME_MARK_TABLE}
  WHERE subject = 'ledger' AND role = 'author' AND kind = 'direct' AND session_id = ?1 AND subject_id > ?2 AND subject_id <= ?3`

/**
 * Every direct ledger author mark naming `session`, whatever its key: the input of ADR-014 section 4's direct history and of W(G). Rows
 * that do not select themselves (copied, selection, `ref:`, Plan, focus) are not read here. Empty when the private tables do not exist.
 */
export function directAuthorMarks(db: SQL, session: string): readonly StoredMarkRow[] | MarkReadFailure {
  try {
    const schema = inspectSessionMarkSchema(db)
    if (schema === "absent") return []
    if (schema !== "intact") return "defective"
    const rows = db.prepare(`SELECT ${MARK_COLUMNS} FROM ${SESSION_LIFETIME_MARK_TABLE} WHERE subject='ledger' AND role='author' AND kind='direct' AND session_id=? LIMIT ?`)
      .all(session, REFERENCE_READ_LIMITS.marks + 1) as Record<string, unknown>[]
    return rows.length > REFERENCE_READ_LIMITS.marks ? "limit" : rows.map(markRow)
  } catch { return "read-error" }
}

/** One ledger row of `session` that names an Action, with the marks stored for it. `startId` is the exact start a matched finish names. */
export type ActivityRow = Readonly<{
  seq: number; id: string; actionId: string; startId: string | null
  author: StoredMarkRow | null; selection: StoredMarkRow | null
}>
/** One Plan revision `session` saved, with its saving author mark (or null: a legacy revision). */
export type PlanSaveRow = Readonly<{ actionId: string; revision: number; mark: StoredMarkRow | null }>
/** Everything the three ADR-006 ties of one Session rest on, read in one synchronous step. */
export type TieEvidence = Readonly<{
  /** False when the ledger classification is not admitted for the current schema generation: `activity` is then EMPTY and means nothing (an
   * activity tie cannot be told from a restricted one, ADR-006 "Independent exclusions"), while `plans` and the selection stand on their own. */
  activityAdmitted: boolean
  activity: ReadonlyMap<string, readonly ActivityRow[]>
  plans: ReadonlyMap<string, readonly PlanSaveRow[]>
  /** The Action the Session's CURRENT selection names, or null (none, or cleared). */
  focusAction: string | null
  /** The mark of that selection, or null (no mark: cleared, written by an older writer, or tracking was off). */
  focus: StoredMarkRow | null
}>

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1
const text = (value: unknown): string | null => typeof value === "string" ? value : null

/**
 * The tie evidence of one Session: its unclassified ledger rows that name an Action (ADR-006 "activity"), the Plan revisions it saved, and its
 * current selection's mark. Ledger rows that are semantically classified are not read (ADR-006). The `plan-save` and `selection` ties do not
 * read the ledger and stand on their own (ADR-006 "Independent exclusions"): without an admitted classification only the ACTIVITY evidence is
 * unavailable (`activityAdmitted: false`, no ledger row read), and the other two are still returned. The caller decides what that means for its
 * answer (the Action list is unavailable, as `EngineeringHistory.sessionActions` is; a Plan's tie keeps its independent ties and no progress).
 * It never reads authored text: only the `start_id` member of an observation's data, and no other column of a record body.
 */
export function tieEvidence(db: SQL, session: string): TieEvidence | MarkReadFailure {
  try {
    const activityAdmitted = classificationAdmitted(db)
    const schema = inspectSessionMarkSchema(db)
    if (schema !== "intact" && schema !== "absent") return "defective"
    const marked = schema === "intact"
    const ledger: Record<string, unknown>[] = !activityAdmitted ? [] : db.prepare(`SELECT seq,id,action_id,
        CASE WHEN kind='observation' AND json_valid(data) THEN json_extract(data,'$.data.start_id') END AS start_id
      FROM ledger WHERE session_id=? AND action_id IS NOT NULL AND NOT (${classifiedLedgerSQL("ledger")}) ORDER BY seq LIMIT ?`)
      .all(session, REFERENCE_READ_LIMITS.ledgerRows + 1) as Record<string, unknown>[]
    if (ledger.length > REFERENCE_READ_LIMITS.ledgerRows) return "limit"
    const plansRaw = db.prepare(`SELECT action_id,revision FROM plans WHERE (CASE WHEN json_valid(data) THEN json_extract(data,'$.saved_by.session_id') END)=? LIMIT ?`)
      .all(session, REFERENCE_READ_LIMITS.plans + 1) as Record<string, unknown>[]
    if (plansRaw.length > REFERENCE_READ_LIMITS.plans) return "limit"

    const selected = db.prepare("SELECT CASE WHEN json_valid(data) THEN json_extract(data,'$.action_id') END AS action_id FROM focus WHERE session_id=? AND data<>'null'")
      .get(session) as { action_id?: unknown } | undefined
    const focusAction = typeof selected?.action_id === "string" ? selected.action_id : null

    const stored = marked ? (db.prepare(`SELECT ${MARK_COLUMNS} FROM ${SESSION_LIFETIME_MARK_TABLE}
        WHERE session_id=? AND ((subject='ledger' AND role IN ('author','selection')) OR subject='plan' OR subject='focus') LIMIT ?`)
      .all(session, REFERENCE_READ_LIMITS.marks + 1) as Record<string, unknown>[]) : []
    if (stored.length > REFERENCE_READ_LIMITS.marks) return "limit"
    const ledgerMarks = new Map<string, StoredMarkRow>(), planMarks = new Map<string, StoredMarkRow>()
    let focus: StoredMarkRow | null = null
    for (const row of stored) {
      const mark = markRow(row)
      if (row.subject === "ledger" && typeof row.subject_id === "number") ledgerMarks.set(`${row.subject_id}\0${String(row.role)}`, mark)
      else if (row.subject === "plan" && typeof row.subject_id === "string") planMarks.set(row.subject_id, mark)
      else if (row.subject === "focus" && row.subject_id === session && row.role === "author") focus = mark
    }

    const activity = new Map<string, ActivityRow[]>()
    for (const row of ledger) {
      if (!isCount(row.seq) || typeof row.id !== "string" || typeof row.action_id !== "string") return "read-error"
      const entry: ActivityRow = Object.freeze({ seq: row.seq, id: row.id, actionId: row.action_id, startId: text(row.start_id),
        author: ledgerMarks.get(`${row.seq}\0author`) ?? null, selection: ledgerMarks.get(`${row.seq}\0selection`) ?? null })
      const rows = activity.get(entry.actionId)
      if (rows) rows.push(entry); else activity.set(entry.actionId, [entry])
    }
    const plans = new Map<string, PlanSaveRow[]>()
    for (const row of plansRaw) {
      if (typeof row.action_id !== "string" || !isCount(row.revision)) return "read-error"
      const entry: PlanSaveRow = Object.freeze({ actionId: row.action_id, revision: row.revision, mark: planMarks.get(`${row.revision}:${row.action_id}`) ?? null })
      const rows = plans.get(entry.actionId)
      if (rows) rows.push(entry); else plans.set(entry.actionId, [entry])
    }
    return Object.freeze({ activityAdmitted, activity, plans, focusAction, focus: focusAction === null ? null : focus })
  } catch { return "read-error" }
}

/**
 * For witnessed finishes: the exact start each names (`data.start_id`, written by the Store only when it paired the finish with that start,
 * `Store.finishObservation`), as the start's own `seq`. A row that is not a paired finish maps to nothing; a named start that is not in this
 * Session's ledger maps to `null` (it cannot be placed). Only rows of `session` among `seqs` are read, in bounded chunks.
 */
export function pairedStarts(db: SQL, session: string, seqs: readonly number[]): ReadonlyMap<number, { startId: string; startSeq: number | null }> | MarkReadFailure {
  try {
    const out = new Map<number, { startId: string; startSeq: number | null }>()
    for (let offset = 0; offset < seqs.length; offset += 50) {
      const chunk = seqs.slice(offset, offset + 50)
      const rows = db.prepare(`SELECT seq,CASE WHEN json_valid(data) THEN json_extract(data,'$.data.start_id') END AS start_id FROM ledger
        WHERE session_id=? AND kind='observation' AND seq IN (${chunk.map(() => "?").join(",")})`).all(session, ...chunk) as Record<string, unknown>[]
      for (const row of rows) {
        if (typeof row.start_id !== "string" || !isCount(row.seq)) continue
        const start = db.prepare("SELECT seq FROM ledger WHERE id=? AND session_id=? AND kind='observation'").get(row.start_id, session) as { seq?: unknown } | undefined
        out.set(row.seq, { startId: row.start_id, startSeq: start && isCount(start.seq) ? start.seq : null })
      }
    }
    return out
  } catch { return "read-error" }
}

/**
 * ARS-024 section 3's intervening-mark check, read in the answer's Store snapshot: whether a valid direct ledger author mark of `id` under
 * the baseline's key, with another fingerprint, has `baseline.hw < seq <= hPre`. It reads exactly what `createRootsSourceBridge`'s `marksSince`
 * reads and judges it the same way: ONE statement over the direct ledger author marks of this Session in the half-open range, whatever their
 * key, with no row cutoff, judged by `directHistory` and `compareFingerprints` of `session-fingerprint.ts`, so what counts as a valid, a
 * malformed or a contrary mark is that module's rule and not a copy of it.
 *   - `contrary`: every qualifying mark in the range is well formed and one of them, under the baseline's key, has another fingerprint.
 *   - `unknown`: a read failure, a mark schema that is not exactly the installed one, an unusable `id` or baseline key, or a malformed or
 *     ambiguous qualifying mark in the range (malformed, or two of one `seq`) under ANY key, even beside a valid contrary one: the stored
 *     order is not trustworthy and a fingerprint is never guessed. Marks of another key are never contrary, but they are validated.
 *   - `clear`: otherwise.
 * One probe per Session; the registry calls it only when a baseline is known (so the private tables exist). The marks of the one Session `id`
 * in the one range are all it reads, so its cost follows that range; `REFERENCE_READ_LIMITS` bound the reads that return a Session's whole
 * history, not this one.
 */
export function marksSinceFromStore(db: SQL): MarksSince {
  return (id, baseline, hPre): MarksProbe => {
    try {
      if (inspectSessionMarkSchema(db) !== "intact") return "unknown"
      const marks = db.prepare(MARKS_SINCE_SQL).all(id, baseline.hw, hPre)
      const history = directHistory(id, baseline.keyId, marks)
      if (history.kind !== "history") return "unknown"
      const contrary = history.entries.some(entry => compareFingerprints({ fp: baseline.fp, keyId: baseline.keyId }, { fp: entry.fp, keyId: history.keyId }) === "different")
      return contrary ? "contrary" : "clear"
    } catch { return "unknown" }
  }
}

/** The stored `author` mark row of one ledger record, whatever its kind, or null. A control needs it to be the DIRECT author mark of its target. */
export function ledgerAuthorMark(db: SQL, seq: number): StoredMarkRow | null | "defective" | "read-error" {
  try {
    const schema = inspectSessionMarkSchema(db)
    if (schema === "absent") return null
    if (schema !== "intact") return "defective"
    const row = db.prepare(`SELECT ${MARK_COLUMNS} FROM ${SESSION_LIFETIME_MARK_TABLE} WHERE subject='ledger' AND subject_id=? AND role='author'`).get(seq) as Record<string, unknown> | undefined
    return row ? markRow(row) : null
  } catch { return "read-error" }
}
