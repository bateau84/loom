import { resolveControlledFrontier } from "./controlled-frontier.js"
import { matchesControlledMandate, type ControlledAct, type ControlledMandate } from "./controlled-mandate.js"
import { canonical, digest } from "./model.js"

type Scope = Pick<ControlledAct, "namespace" | "task" | "criterion" | "portion" | "subjectRevision" | "conditions">
type Pin = Scope["criterion"]
type Act = ControlledAct & {
  id: string
  predecessors: string[]
  support: { kind: "rationale"; text: string } | { kind: "pin"; pin: Pin } | { kind: "unsupported" } | { kind: "missing" }
}
type Event =
  | { kind: "commitment"; scope: Scope }
  | { kind: "applicability"; scope: Scope }
  | { kind: "mandate"; mandate: ControlledMandate }
  | { kind: "withdraw-mandate"; id: string; version: string }
  | { kind: "act"; act: Act }

// The owner supplies its entire immutable, contiguous source history through
// currentVersion, not a search result. Source provenance and currentness are
// separate obligations and this calculation never authorizes disclosure.
export type ControlledSnapshot = {
  namespace: string
  task: string
  currentVersion: number
  versions: { version: number; event: Event }[]
}

function scopeKey(s: Scope): string {
  const c = s.criterion
  return JSON.stringify([s.namespace, s.task, c.record.kind, c.record.store_id, c.record.session_id,
    c.record.record_id, c.revision, c.slot, s.portion, s.subjectRevision, s.conditions])
}

function portionKey(s: Scope): string {
  const c = s.criterion
  return JSON.stringify([s.namespace, s.task, c.record.kind, c.record.store_id, c.record.session_id,
    c.record.record_id, c.revision, c.slot, s.portion])
}

function validScope(s: Scope, snapshot: ControlledSnapshot): boolean {
  const c = s.criterion
  return s.namespace === snapshot.namespace && s.task === snapshot.task &&
    [s.namespace, s.task, s.portion, s.subjectRevision, s.conditions, c.record.store_id,
      c.record.session_id, c.record.record_id, c.revision].every(x => x.trim().length > 0) &&
    c.record.kind === "ledger" && Number.isSafeInteger(c.slot) && c.slot >= 0
}

// A source-owned portion stream has its own original contiguous versions. It
// must include all relevant joins, including withdrawals and competing acts;
// filtering a task-wide stream cannot establish that property.
export type ControlledPortionHistory = ControlledSnapshot & { scope: Scope; request: Pin }

// Private caller assertion: each target has already been independently admitted
// and checked current for this request. This is neither admission nor a release grant.
export type ControlledMandateTarget = { mandate: ControlledMandate; target: Scope }

export function isAdmittedCitedMandate(
  history: ControlledPortionHistory, index: number, targets: readonly ControlledMandateTarget[],
): boolean {
  const event = history.versions[index]?.event
  if (event?.kind !== "mandate") return false
  const m = event.mandate
  if (!validScope(m, history)) return false
  const matching = targets.filter(entry => canonical(entry.mandate) === canonical(m) &&
    validScope(entry.target, history) && scopeKey(entry.target) === scopeKey(m))
  if (matching.length !== 1) return false
  let cited = false
  for (const next of history.versions.slice(index + 1)) {
    const e = next.event
    if ((e.kind === "withdraw-mandate" && e.id === m.id) ||
        (e.kind === "mandate" && e.mandate.id === m.id)) return false
    if (e.kind === "act" && e.act.mandate.id === m.id && e.act.mandate.version === m.version &&
        scopeKey(e.act) === scopeKey(history.scope)) cited = true
  }
  return cited
}

// The caller must supply only independently admitted, complete source-owned
// histories. This is a binding, not an admission or currentness check.
export function controlledBasisDigest(histories: readonly ControlledPortionHistory[], admittedPins: readonly Pin[]): string | undefined {
  if (!histories.length) return undefined
  const admitted = new Set(admittedPins.map(pin => canonical(pin)))
  const portions = histories.map(history => {
    const support = history.versions.flatMap(({ event }) =>
      event.kind === "act" && event.act.support.kind === "pin" && admitted.has(canonical(event.act.support.pin))
        ? [canonical(event.act.support.pin)] : [])
    return { history, support: [...new Set(support)].sort() }
  }).sort((a, b) => canonical(a).localeCompare(canonical(b)))
  return digest(portions)
}

