/**
 * O3, owner side (ARS-024 sections 6, 7.2 and 7.4; ARS-025 sections 4.2, 12.4, 12.5, 12.9 and 12.10): the Session's witnessed rows, served under the ISSUED
 * REFERENCE a handle names, when the Session is not admitted now; and the witness-only family links of an ordinary first page. ISOLATED OWNER MODULE: no
 * route, listener, plugin entry point, startup step or page imports it, the journal and catalog are unchanged, and it writes nothing. The registry's
 * issuance for family targets (tracking off only) is its one effect.
 *
 * The caller (the route) decides WHICH body to serve: ARS-025 4.1's steps 1 to 5b and the journal rule decide that the Session is not admitted and that an
 * O3 body is the answer. This module builds that body and nothing else, so it can never serve a Session the route admitted. It makes no native read of the
 * viewed Session X: the Timeline owner's own admission read of X already handed over what it needs (`refused`, see below). It names X by its handle with
 * `title: null`: an O3 identity never has a title.
 *
 * Two operations, and nothing else for the route to know:
 *  - `holds(handle, continuation)`: synchronous, read-only; true only when the token is a key of THIS table and was stored for exactly that handle (12.4). The
 *    route asks it first, and offers `"continuation"` only when it is true, `"retained-fallback"` for any other token it routed here.
 *  - `answer(request, send)`: the whole O3 answer, handed to the route's `send` once, in the same synchronous block as the guards that decided it (12.9).
 *
 * Rows. Each admitted witness row is classified by `session-window`'s O3 rule against the reference's window W(G), under the instance's ONE tracking decision
 * (12.3): a mode is never a fallback for the other, so a row is never judged twice. A row bound to another generation or outside the window is not sent;
 * bound to this generation it is `best-effort` ("attributed") when G's fingerprint is known, otherwise qualified (`provisional`). A row's binding is the
 * `{ id, g }` the owner recorded when it wrote the row (`SessionWitness.bound`, only on T1, T2 or T4); an unbound row inherits no generation by ID. A finish
 * paired to its start takes the START's binding and place, from the witness, never from a fresh read. `tracking: false` sends `attribution: null` (ARS-024
 * 7.2, "Instances with K off"; user decision 7a815ba3, option A): an unbound row inside the live window is shown qualified, never attributed.
 *
 * Refusal evidence (`refused`, ARS-025 12.5). X's own record, as the Timeline owner's completed admission read returned it: `time.created`, `parentID` and
 * `fork`. It arrives on EVERY entry (first, continuation, retained fallback) and independently of any family read, so it is also present when the family is
 * absent, failed or never read. A `created` different from G's excludes every unbound row (ARS-024 7.2, "Refused replacement (O3)"), whatever the tracking
 * state. It is the only thing used from X's record; X is never read again.
 *
 * Verification. Every admitted row of the Session is verified against the committed ledger BEFORE any row is excluded (ADR-005 section A,
 * `SessionWitness.timeline`): the classification only decides what is shown, so an excluded row that changed still makes the page unavailable.
 *
 * Family links (first entry only; `parent: null, children: []` for every other entry). ARS-024 7.4 is the authority; this module decides:
 *  - X's end, all required: an ordinary first page; H current; X has witnessed rows; `refused.created` equals G's `created` (no record, an absence, a failed
 *    read or a refused replacement gives no link in either direction); at least one row of X shown; and NO contrary evidence after G was issued (W(G) has no
 *    `upM`: a peer's contrary direct mark withholds every link, while the historical rows stay).
 *  - Candidates: the Sessions the witness holds rows for, without X, the parent named by `refused.parentID` first, at most `WITNESS_FAMILY_BOUND - 1`
 *    (X's own read, made by the Timeline owner, is the other of the 50). Each gets ONE native `get`. Native family evidence: T's own record has `id = T`, is
 *    not a fork, and is X's parent (and X's record is not a fork) or names X as `parentID`. Creation order is never used: equality only.
 *  - Tracking on, the target's end is its own capture binding. Before the FIRST native await, in one synchronous step, the module pins `{T, gT, HT}` with
 *    `HT = registry.handleOf({ id: T, g: gT })` for the generation of T that is current at that moment. After the reads only that `HT` can be linked, and
 *    only while it is still current, its generation's `created` equals T's record `time.created`, a row bound to `{T, gT}` is shown under it and W(GT) has no
 *    `upM`. No admission read, `isLocal`, placement, `observe()` or issuance is made for T, and no generation is selected after an await: a same-time
 *    generation that became current meanwhile is never chosen. A moved target keeps its link.
 *  - Tracking off, no target has a binding, so a link goes only to a target ADMITTED FRESHLY in this answer: `observe()` immediately before its `get`; then,
 *    only for a genuine family target, the identity check, `isLocal` and ONE placement-only snapshot over those targets; then ONE `issueAnswer` over the
 *    admitted reads, inside the same Store snapshot (`source.decide`) that classifies and selects the links. The outcome must be issued (T1 to T4) and at
 *    least one row shown under the issued reference. A moved, refused, unplaced, stale or failed target gets no link and is never replaced by a lookup.
 *  - Release: H and every link handle are checked with `registry.current` in the same synchronous block that serializes and sends. A superseded H drops
 *    every link and keeps the rows; a superseded link is dropped, never replaced by the new generation.
 *
 * One owned read. The marks, paired starts, whole-witness verification, family eligibility and the page are read in ONE owner snapshot: `Store.ownerRead`
 * (ADR-016), or with tracking off and at least one admitted target the bridge's `decide`, which also holds the one issuance. Nothing in that block awaits.
 * A refusal (the connection is in another transaction or cannot say) and a failed end are the one unavailable answer. The continuation table is written
 * only after that read's exact-name end is confirmed, so a dropped page stores nothing and evicts nothing.
 *
 * Owner lifetime. A witness's bindings are `{ id, g }` of ONE registry (I3): another registry, with the same `{ id, g }`, would resolve another lifetime.
 * So a witness is claimed by the first owner lifetime (the registry's `AbortSignal`) that builds an access over it and refuses every other; nothing is
 * ever reset and reused. After the abort the access answers unavailable, holds nothing and keeps no table.
 *
 * Not here: statistics, counts, retained-family notes, recipients, dispatch, and anything from the retained journal (O3 never carries them). The body
 * contains no native ID, ledger `seq`, record ID, digest, fingerprint, reason or count.
 */
