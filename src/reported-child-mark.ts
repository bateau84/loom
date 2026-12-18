/**
 * ADR-014 slice F3b (ADR-014 section 7, "Capture authority"; ARS-023 `ee077e9` B9 "Reported-child mark", H15 and D27 W1 to W7): the
 * reported-child mark, written at the exact SUCCESS `subagent` finish only. Isolated preparation: DEFAULT OFF and NOT ACTIVATED.
 *
 * What it is. One private row, `('ledger', <finish seq>, 'reported-child', 'direct', session_id NULL, basis NULL, ledger_hw NULL)`,
 * whose `fp` is the keyed fingerprint of the child the finish reported. The mark's subject is the finish row, never the child, and the
 * child appears only inside `fp`: no raw ID, slug, creation time, receipt or candidate list is stored, logged or returned here.
 *
 * What it is not.
 *  - It does not read a native record, a slug, a key or the reader. The caller supplies `{ fp, keyId }`: the fingerprint of the
 *    reported child ONLY (never the parent's), computed by F1 from a slug that F2's guarded `reported-child` lookup returned for a
 *    child and a parent that were both admitted independently in one snapshot, coherent with their native creation times. This module
 *    cannot check that provenance and never infers a candidate from a payload; it only refuses a supply that cannot belong to this finish.
 *    Anything else the caller attaches to the supply (an ID, a slug, a time) is not read and not stored.
 *  - It does not subscribe to progress events (C2), run during a dashboard read, change a permission, list a capability or start anything.
 *    Its one caller is `Store.finishObservation`, inside the finish's own write transaction, and only when a capture argument carries
 *    `reportedChild`. Nothing constructs that argument in production yet: the plugin handler that does is the F3a activation owner's.
 *
 * Success only (ARS-023 amendment 5, H15). The lookup key is `result.metadata.sessionID` of a COMPLETED call as Loom's after-hook sees it
 * (H6), and nothing else: not `output.metadata`, not the result's content, not any text that names a Session. A failed call is never a
 * candidate: no stock failure carries `error.metadata` on either pinned build, so there is no error source, no error branch and no
 * switch to turn one on. `reportedChildLookupKey` returns nothing for an event that is not completed, whatever metadata it carries, so
 * no lookup is made for it; the writer refuses a finish whose stored status is not `completed`, whatever was supplied; and the failed
 * finish itself is recorded exactly as before, with its unpaired or paired attribution and its copied author marks.
 *
 * The finish must be exact, read from the STORED rows in the transaction that wrote it, never from what a caller says:
 *  - an `observation` finish of the tool `subagent` whose status is `completed`;
 *  - paired by the Store to exactly one start (`attribution = captured-at-start`, a `start_id`), and that start is a `subagent` start
 *    of the same Session with the same correlation key, message and call. An unmatched finish has no author mark, so ARS-023 B6 could
 *    never bind it; keeping a private derivative for it would be retention with no use.
 * Anything else, including an optional failure of the mark insert, returns `skipped` with a fixed word and leaves the finish written.
 * A mandatory failure (busy, I/O, full, corruption) fails the whole finish exactly as it would without tracking; a savepoint whose
 * cleanup failed becomes the fixed `SessionMarkWriteError`, which makes the Store roll back and, if it cannot confirm that, retire its
 * adapter (ADR-014 F3a containment).
 */
import { uid } from "./model.js"
import type { SessionFingerprint } from "./session-fingerprint.js"
import { SessionMarkCleanupError, writeReportedChildSessionMark, type MarkSkipReason } from "./session-lifetime-marks.js"
import { SessionMarkWriteError } from "./session-mark-capture.js"
import type { SQL } from "./store.js"

const FP_BYTES = 32
const KEY_ID_BYTES = 8
const SUBAGENT = "subagent"
const COMPLETED = "completed"

/** The supplied evidence: the fingerprint of the child that a completed finish reported, and the key that made it. Nothing else about the child is accepted. */
export type ReportedChildCapture = Readonly<SessionFingerprint>
/** What `Store.finishObservation` adds to its capture argument. Absent: the Store runs exactly the statements it ran before. */
export type ReportedChildSeam = Readonly<{ reportedChild?: ReportedChildCapture }>
export type ReportedChildSkip = "invalid-capture" | "finish-unavailable" | "not-subagent-finish" | "not-completed-finish" | "unpaired-finish" | MarkSkipReason
export type ReportedChildWrite = Readonly<{ status: "written" }> | Readonly<{ status: "skipped"; reason: ReportedChildSkip }>

