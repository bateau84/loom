import {
  pairedRowLocal, selectCandidates,
  type CandidateIdentity, type Classification, type DispatchFact, type DispatchItem, type DispatchPosition, type DispatchReads, type FamilyMember, type Modes, type OwnerRead,
} from "./dispatch-recipient.js"
import { releaseDispatchPage, type GenerationGuard, type ReleasedAnswer } from "./dispatch-release.js"
import { releasedRetainedFact, type JournalFact, type RetainedJournal, type TimelineRow } from "./retained-journal.js"
import { withOwnerSnapshots } from "./semantic-reader.js"
import type { SessionIdentity } from "./session-catalog.js"
import { attributionContext, directHistory } from "./session-fingerprint.js"
import { SESSION_LIFETIME_MARK_TABLE, inspectSessionMarkSchema } from "./session-lifetime-marks.js"
import type { Evidence, Reference } from "./session-registry.js"
import { classifyFresh, prepareSession, type Item, type SessionSnapshot } from "./session-window.js"
import type { SQL } from "./store.js"

// The retained Timeline's backend projection (ARS-025 section 3 and 4.1 steps 5b to 10), over the ONE Loom Store snapshot of the answer.
//
// ISOLATED: nothing imports it except `EngineeringHistory`, which only exposes it. No route, listener, catalog, handle table, registry or
// startup uses it; activation and integration stay held (ADR-014 F4 and F5, ARS-024 Confirmation, ARS-025 "Not unblocked here").
//
// What it owns. Inside one `withOwnerSnapshots` it reads the Session's facts by the journal's ONE fact rule (so a classified, `system`,
// unreadable or malformed row is not input: ARS-023 Y3 and Y4), the marks written with those facts, and the direct histories ADR-014 section 4
// classifies from; classifies every fact against the Session's current fingerprint (ARS-024 section 7.3, with a finish matched exactly to its
// start taking the start's seat and class); hands the result, with the caller's family and lookup reads, to the reviewed `releaseDispatchPage`
// (which drops a different-lifetime row BEFORE any pairing or key count); and maps the released answer to the ARS-025 body.
//
// What it does not own, and takes as input. The viewed Session's admission, fresh fingerprint and registry reference (`subject`); the family F
// and its handles; the host lookup's results; the registry's generation guard; the entry handle codec; the continuation table; the titles.
// It reads no native record and issues no handle. Eligibility is never an input: it comes from the Store's rule and the marks, and a caller
// cannot assert it. Steps 1 to 5a of ARS-025 section 4.1 (unknown handle or continuation, T6/T7, an O3 continuation, an admitted but superseded
// handle) are the owner's and are decided before this runs; the O3 witness body is the journal owner's (`journal-rule`).
//
// Private handling (OC-003). Nothing returned or thrown here carries a fingerprint, key, ledger `seq`, record ID, digest, native ID or count.

const MARKS = SESSION_LIFETIME_MARK_TABLE
const MARK_COLUMNS = "m.subject,m.subject_id,m.role,m.session_id,m.fp,m.key_id,m.kind,m.basis,m.ledger_hw"

/** One fresh admission of a Session as the answer's own read and `issue` left it: the registry's reference and the fingerprint of that read. */
export type TimelineSubject = Readonly<{ reference: Reference; cur: Evidence }>

export type FactOccurrence = Readonly<{
  occurrence: "fact"; dated: boolean; tied: boolean
  attribution: "best-effort" | "provisional" | null
  fact: ReturnType<typeof releasedRetainedFact>
}>
export type NoteOccurrence = Readonly<{
  occurrence: "note"; dated: boolean; tied: boolean
  attribution: "provisional" | null
  /** Null exactly when `dated` is false. */
  created_at: string | null
  child: SessionIdentity
}>
export type Occurrence = FactOccurrence | NoteOccurrence
/** The wire body, with exactly these keys in this order. `continuation` is what `remember` returned for the next position, or null at the end. */
export type TimelinePage = Readonly<{
  session: SessionIdentity; scope: "retained"; tracking: boolean; family: "links" | "unavailable"; occurrences: Occurrence[]; continuation: string | null
}>

