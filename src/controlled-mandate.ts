import type { LocalClaimKey } from "./semantic-meaning.js"

type DecisionKind = "accept" | "dismiss" | "supersede"
type Scope = Readonly<{
  namespace: string; task: string; criterion: LocalClaimKey; portion: string
  subjectRevision: string; conditions: string
}>

export type ControlledAct = Scope & Readonly<{
  issuer: string; mandate: Readonly<{ id: string; version: string }>; kind: DecisionKind
}>
export type ControlledMandate = Scope & Readonly<{
  id: string; version: string; delegate: string; acts: readonly DecisionKind[]
}>

// This is only a join, not an authority decision: the source must independently
// establish the grant, event, coverage, support and continuing applicability.
export function matchesControlledMandate(act: ControlledAct, mandate: ControlledMandate): boolean {
  const a = act.criterion, b = mandate.criterion
  const fields = [act.namespace, act.task, act.issuer, act.mandate.id, act.mandate.version,
    act.portion, act.subjectRevision, act.conditions, a.record.store_id, a.record.session_id,
    a.record.record_id, a.revision]
  return fields.every(value => value.trim().length > 0) && Number.isSafeInteger(a.slot) && a.slot >= 0 &&
    act.namespace === mandate.namespace && act.task === mandate.task &&
    act.issuer === mandate.delegate && act.mandate.id === mandate.id && act.mandate.version === mandate.version &&
    mandate.acts.includes(act.kind) && act.portion === mandate.portion &&
    act.subjectRevision === mandate.subjectRevision && act.conditions === mandate.conditions &&
    a.record.kind === b.record.kind && a.record.store_id === b.record.store_id &&
    a.record.session_id === b.record.session_id && a.record.record_id === b.record.record_id &&
    a.revision === b.revision && a.slot === b.slot
}

// The source must independently establish which original mandate is effective
// at each point. Matching those originals alone does not establish authority,
// frontier completeness, support, conflict resolution, or recipient admission.
export function matchesEffectiveControlledMandates(
  act: ControlledAct,
  atDecision: ControlledMandate | undefined,
  now: ControlledMandate | undefined,
): boolean {
  return atDecision !== undefined && now !== undefined &&
    matchesControlledMandate(act, atDecision) && matchesControlledMandate(act, now)
}
