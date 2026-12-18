/**
 * ADR-014 F3a, Store-side capture plumbing only (rules 3.1 to 3.3, "Rules by record"): what the Store writes beside a record, a selection
 * or a Plan revision when a caller **explicitly supplies** private marks. DEFAULT OFF and NOT ACTIVATED in any installed build.
 *
 *  - Every Store entry point takes its marks as an optional last argument. Omitted, the Store runs exactly the statements it ran before:
 *    no savepoint, no schema probe, no mark read. Nothing constructs a capture argument outside tests and the qualification-only owner
 *    binding (`src/session-mark-owner.ts`, imported by no production source): no plugin handler, hook, capability or startup step does.
 *    The private objects are created by `installSessionMarkSchema`, which only the Store constructor's opt-in
 *    (`new Store(db, scope, refuse, { sessionMarks: "install" })`, through `installSessionMarksForStore`) calls, inside its one transaction.
 *    A Store constructed without the opt-in, which is every production Store, creates nothing and records exactly as before (a capture
 *    on it writes no mark).
 *  - The Store never reads a native record, a slug or a key. The caller supplies the author's fingerprint and key ID (F1 computes them,
 *    F2 reads the inputs); a mark of a different record is copied from the Store's own earlier mark, never recomputed.
 *  - Marks are written in the record's own write transaction through `writeSessionMarks`, so a mandatory failure (busy, I/O, full,
 *    corruption) fails the whole write as it would without tracking, and an optional one keeps the record. A failed savepoint cleanup is
 *    `SessionMarkCleanupError` there; here it becomes `SessionMarkWriteError`, whose message is fixed and which carries no `cause`, so
 *    neither a SQLite message nor a wrapped value leaves the Store. The Store's own transaction then rolls the whole write back.
 *  - Capture needs a retirable adapter (`RetirableSQL`). If that rollback cannot be confirmed, `containUnconfirmedRollback` retires the
 *    shared adapter so the possibly open write transaction cannot be reused or keep its lock; on a non-retirable adapter the caller's
 *    marks are ignored and the Store writes exactly as it did without them.
 *
 * Collaboration records (`src/collaboration.ts`) take the same optional last argument. Rule 3.5 separates the actor, the only Session that
 * gets a direct `author` mark, from the origins a record names, which get only a copied `ref:<field>` mark from a closed list
 * (`copyReferenceMarks`). A system record has no actor and takes only those copies.
 *
 * Not covered here, and why (ADR-014 section 2): the reported-child mark (F3b) and every reader or route.
 */
import { timingSafeEqual } from "node:crypto"
import type { Focus } from "./model.js"
import {
  SessionMarkCleanupError, ensureSessionFingerprintKey, installSessionMarkSchema, planMarkSubjectId, readSessionMark, writeSessionMarks,
  type MarkBasis, type MarkWriteResult, type SessionKeyResult, type SessionMark, type SessionMarkInput, type StoredMark,
} from "./session-lifetime-marks.js"
import type { RetirableSQL, SQL } from "./store.js"

export type { SessionKeyResult }

const FP_BYTES = 32
const KEY_ID_BYTES = 8

/** The author's own fingerprint at the event, and the key that made it. Synthetic in this slice; F1 computes real ones. */
export type SessionMarkAuthor = Readonly<{ fp: Uint8Array; keyId: Uint8Array }>
/**
 * Tracking is on for this event. `author` is absent when no fingerprint was obtained (an optional miss): the record is still written, no
 * direct mark exists and nothing is blocked (rule 3.3, "Nothing else blocks"). A mismatch evaluates only the author's fingerprint against
 * the current selection mark.
 */
export type SessionMarkCapture = Readonly<{ author?: SessionMarkAuthor }>
/**
 * For an ordinary record. `provenance` is how the caller obtained the Action: `explicit` when the call named `action_id` (the author's
 * own act: never checked, never inherited), `implicit` when the saved selection was applied (checked, and copied as the record's
 * selection mark). Only the caller knows which; the Store never infers it.
 */
