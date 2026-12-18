/**
 * ADR-014 F3a owner binding: the one place that turns a bound Store and a bound shared reader into the capture arguments the Store's and
 * the Collaboration's write paths already accept (`src/session-mark-capture.ts`). QUALIFICATION ONLY and DEFAULT OFF: the one importer is
 * `src/plugin.ts`, which binds an owner only when its composition's `sessionMarksGate` is true (the release gate is the unlisted ADR-012
 * capability `session-fingerprint-read`, listed by no profile, so every installed build is off), when the placement source's ONE shared
 * reader has bound, and when the Store's constructor installed the private objects. There is no other parameter, option, environment
 * variable, configuration key or host capability that reaches it, `server.ts` and the package entry do not export it, and listing the
 * capability is a reviewed table change that this file does not make.
 *
 * What it owns, and nothing more:
 *  - Binding (rule 3.2, section 1 "Decided once"). A Store is bound once in its life: the first call claims it, whatever the outcome, so a
 *    second call (even after the first closed or came out off) is off with `already-bound` and reads and loads nothing. The binding is on
 *    only if all of these hold when it binds, and never changes afterwards: the lifetime has not ended; the caller supplied the explicit
 *    `FingerprintReadQualification` for the engine this reader executes (an independent precondition; no host profile is consulted or
 *    changed); the shared reader is `ready`; the Store's constructor installed the private objects (`Store.sessionMarkInstall()`); and the
 *    key row was created and loaded (`Store.loadSessionFingerprintKey()`, once, in its own transaction, after the reader is bound and
 *    before any capture). Otherwise it is off with a fixed reason and every capture below is `undefined`, so the caller passes nothing and
 *    the Store records exactly as before. A refused binding creates no key row.
 *  - Key lifetime. K is held only here, in memory, as the owner's own copy. `close()`, or the abort of the lifetime it was bound with, zeroes
 *    it and turns the owner off for good. It is never read from the Store again and never rotated here. `lend()` lends it, with its key ID, for one
 *    snapshot (ARS-024 section 14.1 "Key", ARS-025 section 12.3); a borrower never copies or keeps it, and `lend()` is null once the owner is off.
 *  - The event-time author fingerprint (rules 3.1 and 3.5). For the actor of one write, from the native facts the caller has just read for
 *    that very Session: one `readLookup` snapshot of the shared reader, which admits the Session by the same predicate as placement before
 *    any slug is projected; then F1's HMAC over id, slug and creation time. Nothing is cached: every capture reads again, so a replacement
 *    of the same ID never inherits a fingerprint, and no native record, slug, fingerprint or reader result outlives the call.
 *  - The typed capture arguments of the four write shapes. Everything else the Store needs is already the Store's or the Collaboration's:
 *    it judges and copies the selection (rule 3.3) and copies the origins of the closed `ref:` list (rule 3.5) inside the record's own
 *    transaction. This module never reads or writes a mark.
 *
 * Failure classes (rule 3.2). A binding that cannot be on is `off`, never an error that stops a record. At an event, every optional miss
 * (the native record is for another Session, the Session is not admitted, the reader is latched or unavailable, an input is invalid)
 * is a capture with no `author`: the record is still written, no direct mark exists and nothing is blocked. A thrown error at an event is
 * a defect and surfaces. The only error at bind time that is not an `off` is the fixed one the Store throws when its own key transaction
 * could not be confirmed rolled back (the adapter is then retired); a wrong argument is a `TypeError` with a fixed message.
 *
 * Private handling (OC-003). `state()`, every capture and every error carry no key, fingerprint, Session ID, slug or creation time beyond
 * the fingerprint bytes the Store must store. Nothing is logged. The owner holds no per-event state.
 */
import { computeSessionFingerprint, sessionKeyId, type SessionFingerprint } from "./session-fingerprint.js"
import type { FinishMarkCapture, OriginMarkCapture, RecordMarkCapture, SessionMarkAuthor, SessionMarkCapture } from "./session-mark-capture.js"
import type { Store } from "./store.js"

