/**
 * Fresh Plan-reporter controls, owner side (ARS-024 section 9, rules 2 and 5): the cross-Session control from a Plan task to the Session
 * that reported it. ISOLATED OWNER MODULE: no route, handler or page imports it (only `session-reference-actions.ts`, itself imported by nothing yet, composes it), and it writes nothing but the registry's own issuance.
 *
 * This is deliberately NOT part of O2. The Plan body of an issued handle is released without a fresh admission, and its tie is classified by
 * `session-reference-ties` under the viewer's reference. A reporter is a different Session: it is evaluated here, in the answer that
 * releases the control, from ITS OWN fresh admission, and it never inherits the viewer's reference, window or class. In the other direction a
 * reporter's handle or admission never widens the viewer's window or classification.
 *
 * A control is released only when (rule 2, evaluated by `session-window.decideControl`):
 *  - the reporter t was admitted by this answer's own native read and `issue` gave T1, T2 or T4 (T3, T6 and T7 withhold it; no previously
 *    issued handle is required);
 *  - the deciding report r is independently eligible (decided by the Plan's own `taskTargets`, which only names eligible, admitted
 *    reporters) and is a ledger record whose own DIRECT author mark names t (a copied, Plan, focus or selection mark never counts);
 *  - t's current fingerprint is known and section 7.3 classifies r as matched: established history, no recurrence, no live downgrade;
 *  - and, at the final synchronous release, the returned generation is still t's last (`release`, V27b).
 * Otherwise the position stays exactly as read (no link, no reason, no count).
 *
 * `decide` runs the answer's one `issueAnswer`. The caller passes EVERY read of the answer in one call (I3a, I3b) and the high-water mark
 * read after its Store snapshot closed (`hPost`). It never throws for an unusable input: such a candidate is withheld.
 *
 * One candidate is one Plan TASK. A reporter of several tasks appears once per task, each with the SAME read of that Session: the registry
 * takes an observation once per ID, so exact repeats of one read are issued once (`distinctReads`) while every task keeps its own decision from
 * its own report. Reads with different observations are distinct and all stay; an inconsistent repeat is refused by the registry.
 *
 * Everything this reads from the Store (the reporters' marks, each report's own author mark and the intervening-mark probe) is read in ONE
 * owner snapshot, in this synchronous block: no snapshot is held across an await, and no part sees a commit the others do not. The snapshot is
 * ADR-016's `Store.ownerRead`: refused with no statement when the connection is in another transaction or cannot say, and released only after
 * its exact-name end is confirmed. Either failure withholds every control (`answer-unavailable`). Registry issuance made inside a dropped answer
 * stays, and no control from it is released.
 */
import { directAuthorMarks, ledgerAuthorMark, marksSinceFromStore } from "./session-reference-marks.js"
import { distinctReads } from "./session-reference-reads.js"
import type { AdmittedRead, Handle64, IssueOutcome, MarksSince, SessionRegistry } from "./session-registry.js"
import { decideControl, prepareSession, releaseControl, type ControlDecision, type ControlWithheld } from "./session-window.js"
import type { SQL, Store } from "./store.js"

/** One Plan task's deciding report: the reporter's own fresh read in this answer and the report's ledger `seq`. */
export type ReporterCandidate = Readonly<{ read: AdmittedRead; seq: number; eligible: boolean }>
export type ReporterWithheld = ControlWithheld | "answer-unavailable" | "marks-unavailable" | "inconsistent"
export type ReporterDecision =
  | Readonly<{ kind: "decided"; handle: Handle64; id: string; g: number }>
  | Readonly<{ kind: "withheld"; reason: ReporterWithheld }>

/**
 * The one issuance of an answer (ARS-024 I3b), as `issue` made it. `byId` is null when no read was issued: the registry refused the reads, the owner
 * lifetime ended or the registry threw. The registry checks and decides every ID before it writes, so such an issuance changed nothing, and
 * `decideIssued` withholds every control for it.
 */
