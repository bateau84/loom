/**
 * O3, owner side (ARS-024 sections 6 and 7.2; ARS-025 section 4.2 at c48e37a): the Session's witnessed rows, served under the ISSUED
 * REFERENCE a handle names, when the Session is not admitted now. ISOLATED OWNER MODULE: no route, listener, startup step or page imports it,
 * the journal and catalog are unchanged, and it writes nothing (the registry's issuance for family targets is its only effect).
 *
 * The caller (the route) decides WHICH body to serve: ARS-025 4.1's steps 1 to 5b and the journal rule decide that the Session is not
 * admitted and that an O3 body is the answer. This module builds that body and nothing else, so it can never serve a Session the route
 * admitted. It reads no native record of the viewed Session and names it by its handle with `title: null`: an O3 identity never has a title.
 *
 * Rows. Each admitted witness row is classified by `session-window`'s O3 rule against the reference's window W(G): a row bound to another
 * generation or lying outside the window is not sent; bound to this generation it is `best-effort` ("attributed"), qualified otherwise
 * (`provisional`). A row's binding is the `{ id, g }` the owner recorded when it wrote the row (`SessionWitness.bound`, only on T1, T2 or
 * T4); an unbound row inherits no generation by ID. A finish paired to its start takes the START's binding and place, from the witness,
 * never from a fresh read: a start this instance never witnessed gives an unbound finish. `tracking: false` sends `attribution: null`;
 * exclusion by binding and window still applies, because it needs no fingerprint.
 *
 * Verification. Every admitted row of the Session is verified against the committed ledger BEFORE any row is excluded (ADR-005 section A,
 * `SessionWitness.timeline`): the classification only decides what is shown, so an excluded row that changed still makes the page
 * unavailable. The marks, the paired starts, the whole-witness verification, the family eligibility and the pages are read in one owner
 * snapshot (`Store.ownerRead`, ADR-016), in one synchronous block; nothing here is `async` and no snapshot is held across an await. A page is
 * released only after that snapshot's exact-name end is confirmed; a refusal (the connection is in another transaction or cannot say) and a failed
 * end are the one unavailable answer. The continuation table is written only after that end, so a dropped page stores nothing and evicts nothing.
 *
 * Three entries, named by the caller (ARS-025 sections 4.1 and 4.2), because the body differs and the module must not infer it:
 *  - `first`: an ordinary first O3 page. It carries the witness-only family links when the caller supplies the owner's reads of the parent and
 *    children (`family`), or `null` when it has none to supply. A link is sent when the target is in the answer's own `issueAnswer` with T1
 *    to T4, its witnessed journal is eligible now, at least one of its rows shows under ITS reference by the same rules, and its handle is
 *    still current at the final release. Titles are null, always.
 *  - `retained-fallback`: the fresh first page of a NEW O3 chain that answers a retained request whose Session is no longer admitted (steps
 *    5a and 6). It never carries family links, whatever the caller holds: `parent: null`, `children: []`. It does not continue the retained
 *    chain (the caller discards it), and its continuation is an O3 continuation.
 *  - `continuation`: a later O3 page. No family either.
 * The answer names the entry it served, so the route's page handling (ARS-025 4.1) cannot mistake a fallback for an ordinary first page.
 * These are links to witnessed journals, not a header grid and not a retained-family note.
 *
 * Not here: statistics, counts, retained-family notes, recipients, dispatch, and anything from the retained journal (O3 never carries them).
 * The body contains no native ID, ledger `seq`, record ID, digest, fingerprint, reason or count.
 */
import { randomBytes } from "node:crypto"
import type { SessionTimelinePosition } from "./engineering-history.js"
import { releasedFact } from "./engineering-history.js"
import { directAuthorMarks, marksSinceFromStore, pairedStarts } from "./session-reference-marks.js"
import { distinctReads } from "./session-reference-reads.js"
import type { AdmittedRead, Handle64, Reference, SessionRegistry } from "./session-registry.js"
import type { AdmittedRow, SessionWitness } from "./session-witness.js"
import { classifyWitnessRow, prepareSession, type WitnessRow } from "./session-window.js"
import type { SQL, Store } from "./store.js"

export const WITNESS_PAGE_LIMIT = 50
/** O3 continuations are revisitable; the oldest is forgotten first (as the journal's). */
export const WITNESS_CONTINUATION_BOUND = 64
/** Family reads for one request, as the journal's `FAMILY_READ_BOUND`: the parent and the children together. */
export const WITNESS_FAMILY_BOUND = 50

