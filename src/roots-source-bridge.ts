import { admitSnapshot, collectNativeFacts, SNAPSHOT_IDS, WHOLE_DATABASE, type AdmissionRow, type NativeRecord } from "./placement-admission.js"
import type { SharedReader } from "./placement-reader.js"
import { compareFingerprints, directHistory } from "./session-fingerprint.js"
import { ownedReadTransaction, type TransactionContainment } from "./session-mark-capture.js"
import { captureFingerprint, type MarksProbe, type MarksSince } from "./session-registry.js"
import type { RootsLookup, RootsScope, RootsSnapshot, RootsSource, RootsStoreSnapshot } from "./session-roots-catalog.js"
import type { RetirableSQL, SQL } from "./store.js"

/**
 * The bridge that supplies `RootsSource` (`src/session-roots-catalog.ts`) from the real components, for the owner of the Session rail.
 *
 * ISOLATED PRODUCTION MODULE. Nothing imports it: no route, listener, plugin entry point or page uses it, the live flat discovery of
 * `createSessionCatalog` is untouched, and nothing binds a reader, a key or a Store for it. Whoever accepts it builds ONE bridge per owner
 * lifetime and hands its two functions to the two consumers below. It adds no route, gate, scope or wire change.
 *
 * What it is made of, and nothing else (no SQL of placement or of the F2 lookup is written here):
 *   snapshot    ONE ADR-011 placement snapshot of exactly the records given, from the owner's one shared reader (`src/placement-reader.ts`).
 *               Placement is judged by `placement-admission.ts`, the one predicate `createPlacementCheck` also applies, over the rows that
 *               snapshot returned. WHICH reader operation runs is decided once per snapshot by the key the caller lends (ARS-025 section 12.3):
 *                 key lent      `readLookup` (ARS-024 section 8): the F2 ordinary lookup runs inside the same snapshot. Its results are released
 *                               by the reader only for IDs that the in-snapshot decision and that after-close decision both admit (rule 8, R8):
 *                               if the two differ it releases none, and every admitted ID then reads as `absent`. Evidence is
 *                               `captureFingerprint` (section 13) with the lent key.
 *                 no key        the reader's placement-only `read(ids)`: the slug statement never runs, every admitted ID reads as
 *                               `{ lookup: "absent", cur: null }` (section 8 rule 8: unread is absent), and no lookup failure can make the
 *                               snapshot unavailable. Placement alone decides admission, exactly as it does for the placement check.
 *               `scope` says whose project each row is compared with (ARD-022 decision 1): `owner-project` (the default) is the owner's, as every route has always
 *               required; `database` is each native record's own, for the rail and select, and is passed on to the lookup so that its in-snapshot decision and the
 *               after-close decision stay the one function (R8). Placement answers the same way for both scopes everywhere else. The snapshot also names the admitted
 *               IDs whose row says that the Location directory is the Session's own (`knownDirectory`, `database` scope only), for grouping only: it never admits or refuses.
 *               The key is lent only while a mark owner is on (`SessionMarkOwner.lend`), so with tracking off no fingerprint statement exists.
 *   decide      ONE actual synchronous Store snapshot for hPost, every `marksSince` and the registry's decision (ARS-024 section 3, "read from the
 *               answer's Store snapshot"). `decide(run)` is the neutral owned-read core (`ownedReadTransaction`, ADR-016) bound to this bridge: it opens
 *               `SAVEPOINT loom_owner_txn_<n>` on the Store connection, takes hPost as its FIRST read (that read is what fixes the snapshot), runs
 *               `run({ hPost, marksSince })` and releases that exact savepoint name before it returns. The catalog puts `registry.issueAnswer` in `run`,
 *               so the decision cannot see a Store state other than the one its probes saw. `run` is synchronous, so the transaction never spans an
 *               await, and a concurrent writer on another connection (WAL) cannot change what this snapshot reads. `hPre` is not part of it: the
 *               registry reads `ledgerBoundary()` before each native read, in autocommit. `hPost` is `SELECT seq FROM sqlite_sequence WHERE name = 'ledger'`,
 *               or 0, the same statement as `ledgerBoundary`.
 *   marksSince  the intervening-mark probe (section 3), offered only inside `decide` and working only during that call: ONE statement over the direct ledger author marks of the
 *               Session between the baseline's `hw` (exclusive) and the observation's `hPre` (inclusive). It judges them with `directHistory` and
 *               `compareFingerprints` of `session-fingerprint.ts`, so what counts as a valid, a malformed or a contrary mark is that module's
 *               rule and not a copy of it.
 *
 * Contract for the three results.
 *   - `decide` never joins a transaction it did not begin: if the connection is in one (or cannot say), it refuses before beginning anything.
 *     It returns `run`'s value only if `RELEASE` of its own savepoint name succeeded and the connection then reports no transaction. The exact
 *     name is what catches a transaction that was lost inside `run` and reopened by a nested read (a plain "still in a transaction" check cannot).
 *     Any other outcome throws a fixed message after a ROLLBACK, so nothing decided inside an unclosed snapshot is released. If even the
 *     ROLLBACK cannot confirm the transaction ended, the Store owner's containment is asked (see "Unclosed transaction" below); when it retires the
 *     shared adapter the bridge latches and begins nothing again. The end, its one fallback ROLLBACK and the containment call are the core's, not
 *     this module's.
 *   - hPre (`ledgerBoundary`) is guarded apart from hPost: it is refused, with no statement, while the bridge is latched and while the connection is in a
 *     transaction or cannot report one (including an adapter that throws because the owner retired it). So no answer starts on such a Store, an empty native page
 *     included, and an occupied connection recovers by itself when the other transaction ends, while a latch does not. It is a single autocommit `SELECT` that
 *     joins nothing, so it is the one read that may still run on a free adapter that cannot be retired; `decide` opens no transaction on such an adapter.
 *   - Unclosed transaction (ADR-014 F3a containment, decision 156cf669, and the architect's ruling 6deb66de): a transaction this bridge began on the shared
 *     connection and cannot confirm ended is a fault of that connection and is contained exactly like the mark path's. TRIGGER: only after its own BEGIN, when the
 *     end statement and the one fallback ROLLBACK leave `inTransaction` at anything but false (true, undefined or a throwing getter). Then it calls `deps.contain()`,
 *     which is `Store.containUnclosedTransaction()`: the Store's error-neutral core (`containUnclosedTransaction` of `session-mark-capture.ts`, the one the mark path
 *     maps to its fixed errors) latches and force-closes the shared `RetirableSQL` once and invalidates the Store's witness, or finds the transaction ended and
 *     does neither. The bridge latches itself unless that call answers `ended`. The bridge never calls `retire`, never retries, and after a `retired` outcome runs no statement of any kind (so `ledgerBoundary`, `decide`
 *     and `snapshot` refuse and no later answer or handle is released). A decision built inside the unclosed snapshot is never released. A connection that was
 *     not ours to begin on (in a transaction already, or one that cannot say) is refused before BEGIN and is never contained or ended here, and over an adapter
 *     that is not retirable `decide` is unavailable. Registry state is not purged here.
 *   - Unavailable: no verdict at all (`placement.available` false), whatever the cause. A refused read, a latched or unbound reader, a
 *     contradiction between records, an unusable snapshot row, an unavailable lookup and more IDs than one snapshot may hold (`SNAPSHOT_IDS`)
 *     are all the same answer. No stale verdict is kept: every call reads the reader, and nothing is remembered between calls.
 *     One thing is said apart from the answer (ADR-011 section 4, "Complete latch set": "A fixed reason code is reported"): when the reader itself
 *     reports that it is latched, `report` gets `Dashboard placement admission unavailable (<code>)` ONCE for this bridge (the plugin's sink also says a reader that was bound already latched, and lets the two say it once between them), with the reader's own closed reason
 *     code (`close-failed`, `close-residue`, `lifecycle-failure`, ...) and nothing else. A disposed reader is not a latch, and a refused read that did not
 *     latch (busy, schema, a contradiction) reports nothing here, so a transient failure never makes noise.
 *   - A lookup entry exists for every admitted ID. `slug` carries the evidence (null when the input cannot be fingerprinted), `mismatch` carries none
 *     (private: it only ever makes the registry answer T7), and an ID the lookup found nothing for is `absent`, as is every admitted ID when no key is lent.
 *   - `marksSince` (inside `decide`, during that call only; at any other time it throws a `RangeError` and runs no statement): `contrary` only when every qualifying mark in the range is well formed and one of them, under the baseline's key, has
 *     another fingerprint; `unknown` for a read failure, a missing mark table or a malformed or ambiguous qualifying mark in the range (even if
 *     a valid contrary mark is also there: the stored order is not trustworthy, `directHistory` says so, and a fingerprint is never guessed);
 *     otherwise `clear`. A failed probe is `unknown`, which only ever lowers a handle to unverified: it is never a difference or a match.
 *
 * Diagnostics. A thrown error has a fixed message and no cause: no SQLite error, error name, ID, slug, key, fingerprint or path leaves this
 * module, so a consumer that reports or serializes what it catches discloses nothing.
 *
 * Handoff for the other owners (the family journal owner and the statistics owner) that need the same evidence:
 *   - the caller supplies `reader` (the owner's bound `SharedReader`, or undefined while it is not bound or after it is disposed), `projectID`,
 *     `key` (K, or null when no mark owner lends one: it selects the reader operation, see "snapshot"; read once per snapshot, never kept) and `store` (the Loom Store connection, read-only use);
 *   - `ledgerBoundary` is what `createSessionRegistry({ ledgerBoundary })` takes, and `source` is what `createRootsCatalog({ source })` takes;
 *   - an owner with another answer shape calls `source.decide(({ hPost, marksSince }) => registry.issueAnswer({ ..., hPost, marksSince }))`, and `snapshot` is an ordinary lookup
 *     of one native page: a caller whose answer has another shape (a reported child, a family) uses the same reader operation with its own
 *     request and the same `captureFingerprint`, and takes `ledgerBoundary` and `decide` from this bridge unchanged;
 *   - one bridge belongs to one owner lifetime. It owns no timer, listener or connection and needs no disposal.
 */