const skipped = (reason: ReportedChildSkip): ReportedChildWrite => ({ status: "skipped", reason })
const usableId = (value: unknown): value is string => {
  try { uid(value); return true } catch { return false }
}
/** An own DATA property of an object, never an accessor (a getter is not invoked) and never an inherited member. */
function ownData(value: unknown, name: string): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const descriptor = Object.getOwnPropertyDescriptor(value, name)
  return descriptor && "value" in descriptor ? descriptor.value : undefined
}

/**
 * The lookup key r of a finished call: exactly `event.result.metadata.sessionID`, and only if the event's own status is `completed` and
 * the value is a string that is a `uid` (ADR-014 section 7, step 1). It is a key for ONE guarded lookup, never authority and never
 * stored. No other field is read, so nothing is inferred from a payload: not an output text or JSON that names a Session, not
 * `output.metadata`, not a sibling field. An event that is not completed gives nothing, whatever metadata its `result` or `error` carries
 * (ARS-023 H15): a failed call makes no lookup and gets no mark.
 */
export function reportedChildLookupKey(event: unknown): string | undefined {
  if (ownData(event, "status") !== COMPLETED) return undefined
  const key = ownData(ownData(ownData(event, "result"), "metadata"), "sessionID")
  return usableId(key) ? key : undefined
}

const isBytes = (value: unknown, length: number): value is Uint8Array => value instanceof Uint8Array && value.length === length

type Row = Record<string, unknown>
/** One ledger row by its unique ID, with the facts of an `observation` that this module judges. A malformed `data` projects NULLs, never a failure. */
const READ_ROW = `SELECT seq, session_id, kind,
  CASE WHEN json_valid(data) THEN json_extract(data,'$.data.phase') END AS phase,
  CASE WHEN json_valid(data) THEN json_extract(data,'$.data.tool') END AS tool,
  CASE WHEN json_valid(data) THEN json_extract(data,'$.data.status') END AS status,
  CASE WHEN json_valid(data) THEN json_extract(data,'$.data.correlation_key') END AS correlation_key,
  CASE WHEN json_valid(data) THEN json_extract(data,'$.data.message_id') END AS message_id,
  CASE WHEN json_valid(data) THEN json_extract(data,'$.data.call_id') END AS call_id,
  CASE WHEN json_valid(data) THEN json_extract(data,'$.data.start_id') END AS start_id,
  CASE WHEN json_valid(data) THEN json_extract(data,'$.data.attribution') END AS attribution
  FROM ledger WHERE id = ?`
const rowOf = (db: SQL, id: unknown): Row | undefined => (typeof id === "string" ? db.prepare(READ_ROW).get(id) as Row | undefined : undefined)
const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined)

/**
 * Writes the reported-child mark of the finish row `finishId`, in the caller's write transaction (the Store's own `finishObservation`),
 * right after that finish was inserted and its start's marks were copied. See the module comment for what is supplied and judged.
 */
export function writeReportedChildMark(db: SQL, finishId: string, capture: ReportedChildCapture): ReportedChildWrite {
  if (!isBytes(capture?.fp, FP_BYTES) || !isBytes(capture.keyId, KEY_ID_BYTES)) return skipped("invalid-capture")

  const finish = rowOf(db, finishId)
  if (!finish || typeof finish.seq !== "number" || !Number.isSafeInteger(finish.seq) || finish.seq < 1) return skipped("finish-unavailable")
  if (finish.kind !== "observation" || finish.phase !== "finished" || finish.tool !== SUBAGENT) return skipped("not-subagent-finish")
  if (finish.status !== COMPLETED) return skipped("not-completed-finish")
  // Paired by the Store itself: a finish with no unique captured start has no author mark, and so can never bind.
  const start = finish.attribution === "captured-at-start" ? rowOf(db, finish.start_id) : undefined
  const key = text(finish.correlation_key)
  if (!start || start.kind !== "observation" || start.phase !== "started" || start.tool !== SUBAGENT || start.session_id !== finish.session_id
    || key === undefined || start.correlation_key !== key || text(finish.message_id) === undefined || start.message_id !== finish.message_id
    || text(finish.call_id) === undefined || start.call_id !== finish.call_id) return skipped("unpaired-finish")

  try {
    const written = writeReportedChildSessionMark(db, { subject: "ledger", subjectId: finish.seq, role: "reported-child", sessionId: null, fp: capture.fp, keyId: capture.keyId, kind: "direct", basis: null })
    return written.status === "written" ? { status: "written" } : skipped(written.reason)
  } catch (error) {
    // The mark helper's cleanup failure nests SQLite's error and the original one; the Store's containment takes only the fixed error.
    if (error instanceof SessionMarkCleanupError) throw new SessionMarkWriteError()
    throw error
  }
}