export function evaluateControlledPortion(history: ControlledPortionHistory, admittedPins: readonly Pin[] = [],
  mandateTargets: readonly ControlledMandateTarget[] = []) {
  const unknown = () => ({ scope: history.scope, portion: history.scope.portion, state: "unknown" as const })
  if (!validScope(history.scope, history)) return unknown()
  const key = portionKey(history.scope)
  for (const [index, { event }] of history.versions.entries()) {
    const scoped = event.kind === "commitment" || event.kind === "applicability" ? event.scope :
      event.kind === "mandate" ? event.mandate : event.kind === "act" ? event.act : undefined
    if (scoped && portionKey(scoped) !== key &&
        !(event.kind === "mandate" && isAdmittedCitedMandate(history, index, mandateTargets))) return unknown()
  }
  const results = evaluateControlledTask(history, admittedPins)
  if (results.length !== 1 || scopeKey(results[0]!.scope) !== scopeKey(history.scope)) return unknown()
  return results[0]!
}

// admittedPins is independently admitted by the caller's boundary, not by the
// source snapshot. Neither that input nor this result authorizes release.
export function evaluateControlledTask(snapshot: ControlledSnapshot, admittedPins: readonly Pin[] = []): {
  scope: Scope; portion: string; state: "unknown" | "outstanding" | "resolved"; act?: Act
}[] {
  const commitments = new Map<string, Scope>()
  const currentScopes = new Map<string, Scope>()
  const active = new Map<string, ControlledMandate>()
  const seenGrants = new Set<string>()
  const seenActs = new Set<string>()
  const acts: { act: Act; atAct: ControlledMandate | undefined; commitmentAtAct: boolean }[] = []
  let invalid = !Number.isSafeInteger(snapshot.currentVersion) || snapshot.currentVersion < 1 ||
    snapshot.currentVersion !== snapshot.versions.length || snapshot.versions.length > 256

  for (const [index, version] of snapshot.versions.entries()) {
    if (version.version !== index + 1) invalid = true
    const e = version.event
    if (e.kind === "commitment") {
      const key = scopeKey(e.scope)
      if (!validScope(e.scope, snapshot) || commitments.has(key)) invalid = true
      if (currentScopes.has(portionKey(e.scope))) invalid = true
      commitments.set(key, e.scope)
      currentScopes.set(portionKey(e.scope), e.scope)
    } else if (e.kind === "applicability") {
      if (!validScope(e.scope, snapshot) || !currentScopes.has(portionKey(e.scope))) invalid = true
      currentScopes.set(portionKey(e.scope), e.scope)
    } else if (e.kind === "mandate") {
      const m = e.mandate, key = JSON.stringify([m.id, m.version])
      if (!m.id.trim() || !m.version.trim() || !validScope(m, snapshot) || seenGrants.has(key) || active.has(m.id)) invalid = true
      seenGrants.add(key)
      active.set(m.id, m)
    } else if (e.kind === "withdraw-mandate") {
      if (active.get(e.id)?.version !== e.version) invalid = true
      active.delete(e.id)
    } else if (e.kind === "act") {
      if (!e.act.id.trim() || seenActs.has(e.act.id) || !validScope(e.act, snapshot)) invalid = true
      if (e.act.predecessors.some(id => !seenActs.has(id)) ||
          new Set(e.act.predecessors).size !== e.act.predecessors.length ||
          (e.act.kind === "supersede" && e.act.predecessors.length === 0)) invalid = true
      seenActs.add(e.act.id)
      const current = currentScopes.get(portionKey(e.act))
      acts.push({ act: e.act, atAct: active.get(e.act.mandate.id),
        commitmentAtAct: commitments.has(scopeKey(e.act)) && !!current && scopeKey(current) === scopeKey(e.act) })
    } else {
      invalid = true
    }
  }

  return [...commitments.entries()].map(([key, scope]) => {
    const unknown = () => ({ scope, portion: scope.portion, state: "unknown" as const })
    if (invalid) return unknown()
    const currentScope = currentScopes.get(portionKey(scope))
    if (!currentScope || scopeKey(currentScope) !== key) return unknown()
    const eligible: (Act & { disposition: Act["kind"] })[] = []
    for (const { act, atAct, commitmentAtAct } of acts) {
      if (scopeKey(act) !== key) continue
      if (act.support.kind === "unsupported") continue
      if (!commitmentAtAct) return unknown()
      const support = act.support
      const supported = support.kind === "rationale" ? !!support.text.trim() :
        support.kind === "pin" && validScope({ ...scope, criterion: support.pin }, snapshot) &&
          admittedPins.some(pin => portionKey({ ...scope, criterion: pin }) === portionKey({ ...scope, criterion: support.pin }))
      if (!supported || !atAct) return unknown()
      if (!matchesControlledMandate(act, atAct)) continue
      const now = active.get(act.mandate.id)
      if (!now || !matchesControlledMandate(act, now)) return unknown()
      eligible.push({ ...act, disposition: act.kind })
    }
    const result = resolveControlledFrontier(eligible)
    if (result.state === "unknown") return unknown()
    if (result.state === "uncovered") return { scope, portion: scope.portion, state: "outstanding" as const }
    return { scope, portion: scope.portion, state: "resolved" as const, act: result.act }
  })
}
