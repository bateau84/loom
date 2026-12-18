/**
 * ADR-014 (79c8f60; F3a is unchanged at e6a6cf9) slice F3a, isolated preparation only: the two private tables, the focus invalidation triggers,
 * key creation and transactional mark writes of sections 1, 2 and 3 (rules 3.2 and 3.3), including `ledger_hw` on Plan and focus marks.
 *
 * NOT ACTIVATED in any installed build. Only `src/session-mark-capture.ts` (and, read-only for the table name and schema check, the isolated `src/retained-timeline.ts`) imports this module, and only the Store and its collaboration
 * writer import that capture module, as an optional last argument of their write paths which no production caller supplies. The Store constructor calls
 * `installSessionMarkSchema` only for the qualification-only opt-in `{ sessionMarks: "install" }` (no production caller passes it), so no
 * startup or live Store is migrated, and no route, handle, evidence, witness, receipt or capability uses it. The caller supplies
 * fingerprints (F1 computes them, the qualification-only owner binding reads their inputs through the shared reader) and the Store
 * connection, and decides what to write: this module owns only the private rows, their shape, their lifecycle and the failure classes. A copied mark is a read of the earlier record's
 * mark (`readSessionMark`) written again with kind `copied`; a missing mark copies as missing. The reported-child mark (F3b) is written
 * only through `writeReportedChildSessionMark`, called by `src/reported-child-mark.ts`; `writeSessionMarks` still refuses that role.
 *
 * Private handling (OC-003). A result, a thrown message or a log line produced here never carries a key, a fingerprint, a Session ID, a
 * slug or a creation time. Failures are fixed codes. SQLite's own messages for the failures rethrown here name no value.
 *
 * Failure classes (ADR-014 rule 3.2):
 *  - optional: no capability or schema, key off, invalid input, a constraint, a bind error, a missing or changed subject, a subject
 *    written by another Session than the mark names, or a Plan or focus mark outside its write transaction. The mark is not written,
 *    the savepoint is rolled back and the record the caller is writing is kept;
 *  - mandatory, unchanged: busy, I/O, full, corruption, read-only and every other SQLite or unknown failure is rethrown, so the whole
 *    write fails exactly as it would without tracking;
 *  - cleanup: undoing or closing a savepoint is part of the all-or-none promise. If it fails, an earlier insert of the group may still
 *    stand in the caller's transaction, so the failure is never swallowed: `SessionMarkCleanupError` is thrown and the caller must roll
 *    its transaction back. The one exception is a transaction SQLite already ended (for example when full), which leaves nothing behind.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { uid } from "./model.js"
import type { SQL } from "./store.js"

const KEY_BYTES = 32
const KEY_ID_BYTES = 8
const FP_BYTES = 32
const KEY_ID_DOMAIN = "loom.key-id.v1"
const MAX_MARKS_PER_CALL = 8
const SAVEPOINT_MARKS = "loom_session_marks"
const SAVEPOINT_SCHEMA = "loom_session_mark_schema"

export const SESSION_FINGERPRINT_KEY_TABLE = "session_fingerprint_key"
export const SESSION_LIFETIME_MARK_TABLE = "session_lifetime_mark"
/** Both tables are private. Verifiers, exports and reports must list them by name and never print a row. */
export const SESSION_PRIVATE_TABLES: readonly string[] = Object.freeze([SESSION_FINGERPRINT_KEY_TABLE, SESSION_LIFETIME_MARK_TABLE])

/**
 * The definitions exactly as `sqlite_schema.sql` stores them (the stored text has no `IF NOT EXISTS`). The key table is ADR-014 section 1
 * verbatim. The mark table restates section 2: one subject kind per row shape, the role rules of its "Rules by record" table, and
 * `basis` on ledger author marks only, `ledger_hw` on Plan and focus marks only. `subject_id` has no declared type so that a ledger `seq` stays an INTEGER and a Plan or focus
 * identifier stays TEXT. Triggers are part of the database, so they fire for every writer, older Loom versions included (rule 3.3).
 * A mirror in any offline verifier must copy these strings.
 */
