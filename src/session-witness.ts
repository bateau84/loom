import { statSync } from "node:fs"
import type { LedgerInsertObserver, LedgerInsertReport, LedgerWitnessPort, Store } from "./store.js"
import type { SessionTimeline, SessionTimelinePosition } from "./engineering-history.js"
import type { RecordKind } from "./model.js"
import type { WitnessBinding } from "./session-window.js"

/**
 * Private committed-writer witness (ADR-005, section A).
 *
 * It records which ledger rows this plugin instance committed for one Session
 * while that Session's host event ran in this instance's Location. It is not a
 * tool, route, log or export: only the owner that built it can read it, and only
 * through the closed `EngineeringHistory.sessionTimeline` projection.
 *
 * A row is admitted only when (1) the INSERT happened inside `bound(session, …)`
 * for that same Session, (2) the INSERT itself reported its rowid, and (3) after
 * the outermost transaction ended, a read-back finds the same session, kind and
 * SHA-256 of the stored bytes at that rowid. Anything the witness cannot prove
 * invalidates it whole; it never repairs, guesses or evicts.
 */
export const WITNESS_LIMITS = Object.freeze({ admittedRows: 50000 })

/**
 * `kind` is the kind its INSERT reported, kept so the whole verified prefix can be compared against the stored column.
 * `binding` is the `{ id, g }` of the generation the owner bound this write to (ARS-024 section 5, ADR-014 rule 3.1): present only when the
 * caller passed one to `bound`, and null otherwise (a write made without a binding, or one that took T3, T6 or T7). It is owner state, never
 * output; the owner's O3 access module reads it through `admittedRows` to classify rows under a reference.
 */
export type AdmittedRow = Readonly<{ id: string; seq: number; kind: RecordKind; sha256: string; binding?: WitnessBinding | null }>
type FileIdentity = Readonly<{ device: bigint; inode: bigint }>
/** The physical database this witness began on. The `location` path is a name
 * used only to re-read the file identities; it is never trusted as one. */
export type WitnessIncarnation = Readonly<{
  store: Store; storeID: string; startSeq: number; location: string; main: FileIdentity; wal: FileIdentity
}>
export type WitnessState = "active" | "invalidated" | "disposed"

function fileIdentity(path: string): FileIdentity | undefined {
  try { const stat = statSync(path, { bigint: true }); return { device: stat.dev, inode: stat.ino } }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error }
}
const sameFile = (a: FileIdentity | undefined, b: FileIdentity) => !!a && a.device === b.device && a.inode === b.inode
/** Synchronous re-read of both file identities; false when either was replaced or is gone. */
export function sameIncarnationFiles(incarnation: WitnessIncarnation): boolean {
  return sameFile(fileIdentity(incarnation.location), incarnation.main) && sameFile(fileIdentity(incarnation.location + "-wal"), incarnation.wal)
}

const isThenable = (value: unknown): boolean => !!value && (typeof value === "object" || typeof value === "function")
  && typeof (value as { then?: unknown }).then === "function"

/** A binding is accepted only for the Session the write is bound to, with a non-negative integer generation index. */
function validBinding(session: string, generation: WitnessBinding | null | undefined): WitnessBinding | null {
  if (!generation || generation.id !== session || !Number.isSafeInteger(generation.g) || generation.g < 0) return null
  return Object.freeze({ id: generation.id, g: generation.g })
}

/**
 * `pairing` is set only in the `from-paired-start` mode, once the write has returned a paired finish: the finish row `finishId` takes the
 * binding of the start row `startId` this witness admitted for the same Session (ARS-024 section 14.5).
 */
type Binding = { session: string; candidates: LedgerInsertReport[]; generation: WitnessBinding | null; pairing?: { finishId: string; startId: string } }

/** The paired finish a Store write returned: the record's own `id` and the `data.start_id` the Store set only on a matched finish. */
function pairedFinish(value: unknown): Binding["pairing"] {
  const record = value as { id?: unknown; data?: { start_id?: unknown } } | null | undefined
  return typeof record?.id === "string" && typeof record.data?.start_id === "string" ? { finishId: record.id, startId: record.data.start_id } : undefined
}

export class SessionWitness implements LedgerInsertObserver {
  private current: WitnessState = "active"
  private reason: string | undefined
  private binding: Binding | undefined
  private port: LedgerWitnessPort | undefined
  private incarnation: WitnessIncarnation | undefined
  private readonly admitted = new Map<string, AdmittedRow[]>()
  private admittedCount = 0
  private lastSeq = 0