export type RecordMarkCapture = SessionMarkCapture & Readonly<{ provenance: "explicit" | "implicit" }>
/** A finish copies its start's marks. It takes no fingerprint: a delayed finish must never acquire a replacement's mark. */
export type FinishMarkCapture = Readonly<{ copy: true }>
/**
 * For a record with no actor (rule 3.5: `agent` is `system`, so its row `session_id` names an origin, not an author). It carries no
 * fingerprint: such a record gets no `author` mark and no `basis`, only the permitted copies of the origins it names.
 */
export type OriginMarkCapture = Readonly<{ copy: true }>
/**
 * The closed list of `data` members that name an earlier record whose author is an origin (rule 3.5): `question_id` of an answer, of a
 * respondent binding and of an answer-resume annotation, and `answer_id` of an answer-resume annotation. Each becomes the role
 * `ref:<field>`. No other field has a role: a Session ID in data is an arbitrary ID, an array such as `evidence_ids` names no single
 * origin and `previous_report_id` is not listed. Extending the list needs an ADR amendment, so the type is the whole vocabulary.
 */
export type ReferenceField = "question_id" | "answer_id"
/** `recordId` is the exact ledger ID of the earlier record that this write's own validation already read in the same transaction. */
export type ReferenceSource = Readonly<{ field: ReferenceField; recordId: string }>

/** Fixed text appended to the existing scope error when an implicit selection was blocked (rule 3.3). It discloses no mark or reason. */
export const SELECTION_NOT_APPLIED = "the saved selection was not applied; name action_id or select again"

/**
 * A failure of the mark step that the Store must not hide. The message is fixed and there is no `cause` or wrapped value. It never says
 * the write was rolled back: the Store's transaction does that after this is thrown, and `rollback-unconfirmed` is thrown instead when
 * that rollback itself failed, so a caller never reads a rollback claim the Store could not make.
 */
export class SessionMarkWriteError extends Error {
  readonly code: "SESSION_MARK_WRITE_FAILED" | "SESSION_MARK_ROLLBACK_UNCONFIRMED"
  constructor(rollback: "none" | "rollback-unconfirmed" = "none") {
    super(rollback === "none" ? "Session mark cleanup failed" : "Session mark cleanup failed and the rollback was not confirmed")
    this.code = rollback === "none" ? "SESSION_MARK_WRITE_FAILED" : "SESSION_MARK_ROLLBACK_UNCONFIRMED"
    this.name = "SessionMarkWriteError"
  }
}

/** Whether `db` can carry mark capture: only a retirable adapter can be taken out of service when a rollback cannot be confirmed. */
export const markCaptureAvailable = (db: SQL): db is RetirableSQL => typeof (db as Partial<RetirableSQL>).retire === "function"

/**
 * The one failure path of every mark-bearing write transaction (the Store's, and the Collaboration's when it is wired, through
 * `Store.containUnconfirmedRollback()`, which supplies the adapter and the witness): call it when the transaction's ROLLBACK threw
 * after a `SessionMarkWriteError`, and throw what it returns. It never throws, reads only `inTransaction` and writes only through
 * `retire`.
 *
 *  - The transaction is confirmed ended (`inTransaction === false`): SQLite ended it, so nothing is uncommitted, no lock is held and
 *    the adapter stays in service. The fixed `SESSION_MARK_WRITE_FAILED` is returned.
 *  - Anything else, including a getter that throws: whether the write is uncommitted and whether the write lock is held is unknown.
 *    The adapter is retired (latch, then one force-close, which releases the lock; every sharer then fails closed), the private witness
 *    is invalidated whatever the write was (a selection or a Plan revision has no ledger row to make the witness distrust it), and the
 *    fixed `SESSION_MARK_ROLLBACK_UNCONFIRMED` is returned. Nothing reopens or retries.
 *
 * `invalidateWitness` is the owner's way to distrust its witness; a failure of it is swallowed, as the retirement already fails closed.
 */
