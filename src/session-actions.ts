import { randomBytes } from "node:crypto"
import type { EngineeringHistory, SessionActionsPosition } from "./engineering-history.js"
import type { SessionHandles } from "./session-catalog.js"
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
// every kind of unavailability is the one body the catalog and journal use.
//
// Each answer is built and serialized in ONE synchronous block that makes no
// native call and never uses the catalog's `select`. The returned string is the
// final response body; the caller hands it to the response in the same turn.
// Eligibility is never remembered: a handle names a Session and an Action, and
// every request re-derives the tie and re-reads the Store, so a restriction
// that appears later withholds the next answer.

/** Action handles one owner will remember. A full table makes the read unavailable; it never evicts. */
export const ACTION_HANDLE_BOUND = 2000
/** Continuations are revisitable (Previous/Back); the oldest one is forgotten first. */
export const ACTIONS_CONTINUATION_BOUND = 64

export interface SessionActions {
  /** The list answer for a Session handle: its tied Actions, first page or the page `continuation` names. */
  list(handle: unknown, continuation?: unknown): string
  /** One tied Action's saved Plan, named by the Action handle this Session's list issued. */
  plan(handle: unknown, action: unknown): string
}

const token = () => randomBytes(32).toString("hex")

export function createSessionActions(deps: {
  handles: SessionHandles
  history: Pick<EngineeringHistory, "sessionActions" | "sessionPlan">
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
        session: { handle: self.entry.handle, label: self.entry.label },
        actions: read.actions.map(action => ({
          handle: issue(self.native, action.action_id), title: action.title, goal: action.goal, state: action.state,
          ties: action.ties, plan: action.plan })),
        continuation: read.next_after === null ? null : remember({ native: self.native, after: read.next_after }),
      })
    }),
    plan: (handle, action) => guarded(() => {
      const self = session(handle)
      const target = self && typeof action === "string" ? byHandle.get(action) : undefined
      // The Action handle is accepted only with the Session handle it was issued for.
      if (!self || !target || target.native !== self.native) return UNAVAILABLE_BODY
      const read = deps.history.sessionPlan({ session_id: self.native, action_id: target.action })
      if (read.status !== "available") return UNAVAILABLE_BODY
      return JSON.stringify({
        session: { handle: self.entry.handle, label: self.entry.label },
        action: { handle: action, title: read.action.title },
        plan: read.plan,
      })
    }),
  }
}
