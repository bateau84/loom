import { createRootsSourceBridge } from "../../src/roots-source-bridge.js"
import type { PlacementResult, PlacementRow, SharedReader } from "../../src/placement-reader.js"
import type { SessionRegistry } from "../../src/session-registry.js"
import type { RefusedRecord } from "../../src/session-timeline-owner.js"
import { createWitnessAccess, type WitnessAccess, type WitnessAnswer, type WitnessPage, type WitnessRequest } from "../../src/session-witness-access.js"
import type { WitnessBinding } from "../../src/session-window.js"
import type { RetirableSQL } from "../../src/store.js"
import { actor, authorOf, lifetime, openWorld, type World } from "./reference-world.js"

// The O3 owner's world: the REAL Store, witness, registry and roots bridge of `reference-world.ts`, and the module under test built over them. Only what the host
// would supply is scripted: the native `get` and path check of each Session, and the shared placement reader's snapshot. Nothing native or live is touched.

export const PROJECT = "proj_o3"
export const DIRECTORY = "/o3/work"
export const S = "ses_s"
export const claim = { kind: "claim", statement: "WITNESSED-TEXT-SECRET" } as const

type Native = { id: string; parentID: string | null; created: number; fork: boolean }
export type O3Options = { tracking?: boolean; schema?: boolean; adapter?: (tapped: RetirableSQL) => RetirableSQL }

/** What the module did, in order, so a test can say what it did NOT do. */
export type Calls = { get: string[]; isLocal: string[]; snapshots: string[][]; observe: number; issued: string[][]; issuedInTransaction: boolean[]; handleOf: number; decide: number; ownerRead: number }