export function containUnconfirmedRollback(db: SQL, invalidateWitness: (reason: string) => void): SessionMarkWriteError {
  return containUnclosedTransaction(db, invalidateWitness) === "ended" ? new SessionMarkWriteError() : new SessionMarkWriteError("rollback-unconfirmed")
}

/** What the neutral core found: the transaction is confirmed over (`ended`), or the shared adapter was retired and the witness invalidated (`retired`). */
export type TransactionContainment = "ended" | "retired"

/**
 * The error-neutral core of the containment, and its only implementation: the mark path above maps its two outcomes to its fixed errors, and
 * the Session roots source bridge reaches it through `Store.containUnclosedTransaction()` for a read transaction it began and could not end.
 * It never throws, reads only `inTransaction` and writes only through `retire`, and it decides nothing about whose transaction it is: the
 * caller calls it only for a transaction it began itself.
 *
 *  - `inTransaction === false`: the transaction is over. Nothing is retired, nothing is invalidated, the adapter stays in service.
 *  - Anything else, a getter that throws or answers `undefined` included: whether a lock is held (and what is uncommitted) is unknown, so
 *    the adapter is retired (latch, then one force-close; every sharer fails closed) and the witness is invalidated. Nothing reopens or
 *    retries. A second call finds the adapter retired, its getter throwing, and retires again, which is idempotent.
 */
export function containUnclosedTransaction(db: SQL, invalidateWitness: (reason: string) => void): TransactionContainment {
  let ended = false
  try { ended = db.inTransaction === false } catch { /* An adapter that cannot report is not a confirmation. */ }
  if (ended) return "ended"
  try { (db as Partial<RetirableSQL>).retire?.() } catch { /* retire never throws; a foreign one must not replace the caller's own refusal. */ }
  try { invalidateWitness("rollback-unconfirmed") } catch { /* The adapter is already retired. */ }
  return "retired"
}

/** What `ownedReadTransaction` throws when it refuses or cannot release a value (ADR-016, OC-003): fixed message, no cause, no SQLite text, ID or value. */
export class OwnerReadUnavailable extends Error {
  constructor() {
    super("The Loom Store cannot isolate this read")
    this.name = "OwnerReadUnavailable"
  }
}
/** Names the savepoint of every `ownedReadTransaction` call in the process; never reset or reused. */
let ownedReadSequence = 0

/**
 * ADR-016, the one neutral owned-read core: the outermost read transaction of an isolated owner answer on the shared Store connection. Two bindings
 * only: `Store.ownerRead` and the Session roots source bridge's `decide`. `contain` is the owner's `Store.containUnclosedTransaction()` (bound to the
 * same Store as `db`); it is called at most once, only for a transaction this call began and could not confirm ended.
 *
 *  - Refused with no statement, as `OwnerReadUnavailable`, when `db` cannot be retired (an unclosed transaction there could not be contained) or
 *    `db.inTransaction` is not exactly `false`: true is another transaction (foreign, busy or leaked); `undefined` or a throwing getter, a retired
 *    adapter included, is a connection that cannot say. So the core is outermost-only and never joins, ends or contains a transaction it did not begin.
 *  - Opens `SAVEPOINT loom_owner_txn_<n>`. The connection had no transaction, so this begins it, and the first read inside fixes the snapshot.
 *  - Runs `read` synchronously (a thenable result is a failure and is never returned), then `RELEASE`s that exact name. The exact name ends the
 *    transaction and every savepoint nested in it, including one a nested `withOwnerSnapshots` left behind when its own cleanup failed; and it fails
 *    when the transaction was lost inside `read`, even if a nested savepoint opened a new one afterwards, because the name is gone.
 *  - Returns the value only if that `RELEASE` succeeded and the connection then reports no transaction.
 *  - Any other end rolls back, once more if the state is still not `false`, and only if it still is not `false` calls `contain()` once. A throw or an
 *    unexpected answer of `contain` is no confirmation and changes nothing here: the owner's own containment has already decided what to retire.
 *    When `read` threw, that error is rethrown after the end (a `RangeError` contract error stays visible); every other failure is `OwnerReadUnavailable`.
 *    Nothing reopens or retries.
 */
