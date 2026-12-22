import type { EngineeringHistory } from "./engineering-history.js"
import type { EntryQuestionInput, EntryQuestionLinks } from "./entry-question-link.js"
import { releasedTitle, type EntryHandles } from "./session-catalog.js"
import { decideAway, HISTORY_UNAVAILABLE_BODY, type ForeignAdmission } from "./foreign-history.js"
import type { AdmittedRead, IssueOutcome, ScopedRead, ScopedSessionRegistry, SessionRegistry } from "./session-registry.js"
import type { RootsSource } from "./session-roots-catalog.js"
import type { Store } from "./store.js"

/**
 * The entry detail route's reads and its synchronous hand-over (ARS-025 sections 4.4, 12.6 and 12.9; ADR-016), over the entry owner method
 * (`src/entry-question-link.ts`).
 *
 * ISOLATED PRODUCTION MODULE. Nothing imports it: no listener, route table, plugin entry point or page uses it, and `createSessionJournal`
 * (`src/session-journal.ts`) still answers the entry route from today's handle table. Switching the route to it is the composition step that
 * ARS-025 section 12.2 makes in ONE change. This module owns no instance of the shared lifetime (section 12.1): the registry, the entry codec, the
 * history, the Store, the roots source and the owner method are all handed in, and nothing here creates, replaces or caches another one.
 *
 * The reads, in the order of section 12.6 and the ARS-023 B2 / ARS-025 amendment for Sessions listed from other directories, and what each one decides:
 *   1. `registry.resolve(handle)`, then `entries.open(entry, id)` for the ID it named. Either fails: unavailable, and nothing is read. A superseded
 *      reference still reads on: whether it is `changed` is decided only for an admitted X (section 4.4 step 3).
 *   2. ONE `Store.ownerRead`: the ledger boundary b and nothing else. It reads no row of X, because whether X may be read here is not yet known.
 *   3. X: `registry.observe()` and the native `get(X)` with no `await` between them, then the record's identity (`id === X`), the path check, and ONE
 *      placement snapshot of that record. Any of them failing, or a read that did not complete, leaves X not admitted: the answer is unavailable
 *      (section 4.4 step 4; the entry route has no O3 fallback and no positive-absence split, both outcomes are the same body). The route STOPS here.
 *      It does not take a boundary for, observe, read or snapshot the question's Session, and it does not call the owner method.
 *      Only when the composition passes `foreign`, an X that the path check refused may be `eligible-elsewhere`: it is then issued as a scoped read, and
 *      nothing of it is read (no journal row, question, fact, entry or mark, and no owner method). Its answer is decided in ONE synchronous turn after
 *      the issuance by `decideAway` (`src/foreign-history.ts`): unavailable when the generation is `local` (today's answer for a refusal), `changed` when a
 *      never-local handle is superseded (before or by T4 in this request), otherwise the closed history-unavailable body.
 *   3b. For an admitted X only, a second `Store.ownerRead`: `answerQuestionSession` at the SAME boundary b. Rows at or below b cannot change after b was
 *      read, so this names the Session a read at step 2 would have named; a failed read is unavailable, as when it was part of step 2.
 *   4. The question's slot, by who asked:
 *        - nobody (not an answer, or no question named): no `question` input;
 *        - X itself: `{ session_id: X, boundary }` with step 2's boundary and no admission (X's own read is it);
 *        - another Session t, only after X was admitted: t's own `Store.ownerRead` boundary, then `observe`, `get(t)`, `id === t`, the path check and
 *          the placement snapshot. t is the Session step 2 named and never another. If any of that fails t has NO admission, so the control is
 *          withheld (ARS-024 section 9 rule 3) and X's answer is unaffected. A failed boundary read for t leaves step 2's boundary in the input, which
 *          the journal ignores for a Session that is not admitted.
 *   5. The owner method `answer(...)`, which issues and decides inside the bridge's `decide` (ADR-016): its issuance, its decision and its V27b
 *      guard are one synchronous Store call.
 *
 * The write (section 12.9). From `answer(...)` to `send(bytes)` there is ONE synchronous block: no `await`, callback, timer or Promise resolution.
 * In it, in this order, the owner method's own final guards (owner live, the cross-Session control's `releaseControl`, V27b), then this module's:
 * the owner is still live and the request handle is still the current generation it was decided under; then the released entry is wrapped as
 * `{ session: { handle, title }, entry }` with X's title from step 3's record (section 1, "Title observations"), serialized and sent. `changed` is the
 * Timeline's own body byte for byte, with no handle, title or content. `abandoned`, every unavailable outcome, a guard that no longer holds and a
 * failing owner method give the one unavailable body, and nothing decided in a read that crossed an `await` after its guard is sent.
 *
 * Aborted lifetime. A lifetime that ended anywhere in the route leaves nothing decided to send: the body is the unavailable one, no later read is
 * taken (not even for t), and the owner method is not called. The lifetime is checked right after every `await` of the route, the returns of its own
 * async steps included, because each is a microtask gap. A `send` that throws is ignored: the connection is gone.
 *
 * Diagnostics. A dependency that THREW (the Store's owned read, the path check, the placement snapshot, the owner method) reports one fixed message
 * and nothing it threw, only while the lifetime is live. A reporter that throws is ignored: it never changes the answer or prevents the one `send`. A refusal is not a failure and reports nothing: a `get` that rejected, a record that is not
 * X's, a path or placement that did not admit it.
 */