export const SESSION_MARK_DEFINITIONS: readonly Readonly<{ type: "table" | "trigger"; name: string; tbl_name: string; sql: string }>[] = Object.freeze([
  {
    type: "table", name: SESSION_FINGERPRINT_KEY_TABLE, tbl_name: SESSION_FINGERPRINT_KEY_TABLE,
    sql: "CREATE TABLE session_fingerprint_key(singleton INTEGER PRIMARY KEY CHECK (singleton = 1), key BLOB NOT NULL CHECK (length(key) = 32), key_id BLOB NOT NULL CHECK (length(key_id) = 8))",
  },
  {
    type: "table", name: SESSION_LIFETIME_MARK_TABLE, tbl_name: SESSION_LIFETIME_MARK_TABLE,
    sql: "CREATE TABLE session_lifetime_mark(" +
      "subject TEXT NOT NULL CHECK (subject IN ('ledger','plan','focus')), " +
      "subject_id NOT NULL, " +
      "role TEXT NOT NULL, " +
      "session_id TEXT, " +
      "fp BLOB NOT NULL CHECK (typeof(fp) = 'blob' AND length(fp) = 32), " +
      "key_id BLOB NOT NULL CHECK (typeof(key_id) = 'blob' AND length(key_id) = 8), " +
      "kind TEXT NOT NULL CHECK (kind IN ('direct','copied')), " +
      "basis TEXT CHECK (basis IS NULL OR basis IN ('explicit','implicit','none')), " +
      "ledger_hw INTEGER CHECK (ledger_hw IS NULL OR (typeof(ledger_hw) = 'integer' AND ledger_hw BETWEEN 0 AND 9007199254740991)), " +
      "PRIMARY KEY (subject, subject_id, role), " +
      "CHECK (typeof(role) = 'text' AND (session_id IS NULL OR (typeof(session_id) = 'text' AND length(session_id) BETWEEN 1 AND 120)) AND (" +
      "(subject = 'ledger' AND ledger_hw IS NULL AND typeof(subject_id) = 'integer' AND subject_id BETWEEN 1 AND 9007199254740991 AND (" +
      "(role = 'author' AND session_id IS NOT NULL AND basis IS NOT NULL) OR " +
      "(role = 'selection' AND kind = 'copied' AND session_id IS NOT NULL AND basis IS NULL) OR " +
      "(substr(role,1,4) = 'ref:' AND length(role) BETWEEN 5 AND 68 AND substr(role,5) NOT GLOB '*[^A-Za-z0-9_.-]*' AND kind = 'copied' AND session_id IS NOT NULL AND basis IS NULL) OR " +
      "(role = 'reported-child' AND kind = 'direct' AND session_id IS NULL AND basis IS NULL))) OR " +
      "(subject = 'plan' AND ledger_hw IS NOT NULL AND typeof(subject_id) = 'text' AND subject_id GLOB '[1-9]*:?*' AND length(subject_id) <= 140 AND role = 'author' AND kind = 'direct' AND session_id IS NOT NULL AND basis IS NULL) OR " +
      "(subject = 'focus' AND ledger_hw IS NOT NULL AND typeof(subject_id) = 'text' AND role = 'author' AND kind = 'direct' AND session_id = subject_id AND basis IS NULL))))",
  },
  {
    type: "trigger", name: "session_lifetime_mark_focus_insert", tbl_name: "focus",
    sql: "CREATE TRIGGER session_lifetime_mark_focus_insert AFTER INSERT ON focus BEGIN DELETE FROM session_lifetime_mark WHERE subject = 'focus' AND subject_id = NEW.session_id; END",
  },
  {
    type: "trigger", name: "session_lifetime_mark_focus_update", tbl_name: "focus",
    sql: "CREATE TRIGGER session_lifetime_mark_focus_update AFTER UPDATE ON focus BEGIN DELETE FROM session_lifetime_mark WHERE subject = 'focus' AND (subject_id = OLD.session_id OR subject_id = NEW.session_id); END",
  },
  {
    type: "trigger", name: "session_lifetime_mark_focus_delete", tbl_name: "focus",
    sql: "CREATE TRIGGER session_lifetime_mark_focus_delete AFTER DELETE ON focus BEGIN DELETE FROM session_lifetime_mark WHERE subject = 'focus' AND subject_id = OLD.session_id; END",
  },
])