export function ownedReadTransaction<T>(db: SQL, contain: () => TransactionContainment, read: () => T): T {
  let state: unknown
  try { state = db.inTransaction } catch { /* A connection that cannot say is not free. */ }
  if (!markCaptureAvailable(db) || state !== false) throw new OwnerReadUnavailable()
  const name = `loom_owner_txn_${++ownedReadSequence}`
  let thrown: { error: unknown } | undefined
  try {
    db.exec(`SAVEPOINT ${name}`)
    let value: T
    try { value = read() } catch (error) { thrown = { error }; throw error }
    if (typeof (value as { then?: unknown } | null | undefined)?.then === "function") throw new OwnerReadUnavailable()
    db.exec(`RELEASE ${name}`)
    if (db.inTransaction === false) return value
  } catch { /* Every failure takes the one end below. */ }
  const closed = (): boolean => { try { return db.inTransaction === false } catch { return false } }
  let confirmed = false
  for (let attempt = 0; attempt < 2 && !confirmed; attempt++) {
    try { db.exec("ROLLBACK") } catch { /* The state is read next. */ }
    confirmed = closed()
  }
  if (!confirmed) try { contain() } catch { /* No confirmation either way; the owner's containment has run or failed closed. */ }
  if (thrown) throw thrown.error
  throw new OwnerReadUnavailable()
}

/**
 * Whether a Store carries the private mark objects, as a fixed code and nothing else (ADR-014 integration hold 1, "Installation failure"):
 *  - `not-requested`: the Store was constructed without the opt-in, which is every production Store. It created nothing.
 *  - `installed`: every object is present and exactly as defined; the generation the constructor published already includes them.
 *  - `off`: tracking is off for this Store, which opens and writes records exactly as before. `adapter`: the connection cannot be retired, so
 *    marks could never be written and nothing was created. `defective`: some private object exists and the five are not exactly as defined
 *    (inspected before any statement that writes, so nothing was created, repaired, dropped, deleted or purged), or a creation failed
 *    locally and was rolled back. `storage`: a mandatory failure inside the installation while the constructor's transaction was still open;
 *    the installation savepoint, if one was taken, was rolled back. Nothing is repaired, dropped or rewritten, and the next open tries again.
 */
export type SessionMarkInstall =
  | Readonly<{ status: "not-requested" }>
  | Readonly<{ status: "installed" }>
  | Readonly<{ status: "off"; reason: "adapter" | "defective" | "storage" }>

/**
 * The Store constructor's opt-in installation. Call it only inside the constructor's single `BEGIN IMMEDIATE`, after the existing DDL and
 * before the schema generation is read, so that the installing connection publishes a generation that already includes the objects, and an
 * intact Store runs no DDL and keeps its generation.
 *
 * Only a failure that leaves the transaction in an unknown state fails the constructor, as its own storage failures do: a failed savepoint
 * cleanup or an adapter that cannot report the state (`SessionMarkWriteError`, fixed text and no nested error) and a transaction that SQLite
 * itself already ended (the original error passes). The constructor then ends in the Store's shared containment (`Store.failTransaction`):
 * an ended transaction keeps the error, and a rollback that is not confirmed retires the adapter, so a failed constructor never leaves the
 * write lock behind. A mandatory failure that left the transaction open has been rolled back to the installation savepoint by the installer
 * (or never started one: the inspection is read only), so the Store opens with tracking off.
 */
export function installSessionMarksForStore(db: SQL): SessionMarkInstall {
  if (!markCaptureAvailable(db)) return { status: "off", reason: "adapter" }
  try {
    return installSessionMarkSchema(db) === "intact" ? { status: "installed" } : { status: "off", reason: "defective" }
  } catch (error) {
    if (error instanceof SessionMarkCleanupError) throw new SessionMarkWriteError()
    let open: boolean | undefined
    try { open = db.inTransaction } catch { /* Unknown below. */ }
    if (open === false) throw error // SQLite ended the transaction: the original error, as the constructor's own storage failures.
    if (open !== true) throw new SessionMarkWriteError() // Unknown: fixed text, no nested error; the Store's containment decides.
    return { status: "off", reason: "storage" }
  }
}