export const ENTRY_ROUTE_FAILED_MESSAGE = "Dashboard Session entry read failed"
/** The same bytes as the Session journal's unavailable body and the Timeline's (`UNAVAILABLE_BODY` of `src/session-journal.ts`; a test ties them). */
export const ENTRY_UNAVAILABLE_BODY = JSON.stringify({ status: "unavailable" })
/** The Timeline's `changed` body (ARS-025 section 4.4 step 3): no handle, no title, no content. */
export const ENTRY_CHANGED_BODY = JSON.stringify({ status: "changed" })

export interface EntryRouteOwner {
  /**
   * Answers one entry detail request. `send` is called exactly once, in the same synchronous block that guarded the bytes it receives; it is never
   * called with anything decided across an `await` after the guard. This call never throws and never rejects.
   */
  entry(handle: unknown, entry: unknown, send: (json: string) => void): Promise<void>
}

type Admitted = Readonly<{ record: Record<string, unknown>; read: AdmittedRead }>
/** X eligible but not readable here (`ForeignAdmission`): only its admission read, which is all that is issued. No record of it is kept. */
type Away = Readonly<{ away: true; read: AdmittedRead }>
type Prepared =
  | Readonly<{ kind: "body"; body: string }>
  | Readonly<{ kind: "away"; handle: string; read: AdmittedRead }>
  | Readonly<{ kind: "ready"; x: Admitted; input: EntryQuestionInput }>

/**
 * The lifetime's ONE registry (section 12.1): the one that issued the request's handle, and so the owner lifetime. A `ForeignAdmission` needs the registry's
 * scoped issuance and this route's own `decide`, so the type keeps one registry for both kinds of read and gives a route without `foreign` no way to issue an
 * `eligible-elsewhere` read.
 */
type Registered =
  | Readonly<{ registry: SessionRegistry; foreign?: undefined; source: Pick<RootsSource, "snapshot"> }>
  | Readonly<{ registry: ScopedSessionRegistry; foreign: ForeignAdmission; source: Pick<RootsSource, "snapshot" | "decide"> }>

