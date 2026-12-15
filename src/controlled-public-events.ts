import { isAdmittedCitedMandate, type ControlledMandateTarget, type ControlledPortionHistory } from "./controlled-evaluator.js"
import { canonical } from "./model.js"

type Event = ControlledPortionHistory["versions"][number]["event"]
type Criterion = ControlledPortionHistory["scope"]["criterion"]

// Private candidate only: designation and correspondence are not admission.
export type ControlledPublicEvent = {
  namespace: string; task: string; criterion: Criterion; portion: string
  version: number; event: Event
}

type Shape = "string" | "number" | readonly [Shape] | { readonly [key: string]: Shape }
const pin: Shape = { record: { kind: "string", store_id: "string", session_id: "string", record_id: "string" }, revision: "string", slot: "number" }
const scope = { namespace: "string", task: "string", criterion: pin, portion: "string", subjectRevision: "string", conditions: "string" } as const
const mandate = { ...scope, id: "string", version: "string", delegate: "string", acts: ["string"] } as const
const act = { ...scope, id: "string", issuer: "string", mandate: { id: "string", version: "string" }, kind: "string", predecessors: ["string"] } as const

function matches(value: unknown, shape: Shape): boolean {
  if (typeof shape === "string") return typeof value === shape
  if (Array.isArray(shape)) return Array.isArray(value) && value.every(item => matches(item, shape[0]!))
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const obj = value as Record<string, unknown>
  const keys = Object.keys(shape)
  return Object.keys(obj).length === keys.length && keys.every(key =>
    Object.hasOwn(obj, key) && matches(obj[key], (shape as Record<string, Shape>)[key]!))
}

function eventShape(event: Event): Shape | undefined {
  switch (event.kind) {
    case "commitment": case "applicability": return { kind: "string", scope }
    case "mandate": return { kind: "string", mandate }
    case "withdraw-mandate": return { kind: "string", id: "string", version: "string" }
    case "act": {
      const support = event.act.support
      const supportShape: Shape = support.kind === "rationale" ? { kind: "string", text: "string" } :
        support.kind === "pin" ? { kind: "string", pin } :
        support.kind === "missing" || support.kind === "unsupported" ? { kind: "string" } : {}
      return { kind: "string", act: { ...act, support: supportShape } }
    }
  }
}

// Checks closed structure and positional correspondence to the very history
// evaluated by the caller. It neither establishes provenance nor authorizes release.
export function validatePublicEvents(history: ControlledPortionHistory, candidates: unknown,
  mandateTargets: readonly ControlledMandateTarget[] = []): ControlledPublicEvent[] | undefined {
  if (!Array.isArray(candidates) || history.currentVersion !== history.versions.length ||
      history.currentVersion < 1 || history.versions.length > 256 || candidates.length !== history.versions.length) return undefined
  const s = history.scope
  if (s.namespace !== history.namespace || s.task !== history.task) return undefined
  const result: ControlledPublicEvent[] = []
  for (const [i, original] of history.versions.entries()) {
    const event = original.event
    const shape = eventShape(event)
    if (!shape || original.version !== i + 1 || !matches(event, shape)) return undefined
    if (event.kind === "mandate" && !event.mandate.acts.every(x => x === "accept" || x === "dismiss" || x === "supersede")) return undefined
    if (event.kind === "act" && !["accept", "dismiss", "supersede"].includes(event.act.kind)) return undefined
    const scoped = event.kind === "commitment" || event.kind === "applicability" ? event.scope :
      event.kind === "mandate" ? event.mandate : event.kind === "act" ? event.act : undefined
    if (scoped && (scoped.namespace !== s.namespace || scoped.task !== s.task ||
        scoped.portion !== s.portion || canonical(scoped.criterion) !== canonical(s.criterion)) &&
        !(event.kind === "mandate" && isAdmittedCitedMandate(history, i, mandateTargets))) return undefined
    if (s.criterion.record.kind !== "ledger" || !Number.isSafeInteger(s.criterion.slot) || s.criterion.slot < 0) return undefined
    const expected: ControlledPublicEvent = { namespace: s.namespace, task: s.task, criterion: s.criterion,
      portion: s.portion, version: original.version, event }
    const candidate = candidates[i]
    if (!matches(candidate, { namespace: "string", task: "string", criterion: pin, portion: "string", version: "number", event: shape }) ||
        canonical(candidate) !== canonical(expected)) return undefined
    result.push(structuredClone(expected))
  }
  return result
}