export type RootsSourceBridgeDeps = Readonly<{
  /** The owner's bound shared reader, or undefined while unbound or after disposal. Read at every snapshot and never kept. */
  reader(): Pick<SharedReader, "read" | "readLookup" | "state"> | undefined
  /** The owner's project (ADR-011 section 6). */
  projectID: string
  /**
   * The one dependency on the Store owner's containment (see the module header), bound to the SAME Store whose connection is `store`:
   * `() => store.containUnclosedTransaction()`. Called only for a transaction this bridge began and could not confirm ended; returns `ended` (the
   * connection reports no transaction after all) or `retired` (the shared adapter was retired and the Store's witness invalidated). The bridge
   * never calls `retire` itself, never retries and never closes anything.
   */
  contain(): "ended" | "retired"
  /**
   * K (ADR-014 section 1), or null when no mark owner is on: `() => markOwner?.lend()?.key ?? null`. Read ONCE per snapshot, never kept or modified. A key is what
   * allows the F2 lookup (`readLookup`); without one the snapshot is the placement-only `read` and no fingerprint statement runs (ARS-025 section 12.3).
   */
  key(): Uint8Array | null
  /** The Loom Store connection. Only two `SELECT` statements are run on it. */
  store: SQL
  /** The owner's diagnostic sink: called at most once per bridge, with the fixed latch message above. A throw is contained and never changes an answer. */
  report?(message: string): void
  /** The placement source's binding-contradiction signal (ARS-026 E14): called when an available snapshot's rows contradict their native records. A throw is contained. */
  contradiction?(): void
}>

