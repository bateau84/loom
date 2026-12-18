/**
 * Fresh Plan-reporter controls, owner side (ARS-024 section 9, rules 2 and 5): the cross-Session control from a Plan task to the Session
 * that reported it. ISOLATED OWNER MODULE: no route, handler or page imports it, and it writes nothing but the registry's own issuance.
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
 */
import { directAuthorMarks, ledgerAuthorMark, marksSinceFromStore } from "./session-reference-marks.js"
import type { AdmittedRead, Handle64, SessionRegistry } from "./session-registry.js"
import { decideControl, prepareSession, releaseControl, type ControlDecision, type ControlWithheld } from "./session-window.js"
import type { SQL } from "./store.js"

/** One Plan task's deciding report: the reporter's own fresh read in this answer and the report's ledger `seq`. */
export type ReporterCandidate = Readonly<{ read: AdmittedRead; seq: number; eligible: boolean }>
export type ReporterWithheld = ControlWithheld | "answer-unavailable" | "marks-unavailable" | "inconsistent"
export type ReporterDecision =
  | Readonly<{ kind: "decided"; handle: Handle64; id: string; g: number }>
  | Readonly<{ kind: "withheld"; reason: ReporterWithheld }>

export interface ReporterControls {
  /** One decision per candidate, in order. Synchronous. A `decided` control is not released until `release` agrees. */
  decide(input: Readonly<{ candidates: readonly ReporterCandidate[]; hPost: number }>): readonly ReporterDecision[]
  /** The final supersession guard, in the same synchronous block as the release: the decided generation must still be its Session's last. */
  release(decision: ReporterDecision): "released" | "withheld"
}

export function createReporterControls(deps: { db: SQL; registry: SessionRegistry }): ReporterControls {
  const withheld = (reason: ReporterWithheld): ReporterDecision => ({ kind: "withheld", reason })
  return {
    decide({ candidates, hPost }) {
      if (candidates.length === 0) return []
      let answer: ReturnType<SessionRegistry["issueAnswer"]>
      try { answer = deps.registry.issueAnswer({ reads: candidates.map(candidate => candidate.read), hPost, marksSince: marksSinceFromStore(deps.db) }) } catch { return candidates.map(() => withheld("answer-unavailable")) }
      if (answer.kind !== "issued") return candidates.map(() => withheld("answer-unavailable"))
      return candidates.map((candidate): ReporterDecision => {
        const issued = answer.byId.get(candidate.read.id)
        if (issued === undefined) return withheld("answer-unavailable")
        if (issued.kind !== "issued") return withheld("issue-not-T1-T2-T4")
        const reference = deps.registry.resolve(issued.handle)
        const marks = directAuthorMarks(deps.db, candidate.read.id)
        const mark = ledgerAuthorMark(deps.db, candidate.seq)
        if (reference === undefined || typeof marks === "string" || typeof mark === "string") return withheld("marks-unavailable")
        try {
          // The reporter's own reference and marks, against the fingerprint of THIS answer's read: never the viewer's.
          const snapshot = prepareSession(reference, candidate.read.cur, marks)
          const decision: ControlDecision = decideControl({ issued, snapshot,
            record: { eligible: candidate.eligible, position: { kind: "ledger", seq: candidate.seq }, ...(mark === null ? {} : { authorMark: mark }) } })
          return decision
        } catch { return withheld("inconsistent") }
      })
    },
    release: decision => (decision.kind === "decided" && releaseControl(decision, handle => deps.registry.current(handle)) === "released" ? "released" : "withheld"),
  }
}
