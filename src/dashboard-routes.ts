import { createEntryMarks, createEntryQuestionLinks } from "./entry-question-link.js"
import { createEntryRouteOwner, type EntryRouteOwner } from "./entry-route-owner.js"
import { awayComposition, HISTORY_UNAVAILABLE_BODY } from "./foreign-history.js"
import { createNativeFamilyInventory, type NativeSessionList } from "./native-family-inventory.js"
import type { SharedReader } from "./placement-reader.js"
import { createRootsRouteOwner, type RootsRouteOwner } from "./roots-route-owner.js"
import { createEntryHandles } from "./session-catalog.js"
import { UNAVAILABLE_BODY } from "./session-journal.js"
import { createSessionReferenceActions, type SessionReferenceActions } from "./session-reference-actions.js"
import type { ScopedSessionRegistry } from "./session-registry.js"
import type { RootsSource } from "./session-roots-catalog.js"
import { createSessionStatisticsOwner, type SessionStatisticsOwner } from "./session-statistics-owner.js"
import { createRetainedTimelineOwner, type RetainedTimelineOwner, type TimelineHandover } from "./session-timeline-owner.js"
import type { SessionWitness } from "./session-witness.js"
import { createWitnessAccess, type WitnessAccess, type WitnessAnswer, type WitnessRequest } from "./session-witness-access.js"
import type { SQL, Store } from "./store.js"

/**
 * The dashboard's route table over the lifetime's ONE set of owners (ARS-025 sections 12.1, 12.2, 12.4 and 12.9).
 *
 * Every Session-handle route resolves its handle in the same registry because the owners given here were all built over it by the composition
 * (`createLoomCore`); this module creates no registry, bridge, inventory, codec or history and keeps no handle, continuation or tracking decision of its own.
 * What it owns is what no single owner can: the wire bytes of the answers that the owners hand over as data (Timeline, O3 and Recorded activity), and the
 * Timeline route's handover to the O3 owner. The owners exist only once the placement reader has bound, because the tracking presentation is decided then and
 * is fixed for the lifetime (section 12.3); until then, and for good when it never binds, every route answers the one unavailable body.
 *
 * The write (section 12.9). Each owner calls the `send` given here in the synchronous block that guarded the answer, and this module serializes and sends in
 * that call without awaiting. The Timeline route is the one that continues after its owner's `send`: a `journal-rule` handover starts the O3 owner's answer
 * (section 12.4) inside that same call, and the route waits for it only to know when the request is over.
 *
 * Bodies. The closed bodies are the owners' own: a page is `JSON.stringify` of the owner's closed body, in its key order; a status is `{"status":...}` and the
 * unavailable body is byte for byte the one of every route.
 */

export interface DashboardRoutes {
  history?(path: string, body: Record<string, unknown>): Promise<object>
  /** True until the owner lifetime ends. */
  live(): boolean
  /** The rail (`/catalog/sessions`). `send` is called exactly once. */
  rail(continuation: string | undefined, send: (json: string) => void): Promise<void>
  /** Select (`/catalog/session`). */
  select(handle: string, send: (json: string) => void): Promise<void>
  /** The Timeline (`/catalog/session/timeline`): the retained answer, or the O3 answer the journal rule hands over. */
  timeline(handle: string, continuation: string | undefined, send: (json: string) => void): Promise<void>
  /** Entry detail (`/catalog/session/entry`). */
  entry(handle: string, entry: string, send: (json: string) => void): Promise<void>
  /** Recorded activity (`/catalog/session/statistics`). */
  statistics(handle: string, send: (json: string) => void): Promise<void>
  /** The Actions list (`/catalog/session/actions`): built and serialized in one synchronous call. */
  actions(handle: string, continuation: string | undefined): string
  /** One Action's saved Plan (`/catalog/session/plan`). */
  plan(handle: string, action: string, send: (json: string) => void): Promise<void>
  /**
   * The dashboard's compatibility status (`/dashboard/status`, ARS-026 section 3.1): the placement source's JSON, in every state, before the reader binds
   * and after the lifetime ends. Title-neutral; no handle.
   */
  status(): string
}