export type RootsSourceBridge = Readonly<{
  source: RootsSource
  /**
   * hPre of an observation: `SELECT seq FROM sqlite_sequence WHERE name = 'ledger'`, or 0, in autocommit. It is refused (fixed message, no statement) while the
   * bridge is latched and while the connection is in a transaction or cannot say, so an answer, an empty one included, cannot start on a faulted or occupied Store.
   */
  ledgerBoundary(): number
  /** True once a transaction this bridge began could not be ended and the Store owner's containment retired the shared adapter: latched for good. */
  retired(): boolean
}>

const UNAVAILABLE: RootsSnapshot = Object.freeze({ placement: Object.freeze({ available: false as const }), lookups: new Map<string, RootsLookup>() })
const BOUNDARY_SQL = "SELECT seq FROM sqlite_sequence WHERE name = 'ledger'"
/**
 * The direct ledger author marks of one Session in `(hw, hPre]`: exactly the marks `directHistory` counts, with its field names. The table name is written out because the
 * mark module is imported only by the capture path (a structural pin of `session-mark-capture-native.test.ts`); a test ties this text to `SESSION_LIFETIME_MARK_TABLE`.
 */
const MARKS_SQL = "SELECT subject, subject_id AS subjectId, role, session_id AS sessionId, kind, fp, key_id AS keyId FROM session_lifetime_mark " +
  "WHERE subject = 'ledger' AND role = 'author' AND kind = 'direct' AND session_id = ?1 AND subject_id > ?2 AND subject_id <= ?3 ORDER BY subject_id"