const normalizedSQL = (sql: string) => sql.trim().replace(/\s+/g, " ")
const withIfNotExists = (sql: string) => sql.replace(/^CREATE (TABLE|TRIGGER) /, "CREATE $1 IF NOT EXISTS ")

// ---- failure classification -----------------------------------------------------------------------------------------------------

/** SQLite primary result code of a thrown error, or undefined for anything that is not a SQLite error. */
function sqlitePrimaryCode(error: unknown): number | undefined {
  const errno = (error as { errno?: unknown } | null)?.errno
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code !== "string" || !code.startsWith("SQLITE_") || typeof errno !== "number") return undefined
  return errno & 0xff
}
const SQLITE_ERROR = 1
const SQLITE_BUSY = 5
const SQLITE_CONSTRAINT = 19
/** A failure of the tracking statement itself: a constraint, a missing or changed object, or a bind. Never I/O, full, busy or corruption. */
function isLocalTrackingFailure(error: unknown): boolean {
  const primary = sqlitePrimaryCode(error)
  if (primary === undefined) return error instanceof TypeError
  return primary === SQLITE_ERROR || primary === SQLITE_CONSTRAINT
}
/**
 * Thrown when undoing or closing a savepoint (or a transaction this module began) failed. A mark group may then be partly written inside
 * the caller's transaction, so the caller must roll that transaction back. The message is fixed; `cause` is the SQLite failure of the
 * cleanup statement and `original` the failure that made the cleanup necessary, if any. Neither names a stored value.
 */
export class SessionMarkCleanupError extends Error {
  readonly code = "SESSION_MARK_CLEANUP_FAILED"
  readonly original?: unknown
  constructor(cleanup: unknown, original?: unknown) {
    super("Session mark cleanup failed; roll the transaction back", { cause: cleanup })
    this.name = "SessionMarkCleanupError"
    if (original !== undefined) this.original = original
  }
}
/**
 * Whether SQLite itself ended the transaction, as a confirmed fact: `true` only when the adapter answers `inTransaction === false`. A probe
 * that throws is not an answer (a transient failure of it says nothing about the transaction), so it is `undefined`, and the callers below
 * treat it as a cleanup they could not confirm.
 */
function confirmedEnded(db: SQL): boolean | undefined {
  try { return db.inTransaction === false } catch { return undefined }
}
/**
 * Undoes and closes one savepoint. Never suppresses a failure. A transaction that SQLite itself already ended (full, I/O) took the
 * savepoint and every partial insert with it, so there is nothing to clean; that is only acceptable when the caller is about to
 * rethrow a mandatory failure (`endedIsFailure` false). For an optional skip the caller's record must survive, so an ended
 * transaction is a failure there. A probe of the transaction state that fails is a cleanup failure too: the savepoint is neither
 * undone nor known to be gone, so `SessionMarkCleanupError` is thrown (its `cause` is the probe's failure) and the caller must roll its
 * transaction back. Probing again would let a transient failure of the probe end the cleanup early and permit a commit of a partly written group.
 */
function unwindSavepoint(db: SQL, name: string, original: unknown, endedIsFailure: boolean): void {
  let ended: boolean
  try { ended = db.inTransaction === false } catch (probe) { throw new SessionMarkCleanupError(probe, original) }
  if (ended) {
    if (endedIsFailure) throw new SessionMarkCleanupError(new Error("transaction ended"), original)
    return
  }
  try {
    db.exec(`ROLLBACK TO ${name}`)
    db.exec(`RELEASE ${name}`)
  } catch (cleanup) { throw new SessionMarkCleanupError(cleanup, original) }
}
/**
 * Rolls back a transaction this module began. A failure other than an already-ended transaction is thrown, never swallowed, and a
 * rollback failure whose transaction state cannot be probed is not an ended transaction.
 */
function rollbackOwnTransaction(db: SQL, original: unknown): void {
  try { db.exec("ROLLBACK") } catch (cleanup) {
    if (confirmedEnded(db) !== true) throw new SessionMarkCleanupError(cleanup, original)
  }
}

// ---- schema -------------------------------------------------------------------------------------------------------------------------