/** Why the owner is off, fixed codes only. `closed` is final. */
export type SessionMarkOwnerOffReason = "unqualified" | "already-bound" | "reader-unavailable" | "schema-unavailable" | "key-unavailable" | "closed"
export type SessionMarkOwnerState = Readonly<{ status: "on" }> | Readonly<{ status: "off"; reason: SessionMarkOwnerOffReason }>

/** One native Session record as the shared reader's lookup takes it: `id`, `projectID`, `location.directory`, `time.created` and `time.updated`. */
export type NativeSessionRecord = Readonly<Record<string, unknown>>
/**
 * The part of the shared reader (`SharedReader`, `src/placement-reader.ts`) this owner uses, and nothing else: whether it is ready, and the ordinary
 * lookup of one request. The reader's own type satisfies it structurally (the tests bind the real reader through it), so this file imports no
 * placement module: the reader and its lookups keep the importers their static tests pin.
 */
export type SessionMarkReader = Readonly<{
  /** The executed SQLite version the reader's own probe found (`SharedReader.engine`), or why there is none. */
  engine: Readonly<{ sqliteVersion?: string; failure?: unknown }>
  state(): "ready" | "latched" | "disposed"
  readLookup(
    request: Readonly<{ kind: "ordinary"; sessions: readonly NativeSessionRecord[] }> | Readonly<{ kind: "reported-child"; parent: NativeSessionRecord; child: NativeSessionRecord }>, projectID: string,
  ): Readonly<{
    lookup: Readonly<{ available: false }> | Readonly<{ available: true; results: ReadonlyMap<string, Readonly<{ state: "slug"; slug: string }> | Readonly<{ state: "mismatch" }>> }>
  }>
}>

/**
 * The explicit, independent precondition for any fingerprint (ADR-014 section 1: "without the capability, no fingerprint exists anywhere in that
 * process"). It is NOT the host profile's capability list and does not activate anything there: `session-fingerprint-read` stays unlisted in
 * `HOST_PROFILES` and in `HostCapability`. It states that the fingerprint statement was proved on fixtures of this host version, on the very SQLite
 * engine the bound reader executes. The caller makes it from its own reviewed evidence; this owner only refuses to run without a well-formed one
 * that matches the reader's engine, and never builds or defaults one.
 */
export type FingerprintReadQualification = Readonly<{ capability: "session-fingerprint-read"; hostVersion: string; sqliteVersion: string }>

export type SessionMarkOwnerBinding = Readonly<{
  /** The proved precondition above. Without a valid one, nothing is read, created or loaded. */
  qualification: FingerprintReadQualification
  /** Constructed with `{ sessionMarks: "install" }`; this binding creates and loads its key. */
  store: Store
  /** Already bound by the owner of the placement reader; this module never binds, disposes or latches it. */
  reader: SessionMarkReader
  /** The owner's project, as the placement check takes it. */
  projectID: string
  /** The owner's lifetime: when it aborts, the key is zeroed and the owner is off. */
  lifetime: AbortSignal
}>

/**
 * Every method returns `undefined` when the owner is off, so a caller can pass the result straight through: the Store and the Collaboration
 * treat an omitted capture as "no tracking". Each method that takes a native record takes the Session it is for as well, and the record
 * must be that Session's own: a record for another Session gives a capture with no author, never another Session's fingerprint.
 */