export function openO3World(options: O3Options = {}) {
  const tracking = options.tracking ?? true
  const f = openWorld({ schema: options.schema ?? tracking, ...(options.adapter ? { adapter: options.adapter } : {}) })
  const natives = new Map<string, Native>()
  /** Sessions the owner's path check refuses (a moved Session), and those placement does not admit. */
  const hidden = new Set<string>(), unplaced = new Set<string>(), getFails = new Set<string>()
  const getAs = new Map<string, string>()
  /** Handles the registry's `current` reports superseded, as a peer's T4 between the selection and the release would: it cannot be interleaved inside one synchronous call. */
  const gone = new Set<string>()
  let placementDown = false
  const calls: Calls = { get: [], isLocal: [], snapshots: [], observe: 0, issued: [], issuedInTransaction: [], handleOf: 0, decide: 0, ownerRead: 0 }
  const order: string[] = []
  /** Whether a Store transaction was open when a native read was awaited: it must never be. */
  const openAtAwait: boolean[] = []
  const hooks: { get?: (id: string) => void | Promise<void>; current?: (handle: string) => void; issue?: () => void
    /** Runs when the owned read returned its value, before the final guards: what a peer does between the selection and the release. */
    afterRead?: () => void } = {}

  const record = (id: string): Record<string, unknown> => {
    const n = natives.get(id)!
    return { id, projectID: PROJECT, ...(n.parentID === null ? {} : { parentID: n.parentID }), ...(n.fork ? { fork: { id: "ses_origin" } } : {}),
      time: { created: n.created, updated: n.created + 5 }, location: { directory: DIRECTORY } }
  }
  const placementOf = (ids: readonly string[]): PlacementResult => {
    if (placementDown) return { available: false, reason: "busy", latched: false, evidence: {} }
    const rows: PlacementRow[] = ids.filter(id => natives.has(id) && !unplaced.has(id)).map(id => ({
      id, projectID: PROJECT, workspaceType: "null", directory: DIRECTORY, timeUpdated: natives.get(id)!.created + 5 }))
    return { available: true, rows, evidence: {} }
  }
  const reader: Pick<SharedReader, "read" | "readLookup" | "state"> = {
    state: () => "ready",
    read: ids => placementOf(ids),
    readLookup: () => { throw new Error("fixture: O3 never asks for the F2 lookup") },
  }
  const bridge = createRootsSourceBridge({ reader: () => reader, projectID: PROJECT, key: () => null, store: f.connection, contain: () => f.store.containUnclosedTransaction() })
  const registry: SessionRegistry = {
    get signal() { return f.registry.signal },
    live: () => f.registry.live(),
    observe: () => { calls.observe++; order.push("observe"); return f.registry.observe() },
    issueAnswer: input => {
      calls.issued.push(input.reads.map(read => read.id)); calls.issuedInTransaction.push(f.connection.inTransaction === true); hooks.issue?.()
      return f.registry.issueAnswer(input)
    },
    handleOf: binding => { calls.handleOf++; return f.registry.handleOf(binding) },
    resolve: handle => f.registry.resolve(handle),
    current: handle => { hooks.current?.(handle); return !gone.has(handle) && f.registry.current(handle) },
    size: () => f.registry.size(),
  }
  const source = {
    snapshot: (records: readonly Record<string, unknown>[]) => { calls.snapshots.push(records.map(r => r.id as string)); return bridge.source.snapshot(records) },
    decide: <T>(run: Parameters<typeof bridge.source.decide<T>>[0]) => { calls.decide++; const value = bridge.source.decide(run); hooks.afterRead?.(); return value },
  }
  const store = { ownerRead: <T>(read: () => T) => { calls.ownerRead++; const value = f.store.ownerRead(read); hooks.afterRead?.(); return value } }
  const make = (overrides: Partial<Parameters<typeof createWitnessAccess>[0]> = {}): WitnessAccess => createWitnessAccess({
    db: f.connection, store, registry, witness: f.witness, tracking: () => tracking, source,
    get: async id => {
      calls.get.push(id); order.push("get"); openAtAwait.push(f.connection.inTransaction === true)
      await hooks.get?.(id)
      if (getFails.has(id) || !natives.has(getAs.get(id) ?? id)) throw new Error("not found /home/secret " + id)
      return record(getAs.get(id) ?? id)
    },
    isLocal: async rec => { calls.isLocal.push(rec.id as string); openAtAwait.push(f.connection.inTransaction === true); return !hidden.has(rec.id as string) },
    ...overrides,
  })
  const access = make()

  /** One native Session. */
  const session = (id: string, created: number, parentID: string | null = null, fork = false) => { natives.set(id, { id, parentID, created, fork }) }
  /** A witnessed claim of `id`, written as the owner writes it: in the host event, bound to the generation the author's `issue` returned. */
  const write = (id: string, who: ReturnType<typeof lifetime> | null, binding: WitnessBinding | null | undefined) =>
    f.witness.bound(id, () => f.store.record(actor(id), undefined, claim, who === null ? undefined : { author: authorOf(who), provenance: "explicit" }), binding)
  /**
   * One native Session that this instance has observed and witnessed: issued a generation (K on: with its real fingerprint; K off: none), and `rows` claims
   * written bound to it (K on) or unbound (K off, where capture makes no registry call).
   */
  const witnessed = (id: string, created: number, rows = 1, parentID: string | null = null, fork = false, slug = "slug") => {
    session(id, created, parentID, fork)
    const who = tracking ? lifetime(id, slug, created) : null
    const issued = f.issue(id, created, who)
    const binding = tracking ? f.bindingOf(id, issued) : undefined
    for (let n = 0; n < rows; n++) write(id, who, binding)
    return { id, who, handle: f.handleOf(issued), binding }
  }
  /** X's refused admission record as the Timeline owner hands it over: its creation time, its parent and whether it names a fork. */
  const refusedOf = (id: string, over: Partial<RefusedRecord> = {}): RefusedRecord => {
    const n = natives.get(id)!
    return { created: n.created, parentID: n.parentID, fork: n.fork, ...over }
  }
  /** The answer the module handed to `send`: exactly one call. */
  const ask = async (request: WitnessRequest, via: WitnessAccess = access): Promise<WitnessAnswer> => {
    const sent: WitnessAnswer[] = []
    await via.answer(request, answer => { sent.push(answer) })
    if (sent.length !== 1) throw new Error(`the module called send ${sent.length} times`)
    return sent[0]!
  }
  /** For a request that awaits nothing: `send` must have run before `answer` returned its promise. */
  const askNow = (request: WitnessRequest, via: WitnessAccess = access): WitnessAnswer => {
    const sent: WitnessAnswer[] = []
    void via.answer(request, answer => { sent.push(answer) })
    if (sent.length !== 1) throw new Error(`send was called ${sent.length} times before answer returned`)
    return sent[0]!
  }
  const first = (handle: string, refused: RefusedRecord | null) => ({ entry: "first", handle, refused }) as const
  return { f, tracking, access, make, natives, hidden, unplaced, getFails, getAs, gone, calls, order, openAtAwait, hooks, session, write, witnessed, refusedOf, ask, askNow, first,
    setPlacementDown: (down: boolean) => { placementDown = down },
    close: () => f.close() }
}
export type O3World = ReturnType<typeof openO3World>

export const pageOf = (answer: WitnessAnswer): WitnessPage => {
  if (answer.status !== "page") throw new Error("not a page: " + answer.status)
  return answer.body
}
export const rowsOf = (answer: WitnessAnswer) => pageOf(answer).facts.map(fact => `${fact.kind}:${fact.attribution}`)
export type { World }

/**
 * An access over an existing `reference-world` World, for the cases that read no family (a continuation, a retained fallback, a page with no candidate): its
 * native dependencies refuse, so a case that wrongly reaches for one fails loudly. `ask` hands the request to it and returns what `send` was given, which must
 * have been before `answer` returned (nothing was awaited).
 */
export function accessOver(f: World, tracking = true): WitnessAccess {
  const refuse = (): never => { throw new Error("fixture: this case reads no native Session") }
  return createWitnessAccess({ db: f.connection, store: f.store, registry: f.registry, witness: f.witness, tracking: () => tracking,
    get: async () => refuse(), isLocal: async () => refuse(), source: { snapshot: refuse, decide: refuse } })
}
export function askSync(via: WitnessAccess, request: WitnessRequest): WitnessAnswer {
  const sent: WitnessAnswer[] = []
  void via.answer(request, answer => { sent.push(answer) })
  if (sent.length !== 1) throw new Error(`send was called ${sent.length} times before answer returned`)
  return sent[0]!
}