export function createEntryRouteOwner(deps: Registered & Readonly<{
  /** The lifetime's ONE entry codec: `open` here, `seal` in the owner method. */
  entries: Pick<EntryHandles, "open">
  /** `ledgerBoundary` and `answerQuestionSession` read inside `store.ownerRead`. Bound to the same connection as `store`. */
  history: Pick<EngineeringHistory, "ledgerBoundary" | "answerQuestionSession">
  /** Its `ownerRead` is the outermost read of steps 2 and 4 (ADR-016). Refused with no statement while the connection is in another transaction. */
  store: Pick<Store, "ownerRead">
  /** The admission read of one Session: the record the host returns for exactly this Session. */
  get(sessionID: string): Promise<Record<string, unknown>>
  /** The owner's path check (`sessionIsLocal`). */
  isLocal(session: Record<string, unknown>): Promise<boolean>
  /** The owner method of `src/entry-question-link.ts`, built over the same registry, codec, bridge and history. */
  links: EntryQuestionLinks
  /** Receives one fixed message only; never native text, identifiers or paths. */
  report(message: string): void
}>): EntryRouteOwner {
  const { registry, entries, history, store, source, links } = deps
  const foreign = deps.foreign
  const scoped: ScopedSessionRegistry | undefined = deps.foreign === undefined ? undefined : deps.registry
  const decide: Pick<RootsSource, "decide">["decide"] | undefined = deps.foreign === undefined ? undefined : deps.source.decide
  const live = () => registry.live()
  /**
   * A report never decides the answer. It runs inside `catch` blocks and on the way to the one `send`, so a reporter (or a lifetime check) that throws
   * must not leave them: the answer in hand, valid or unavailable, is still sent exactly once.
   */
  const diagnose = () => {
    try { if (live()) deps.report(ENTRY_ROUTE_FAILED_MESSAGE) } catch { /* the answer does not depend on being reported */ }
  }
  const unavailable: Prepared = Object.freeze({ kind: "body", body: ENTRY_UNAVAILABLE_BODY })

  /**
   * One native admission read (section 12.6 steps 3 and 4): `observe` and `get` with no `await` between them, then identity, path and placement.
   * Undefined is "not admitted", whatever the reason, and keeps none.
   */
  async function admit(id: string, mayBeAway = false): Promise<Admitted | Away | undefined> {
    try {
      // I3a: the observation is taken in the same synchronous turn that starts the read, so no `await` stands between them.
      const observation = registry.observe()
      let record: Record<string, unknown>
      try { record = await deps.get(id) } catch { return undefined } // a rejected read is not admitted, and is not a failure of ours
      if (!live() || record === null || typeof record !== "object" || record.id !== id) return undefined
      const local = await deps.isLocal(record)
      if (!live()) return undefined
      // Today a record the path check refuses is not admitted, with no placement snapshot. Only X, and only with the composition's `foreign` seam, may instead be
      // placed once and classified; a question's Session never is: a link to it needs it readable here (ARD-022 decision 5).
      if (!local && (!mayBeAway || foreign === undefined)) return undefined
      const time = record.time
      const created = typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined
      if (typeof created !== "number" || !Number.isSafeInteger(created) || created < 0) return undefined
      const snapshot = source.snapshot([record])
      if (!snapshot.placement.available) return undefined
      const known = snapshot.lookups.get(id)
      const read: AdmittedRead = { id, created, cur: known?.cur ?? null, lookup: known?.lookup ?? "absent", observation }
      if (!local) return foreign!.verdict({ record, snapshot }) === "eligible-elsewhere" ? { away: true, read } : undefined
      return snapshot.placement.admitted.has(id) ? { record, read } : undefined
    } catch { diagnose(); return undefined }
  }

  /** The outermost owned read of the Store (ADR-016). A refusal or a failure is undefined, and reports: it is a dependency that threw. */
  const owned = <T>(read: () => T): T | undefined => {
    try { return store.ownerRead(read) } catch { diagnose(); return undefined }
  }

  async function prepare(handle: unknown, entry: unknown): Promise<Prepared> {
    // 1. The handle names X, and the entry handle opens only for X. Nothing has been read.
    const reference = registry.resolve(handle) // undefined after the abort too
    if (reference === undefined) return unavailable
    const x = reference.id
    const content = entries.open(entry, x)
    if (content === undefined) return unavailable

    // 2. One owned read: the boundary b, and nothing of X's records.
    const boundary = owned(() => history.ledgerBoundary())
    if (boundary === undefined) return unavailable

    // 3. X. Not admitted ends the route: no probe of the question's Session, no owner method.
    // Every `await` is a gap in which the lifetime can end, and so is the return of an async function: the lifetime is checked again at once, before the
    // next read (t's boundary) is taken.
    const viewer = await admit(x, true)
    if (viewer === undefined || !live()) return unavailable
    // X eligible but not readable here: nothing of it is read. Its issuance and answer are one synchronous block (`releaseAway`).
    if ("away" in viewer) return { kind: "away", handle: handle as string, read: viewer.read }

    // 3b. Who asked the question, when the entry is an answer: X's own journal, so only for an X readable here, at the SAME boundary b (ARS-023 B2 amendment).
    const named = owned(() => ({ asked: history.answerQuestionSession({ session_id: x, boundary, record_id: content.record_id, seq: content.seq }) }))
    if (named === undefined) return unavailable
    const { asked } = named

    // 4. The question's slot.
    let question: EntryQuestionInput["question"]
    if (asked === x) question = { session_id: x, boundary }
    else if (asked !== undefined) {
      const target = owned(() => history.ledgerBoundary())
      // A Session whose boundary could not be read is not read at all: the journal ignores the boundary of a question with no admission.
      const admission = target === undefined ? undefined : await admit(asked)
      if (!live()) return unavailable
      question = { session_id: asked, boundary: target ?? boundary, ...(admission ? { admission: admission.read } : {}) }
    }

    return { kind: "ready", x: viewer, input: { handle: handle as string, viewer: viewer.read, boundary, content, ...(question ? { question } : {}) } }
  }

  /**
   * ONE synchronous block (section 12.9): the owner method, the final guards, the wrapper, serialization. It contains no `await` and nothing that
   * yields; the caller sends what it returns in the same turn.
   */
  function release(ready: Extract<Prepared, { kind: "ready" }>): string {
    let answer: ReturnType<EntryQuestionLinks["answer"]>
    try { answer = links.answer(ready.input) } catch { diagnose(); return ENTRY_UNAVAILABLE_BODY }
    // The owner has ended: nothing decided is released, not even `changed`.
    if (!live()) return ENTRY_UNAVAILABLE_BODY
    if (answer.status === "changed") return ENTRY_CHANGED_BODY
    // A released entry needs the request's handle to still be the generation it was decided under.
    if (answer.status !== "released" || !registry.current(ready.input.handle)) return ENTRY_UNAVAILABLE_BODY
    return JSON.stringify({ session: { handle: ready.input.handle, title: releasedTitle(ready.x.record) }, entry: answer.entry })
  }

  /**
   * An X that is eligible but not readable here: ONE scoped issuance and the decision of `decideAway` in the same synchronous block, with no `await` between
   * them and the caller's `send`. Nothing of X is read, and the owner method is not called. A failed issuance proves nothing about supersession: unavailable.
   */
  function releaseAway(handle: string, read: AdmittedRead): string {
    let issued: IssueOutcome | undefined
    try {
      const scopedRead: ScopedRead = { ...read, scope: "eligible-elsewhere" }
      const outcome = decide!(({ hPost, marksSince }) => scoped!.issueScopedAnswer({ reads: [scopedRead], hPost, marksSince }))
      if (outcome.kind === "issued") issued = outcome.byId.get(read.id)
    } catch { diagnose() }
    if (!live()) return ENTRY_UNAVAILABLE_BODY
    const decision = decideAway(registry, handle, issued)
    return decision === "changed" ? ENTRY_CHANGED_BODY : decision === "history-unavailable" ? HISTORY_UNAVAILABLE_BODY : ENTRY_UNAVAILABLE_BODY
  }

  return {
    async entry(handle, entry, send) {
      let body: string
      try {
        const prepared = await prepare(handle, entry)
        // No `await` from here to `send`.
        // The lifetime is checked again at the resumption of this `await`, before the owner method (which issues) is called.
        body = prepared.kind === "body" ? prepared.body : !live() ? ENTRY_UNAVAILABLE_BODY : prepared.kind === "away" ? releaseAway(prepared.handle, prepared.read) : release(prepared)
      } catch { diagnose(); body = ENTRY_UNAVAILABLE_BODY }
      try { send(body) } catch { /* The connection is gone; there is nothing left to hand over. */ }
    },
  }
}