const statusBody = (status: string): string => JSON.stringify({ status })

/**
 * The Timeline's answers other than the journal rule, which the O3 owner answers. `history-unavailable` is the one closed body with a second key
 * (ARS-025 section 2): it is sent whole, never as a status alone.
 */
const timelineBody = (answer: TimelineHandover): string =>
  answer.status === "page" ? JSON.stringify(answer.body) : answer.status === "history-unavailable" ? HISTORY_UNAVAILABLE_BODY : statusBody(answer.status)

const witnessBody = (answer: WitnessAnswer): string =>
  answer.status === "page" ? JSON.stringify(answer.body) : statusBody(answer.status)

/** Recorded activity: an `ok` body, the closed history-unavailable body whole, or a bare status. */
const statisticsBody = (answer: Parameters<Parameters<SessionStatisticsOwner["read"]>[1]>[0]): string =>
  answer.status === "ok" ? JSON.stringify(answer.body) : answer.status === "history-unavailable" ? HISTORY_UNAVAILABLE_BODY : statusBody(answer.status)

/** The owners of one lifetime, built together over the lifetime's one registry, bridge, inventory, entry codec and history (section 12.1). */
export type DashboardOwners = Readonly<{
  roots: RootsRouteOwner
  timeline: RetainedTimelineOwner
  /** The O3 owner: the journal rule's answer, and the one table that can say a continuation is its own (section 12.4). */
  witness: WitnessAccess
  entry: EntryRouteOwner
  statistics: SessionStatisticsOwner
  actions: SessionReferenceActions
}>

export function createDashboardRoutes(deps: Readonly<{
  history?: DashboardRoutes["history"]
  /** True until the owner lifetime ends. */
  live(): boolean
  /** The lifetime's owners, or undefined while the placement reader has not bound (and for good when it does not). */
  owners(): DashboardOwners | undefined
  /** The placement source's compatibility status, serialized in its key order. */
  status(): string
}>): DashboardRoutes {
  const unavailable = (send: (json: string) => void) => { send(UNAVAILABLE_BODY); return Promise.resolve() }
  return {
    live: deps.live,
    ...(deps.history ? { history: deps.history } : {}),
    status: deps.status,
    rail(continuation, send) {
      const owners = deps.owners()
      return owners ? owners.roots.page(continuation, send) : unavailable(send)
    },
    select(handle, send) {
      const owners = deps.owners()
      return owners ? owners.roots.select(handle, send) : unavailable(send)
    },
    async timeline(handle, continuation, send) {
      const owners = deps.owners()
      if (!owners) return unavailable(send)
      const { timeline, witness } = owners
      // Both owners' tables issue the same 64-hex keys, so only the O3 table can say that a token is its own (section 12.4). Asked first, synchronously.
      const instance = continuation !== undefined && witness.holds(handle, continuation)
      const started: Promise<void>[] = []
      await timeline.page({ handle, ...(continuation === undefined ? {} : { continuation }), ...(instance ? { instanceContinuation: true as const } : {}) }, answer => {
        if (answer.status !== "journal-rule") return send(timelineBody(answer))
        // X's refusal evidence travels on every entry (section 12.5); the O3 owner runs its own family preflight and calls `send` exactly once.
        const refused = "refused" in answer ? answer.refused : null
        const request: WitnessRequest = continuation === undefined ? { entry: "first", handle, refused }
          : instance ? { entry: "continuation", handle, continuation, refused }
          : { entry: "retained-fallback", handle, refused }
        started.push(witness.answer(request, reply => send(witnessBody(reply))))
      })
      await Promise.all(started)
    },
    entry(handle, entry, send) {
      const owners = deps.owners()
      return owners ? owners.entry.entry(handle, entry, send) : unavailable(send)
    },
    statistics(handle, send) {
      const owners = deps.owners()
      return owners ? owners.statistics.read({ handle }, answer => send(statisticsBody(answer))) : unavailable(send)
    },
    actions(handle, continuation) {
      return deps.owners()?.actions.list(handle, continuation) ?? UNAVAILABLE_BODY
    },
    plan(handle, action, send) {
      const owners = deps.owners()
      return owners ? owners.actions.plan(handle, action, send) : unavailable(send)
    },
  }
}