/**
 * `page`: the body. `changed`, `interrupted` and `unavailable` are the three plain bodies. `journal-rule`: the answer is the journal rule of
 * ARS-025 section 4.1 (an O3 body when the instance witnessed showable rows, otherwise the unavailable body), which the journal owner applies:
 * X is not admitted in this request (a completed admission refused it, or its read failed on a first page or under a superseded handle).
 */
export type TimelineAnswer =
  | Readonly<{ status: "page"; body: TimelinePage }>
  | Readonly<{ status: "changed" | "interrupted" | "unavailable" | "journal-rule" }>

export type TimelineInput = Readonly<{
  /** X: the Loom Session ID, and its admitted identity (handle, and the title of the record that admitted it in this request). */
  session: string
  self: SessionIdentity
  /** The read boundary b, taken BEFORE the asynchronous admission read: the one frozen cutoff of every read here. */
  boundary: number
  /** 1 to the Timeline page limit. */
  limit: number
  /** Absent on a first page; otherwise the position the owner stored for the continuation. */
  after?: DispatchPosition
  /** The owner instance key of the three keyed digests. */
  key: string | Uint8Array
  /** The owner's one decision per instance (ARS-025 section 1). False: no mark is read, nothing is attributed and no recipient binds. */
  tracking: boolean
  /** X's fresh admission. Required when `tracking` is true; with `cur` null (K off, an optional miss) nothing classifies beyond unestablished. */
  subject?: TimelineSubject
  /** A family member's fresh admission, asked only when a recipient lifetime must be decided (B2 step 6.5). Undefined: unestablished. */
  child: (child: string) => TimelineSubject | undefined
  /** N_X, N_F and the released host batches. L_f is read here. */
  reads: Pick<DispatchReads, "owner" | "family" | "lookups">
  /** The registry's `current`, evaluated in this call's own synchronous turn (ARS-024 section 9). */
  generations: GenerationGuard
  /** The member's identity as issued in this request. Its `handle` must be the member's own. */
  identity: (member: FamilyMember) => SessionIdentity
  /** The sealed entry handle of a fact, or undefined when it cannot be sealed (the whole answer is then unavailable, as today). */
  entry: (fact: JournalFact) => string | undefined
  /** Stores the next position in the owner's continuation table (bound 64) and returns its opaque key. Called once, only for a page that is released. */
  remember: (next: DispatchPosition) => string
}>

type RowMarks = { author?: Readonly<Record<string, unknown>>; reported?: Readonly<Record<string, unknown>> }
type Marks = ReadonlyMap<number, RowMarks>

const markOf = (row: Record<string, unknown>): Readonly<Record<string, unknown>> =>
  ({ subject: row.subject, subjectId: row.subject_id, role: row.role, sessionId: row.session_id, kind: row.kind, fp: row.fp, keyId: row.key_id, basis: row.basis, ledgerHw: row.ledger_hw })

/**
 * The first page of the outcomes of ARS-025 section 4.1 steps 6 to 10, for a released answer that is not a page. `later` is a page after the
 * first. The module cannot return `changed` or `interrupted` on a first page, nor `unavailable` on a later one; if one arrives, the release
 * fails closed (ARS-024 section 9, "Statuses the module cannot return").
 */
export function stoppedAnswer(answer: Exclude<ReleasedAnswer, { status: "page" }>, owner: OwnerRead, later: boolean): "changed" | "interrupted" | "unavailable" | "journal-rule" {
  switch (answer.status) {
    // A loss of an ADMITTED viewed Session is a changed view (step 4, 6 or 7); a refusal, or a failed read, is the journal rule (steps 5a, 5b, 6).
    case "lost": return owner.status === "admitted" ? "changed" : "journal-rule"
    case "changed": return later ? "changed" : "unavailable"
    case "interrupted": return later ? "interrupted" : "unavailable"
    // A first page whose own read of X failed is the journal rule (5b); with X admitted it is the plain unavailable body (step 8).
    case "unavailable": return later ? "interrupted" : owner.status === "failed" ? "journal-rule" : "unavailable"
    case "unavailable-plain": return later ? "interrupted" : "unavailable"
  }
}

