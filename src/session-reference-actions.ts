import { randomBytes } from "node:crypto"
import type { EngineeringHistory, SessionActionsPosition, SessionPlan } from "./engineering-history.js"
import { releasedPlan, type JournalTarget, type PlanRoster } from "./retained-journal.js"
import { ACTION_HANDLE_BOUND, ACTIONS_CONTINUATION_BOUND, PLAN_ROSTER_ATTEMPTS } from "./session-actions.js"
import { HISTORY_UNAVAILABLE_BODY } from "./foreign-history.js"
import type { EntryHandles } from "./session-catalog.js"
import { UNAVAILABLE_BODY } from "./session-journal.js"
import { createReporterControls, type ReporterCandidate, type ReporterDecision } from "./session-reference-controls.js"
import { createSessionReferenceTies, type TieAttribution } from "./session-reference-ties.js"
import type { AdmittedRead, Observation, SessionRegistry } from "./session-registry.js"
import type { RootsSource } from "./session-roots-catalog.js"
import type { SQL, Store } from "./store.js"

/**
 * The Related Actions list and the Plan answer under an ISSUED REFERENCE, as two owner methods (ARS-025 sections 11 and 12.9, over ARS-024
 * sections 6, 7 and 9 and ADR-016).
 *
 * ISOLATED PRODUCTION MODULE. Nothing imports it: no route, listener, plugin entry point or page uses it, and `createSessionActions`
 * (`src/session-actions.ts`) still answers both routes from today's handle table. It adds no route, gate, scope or wire change. It is the Actions
 * and Plan half of the route composition that ARS-025 section 12.2 switches in one change; the listener, the plugin composition and the page stay
 * outside it.
 *
 * What it owns, and nothing else: the two answers' order of reads, the Action handle and list continuation tables, and the wire bytes. Every
 * decision is an existing owner's: `EngineeringHistory` decides which Actions and rows exist, `session-reference-ties` classifies a tie under the
 * reference (its window, never a fresh read of the viewed Session), `session-reference-controls` decides and releases a reporter's control, and
 * the registry decides what a handle names. Classification only removes or qualifies; it never adds a tie, an Action or a link.
 *
 * LIST (11.1, 11.2). The handle is served by the reference it names, a superseded one included, inside its own window. An Action handle is keyed by
 * (Session handle, Action ID); a continuation is bound to the Session HANDLE and the position. Both are decided before any read, so another handle
 * for the same Session opens neither. Both tables are written only after the list's owned read ended and was confirmed (ADR-016), and a table that
 * cannot take all of an answer's new entries takes none of them.
 *
 * PLAN (11.3). Two phases:
 *  - PREFLIGHT, which releases nothing: the pairing of the two handles, the roster of deciding reports (its own owned read), then for each reporter
 *    one observation immediately before its native `get`, the identity and path check, and ONE placement snapshot of those that passed. Its result is
 *    each admitted reporter's whole `AdmittedRead`. A reporter that fails any of these loses only its own links.
 *  - ONE FINAL `source.decide`, in one synchronous block with no `await`, callback, timer or Promise resolution from its first statement to `send`
 *    (12.9): (1) ONE issuance over EVERY admitted read, whether or not its report is linked or eligible, BEFORE any classification, because a reporter
 *    that is the viewed Session's own ID can give T4, which closes the viewer's window; (2) the tie gate under the reference as it then stands; (3) the
 *    Plan read with the roster key and each reporter's boundary; (4) each linked task's control decision from that issuance and that same admitted read.
 *    After the owned read has ended and been confirmed, still in the block: each decided control's final guard (V27b), the handle's resolution, the
 *    serialization and `send`.
 *
 * The only effect the issuance may have on the viewer's answer is the T4 narrowing: the request handle closes at the change and later ties are
 * excluded. It never widens the window, never moves the handle to another generation, never makes the answer `changed` (O2 serves a superseded
 * reference), and never adds a tie or raises a class. Any other outcome, or an issuance that was refused or threw, leaves the viewer as it was and
 * withholds only controls.
 *
 * A WITHHELD CONTROL IS NOT A FAILED ANSWER. A reporter with no admitted read, a T3, T6 or T7, an issuance that failed as a whole, unavailable marks,
 * a record that is not matched, a refused release and an entry that cannot be sealed each remove only that task's `entry` key; the Plan is sent with the
 * position exactly as read. With tracking off, or with no lent key, `cur` is null and every task link is withheld the same way. The WHOLE answer is
 * the one unavailable body only when the owner is not live, the handles no longer resolve as the preflight decided, `tiesOf` or `sessionPlan` is
 * unavailable, `drift` outlasts `PLAN_ROSTER_ATTEMPTS`, the final owned read is refused or cannot be confirmed ended, or anything unexpected is
 * thrown. A refused or failed owned read sends nothing that was decided in it.
 *
 * Progress. When `tiesOf` says the ledger classification is not admitted, or `sessionPlan` withheld it, the Plan is sent with `progress: "withheld"`,
 * no node `progress` key and no task link (ADR-006).
 *
 * `send` is called exactly once with the final bytes, also when the owner has ended (the one unavailable body; the route's abort handling decides
 * whether anything reaches the client). Registry issuance made in an attempt that was dropped (`drift`, a refused read) stays (ADR-016).
 *
 * A Session that was only ever listed from another directory (ARD-022 decision 5; ARS-025 section 2, "Routes without a native read"). `registry.resolve`
 * exposes the generation's `local`. A handle whose generation is NOT local (`local === false`: no readable-here read or capture ever issued it) gets the closed
 * history-unavailable body, decided in the route's first synchronous turn, before any continuation or Action handle is looked up and before any Store or native
 * read; nothing else is released. It outranks `unavailable` for an Action or continuation that cannot exist for such a handle, and is never `changed`: O2 does
 * not report supersession. Because `local` never reverts, a generation found local stays so through the answer's reads, so there is no second check. Every
 * other answer, including O2 for superseded local handles, is untouched. Nothing here is opt-in: a registry that never issued a scoped read has no such handle.
 *
 * Interface the accepting caller must supply: `registry` and `source` of ONE bridge, `db` the connection that bridge reads and `store` that Store
 * (ADR-016's `ownerRead`), the lifetime's one entry codec, and the owner's native `get` and `isLocal`. `tracking` is the owner's one decision per
 * instance (ARS-025 section 1); it only chooses what is shown, never what is classified or excluded.
 */