/**
 * Every owner of the dashboard routes, built ONCE per lifetime over the instances it is given (ARS-025 sections 12.1 and 12.3): nothing here creates a registry,
 * bridge, witness, Store or history, and the one inventory and entry codec are made here and handed to every owner that needs them. It runs no statement.
 *
 * `tracking` is the presentation decided when the placement reader's binding settled (ADR-014 section 1, "Decided once"); `lend` is the mark owner's own
 * `lend()` (section 12.3), whose key is lent per snapshot, so with no mark owner every consumer is off. The reported-recipient capability
 * (`dashboard-dispatch-recipient`, ARS-023 B8) is DISABLED in this composition, explicitly and independently of tracking: no recipient candidate is selected and no
 * host batch is asked. Only a `true` enables it, and no host profile does. The timeline's `recipients` source is the shared reader's own batch, reachable only through
 * that capability, and unavailable while the reader slot is empty or disposed.
 */
export function composeDashboardOwners(deps: Readonly<{
  project: string
  signal: AbortSignal
  /** The lifetime's one registry, with the scoped issuance: the rail, select, Timeline, entry and statistics issue `eligible-elsewhere` reads through it. */
  registry: ScopedSessionRegistry
  source: RootsSource
  store: Pick<Store, "ownerRead" | "engineeringHistory">
  db: SQL
  witness: SessionWitness
  tracking: boolean
  lend(): Readonly<{ keyId: Uint8Array }> | null | undefined
  /** The reader slot of section 12.1: the ONE shared reader the placement source bound, or none. */
  reader(): Pick<SharedReader, "readRecipients" | "state"> | undefined
  /** `ctx.session.list` as the family inventory calls it. */
  list: NativeSessionList
  /** The one native admission read and the one path check every owner is given. */
  get(sessionID: string): Promise<Record<string, unknown>>
  isLocal(session: Record<string, unknown>): Promise<boolean>
  report(message: string): void
}>): DashboardOwners {
  const { registry, source, store, db, witness, tracking, get, isLocal, report } = deps
  const history = store.engineeringHistory
  // The routes that read a Session's history are told, once, which Sessions may be listed from elsewhere (ARD-022 decisions 1 and 5): they place every X under each
  // record's own project and classify a record the path check refused. The rail and select hold the scope themselves; Actions and Plan read `local` from the registry.
  const away = awayComposition(source)
  const inventory = createNativeFamilyInventory({ project: deps.project, list: deps.list, isLocal, signal: deps.signal })
  const entries = createEntryHandles(deps.signal)
  const fingerprints = () => { const lent = deps.lend(); return lent ? { status: "on" as const, keyId: lent.keyId } : { status: "off" as const } }
  const links = createEntryQuestionLinks({ registry, history, entries, source, marks: createEntryMarks(db), tracking })
  return {
    roots: createRootsRouteOwner({ registry, inventory, get, isLocal, source, report }),
    timeline: createRetainedTimelineOwner({ registry, foreign: away.foreign, inventory, get, isLocal, history, entries, fingerprints, report,
      recipientCapability: () => false,
      source: { snapshot: away.source.snapshot, decide: away.source.decide, recipients: (session, candidates) => {
        const reader = deps.reader()
        return reader && reader.state() !== "disposed" ? reader.readRecipients(session, candidates) : { available: false, reason: "disposed", latched: false, evidence: {} }
      } } }),
    witness: createWitnessAccess({ db, store, registry, witness, tracking: () => tracking, get, isLocal, source }),
    entry: createEntryRouteOwner({ registry, foreign: away.foreign, entries, history, store, get, isLocal, source: away.source, links, report }),
    statistics: createSessionStatisticsOwner({ registry, foreign: away.foreign, inventory, get, isLocal, source: away.source, journal: history.journal, db, store, fingerprints, report }),
    actions: createSessionReferenceActions({ registry, source, db, store, history, entries, get, isLocal, tracking, report }),
  }
}