/** A broken input contract is the caller's bug and is never an answer. The message names the rule, never a value. */
const caller: (what: string) => never = what => { throw new RangeError(`retained timeline: ${what}`) }

export class RetainedTimeline {
  constructor(private journal: RetainedJournal, private db: SQL, private limits: { page: number }) {}

  /**
   * The base read L0 (ARS-023 B2 step 1): the provisional candidates the host lookup is to be asked about, from the Store's facts at `boundary`
   * by row-local conditions only. No class is computed and nothing about X's admission is assumed, so the set is a superset of what can bind.
   * Without tracking no mark is read and no candidate exists: nothing could bind, so no host statement is worth issuing.
   */
  candidates(input: { session: string; boundary: number; tracking: boolean }): { status: "available"; candidates: CandidateIdentity[] } | { status: "unavailable" } {
    if (!input.tracking) return { status: "available", candidates: [] }
    const read = withOwnerSnapshots([this.db], () => {
      const rows = this.journal.timelineRows(input.session, input.boundary)
      if (rows.status !== "available") return undefined
      try { return { rows: rows.rows, marks: this.rowMarks(input.session, input.boundary) } } catch { return undefined }
    })
    return read ? { status: "available", candidates: selectCandidates(dispatchFacts(read.rows, read.marks), input.boundary) } : { status: "unavailable" }
  }

  /** One Timeline answer: ARS-025 section 3 and the outcomes of section 4.1 from step 5a on, in one Store snapshot at `input.boundary`. */
  page(input: TimelineInput): TimelineAnswer {
    this.check(input)
    const later = input.after !== undefined
    const read = withOwnerSnapshots([this.db], () => this.read(input))
    if (read.kind === "stopped") return { status: read.status }
    const body = this.body(input, read)
    return body === undefined ? { status: later ? "interrupted" : "unavailable" } : { status: "page", body }
  }

  private check(input: TimelineInput) {
    if (!Number.isSafeInteger(input.boundary) || input.boundary < 0) caller("the boundary is not a ledger position")
    if (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > this.limits.page) caller(`the limit is not 1 to ${this.limits.page}`)
    if (input.tracking) {
      if (input.subject === undefined) caller("tracking needs the viewed Session's fresh admission")
      else if (input.subject.reference.id !== input.session) caller("the subject is another Session")
    }
  }

  /** Reads, classifies and releases inside the snapshot. Everything that reaches outside the Store waits for the body. */
  private read(input: TimelineInput): Stopped | Released {
    const later = input.after !== undefined
    const stopped = (answer: Exclude<ReleasedAnswer, { status: "page" }>): Stopped => ({ kind: "stopped", status: stoppedAnswer(answer, input.reads.owner, later) })
    const rows = this.journal.timelineRows(input.session, input.boundary)
    let marks: Marks = new Map(), direct: readonly unknown[] = []
    let final: DispatchReads["final"] = { status: "failed" }
    if (rows.status === "available") {
      try {
        if (input.tracking) { marks = this.rowMarks(input.session, input.boundary); direct = this.directMarks(input.session) }
        final = { status: "ok", facts: [] }
      } catch { /* A failed read is a failed L_f, decided with the owner's loss first (precedence 1). */ }
    }
    const tracked = input.tracking && input.subject !== undefined ? this.prepare(input.subject, direct) : undefined
    const classes = new Map<number, Classification>()
    if (final.status === "ok" && rows.status === "available") {
      const facts = dispatchFacts(rows.rows, marks)
      const byId = new Map(facts.map(fact => [fact.id, fact]))
      for (const fact of facts) classes.set(fact.seq, tracked ? classify(tracked.snapshot, fact, byId, marks) : "unestablished")
      final = { status: "ok", facts: facts.map(fact => ({ ...fact, author: classes.get(fact.seq)! })) }
    }
    const children = new Map<string, SessionSnapshot | null>()
    const recipientClass = (finish: Readonly<{ seq: number; id: string }>, child: string): Classification => {
      const mark = marks.get(finish.seq)?.reported
      if (!tracked || mark === undefined) return "unestablished"
      if (!children.has(child)) children.set(child, this.prepareChild(input.child(child), child))
      const snapshot = children.get(child)
      return snapshot ? classifyFresh(snapshot, { eligible: true, position: { kind: "ledger", seq: finish.seq }, mark }) : "unestablished"
    }
    const released = releaseDispatchPage({ boundary: input.boundary, limit: input.limit, ...(input.after ? { after: input.after } : {}), key: input.key,
      reads: { owner: input.reads.owner, final, family: input.reads.family, lookups: input.reads.lookups }, recipientClass, generations: input.generations })
    if (released.status !== "page") return stopped(released)
    const onPage = new Set(released.items.flatMap(item => item.kind === "fact" ? [item.fact.seq] : []))
    const bodies = this.journal.timelineFacts(input.session, input.boundary, rows.status === "available" ? rows.rows.filter(row => onPage.has(row.seq)) : [])
    if (bodies.status !== "available") return { kind: "stopped", status: later ? "interrupted" : "unavailable" }
    return { kind: "released", items: released.items, next: released.next, modes: released.modes, facts: bodies.facts, classes, replaced: tracked?.replaced === true }
  }