export type SessionMarkSchemaState = "intact" | "absent" | "defective"
type SchemaRow = { type: string; name: string; tbl_name: string; sql: string | null }

/**
 * Compares every private object with its exact definition. `absent` means none of the five exists, which is a Store that was never
 * prepared. `defective` means some exist or differ: a missing trigger would leave a stale focus mark behind an older writer's selection,
 * so nothing may rely on marks in that Store. Nothing is repaired, dropped or rewritten here.
 */
export function inspectSessionMarkSchema(db: SQL): SessionMarkSchemaState {
  // Everything that is, or hangs on, a private object: by name, by owning table, and by this module's trigger prefix.
  const rows = db.prepare(`SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name IN (?,?,?,?,?) OR tbl_name IN (?,?) OR name GLOB 'session_lifetime_mark_*'`)
    .all(...SESSION_MARK_DEFINITIONS.map(definition => definition.name), ...SESSION_PRIVATE_TABLES) as SchemaRow[]
  if (rows.length === 0) return "absent"
  const defined = new Set(SESSION_MARK_DEFINITIONS.map(definition => definition.name))
  // SQLite's own automatic index of the composite PRIMARY KEY has no `sql`; any other object here is foreign to the definitions.
  const stray = rows.some(row => !defined.has(row.name) && !(row.type === "index" && row.sql === null && row.name.startsWith("sqlite_autoindex_") && SESSION_PRIVATE_TABLES.includes(row.tbl_name)))
  if (stray) return "defective"
  for (const definition of SESSION_MARK_DEFINITIONS) {
    const row = rows.find(candidate => candidate.name === definition.name)
    if (!row || row.type !== definition.type || row.tbl_name !== definition.tbl_name || row.sql === null || normalizedSQL(row.sql) !== normalizedSQL(definition.sql)) return "defective"
  }
  return "intact"
}

/**
 * Prepares a Store for marks, deciding from what is there before it writes anything (ADR-014 integration hold 1):
 *  - `intact`: every object exists exactly as defined. Nothing is created, no savepoint is taken and the schema generation does not move.
 *  - `defective`: some private object exists and the five are not exactly as defined (a missing trigger or table, an altered or extra
 *    object, an existing `session_lifetime_mark` that lacks `subject_id`). **Nothing is created, repaired, dropped, deleted or rewritten**,
 *    and no mark is purged: a trigger created over such a table could break every writer's ordinary focus write, and a mark that was kept
 *    only by a trigger that is gone cannot be told from a stale one, so the Store is left exactly as it is and tracking stays off for it.
 *  - `absent`, none of the five exists: the two tables and three triggers are created all or nothing, in the caller's transaction when there
 *    is one (the Store constructor's single `BEGIN IMMEDIATE`) and otherwise in their own, through a savepoint. There is no mark to purge in
 *    a Store that never had the table. The result is validated against the exact definitions **before** the savepoint is released; a
 *    local DDL failure, or anything that does not validate (another connection raced a creation), rolls the installation back whole and is
 *    `defective`. No `user_version` change.
 * The inspection is read only. A mandatory failure of it (busy, I/O, full, corruption) is rethrown with nothing changed, and so is any
 * mandatory failure of the creation, after the savepoint is rolled back; a failed rollback or release is `SessionMarkCleanupError`.
 */
export function installSessionMarkSchema(db: SQL): "intact" | "defective" {
  const found = inspectSessionMarkSchema(db)
  if (found !== "absent") return found
  db.exec(`SAVEPOINT ${SAVEPOINT_SCHEMA}`)
  let failed = false, failure: unknown, verdict: SessionMarkSchemaState = "defective"
  try {
    for (const definition of SESSION_MARK_DEFINITIONS) db.exec(withIfNotExists(definition.sql))
    verdict = inspectSessionMarkSchema(db) // Inside the savepoint: what is about to be released is what was checked.
  } catch (error) { failed = true; failure = error }
  schemaChecked.delete(db) // The schema generation may have moved and moved back; never trust an earlier answer.
  if (failed || verdict !== "intact") {
    unwindSavepoint(db, SAVEPOINT_SCHEMA, failure, false)
    if (!failed || isLocalTrackingFailure(failure)) return "defective"
    throw failure
  }
  try { db.exec(`RELEASE ${SAVEPOINT_SCHEMA}`) } catch (error) {
    unwindSavepoint(db, SAVEPOINT_SCHEMA, error, false)
    if (isLocalTrackingFailure(error)) return "defective"
    throw error
  }
  return "intact"
}