/** The wire value of a class: `null` exactly when tracking is off. */
type Attribution = "best-effort" | "provisional" | null

export interface SessionReferenceActions {
  /** The list answer for a Session handle: its tied Actions under that reference, first page or the page `continuation` names. Synchronous. */
  list(handle: unknown, continuation?: unknown): string
  /**
   * One tied Action's saved Plan, named by the Action handle this Session handle's list issued. `send` is called exactly once with the final bytes,
   * in the same synchronous turn that guarded them.
   */
  plan(handle: unknown, action: unknown, send: (json: string) => void): Promise<void>
}

/** The only text the owner reports about a failed answer. */
const FAILURE = "Dashboard Session Actions failed"
const token = () => randomBytes(32).toString("hex")
const createdOf = (record: Record<string, unknown>): number | undefined => {
  const time = record.time
  const created = typeof time === "object" && time !== null ? (time as Record<string, unknown>).created : undefined
  return typeof created === "number" && Number.isSafeInteger(created) && created >= 0 ? created : undefined
}

/** What the preflight leaves for the final block. `retry`: the roster could not be established, which is read again like a moved one. */
type Preflight =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "retry" }>
  | Readonly<{ kind: "ready"; id: string; g: number; actionID: string; roster: PlanRoster; reads: ReadonlyMap<string, AdmittedRead> }>
type Attempt = "sent" | "drift"
type Decided =
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "drift" }>
  | Readonly<{ kind: "answer"; title: string; attribution: TieAttribution; plan: SessionPlan; links: ReadonlyMap<string, JournalTarget>; decisions: ReadonlyMap<string, ReporterDecision> }>