export type SessionMarkOwner = Readonly<{
  state(): SessionMarkOwnerState
  /**
   * For a write whose capture is `SessionMarkCapture`: `Store.create`, `Store.select`, `Store.savePlan`, `Store.startObservation` and the
   * Collaboration's `ask`, `answer` and `complete`. `session` is the actor (the Plan's saver for a Plan save). `native` is that Session's
   * native record, read by the caller at this event and validated by it.
   */
  author(session: string, native: NativeSessionRecord): SessionMarkCapture | undefined
  /** For `Store.record` and the Collaboration's `reopen`: as `author`, plus how the Action was obtained (the caller's own knowledge). */
  record(session: string, native: NativeSessionRecord, provenance: RecordMarkCapture["provenance"]): RecordMarkCapture | undefined
  /**
   * For `Store.finishObservation`: a matched finish copies its start's marks and takes no fingerprint of its own author. With `reported` (ADR-014
   * section 7, rule 2: only a COMPLETED subagent finish, whose lookup key the caller took from `result.metadata.sessionID`), the capture also carries the
   * reported child's fingerprint, from ONE guarded snapshot that admits `parent` (the finish's own Session) and `child` independently, and only if the
   * child is the parent's non-fork child with both stored creation times equal to the native ones. Any miss (not admitted, not its child, a fork,
   * a time mismatch, a latched or unavailable reader, an invalid value) is a plain finish capture: the finish is still written, without the mark.
   */
  finish(reported?: Readonly<{ parent: NativeSessionRecord; child: NativeSessionRecord }>): (FinishMarkCapture & Readonly<{ reportedChild?: SessionFingerprint }>) | undefined
  /**
   * ARS-024 section 14.3 rule 4: the same two capture arguments, built from the author evidence the capture has already taken from its ONE
   * placement snapshot (`author`: that snapshot's `cur`, or undefined for none). They read nothing, so no second snapshot or fingerprint exists for
   * the write. As `author` and `record`, they are `undefined` when the owner is off.
   */
  authored(author: SessionMarkAuthor | undefined): SessionMarkCapture | undefined
  recorded(author: SessionMarkAuthor | undefined, provenance: RecordMarkCapture["provenance"]): RecordMarkCapture | undefined
  /**
   * K and its key ID, lent for one snapshot (ARS-024 section 14.1 "Key"; ARS-025 section 12.3): the one door the key leaves this owner by. Non-null only while the
   * owner is on, so a consumer that needs tracking reads this and nothing else, and "no owner" and "owner off" are the same answer (null). `key` is this owner's own
   * array: a borrower reads it during the snapshot and never copies, keeps or changes it. `keyId` is F1's derivation (`sessionKeyId`), a fresh copy at every call, so
   * nothing a borrower does to it reaches another borrower. The owner remains the only holder; the pair is gone with the owner's close or the lifetime's abort.
   */
  lend(): Readonly<{ key: Uint8Array; keyId: Uint8Array }> | null
  /** For a record with no actor (`bindRespondent`, `annotateAnswerHandoff`): only the permitted copies of the origins it names. */
  origin(): OriginMarkCapture | undefined
  /** Zeroes the key and turns the owner off for good. Idempotent. */
  close(): void
}>

const FIXED_BINDING_ERROR = "Invalid Session mark owner binding"
const text = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 64
/**
 * One binding per Store for the Store's whole life, whatever it became: a Store that was bound once, and turned off or closed since, is never
 * bound again, so a key is never loaded twice into two owners of one connection and a closed owner is never replaced by a live one.
 * The first call claims the Store before it checks anything else.
 */
const claimed = new WeakSet<object>()

function createdOf(native: NativeSessionRecord): unknown {
  const time = native.time
  return typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined
}