export type ReporterIssuance = Readonly<{ byId: ReadonlyMap<string, IssueOutcome> | null }>

export interface ReporterControls {
  /** One decision per candidate, in order. Synchronous. A `decided` control is not released until `release` agrees. */
  decide(input: Readonly<{ candidates: readonly ReporterCandidate[]; hPost: number }>): readonly ReporterDecision[]
  /**
   * The answer's one `issueAnswer` over `reads`, for a caller that is already INSIDE its one owned read (ARS-025 section 11.3 step 7.1: the Plan
   * answer's final `bridge.source.decide`, whose `hPost` and `marksSince` are passed in). Exact repeats of one read are issued once. Never throws.
   */
  issue(input: Readonly<{ reads: readonly AdmittedRead[]; hPost: number; marksSince: MarksSince }>): ReporterIssuance
  /**
   * One decision per candidate, in order, from the issuance `issue` made earlier in the SAME owned read (section 11.3 step 7.4): it issues nothing and
   * opens no read of its own. Each candidate is decided on its own, from its own admitted read. Outside a transaction every control is withheld
   * (`answer-unavailable`): a decision from several snapshots is never released.
   */
  decideIssued(input: Readonly<{ issuance: ReporterIssuance; candidates: readonly ReporterCandidate[] }>): readonly ReporterDecision[]
  /** The final supersession guard, in the same synchronous block as the release: the decided generation must still be its Session's last. */
  release(decision: ReporterDecision): "released" | "withheld"
}

/** `store` is the Store whose connection is `db`: its `ownerRead` is the answer's one outermost read (ADR-016). */
export function createReporterControls(deps: { db: SQL; store: Pick<Store, "ownerRead">; registry: SessionRegistry }): ReporterControls {
  const withheld = (reason: ReporterWithheld): ReporterDecision => ({ kind: "withheld", reason })
  const issue: ReporterControls["issue"] = ({ reads, hPost, marksSince }) => {
    try {
      const answer = deps.registry.issueAnswer({ reads: distinctReads(reads), hPost, marksSince })
      return { byId: answer.kind === "issued" ? answer.byId : null }
    } catch { return { byId: null } }
  }
  const decideIssued: ReporterControls["decideIssued"] = ({ issuance, candidates }) => {
    const { byId } = issuance
    if (byId === null || deps.db.inTransaction !== true) return candidates.map(() => withheld("answer-unavailable"))
    return candidates.map((candidate): ReporterDecision => {
      const issued = byId.get(candidate.read.id)
      if (issued === undefined) return withheld("answer-unavailable")
      if (issued.kind !== "issued") return withheld("issue-not-T1-T2-T4")
      const reference = deps.registry.resolve(issued.handle)
      const marks = directAuthorMarks(deps.db, candidate.read.id)
      const mark = ledgerAuthorMark(deps.db, candidate.seq)
      if (reference === undefined || typeof marks === "string" || typeof mark === "string") return withheld("marks-unavailable")
      try {
        // The reporter's own reference and marks, against the fingerprint of THIS answer's read: never the viewer's.
        const snapshot = prepareSession(reference, candidate.read.cur, marks)
        return decideControl({ issued, snapshot,
          record: { eligible: candidate.eligible, position: { kind: "ledger", seq: candidate.seq }, ...(mark === null ? {} : { authorMark: mark }) } })
      } catch { return withheld("inconsistent") }
    })
  }
  return {
    decide({ candidates, hPost }) {
      if (candidates.length === 0) return []
      try {
        return deps.store.ownerRead(() => decideIssued({ issuance: issue({ reads: candidates.map(candidate => candidate.read), hPost, marksSince: marksSinceFromStore(deps.db) }), candidates }))
      } catch { return candidates.map(() => withheld("answer-unavailable")) }
    },
    issue,
    decideIssued,
    release: decision => (decision.kind === "decided" && releaseControl(decision, handle => deps.registry.current(handle)) === "released" ? "released" : "withheld"),
  }
}
