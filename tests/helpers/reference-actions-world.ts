// One synthetic world for the Actions and Plan OWNER (`src/session-reference-actions.ts`, ARS-025 sections 11 and 12.9): the real Store over a disposable SQLite
// WAL file (fault-injecting adapter, second writer), the real roots-source bridge (so `decide` is the real ADR-016 owned read), the real registry over that
// bridge's `ledgerBoundary`, the real reporter controls, tie classification and entry codec. Only what the host owns is scripted: the native Session reads and
// the path check, and the placement reader's rows and F2 lookup. Every ordered event of one answer is recorded in `events`. Nothing native, live or networked.
import type { LookupRead, PlacementResult, PlacementRow, SharedReader } from "../../src/placement-reader.js"
import { workReference } from "../../src/collaboration.js"
import { createRootsSourceBridge } from "../../src/roots-source-bridge.js"
import { createEntryHandles, type EntryHandles } from "../../src/session-catalog.js"
import { createSessionReferenceActions, type SessionReferenceActions } from "../../src/session-reference-actions.js"
import { createSessionRegistry, type AdmittedRead, type SessionRegistry } from "../../src/session-registry.js"
import type { RootsSource } from "../../src/session-roots-catalog.js"
import type { EngineeringHistory } from "../../src/engineering-history.js"
import { hookedAdapter, type Hooked } from "./owner-read-faults.js"
import { actor, authorOf, KEY, lifetime, openWorld, type World } from "./reference-world.js"

export const PROJECT = "proj_synthetic"
export const DIRECTORY = "/synthetic/work"
export const UNAVAILABLE = '{"status":"unavailable"}'

type Native = { created: number; slug: string }
export type Options = { tracking?: boolean; keyOn?: boolean; sealEntries?: boolean }

