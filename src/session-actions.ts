import { randomBytes } from "node:crypto"
import type { EngineeringHistory, SessionActionsPosition } from "./engineering-history.js"
import { releasedPlan, type PlanRoster } from "./retained-journal.js"
import { createSessionAdmission, type EntryHandles, type PlacementCheck, type SessionHandles } from "./session-catalog.js"
import { UNAVAILABLE_BODY } from "./session-journal.js"

// The Session–Action associations and saved Plans one live plugin instance
// serves to the local site (ADR-006).
//
// For a Session handle the catalog issued, it answers two questions from the
// project's own Loom Store: which Actions that Session is directly tied to, and
// what one of those Actions' saved Plan says. The projection is
// `EngineeringHistory.sessionActions` / `sessionPlan`; this module only owns the
// opaque handles and the release block. A browser (or any local program) never
// sees an Action ID, record ID, ledger position, native ID or report text, and
// every kind of unavailability is the one body the catalog and journal use. These routes read nothing native of the
// selected Session, so they name it by its handle alone: no title (ARS-022 section 4).
//
// Each answer is built and serialized in ONE synchronous block that never uses
// the catalog's `select`. The list makes no native call. The Plan route may make
// native admission reads for the Sessions that reported its tasks (ADR-007
// section 4), always BEFORE that block; the block itself makes none. The final
// bytes are handed to the response in the same turn.
// Eligibility is never remembered: a handle names a Session and an Action, and
// every request re-derives the tie and re-reads the Store, so a restriction
// that appears later withholds the next answer.
//
// Placement (ADR-011 section 7, open question O2): the list and the Plan body of an
// already-issued handle are released without a fresh admission, exactly as ADR-006
// decided, so they do not depend on the placement source. Only a reporter link
// does: each reporting Session passes the full admission, placement included,
// or its tasks get no link.

/** Times the Plan route re-reads a deciding-report roster that moved while its admission reads were in flight, before answering unavailable. */
export const PLAN_ROSTER_ATTEMPTS = 3
/** Action handles one owner will remember. A full table makes the read unavailable; it never evicts. */
export const ACTION_HANDLE_BOUND = 2000
/** Continuations are revisitable (Previous/Back); the oldest one is forgotten first. */
export const ACTIONS_CONTINUATION_BOUND = 64

export interface SessionActions {
  /** The list answer for a Session handle: its tied Actions, first page or the page `continuation` names. */
  list(handle: unknown, continuation?: unknown): string
  /**
   * One tied Action's saved Plan, named by the Action handle this Session's list issued, with a task's deciding report linked
   * to its exact journal entry where ADR-007 section 4 allows it. `send` is called exactly once with the final bytes, in the
   * same synchronous turn that built them.
   */
  plan(handle: unknown, action: unknown, send: (json: string) => void): Promise<void>
}

const token = () => randomBytes(32).toString("hex")