export function createSessionReferenceActions(deps: Readonly<{
  /** The owner's one registry, made over the same bridge's `ledgerBoundary`: it names every handle and is the owner lifetime (I3). */
  registry: SessionRegistry
  /** The SAME bridge's `source`, whose Store connection is `db`. */
  source: Pick<RootsSource, "snapshot" | "decide">
  db: SQL
  /** The Store whose connection is `db` (ADR-016's `ownerRead`). */
  store: Pick<Store, "ownerRead">
  history: Pick<EngineeringHistory, "sessionActions" | "sessionPlan" | "planRoster">
  /** The lifetime's one entry codec. */
  entries: Pick<EntryHandles, "seal">
  /** One native Session read and the owner's path check, for the reporting Sessions' admission. */
  get(sessionID: string): Promise<Record<string, unknown>>
  isLocal(session: Record<string, unknown>): Promise<boolean>
  /** The owner's once-per-instance decision (ARS-025 section 1). Off: every `attribution` is null and no label is shown. */
  tracking: boolean
  /** Receives the one fixed message only; never native text, identifiers, paths or a failure's name. It may throw: the answer does not depend on it. */
  report(message: string): void
}>): SessionReferenceActions {
  const { registry, source, tracking } = deps
  const ties = createSessionReferenceTies({ db: deps.db, store: deps.store, registry, history: deps.history })
  const controls = createReporterControls({ db: deps.db, store: deps.store, registry })

  const byHandle = new Map<string, { handle: string; action: string }>()
  const byPair = new Map<string, string>()
  const positions = new Map<string, { handle: string; after: SessionActionsPosition }>()
  const forget = () => { byHandle.clear(); byPair.clear(); positions.clear() }
  if (registry.signal.aborted) forget()
  else registry.signal.addEventListener("abort", forget, { once: true })

  /**
   * The one failure path of both answers: a fixed diagnostic and the one unavailable body. The failure's own name, message and type are never
   * read (a native error can carry a path or an identifier in any of them), and a reporter that throws, or a registry that cannot say whether the
   * owner is live, changes nothing: the answer is the unavailable body either way.
   */
  const failed = (): string => {
    try { if (registry.live()) deps.report(FAILURE) } catch { /* A diagnostic that cannot be delivered must not take the answer with it. */ }
    return UNAVAILABLE_BODY
  }
  const label = (tie: TieAttribution): Attribution => (!tracking ? null : tie === "attributed" ? "best-effort" : "provisional")
  const pairKey = (handle: string, action: string) => `${handle}\0${action}`
  /** True only for a handle this registry knows whose generation was never issued by a readable-here read or capture (strictly `false`, never merely absent). */
  const neverLocal = (handle: unknown): boolean => registry.resolve(handle)?.local === false

  /** Step 1 of the Plan answer: the Action handle belongs to exactly this Session handle, and that handle names a reference. */
  const pairing = (handle: unknown, action: unknown) => {
    if (!registry.live() || typeof handle !== "string" || typeof action !== "string") return undefined
    const reference = registry.resolve(handle)
    const target = byHandle.get(action)
    return reference === undefined || target === undefined || target.handle !== handle ? undefined : { handle, action, reference, actionID: target.action }
  }

  return {
    list(handle, continuation) {
      try {
        if (!registry.live() || typeof handle !== "string") return UNAVAILABLE_BODY
        if (neverLocal(handle)) return HISTORY_UNAVAILABLE_BODY
        let after: SessionActionsPosition | undefined
        if (continuation !== undefined) {
          // Bound to the request's Session handle, decided before any read: another handle for the same Session is unavailable.
          const position = typeof continuation === "string" ? positions.get(continuation) : undefined
          if (position === undefined || position.handle !== handle) return UNAVAILABLE_BODY
          after = position.after
        }
        const read = ties.list({ handle, ...(after ? { after } : {}) })
        if (read.status !== "available") return UNAVAILABLE_BODY
        // The owned read has ended and was confirmed. An ended owner abandons the answer; a table that cannot take every new handle takes none.
        if (!registry.live()) return UNAVAILABLE_BODY
        const fresh = read.actions.filter(action => !byPair.has(pairKey(handle, action.action_id)))
        if (byHandle.size + fresh.length > ACTION_HANDLE_BOUND) throw new Error("Action handle table is full")
        const handleOf = (actionID: string): string => {
          const key = pairKey(handle, actionID)
          let known = byPair.get(key)
          if (known === undefined) { known = token(); byHandle.set(known, { handle, action: actionID }); byPair.set(key, known) }
          return known
        }
        const actions = read.actions.map(action => ({
          handle: handleOf(action.action_id), title: action.title, goal: action.goal, state: action.state,
          ties: action.ties.map(tie => ({ tie: tie.tie, attribution: label(tie.attribution) })), plan: action.plan }))
        let next: string | null = null
        if (read.next_after !== null) {
          next = token()
          positions.set(next, { handle, after: read.next_after })
          if (positions.size > ACTIONS_CONTINUATION_BOUND) positions.delete(positions.keys().next().value!)
        }
        return JSON.stringify({ session: { handle }, tracking, actions, continuation: next })
      } catch { return failed() }
    },

    async plan(handle, action, send) {
      let sent = false
      const deliver = (body: string) => {
        if (sent) return
        sent = true
        try { send(body) } catch { /* The connection is gone; there is nothing left to hand over. */ }
      }

      /** Steps 1 to 5: everything the final read needs, and no release of anything. */
      async function preflight(): Promise<Preflight> {
        const paired = pairing(handle, action)
        if (paired === undefined) return { kind: "unavailable" }
        const { reference, actionID } = paired
        // 2. The roster in its own owned read. One that cannot be established binds nothing: read again like a moved one.
        let roster: PlanRoster | undefined
        try { roster = deps.store.ownerRead(() => deps.history.planRoster({ session_id: reference.id, action_id: actionID })) } catch { roster = undefined }
        if (roster === undefined) return { kind: "retry" }
        // 3. Each reporter: its observation in the same synchronous step that starts its `get` (I3a), then the identity and path checks. The
        // observation's `hPre` is that reporter's ADR-007 boundary; no second boundary read is taken.
        const started = roster.sessions.map(id => {
          try { return { id, observation: registry.observe(), record: deps.get(id) } } catch { return { id, observation: undefined, record: undefined } }
        })
        const checked = await Promise.all(started.map(async ({ id, observation, record }) => {
          if (observation === undefined || record === undefined) return undefined
          try {
            const native = await record
            return native.id === id && await deps.isLocal(native) ? { id, observation, native } : undefined
          } catch { return undefined }
        }))
        if (!registry.live()) return { kind: "unavailable" }
        // 4. One placement snapshot of every reporter that passed.
        const passed = checked.filter((entry): entry is { id: string; observation: Observation; native: Record<string, unknown> } => entry !== undefined)
        let admitted: ReadonlySet<string> = new Set()
        let lookups: ReturnType<RootsSource["snapshot"]>["lookups"] = new Map()
        if (passed.length > 0) {
          try {
            const snapshot = source.snapshot(passed.map(entry => entry.native))
            if (snapshot.placement.available) { admitted = snapshot.placement.admitted; lookups = snapshot.lookups }
          } catch { /* No reporter is admitted; the final read refuses a Store that cannot be read. */ }
        }
        // 5. Each admitted reporter's whole read, unchanged.
        const reads = new Map<string, AdmittedRead>()
        for (const { id, observation, native } of passed) {
          const created = createdOf(native)
          if (!admitted.has(id) || created === undefined) continue
          const known = lookups.get(id)
          reads.set(id, { id, created, cur: known?.cur ?? null, lookup: known?.lookup ?? "absent", observation })
        }
        return { kind: "ready", id: reference.id, g: reference.g, actionID, roster, reads }
      }

      /** The final block: guards, one owned read, release guards, serialization and `send`, with no await. Never throws. */
      function finalBlock(prepared: Extract<Preflight, { kind: "ready" }>): Attempt {
        try {
          // 6. The owner is live, and both handles still name what the preflight decided.
          const paired = pairing(handle, action)
          if (paired === undefined || paired.reference.id !== prepared.id || paired.reference.g !== prepared.g || paired.actionID !== prepared.actionID) {
            deliver(UNAVAILABLE_BODY)
            return "sent"
          }
          const sessionHandle = paired.handle
          // 7. One owned read for everything that is sent.
          const decided = source.decide(({ hPost, marksSince }): Decided => {
            // 7.1 Issuance first, over every admitted read (I3a, I3b), before the viewer is classified: only its T4 can narrow the viewer's window.
            const issuance = controls.issue({ reads: [...prepared.reads.values()], hPost, marksSince })
            // 7.2 The tie gate and the Action's attribution, under the reference as it now stands.
            const gate = ties.tiesWithin({ handle: sessionHandle, actionId: prepared.actionID })
            if (gate.status !== "available") return { kind: "unavailable" }
            // 7.3 The Plan, from the roster the preflight probed and each reporter's own boundary.
            const boundaries = new Map<string, number>()
            for (const [id, read] of prepared.reads) boundaries.set(id, read.observation.hPre)
            const read = deps.history.sessionPlan({ session_id: prepared.id, action_id: prepared.actionID, probed: { roster: prepared.roster.key, boundaries } })
            if (read.status !== "available") return { kind: read.reason === "drift" ? "drift" : "unavailable" }
            // Progress is shown only when neither `tiesOf` nor `sessionPlan` withholds it; then no task link is offered.
            const shown = gate.classification === "admitted" && read.plan.state === "saved" && read.plan.progress === "shown"
            const plan = shown || read.plan.state !== "saved" || read.plan.progress === "withheld" ? read.plan : withheld(read.plan)
            // 7.4 Each linked task decides alone, from the issuance above and that reporter's own admitted read.
            const decisions = new Map<string, ReporterDecision>()
            if (shown && read.task_links.size > 0) {
              const nodes: string[] = [], candidates: ReporterCandidate[] = []
              for (const [node, target] of read.task_links) {
                const reporter = prepared.reads.get(target.session_id)
                if (reporter === undefined) continue
                nodes.push(node)
                candidates.push({ read: reporter, seq: target.seq, eligible: true })
              }
              controls.decideIssued({ issuance, candidates }).forEach((decision, i) => decisions.set(nodes[i]!, decision))
            }
            return { kind: "answer", title: read.action.title, attribution: gate.attribution, plan, links: read.task_links, decisions }
          })
          if (decided.kind === "drift") return "drift"
          // 9. The owned read has ended and was confirmed. Still without an await:
          const again = registry.resolve(handle)
          if (decided.kind !== "answer" || !registry.live() || again === undefined || again.id !== prepared.id || again.g !== prepared.g) {
            deliver(UNAVAILABLE_BODY)
            return "sent"
          }
          const released = new Map<JournalTarget, { session: string; entry: string }>()
          const shownLinks = new Map<string, JournalTarget>()
          for (const [node, decision] of decided.decisions) {
            const target = decided.links.get(node)
            // The final supersession guard (V27b): the decided generation must still be its Session's last.
            if (target === undefined || decision.kind !== "decided" || controls.release(decision) !== "released") continue
            const entry = deps.entries.seal({ session: target.session_id, seq: target.seq, record_id: target.record_id, sha256: target.sha256 })
            if (entry === undefined) continue
            released.set(target, { session: decision.handle, entry })
            shownLinks.set(node, target)
          }
          deliver(JSON.stringify({
            session: { handle: sessionHandle }, tracking,
            action: { handle: action, title: decided.title, attribution: label(decided.attribution) },
            plan: releasedPlan(decided.plan, shownLinks, target => released.get(target)),
          }))
          return "sent"
        } catch {
          deliver(failed())
          return "sent"
        }
      }

      // A never-local handle: the closed body before the pairing, the roster, any native read and any Store read.
      if (neverLocal(handle)) return deliver(HISTORY_UNAVAILABLE_BODY)
      try {
        for (let attempt = 0; attempt < PLAN_ROSTER_ATTEMPTS; attempt++) {
          const prepared = await preflight()
          if (prepared.kind === "unavailable") break
          if (prepared.kind === "retry") continue
          // Nothing is awaited from here until `send`.
          if (finalBlock(prepared) === "sent") return
        }
      } catch { failed() }
      deliver(UNAVAILABLE_BODY)
    },
  }
}

/** The Plan with its progress withheld: no node carries a `progress` key (ADR-006). Key order is kept. */
function withheld(plan: Extract<SessionPlan, { state: "saved" }>): SessionPlan {
  return { ...plan, progress: "withheld", nodes: plan.nodes.map(({ progress: _shown, ...node }) => node) }
}
