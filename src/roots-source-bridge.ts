import { admitSnapshot, collectNativeFacts, SNAPSHOT_IDS, type NativeRecord } from "./placement-admission.js"
import type { SharedReader } from "./placement-reader.js"
import { compareFingerprints, directHistory } from "./session-fingerprint.js"
import { captureFingerprint, type MarksProbe, type MarksSince } from "./session-registry.js"
import type { RootsLookup, RootsSnapshot, RootsSource, RootsStoreSnapshot } from "./session-roots-catalog.js"
import type { SQL } from "./store.js"

/**
 * The bridge that supplies `RootsSource` (`src/session-roots-catalog.ts`) from the real components, for the owner of the Session rail.
 *
 * ISOLATED PRODUCTION MODULE. Nothing imports it: no route, listener, plugin entry point or page uses it, the live flat discovery of
 * `createSessionCatalog` is untouched, and nothing binds a reader, a key or a Store for it. Whoever accepts it builds ONE bridge per owner
 * lifetime and hands its two functions to the two consumers below. It adds no route, gate, scope or wire change.
 *
 * What it is made of, and nothing else (no SQL of placement or of the F2 lookup is written here):
 *   snapshot    the shared reader's `readLookup` (ARS-024 section 8; `src/placement-reader.ts`): ONE ADR-011 placement snapshot of exactly the
 *               records given, with the F2 ordinary lookup inside it. Placement is judged by `placement-admission.ts`, the one predicate
 *               `createPlacementCheck` also applies, over the rows that snapshot returned. The F2 results are released by the reader only for
 *               IDs that the in-snapshot decision and that after-close decision both admit (rule 8, R8): if the two differ it releases none,
 *               and every admitted ID then reads as `absent`. Evidence is `captureFingerprint` (section 13) with the key the caller supplies.
 *   decide      ONE actual synchronous Store snapshot for hPost, every `marksSince` and the registry's decision (ARS-024 section 3, "read from the
 *               answer's Store snapshot"). `decide(run)` begins a deferred read transaction on the Store connection, takes hPost as its FIRST read
 *               (that read is what fixes the snapshot), runs `run({ hPost, marksSince })` and ends the transaction before it returns or throws. The
 *               catalog puts `registry.issueAnswer` in `run`, so the decision cannot see a Store state other than the one its probes saw. `run` is
 *               synchronous, so the transaction never spans an await, and a concurrent writer on another connection (WAL) cannot change what
 *               this snapshot reads. `hPre` is not part of it: the registry reads `ledgerBoundary()` before each native read, in autocommit.
 *               `hPost` is `SELECT seq FROM sqlite_sequence WHERE name = 'ledger'`, or 0, the same statement as `ledgerBoundary`.
 *   marksSince  the intervening-mark probe (section 3), offered only inside `decide`: ONE statement over the direct ledger author marks of the
 *               Session between the baseline's `hw` (exclusive) and the observation's `hPre` (inclusive). It judges them with `directHistory` and
 *               `compareFingerprints` of `session-fingerprint.ts`, so what counts as a valid, a malformed or a contrary mark is that module's
 *               rule and not a copy of it.
 *
 * Contract for the three results.
 *   - `decide` never joins a transaction it did not begin: if the connection is in one (or cannot say), it refuses before beginning anything.
 *     It returns `run`'s value only if the transaction ended cleanly (a successful COMMIT and a connection that reports no transaction).
 *     Any other outcome throws a fixed message after a ROLLBACK, so nothing decided inside an unclosed snapshot is released. If even the
 *     ROLLBACK cannot end the transaction, the bridge latches: it begins nothing again and every `decide` refuses (a connection that may
 *     still hold a read lock is a failure for the owner to see, not one to retry around).
 *   - Unavailable: no verdict at all (`placement.available` false), whatever the cause. A refused read, a latched or unbound reader, a
 *     contradiction between records, an unusable snapshot row, an unavailable lookup and more IDs than one snapshot may hold (`SNAPSHOT_IDS`)
 *     are all the same answer. No stale verdict is kept: every call reads the reader, and nothing is remembered between calls.
 *   - A lookup entry exists for every admitted ID. `slug` carries the evidence (null when the key is off or the input cannot be fingerprinted),
 *     `mismatch` carries none (private: it only ever makes the registry answer T7), and an ID the lookup found nothing for is `absent`.
 *   - `marksSince` (inside `decide`): `contrary` only when every qualifying mark in the range is well formed and one of them, under the baseline's key, has
 *     another fingerprint; `unknown` for a read failure, a missing mark table or a malformed or ambiguous qualifying mark in the range (even if
 *     a valid contrary mark is also there: the stored order is not trustworthy, `directHistory` says so, and a fingerprint is never guessed);
 *     otherwise `clear`. A failed probe is `unknown`, which only ever lowers a handle to unverified: it is never a difference or a match.
 *
 * Diagnostics. A thrown error has a fixed message and no cause: no SQLite error, error name, ID, slug, key, fingerprint or path leaves this
 * module, so a consumer that reports or serializes what it catches discloses nothing.
 *
 * Handoff for the other owners (the family journal owner and the statistics owner) that need the same evidence:
 *   - the caller supplies `reader` (the owner's bound `SharedReader`, or undefined while it is not bound or after it is disposed), `projectID`,
 *     `key` (K, or null when the key is off; read per snapshot, never kept) and `store` (the Loom Store connection, read-only use);
 *   - `ledgerBoundary` is what `createSessionRegistry({ ledgerBoundary })` takes, and `source` is what `createRootsCatalog({ source })` takes;
 *   - an owner with another answer shape calls `source.decide(({ hPost, marksSince }) => registry.issueAnswer({ ..., hPost, marksSince }))`, and `snapshot` is an ordinary lookup
 *     of one native page: a caller whose answer has another shape (a reported child, a family) uses the same reader operation with its own
 *     request and the same `captureFingerprint`, and takes `ledgerBoundary` and `decide` from this bridge unchanged;
 *   - one bridge belongs to one owner lifetime. It owns no timer, listener or connection and needs no disposal.
 */