import { randomBytes } from "node:crypto"
import type { SessionTimelinePosition } from "./engineering-history.js"
import { releasedFact } from "./engineering-history.js"
import { directAuthorMarks, pairedStarts } from "./session-reference-marks.js"
import type { AdmittedRead, Handle64, IssueOutcome, Observation, Reference, SessionRegistry } from "./session-registry.js"
import type { RootsSource } from "./session-roots-catalog.js"
import type { RefusedRecord } from "./session-timeline-owner.js"
import type { AdmittedRow, SessionWitness } from "./session-witness.js"
import { classifyWitnessRow, prepareSession, windowOf, type Window, type WitnessContext, type WitnessRow } from "./session-window.js"
import type { SQL, Store } from "./store.js"

export const WITNESS_PAGE_LIMIT = 50
/** O3 continuations are revisitable; the oldest is forgotten first (as the journal's). */
export const WITNESS_CONTINUATION_BOUND = 64
/** Native Session reads for one O3 answer, as the journal's `FAMILY_READ_BOUND`: X's own read (the Timeline owner's) and the candidates together. */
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

/**
 * The request, with its entry named by the route (ARS-025 12.4), and X's refusal evidence on every one of them (12.5). `refused` is what the Timeline owner
 * handed beside `journal-rule`: `null` for no record. It is never read from a family input and X is never read again for it.
 */
export type WitnessRequest =
  | Readonly<{ entry: "first"; handle: unknown; refused: RefusedRecord | null }>
  | Readonly<{ entry: "retained-fallback"; handle: unknown; refused: RefusedRecord | null }>
  | Readonly<{ entry: "continuation"; handle: unknown; continuation: unknown; refused: RefusedRecord | null }>

