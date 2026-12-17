import { randomBytes } from "node:crypto"
import type { EngineeringHistory, SessionTimelinePosition } from "./engineering-history.js"
import { releasedFact, SESSION_TIMELINE_LIMITS } from "./engineering-history.js"
import { releasedEntry, releasedRetainedFact, releasedSkillStatistics, type JournalPosition, type JournalTarget, type WireLink } from "./retained-journal.js"
import { createSessionAdmission, type EntryHandles, type PlacementCheck, type SessionHandles, type SessionIdentity } from "./session-catalog.js"
import type { SessionWitness } from "./session-witness.js"

// The Session journal of ONE live plugin instance (ADR-005 section B, ADR-007).
//
// For a handle the catalog issued, ADMISSION IS CHECKED ON EVERY READ: the owner takes a
// read boundary M (the Store's largest ledger sequence), then asks the host whether the Session is
// in this site's scope now, then releases in one synchronous block. "In scope" includes ADR-011's
// placement: the host's own database must show the Session unplaced, in one snapshot acquired after the
// native reads. An unavailable placement source and a refused row are failed admissions like any other.
//  - Admitted: the Session's own retained rows at or before M (`scope: "retained"`), with
//    who acted, the tool, skill or lens, the host status, the agent's records and one sealed
//    entry handle per fact. A row committed after M is never in that answer.
//  - Not admitted (moved, deleted, unreadable, refused or placement unavailable) but this instance itself witnessed rows for it:
//    exactly the witnessed facts of ADR-005 section B (`scope: "this-instance"`, user rule
//    8ae14312), with kind, recorded time and agent only. It names no reason.
//  - Otherwise the one unavailable answer.
// There is NO fence: the host offers no synchronous current-location read, so a move between the
// admission read and the hand-over is not detected by that answer, which contains only rows
// committed before admission was confirmed. No answer claims to be current when sent.
//
// A link is a Session identity (a handle and the exact current title of a Session this very request admitted, or null), never a
// native ID (ARS-022). No record ID, ledger sequence,
// digest, native identifier, tool input or output, count of omitted links or gap leaves this module.
// The ordering rule is owned here, not by the listener. Every route ends in ONE synchronous block
// with no await, callback or timer; it hands the bytes to the response in the same turn.

export const JOURNAL_PAGE_LIMIT = SESSION_TIMELINE_LIMITS.page
/** Native reads for one request's witness-based family links (the fallback), the requested Session's own read included. */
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
  /** Answers one entry's detail for an entry handle this Session's retained journal issued. Same hand-over rule. */
  entry(handle: string, entry: string, send: (json: string) => void): Promise<void>
  /**
   * Answers the recorded skill-load statistics of one admitted Session and its eligible direct native children (ARS-020). Same
   * hand-over rule. A Session that is not admitted gets the unavailable answer, never a witnessed-rows fallback.
   */
  statistics(handle: string, send: (json: string) => void): Promise<void>
}

type Link = SessionIdentity
type Scope = "retained" | "this-instance"
/**
 * A family Session read before the synchronous block: its native ID, and the native record THIS request admitted for it (only the
 * retained family has one). Unverified until the block runs; neither the ID nor the record outlives the request.
 */
type Named = { id: string; admitted?: Record<string, unknown> }
type Family = { scope: Scope; parent: Named | undefined; children: Named[] }
type Position = { native: string; scope: Scope; after: JournalPosition | SessionTimelinePosition }