export type RootsSourceBridgeDeps = Readonly<{
  /** The owner's bound shared reader, or undefined while unbound or after disposal. Read at every snapshot and never kept. */
  reader(): Pick<SharedReader, "readLookup" | "state"> | undefined
  /** The owner's project (ADR-011 section 6). */
  projectID: string
  /** K (ADR-014 section 1), or null when fingerprints are off. Read at every snapshot, never kept or modified. */
  key(): Uint8Array | null
  /** The Loom Store connection. Only two `SELECT` statements are run on it. */
  store: SQL
}>

export type RootsSourceBridge = Readonly<{
  source: RootsSource
  /** The ledger boundary (hPre of an observation and hPost of an answer): `SELECT seq FROM sqlite_sequence WHERE name = 'ledger'`, or 0. */
  ledgerBoundary(): number
}>

const UNAVAILABLE: RootsSnapshot = Object.freeze({ placement: Object.freeze({ available: false as const }), lookups: new Map<string, RootsLookup>() })
const BOUNDARY_SQL = "SELECT seq FROM sqlite_sequence WHERE name = 'ledger'"
/**
 * The direct ledger author marks of one Session in `(hw, hPre]`: exactly the marks `directHistory` counts, with its field names. The table name is written out because the
 * mark module is imported only by the capture path (a structural pin of `session-mark-capture-native.test.ts`); a test ties this text to `SESSION_LIFETIME_MARK_TABLE`.
 */
const MARKS_SQL = "SELECT subject, subject_id AS subjectId, role, session_id AS sessionId, kind, fp, key_id AS keyId FROM session_lifetime_mark " +
  "WHERE subject = 'ledger' AND role = 'author' AND kind = 'direct' AND session_id = ?1 AND subject_id > ?2 AND subject_id <= ?3 ORDER BY subject_id"

const TRANSACTION = Object.freeze({ begin: "BEGIN", commit: "COMMIT", rollback: "ROLLBACK" })
/** Every message names the rule broken, never a value. */
const refuse = (what: string): never => { throw new Error(`Session roots source: ${what}`) }