const schemaChecked = new WeakMap<SQL, { generation: number; state: SessionMarkSchemaState }>()
const schemaGeneration = (db: SQL) => (db.prepare("PRAGMA schema_version").get() as { schema_version: number }).schema_version
/** Re-inspected only when SQLite reports a new schema generation on this connection. */
function currentSchemaState(db: SQL): SessionMarkSchemaState {
  const generation = schemaGeneration(db)
  const cached = schemaChecked.get(db)
  if (cached?.generation === generation) return cached.state
  const state = inspectSessionMarkSchema(db)
  schemaChecked.set(db, { generation, state })
  return state
}

// ---- Store key K --------------------------------------------------------------------------------------------------------------------

export type SessionKeyUnavailable = "in-transaction" | "schema-unavailable" | "busy" | "storage-error" | "key-invalid"
export type SessionKeyResult =
  | Readonly<{ status: "ready"; key: Uint8Array; keyId: Uint8Array }>
  | Readonly<{ status: "off"; reason: SessionKeyUnavailable }>

/** `key_id = HMAC(K, "loom.key-id.v1")[0..8]`: the domain tag alone, no field (ADR-014 section 1). */
export function sessionKeyId(key: Uint8Array): Uint8Array {
  if (!(key instanceof Uint8Array) || key.length !== KEY_BYTES) throw new Error("A Session key must be 32 bytes")
  return Uint8Array.from(createHmac("sha256", key).update(KEY_ID_DOMAIN, "utf8").digest().subarray(0, KEY_ID_BYTES))
}
const isBytes = (value: unknown, length: number): value is Uint8Array => value instanceof Uint8Array && value.length === length

/**
 * Creates the one key row when it is missing, and loads it. ADR-014 section 1: the creating process does so when its reader is first
 * bound, in its **own** `BEGIN IMMEDIATE` (`INSERT OR IGNORE`, then `SELECT`), never nested in another Store transaction, so two
 * processes agree on one key. Every failure is optional: it turns fingerprints off for this process and never throws or touches a record
 * write; the single exception is a rollback of its own transaction that fails and leaves it open (`SessionMarkCleanupError`). A stored row whose `key_id` is not the HMAC of its key is `key-invalid`: it is never repaired or replaced (there is no
 * rotation), so older marks stay incomparable rather than different. The returned arrays are copies the caller owns and should zero.
 */
export function ensureSessionFingerprintKey(db: SQL): SessionKeyResult {
  if (db.inTransaction === true) return { status: "off", reason: "in-transaction" }
  let began = false
  try {
    if (currentSchemaState(db) !== "intact") return { status: "off", reason: "schema-unavailable" }
    db.exec("BEGIN IMMEDIATE")
    began = true
    const fresh = randomBytes(KEY_BYTES)
    try {
      db.prepare(`INSERT OR IGNORE INTO ${SESSION_FINGERPRINT_KEY_TABLE}(singleton,key,key_id) VALUES(1,?,?)`).run(fresh, sessionKeyId(fresh))
    } finally { fresh.fill(0) }
    const row = db.prepare(`SELECT key,key_id FROM ${SESSION_FINGERPRINT_KEY_TABLE} WHERE singleton=1`).get() as { key?: unknown; key_id?: unknown } | undefined
    db.exec("COMMIT")
    began = false
    if (!row || !isBytes(row.key, KEY_BYTES) || !isBytes(row.key_id, KEY_ID_BYTES)) return { status: "off", reason: "key-invalid" }
    const expected = sessionKeyId(row.key)
    if (!timingSafeEqual(expected, row.key_id)) return { status: "off", reason: "key-invalid" }
    return { status: "ready", key: Uint8Array.from(row.key), keyId: expected }
  } catch (error) {
    if (began) rollbackOwnTransaction(db, error)
    return { status: "off", reason: sqlitePrimaryCode(error) === SQLITE_BUSY ? "busy" : "storage-error" }
  }
}