export function createSessionActions(deps: {
  handles: SessionHandles
  history: Pick<EngineeringHistory, "sessionActions" | "sessionPlan" | "planRoster" | "ledgerBoundary">
  /** The owner's one entry codec; the journal and the Plan route share it. */
  entries: EntryHandles
  /** One native Session read, the scope check and the placement check, for the reporting Sessions' admission (ADR-007, ADR-011 section 7). */
  get(sessionID: string): Promise<Record<string, unknown>>
  isLocal(session: Record<string, unknown>): Promise<boolean>
  placement: PlacementCheck
  signal: AbortSignal
  /** Receives a fixed message only; never native text, identifiers or paths. */
  report(message: string): void
}): SessionActions {
  const byHandle = new Map<string, { native: string; action: string }>()
  const byPair = new Map<string, string>()
  const positions = new Map<string, { native: string; after: SessionActionsPosition }>()
  const forget = () => { byHandle.clear(); byPair.clear(); positions.clear() }
  if (deps.signal.aborted) forget()
  else deps.signal.addEventListener("abort", forget, { once: true })

  // A handle is issued only for an Action the projection just returned for that Session, never from a request.
  const issue = (native: string, action: string): string => {
    const key = `${native}\0${action}`
    const known = byPair.get(key)
    if (known) return known
    if (byHandle.size >= ACTION_HANDLE_BOUND) throw new Error("Action handle table is full")
    const handle = token()
    byHandle.set(handle, { native, action })
    byPair.set(key, handle)
    return handle
  }
  const remember = (position: { native: string; after: SessionActionsPosition }) => {
    const handle = token()
    positions.set(handle, position)
    if (positions.size > ACTIONS_CONTINUATION_BOUND) positions.delete(positions.keys().next().value!)
    return handle
  }

  const admit = createSessionAdmission(deps)
  const guarded = (work: () => string): string => {
    try {
      return work()
    } catch (error) {
      if (deps.handles.live()) deps.report(`Dashboard Session Actions failed (${error instanceof Error ? error.name : "error"})`)
      return UNAVAILABLE_BODY
    }
  }

  const session = (handle: unknown) => {
    if (!deps.handles.live()) return undefined
    const native = deps.handles.nativeOf(handle)
    const entry = native === undefined ? undefined : deps.handles.entry(native)
    return native === undefined || !entry ? undefined : { native, entry }
  }

  return {
    list: (handle, continuation) => guarded(() => {
      const self = session(handle)
      if (!self) return UNAVAILABLE_BODY
      let after: SessionActionsPosition | undefined
      if (continuation !== undefined) {
        const position = typeof continuation === "string" ? positions.get(continuation) : undefined
        if (!position || position.native !== self.native) return UNAVAILABLE_BODY
        after = position.after
      }
      const read = deps.history.sessionActions({ session_id: self.native, ...(after ? { after } : {}) })
      if (read.status !== "available") return UNAVAILABLE_BODY
      return JSON.stringify({
        session: { handle: self.entry.handle },
        actions: read.actions.map(action => ({
          handle: issue(self.native, action.action_id), title: action.title, goal: action.goal, state: action.state,
          ties: action.ties, plan: action.plan })),
        continuation: read.next_after === null ? null : remember({ native: self.native, after: read.next_after }),
      })
    }),
    plan: async (handle, action, send) => {
      // Native admission reads run before the block, one per distinct reporting Session of ONE visible roster of deciding reports, each
      // after that Session's own boundary read. The positions are counted from the Plan answer itself first: beyond the cutoff nothing is
      // probed. The block then accepts only an answer built from that same roster. A roster is required: one that could not be
      // established binds nothing, and an answer built without it would be a Plan with its links silently missing. So a failed preflight is
      // read again like a moved roster, never released as a mix of probed and unprobed positions; a roster that keeps moving, or never
      // establishes, is the unavailable answer. (A stable empty or over-the-cutoff roster IS a roster: it releases a Plan with no links.)
      let body = UNAVAILABLE_BODY
      for (let attempt = 0; attempt < PLAN_ROSTER_ATTEMPTS; attempt++) {
        const self = session(handle)
        const target = self && typeof action === "string" ? byHandle.get(action) : undefined
        // The Action handle is accepted only with the Session handle it was issued for.
        if (!self || !target || target.native !== self.native) break
        const boundaries = new Map<string, number>()
        let roster: PlanRoster | undefined
        try {
          roster = deps.history.planRoster({ session_id: self.native, action_id: target.action })
          const reads = (roster?.sessions ?? []).map(id => ({ id, boundary: deps.history.ledgerBoundary() }))
          for (const read of await Promise.all(reads.map(async read => (await admit(read.id)).admitted ? read : undefined)))
            if (read) boundaries.set(read.id, read.boundary)
        } catch { roster = undefined }
        if (!roster) continue
        const bound = roster
        let drifted = false
        body = guarded(() => {
          const now = session(handle)
          if (!now || now.native !== self.native) return UNAVAILABLE_BODY
          const read = deps.history.sessionPlan({ session_id: self.native, action_id: target.action, probed: { roster: bound.key, boundaries } })
          if (read.status === "unavailable" && read.reason === "drift") { drifted = true; return UNAVAILABLE_BODY }
          if (read.status !== "available") return UNAVAILABLE_BODY
          return JSON.stringify({
            session: { handle: now.entry.handle },
            action: { handle: action, title: read.action.title },
            // Only `last_report` gains a key. A position the owner did not link, or whose handles cannot be issued, stays exactly as read.
            plan: releasedPlan(read.plan, read.task_links, linked => {
              const reporter = deps.handles.issue(linked.session_id)
              const entry = deps.entries.seal({ session: linked.session_id, seq: linked.seq, record_id: linked.record_id, sha256: linked.sha256 })
              return reporter && entry !== undefined ? { session: reporter.handle, entry } : undefined
            }),
          })
        })
        if (!drifted) break
        body = UNAVAILABLE_BODY
      }
      try { send(body) } catch { /* The connection is gone; there is nothing left to hand over. */ }
    },
  }
}