/** The route's guarded block (ARS-025 12.9): it serializes the answer and writes it in the turn it is called, and never awaits. */
export type WitnessSend = (answer: WitnessAnswer) => void

export interface WitnessAccess {
  /** Synchronous and read-only: true only when `continuation` is a key of the O3 position table stored for exactly `handle` (ARS-025 12.4). */
  holds(handle: unknown, continuation: unknown): boolean
  /**
   * The O3 answer for one request, handed to `send` exactly once, in the synchronous block of the final owned read and guards (12.9). It awaits only the
   * native reads of a first page's family; with no candidate, a continuation or a retained fallback it calls `send` before it returns. It never starts a
   * second handover: an error thrown by `send` is not answered again.
   */
  answer(request: WitnessRequest, send: WitnessSend): Promise<void>
}

/** What the module needs. `get` and `isLocal` are the route's own native admission read and path check; `source` is the roots bridge. */
export type WitnessAccessDeps = Readonly<{
  db: SQL
  /** The Store whose connection is `db` (and the witness's): its `ownerRead` is the page's one outermost read (ADR-016). */
  store: Pick<Store, "ownerRead">
  registry: SessionRegistry
  witness: SessionWitness
  /** The instance's one tracking decision (ARS-025 12.3), read once per answer. */
  tracking(): boolean
  get(sessionID: string): Promise<Record<string, unknown>>
  isLocal(record: Record<string, unknown>): Promise<boolean>
  source: Pick<RootsSource, "snapshot" | "decide">
}>

type ShownRow = Readonly<{ verdict: "attributed" | "qualified"; /** The row's effective binding is exactly this reference's `{ id, g }`. */ bound: boolean }>
type Shown = Readonly<{ rows: ReadonlyMap<number, ShownRow>; window: Window }>
type Position = Readonly<{ handle: string; after: SessionTimelinePosition }>
type Pin = Readonly<{ g: number; handle: Handle64 }>
/** A genuine family target of one first page. Tracking on: `pin`. Tracking off: `read`, its fresh admission in this answer. */
type Target = Readonly<{ id: string; role: "parent" | "child"; created: number; pin?: Pin; read?: AdmittedRead }>
/** What `start` decides before any await. `family` is null when no link can be considered (a link needs X's end, below). */
type Plan = Readonly<{
  handle: Handle64; id: string; g: number; entry: WitnessEntry; after?: SessionTimelinePosition; tracking: boolean; refused: RefusedRecord | null
  family: null | Readonly<{ refused: RefusedRecord; candidates: readonly string[]; pins: ReadonlyMap<string, Pin> }>
}>
type Served = Readonly<{
  status: "read"; entry: WitnessEntry; body: Omit<WitnessPage, "continuation" | "parent" | "children">; next: Position | null
  /** Link handles chosen inside the snapshot; each is guarded again at the release. */
  parent: Handle64 | null; children: readonly Handle64[]
}>
type Read = Exclude<WitnessAnswer, { status: "page" }> | Served

const UNAVAILABLE: Exclude<WitnessAnswer, { status: "page" }> = Object.freeze({ status: "unavailable" })

/** A witness belongs to exactly one owner lifetime (the registry's signal): the same `{ id, g }` of another registry names another lifetime. */
const owners = new WeakMap<SessionWitness, AbortSignal>()

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
const validRefused = (value: unknown): value is RefusedRecord | null => {
  if (value === null) return true
  if (typeof value !== "object") return false
  const { created, parentID, fork } = value as Record<string, unknown>
  return isCount(created) && (parentID === null || typeof parentID === "string") && typeof fork === "boolean"
}
const createdOf = (record: Record<string, unknown>): number | undefined => {
  const time = record.time
  const created = typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined
  return isCount(created) ? created : undefined
}