// ---- marks --------------------------------------------------------------------------------------------------------------------------

export type MarkSubject = "ledger" | "plan" | "focus"
export type MarkKind = "direct" | "copied"
export type MarkBasis = "explicit" | "implicit" | "none"
/**
 * Field names match the F1 history input, so a stored mark can be handed to it unchanged. `subjectId` is the ledger `seq` (a number), the
 * Plan identifier of `planMarkSubjectId`, or the focus Session ID. `sessionId` is null only for `reported-child`.
 */
export type SessionMarkInput = Readonly<{
  subject: MarkSubject
  subjectId: number | string
  role: string
  sessionId: string | null
  fp: Uint8Array
  keyId: Uint8Array
  kind: MarkKind
  basis: MarkBasis | null
}>
/**
 * A stored mark. `ledgerHw` is the Store's highest ledger `seq` when a Plan or focus mark was written (0 for an empty ledger), and null for
 * a ledger mark. It orders a Plan revision or a selection against ledger rows (section 4, "Bounds"); it is not fingerprint data. A
 * writer never supplies it: `writeSessionMarks` reads it in the writing transaction.
 */
export type SessionMark = SessionMarkInput & Readonly<{ ledgerHw: number | null }>
export type MarkSkipReason = "invalid-mark" | "schema-unavailable" | "subject-missing" | "session-mismatch" | "not-in-transaction" | "constraint" | "bind"
export type MarkWriteResult = Readonly<{ status: "written"; count: number }> | Readonly<{ status: "skipped"; reason: MarkSkipReason }>

/**
 * ADR-014 names the Plan subject "the Plan's Action ID and revision" without a wire form. An Action ID may contain `:` (`uid`), a
 * revision is only digits, so `<revision>:<action_id>` splits at the first `:` and is injective. A revision is at least 1: the empty
 * virtual Plan 0 is never stored.
 */
export function planMarkSubjectId(actionId: string, revision: number): string {
  uid(actionId, "action id")
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("A Plan revision must be a positive integer")
  return `${revision}:${actionId}`
}