export function bindSessionMarkOwner(binding: SessionMarkOwnerBinding): SessionMarkOwner {
  const { store, reader, projectID, lifetime, qualification } = binding
  if (typeof store?.sessionMarkInstall !== "function" || typeof store.loadSessionFingerprintKey !== "function"
    || typeof reader?.readLookup !== "function" || typeof reader.state !== "function"
    || typeof projectID !== "string" || projectID.length === 0 || !(lifetime instanceof AbortSignal)) throw new TypeError(FIXED_BINDING_ERROR)
  const bound = claimed.has(store)
  claimed.add(store)

  let state: SessionMarkOwnerState = { status: "on" }
  let key: Uint8Array | undefined
  const turnOff = (reason: SessionMarkOwnerOffReason) => { state = Object.freeze({ status: "off", reason }); key = undefined }

  const close = () => {
    lifetime.removeEventListener("abort", close)
    key?.fill(0)
    turnOff("closed")
  }

  /** Proved for this host version and for the engine this reader executes; a reader without a probed engine proves nothing. */
  const qualified = () => {
    const { capability, hostVersion, sqliteVersion } = qualification ?? {} as Partial<FingerprintReadQualification>
    const engine = reader.engine
    return capability === "session-fingerprint-read" && text(hostVersion) && text(sqliteVersion)
      && engine?.failure === undefined && engine?.sqliteVersion === sqliteVersion
  }
  if (bound) turnOff("already-bound")
  else if (lifetime.aborted) turnOff("closed")
  else if (!qualified()) turnOff("unqualified")
  else if (reader.state() !== "ready") turnOff("reader-unavailable")
  else if (store.sessionMarkInstall().status !== "installed") turnOff("schema-unavailable")
  else {
    const loaded = store.loadSessionFingerprintKey()
    if (loaded.status !== "ready") turnOff("key-unavailable")
    else {
      key = loaded.key // The Store's copy is this owner's now. Its key ID is recomputed by F1 for every fingerprint, from this same K.
      lifetime.addEventListener("abort", close, { once: true })
    }
  }

  /** Rule 3.1 at this event: one admitted snapshot for this Session, then F1. `undefined` is an optional miss. */
  const authorAtEvent = (session: string, native: NativeSessionRecord): SessionMarkAuthor | undefined => {
    const held = key
    if (!held || native?.id !== session) return undefined
    const { lookup } = reader.readLookup({ kind: "ordinary", sessions: [native] }, projectID)
    if (!lookup.available) return undefined
    const entry = lookup.results.get(session)
    if (entry?.state !== "slug") return undefined // absent, not admitted, or a different creation time: never a fingerprint
    const result = computeSessionFingerprint(held, { id: session, slug: entry.slug, timeCreated: createdOf(native) })
    return result.kind === "fingerprint" ? result.fingerprint : undefined
  }

  /** ADR-014 section 7, rule 2: the guarded `reported-child` snapshot, then F1 over the CHILD's id, slug and creation time (never the parent's). */
  const reportedChildAtFinish = (parent: NativeSessionRecord, child: NativeSessionRecord): SessionFingerprint | undefined => {
    const held = key
    if (!held || typeof parent?.id !== "string" || typeof child?.id !== "string" || parent.id === child.id) return undefined
    let lookup: ReturnType<SessionMarkReader["readLookup"]>["lookup"]
    try { ({ lookup } = reader.readLookup({ kind: "reported-child", parent, child }, projectID)) } catch { return undefined } // The mark is optional (ARS-023 W3): a lookup exception keeps the finish.
    if (!lookup.available) return undefined
    const entry = lookup.results.get(child.id)
    if (entry?.state !== "slug") return undefined // absent, not admitted, not the parent's non-fork child, or a different creation time
    const result = computeSessionFingerprint(held, { id: child.id, slug: entry.slug, timeCreated: createdOf(child) })
    return result.kind === "fingerprint" ? result.fingerprint : undefined
  }

  const on = () => state.status === "on"
  const owner: SessionMarkOwner = {
    state: () => state,
    author(session, native) {
      if (!on()) return undefined
      const author = authorAtEvent(session, native)
      return author ? { author } : {}
    },
    record(session, native, provenance) {
      if (!on()) return undefined
      const author = authorAtEvent(session, native)
      return author ? { author, provenance } : { provenance }
    },
    authored: author => (on() ? (author ? { author } : {}) : undefined),
    recorded: (author, provenance) => (on() ? (author ? { author, provenance } : { provenance }) : undefined),
    lend() {
      const held = key
      const keyId = on() && held ? sessionKeyId(held) : undefined
      return held && keyId ? Object.freeze({ key: held, keyId }) : null
    },
    finish(reported) {
      if (!on()) return undefined
      const reportedChild = reported ? reportedChildAtFinish(reported.parent, reported.child) : undefined
      return reportedChild ? { copy: true, reportedChild } : { copy: true }
    },
    origin: () => (on() ? { copy: true } : undefined),
    close,
  }
  return Object.freeze(owner)
}
