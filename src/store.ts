import { installClock } from "./history-memo.js"
import { requireLegacyLedger, requireLegacyAffectedRows, affectedPayloadMember, requireLegacyRecord, requireDormantWriter, classifiedLedgerSQL, initializeClassification, classificationGeneration, admitClassification, assertClassification, withOwnerSnapshots, readAdmittedLocalBase, readAdmittedLocalOriginal, recheckLocalBaseMaterial, localBaseContent, SemanticReaderUnavailable, isLedgerPin, type LocalResolvedLedgerPin, type RetainedOwnerAuthority, stageLocalLedgerCandidates, type LocalCandidateAuthority, type ExactLocalCandidate } from "./semantic-reader.js"
import type { SemanticReadBudget } from "./semantic-read-budget.js"
import { Collaboration, checkedRef, workReference, type WorkRef } from "./collaboration.js"
import { parseLocalBaseWrite, writeBoundary, resolveLocalBaseMaterial, localBaseProposal, type LocalBaseWriteAuthority, type LocalBaseCommit, type LocalWriteFinalizer, type LocalWriteAccounting, type PageWriteBasis } from "./semantic-record.js"
import { attachLocalMaterial, inspectLocalMeaning, type ReturnedReferenceResolver } from "./semantic-meaning.js"
import { FullHistory } from "./history.js"
import { EngineeringHistory } from "./engineering-history.js"
import { ReviewRequests } from "./review-requests.js"
import { writeReportedChildMark, type ReportedChildSeam } from "./reported-child-mark.js"
import { installTimelineRequestSchema, inspectTimelineRequestSchema, validRequestedSubagent, writeRequestedSubagent } from "./timeline-subagent-request.js"
import { containUnclosedTransaction, containUnconfirmedRollback, copyStartMarks, implicitSelection, installSessionMarksForStore, loadSessionKey, markCaptureAvailable, ownedReadTransaction, OwnerReadUnavailable, SELECTION_NOT_APPLIED, SessionMarkWriteError, writeFocusMark, writePlanMark, writeRecordMarks, type FinishMarkCapture, type RecordMarkCapture, type SessionKeyResult, type SessionMarkCapture, type SessionMarkInstall, type TransactionContainment } from "./session-mark-capture.js"
import { createHash, randomUUID } from "node:crypto"
import { realpathSync } from "node:fs"
import { type Action, type Actor, type Focus, type LedgerRecord, type Plan, type PlanNode, type RecordKind, subject, uid, validatePlan, canonical, digest, ProcessingBudget, ProcessingLimitError, PROCESSING_LIMITS } from "./model.js"

export interface SQL {
  /** Whether this connection holds an open transaction. Absent when the adapter cannot report it. */
  readonly inTransaction?: boolean
  exec(sql: string): unknown
  prepare(sql: string): {
    get(...params: any[]): unknown
    all(...params: any[]): unknown[]
    run(...params: any[]): unknown
    /** Adapter-private streaming read: consumes Statement.iterate() before returning and never exposes its iterator. */
    forEachRow?(params: unknown[], visit: (row: unknown) => void): void
  }
}
/** An adapter that can be taken out of service for good. Only such an adapter may carry mark capture (ADR-014 F3a): a mark-bearing
 * transaction whose rollback cannot be confirmed must be able to release its lock and fail every sharer closed. */
export interface RetirableSQL extends SQL {
  /** Latches the adapter, then force-closes the connection once. Never throws, never reopens, never retries; idempotent. */
  retire(): void
}
/** One ledger INSERT as the private Session witness sees it. `seq` is the
 * rowid the INSERT itself reported on this connection; `sha256` hashes the
 * exact encoded bytes inserted. No body is carried. */
export type LedgerInsertReport = Readonly<{ id: string; session_id: string; kind: RecordKind; seq: number; sha256: string }>
export interface LedgerInsertObserver {
  /** Cheap pre-check so unrelated inserts are never hashed. */
  wants(sessionID: string): boolean
  inserted(report: LedgerInsertReport): void
  /** Called by the Store when `wants` or `inserted` threw, or when a mark-bearing write's rollback could not be confirmed. The write is already unaffected. */
  invalidate(reason?: string): void
}
export type LedgerReadBack = { state: "absent" } | { state: "elsewhere" } | { state: "present"; session_id: string; kind: string; sha256: string }
/** Owner-only handle to one Store's ledger inserts. Nothing here is a tool,
 * route or log surface. */
export type LedgerWitnessPort = Readonly<{
  store: Store
  storeID: string
  /** Largest ledger `seq` when the observer was attached. */
  startSeq: number
  /** Canonical main database path; a name, not an identity. Undefined for a database with no file. */
  location: string | undefined
  /** Whether this Store's connection holds an open transaction. Throws when the adapter cannot report it. */
  inTransaction(): boolean
  /** The row stored at `seq` with `id`, or why it is not there. */
  readBack(seq: number, id: string): LedgerReadBack
  detach(): void
}>
/** Local work association, never a native dispatch/admission attestation. */
export type ObservationWorkScope =
  | { status: "established"; work_ref: WorkRef }
  | { status: "unscoped" }
  | { status: "unknown"; reason: "source-missing" | "history-unavailable" | "processing-limit" | "not-observed"; detail?: string }
  | { status: "ambiguous"; candidates: WorkRef[]; observation_ids: string[] }
export function savedObservationWorkScope(data: Record<string, unknown>): ObservationWorkScope {
  const value = data.work_scope
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const scope = value as Record<string, unknown>
    if (scope.status === "unscoped" && Object.keys(scope).length === 1) return { status: "unscoped" }
    if (scope.status === "established" && Object.keys(scope).every(k => ["status", "work_ref"].includes(k))) {
      // checkedRef validates every required field and rejects unknown keys at runtime.
      try { return { status: "established", work_ref: checkedRef(scope.work_ref as WorkRef) } } catch { /* Preserve the unsupported original start below. */ }
    }
    if (scope.status === "unknown" && Object.keys(scope).every(k => ["status", "reason", "detail"].includes(k))
      && (scope.reason === "source-missing" || scope.reason === "history-unavailable" || scope.reason === "processing-limit" || scope.reason === "not-observed")
      && (scope.detail === undefined || typeof scope.detail === "string" && scope.detail.length <= 500))
      return { status: "unknown", reason: scope.reason, ...(scope.detail === undefined ? {} : { detail: scope.detail }) }
  }
  return { status: "unknown", reason: "history-unavailable", detail: "Saved start has no supported frozen work scope; current selection was not substituted." }
}
const parse = <T>(row: unknown, maxChars: number = PROCESSING_LIMITS.recordChars): T => {
  const text = (row as { data: string }).data
  // Before JSON.parse, not after constructing a potentially huge object graph.
  if (typeof text !== "string" || text.length > maxChars) throw new ProcessingLimitError(`stored JSON exceeds ${maxChars} characters; history is unchanged`)
  return JSON.parse(text) as T
}
// SQL guards prevent oversized TEXT from crossing the driver boundary. The 3x
// byte allowance preserves the existing UTF-16 character limits even for CJK.
// octet_length(column) reads size metadata; length(TEXT) would read the body.
const guardedData = (maxChars: number = PROCESSING_LIMITS.recordChars) =>
  `CASE WHEN typeof(data)='text' AND octet_length(data)<=${maxChars * 3} THEN data END AS data`
export const RETRIEVAL_LIMITS = Object.freeze({ recordSetBytes: 4194304, contextNodes: 300 })
type LedgerCandidate = { seq: number; data_bytes: number }
export const RECORD_FIELDS = ["statement", "evidence_ids", "artifact_refs", "verdict", "verification"] as const
export type RecordField = typeof RECORD_FIELDS[number]
export const RECORD_KINDS = ["observation", "claim", "result", "concern", "assessment", "qa", "completion", "reopen", "question", "answer",
  "assignment", "delivery-intent", "continuation-authorization", "continuation-withdrawal", "delivery-event"] as const satisfies readonly RecordKind[]