export function createRootsSourceBridge(deps: RootsSourceBridgeDeps): RootsSourceBridge {
  const { projectID, store } = deps

  /** The adapter's own report, read afresh each time: `undefined` when it cannot say, which is never taken for "none". */
  const transaction = (): boolean | undefined => store.inTransaction
  /** Set when a transaction this bridge began could not be ended: nothing is trusted afterwards. */
  let faulted = false

  function ledgerBoundary(): number {
    let seq: unknown
    try {
      const row = store.prepare(BOUNDARY_SQL).get() as { seq?: unknown } | undefined | null
      seq = row === undefined || row === null ? 0 : row.seq
    } catch {
      return refuse("the ledger boundary could not be read")
    }
    if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) return refuse("the ledger boundary is not a count")
    return seq
  }

  /** Only handed to `run` inside `decide`: the probe is part of the snapshot, so it exists nowhere else. */
  const marksSince: MarksSince = (id, baseline, hPre): MarksProbe => {
    try {
      const marks = store.prepare(MARKS_SQL).all(id, baseline.hw, hPre)
      const history = directHistory(id, baseline.keyId, marks)
      if (history.kind !== "history") return "unknown"
      const contrary = history.entries.some(entry => compareFingerprints({ fp: baseline.fp, keyId: baseline.keyId }, { fp: entry.fp, keyId: history.keyId }) === "different")
      return contrary ? "contrary" : "clear"
    } catch {
      return "unknown"
    }
  }

  function decide<T>(run: (store: RootsStoreSnapshot) => T): T {
    if (faulted) return refuse("the Store connection is unusable")
    // Never join, commit or roll back a transaction somebody else owns; a connection that cannot say is treated as busy.
    if (transaction() !== false) return refuse("the Store connection is not free for a snapshot")
    try { store.exec(TRANSACTION.begin) } catch { return refuse("the Store snapshot could not be opened") }
    let value: T
    try {
      const hPost = ledgerBoundary() // the first read: it fixes the snapshot every later read of this call sees
      if (transaction() !== true) throw new Error("ended")
      value = run(Object.freeze({ hPost, marksSince }))
      // A transaction must not outlive the call that began it: a decision that is waiting for something has already left the snapshot.
      if (typeof (value as { then?: unknown } | null | undefined)?.then === "function") throw new Error("not synchronous")
      if (transaction() !== true) throw new Error("ended") // something inside `run` ended it: what was read is not one snapshot
    } catch {
      end(TRANSACTION.rollback)
      return refuse("the answer could not be decided in one Store snapshot")
    }
    if (!end(TRANSACTION.commit)) return refuse("the Store snapshot did not close cleanly")
    return value
  }

  /** Ends the transaction this call began. True only if the statement succeeded and the connection then reports none; a COMMIT that failed is rolled back. */
  function end(how: string): boolean {
    let ok = true
    try { store.exec(how) } catch { ok = false }
    if (transaction() === false) return ok
    try { store.exec(TRANSACTION.rollback) } catch { /* verified below */ }
    if (transaction() !== false) faulted = true
    return false
  }

  function snapshot(records: readonly Record<string, unknown>[]): RootsSnapshot {
    try {
      return read(records)
    } catch {
      return refuse("the placement snapshot could not be read")
    }
  }

  function read(records: readonly Record<string, unknown>[]): RootsSnapshot {
    // The admission's own collection: a record that cannot be compared, or two that disagree, is unknown and makes the whole answer unavailable.
    const collected = collectNativeFacts(records)
    if (!collected.ok) return UNAVAILABLE
    const { facts } = collected
    const reader = deps.reader()
    if (reader === undefined) return UNAVAILABLE
    if (facts.size === 0) {
      // Nothing to place needs no snapshot (the reader refuses a read of zero IDs), but it still needs a source that can answer.
      return reader.state() === "ready" ? { placement: { available: true, admitted: new Set<string>() }, lookups: new Map<string, RootsLookup>() } : UNAVAILABLE
    }
    // One snapshot only: the F2 lookup must run in the very snapshot that placed the Sessions, so there is no second one to chunk into.
    if (facts.size > SNAPSHOT_IDS) return UNAVAILABLE
    const sessions: NativeRecord[] = []
    const firstOf = new Map<string, NativeRecord>()
    for (const record of records) {
      if (typeof record.id !== "string") continue
      sessions.push(record)
      if (!firstOf.has(record.id)) firstOf.set(record.id, record)
    }
    const taken = reader.readLookup({ kind: "ordinary", sessions }, projectID)
    if (!taken.placement.available || !taken.lookup.available) return UNAVAILABLE
    const verdict = admitSnapshot(taken.placement.rows, facts, projectID)
    if (!verdict.ok) return UNAVAILABLE
    const key = deps.key()
    const lookups = new Map<string, RootsLookup>()
    for (const id of verdict.admitted) {
      const state = taken.lookup.results.get(id)
      if (state === undefined) { lookups.set(id, { lookup: "absent", cur: null }); continue }
      if (state.state === "mismatch") { lookups.set(id, { lookup: "mismatch", cur: null }); continue }
      const time = firstOf.get(id)?.time
      const created = typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined
      const cur = typeof created === "number" ? captureFingerprint(key, "slug", { id, slug: state.slug, timeCreated: created }) : null
      lookups.set(id, { lookup: "slug", cur })
    }
    return { placement: { available: true, admitted: verdict.admitted }, lookups }
  }

  return Object.freeze({ source: Object.freeze({ snapshot, decide }), ledgerBoundary })
}