  private prepare(subject: TimelineSubject, direct: readonly unknown[]) {
    const snapshot = prepareSession(subject.reference, subject.cur, direct)
    // A note is qualified only when ADR-014 section 4 establishes a known replacement of the viewed Session; it carries no class of its own.
    const context = subject.cur === null ? undefined : attributionContext(directHistory(subject.reference.id, subject.cur.keyId, direct), subject.cur)
    return { snapshot, replaced: context?.kind === "context" && context.knownReplacement }
  }

  /** A child's snapshot for the lifetime of a reported-child mark: only its ID's LAST generation can be matched (ADR-014 section 7). */
  private prepareChild(subject: TimelineSubject | undefined, child: string): SessionSnapshot | null {
    if (subject === undefined) return null
    if (subject.reference.id !== child) caller("a child's admission names another Session")
    if (subject.reference.g !== subject.reference.generations.length - 1) return null
    return prepareSession(subject.reference, subject.cur, this.directMarks(child))
  }

  /** The author and reported-child marks written WITH the Session's own facts at or before the boundary. Nothing is inferred from another row. */
  private rowMarks(session: string, boundary: number): Marks {
    const marks = new Map<number, RowMarks>()
    if (inspectSessionMarkSchema(this.db) !== "intact") return marks
    const rows = this.db.prepare(`SELECT ${MARK_COLUMNS} FROM ${MARKS} AS m JOIN ledger AS l ON l.seq=m.subject_id
      WHERE m.subject='ledger' AND l.session_id=? AND l.seq<=? AND m.role IN ('author','reported-child')`).all(session, boundary) as Record<string, unknown>[]
    for (const row of rows) {
      const seq = row.subject_id as number, entry = marks.get(seq) ?? {}
      entry[row.role === "author" ? "author" : "reported"] = markOf(row)
      marks.set(seq, entry)
    }
    return marks
  }

  /** The stored direct author marks that name the Session, wherever they sit in the ledger: the ID's direct history (ADR-014 section 4). */
  private directMarks(session: string): readonly unknown[] {
    if (inspectSessionMarkSchema(this.db) !== "intact") return []
    return (this.db.prepare(`SELECT ${MARK_COLUMNS} FROM ${MARKS} AS m WHERE m.subject='ledger' AND m.role='author' AND m.kind='direct' AND m.session_id=?`)
      .all(session) as Record<string, unknown>[]).map(markOf)
  }