export type RecordQuery = {
  action_id?: string; session_id?: string; node_id?: string; record_id?: string; after?: number; limit?: number;
  source_session_id?: string; record_kinds?: RecordKind[]; through?: number;
  projection?: "metadata" | "fields"; fields?: RecordField[];
}
export type RecordMetadata = Omit<LedgerRecord, "data"> & {
  sequence: number; stored_bytes: number; evidence_count: number; artifact_count: number;
}
export type RecordFields = RecordMetadata & { data: Partial<Record<RecordField, unknown>>; missing_fields: RecordField[] }
type RecordPage<T> = { items: T[]; next_after: number | null }
type RecordProjectionPage = RecordPage<RecordMetadata | RecordFields> & { projection: "metadata" | "fields"; fields?: RecordField[] }
type RecordReadPage = RecordPage<LedgerRecord & { sequence: number }> | RecordProjectionPage
const recordFieldPaths: Record<RecordField, string> = {
  statement: "$.data.statement", evidence_ids: "$.data.evidence_ids", artifact_refs: "$.data.artifact_refs",
  verdict: "$.data.verdict", verification: "$.data.verification",
}
function reserveLedger(candidates: LedgerCandidate[]) {
  if (candidates.length > 56) throw new ProcessingLimitError("record set exceeds 56 rows")
  let bytes = 0
  for (const row of candidates) {
    if (!Number.isSafeInteger(row.seq) || !Number.isSafeInteger(row.data_bytes) || row.data_bytes < 0 || row.data_bytes > PROCESSING_LIMITS.recordChars * 3) {
      throw new ProcessingLimitError(`stored ledger row exceeds its byte allowance; history is unchanged (sequence ${row.seq})`)
    }
    bytes += row.data_bytes
    if (bytes > RETRIEVAL_LIMITS.recordSetBytes) throw new ProcessingLimitError(`record set exceeds ${RETRIEVAL_LIMITS.recordSetBytes} stored bytes; use loom_record with a smaller limit or exact record_id; history is unchanged`)
  }
}
const encode = (value: unknown, maxChars: number = PROCESSING_LIMITS.recordChars) => canonical(value, new ProcessingBudget(maxChars))
const now = () => new Date().toISOString()
const nonempty = (s: unknown, label: string, max = 16000): string => {
  if (typeof s !== "string" || s.length > max || !s.trim()) throw new Error(`${label} must be 1-${max} characters`)
  return s.trim()
}
/**
 * Construction options. `sessionMarks: "install"` is ADR-014 F3a's opt-in to the private mark objects: QUALIFICATION ONLY. It is a code-level
 * argument with no configuration key, environment variable, tool input or host capability behind it, no production caller passes it, and
 * a test pins that. Omitted, the constructor runs exactly the statements it ran before.
 */
export type StoreOptions = Readonly<{ sessionMarks?: "install" }>
/** What `Store.ownerRead` throws when it refuses or cannot release a value (ADR-016): fixed message, no cause. Defined with the core. */
export { OwnerReadUnavailable }
export class Store {
  readonly collaboration: Collaboration
  readonly history: FullHistory
  readonly engineeringHistory: EngineeringHistory
  readonly reviews: ReviewRequests
  // One connection-owned INSERT recipe. Persistent triggers still run on every
  // execution; neither original material nor classification results are cached.
  private appendStatement?: ReturnType<SQL["prepare"]>
  private ledgerObserver?: LedgerInsertObserver
  private origin?: { session: string; key: string }

  hasCommittedOrigin(key: string): boolean {
    return this.db.inTransaction === false && !!this.db.prepare("SELECT 1 FROM ledger_origin WHERE origin=? LIMIT 1").get(key)
  }