export function createSessionJournal(deps: {
  handles: SessionHandles
  entries: EntryHandles
  witness: SessionWitness
  history: Pick<EngineeringHistory, "ledgerBoundary" | "sessionJournal" | "sessionEntry" | "answerQuestionSession" | "sessionSkillStatistics">
  /** One native Session read (`ctx.session.get`). */
  get(sessionID: string): Promise<Record<string, unknown>>
  /** The native direct children of one Session in this project and directory (`ctx.session.list` with `parentID`), at most 50. */
  children(sessionID: string): Promise<unknown[]>
  /** Whether a native Session is in this site's scope: same project and workspace, and this owner's directory. */
  isLocal(session: Record<string, unknown>): Promise<boolean>
  /** ADR-011 placement admission, asked after the native reads of the records it is given. Required: there is no journal without it. */
  placement: PlacementCheck
  /** True only on the exact qualified OpenCode host; otherwise family links are withheld and nothing is read. */
  familyQualified: boolean
  signal: AbortSignal
  /** Receives a fixed message only; never native text, identifiers or paths. */
  report(message: string): void
}): SessionJournal {
  const positions = new Map<string, Position>()
  deps.signal.addEventListener("abort", () => positions.clear(), { once: true })
  if (deps.signal.aborted) positions.clear()
  const remember = (position: Position) => {
    const token = randomBytes(32).toString("hex")
    positions.set(token, position)
    if (positions.size > JOURNAL_CONTINUATION_BOUND) positions.delete(positions.keys().next().value!)
    return token
  }

  const admit = createSessionAdmission(deps)

  // The creation-time parent of one Session record, or undefined when it is a fork or has none. `parentID` is written only when a
  // Session is created, so this is a family relation only; it is not a location fence and is never used as one.
  const parentOfRecord = (sessionID: string, session: Record<string, unknown>): string | undefined => {
    if (session.id !== sessionID || typeof session.parentID !== "string" || session.parentID === sessionID) return undefined
    if (session.fork !== undefined && session.fork !== null) return undefined
    return session.parentID
  }
  const parentOf = async (sessionID: string): Promise<string | undefined> => {
    try { return parentOfRecord(sessionID, await deps.get(sessionID)) } catch { return undefined } // Unknown: omitted, no placeholder or count.
  }

  // Witness-based family reads (ADR-005 section B): the candidates are the Sessions this instance witnessed. The requested
  // Session's own read is the admission read already made, so its Parent comes from that record and the bound stays 50 reads.
  const readWitnessFamily = async (native: string, own: Record<string, unknown> | undefined): Promise<Family> => {
    const candidates = deps.witness.sessions().filter(id => id !== native).slice(0, FAMILY_READ_BOUND - 1)
    const reads = await Promise.all(candidates.map(parentOf))
    const parent = own ? parentOfRecord(native, own) : undefined
    return { scope: "this-instance", parent: parent === undefined ? undefined : { id: parent }, children: candidates.filter((_, index) => reads[index] === native).map(id => ({ id })) }
  }

  // Retained family reads (ADR-007 "Family links", B1): a parent or child counts only when it is admitted in THIS request,
  // is no fork and is local. Whether the native child list is complete on the qualified host is unverified: no completeness is claimed.
  // The children are placed by ONE snapshot (ADR-011 section 7), acquired after the whole native child list and every `isLocal` read of it. An
  // unavailable placement source is "unavailable", not an empty list: statistics must not report a smaller count, and the journal omits its links.
  const readRetainedChildren = async (native: string): Promise<Named[] | "unavailable"> => {
    const candidates: Named[] = []
    try {
      for (const row of (await deps.children(native)).slice(0, 50)) {
        const child = row && typeof row === "object" ? row as Record<string, unknown> : undefined
        // The child-list row that passed these checks and `isLocal` is the record that admitted the child (ARS-022 section 4).
        if (child && typeof child.id === "string" && child.id !== native && child.parentID === native && (child.fork === undefined || child.fork === null)
          && !candidates.some(known => known.id === child.id) && await deps.isLocal(child)) candidates.push({ id: child.id, admitted: child })
      }
    } catch { /* A failed read omits only the links it would have made. */ }
    const placed = deps.placement(candidates.map(child => child.admitted!))
    return placed.available ? candidates.filter(child => placed.admitted.has(child.id)) : "unavailable"
  }
  const readRetainedFamily = async (native: string, session: Record<string, unknown>): Promise<Family> => {
    const parentID = parentOfRecord(native, session)
    const parentAdmission = parentID === undefined ? undefined : await admit(parentID)
    const parent = parentID !== undefined && parentAdmission?.admitted ? { id: parentID, admitted: parentAdmission.session } : undefined
    const children = await readRetainedChildren(native)
    return { scope: "retained", parent, children: children === "unavailable" ? [] : children }
  }

  // The identity of a Session named in a response: with the record that admitted it in this request, if any.
  const identityOf = (named: Named): Link | undefined => deps.handles.identity(named.id, named.admitted)

  // One synchronous block: no await, callback or timer.
  const release = (handle: string, continuation: string | undefined, read: { boundary: number | undefined; admitted: boolean; session?: Record<string, unknown>; family: Family | undefined }): string => {
    if (!deps.handles.live()) return UNAVAILABLE_BODY
    const native = deps.handles.nativeOf(handle)
    if (native === undefined || !deps.handles.entry(native)) return UNAVAILABLE_BODY
    const scope: Scope | undefined = read.admitted && read.boundary !== undefined ? "retained"
      : deps.witness.state === "active" && deps.witness.hasRows(native) ? "this-instance" : undefined
    if (scope === undefined) return UNAVAILABLE_BODY
    // Only the retained journal names its Session by title: its own admission read is the record. The instance-only journal names nobody.
    const self = deps.handles.identity(native, scope === "retained" ? read.session : undefined)
    if (!self) return UNAVAILABLE_BODY
    let after: JournalPosition | SessionTimelinePosition | undefined
    if (continuation !== undefined) {
      // A continuation from one scope is refused in the other: the page shows "This view changed".
      const position = positions.get(continuation)
      if (!position || position.native !== native || position.scope !== scope) return UNAVAILABLE_BODY
      after = position.after
    }
    const family = continuation === undefined && read.family?.scope === scope ? read.family : undefined
    if (scope === "retained") {
      const boundary = read.boundary!
      // The family targets' eligibility is asked of the SAME owner snapshot that reads this page (`page.family`): reading it afterwards would let
      // another connection commit in between. Each target was admitted in this request (`family`); only an eligible one is linked.
      const named = family ? [...(family.parent === undefined ? [] : [family.parent.id]), ...family.children.map(child => child.id)] : []
      const page = deps.history.sessionJournal({ session_id: native, boundary, ...(after ? { after: after as JournalPosition } : {}), limit: JOURNAL_PAGE_LIMIT,
        ...(named.length ? { family: named } : {}) })
      if (page.status !== "available") return UNAVAILABLE_BODY
      const facts = []
      for (const fact of page.facts) {
        const entry = deps.entries.seal({ session: native, seq: fact.seq, record_id: fact.record_id, sha256: fact.sha256 })
        if (entry === undefined) return UNAVAILABLE_BODY
        facts.push(releasedRetainedFact(fact, entry))
      }
      // A link needs the target's own journal eligible (classification admitted, within its row bound) and its admission, which `family`
      // carries from this request. Otherwise it is left out without a trace.
      const link = (target: Named): Link | undefined => page.family.includes(target.id) ? identityOf(target) : undefined
      let parent: Link | null = null
      const children: Link[] = []
      if (family) {
        parent = family.parent === undefined ? null : link(family.parent) ?? null
        for (const child of family.children) { const entry = link(child); if (entry) children.push(entry) }
      }
      return JSON.stringify({ session: self, scope, parent, children, facts,
        continuation: page.next_after === null ? null : remember({ native, scope, after: page.next_after }) })
    }
    // `this-instance`: ADR-005 section B, as M1 shipped it.
    const page = deps.witness.timeline(native, { ...(after ? { after: after as SessionTimelinePosition } : {}), limit: JOURNAL_PAGE_LIMIT })
    if (page.status !== "available") return UNAVAILABLE_BODY
    // A link needs BOTH journals independently eligible now: the same verification of every admitted row, of the
    // target as of the requested Session, runs here, before a handle is issued.
    const link = (target: Named): Link | undefined => deps.witness.hasRows(native) && deps.witness.eligible(target.id) ? identityOf(target) : undefined
    let parent: Link | null = null
    const children: Link[] = []
    if (family) {
      parent = family.parent === undefined ? null : link(family.parent) ?? null
      for (const child of family.children) { const entry = link(child); if (entry) children.push(entry) }
    }
    return JSON.stringify({ session: self, scope, parent, children, facts: page.events.map(releasedFact),
      continuation: page.next_after === null ? null : remember({ native, scope, after: page.next_after }) })
  }

  const wireLink = (native: string) => (target: JournalTarget): WireLink | undefined => {
    const entry = deps.entries.seal({ session: target.session_id, seq: target.seq, record_id: target.record_id, sha256: target.sha256 })
    if (entry === undefined) return undefined
    if (target.session_id === native) return { session: null, entry, kind: target.kind, recorded_at: target.recorded_at }
    const other = deps.handles.issue(target.session_id)
    return other && { session: other.handle, entry, kind: target.kind, recorded_at: target.recorded_at }
  }

  const finish = (send: (json: string) => void, work: () => string) => {
    let body: string
    try {
      body = work()
    } catch (error) {
      if (deps.handles.live()) deps.report(`Dashboard Session journal failed (${error instanceof Error ? error.name : "error"})`)
      body = UNAVAILABLE_BODY
    }
    try { send(body) } catch { /* The connection is gone; there is nothing left to hand over. */ }
  }

  return {
    async statistics(handle, send) {
      let read: { boundary: number; admitted: boolean; session?: Record<string, unknown>; children: Named[] | "unavailable" } | undefined
      try {
        const native = deps.handles.nativeOf(handle)
        if (native !== undefined && deps.handles.live()) {
          // 1. The read boundary, before the asynchronous admission read. 2. Admission now; the direct children only on the qualified host.
          // A Session that is not admitted has no statistics, even if this instance witnessed rows for it: counts never fall back.
          const boundary = deps.history.ledgerBoundary()
          const admission = await admit(native)
          read = { boundary, admitted: admission.admitted, ...(admission.admitted ? { session: admission.session } : {}),
            children: admission.admitted && deps.familyQualified ? await readRetainedChildren(native) : [] }
        }
      } catch (error) {
        if (deps.handles.live()) deps.report(`Dashboard Session journal failed (${error instanceof Error ? error.name : "error"})`)
        read = undefined
      }
      finish(send, () => {
        if (!deps.handles.live() || !read?.admitted) return UNAVAILABLE_BODY
        // Children whose placement could not be established are unknown, not absent: never a smaller count (ADR-011 section 7).
        if (read.children === "unavailable") return UNAVAILABLE_BODY
        const children = read.children
        const native = deps.handles.nativeOf(handle)
        const self = native === undefined || !deps.handles.entry(native) ? undefined : deps.handles.identity(native, read.session)
        if (native === undefined || !self) return UNAVAILABLE_BODY
        // A child is issued its handle only once it is eligible in the SAME snapshot that counts it (and the selected Session is eligible), so
        // an omitted child takes no handle slot, and a child that cannot be issued one is never counted or charged to the budget.
        // Each member is named from the record that admitted it in this request: the Session's own read, or its child-list row.
        const admitted = new Map<string, Record<string, unknown> | undefined>([[native, read.session], ...children.map(child => [child.id, child.admitted] as const)])
        const handleOf = new Map<string, Link>()
        const answer = deps.history.sessionSkillStatistics({ members: [native, ...children.map(child => child.id)], boundary: read.boundary, issue: id => {
          const issued = deps.handles.identity(id, admitted.get(id))
          if (issued) handleOf.set(id, issued)
          return issued !== undefined
        } })
        if (answer.status !== "available") return UNAVAILABLE_BODY
        return JSON.stringify({ session: self, children_read: deps.familyQualified,
          members: answer.members.map(member => releasedSkillStatistics(member, handleOf.get(member.session_id) ?? self)) })
      })
    },

    async respond(handle, continuation, send) {
      let read: { boundary: number | undefined; admitted: boolean; session?: Record<string, unknown>; family: Family | undefined } = { boundary: undefined, admitted: false, family: undefined }
      try {
        const native = deps.handles.nativeOf(handle)
        if (native !== undefined && deps.handles.live()) {
          // 1. The read boundary, before the asynchronous admission read.
          const boundary = deps.history.ledgerBoundary()
          // 2. Admission, now. Family reads run only on the exact qualified host, and only for the first page.
          const admission = await admit(native)
          read = { boundary, admitted: admission.admitted, ...(admission.admitted ? { session: admission.session } : {}), family: undefined }
          if (continuation === undefined && deps.familyQualified) {
            if (admission.admitted) read.family = await readRetainedFamily(native, admission.session!)
            else if (deps.witness.hasRows(native)) read.family = await readWitnessFamily(native, admission.session)
          }
        }
      } catch (error) {
        // Only the Store's own boundary read can reach here: admission and the family reads keep their failures to themselves.
        if (deps.handles.live()) deps.report(`Dashboard Session journal failed (${error instanceof Error ? error.name : "error"})`)
        read = { boundary: undefined, admitted: false, family: undefined }
      }
      finish(send, () => release(handle, continuation, read))
    },

    async entry(handle, entry, send) {
      let read: { boundary: number; admitted: boolean; session?: Record<string, unknown>; question?: { session_id: string; boundary: number; admitted: boolean } } | undefined
      try {
        const native = deps.handles.nativeOf(handle)
        const content = native === undefined ? undefined : deps.entries.open(entry, native)
        if (native !== undefined && content && deps.handles.live()) {
          // 1. The read boundary and, only for an answer, the one Session its own `question_id` names. No selection exists.
          const boundary = deps.history.ledgerBoundary()
          const asked = deps.history.answerQuestionSession({ session_id: native, boundary, record_id: content.record_id, seq: content.seq })
          // 2. Admission of the Session and, when the question's Session differs, of that one. At most two native reads, none for citations.
          const own = await admit(native)
          read = { boundary, admitted: own.admitted, ...(own.admitted ? { session: own.session } : {}) }
          if (own.admitted && asked !== undefined) {
            if (asked === native) read.question = { session_id: native, boundary, admitted: true }
            else {
              const askedBoundary = deps.history.ledgerBoundary()
              read.question = { session_id: asked, boundary: askedBoundary, admitted: (await admit(asked)).admitted }
            }
          }
        }
      } catch (error) {
        if (deps.handles.live()) deps.report(`Dashboard Session journal failed (${error instanceof Error ? error.name : "error"})`)
        read = undefined
      }
      finish(send, () => {
        if (!deps.handles.live() || !read?.admitted) return UNAVAILABLE_BODY
        const native = deps.handles.nativeOf(handle)
        const self = native === undefined || !deps.handles.entry(native) ? undefined : deps.handles.identity(native, read.session)
        const content = native === undefined ? undefined : deps.entries.open(entry, native)
        if (native === undefined || !self || !content) return UNAVAILABLE_BODY
        const detail = deps.history.sessionEntry({ session_id: native, boundary: read.boundary, record_id: content.record_id, seq: content.seq,
          sha256: content.sha256, ...(read.question ? { question: read.question } : {}) })
        if (detail.status !== "available") return UNAVAILABLE_BODY
        return JSON.stringify({ session: self, entry: releasedEntry(detail.entry, wireLink(native)) })
      })
    },
  }
}