export function openActionsWorld(options: Options = {}) {
  let hooked!: Hooked
  const w: World = openWorld({ adapter: tapped => { hooked = hookedAdapter(tapped); return hooked.shared } })
  /** Every ordered event of the answer under test: native reads, snapshots, the owned read, issuance, release, send, and (optionally) the Store's statements. */
  const events: string[] = []
  const natives = new Map<string, Native>()
  const hidden = new Set<string>()
  const unplaced = new Set<string>()
  const lookupAs = new Map<string, "absent" | "mismatch">()
  const getFails = new Set<string>()
  const getAs = new Map<string, string>()
  const hooks: { get?: (id: string) => void; beforeDecide?: () => void; afterDecide?: () => void; issue?: () => void; current?: (handle: string) => void; live?: () => void; report?: (message: string) => void } = {}
  const state = { keyOn: options.keyOn ?? true, placementDown: false, readerCalls: [] as Array<{ op: "read" | "readLookup"; ids: string[] }>, gets: [] as string[], snapshots: [] as string[][], issued: [] as Array<{ ids: string[]; reads: readonly AdmittedRead[] }>, outcomes: [] as Array<ReturnType<SessionRegistry["issueAnswer"]>>, decides: 0, planRosters: 0 }

  const record = (id: string): Record<string, unknown> => {
    const n = natives.get(id)!
    return { id, projectID: PROJECT, time: { created: n.created, updated: n.created + 5 }, location: { directory: DIRECTORY } }
  }
  /** The placement snapshot of `ids`: the one answer BOTH reader operations below return as their placement (ARS-024 section 8: `readLookup`'s placement is byte-identical to `read`'s). */
  const placement = (ids: readonly string[]): PlacementResult => {
    if (state.placementDown) return { available: false, reason: "busy", latched: false, evidence: {} }
    const rows: PlacementRow[] = ids.filter(id => natives.has(id) && !unplaced.has(id)).map(id => ({ id, projectID: PROJECT, workspaceType: "null", directory: DIRECTORY, timeUpdated: natives.get(id)!.created + 5 }))
    return { available: true, rows, evidence: {} }
  }
  /**
   * The real reader's two operations. `read` is the placement-only snapshot the bridge takes when no key is lent (ARS-025 section 12.3): no lookup statement runs. `readLookup` is the
   * same snapshot with the F2 ordinary lookup inside it, taken only on a lent key. `state.readerCalls` records which operation ran for which IDs, in order, so a case can show that an
   * answer under tracking off made zero optional lookups.
   */
  const reader: Pick<SharedReader, "read" | "readLookup" | "state"> = {
    state: () => "ready",
    read: ids => { state.readerCalls.push({ op: "read", ids: [...ids] }); return placement(ids) },
    readLookup: (request): LookupRead => {
      if (request.kind !== "ordinary") throw new Error("fixture: ordinary lookups only")
      const ids = request.sessions.map(session => session.id as string)
      state.readerCalls.push({ op: "readLookup", ids })
      const taken = placement(ids)
      if (!taken.available) return { placement: taken, lookup: { available: false, reason: "placement-unavailable" } }
      const results = new Map<string, { state: "slug"; slug: string } | { state: "mismatch" }>()
      for (const id of ids) {
        const mode = lookupAs.get(id)
        if (mode === "absent" || !natives.has(id)) continue
        results.set(id, mode === "mismatch" ? { state: "mismatch" } : { state: "slug", slug: natives.get(id)!.slug })
      }
      return { placement: taken, lookup: { available: true, results } }
    },
  }
  const bridge = createRootsSourceBridge({ reader: () => reader, projectID: PROJECT, key: () => (state.keyOn ? KEY : null), store: w.connection, contain: () => w.store.containUnclosedTransaction() })
  const base = createSessionRegistry({ signal: w.abort.signal, ledgerBoundary: () => bridge.ledgerBoundary() })
  const registry: SessionRegistry = {
    ...base,
    live: () => { hooks.live?.(); return base.live() },
    observe: () => { events.push("observe"); return base.observe() },
    issueAnswer: input => { events.push(`issue:${input.reads.map(read => read.id).sort().join(",")}`); state.issued.push({ ids: input.reads.map(read => read.id), reads: input.reads }); hooks.issue?.(); const outcome = base.issueAnswer(input); state.outcomes.push(outcome); return outcome },
    resolve: handle => { events.push("resolve"); return base.resolve(handle) },
    current: handle => { hooks.current?.(handle); events.push("current"); return base.current(handle) },
  }
  const source: Pick<RootsSource, "snapshot" | "decide"> = {
    snapshot: records => { state.snapshots.push(records.map(r => r.id as string)); events.push("snapshot"); return bridge.source.snapshot(records) },
    decide: run => {
      state.decides++; events.push("decide:begin"); hooks.beforeDecide?.()
      try { return bridge.source.decide(run) } finally { events.push("decide:end"); hooks.afterDecide?.() }
    },
  }
  const history: Pick<EngineeringHistory, "sessionActions" | "sessionPlan" | "planRoster"> = {
    sessionActions: input => { events.push("sessionActions"); return w.store.engineeringHistory.sessionActions(input) },
    sessionPlan: input => { events.push("sessionPlan"); return w.store.engineeringHistory.sessionPlan(input) },
    planRoster: input => { state.planRosters++; events.push("planRoster"); return w.store.engineeringHistory.planRoster(input) },
  }
  const real = createEntryHandles(w.abort.signal)
  const entries: EntryHandles = { open: real.open, seal: content => (options.sealEntries === false ? undefined : real.seal(content)) }
  const reported: string[] = []
  const sent: string[] = []
  const owner: SessionReferenceActions = createSessionReferenceActions({
    registry, source, db: w.connection, store: w.store, history, entries, tracking: options.tracking ?? true, report: message => { reported.push(message); hooks.report?.(message) },
    get: async id => {
      state.gets.push(id); events.push(`get:${id}`)
      hooks.get?.(id)
      if (getFails.has(id) || !natives.has(getAs.get(id) ?? id)) throw new Error("not found /home/secret ses_leak")
      return record(getAs.get(id) ?? id)
    },
    isLocal: async session => !hidden.has(session.id as string),
  })

  /** Registers one native Session. Changing `slug` or `created` later is a replaced lifetime: the host's next read has another fingerprint. */
  const session = (id: string, created = 100, slug = "slug-a") => { natives.set(id, { created, slug }) }
  const replace = (id: string, slug: string, created = natives.get(id)!.created) => { natives.set(id, { created, slug }) }
  /** The fingerprint a mark of this Session's CURRENT native lifetime carries. */
  const fp = (id: string) => { const n = natives.get(id)!; return lifetime(id, n.slug, n.created) }
  const author = (id: string) => ({ author: authorOf(fp(id)) })

  /** The handle a roots page or select would have issued for `id`: its own observation, the bridge's snapshot and the real registry's issuance. */
  const issue = (id: string): string => {
    const observation = base.observe()
    const snapshot = bridge.source.snapshot([record(id)])
    const known = snapshot.lookups.get(id)
    const answer = bridge.source.decide(({ hPost, marksSince }) => base.issueAnswer({ reads: [{ id, created: natives.get(id)!.created, cur: known?.cur ?? null, lookup: known?.lookup ?? "absent", observation }], hPost, marksSince }))
    const issued = answer.kind === "issued" ? answer.byId.get(id) : undefined
    if (issued?.kind !== "issued") throw new Error("fixture: not issued")
    return issued.handle
  }

  /**
   * One Action tied to `viewer` by a saved Plan (marked: its `plan-save` tie is attributed), with one task per entry, each reported complete by `reporter`
   * (its own direct author mark when `marked`, none otherwise: a legacy report).
   */
  const seed = (viewer: string, tasks: Array<{ node: string; reporter: string; marked?: boolean; later?: boolean }>, title = "Fix cache expiry", planMarked = true) => {
    const action = w.store.create(title, "Stale reads stop after TTL", actor("ses_creator"))
    w.store.savePlan(action.id, 0, tasks.map(task => ({ id: task.node, kind: "task" as const, title: `Task ${task.node}` })), actor(viewer, "planner"), planMarked ? author(viewer) : undefined)
    const plan = w.store.plan(action.id)
    /** One task's deciding report; `marked` false is a legacy report (no direct mark). */
    const report = (node: string, reporter: string, marked = true) => w.store.collaboration.complete(actor(reporter, "coder"),
      { work_ref: workReference(w.store.action(action.id), plan, node), statement: `report ${node}` }, marked ? author(reporter) : undefined)
    const reports = tasks.filter(task => !task.later).map(task => report(task.node, task.reporter, task.marked))
    return { action, reports, report }
  }

  const parse = (text: string) => JSON.parse(text) as Record<string, any>
  /** The Actions list of a handle, parsed, with the Action handles it issued. */
  const list = (handle: unknown, continuation?: unknown) => { const text = owner.list(handle, continuation); return { text, body: parse(text) } }
  /** One Plan request: every body `send` received, in order. */
  const plan = async (handle: unknown, action: unknown) => {
    const bodies: string[] = []
    await owner.plan(handle, action, body => { events.push("send"); bodies.push(body) })
    return { bodies, text: bodies[0] ?? "", body: bodies[0] === undefined ? undefined : parse(bodies[0]) }
  }
  /** The Action handle of the first Action a Session's list names. */
  const actionHandle = (handle: string, at = 0): string => list(handle).body.actions[at].handle

  return {
    w, hooked, events, hooks, state, natives, hidden, unplaced, lookupAs, getFails, getAs, reported, sent,
    registry, base, bridge, source, entries, owner, session, replace, fp, author, issue, seed, list, plan, actionHandle, parse,
    close: () => w.close(),
  }
}
export type ActionsWorld = ReturnType<typeof openActionsWorld>