export type WitnessAttribution = "best-effort" | "provisional" | null
export type WitnessIdentity = Readonly<{ handle: Handle64; title: null }>
export type WitnessFact = Readonly<{ kind: string; recorded_at: string; agent: string; attribution: WitnessAttribution }>
/** ARS-025 4.2, key for key and in this order. There is no `status` key. */
export type WitnessPage = Readonly<{
  session: WitnessIdentity
  scope: "this-instance"
  tracking: boolean
  parent: WitnessIdentity | null
  children: readonly WitnessIdentity[]
  facts: readonly WitnessFact[]
  continuation: string | null
}>
/** Which kind of O3 page was served. It is for the route, never sent: the body has no such key. */
export type WitnessEntry = "first" | "retained-fallback" | "continuation"
export type WitnessAnswer =
  | Readonly<{ status: "page"; entry: WitnessEntry; body: WitnessPage }>
  /** A witness range revised under a continuation (ARS-025 4.2). */
  | Readonly<{ status: "changed" }>
  | Readonly<{ status: "unavailable" }>

/** The owner's own native reads of the witness-only family of the viewed Session, for a first page. Each carries its observation (I3a). */
export type WitnessFamilyReads = Readonly<{ parent?: AdmittedRead; children: readonly AdmittedRead[]; hPost: number }>

/** The request, with its entry named. `family: null` on an ordinary first page is the caller saying it has no family reads: no link is sent. */
export type WitnessRequest =
  | Readonly<{ entry: "first"; handle: unknown; family: WitnessFamilyReads | null }>
  | Readonly<{ entry: "retained-fallback"; handle: unknown }>
  | Readonly<{ entry: "continuation"; handle: unknown; continuation: unknown }>

export interface WitnessAccess {
  /** One O3 page for `handle`. Synchronous, so the answer, the guard and the release are one block. */
  page(input: WitnessRequest): WitnessAnswer
}

type Shown = ReadonlyMap<number, "attributed" | "qualified">
type Position = Readonly<{ handle: string; after: SessionTimelinePosition }>
type Served = Readonly<{ status: "read"; entry: WitnessEntry; body: Omit<WitnessPage, "continuation">; next: Position | null }>
/** What the owned read returns: a plain answer, or a page that still lacks its continuation. */
type Read = Exclude<WitnessAnswer, { status: "page" }> | Served