const ROLE_REFERENCE = /^ref:[A-Za-z0-9_.-]{1,64}$/
const PLAN_SUBJECT = /^[1-9][0-9]*:[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/
const usableId = (value: unknown): value is string => {
  try { uid(value); return true } catch { return false }
}
/**
 * Pure; mirrors the table's CHECKs so an invalid mark is refused before any statement runs. `stored` accepts what the table can hold
 * (including the F3b `reported-child` role and a `ledgerHw`); a write accepts only the F3a roles and never a caller-supplied `ledgerHw`,
 * except that `reportedChild` (set only by `writeReportedChildSessionMark`) also accepts the one `reported-child` shape.
 */
function validMark(mark: unknown, stored = false, reportedChild = false): mark is SessionMark {
  if (typeof mark !== "object" || mark === null) return false
  const { subject, subjectId, role, sessionId, fp, keyId, kind, basis, ledgerHw } = mark as Partial<Record<keyof SessionMark, unknown>>
  if (!isBytes(fp, FP_BYTES) || !isBytes(keyId, KEY_ID_BYTES) || (kind !== "direct" && kind !== "copied")) return false
  if (basis !== null && basis !== "explicit" && basis !== "implicit" && basis !== "none") return false
  if (typeof role !== "string" || (sessionId !== null && !usableId(sessionId))) return false
  const hwOk = (needed: boolean) => stored ? (needed ? Number.isSafeInteger(ledgerHw) && (ledgerHw as number) >= 0 : ledgerHw === null) : ledgerHw === undefined
  if (subject === "ledger") {
    if (typeof subjectId !== "number" || !Number.isSafeInteger(subjectId) || subjectId < 1 || !hwOk(false)) return false
    if (role === "author") return sessionId !== null && basis !== null
    if (role === "selection" || ROLE_REFERENCE.test(role)) return kind === "copied" && sessionId !== null && basis === null
    return (stored || reportedChild) && role === "reported-child" && kind === "direct" && sessionId === null && basis === null
  }
  if (subject === "plan") return typeof subjectId === "string" && subjectId.length <= 140 && PLAN_SUBJECT.test(subjectId) && role === "author" && kind === "direct" && sessionId !== null && basis === null && hwOk(true)
  if (subject === "focus") return usableId(subjectId) && role === "author" && kind === "direct" && sessionId === subjectId && basis === null && hwOk(true)
  return false
}

/**
 * The mark must describe a subject that exists now, and an `author` mark must name the Session that wrote that subject: the ledger row's
 * `session_id`, the Plan revision's `saved_by.session_id`, or (for focus) the focus row's own Session. Reference, selection and copied
 * marks name other Sessions by design and are only bound to the subject's existence. A subject that records no Session, or another one,
 * is a mismatch: an author mark must never attribute a record to a Session that did not write it.
 */
function subjectCheck(db: SQL, mark: SessionMarkInput): "ok" | "subject-missing" | "session-mismatch" {
  const author = mark.role === "author"
  if (mark.subject === "ledger") {
    const row = db.prepare("SELECT session_id FROM ledger WHERE seq=?").get(mark.subjectId) as { session_id?: unknown } | undefined
    if (!row) return "subject-missing"
    return author && row.session_id !== mark.sessionId ? "session-mismatch" : "ok"
  }
  if (mark.subject === "plan") {
    const [revision, ...rest] = (mark.subjectId as string).split(":")
    const row = db.prepare("SELECT CASE WHEN json_valid(data) THEN json_extract(data,'$.saved_by.session_id') END AS saved_by FROM plans WHERE action_id=? AND revision=?").get(rest.join(":"), Number(revision)) as { saved_by?: unknown } | undefined
    if (!row) return "subject-missing"
    return author && row.saved_by !== mark.sessionId ? "session-mismatch" : "ok"
  }
  // A cleared selection stores the JSON text `null` and has no mark (rule 3.3): only a live selection can be described.
  return db.prepare("SELECT 1 FROM focus WHERE session_id=? AND data<>'null'").get(mark.subjectId) ? "ok" : "subject-missing"
}

/**
 * Writes the marks of one record, all or none, in a nested savepoint, so it works under a caller's transaction and in autocommit.
 * Call it in the record's own write transaction, right after the INSERT that produced the subject (the ledger `seq` is the rowid of that
 * same insert: the caller must take it before any other insert on the connection). A focus mark is only written after the focus row
 * changed in the same transaction; the triggers have already removed the previous mark.
 *
 * A Plan or focus mark carries `ledger_hw`, the Store's highest ledger `seq`, read here, inside the savepoint. It places the save
 * exactly against ledger rows only if it is read in the same write transaction as the save, so those marks are refused
 * (`not-in-transaction`) when the caller has no transaction open: an autocommit write would read it after the save had committed.
 * The caller must not insert ledger rows between the save and this call.
 *
 * Optional failures return `skipped` with a fixed reason and leave nothing behind; the caller keeps its record. Mandatory SQLite
 * failures are rethrown after the savepoint is rolled back. If the rollback or release itself fails, `SessionMarkCleanupError` is
 * thrown instead, never a `skipped` result, and the caller must roll its transaction back. Existing rows are never replaced. Call it once per
 * group of marks that must stand or fall together; independent marks use separate calls. The F3b `reported-child` mark is refused here:
 * its one entry point is `writeReportedChildSessionMark`.
 */
export function writeSessionMarks(db: SQL, marks: readonly SessionMarkInput[]): MarkWriteResult {
  return writeMarkGroup(db, marks, false)
}

/**
 * ADR-014 F3b: the one `reported-child` mark of a finish row, through the same savepoint, schema check, subject check and failure
 * classes as every other mark. The mark is `direct`, names no Session (`session_id` NULL, so the child appears only inside `fp`) and has no
 * `basis` or `ledger_hw`. Any other role is refused (`invalid-mark`), so this is not a way to write an F3a role. The caller is
 * `src/reported-child-mark.ts`, which decides whether the row is an exact `subagent` finish.
 */
export function writeReportedChildSessionMark(db: SQL, mark: SessionMarkInput): MarkWriteResult {
  if (typeof mark !== "object" || mark === null || mark.role !== "reported-child") return { status: "skipped", reason: "invalid-mark" }
  return writeMarkGroup(db, [mark], true)
}

function writeMarkGroup(db: SQL, marks: readonly SessionMarkInput[], reportedChild: boolean): MarkWriteResult {
  if (!Array.isArray(marks) || marks.length < 1 || marks.length > MAX_MARKS_PER_CALL || !marks.every(mark => validMark(mark, false, reportedChild))) return { status: "skipped", reason: "invalid-mark" }
  const keys = marks.map(mark => `${mark.subject}\0${typeof mark.subjectId}\0${mark.subjectId}\0${mark.role}`)
  if (new Set(keys).size !== keys.length) return { status: "skipped", reason: "invalid-mark" }
  const needsHighWater = marks.some(mark => mark.subject !== "ledger")
  // Read before the savepoint: a savepoint opened in autocommit would itself start a transaction and hide that there was none.
  if (needsHighWater && db.inTransaction !== true) return { status: "skipped", reason: "not-in-transaction" }
  db.exec(`SAVEPOINT ${SAVEPOINT_MARKS}`)
  const abandon = (reason: MarkSkipReason, original?: unknown): MarkWriteResult => {
    unwindSavepoint(db, SAVEPOINT_MARKS, original, true) // Throws if it cannot: a partly written group must not look skipped.
    return { status: "skipped", reason }
  }
  try {
    if (currentSchemaState(db) !== "intact") return abandon("schema-unavailable")
    let highWater: number | null = null
    if (needsHighWater) {
      highWater = (db.prepare("SELECT COALESCE(MAX(seq),0) AS hw FROM ledger").get() as { hw?: unknown } | undefined)?.hw as number | null
      if (typeof highWater !== "number" || !Number.isSafeInteger(highWater) || highWater < 0) return abandon("schema-unavailable")
    }
    for (const mark of marks) {
      const subject = subjectCheck(db, mark)
      if (subject !== "ok") return abandon(subject)
      db.prepare(`INSERT INTO ${SESSION_LIFETIME_MARK_TABLE}(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES(?,?,?,?,?,?,?,?,?)`)
        .run(mark.subject, mark.subjectId, mark.role, mark.sessionId, mark.fp, mark.keyId, mark.kind, mark.basis, mark.subject === "ledger" ? null : highWater)
    }
    db.exec(`RELEASE ${SAVEPOINT_MARKS}`)
    return { status: "written", count: marks.length }
  } catch (error) {
    if (error instanceof SessionMarkCleanupError) throw error
    if (!isLocalTrackingFailure(error)) {
      unwindSavepoint(db, SAVEPOINT_MARKS, error, false)
      throw error
    }
    const primary = sqlitePrimaryCode(error)
    return abandon(primary === SQLITE_CONSTRAINT ? "constraint" : primary === undefined ? "bind" : "schema-unavailable", error)
  }
}

export type StoredMark = { status: "absent" } | { status: "malformed" } | { status: "present"; mark: SessionMark }
/**
 * Exact-key read of one mark, for a copy within the writing transaction (a start's selection mark copies the current focus mark; a
 * finish copies its start's marks). A row whose shape is not exactly what `writeSessionMarks` accepts is `malformed`, never a value.
 * It does not enumerate, join or classify; history and classification are F1 and the held routes.
 */
export function readSessionMark(db: SQL, subject: MarkSubject, subjectId: number | string, role: string): StoredMark {
  if (currentSchemaState(db) !== "intact") return { status: "absent" }
  const row = db.prepare(`SELECT subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw FROM ${SESSION_LIFETIME_MARK_TABLE} WHERE subject=? AND subject_id=? AND role=?`)
    .get(subject, subjectId, role) as Record<string, unknown> | undefined
  if (!row) return { status: "absent" }
  const mark = { subject: row.subject, subjectId: row.subject_id, role: row.role, sessionId: row.session_id, fp: row.fp, keyId: row.key_id, kind: row.kind, basis: row.basis, ledgerHw: row.ledger_hw }
  return validMark(mark, true) ? { status: "present", mark } : { status: "malformed" }
}
