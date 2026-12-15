import { randomBytes } from "node:crypto"
import { releasedFact, SESSION_TIMELINE_LIMITS, type SessionTimelinePosition } from "./engineering-history.js"
import type { SessionHandles } from "./session-catalog.js"
import type { SessionWitness } from "./session-witness.js"

// The Session journal of ONE live plugin instance (ADR-005, section B).
//
// For a handle the catalog issued it releases: the Session's neutral label,
// the closed, verified facts the private witness holds for it (fixed kind,
// recorded time, configured agent ID), at most one Parent link and Child links.
// A link is a handle and a "Session N" label, never a native ID. Nothing else
// leaves this module: no record ID, ledger sequence, tool, skill or lens name,
// tool outcome, title, path, text, count or gap.
//
// The ordering rule is owned here, not by the listener: every asynchronous
// step (the native family reads) runs first; then ONE synchronous block checks
// the owner, resolves handles, re-verifies and projects the facts, rechecks the
// links, serializes and hands the bytes to the response. It reads nothing from
// the host and never uses the catalog's `select`.

export const JOURNAL_PAGE_LIMIT = SESSION_TIMELINE_LIMITS.page
/** Native reads for one request's family links, the requested Session's own read included. */
export const FAMILY_READ_BOUND = 50
/** Continuations are revisitable; the oldest is forgotten first. */
export const JOURNAL_CONTINUATION_BOUND = 64
/** The only answer for every kind of unavailability, byte for byte the catalog's. */
export const UNAVAILABLE_BODY = JSON.stringify({ status: "unavailable" })

export interface SessionJournal {
  /**
   * Answers one journal page. `send` is called exactly once, with the final
   * response bytes, in the same synchronous turn that verified them.
   */
  respond(handle: string, continuation: string | undefined, send: (json: string) => void): Promise<void>
}

type Link = { handle: string; label: string }
/** Native IDs of the family links read before the synchronous block; unverified until it runs. */
type Family = { parent: string | undefined; children: string[] }

export function createSessionJournal(deps: {
  handles: SessionHandles
  witness: SessionWitness
  /** One native Session read (`ctx.session.get`). */
  get(sessionID: string): Promise<Record<string, unknown>>
  /** True only on the exact qualified OpenCode host; otherwise family links are withheld and nothing is read. */
  familyQualified: boolean
  signal: AbortSignal
  /** Receives a fixed message only; never native text, identifiers or paths. */
  report(message: string): void
}): SessionJournal {
  const positions = new Map<string, { native: string; after: SessionTimelinePosition }>()
  deps.signal.addEventListener("abort", () => positions.clear(), { once: true })
  if (deps.signal.aborted) positions.clear()
  const remember = (position: { native: string; after: SessionTimelinePosition }) => {
    const token = randomBytes(32).toString("hex")
    positions.set(token, position)
    if (positions.size > JOURNAL_CONTINUATION_BOUND) positions.delete(positions.keys().next().value!)
    return token
  }

  // The creation-time parent of one Session, or undefined when the read fails, the
  // Session is a fork, or it has no parent. `parentID` is written only when a
  // Session is created, so a value read here stays true; it fences nothing mutable.
  const parentOf = async (sessionID: string): Promise<string | undefined> => {
    try {
      const session = await deps.get(sessionID)
      if (session.id !== sessionID || typeof session.parentID !== "string" || session.parentID === sessionID) return undefined
      if (session.fork !== undefined && session.fork !== null) return undefined
      return session.parentID
    } catch {
      return undefined // Unknown: the link is omitted, with no placeholder or count.
    }
  }

  const readFamily = async (native: string): Promise<Family> => {
    const candidates = deps.witness.sessions().filter(id => id !== native).slice(0, FAMILY_READ_BOUND - 1)
    const [own, ...reads] = await Promise.all([parentOf(native), ...candidates.map(parentOf)])
    return { parent: own, children: candidates.filter((_, index) => reads[index] === native) }
  }

  // One synchronous block: no await, callback or timer.
  const release = (handle: string, continuation: string | undefined, family: Family | undefined): string => {
    if (!deps.handles.live() || deps.witness.state !== "active") return UNAVAILABLE_BODY
    const native = deps.handles.nativeOf(handle)
    const self = native === undefined ? undefined : deps.handles.entry(native)
    if (native === undefined || !self) return UNAVAILABLE_BODY
    let after: SessionTimelinePosition | undefined
    if (continuation !== undefined) {
      const position = positions.get(continuation)
      if (!position || position.native !== native) return UNAVAILABLE_BODY
      after = position.after
    }
    const page = deps.witness.timeline(native, { ...(after ? { after } : {}), limit: JOURNAL_PAGE_LIMIT })
    if (page.status !== "available") return UNAVAILABLE_BODY
    // A link needs BOTH journals independently eligible now: the same verification of every admitted row, of the
    // target as of the requested Session, runs here, before a handle is issued. An ineligible target is left out
    // without a trace; the requested Session's own facts are unaffected. (The requested Session was just verified.)
    const link = (id: string): Link | undefined => {
      if (!deps.witness.hasRows(native) || !deps.witness.eligible(id)) return undefined
      const entry = deps.handles.issue(id)
      return entry && { handle: entry.handle, label: entry.label }
    }
    let parent: Link | null = null
    const children: Link[] = []
    if (continuation === undefined && family) {
      parent = family.parent === undefined ? null : link(family.parent) ?? null
      for (const child of family.children) {
        const entry = link(child)
        if (entry) children.push(entry)
      }
    }
    return JSON.stringify({
      session: { handle: self.handle, label: self.label },
      parent, children,
      facts: page.events.map(releasedFact),
      continuation: page.next_after === null ? null : remember({ native, after: page.next_after }),
    })
  }

  return {
    async respond(handle, continuation, send) {
      let family: Family | undefined
      try {
        const native = deps.handles.nativeOf(handle)
        if (continuation === undefined && native !== undefined && deps.familyQualified && deps.witness.hasRows(native))
          family = await readFamily(native)
      } catch {
        family = undefined
      }
      let body: string
      try {
        body = release(handle, continuation, family)
      } catch (error) {
        if (deps.handles.live()) deps.report(`Dashboard Session journal failed (${error instanceof Error ? error.name : "error"})`)
        body = UNAVAILABLE_BODY
      }
      try { send(body) } catch { /* The connection is gone; there is nothing left to hand over. */ }
    },
  }
}