/**
 * The one fixed message for a latched placement source (ADR-011 section 4, "Complete latch set"), shared by every place that says it: the reader's own closed reason
 * word, or `internal-error` for anything that is not such a word. It names no identifier, path, title or evidence.
 */
export const latchMessage = (reason: unknown): string =>
  `Dashboard placement admission unavailable (${typeof reason === "string" && /^[a-z]+(-[a-z]+)*$/.test(reason) ? reason : "internal-error"})`

/** Every message names the rule broken, never a value. */
const refuse = (what: string): never => { throw new Error(`Session roots source: ${what}`) }

export function createRootsSourceBridge(deps: RootsSourceBridgeDeps): RootsSourceBridge {
  const { projectID, store } = deps

  let latchReported = false
  const reportLatch = (result: { available: boolean; reason?: unknown; latched?: unknown }): void => {
    if (latchReported || result.available || result.latched !== true || result.reason === "disposed") return
    latchReported = true
    try { deps.report?.(latchMessage(result.reason)) } catch { /* A failed diagnostic sink never changes an answer. */ }
  }
  const contradicted = (): RootsSnapshot => {
    try { deps.contradiction?.() } catch { /* A failed status sink never changes an answer. */ }
    return UNAVAILABLE
  }

  /** The adapter's own report, read afresh each time: `undefined` when it cannot say (or when it throws, as a retired adapter does), which is never taken for "none". */
  const transaction = (): boolean | undefined => {
    try { return store.inTransaction } catch { return undefined }
  }
  /** Set when a transaction this bridge began could not be ended: no Store statement of any kind is run afterwards. */
  let faulted = false

  /** The bare read of the ledger boundary: no state check, so it is also the first read INSIDE `decide`'s own transaction (hPost). Not exported. */
  function readBoundary(): number {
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

  /**
   * hPre, the one the registry takes before each native read (outside `decide`). A latched bridge, a connection inside someone's transaction and one that
   * cannot report are all refused before any statement: a read there could return a boundary behind a writer that a stuck snapshot still hides, or join a
   * transaction that is not ours, and an answer that needs no snapshot (an empty native page) must not succeed on such a Store either.
   */
  function ledgerBoundary(): number {
    if (faulted) return refuse("the Store connection is unusable")
    if (transaction() !== false) return refuse("the Store connection is not free for a snapshot")
    return readBoundary()
  }

  /** Handed to `run` inside one `decide` call and valid only while that call is in progress: at any other time it throws and runs no statement. */
  const marksSinceFor = (inCall: () => boolean): MarksSince => (id, baseline, hPre): MarksProbe => {
    if (!inCall()) throw new RangeError("marksSince outside its snapshot")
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
    // Only an adapter that can be taken out of service may carry a transaction of ours (ADR-014 F3a, as for marks): on any other one an
    // unclosed read transaction could not be contained, so none is begun.
    if (typeof (store as Partial<RetirableSQL>).retire !== "function" || typeof deps.contain !== "function") return refuse("the Store connection cannot be contained")
    // Never join, commit or roll back a transaction somebody else owns; a connection that cannot say is treated as busy.
    if (transaction() !== false) return refuse("the Store connection is not free for a snapshot")
    let inCall = true
    let entered = false, decided = false
    try {
      // The neutral owned-read core (ADR-016) opens the savepoint, releases its exact name, and ends and contains what it cannot confirm.
      return ownedReadTransaction(store, containAndLatch, () => {
        entered = true
        const hPost = readBoundary() // the first read: it fixes the snapshot every later read of this call sees
        const value = run(Object.freeze({ hPost, marksSince: marksSinceFor(() => inCall) }))
        // A transaction must not outlive the call that began it: a decision that is waiting for something has already left the snapshot.
        if (typeof (value as { then?: unknown } | null | undefined)?.then === "function") throw new Error("not synchronous")
        decided = true
        return value
      })
    } catch {
      return refuse(!entered ? "the Store snapshot could not be opened" : !decided ? "the answer could not be decided in one Store snapshot" : "the Store snapshot did not close cleanly")
    } finally { inCall = false }
  }

  /**
   * Our own transaction, and after the end statement and the one fallback ROLLBACK the connection still does not say "none" (true, undefined or a
   * throwing getter). The Store owner's core decides, once: `ended` keeps the refusal and nothing else; `retired` (or a core that fails or says
   * anything else, which is not a confirmation) latches the bridge. After the latch no statement of any kind is run again.
   */
  function containAndLatch(): TransactionContainment {
    let outcome: unknown = "retired"
    try { outcome = deps.contain() } catch { /* no confirmation */ }
    if (outcome !== "ended") faulted = true
    return outcome === "ended" ? "ended" : "retired"
  }

  function snapshot(records: readonly Record<string, unknown>[], scope: RootsScope = "owner-project"): RootsSnapshot {
    try {
      return read(records, scope)
    } catch {
      return refuse("the placement snapshot could not be read")
    }
  }

  /** The admitted IDs whose row states that no separate execution directory is stored: the only Sessions whose Location directory is a group (ADR-011 amendment). */
  function known(rows: readonly AdmissionRow[], admitted: ReadonlySet<string>, rootsScope: RootsScope): Pick<RootsSnapshot, "knownDirectory"> {
    return rootsScope === "database" ? { knownDirectory: new Set(rows.filter(row => admitted.has(row.id) && row.executionDirectory === 0).map(row => row.id)) } : {}
  }

  function read(records: readonly Record<string, unknown>[], rootsScope: RootsScope): RootsSnapshot {
    const scope = rootsScope === "database" ? WHOLE_DATABASE : projectID
    // The admission's own collection: a record that cannot be compared, or two that disagree, is unknown and makes the whole answer unavailable.
    if (faulted) return UNAVAILABLE // a latched Store owner has nothing to say, not even an empty answer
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
    // The one decision of this snapshot, taken before any statement: a lent key allows the lookup, otherwise the snapshot is placement-only.
    const key = deps.key()
    const lookups = new Map<string, RootsLookup>()
    if (key === null) {
      const taken = reader.read([...facts.keys()])
      if (!taken.available) { reportLatch(taken); return UNAVAILABLE }
      const verdict = admitSnapshot(taken.rows, facts, scope)
      if (!verdict.ok) return contradicted()
      for (const id of verdict.admitted) lookups.set(id, { lookup: "absent", cur: null })
      return { placement: { available: true, admitted: verdict.admitted }, lookups, ...known(taken.rows, verdict.admitted, rootsScope) }
    }
    const taken = reader.readLookup({ kind: "ordinary", sessions }, scope)
    reportLatch(taken.placement)
    if (!taken.placement.available || !taken.lookup.available) return UNAVAILABLE
    const verdict = admitSnapshot(taken.placement.rows, facts, scope)
    if (!verdict.ok) return contradicted()
    for (const id of verdict.admitted) {
      const state = taken.lookup.results.get(id)
      if (state === undefined) { lookups.set(id, { lookup: "absent", cur: null }); continue }
      if (state.state === "mismatch") { lookups.set(id, { lookup: "mismatch", cur: null }); continue }
      const time = firstOf.get(id)?.time
      const created = typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined
      const cur = typeof created === "number" ? captureFingerprint(key, "slug", { id, slug: state.slug, timeCreated: created }) : null
      lookups.set(id, { lookup: "slug", cur })
    }
    return { placement: { available: true, admitted: verdict.admitted }, lookups, ...known(taken.placement.rows, verdict.admitted, rootsScope) }
  }

  return Object.freeze({ source: Object.freeze({ snapshot, decide }), ledgerBoundary, retired: () => faulted })
}