  private constructor(private readonly store: Store) {}

  /** Never throws: a Store that cannot be witnessed yields an invalidated witness,
   * so startup and every write path behave exactly as without it. */
  static start(store: Store): SessionWitness {
    const witness = new SessionWitness(store)
    try {
      // The incarnation is read synchronously right after attaching; nothing
      // can write through this Store in between.
      const port = witness.port = store.attachLedgerObserver(witness)
      witness.lastSeq = port.startSeq
      port.inTransaction() // Fail now, not at the first write, if the connection cannot report it.
      const main = port.location === undefined ? undefined : fileIdentity(port.location)
      const wal = port.location === undefined ? undefined : fileIdentity(port.location + "-wal")
      if (port.location === undefined || !main || !wal) witness.invalidate("no-file-identity")
      else witness.incarnation = { store, storeID: port.storeID, startSeq: port.startSeq, location: port.location, main, wal }
    } catch {
      witness.invalidate("start-failed")
    }
    return witness
  }

  get state(): WitnessState { return this.current }
  /** Why the witness stopped being usable. Owner diagnostics only; never output. */
  get invalidation(): string | undefined { return this.reason }

  /**
   * Run one synchronous Store write for `sessionID`'s host event. Rows that write
   * inserts for that same Session are candidates; once the call returns or throws
   * (no yield in between) they are confirmed against the committed ledger. The
   * result, exception and ledger bytes are exactly those of `write` alone.
   *
   * `generation` is the `{ id, g }` the owner's `issue` returned for this write's author on T1, T2 or T4 (ARS-024 section 5); every row the
   * write admits carries it. Omitted, or null (T3, T6, T7), the rows are UNBOUND, exactly as before this parameter existed: an unbound row
   * never inherits a generation by ID. It must name the Session the write is bound to; any other value is refused as a bug of the caller
   * and the rows are written unbound.
   *
   * `"from-paired-start"` (ARS-024 section 14.5) is for a tool finish, which takes no observation of its own: when the write returns a
   * record whose `data.start_id` names a row this witness admitted for the same Session, the record's own row takes that start row's
   * binding, resolved at settle. Every other case, an unmatched finish, a start this witness never admitted or one that was unbound, and every
   * other row of the write, is unbound. A delayed finish therefore never acquires a replacement's generation.
   */
  bound<T>(sessionID: string, write: () => T, generation?: WitnessBinding | null | "from-paired-start"): T {
    if (this.current !== "active") return write()
    if (this.binding) { this.invalidate("nested-binding"); return write() }
    const fromStart = generation === "from-paired-start"
    const binding: Binding = { session: sessionID, candidates: [], generation: fromStart ? null : validBinding(sessionID, generation) }
    this.binding = binding
    let returned = false, value: T | undefined, failure: unknown
    try { value = write(); returned = true } catch (error) { failure = error }
    this.binding = undefined
    if (fromStart && returned) binding.pairing = pairedFinish(value)
    this.settle(binding, returned, returned && isThenable(value))
    if (returned) return value as T
    throw failure
  }

  /**
   * Closed owner facts for one Session, or why they are unavailable. Synchronous, read-only.
   *
   * `select` keeps only the facts of the admitted rows it accepts (the owner's O3 classification under a reference). It restricts what is
   * PROJECTED, never what is verified: EVERY admitted row of the Session is checked against the committed ledger and the incarnation in the
   * same snapshot first (ADR-005 section A), so an excluded row that changed, vanished or became classified makes the whole Session
   * unavailable, exactly as without `select`. The continuation's `consumed` digest covers the SHOWN facts, so a selection that changes
   * between pages reads as a revised range.
   */
  timeline(sessionID: string, page: { after?: SessionTimelinePosition; limit?: number } = {}, select?: (row: AdmittedRow) => boolean): SessionTimeline {
    if (this.current !== "active" || !this.incarnation) return { status: "unavailable", reason: this.current === "disposed" ? "disposed" : "invalidated" }
    return this.store.engineeringHistory.sessionTimeline({
      session_id: sessionID, admitted: this.admitted.get(sessionID) ?? [], incarnation: this.incarnation, ...page, ...(select ? { shown: select } : {}),
    })
  }