/** `store` is the Store whose connection is `db` (and the witness's): its `ownerRead` is the page's one outermost read (ADR-016). */
export function createWitnessAccess(deps: { db: SQL; store: Pick<Store, "ownerRead">; registry: SessionRegistry; witness: SessionWitness; tracking: () => boolean }): WitnessAccess {
  const positions = new Map<string, Position>()
  const forget = () => positions.clear()
  if (deps.registry.signal.aborted) forget(); else deps.registry.signal.addEventListener("abort", forget, { once: true })
  const remember = (position: Position): string => {
    const token = randomBytes(32).toString("hex")
    positions.set(token, position)
    if (positions.size > WITNESS_CONTINUATION_BOUND) positions.delete(positions.keys().next().value!)
    return token
  }

  /** The rows of `reference.id` this instance witnessed that the reference may show, with their class; undefined when they cannot be read. */
  const shownUnder = (reference: Reference): Shown | undefined => {
    const marks = directAuthorMarks(deps.db, reference.id)
    if (typeof marks === "string") return undefined
    // O3 makes no fresh read, so no current fingerprint: the window and the row's binding decide.
    const snapshot = prepareSession(reference, null, marks)
    const rows = deps.witness.admittedRows(reference.id)
    const paired = pairedStarts(deps.db, reference.id, rows.map(row => row.seq))
    if (typeof paired === "string") return undefined
    const byId = new Map<string, AdmittedRow>(rows.map(row => [row.id, row]))
    const shown = new Map<number, "attributed" | "qualified">()
    for (const row of rows) {
      const start = paired.get(row.seq)
      // A paired finish takes its start's binding (from the witness only) and place. A start the Store no longer holds cannot be placed.
      if (start !== undefined && start.startSeq === null) continue
      const candidate: WitnessRow = { eligible: true, position: { kind: "ledger", seq: row.seq },
        binding: start === undefined ? row.binding ?? null : byId.get(start.startId)?.binding ?? null,
        ...(start === undefined || start.startSeq === null ? {} : { matchedStartSeq: start.startSeq }) }
      const verdict = classifyWitnessRow(snapshot, candidate)
      if (verdict.verdict !== "excluded") shown.set(row.seq, verdict.verdict)
    }
    return shown
  }

  /** The witness-only family of a first page, as links. The target set is one `issueAnswer`; a link is checked again at the release. */
  const familyLinks = (viewed: string, family: WitnessFamilyReads | undefined): { parent: WitnessIdentity | null; children: WitnessIdentity[] } => {
    const none = { parent: null, children: [] as WitnessIdentity[] }
    if (!family || !deps.witness.hasRows(viewed)) return none
    // A child met twice is one read: the registry takes an observation once per ID and would refuse the whole answer (distinctReads).
    const reads = distinctReads([...(family.parent ? [family.parent] : []), ...family.children].slice(0, WITNESS_FAMILY_BOUND - 1).filter(read => read.id !== viewed))
    if (reads.length === 0) return none
    let answer: ReturnType<SessionRegistry["issueAnswer"]>
    try { answer = deps.registry.issueAnswer({ reads, hPost: family.hPost, marksSince: marksSinceFromStore(deps.db) }) } catch { return none }
    if (answer.kind !== "issued") return none
    const linkOf = (read: AdmittedRead | undefined): WitnessIdentity | null => {
      if (!read || !reads.some(known => known.id === read.id) || !deps.witness.eligible(read.id)) return null
      const issued = answer.byId.get(read.id)
      if (issued === undefined || issued.kind !== "issued") return null
      const reference = deps.registry.resolve(issued.handle)
      const shown = reference === undefined ? undefined : shownUnder(reference)
      return shown !== undefined && shown.size > 0 ? { handle: issued.handle, title: null } : null
    }
    const parent = linkOf(family.parent)
    const children: WitnessIdentity[] = []
    for (const child of family.children) {
      const link = linkOf(child)
      if (link && !children.some(known => known.handle === link.handle)) children.push(link)
    }
    return { parent, children }
  }

  const unavailable: WitnessAnswer = { status: "unavailable" }
  /** A page is returned without its continuation, and with the position the continuation will name. Nothing is stored inside the read. */
  const serve = (input: WitnessRequest): Read => {
    if (!deps.registry.live()) return unavailable
    const reference = deps.registry.resolve(input.handle)
    if (reference === undefined || typeof input.handle !== "string") return unavailable
    const handle = input.handle
    let after: SessionTimelinePosition | undefined
    if (input.entry === "continuation") {
      const position = typeof input.continuation === "string" ? positions.get(input.continuation) : undefined
      if (!position || position.handle !== handle) return unavailable
      after = position.after
    } else if (input.entry !== "first" && input.entry !== "retained-fallback") return unavailable
    const shown = shownUnder(reference)
    // The journal rule gives an O3 body only when the reference may show witnessed rows; otherwise the one unavailable answer.
    if (shown === undefined || shown.size === 0) return unavailable
    const tracking = deps.tracking()
    // Every admitted row is verified first, then only the shown ones are projected (`SessionWitness.timeline`).
    const page = deps.witness.timeline(reference.id, { ...(after ? { after } : {}), limit: WITNESS_PAGE_LIMIT }, row => shown.has(row.seq))
    if (page.status !== "available") return page.reason === "revised" ? { status: "changed" } : unavailable
    if (page.events.length === 0) return unavailable
    const facts: WitnessFact[] = page.events.map(event => {
      const fact = releasedFact(event)
      const class_ = shown.get(event.seq)
      return { kind: fact.kind, recorded_at: fact.recorded_at, agent: fact.agent,
        attribution: !tracking || class_ === undefined ? null : class_ === "attributed" ? "best-effort" : "provisional" }
    })
    // Only an ordinary first page reads the witness family; a later page and a retained fallback have none (ARS-025 4.2).
    const family = input.entry === "first" ? familyLinks(reference.id, input.family ?? undefined) : { parent: null, children: [] as WitnessIdentity[] }
    // The final guard, in the block that releases: a link whose generation was superseded meanwhile is dropped, never replaced by the new one.
    const current = (link: WitnessIdentity | null) => link !== null && deps.registry.current(link.handle) ? link : null
    const body: Omit<WitnessPage, "continuation"> = { session: { handle, title: null }, scope: "this-instance", tracking, parent: current(family.parent),
      children: family.children.filter(link => current(link) !== null), facts }
    return { status: "read", entry: input.entry, body, next: page.next_after === null ? null : { handle, after: page.next_after } }
  }
  return {
    page(input) {
      let served: Read
      // ADR-016: the answer is the owned read's value only when its exact-name end is confirmed. A refusal (the connection is not free) and a failed end are the
      // one unavailable answer. A continuation is an owner-table entry, so it is stored only now: a dropped answer stores none and evicts no live one.
      try { served = deps.store.ownerRead(() => serve(input)) } catch { return unavailable }
      if (served.status !== "read") return served
      if (!deps.registry.live()) return unavailable
      // A token that cannot be minted is the same unavailable answer as a failed read (it was one before the read moved out of the snapshot), and stores nothing.
      try { return { status: "page", entry: served.entry, body: { ...served.body, continuation: served.next === null ? null : remember(served.next) } } } catch { return unavailable }
    },
  }
}