  /** The exact event admitted by the plugin. No Session-wide cache and never held across an await. */
  withLedgerOrigin<T>(session: string, key: string, write: () => T): T {
    const previous = this.origin
    this.origin = { session, key }
    try { return write() } finally { this.origin = previous }
  }
  /** Mark capture needs a retirable adapter; on any other the caller's marks are ignored and the Store writes as it did before. */
  private readonly captureAvailable: boolean
  private readonly marksInstall: SessionMarkInstall
  private timelineRequestCaptureAvailable: boolean
  private timelineRequestSchemaVersion: number
  constructor(private db: SQL, _projectScope = "", private refuseAffected = false, options: StoreOptions = {}) {
    this.captureAvailable = markCaptureAvailable(db)
    const observedVersion = db.prepare("PRAGMA user_version").get() as { user_version: number }
    if (![0, 1, 2, 3].includes(observedVersion.user_version)) throw new Error("Unsupported Loom Action database version; existing data was not modified")
    db.exec("PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;")
    // Legacy delivery tables are inert history: never migrate, hydrate a queue,
    // or derive authorization from them during initialization.
    db.exec("BEGIN IMMEDIATE")
    try {
      // Only the version read under the initialization transaction controls writes.
      const version = db.prepare("PRAGMA user_version").get() as { user_version: number }
      if (![0, 1, 2, 3].includes(version.user_version)) throw new Error("Unsupported Loom Action database version; existing data was not modified")
      db.exec(`CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS plans (action_id TEXT NOT NULL REFERENCES actions(id), revision INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(action_id, revision));
      CREATE TABLE IF NOT EXISTS focus (session_id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ledger (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, action_id TEXT, session_id TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ledger_origin (seq INTEGER PRIMARY KEY, record TEXT NOT NULL, origin TEXT NOT NULL, sha256 TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS ledger_origin_key ON ledger_origin(origin,seq);
      CREATE INDEX IF NOT EXISTS ledger_action ON ledger(action_id, seq);
      CREATE INDEX IF NOT EXISTS ledger_session ON ledger(session_id, seq);
      CREATE INDEX IF NOT EXISTS ledger_session_skill_load ON ledger(session_id, seq)
        WHERE kind='observation' AND json_extract(data,'$.data.phase')='skill-load-result';
      CREATE INDEX IF NOT EXISTS ledger_observation_boundary ON ledger(
        json_extract(data,'$.data.correlation_key'), json_extract(data,'$.data.phase'), seq
      ) WHERE kind='observation';
      CREATE INDEX IF NOT EXISTS ledger_context_kind ON ledger(action_id, kind, seq)
        WHERE kind<>'observation';
      CREATE INDEX IF NOT EXISTS ledger_context_scope ON ledger(action_id, json_extract(data,'$.node_id'), kind, seq)
        WHERE kind<>'observation';
      CREATE INDEX IF NOT EXISTS ledger_action_node ON ledger(action_id, json_extract(data,'$.node_id'), seq);
      CREATE INDEX IF NOT EXISTS ledger_session_node ON ledger(session_id, json_extract(data,'$.node_id'), seq);
      CREATE INDEX IF NOT EXISTS ledger_observation_action ON ledger(action_id, seq) WHERE kind='observation';
      CREATE INDEX IF NOT EXISTS ledger_observation_scope ON ledger(action_id, json_extract(data,'$.node_id'), seq) WHERE kind='observation';
      `)
      initializeClassification(db, refuseAffected)
      this.timelineRequestCaptureAvailable = installTimelineRequestSchema(db) === "intact"
      this.timelineRequestSchemaVersion = this.currentTimelineRequestSchemaVersion()
      this.collaboration = new Collaboration(this, db)
      this.history = new FullHistory(this, db)
      this.reviews = new ReviewRequests(this, db, version.user_version >= 2)
      installClock(db)
      this.engineeringHistory = new EngineeringHistory(this, db)
      if (version.user_version < 2) db.exec("PRAGMA user_version=2")
      // ADR-014 F3a opt-in: after every existing statement and before the generation is read, in this one transaction.
      this.marksInstall = options.sessionMarks === "install" ? installSessionMarksForStore(db) : { status: "not-requested" }
      const generation=classificationGeneration(db)
      db.exec("COMMIT")
      admitClassification(db,generation)
    } catch (error) {
      // The opt-in's failures end in the same shared containment as every other mark-bearing transaction: a transaction SQLite already
      // ended keeps the original error, and a rollback that cannot be confirmed retires the adapter instead of leaving the write lock
      // behind a constructor that failed. Without the opt-in the path is exactly what it was.
      if (options.sessionMarks === "install") this.failTransaction(error)
      db.exec("ROLLBACK"); throw error
    }
  }
  /** Whether the opt-in installed the private mark objects, as a fixed code (see `SessionMarkInstall`). It never names an object, key or value. */
  sessionMarkInstall(): SessionMarkInstall { return this.marksInstall }
  /**
   * ADR-014 section 1, key lifetime: creates the key row if it is missing and loads it, in its own transaction on this connection. Owner-only:
   * the one caller is the Session mark owner binding, once, when it binds. Only a Store whose constructor installed the objects has a key, so
   * any other Store answers `off` and touches nothing. The returned arrays are copies the caller owns and must zero.
   */
  loadSessionFingerprintKey(): SessionKeyResult {
    if (this.marksInstall.status !== "installed") return { status: "off", reason: "schema-unavailable" }
    return loadSessionKey(this.db, () => this.containUnconfirmedRollback())
  }
  /** Stable within a host lifetime, even when a replacement opens a new connection. */
  captureScope(): string | object {
    const row = this.db.prepare("PRAGMA database_list").all().find(row => (row as { name: string }).name === "main") as { file: string } | undefined
    if (!row || typeof row.file !== "string") throw new Error("Cannot identify the observation database")
    return row.file ? realpathSync(row.file) : this.db
  }
  /** Owner-only (ADR-005): let one observer see this Store's ledger INSERTs, with
   * the means to confirm them after the enclosing transaction ends. The observer
   * never changes, delays or fails a write. Only one observer may be attached. */
  attachLedgerObserver(observer: LedgerInsertObserver): LedgerWitnessPort {
    if (this.ledgerObserver) throw new Error("A ledger observer is already attached to this Store")
    const ceiling = this.db.prepare("SELECT COALESCE(MAX(seq),0) AS through FROM ledger").get() as { through: number } | undefined
    if (!ceiling || !Number.isSafeInteger(ceiling.through) || ceiling.through < 0) throw new Error("Ledger ceiling unavailable")
    const scope = this.captureScope()
    this.ledgerObserver = observer
    return Object.freeze({
      store: this, storeID: this.reviews.storeID, startSeq: ceiling.through, location: typeof scope === "string" ? scope : undefined,
      inTransaction: () => {
        if (typeof this.db.inTransaction !== "boolean") throw new Error("The connection cannot report its transaction state")
        return this.db.inTransaction
      },
      readBack: (seq: number, id: string): LedgerReadBack => {
        const row = this.db.prepare(`SELECT session_id,kind,CASE WHEN typeof(data)='text' AND octet_length(data)<=${PROCESSING_LIMITS.recordChars * 3} THEN data END AS data
          FROM ledger WHERE seq=? AND id=?`).get(seq, id) as { session_id: string; kind: string; data: string | null } | undefined
        if (!row) return this.db.prepare("SELECT 1 FROM ledger WHERE id=?").get(id) ? { state: "elsewhere" } : { state: "absent" }
        if (typeof row.data !== "string") throw new Error("Stored ledger row is not readable within its byte allowance")
        return { state: "present", session_id: row.session_id, kind: row.kind, sha256: createHash("sha256").update(row.data, "utf8").digest("hex") }
      },
      detach: () => { if (this.ledgerObserver === observer) this.ledgerObserver = undefined },
    })
  }
  /**
   * The failure path of every mark-bearing write transaction on this Store's adapter, including a collaborator's own (ADR-014 F3a):
   * call it when that transaction's ROLLBACK threw after a `SessionMarkWriteError`, and throw what it returns. It confirms the
   * transaction ended, or retires the shared adapter and invalidates this Store's ledger witness (see `containUnconfirmedRollback`).
   */
  containUnconfirmedRollback(): SessionMarkWriteError {
    return containUnconfirmedRollback(this.db, reason => this.ledgerObserver?.invalidate(reason))
  }
  /**
   * The same containment without the mark path's error: for an owner that began a transaction on this Store's connection and could not
   * end it (the Session roots source bridge). `ended` when the connection confirms no transaction; otherwise the shared adapter is
   * retired and this Store's ledger witness invalidated, and `retired` is returned. Call it only for a transaction you began.
   */
  containUnclosedTransaction(): TransactionContainment {
    return containUnclosedTransaction(this.db, reason => this.ledgerObserver?.invalidate(reason))
  }
  /**
   * ADR-016: the Store's binding of the neutral owned-read core (`ownedReadTransaction` of `session-mark-capture.ts`, where the contract is):
   * the one outermost read transaction of an isolated owner answer over this connection. Owner-only; the owner receives it bound to this same
   * Store (`read => store.ownerRead(read)`), as the roots source bridge receives `containUnclosedTransaction`. A connection that is busy, foreign,
   * cannot say or cannot be retired is refused with no statement; a value is returned only after `RELEASE` of the call's own savepoint name and a
   * connection that then reports no transaction; an end that cannot be confirmed goes to `containUnclosedTransaction()` once.
   */
  ownerRead<T>(read: () => T): T { return ownedReadTransaction(this.db, () => this.containUnclosedTransaction(), read) }
  /**
   * Capture eligibility, for the Store's own writes and a collaborator's alike: the caller's marks stand only on a retirable adapter,
   * on any other they are ignored and the write runs exactly as it did without them. A collaborator never decides this itself.
   * Pass the `actor` of a ledger row an actor writes: a record whose `agent` is `system` has no actor (ADR-014 rule 3.5), so it gets
   * no author mark, no basis and no judged or copied selection, and is written as without marks. (A system record's permitted origin
   * copies do not come through here: they are written by the writer that names the origin.)
   */
  captured<T>(requested: T | undefined, actor?: Actor): T | undefined { return this.captureAvailable && actor?.agent !== "system" ? requested : undefined }
  private transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE")
    try { const result = fn(); this.db.exec("COMMIT"); return result } catch (e) { return this.failTransaction(e) }
  }
  /** Revalidate the optional private capture schema only after SQLite's schema cookie changes. Called inside startObservation's write transaction. */
  private refreshTimelineRequestCapture(): boolean {
    const version = this.currentTimelineRequestSchemaVersion()
    if (version === this.timelineRequestSchemaVersion) return this.timelineRequestCaptureAvailable
    this.timelineRequestCaptureAvailable = inspectTimelineRequestSchema(this.db) === "intact"
    this.timelineRequestSchemaVersion = version
    return this.timelineRequestCaptureAvailable
  }
  private currentTimelineRequestSchemaVersion(): number {
    const row = this.db.prepare("PRAGMA schema_version").get() as { schema_version?: unknown } | undefined
    if (!row || typeof row.schema_version !== "number" || !Number.isSafeInteger(row.schema_version) || row.schema_version < 0)
      throw new Error("Timeline request schema generation unavailable")
    return row.schema_version
  }
  /**
   * The one failure path of a write transaction that this Store's adapter began, shared with a collaborator's transaction that carries
   * marks (ADR-014 F3a): call it from the `catch` after BEGIN and let it throw. It never returns, and it never begins a transaction.
   *  - SQLite ended the transaction itself on some failures (full, I/O): nothing is left to roll back, and the rollback error that would
   *    follow must not replace the failure that matters. An adapter that cannot report the state still rolls back, as before.
   *  - The mark step's error is fixed and private-safe, so a failed rollback must not replace it with SQLite's error. Whether the
   *    transaction is really over, and what one that is not over costs, is decided by the shared containment
   *    (`containUnconfirmedRollback`). Any other failure keeps its rollback error, exactly as before.
   */
  failTransaction(e: unknown): never {
    let ended = false
    try { ended = this.db.inTransaction === false } catch { /* An adapter that cannot report is not a confirmation: try the rollback. */ }
    if (ended) throw e
    try { this.db.exec("ROLLBACK") } catch (rollback) {
      if (e instanceof SessionMarkWriteError) throw this.containUnconfirmedRollback()
      throw rollback
    }
    throw e
  }
  action(id: string): Action {
    const row = this.db.prepare(`SELECT ${guardedData()} FROM actions WHERE id=?`).get(uid(id))
    if (!row) throw new Error(`Unknown Action: ${id}`)
    return parse<Action>(row)
  }
  list(offset = 0) {
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid offset")
    const rows = this.db.prepare(`SELECT ${guardedData()} FROM actions ORDER BY rowid LIMIT 51 OFFSET ?`).all(offset)
    return { items: rows.slice(0, 50).map(r => parse<Action>(r)), next_offset: rows.length > 50 ? offset + 50 : null }
  }
  /** `marks` is ADR-014 F3a capture, off unless supplied (src/session-mark-capture.ts). */
  create(title: string, goal: string, actor: Actor, requested?: SessionMarkCapture): Action {
    const marks = this.captured(requested)
    const a: Action = { id: randomUUID(), title: nonempty(title, "title", 500), goal: nonempty(goal, "goal"), state: "active", revision: 1, created_at: now() }
    return this.transaction(() => {
      this.db.prepare("INSERT INTO actions(id,data) VALUES(?,?)").run(a.id, encode(a))
      this.writeSelection(actor.session_id, { action_id: a.id })
      if (marks) writeFocusMark(this.db, actor.session_id, marks.author)
      return a
    })
  }
  update(id: string, revision: number, patch: { title?: string; goal?: string; state?: Action["state"] }): Action {
    return this.transaction(() => {
      const a = this.action(id)
      if (revision !== a.revision) throw new Error(`Action changed; read revision ${a.revision} before editing`)
      this.collaboration.preserveAction(a)
      if (patch.title !== undefined) a.title = nonempty(patch.title, "title", 500)
      if (patch.goal !== undefined) a.goal = nonempty(patch.goal, "goal")
      if (patch.state !== undefined) {
        if (!["active", "paused", "completed", "cancelled"].includes(patch.state)) throw new Error("Invalid Action state")
        a.state = patch.state
      }
      a.revision++
      this.db.prepare("UPDATE actions SET data=? WHERE id=?").run(encode(a), id)
      return a
    })
  }
  plan(id: string, revision?: number): Plan {
    this.action(id)
    const row = revision === undefined
      ? this.db.prepare(`SELECT ${guardedData(PROCESSING_LIMITS.storedPlanChars)} FROM plans WHERE action_id=? ORDER BY revision DESC LIMIT 1`).get(id)
      : this.db.prepare(`SELECT ${guardedData(PROCESSING_LIMITS.storedPlanChars)} FROM plans WHERE action_id=? AND revision=?`).get(id, revision)
    if (!row && revision !== undefined && revision !== 0) throw new Error("Unknown plan revision")
    return row ? parse<Plan>(row, PROCESSING_LIMITS.storedPlanChars) : { revision: 0, nodes: [] }
  }
  savePlan(id: string, expected: number, nodes: unknown, savedBy?: Actor, requested?: SessionMarkCapture): Plan {
    const marks = this.captured(requested)
    const valid = validatePlan(nodes)
    return this.transaction(() => {
      // Read revision metadata only: an oversized old plan must remain replaceable
      // by an explicitly supplied bounded revision without parsing or deleting it.
      this.action(id)
      const row = this.db.prepare("SELECT revision FROM plans WHERE action_id=? ORDER BY revision DESC LIMIT 1").get(id) as { revision: number } | undefined
      const revision = row?.revision ?? 0
      if (expected !== revision) throw new Error(`Plan changed; read revision ${revision} before editing`)
      const plan: Plan = { revision: revision + 1, nodes: valid, ...(savedBy ? { saved_by: { ...savedBy } } : {}) }
      this.db.prepare("INSERT INTO plans(action_id,revision,data) VALUES(?,?,?)").run(id, plan.revision, encode(plan, PROCESSING_LIMITS.storedPlanChars))
      if (marks) writePlanMark(this.db, id, plan.revision, savedBy?.session_id, marks.author)
      return plan
    })
  }
  selected(session: string): Focus | undefined {
    const row = this.db.prepare(`SELECT ${guardedData()} FROM focus WHERE session_id=?`).get(session)
    return row ? parse<Focus | null>(row) ?? undefined : undefined
  }
  hasSelection(session: string): boolean { return !!this.db.prepare("SELECT 1 FROM focus WHERE session_id=?").get(session) }
  /** Owner-local classification only. No protected bytes or identifiers returned. */
  requireLegacyScope(scope: { action_id?: string; session_id?: string; record_id?: string; through?: number }) {
    const clauses: string[] = [], params: unknown[] = []
    for (const [key, column] of [["action_id", "action_id"], ["session_id", "session_id"], ["record_id", "id"]] as const) {
      if (scope[key] !== undefined) { clauses.push(column + "=?"); params.push(uid(scope[key], key)) }
    }
    if (scope.through !== undefined) {
      if (!Number.isSafeInteger(scope.through) || scope.through < 0) throw new Error("Invalid legacy reader boundary")
      clauses.push("seq<=?"); params.push(scope.through)
    }
    requireLegacyLedger(this.db, clauses.join(" AND ") || "1", params)
  }
  /** Internal dormant exact-owner composition; not exposed by native registration. */
  /** Internal identity-only inventory. Its caller must establish actual
   * route, inventory and physical-file authority before invoking it. No
   * body predicate, count, title, classification or output belongs here. */
  semanticLedgerInventory(sessions: readonly string[]|undefined, limit: number) {
    if(!Number.isSafeInteger(limit)||limit<0||limit>2000)throw new SemanticReaderUnavailable()
    if(sessions!==undefined&&(sessions.length>limit||new Set(sessions).size!==sessions.length))throw new SemanticReaderUnavailable()
    if(sessions!==undefined)for(const session of sessions)uid(session,"source Session")
    return withOwnerSnapshots([this.db],()=>{
      const actual=this.db.prepare("SELECT store_id FROM review_store_identity WHERE singleton=1").get() as {store_id:string}|undefined
      if(actual?.store_id!==this.reviews.storeID)throw new SemanticReaderUnavailable()
      const ceiling=this.db.prepare("SELECT COALESCE(MAX(seq),0) AS through FROM ledger").get() as {through:number}|undefined
      if(!ceiling||!Number.isSafeInteger(ceiling.through)||ceiling.through<0)throw new SemanticReaderUnavailable()
      // Explicit domains are requests, not an existence result or permission.
      // Do not inspect even their record membership before native admission.
      const ids=sessions===undefined?
        (this.db.prepare("SELECT DISTINCT session_id FROM ledger WHERE seq<=? ORDER BY session_id LIMIT ?")
          .all(ceiling.through,limit+1) as {session_id:unknown}[]).map(row=>uid(row.session_id,"source Session")):
        [...sessions].sort()
      if(ids.length>limit)throw new SemanticReaderUnavailable()
      return Object.freeze({storeID:actual.store_id,location:this.captureScope(),through:ceiling.through,
        asOf:new Date().toISOString(),sessions:Object.freeze(ids)})
    })
  }
  /** Trusted owner path, never a public input or stored permission receipt. */
  stageSemanticLedgerCandidates(boundary:{storeID:string;location:string|object;through:number},sessions:readonly string[],budget:SemanticReadBudget,authority:LocalCandidateAuthority,exact?:ExactLocalCandidate){
    if(boundary.storeID!==this.reviews.storeID||boundary.location!==this.captureScope())throw new SemanticReaderUnavailable()
    return stageLocalLedgerCandidates(this.db,boundary.storeID,boundary.through,sessions,budget,authority,exact)
  }
  readAdmittedLocalBase(pin: unknown, authority: RetainedOwnerAuthority, signal: AbortSignal) {
    return readAdmittedLocalBase(this.db, this.reviews.storeID, pin, authority, signal)
  }
  /** No registered tool or production configuration composes this dormant
   * owner path. Version 3 is necessary but never positive storage authority. */
  private requireLocalBaseWriter(storeID:string) {
    const version=this.db.prepare("PRAGMA user_version").get() as {user_version:number}|undefined
    const identity=this.db.prepare("SELECT store_id FROM review_store_identity WHERE singleton=1").get() as {store_id:string}|undefined
    if(this.refuseAffected||version?.user_version!==3||identity?.store_id!==storeID)
      throw new SemanticReaderUnavailable()
  }
  async recordAdmittedLocalBase(actor: Actor, focus: Focus|undefined, input: unknown,
    authority: LocalBaseWriteAuthority, signal:AbortSignal,resolve?:ReturnedReferenceResolver):Promise<LocalResolvedLedgerPin> {
    return (await this.recordAdmittedSemantic(actor,focus,input,authority,signal,resolve)).pin
  }
  async recordAdmittedSemantic(actor:Actor,focus:Focus|undefined,input:unknown,authority:LocalBaseWriteAuthority,
    signal:AbortSignal,resolve?:ReturnedReferenceResolver,maxOwnerCalls=24,
    finalize?:LocalWriteFinalizer,accounting?:LocalWriteAccounting){
    signal.throwIfAborted()
    const storeID=this.reviews.storeID
    nonempty(actor.agent,"agent")
    const actualActor:Actor={session_id:uid(actor.session_id),agent:actor.agent}
    const actualFocus=focus?{action_id:uid(focus.action_id),...(focus.node_id===undefined?{}:{node_id:uid(focus.node_id)})}:undefined
    if(accounting&&(accounting.admission.signal!==signal||accounting.work&&accounting.work.admission!==accounting.admission))throw new SemanticReaderUnavailable()
    const boundary=writeBoundary(signal,maxOwnerCalls,accounting?.admission),work=accounting?.work
    await boundary(()=>authority.assertRoute())
    this.requireLocalBaseWriter(storeID)
    const location=this.captureScope()
    if(typeof location!=="string")throw new SemanticReaderUnavailable()
    await boundary(()=>authority.assertStorage(storeID,location))
    const {ordinary,roots,value:draft,priorClaims,workRefs,qualified}=parseLocalBaseWrite(input,storeID,actualActor,resolve,accounting?.resolveKnown)
    for(const locator of qualified){
      if(!authority.assertQualifiedLocator)throw new SemanticReaderUnavailable()
      await boundary(()=>authority.assertQualifiedLocator!(locator))
    }
    for(const ref of workRefs){
      if(!authority.assertWork)throw new SemanticReaderUnavailable()
      await boundary(()=>authority.assertWork!(ref))
      withOwnerSnapshots([this.db],()=>this.collaboration.resolveWork(ref))
    }
    const observationRoots:LocalResolvedLedgerPin[]=[]
    for(const id of ordinary.evidence_ids??[]){
      if(!authority.assertObservation)throw new SemanticReaderUnavailable()
      await boundary(()=>authority.assertObservation!(actualActor,actualFocus,id))
      work?.preflight(1,0)
      const record=withOwnerSnapshots([this.db],()=>this.validatedObservation(actualActor,actualFocus,id))
      work?.preflightHydration(Buffer.byteLength(canonical(record),"utf8"))
      observationRoots.push({key:{kind:"ledger",store_id:storeID,session_id:record.session_id,record_id:record.id},
        revision:digest(record),representation:"ledger-original",resolution:{kind:"owner-key"}})
    }
    for(const locator of ordinary.artifact_refs??[]){
      if(!authority.assertArtifactReference)throw new SemanticReaderUnavailable()
      await boundary(()=>authority.assertArtifactReference!(locator))
    }
    const material=await resolveLocalBaseMaterial([...roots,...observationRoots],storeID,authority,boundary,
      (pin,owner,cancel)=>readAdmittedLocalOriginal(this.db,storeID,pin,owner,cancel,work),signal)
    const value=attachLocalMaterial(draft,material)
    inspectLocalMeaning(value,storeID,actualActor)
    await boundary(()=>authority.assertRoute())
    this.requireLocalBaseWriter(storeID)
    if(this.captureScope()!==location)throw new SemanticReaderUnavailable()
    await boundary(()=>authority.assertStorage(storeID,location))
    const fingerprint=actualFocus?withOwnerSnapshots([this.db],()=>subject(this.action(actualFocus.action_id),this.plan(actualFocus.action_id),actualFocus.node_id)):undefined
    const proposal=localBaseProposal(actualActor,actualFocus,fingerprint,ordinary,value)
    let appended=false,authorized=false,decided=false
    const authorize=async(parent?:PageWriteBasis)=>{
      if(decided||!!parent!==!!finalize)throw new SemanticReaderUnavailable()
      decided=true
      const check=()=>parent?(authority.assertPageWrite??(()=>{throw new SemanticReaderUnavailable()})).call(authority,proposal,material,parent):
        authority.assertWrite(proposal,material)
      if(accounting)await accounting.finalWrite(check)
      else await boundary(check)
      signal.throwIfAborted()
      authorized=true
    }
    const append=(verifyParent?:()=>void)=>{
      if(!authorized||appended||this.captureScope()!==location||!!verifyParent!==!!finalize)throw new SemanticReaderUnavailable()
      signal.throwIfAborted()
      appended=true
      return this.recordOrdinary(actualActor,actualFocus,ordinary,{storeID,material,value,signal,fingerprint,claims:priorClaims,workRefs,work},verifyParent)
    }
    const record=finalize?await finalize(proposal,authorize,append):accounting?.externalFinal?await accounting.externalFinal(proposal,()=>authorize(),()=>append()):(await authorize(),append())
    // Cancellation after the durable transaction withholds the internal
    // receipt. It is NOT a rollback or an automatic replay instruction.
    signal.throwIfAborted()
    const pin:LocalResolvedLedgerPin={key:{kind:"ledger",store_id:storeID,session_id:record.session_id,record_id:record.id},
      revision:digest(record),representation:"ledger-original",resolution:{kind:"owner-key"}}
    return {pin,record,material,value}
  }
  /** Read-only activity hint. A recorded contribution does not mean that a Session is running. */
  hasActionActivity(actionID: string, sessionID: string): boolean {
    const action = uid(actionID, "action_id"), session = uid(sessionID, "session_id")
    return withOwnerSnapshots([this.db], () => {
      this.requireLegacyScope({ action_id: action, session_id: session })
      return !!this.db.prepare("SELECT 1 FROM ledger WHERE action_id=? AND session_id=? LIMIT 1").get(action, session)
        || !!this.db.prepare("SELECT 1 FROM plans WHERE action_id=? AND json_extract(data,'$.saved_by.session_id')=? LIMIT 1").get(action, session)
    })
  }
  /** Validate and save the reference atomically; later plan edits may invalidate it. */
  select(session: string, focus?: Focus, requested?: SessionMarkCapture) {
    const marks = this.captured(requested)
    return this.transaction(() => {
      if (focus) {
        if (focus.node_id === undefined) this.action(focus.action_id)
        else {
          uid(focus.node_id, "node id")
          const plan = this.plan(focus.action_id)
          if (!plan.nodes.some(node => node.id === focus.node_id)) throw new Error(`Unknown or removed node: ${focus.node_id}`)
        }
      }
      this.writeSelection(session, focus)
      // A cleared selection has no mark (rule 3.3); the focus triggers have already removed the previous one.
      if (marks && focus) writeFocusMark(this.db, session, marks.author)
    })
  }
  /** Callers own the transaction and have established reference existence. */
  private writeSelection(session: string, focus?: Focus) {
    this.db.prepare("INSERT INTO focus(session_id,data) VALUES(?,?) ON CONFLICT(session_id) DO UPDATE SET data=excluded.data").run(session, encode(focus ?? null))
  }
  /** Internal capture only. Agents cannot insert observation records through the tool API. */
  observe(actor: Actor, focus: Focus | undefined, data: Record<string, unknown>, fingerprint?: string): LedgerRecord {
    return this.append({ ...actor, ...focus, fingerprint, kind: "observation", data })
  }
  /** Capture selection and its contract in the same transaction as the start. */
  startObservation(actor: Actor, data: Record<string, unknown>, requested?: SessionMarkCapture, requestedSubagent?: unknown): LedgerRecord {
    const marks = this.captured(requested, actor)
    return this.transaction(() => {
      const captureRequestedSubagent = data.phase === "started" && data.tool === "subagent"
        && validRequestedSubagent(requestedSubagent) && this.refreshTimelineRequestCapture()
      const saved = this.selected(actor.session_id)
      // Rule 3.3: decided here, in the start's own write transaction, before any scope-dependent step. A blocked selection is not
      // inherited: the start has no Action and an unscoped work scope, as with no selection.
      const selection = marks ? implicitSelection(this.db, actor.session_id, marks.author, saved, saved) : undefined
      const focus = selection?.blocked ? undefined : saved
      let fingerprint: string | undefined
      let workScope: ObservationWorkScope = { status: "unscoped" }
      if (focus) {
        try {
          // Resolve both versions while this same write transaction owns selection.
          const action = this.action(focus.action_id), plan = this.plan(focus.action_id)
          if (!focus.node_id) {
            fingerprint = subject(action, plan)
            workScope = { status: "unknown", reason: "not-observed", detail: "Selection names an Action but no Task or group WorkRef." }
          } else if (!plan.nodes.some(n => n.id === focus.node_id)) {
            // A removed Task retains its selected identity, not a guessed old contract.
            workScope = { status: "unknown", reason: "source-missing", detail: "Selected Task is absent from the saved current Plan at this start." }
          } else {
            fingerprint = subject(action, plan, focus.node_id)
            workScope = { status: "established", work_ref: workReference(action, plan, focus.node_id) }
          }
        } catch (error) {
          if (!(error instanceof ProcessingLimitError)) throw error
          workScope = { status: "unknown", reason: "processing-limit", detail: "The frozen work reference exceeded the supported processing budget." }
        }
      }
      const started = this.observe(actor, focus, { ...data, work_scope: workScope }, fingerprint)
      if (captureRequestedSubagent) {
        const row = this.db.prepare("SELECT seq FROM ledger WHERE id=? AND session_id=? AND kind='observation'").get(started.id, actor.session_id) as { seq?: unknown } | undefined
        if (!row || typeof row.seq !== "number" || !Number.isSafeInteger(row.seq) || row.seq < 1)
          throw new Error("Inserted observation start is unavailable")
        writeRequestedSubagent(this.db, { session: actor.session_id, startSeq: row.seq, startId: started.id, value: requestedSubagent })
      }
      if (marks) writeRecordMarks(this.db, started.id, actor.session_id, marks.author, focus ? "implicit" : "none", focus ? selection?.mark : undefined)
      return started
    })
  }
  private admitObservationBasis(key: string, session?: string): void {
    // The correlation key includes the actual host Session. An affected
    // start/finish (including one hidden by duplicate enclosing data) cannot
    // establish absence, ambiguity, attribution or wrapper eligibility.
    requireLegacyAffectedRows(this.db, "l.kind='observation'"+
      (session === undefined ? "" : " AND c.session_id=?")+" AND "+affectedPayloadMember("correlation_key"),
      session === undefined ? [key] : [session,key])
  }
  private observationBoundary(key: string, phase: string, limit: number, session?: string): LedgerRecord[] {
    return this.db.prepare(`SELECT ${guardedData()} FROM ledger WHERE kind='observation'
      AND json_extract(data,'$.data.correlation_key')=?
      AND json_extract(data,'$.data.phase')=?${session===undefined?"":" AND session_id=?"} ORDER BY seq LIMIT ?`)
      .all(key, phase, ...(session===undefined?[]:[session]), limit).map(row => parse<LedgerRecord>(row))
  }
  /** Eligibility only, not proof of pairing; finishObservation rechecks atomically. */
  hasUnfinishedObservationStart(key: string, actor?: Actor): boolean {
    return withOwnerSnapshots([this.db], () => {
      this.admitObservationBasis(key,actor?.session_id)
      const starts = this.observationBoundary(key, "started", 2,actor?.session_id)
      return starts.length === 1 && this.observationBoundary(key, "finished", 1,actor?.session_id).length === 0
        && (!actor || starts[0]!.session_id === actor.session_id && starts[0]!.agent === actor.agent)
    })
  }
  /**
   * At most two starts and one finish are read through an index. Counts/order,
   * equal inputs, and elapsed time never disambiguate a reused host call key.
   * The transaction also prevents two writers from claiming the same start.
   */
  finishObservation(actor: Actor, data: Record<string, unknown>, allowPairing: boolean, recordUnpaired = true, requested?: FinishMarkCapture & ReportedChildSeam): LedgerRecord | undefined {
    const marks = this.captured(requested)
    return this.transaction(() => {
      const key = String(data.correlation_key)
      this.admitObservationBasis(key,actor.session_id)
      const starts = this.observationBoundary(key, "started", 2,actor.session_id)
      const finished = this.observationBoundary(key, "finished", 1,actor.session_id).length > 0
      const start = starts[0]
      const reason = !allowPairing ? "capture-gap"
        : starts.length > 1 ? "ambiguous-host-call"
        : !start ? "missing-start"
        : finished ? "already-finished-host-call"
        : start.data.observer_epoch !== data.observer_epoch ? "observer-restarted"
        : start.data.capture_gap === true ? "capture-gap"
        : start.session_id !== actor.session_id || start.agent !== actor.agent ? "actor-mismatch"
        : start.data.input_digest !== data.input_digest ? "input-mismatch"
        : undefined
      const matched = reason === undefined ? start : undefined
      // Capture-off permits only an unambiguous finish of previously captured work.
      // Do not record a disabled/uncertain call just to diagnose why it cannot pair.
      if (!recordUnpaired && !matched) return undefined
      const focus = matched?.action_id ? { action_id: matched.action_id, ...(matched.node_id ? { node_id: matched.node_id } : {}) } : undefined
      let workScope: ObservationWorkScope = matched ? savedObservationWorkScope(matched.data)
        : { status: "unknown", reason: "not-observed", detail: `${reason}; no unique captured start establishes this work scope.` }
      if (reason === "ambiguous-host-call") {
        const known = new Map<string, WorkRef>()
        for (const candidate of starts) {
          const scope = savedObservationWorkScope(candidate.data)
          if (scope.status === "established") known.set(canonical(scope.work_ref), scope.work_ref)
        }
        // These are known possibilities from the bounded collision probe, never
        // an exhaustive population or a selector for one of the saved starts.
        workScope = { status: "ambiguous", candidates: [...known.values()], observation_ids: starts.map(r => r.id) }
      }
      const recorded = this.observe(matched ? { session_id: matched.session_id, agent: matched.agent } : actor, focus,
        { ...data, ...(matched ? { start_id: matched.id } : {}), work_scope: workScope,
          attribution: matched ? "captured-at-start" : `${reason}; not assigned to current work` }, matched?.fingerprint)
      // Only a finish paired to its start has an origin to copy. An unmatched one, whatever the reason, gets no mark.
      if (marks && matched) {
        copyStartMarks(this.db, matched.id, recorded.id)
        // ADR-014 F3b: the supplied fingerprint of the child this finish reported, judged against the stored finish and start (src/reported-child-mark.ts).
        if (marks.reportedChild) writeReportedChildMark(this.db, recorded.id, marks.reportedChild)
      }
      return recorded
    })
  }
  /** Internal append; collaboration callers own their transaction. Not a host tool. */
  append(input: Omit<LedgerRecord, "id" | "created_at">): LedgerRecord {
    requireLegacyRecord(input)
    requireDormantWriter(input)
    return this.insertLedger(input)
  }
  /** Both ordinary writes use the same canonical INSERT and classification
   * triggers. Only recordOrdinary's admitted transaction may call this with
   * normalized semantic bytes; public append still refuses them. */
  private insertLedger(input: Omit<LedgerRecord,"id"|"created_at">):LedgerRecord {
    const r: LedgerRecord = { ...input, id: randomUUID(), created_at: now() }
    const insert = this.appendStatement ??= this.db.prepare("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)")
    const encoded = encode(r)
    const origin = this.origin?.session === r.session_id && r.agent !== "system" ? this.origin.key : undefined
    const persist = () => {
      const outcome = insert.run(r.id, r.action_id ?? null, r.session_id, r.kind, encoded)
      if (origin) this.db.prepare("INSERT INTO ledger_origin(seq,record,origin,sha256) SELECT seq,id,?,? FROM ledger WHERE id=?")
        .run(origin, createHash("sha256").update(encoded).digest("hex"), r.id)
      return outcome
    }
    // Standalone receipts normally use autocommit. They and their proof must commit together too.
    const outcome = origin && !this.db.inTransaction ? this.transaction(persist) : persist()
    this.reportLedgerInsert(r, encoded, outcome)
    return r
  }
  /** Runs only after the INSERT succeeded, so a failed write is never reported.
   * Whether the enclosing transaction commits is for the observer to confirm. */
  private reportLedgerInsert(r: LedgerRecord, encoded: string, outcome: unknown): void {
    const observer = this.ledgerObserver
    if (!observer) return
    try {
      if (!observer.wants(r.session_id)) return
      const rowid = (outcome as { lastInsertRowid?: unknown } | undefined)?.lastInsertRowid
      const seq = typeof rowid === "bigint" ? Number(rowid) : rowid
      if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1) throw new Error("The INSERT did not report its rowid")
      observer.inserted({ id: r.id, session_id: r.session_id, kind: r.kind, seq, sha256: createHash("sha256").update(encoded, "utf8").digest("hex") })
    } catch {
      try { observer.invalidate() } catch { /* An observer failure never reaches the write. */ }
    }
  }
  record(actor: Actor, focus: Focus | undefined, input: { kind: Exclude<RecordKind,"observation">; statement: string; evidence_ids?: string[]; verdict?: string; artifact_refs?: string[] }, requested?: RecordMarkCapture): LedgerRecord {
    requireDormantWriter(input)
    return this.recordOrdinary(actor,focus,input,undefined,undefined,this.captured(requested, actor))
  }
  /** Ordinary validation of a record whose saved selection was not applied: exactly the unscoped check, plus the fixed cause and remedy. */
  private validatedUnscopedObservation(actor:Actor,id:string):LedgerRecord {
    try { return this.validatedObservation(actor,undefined,id) } catch (error) {
      if (error instanceof Error && error.message.startsWith("Evidence must reference an existing observation in this Session"))
        throw new Error(`${error.message} (${SELECTION_NOT_APPLIED})`)
      throw error
    }
  }
  private validatedObservation(actor:Actor,focus:Focus|undefined,id:string):LedgerRecord {
    // Route by the existing evidence membership first; a foreign or
    // absent observation must not expose a semantic classification.
    const identity = this.db.prepare("SELECT action_id,session_id,kind FROM ledger WHERE id=?").get(id) as
      {action_id:string|null;session_id:string;kind:string}|undefined
    if (!identity || identity.kind !== "observation" ||
      (focus ? identity.action_id !== focus.action_id : identity.action_id !== null || identity.session_id !== actor.session_id))
      throw new Error(`Evidence must reference an existing observation in this ${focus ? "Action" : "Session"}: ${id}`)
    this.requireLegacyScope({ record_id: id })
    const row = this.db.prepare(`SELECT ${guardedData()} FROM ledger WHERE id=?`).get(id)
    const r = row ? parse<LedgerRecord>(row) : undefined
    // No cross-Action or cross-Session evidence borrowing. Session-only
    // records may cite only unscoped observations from the calling Session.
    const inScope = focus ? r?.action_id === focus.action_id
      : r?.action_id === undefined && r?.session_id === actor.session_id
    if (!r || r.kind !== "observation" || !inScope)
      throw new Error(`Evidence must reference an existing observation in this ${focus ? "Action" : "Session"}: ${id}`)
    return r
  }
  private recordOrdinary(actor: Actor, focus: Focus|undefined, input: {kind:Exclude<RecordKind,"observation">;statement:string;evidence_ids?:string[];verdict?:string;artifact_refs?:string[]}, semantic?:LocalBaseCommit,verifyParent?:()=>void,marks?:RecordMarkCapture):LedgerRecord {
    canonical(input, new ProcessingBudget(PROCESSING_LIMITS.recordChars))
    if (!["claim", "result", "concern", "assessment", "qa"].includes(input.kind)) throw new Error("Only the host observer may record observations")
    const statement = nonempty(input.statement, "statement")
    const ids = input.evidence_ids ?? []
    if (!Array.isArray(ids) || ids.length > 100 || ids.some(x => typeof x !== "string")) throw new Error("evidence_ids must be a list of at most 100 IDs")
    if ((input.kind === "assessment" || input.kind === "qa") && !["pass", "fail", "inconclusive"].includes(input.verdict ?? "")) throw new Error("Review verdict must be pass, fail or inconclusive")
    const artifacts = input.artifact_refs ?? []
    if (!Array.isArray(artifacts) || artifacts.length > 50 || artifacts.some(x => typeof x !== "string" || x.length > 2000)) throw new Error("Invalid artifact_refs")
    return this.transaction(() => {
      // Rule 3.3, before the scope-dependent validation below: a saved selection that provably belongs to another lifetime of the
      // author is not inherited. An explicit `action_id` is the author's own act and is never judged.
      const selection = marks?.provenance === "implicit" ? implicitSelection(this.db, actor.session_id, marks.author, focus, focus && this.selected(actor.session_id)) : undefined
      const blocked = selection?.blocked === true
      const applied = blocked ? undefined : focus
      if(semantic){
        semantic.signal.throwIfAborted()
        this.requireLocalBaseWriter(semantic.storeID)
        assertClassification(this.db)
        verifyParent?.()
        recheckLocalBaseMaterial(this.db,semantic.storeID,semantic.material,semantic.claims,semantic.work)
        for(const ref of semantic.workRefs)this.collaboration.resolveWork(ref)
      }
      const plan = applied ? this.plan(applied.action_id) : undefined
      const fingerprint = applied && plan ? subject(this.action(applied.action_id), plan, applied.node_id) : undefined
      if(semantic&&fingerprint!==semantic.fingerprint)throw new SemanticReaderUnavailable()
      for (const id of ids) {
        const r=blocked ? this.validatedUnscopedObservation(actor,id) : this.validatedObservation(actor,applied,id)
        if(semantic&&!semantic.material.some(pin=>isLedgerPin(pin)&&pin.key.record_id===r.id&&pin.key.session_id===r.session_id&&pin.revision===digest(r)))
          throw new SemanticReaderUnavailable()
      }
      const original:Omit<LedgerRecord,"id"|"created_at"> = { ...actor, ...(applied ?? {}), ...(fingerprint === undefined ? {} : { fingerprint }),
        kind: input.kind, data: { statement, evidence_ids: ids,
          ...(plan && plan.revision > 0 && !semantic && this.origin?.session === actor.session_id ? { plan_revision: plan.revision } : {}),
          ...(input.verdict ? { verdict: input.verdict } : {}), artifact_refs: artifacts, verification: "agent-reported; not independently validated by Loom" } }
      if(!semantic){
        const written = this.append(original)
        if (marks) writeRecordMarks(this.db, written.id, actor.session_id, marks.author, applied ? marks.provenance : "none", marks.provenance === "implicit" && applied ? selection?.mark : undefined)
        return written
      }
      semantic.signal.throwIfAborted()
      const retained=this.insertLedger({...original,data:{...original.data,semantic_v1:semantic.value}})
      localBaseContent({key:{kind:"ledger",store_id:semantic.storeID,session_id:retained.session_id,record_id:retained.id},
        revision:digest(retained),representation:"ledger-original",resolution:{kind:"owner-key"}},retained)
      semantic.signal.throwIfAborted()
      return retained
    })
  }
  records(query: RecordQuery & { projection: "metadata" }): RecordPage<RecordMetadata> & { projection: "metadata" }
  records(query: RecordQuery & { projection: "fields" }): RecordPage<RecordFields> & { projection: "fields"; fields: RecordField[] }
  records(query: RecordQuery & { projection?: undefined }): RecordPage<LedgerRecord & { sequence: number }>
  records(query: RecordQuery): RecordReadPage
  records(query: RecordQuery): RecordReadPage {
    const after = query.after === undefined ? 0 : query.after, limit = query.limit === undefined ? 30 : query.limit
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error("Invalid ledger page (limit 1-50)")
    if (query.through !== undefined && (!Number.isSafeInteger(query.through) || query.through < after)) throw new Error("Invalid ledger through bound (inclusive and at least after)")
    for (const name of ["action_id", "session_id", "source_session_id", "node_id", "record_id"] as const)
      if (query[name] !== undefined) uid(query[name], name)
    if (query.projection !== undefined && query.projection !== "metadata" && query.projection !== "fields") throw new Error("Invalid ledger projection")
    if (query.projection === "fields") {
      if (!query.record_id || !Array.isArray(query.fields) || !query.fields.length || query.fields.length > RECORD_FIELDS.length
        || new Set(query.fields).size !== query.fields.length || query.fields.some(field => !(RECORD_FIELDS as readonly unknown[]).includes(field)))
        throw new Error("Field projection requires an exact record_id and distinct supported fields")
    } else if (query.fields !== undefined) throw new Error("fields requires projection=fields")
    if (query.record_kinds !== undefined && (!Array.isArray(query.record_kinds) || !query.record_kinds.length
      || query.record_kinds.length > RECORD_KINDS.length || new Set(query.record_kinds).size !== query.record_kinds.length
      || query.record_kinds.some(kind => !(RECORD_KINDS as readonly unknown[]).includes(kind)))) throw new Error("Invalid ledger record_kinds")
    const session = query.source_session_id ?? query.session_id
    if (!query.action_id && !session) throw new Error("Ledger queries need an Action or Session")
    this.db.exec("SAVEPOINT loom_record_page")
    try {
    if (query.action_id) this.action(query.action_id)
    const column = query.action_id ? "action_id" : "session_id"
    let where = `${column}=? AND seq>?`
    const params: unknown[] = [query.action_id ?? session, after]
    if (query.source_session_id && query.action_id) { where += " AND session_id=?"; params.push(query.source_session_id) }
    if (query.through !== undefined) { where += " AND seq<=?"; params.push(query.through) }
    if (query.record_kinds) { where += ` AND kind IN (${query.record_kinds.map(() => "?").join(",")})`; params.push(...query.record_kinds) }
    if (query.node_id) { where += " AND json_extract(data,'$.node_id')=?"; params.push(uid(query.node_id)) }
    if (query.record_id) { where += " AND id=?"; params.push(uid(query.record_id)) }
    // Admit the complete selected owner root before page membership or content
    // filters. An explicit original ID is independently scoped.
    this.requireLegacyScope({ action_id: query.action_id, session_id: query.action_id ? query.source_session_id : session,
      record_id: query.record_id, through: query.through })
    // Freeze page membership in small metadata, not a potentially huge array of bodies.
    const rows = this.db.prepare(`SELECT seq,octet_length(data) AS data_bytes FROM ledger WHERE ${where} ORDER BY seq LIMIT ?`).all(...params, limit + 1) as LedgerCandidate[]
    const page = rows.slice(0, limit)
    if (query.projection) {
      const result: RecordProjectionPage = { projection: query.projection,
        ...(query.projection === "fields" ? { fields: [...query.fields!] } : {}),
        items: this.projectLedger(page, query), next_after: rows.length > limit ? page.at(-1)!.seq : null }
      canonical(result, new ProcessingBudget(262144))
      this.db.exec("RELEASE loom_record_page")
      return result
    }
    const result = { items: this.hydrateLedger(page), next_after: rows.length > limit ? page.at(-1)!.seq : null }
    this.db.exec("RELEASE loom_record_page")
    return result
    } catch (error) {
      try { this.db.exec("ROLLBACK TO loom_record_page; RELEASE loom_record_page") } catch { /* Preserve original failure. */ }
      throw error
    }
  }
  /** Project selected original fields in SQLite; metadata reads never hydrate a
   * record statement or observation payload through the database driver. */
  private projectLedger(candidates: LedgerCandidate[], query: RecordQuery): Array<RecordMetadata | RecordFields> {
    reserveLedger(candidates)
    if (!candidates.length) return []
    const fields = query.fields ?? []
    // Only this fixed allowlist supplies SQL paths. Requested field names never
    // become a path, identifier, predicate or arbitrary SQL expression.
    const selected = fields.map((field, index) => `json_array(json_type(source,'${recordFieldPaths[field]}'),json_extract(source,'${recordFieldPaths[field]}')) AS field_${index}`)
    const rows = this.db.prepare(`WITH wanted(seq,max_bytes) AS (VALUES ${candidates.map(() => "(?,?)").join(",")}),
      bounded AS MATERIALIZED (
        SELECT ledger.seq,ledger.id,ledger.action_id,ledger.session_id,ledger.kind,octet_length(ledger.data) AS stored_bytes,
          CASE WHEN typeof(ledger.data)='text' AND octet_length(ledger.data)<=wanted.max_bytes THEN
            CASE WHEN length(ledger.data)<=${PROCESSING_LIMITS.recordChars} AND json_valid(ledger.data) AND NOT (${classifiedLedgerSQL("ledger")}) THEN ledger.data END END AS source
        FROM wanted JOIN ledger ON ledger.seq=wanted.seq
      )
      SELECT seq,CASE WHEN json_type(source)='object' AND json_type(source,'$.data')='object'
        AND json_extract(source,'$.id') IS id AND json_extract(source,'$.session_id') IS session_id
        AND json_extract(source,'$.kind') IS kind AND json_extract(source,'$.action_id') IS action_id
        THEN json_object('sequence',seq,'id',id,'kind',kind,'session_id',session_id,'action_id',action_id,
          'node_id',json_extract(source,'$.node_id'),'agent',json_extract(source,'$.agent'),
          'created_at',json_extract(source,'$.created_at'),'fingerprint',json_extract(source,'$.fingerprint'),
          'stored_bytes',stored_bytes,
          'evidence_count',CASE WHEN json_type(source,'$.data.evidence_ids') IS NULL THEN 0
            WHEN json_type(source,'$.data.evidence_ids')='array' THEN json_array_length(source,'$.data.evidence_ids') ELSE -1 END,
          'artifact_count',CASE WHEN json_type(source,'$.data.artifact_refs') IS NULL THEN 0
            WHEN json_type(source,'$.data.artifact_refs')='array' THEN json_array_length(source,'$.data.artifact_refs') ELSE -1 END)
        END AS metadata${selected.length ? "," + selected.join(",") : ""}
      FROM bounded`).all(...candidates.flatMap(row => [row.seq, row.data_bytes])) as Array<Record<string, unknown> & { seq: number; metadata: string | null }>
    if (rows.length !== candidates.length) throw new Error("Selected ledger records disappeared during retrieval")
    const bySequence = new Map(rows.map(row => [row.seq, row]))
    const invalid = () => new Error("Stored ledger projection is invalid or changed; history is unchanged")
    return candidates.map(candidate => {
      const row = bySequence.get(candidate.seq)
      if (!row || typeof row.metadata !== "string") throw invalid()
      let value: Record<string, unknown>
      try { value = JSON.parse(row.metadata) as Record<string, unknown> } catch { throw invalid() }
      const short = (item: unknown, max: number) => typeof item === "string" && item.length > 0 && item.length <= max
      if (value.sequence !== candidate.seq || !short(value.id, 120) || !short(value.session_id, 120)
        || !short(value.agent, 200) || !short(value.created_at, 64) || !(RECORD_KINDS as readonly unknown[]).includes(value.kind)
        || !Number.isSafeInteger(value.stored_bytes) || (value.stored_bytes as number) < 0 || (value.stored_bytes as number) > candidate.data_bytes
        || !Number.isSafeInteger(value.evidence_count) || (value.evidence_count as number) < 0
        || !Number.isSafeInteger(value.artifact_count) || (value.artifact_count as number) < 0) throw invalid()
      try { uid(value.id); uid(value.session_id) } catch { throw invalid() }
      for (const name of ["action_id", "node_id", "fingerprint"] as const) {
        if (value[name] === null) delete value[name]
        else if (!short(value[name], name === "fingerprint" ? 128 : 120)) throw invalid()
        else if (name !== "fingerprint") { try { uid(value[name]) } catch { throw invalid() } }
      }
      if ((query.action_id !== undefined && value.action_id !== query.action_id)
        || (query.source_session_id !== undefined && value.session_id !== query.source_session_id)
        || (!query.action_id && query.source_session_id === undefined && value.session_id !== query.session_id)
        || (query.node_id !== undefined && value.node_id !== query.node_id)
        || (query.record_id !== undefined && value.id !== query.record_id)
        || (query.record_kinds !== undefined && !query.record_kinds.includes(value.kind as RecordKind))) throw invalid()
      const metadata = value as RecordMetadata
      if (query.projection !== "fields") return metadata
      const data: Partial<Record<RecordField, unknown>> = {}, missing_fields: RecordField[] = []
      for (const [index, field] of fields.entries()) {
        let selected: unknown
        try { selected = JSON.parse(String(row[`field_${index}`])) } catch { throw invalid() }
        if (!Array.isArray(selected) || selected.length !== 2) throw invalid()
        if (selected[0] === null) missing_fields.push(field)
        else data[field] = selected[0] === "true" ? true : selected[0] === "false" ? false : selected[1]
      }
      return { ...metadata, data, missing_fields }
    })
  }
  /** Read only already-selected immutable records, after reserving their byte sizes. */
  hydrateLedger(candidates: LedgerCandidate[]) {
    return withOwnerSnapshots([this.db],()=>{
    assertClassification(this.db)
    reserveLedger(candidates)
    if (!candidates.length) return []
    // Recheck each reservation in SQL. Even a same-user external writer growing
    // a body between queries cannot make the driver materialize unreserved text.
    const rows = this.db.prepare(`WITH wanted(seq,max_bytes) AS (VALUES ${candidates.map(() => "(?,?)").join(",")})
      SELECT ledger.seq, CASE WHEN typeof(ledger.data)='text' AND octet_length(ledger.data)<=wanted.max_bytes AND NOT (${classifiedLedgerSQL("ledger")}) THEN ledger.data END AS data
      FROM wanted JOIN ledger ON ledger.seq=wanted.seq`)
      .all(...candidates.flatMap(row => [row.seq, row.data_bytes])) as { seq: number; data: string }[]
    if (rows.length !== candidates.length) throw new Error("Selected ledger records disappeared during retrieval")
    const bySeq = new Map(rows.map(row => [row.seq, row]))
    return candidates.map(candidate => {
      const record = parse<LedgerRecord>(bySeq.get(candidate.seq))
      requireLegacyRecord(record)
      return { sequence: candidate.seq, ...record }
    })
    })
  }

  /** One read-only snapshot; the callback must stay synchronous and never write. */
  contextSnapshot<T>(actionID: string, read: (action: Action, plan: Plan) => T): T {
    this.db.exec("BEGIN")
    try {
      const action = this.action(actionID)
      const row = this.db.prepare(`SELECT ${guardedData(PROCESSING_LIMITS.storedPlanChars)} FROM plans WHERE action_id=? ORDER BY revision DESC LIMIT 1`).get(actionID)
      const plan = row ? parse<Plan>(row, PROCESSING_LIMITS.storedPlanChars) : { revision: 0, nodes: [] }
      const result = read(action, plan)
      this.db.exec("COMMIT"); return result
    } catch (error) { this.db.exec("ROLLBACK"); throw error }
  }
  /**
   * Conclusions have their own indexed buckets. Routine observations cannot
   * evict them, and a busy Task cannot evict every dependency or review result.
   * Limits are a context sampling policy, not a completeness or truth claim.
   */
  contextRecords(actionID: string, nodeIDs?: string[]) {
    uid(actionID)
    if (nodeIDs && (!Array.isArray(nodeIDs) || nodeIDs.length > RETRIEVAL_LIMITS.contextNodes)) throw new ProcessingLimitError("context scope list exceeds 300 nodes")
    if (nodeIDs) for (const id of nodeIDs) uid(id, "node id")
    this.requireLegacyScope({ action_id: actionID })
    const kinds = ["result", "qa", "assessment", "claim", "concern"] as const
    const allScopes = nodeIDs?.length ? [...new Set([nodeIDs[0], null, ...nodeIDs.slice(1)])] : [undefined]
    const scopes = allScopes.slice(0, 16)
    let hasMore = allScopes.length > scopes.length
    const groups = scopes.map(scope => kinds.map(kind => {
      const params: unknown[] = [actionID, kind]
      const scoped = scope !== undefined
      if (scoped) params.push(scope)
      const rows = this.db.prepare(`SELECT seq,octet_length(data) AS data_bytes FROM ledger WHERE action_id=?
        AND kind<>'observation' AND kind=?${scoped ? " AND json_extract(data,'$.node_id') IS ?" : ""}
        ORDER BY seq DESC LIMIT 3`).all(...params) as LedgerCandidate[]
      if (rows.length > 2) hasMore = true
      return rows.slice(0, 2)
    }))
    const conclusions: LedgerCandidate[] = []
    // First give each scope a recent result of each kind, then older context.
    for (let depth = 0; depth < 2; depth++) for (let kind = 0; kind < kinds.length; kind++) {
      for (const group of groups) {
        const record = group[kind][depth]
        if (record) conclusions.push(record)
      }
    }
    if (conclusions.length > 48) hasMore = true
    // Each scope has an ordered observation-only index. Merge bounded heads,
    // rather than scanning recent unrelated history until eight matches appear.
    const observations = allScopes.flatMap(scope => {
      const scoped = scope !== undefined
      const params: unknown[] = [actionID]
      if (scoped) params.push(scope)
      return this.db.prepare(`SELECT seq,octet_length(data) AS data_bytes FROM ledger WHERE action_id=? AND kind='observation'${scoped ? " AND json_extract(data,'$.node_id') IS ?" : ""}
        ORDER BY seq DESC LIMIT 9`).all(...params) as LedgerCandidate[]
    }).sort((a, b) => b.seq - a.seq).slice(0, 9)
    const selected = conclusions.slice(0, 48)
    const records = this.hydrateLedger([...selected, ...observations.slice(0, 8)])
    return {
      conclusions: records.slice(0, selected.length), observations: records.slice(selected.length),
      has_more: hasMore || observations.length > 8, scopes_omitted: allScopes.length - scopes.length,
    }
  }
}