export function createWitnessAccess(deps: WitnessAccessDeps): WitnessAccess {
  const { registry, witness } = deps
  const claimed = owners.get(witness)
  if (claimed !== undefined && claimed !== registry.signal) throw new Error("Session witness access: the witness already belongs to another owner lifetime")
  owners.set(witness, registry.signal)

  const positions = new Map<string, Position>()
  const forget = () => positions.clear()
  if (registry.signal.aborted) forget(); else registry.signal.addEventListener("abort", forget, { once: true })
  const remember = (position: Position): string => {
    const token = randomBytes(32).toString("hex")
    positions.set(token, position)
    if (positions.size > WITNESS_CONTINUATION_BOUND) positions.delete(positions.keys().next().value!)
    return token
  }

  /**
   * The rows of `reference.id` this instance witnessed that the reference may show, with their class and whether each is bound to exactly this generation.
   * Undefined when they cannot be read. Synchronous: the caller runs it inside its one owner snapshot.
   */
  const shownUnder = (reference: Reference, context: WitnessContext): Shown | undefined => {
    const marks = directAuthorMarks(deps.db, reference.id)
    if (typeof marks === "string") return undefined
    // O3 makes no fresh read, so no current fingerprint: the window, the row's binding and the context decide.
    const snapshot = prepareSession(reference, null, marks)
    const rows = witness.admittedRows(reference.id)
    const paired = pairedStarts(deps.db, reference.id, rows.map(row => row.seq))
    if (typeof paired === "string") return undefined
    const byId = new Map<string, AdmittedRow>(rows.map(row => [row.id, row]))
    const shown = new Map<number, ShownRow>()
    for (const row of rows) {
      const start = paired.get(row.seq)
      // A paired finish takes its start's binding (from the witness only) and place. A start the Store no longer holds cannot be placed.
      if (start !== undefined && start.startSeq === null) continue
      const binding = start === undefined ? row.binding ?? null : byId.get(start.startId)?.binding ?? null
      const candidate: WitnessRow = { eligible: true, position: { kind: "ledger", seq: row.seq }, binding, ...(start === undefined ? {} : { matchedStartSeq: start.startSeq! }) }
      const verdict = classifyWitnessRow(snapshot, candidate, context)
      if (verdict.verdict !== "excluded") shown.set(row.seq, { verdict: verdict.verdict, bound: binding !== null && binding.id === reference.id && binding.g === reference.g })
    }
    return { rows: shown, window: windowOf(snapshot) }
  }

  /** ARS-024 7.4 condition 5, at either end: W(G) exists and has no upper bound from a contrary mark after G was issued. */
  const uncontested = (shown: Shown): boolean => shown.window.kind === "window" && shown.window.upM === null

  /** The generation of `id` that is current at this moment among those a witness row of it is bound to, as `{ g, HT }`; none when no bound generation is current. */
  const pinOf = (id: string): Pin | undefined => {
    const seen = new Set<number>()
    for (const row of witness.admittedRows(id)) {
      const binding = row.binding
      if (!binding || binding.id !== id || seen.has(binding.g)) continue
      seen.add(binding.g)
      const handle = registry.handleOf({ id, g: binding.g })
      if (handle !== undefined && registry.current(handle)) return { g: binding.g, handle }
    }
    return undefined
  }

  /**
   * The link handle for one target, chosen inside the owner snapshot. Tracking on: only the generation pinned before the first await, never selected again.
   * Tracking off: only the handle this answer's own issuance gave the target. Both need a row shown under that reference and no contrary evidence at the
   * target's end, and the target's whole witness must verify. The handle is guarded again at the release.
   */
  const linkOf = (plan: Plan, target: Target, issued: ReadonlyMap<string, IssueOutcome> | undefined): Handle64 | null => {
    // ADR-005 B1: the target's WHOLE committed witness is verified in this owner snapshot before any generation-specific judgment. A row of it that was altered,
    // moved, removed or restricted (shown under the reference or not) makes the target ineligible: no link to it, and neither X's rows nor the other links change.
    if (!witness.eligible(target.id)) return null
    let handle: Handle64 | undefined, generation: number | undefined
    if (plan.tracking) {
      if (target.pin === undefined) return null
      handle = target.pin.handle; generation = target.pin.g
    } else {
      const outcome = issued?.get(target.id)
      if (outcome === undefined || outcome.kind !== "issued") return null
      handle = outcome.handle; generation = outcome.g
    }
    const reference = registry.resolve(handle)
    if (reference === undefined || reference.id !== target.id || reference.g !== generation || reference.state !== "current") return null
    // Equality only (never an order): the pinned generation names the lifetime T's own record names.
    if (plan.tracking && reference.generations[generation]?.created !== target.created) return null
    const shown = shownUnder(reference, { tracking: plan.tracking, refused: null })
    if (shown === undefined || !uncontested(shown)) return null
    const any = plan.tracking ? [...shown.rows.values()].some(row => row.bound) : shown.rows.size > 0
    return any ? handle : null
  }

  /** The synchronous start of every request: validation, X's reference, the entry's position, the tracking decision and, before any await, the pins. */
  const start = (input: WitnessRequest): Plan | WitnessAnswer => {
    if (!registry.live() || typeof input !== "object" || input === null) return UNAVAILABLE
    const handle = input.handle
    const reference = typeof handle === "string" ? registry.resolve(handle) : undefined
    if (reference === undefined || typeof handle !== "string") return UNAVAILABLE
    // A handle that was only ever issued for a Session listed from another directory (`local === false`) is never an O3 answer: nothing this instance
    // witnessed is shown under it (ARD-022 decision 5). The Timeline owner already answers such a handle without the journal rule; this is the same rule on the
    // access itself, decided from the reference already resolved here, with no read.
    if (reference.local === false) return UNAVAILABLE
    if (!validRefused(input.refused)) return UNAVAILABLE
    let after: SessionTimelinePosition | undefined
    if (input.entry === "continuation") {
      const position = typeof input.continuation === "string" ? positions.get(input.continuation) : undefined
      if (!position || position.handle !== handle) return UNAVAILABLE
      after = position.after
    } else if (input.entry !== "first" && input.entry !== "retained-fallback") return UNAVAILABLE
    const tracking = deps.tracking()
    if (typeof tracking !== "boolean") return UNAVAILABLE
    const refused = input.refused
    const plan: Plan = { handle, id: reference.id, g: reference.g, entry: input.entry, ...(after ? { after } : {}), tracking, refused, family: null }
    // X's end (ARS-024 7.4, 1 to 3): an ordinary first page, H current, rows of X, and X's own refused record naming G's lifetime. Condition 4 (a row is shown)
    // and 5 (no contrary mark) need the Store and are decided in the one owned read.
    if (input.entry !== "first" || refused === null || !witness.hasRows(reference.id) || !registry.current(handle)) return plan
    if (reference.generations[reference.g]?.created !== refused.created) return plan
    const others = witness.sessions().filter(id => id !== reference.id)
    const ordered = refused.parentID !== null && others.includes(refused.parentID) ? [refused.parentID, ...others.filter(id => id !== refused.parentID)] : others
    const candidates = ordered.slice(0, WITNESS_FAMILY_BOUND - 1)
    if (candidates.length === 0) return plan
    // Tracking on: each candidate's lifetime evidence is pinned NOW, in this synchronous step, before the first native read, and never selected again.
    const pins = new Map<string, Pin>()
    if (tracking) for (const id of candidates) { const pin = pinOf(id); if (pin !== undefined) pins.set(id, pin) }
    return { ...plan, family: { refused, candidates, pins } }
  }

  /**
   * The page, in the owner snapshot the caller opened (Store.ownerRead, or the bridge's decide after the tracking-off issuance): X's rows, then, for a first
   * page that qualified at X's end, the link handles. Returns the page without its continuation, its position and the handles still to be guarded.
   */
  const serve = (plan: Plan, targets: readonly Target[], issued: ReadonlyMap<string, IssueOutcome> | undefined): Read => {
    if (!registry.live()) return UNAVAILABLE
    // The SAME handle, read again for its current state: a T4 during the awaits may have closed G's window, and rows past it are not G's (never transfer).
    const reference = registry.resolve(plan.handle)
    if (reference === undefined || reference.id !== plan.id || reference.g !== plan.g) return UNAVAILABLE
    const context: WitnessContext = { tracking: plan.tracking, refused: plan.refused === null ? null : { created: plan.refused.created } }
    const shown = shownUnder(reference, context)
    // The journal rule gives an O3 body only when the reference may show witnessed rows; otherwise the one unavailable answer.
    if (shown === undefined || shown.rows.size === 0) return UNAVAILABLE
    // Every admitted row is verified first, then only the shown ones are projected (`SessionWitness.timeline`).
    const page = witness.timeline(reference.id, { ...(plan.after ? { after: plan.after } : {}), limit: WITNESS_PAGE_LIMIT }, row => shown.rows.has(row.seq))
    if (page.status !== "available") return page.reason === "revised" ? { status: "changed" } : UNAVAILABLE
    if (page.events.length === 0) return UNAVAILABLE
    const facts: WitnessFact[] = page.events.map(event => {
      const fact = releasedFact(event)
      const row = shown.rows.get(event.seq)
      return { kind: fact.kind, recorded_at: fact.recorded_at, agent: fact.agent,
        attribution: !plan.tracking || row === undefined ? null : row.verdict === "attributed" ? "best-effort" : "provisional" }
    })
    let parent: Handle64 | null = null
    const children: Handle64[] = []
    // Conditions 4 and 5 at X's end; the others were decided in `start` from the same refused record.
    if (plan.family !== null && uncontested(shown)) {
      for (const target of targets) {
        const handle = linkOf(plan, target, issued)
        if (handle === null) continue
        if (target.role === "parent") parent = handle; else if (!children.includes(handle)) children.push(handle)
      }
    }
    const body = { session: { handle: plan.handle, title: null }, scope: "this-instance" as const, tracking: plan.tracking, facts }
    return { status: "read", entry: plan.entry, body, next: page.next_after === null ? null : { handle: plan.handle, after: page.next_after }, parent, children }
  }

  /**
   * The one synchronous block (ARS-025 12.9): the owned read, the continuation, the final guards and the answer. No await from here to the caller's `send`.
   * ADR-016: the answer is the read's value only when its exact-name end is confirmed; a refusal and a failed end are the one unavailable answer. A
   * continuation is an owner-table entry, so it is stored only now: a dropped answer stores none and evicts no live one.
   */
  const finish = (plan: Plan, targets: readonly Target[]): WitnessAnswer => {
    if (!registry.live()) return UNAVAILABLE
    const fresh = plan.tracking ? [] : targets.filter(target => target.read !== undefined)
    let served: Read
    try {
      served = fresh.length === 0
        ? deps.store.ownerRead(() => serve(plan, targets, undefined))
        : deps.source.decide(({ hPost, marksSince }) => {
          // The targets exclude X, so this issuance cannot change H. A failed or stale one gives no link and never fails the page.
          let issued: ReadonlyMap<string, IssueOutcome> | undefined
          try { const outcome = registry.issueAnswer({ reads: fresh.map(target => target.read!), hPost, marksSince }); if (outcome.kind === "issued") issued = outcome.byId } catch { issued = undefined }
          return serve(plan, targets, issued)
        })
    } catch { return UNAVAILABLE }
    if (served.status !== "read") return served
    if (!registry.live()) return UNAVAILABLE
    let continuation: string | null
    // A token that cannot be minted is the same unavailable answer as a failed read, and stores nothing.
    try { continuation = served.next === null ? null : remember(served.next) } catch { return UNAVAILABLE }
    // The final guards, in the block that sends. A superseded H drops every link and keeps the rows; a superseded link is dropped, never replaced by the new one.
    const live = (handle: Handle64): WitnessIdentity | null => registry.current(plan.handle) && registry.current(handle) ? { handle, title: null } : null
    const parent = served.parent === null ? null : live(served.parent)
    const children = served.children.flatMap(handle => { const link = live(handle); return link === null ? [] : [link] })
    const { session, scope, tracking, facts } = served.body
    // ARS-025 4.2: the keys, in this order.
    return { status: "page", entry: served.entry, body: { session, scope, tracking, parent, children, facts, continuation } }
  }

  // Everything above this point is synchronous and a test pins that: no owner snapshot can be held across an await. Only the family preflight below awaits.
  /**
   * The preflight: one native `get` per candidate, in order, and with tracking off the fresh admission of the genuine family targets. Nothing in it is sent.
   * A candidate whose read fails is left out; an ended owner abandons the whole answer.
   */
  const readFamily = async (plan: Plan & { family: NonNullable<Plan["family"]> }): Promise<readonly Target[]> => {
    const { refused, candidates, pins } = plan.family
    const genuine: Array<{ record: Record<string, unknown>; target: Target; observation?: Observation }> = []
    for (const id of candidates) {
      let observation: Observation | undefined
      let pending: Promise<Record<string, unknown>>
      try {
        // Tracking off: the observation is taken immediately before the read, with nothing awaited between them (ARS-024 I3a).
        if (!plan.tracking) observation = registry.observe()
        pending = deps.get(id)
      } catch { continue }
      let record: Record<string, unknown>
      try { record = await pending } catch { if (!registry.live()) throw new Error("owner ended"); continue }
      if (!registry.live()) throw new Error("owner ended")
      const created = typeof record === "object" && record !== null ? createdOf(record) : undefined
      if (created === undefined || record.id !== id || (record.fork !== undefined && record.fork !== null)) continue
      // Native family evidence: X's parent (X's own record is not a fork), or a record that names X as its parent. Equality only.
      const role = id === refused.parentID && !refused.fork ? "parent" : record.parentID === plan.id ? "child" : undefined
      if (role === undefined) continue
      if (plan.tracking) {
        const pin = pins.get(id)
        if (pin !== undefined) genuine.push({ record, target: { id, role, created, pin } })
        continue
      }
      let local: boolean
      try { local = await deps.isLocal(record) } catch { if (!registry.live()) throw new Error("owner ended"); continue }
      if (!registry.live()) throw new Error("owner ended")
      if (local) genuine.push({ record, target: { id, role, created }, observation: observation! })
    }
    if (plan.tracking) return genuine.map(entry => entry.target)
    if (genuine.length === 0) return []
    // ONE placement-only snapshot over the genuine targets only, after every native read of them (12.5). Unavailable: no link to any target of it.
    let snapshot: ReturnType<RootsSource["snapshot"]>
    try { snapshot = deps.source.snapshot(genuine.map(entry => entry.record)) } catch { return [] }
    if (!snapshot.placement.available) return []
    const admitted: Target[] = []
    for (const { target, observation } of genuine) {
      if (!snapshot.placement.admitted.has(target.id)) continue
      const known = snapshot.lookups.get(target.id)
      admitted.push({ ...target, read: { id: target.id, created: target.created, cur: known?.cur ?? null, lookup: known?.lookup ?? "absent", observation: observation! } })
    }
    return admitted
  }

  return {
    holds: (handle, continuation) => registry.live() && typeof handle === "string" && typeof continuation === "string" && positions.get(continuation)?.handle === handle,
    async answer(request, send) {
      let begun = false
      const hand = (answer: WitnessAnswer): void => { if (begun) return; begun = true; send(answer) }
      try {
        const plan = start(request)
        if ("status" in plan) return hand(plan)
        const targets = plan.family === null ? [] : await readFamily(plan as Plan & { family: NonNullable<Plan["family"]> })
        // From here to `send` there is no await, callback, timer or Promise resolution (12.9).
        return hand(finish(plan, targets))
      } catch (error) {
        // An error thrown by `send` is the route's and is never answered a second time.
        if (begun) throw error
        return hand(UNAVAILABLE)
      }
    },
  }
}