/**
 * ADR-014 section 1: creates the one key row if it is missing and loads it, in the helper's own transaction, never nested. Call it only for
 * a Store that is `installed`. Every ordinary failure is a fixed `off` reason. A rollback of that transaction that failed and left it open
 * is the one exception: `contain` (the Store's `containUnconfirmedRollback`) decides whether the adapter must be retired, and its fixed
 * error is thrown, so a caller never gets a connection that may still hold the write lock back as in service.
 */
export function loadSessionKey(db: SQL, contain: () => SessionMarkWriteError): SessionKeyResult {
  try { return ensureSessionFingerprintKey(db) } catch (error) {
    if (error instanceof SessionMarkCleanupError) throw contain()
    throw error
  }
}

/** Converts the helper's cleanup failure, whose `cause` and `original` are nested errors, into the fixed error. Everything else passes. */
function sanitized<T>(step: () => T): T {
  try { return step() } catch (error) {
    if (error instanceof SessionMarkCleanupError) throw new SessionMarkWriteError()
    throw error
  }
}
const validBytes = (value: unknown, length: number): value is Uint8Array => value instanceof Uint8Array && value.length === length
const validAuthor = (author: SessionMarkAuthor | undefined): author is SessionMarkAuthor => !!author && validBytes(author.fp, FP_BYTES) && validBytes(author.keyId, KEY_ID_BYTES)
const equalBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && timingSafeEqual(a, b)
const sameFocus = (a: Focus, b: Focus) => a.action_id === b.action_id && a.node_id === b.node_id

/**
 * The ledger `seq` of a row of this transaction (the one just inserted, or the start a finish pairs with), found by its unique ID, so the
 * answer never depends on `last_insert_rowid` or on what else inserted. A missing row is not an optional miss: the Store would have a
 * record it cannot describe, so the write fails.
 */
function ledgerSeq(db: SQL, id: string): number {
  const row = db.prepare("SELECT seq FROM ledger WHERE id=?").get(id) as { seq?: unknown } | undefined
  if (!row || typeof row.seq !== "number" || !Number.isSafeInteger(row.seq) || row.seq < 1) throw new Error("Inserted ledger row unavailable")
  return row.seq
}
const copyOf = (seq: number, role: string, mark: SessionMark): SessionMarkInput =>
  ({ subject: "ledger", subjectId: seq, role, sessionId: mark.sessionId, fp: mark.fp, keyId: mark.keyId, kind: "copied", basis: role === "author" ? mark.basis : null })

export type ImplicitSelection = Readonly<{ blocked: boolean; mark?: SessionMark }>

/**
 * Rule 3.3. The saved selection `applied` was read by the caller; it is judged only if it is still the Store's current selection, in
 * this write transaction (`current`), because the focus mark describes the current selection write and nothing older. Then:
 *  - `blocked`: a focus mark M exists and is well formed, the author fingerprint is valid, both carry the same key ID and they differ.
 *    Nothing else blocks: no M (an older writer's focus write removed it), no author fingerprint, another key, a selection that changed
 *    since the caller read it, or a malformed row. The selection then applies and its tie stays unestablished.
 *  - `mark`: M, to be copied as the record's selection mark. Never present when blocked or when the selection is not the current one.
 */
export function implicitSelection(db: SQL, session: string, author: SessionMarkAuthor | undefined, applied: Focus | undefined, current: Focus | undefined): ImplicitSelection {
  if (!applied || !current || !sameFocus(applied, current)) return { blocked: false }
  const stored: StoredMark = sanitized(() => readSessionMark(db, "focus", session, "author"))
  if (stored.status !== "present") return { blocked: false }
  const mark = stored.mark
  const mismatch = validAuthor(author) && equalBytes(author.keyId, mark.keyId) && !equalBytes(author.fp, mark.fp)
  return mismatch ? { blocked: true } : { blocked: false, mark }
}