  /** The verified-at-admission rows of one Session, in admission order, as read-only copies. Empty unless active. */
  admittedRows(sessionID: string): readonly AdmittedRow[] {
    return this.current === "active" ? Object.freeze((this.admitted.get(sessionID) ?? []).map(row => Object.freeze({ ...row }))) : []
  }

  /** Sessions with admitted rows, in the order their first row was admitted. Empty unless active. */
  sessions(): string[] { return this.current === "active" ? [...this.admitted.keys()] : [] }
  hasRows(sessionID: string): boolean { return this.current === "active" && this.admitted.has(sessionID) }
  /**
   * Whether the Session's journal is eligible to be shown right now: it has admitted rows and the same
   * verification `timeline` applies to every one of them (and to the incarnation) passes. Cached admission alone
   * is not eligibility. Synchronous; reads no host data.
   */
  eligible(sessionID: string): boolean {
    return this.hasRows(sessionID) && this.timeline(sessionID, { limit: 1 }).status === "available"
  }

  /** Lifetime end, before the database closes: forget everything and admit nothing more. */
  dispose(): void {
    if (this.current !== "disposed") this.stop("disposed")
  }

  // LedgerInsertObserver: called only by the Store this witness is attached to.
  wants(sessionID: string): boolean { return this.current === "active" && this.binding?.session === sessionID }
  inserted(report: LedgerInsertReport): void {
    if (this.current === "active" && this.binding?.session === report.session_id) this.binding.candidates.push(report)
  }
  invalidate(reason = "observer-failed"): void {
    if (this.current !== "active") return
    this.reason = reason
    this.stop("invalidated")
  }

  private stop(state: WitnessState): void {
    this.current = state
    this.binding = undefined
    this.admitted.clear()
    this.admittedCount = 0
    try { this.port?.detach() } catch { /* The Store stays unobserved either way. */ }
  }

  private settle(binding: Binding, returned: boolean, asynchronous: boolean): void {
    if (this.current !== "active") return
    try {
      if (asynchronous) return this.invalidate("asynchronous-write")
      if (!returned) {
        // The write threw after reporting an INSERT. Whether that row is committed, rolled back
        // or still pending cannot be told from outside, whatever a later read-back shows, so
        // nothing admitted so far is trusted. A throw before any INSERT changes nothing.
        if (binding.candidates.length > 0) this.invalidate("failure-after-insert")
        return
      }
      // A caller the owner does not control holds a transaction: nothing here is committed yet.
      if (this.port!.inTransaction()) return this.invalidate("open-transaction")
      // Returned normally: a row absent after the outermost transaction ended was rolled back.
      for (const report of binding.candidates) if (!this.confirm(report, binding)) return
    } catch {
      this.invalidate("settle-failed")
    }
  }

  /** Confirm one candidate after the outermost transaction ended; false once invalidated. */
  private confirm(report: LedgerInsertReport, binding: Binding): boolean {
    const stored = this.port!.readBack(report.seq, report.id)
    if (stored.state === "absent") return true // Rolled back: discard.
    if (stored.state === "elsewhere") { this.invalidate("rowid-mismatch"); return false }
    if (stored.session_id !== report.session_id || stored.kind !== report.kind || stored.sha256 !== report.sha256) {
      this.invalidate("stored-row-mismatch"); return false
    }
    // Rows enter a ledger in rowid order; an older rowid means this is not the database the witness began on.
    if (report.seq <= this.lastSeq) { this.invalidate("non-monotonic-rowid"); return false }
    this.lastSeq = report.seq
    // Bounded and never evicting: past the bound later rows are simply not admitted.
    if (this.admittedCount >= WITNESS_LIMITS.admittedRows) return true
    let rows = this.admitted.get(report.session_id)
    if (!rows) this.admitted.set(report.session_id, rows = [])
    rows.push({ id: report.id, seq: report.seq, kind: report.kind, sha256: report.sha256, binding: this.bindingOf(report, binding, rows) })
    this.admittedCount++
    return true
  }

  /**
   * The binding one confirmed row carries. Only the paired finish of a `from-paired-start` write takes its start's, from this witness's own
   * earlier admitted rows of the same Session; the start's own binding may be null, and a start never admitted gives null as well.
   */
  private bindingOf(report: LedgerInsertReport, binding: Binding, rows: readonly AdmittedRow[]): WitnessBinding | null {
    if (!binding.pairing || binding.pairing.finishId !== report.id) return binding.generation
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.id === binding.pairing.startId) return rows[i]!.binding ?? null
    return null
  }
}
