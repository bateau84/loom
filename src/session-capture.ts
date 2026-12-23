/**
 * ARS-024 section 14 (ADR-014 slice F5, capture side): what Loom does around ONE write made by a Session's own act, so that the author mark and the
 * witness's generation binding come from one observation, one placement snapshot and one fingerprint.
 *
 * QUALIFICATION ONLY and DEFAULT OFF. The one importer is `src/plugin.ts`. Without a mark owner that is on (the composition's `sessionMarksGate` is
 * off, the placement source has not bound a reader, or anything of ADR-014 rule 3.2 failed), every method below calls no registry, no bridge and no
 * Store: it only hands the write to `SessionWitness.bound` with no binding, so the rows and the statements are exactly those before F5.
 *
 * The protocol, which a caller must not repeat or reorder (ARS-024 14.3):
 *   `enter()`  synchronously, in the same step that starts the event's existing single native read of the author (no `await` between them):
 *              `registry.observe()`. A throw leaves the event with no observation, so nothing is issued for it.
 *   `bound`    one synchronous step ending in the write: one `source.snapshot([native])`; the author evidence of the mark and the read that is
 *              issued come from that same snapshot; the FIRST witness-bound write of the event passes its read to `registry.issueAnswer` inside
 *              `source.decide` (one owned Store read) and binds `{ id, g }` only on T1, T2 or T4; then `witness.bound(session, write, binding)`.
 *   `direct`   a mark with no ledger row (`create`, `select`, `savePlan`): the author evidence from its own snapshot, no issuance.
 *
 * Every miss that is not a stop leaves the write to run: the row is unbound, carries the author mark when the snapshot gave one, and is written.
 * A `decide` whose own read could not be confirmed ended retires the shared adapter and latches the bridge (ADR-016): this module does nothing
 * about that, so the write then fails on the retired adapter as it does today. No `await`, retry, timer or listener exists here, and nothing
 * that is private leaves it: no observation, binding, `g`, fingerprint or key appears in any error, because none is thrown or logged (I5, OC-003).
 */
import type { NativeSessionRecord, SessionMarkOwner } from "./session-mark-owner.js"
import type { AdmittedRead, Observation, SessionRegistry } from "./session-registry.js"
import type { RootsSource } from "./session-roots-catalog.js"
import type { SessionWitness } from "./session-witness.js"
import type { WitnessBinding } from "./session-window.js"

type Author = Parameters<SessionMarkOwner["authored"]>[0]

/** The capture arguments of one write, built from that write's one snapshot. `undefined` results mean tracking is off, exactly as before F5. */
export type CaptureMarks = Readonly<{
  /** `Store.create`, `select`, `savePlan`, `startObservation` and the Collaboration's `ask`, `answer`, `complete` and `reopen`. */
  author(): ReturnType<SessionMarkOwner["authored"]>
  /** `Store.record`, with how the caller obtained the Action. */
  record(provenance: Parameters<SessionMarkOwner["recorded"]>[1]): ReturnType<SessionMarkOwner["recorded"]>
}>

export type CaptureEntry = Readonly<{
  /** One witness-bound ledger write for `session`, whose own native record is `native`. Issues at most once per event. */
  bound<T>(session: string, native: NativeSessionRecord, write: (marks: CaptureMarks) => T): T
  /** The capture arguments of a write that has no ledger row to bind (`create`, `select`, `savePlan`). Takes a snapshot and issues nothing. */
  direct(session: string, native: NativeSessionRecord): CaptureMarks
}>

export type SessionCapture = Readonly<{ enter(): CaptureEntry }>

const WITHOUT_TRACKING: CaptureMarks = Object.freeze({ author: () => undefined, record: () => undefined })

export function createSessionCapture(deps: Readonly<{
  registry: SessionRegistry
  source: RootsSource
  witness: SessionWitness
  withOrigin?<T>(native: NativeSessionRecord, write: () => T): T
  /** The mark owner now: absent until the placement source's reader has bound it, and never replaced. Read at every call. */
  owner(): SessionMarkOwner | undefined
}>): SessionCapture {
  const { registry, source, witness } = deps
  const trackingOwner = (): SessionMarkOwner | undefined => {
    const owner = deps.owner()
    return owner?.state().status === "on" ? owner : undefined
  }

  /** 14.3 step 3.1 and 3.2: the one snapshot of this write and what it gives, or nothing for every optional miss. */
  function take(session: string, native: NativeSessionRecord): Readonly<{ author: Author; read: Omit<AdmittedRead, "observation"> | undefined }> {
    if (native?.id !== session) return { author: undefined, read: undefined }
    let snapshot: ReturnType<RootsSource["snapshot"]> | undefined
    try { snapshot = source.snapshot([native]) } catch { /* A refused or latched placement read is an optional miss. */ }
    if (!snapshot?.placement.available || !snapshot.placement.admitted.has(session)) return { author: undefined, read: undefined }
    const found = snapshot.lookups.get(session)
    if (found === undefined) return { author: undefined, read: undefined }
    const time = native.time
    const created = typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined
    return {
      author: found.lookup === "slug" && found.cur !== null ? found.cur : undefined,
      // `created` is checked by the registry, not here: a value that is not a safe non-negative integer is a refused read there, and the write goes on.
      read: { id: session, created: created as number, cur: found.cur, lookup: found.lookup },
    }
  }

  /** 14.3 step 3.3 and 3.4. `null` for every outcome but an issued T1, T2 or T4, and for every refusal: the registry's own state is never rolled back or retried. */
  function issue(read: AdmittedRead): WitnessBinding | null {
    let answer: ReturnType<SessionRegistry["issueAnswer"]>
    try { answer = source.decide(({ hPost, marksSince }) => registry.issueAnswer({ reads: [read], hPost, marksSince })) }
    catch { return null } // The owned read ended and was confirmed (a refused read or a failed Store read) or the bridge latched: either way the write is not this module's to stop.
    if (answer.kind !== "issued") return null
    const outcome = answer.byId.get(read.id)
    return outcome?.kind === "issued" && (outcome.transition === "T1" || outcome.transition === "T2" || outcome.transition === "T4") ? { id: read.id, g: outcome.g } : null
  }

  const marksOf = (owner: SessionMarkOwner, author: Author): CaptureMarks => Object.freeze({
    author: () => owner.authored(author),
    record: provenance => owner.recorded(author, provenance),
  })

  return Object.freeze({
    enter(): CaptureEntry {
      let observation: Observation | undefined
      if (trackingOwner()) {
        try { observation = registry.observe() } catch { /* 14.3 step 1: no observation, so nothing is issued for this event. */ }
      }
      let spent = false // The event's one observation goes to the first witness-bound write (14.3 rule 5), even when that write could not issue.
      return Object.freeze({
        bound<T>(session: string, native: NativeSessionRecord, write: (marks: CaptureMarks) => T): T {
          const owner = trackingOwner()
          const persist = (marks: CaptureMarks) => deps.withOrigin ? deps.withOrigin(native, () => write(marks)) : write(marks)
          if (!owner) return witness.bound(session, () => persist(WITHOUT_TRACKING))
          const { author, read } = take(session, native)
          let binding: WitnessBinding | null = null
          if (observation !== undefined && !spent) {
            spent = true
            if (read !== undefined) binding = issue({ ...read, observation })
          }
          return witness.bound(session, () => persist(marksOf(owner, author)), binding)
        },
        direct(session: string, native: NativeSessionRecord): CaptureMarks {
          const owner = trackingOwner()
          return owner ? marksOf(owner, take(session, native).author) : WITHOUT_TRACKING
        },
      })
    },
  })
}