const write = (db: SQL, marks: readonly SessionMarkInput[]): MarkWriteResult => sanitized(() => writeSessionMarks(db, marks))

/**
 * The marks of a record written directly: the author's (with its `basis`) and, when an implicit selection was applied, a copy of the
 * selection mark. Each is its own group, because each stands or falls alone: a missing author fingerprint never withholds the copy, and
 * an optional failure of one never removes the other.
 */
export function writeRecordMarks(db: SQL, recordId: string, session: string, author: SessionMarkAuthor | undefined, basis: MarkBasis, selection: SessionMark | undefined): void {
  const seq = ledgerSeq(db, recordId)
  if (validAuthor(author)) write(db, [{ subject: "ledger", subjectId: seq, role: "author", sessionId: session, fp: author.fp, keyId: author.keyId, kind: "direct", basis }])
  if (selection) write(db, [copyOf(seq, "selection", selection)])
}

/**
 * The origins a record names (rule 3.5): for each permitted `ref:<field>`, a copy of the source record's `author` mark, and nothing else.
 *  - Only the `author` mark of the source is taken, never its `selection` or `ref:` marks, so links never chain.
 *  - A source with no row, no mark or a malformed mark copies as missing. Nothing stands in for it: not the actor's mark, not the focus
 *    mark and not a fresh read.
 *  - Each copy is its own group and stands alone, whether or not the record has an author mark, and a failed copy never removes
 *    another mark. A field outside the closed list is skipped, so an untyped caller cannot add a role.
 */
export function copyReferenceMarks(db: SQL, recordId: string, sources: readonly ReferenceSource[]): void {
  const seq = ledgerSeq(db, recordId)
  for (const { field, recordId: sourceId } of sources) {
    if (field !== "question_id" && field !== "answer_id") continue
    const source = db.prepare("SELECT seq FROM ledger WHERE id=?").get(sourceId) as { seq?: unknown } | undefined
    if (!source || typeof source.seq !== "number" || !Number.isSafeInteger(source.seq) || source.seq < 1) continue
    const stored = sanitized(() => readSessionMark(db, "ledger", source.seq as number, "author"))
    if (stored.status === "present") write(db, [copyOf(seq, `ref:${field}`, stored.mark)])
  }
}

/**
 * A finish matched to its start copies the start's author mark (with its basis) and selection mark, never re-reading either. A mark the
 * start does not have, or whose row is malformed, copies as missing. Call it only for a matched finish: an unmatched one has no origin.
 */
export function copyStartMarks(db: SQL, startId: string, finishId: string): void {
  const startSeq = ledgerSeq(db, startId), finishSeq = ledgerSeq(db, finishId)
  for (const role of ["author", "selection"] as const) {
    const stored = sanitized(() => readSessionMark(db, "ledger", startSeq, role))
    if (stored.status === "present") write(db, [copyOf(finishSeq, role, stored.mark)])
  }
}
/** A direct focus mark for the selection this transaction just wrote. Absent author: none (the triggers already removed the old mark). */
export function writeFocusMark(db: SQL, session: string, author: SessionMarkAuthor | undefined): void {
  if (!validAuthor(author)) return
  write(db, [{ subject: "focus", subjectId: session, role: "author", sessionId: session, fp: author.fp, keyId: author.keyId, kind: "direct", basis: null }])
}

/** A direct author mark for the Plan revision this transaction just saved. It carries `ledger_hw`, read by the writer in this transaction. */
export function writePlanMark(db: SQL, actionId: string, revision: number, session: string | undefined, author: SessionMarkAuthor | undefined): void {
  if (!session || !validAuthor(author)) return
  write(db, [{ subject: "plan", subjectId: planMarkSubjectId(actionId, revision), role: "author", sessionId: session, fp: author.fp, keyId: author.keyId, kind: "direct", basis: null }])
}