  /** The wire body of a released page, or undefined when an entry cannot be sealed. */
  private body(input: TimelineInput, read: Released): TimelinePage | undefined {
    const members = input.reads.family.status === "ok" && read.modes.family === "family-links" ? input.reads.family.members : []
    const byHandle = new Map<string, FamilyMember>(), byChild = new Map<string, FamilyMember>()
    for (const member of members) {
      if (member.handle === null) caller("a family member has no handle")
      byHandle.set(member.handle!, member); byChild.set(member.child, member)
    }
    const identityOf = (member: FamilyMember): SessionIdentity => {
      const identity = input.identity(member)
      if (identity.handle !== member.handle) caller("a member's identity is another handle")
      return identity
    }
    const label = (seq: number) => !input.tracking ? null : read.classes.get(seq) === "matched" ? "best-effort" as const : "provisional" as const
    const occurrences: Occurrence[] = []
    for (const item of read.items) {
      if (item.kind === "note") {
        const member = byChild.get(item.child.child) ?? caller("a note names a child outside the family read")
        const created = item.child.created
        if (created !== null && Number.isNaN(new Date(created).getTime())) caller("a child's creation time is not a date")
        occurrences.push({ occurrence: "note", dated: item.dated, tied: item.tied, attribution: input.tracking && read.replaced ? "provisional" : null,
          created_at: item.dated && created !== null ? new Date(created).toISOString() : null, child: identityOf(member) })
        continue
      }
      const fact = read.facts.get(item.fact.seq) ?? caller("a page fact has no body")
      const entry = input.entry(fact)
      if (entry === undefined) return undefined
      const recipient = item.dispatch?.handle ? identityOf(byHandle.get(item.dispatch.handle) ?? caller("a recipient is outside the family read")) : null
      const listed: JournalFact = { ...fact, ...(isCall(fact) ? { dispatch: item.dispatch && { outcome: item.dispatch.outcome } } : {}) }
      occurrences.push({ occurrence: "fact", dated: item.dated, tied: item.tied, attribution: label(item.fact.seq), fact: releasedRetainedFact(listed, entry, recipient) })
    }
    return { session: input.self, scope: "retained", tracking: input.tracking, family: read.modes.family === "family-links" ? "links" : "unavailable", occurrences,
      continuation: read.next === null ? null : input.remember(read.next) }
  }
}

type Stopped = Readonly<{ kind: "stopped"; status: "changed" | "interrupted" | "unavailable" | "journal-rule" }>
type Released = Readonly<{
  kind: "released"; items: readonly DispatchItem[]; next: DispatchPosition | null; modes: Modes
  facts: ReadonlyMap<number, JournalFact>; classes: ReadonlyMap<number, Classification>; replaced: boolean
}>

const isCall = (fact: JournalFact) => fact.kind === "tool-started" || fact.kind === "tool-finished"

/** Every fact as the dispatch decisions read it. `author` is a placeholder until classified. A mark counts only as present, never by value. */
function dispatchFacts(rows: readonly TimelineRow[], marks: Marks): DispatchFact[] {
  return rows.map(row => ({
    seq: row.seq, id: row.id, agent: row.agent, time: Date.parse(row.recorded_at), meta: JSON.stringify([row.seq, row.recorded_at, row.id, row.kind, row.agent, row.bytes]),
    author: "unestablished" as const,
    call: row.call && { ...row.call, authorMark: marks.get(row.seq)?.author !== undefined, reportedChildMark: marks.get(row.seq)?.reported !== undefined },
  }))
}

/**
 * ADR-014 section 4 against X's current fingerprint (ARS-024 section 7.3). A fact's class is that of its own author mark; a finish matched
 * exactly to its start (ADR-007 conditions 1 to 6) takes the start's seat and the start's mark, never a fresh read and never by equal
 * fingerprints alone. A row with no mark is unestablished.
 */
function classify(snapshot: SessionSnapshot, fact: DispatchFact, byId: ReadonlyMap<string, DispatchFact>, marks: Marks): Classification {
  const item: Item = { eligible: true, position: { kind: "ledger", seq: fact.seq }, mark: marks.get(fact.seq)?.author ?? null }
  const start = fact.call?.phase === "finished" && fact.call.startId !== null ? byId.get(fact.call.startId) : undefined
  return classifyFresh(snapshot, start && pairedRowLocal(start, fact) ? { ...item, matchedStart: { seq: start.seq, mark: marks.get(start.seq)?.author ?? null } } : item)
}
