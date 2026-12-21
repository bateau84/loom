/**
 * Internal, pure association rule for ARS-025 §3.1. Inputs are the already
 * eligible retained skill carriers, pairs and receipts from one complete read.
 * This helper does not establish eligibility or prove history completeness.
 */
export type SkillPhase = Readonly<{
  messageId: string
  callId: string
  phase: "started" | "finished"
}>

export type SkillPair = Readonly<{
  messageId: string
  callId: string
  finishStatus: string | null
  finishSeq: number
  agent: string | null
  actionId: string | null
  nodeId: string | null
  workScope: unknown
}>

export type SkillReceipt = Readonly<{
  messageId: string
  callId: string
  seq: number
  skillId: string | null
  agent: string | null
  actionId: string | null
  nodeId: string | null
  workScope: unknown
}>

const keyOf = (item: Pick<SkillPhase, "messageId" | "callId">): string =>
  JSON.stringify([item.messageId, item.callId])

function structurallyEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  const leftKeys = Object.keys(left).sort()
  const rightKeys = Object.keys(right).sort()
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) =>
    key === rightKeys[index] && structurallyEqual((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]))
}

/**
 * Return the skill ID only when a pair has exactly one start, one finish and
 * one later receipt for its exact stored key, with matching recorded context.
 * Duplicate receipts, extra/orphan finishes, and ambiguous pairs fail closed.
 */
export function associateRecordedSkill(
  phases: readonly SkillPhase[],
  pairs: readonly SkillPair[],
  receipts: readonly SkillReceipt[],
): ReadonlyMap<string, string> {
  const phaseCounts = new Map<string, { started: number; finished: number }>()
  for (const phase of phases) {
    const key = keyOf(phase)
    const counts = phaseCounts.get(key) ?? { started: 0, finished: 0 }
    counts[phase.phase]++
    phaseCounts.set(key, counts)
  }

  const pairCounts = new Map<string, number>()
  for (const pair of pairs) {
    const key = keyOf(pair)
    pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1)
  }
  const receiptGroups = new Map<string, SkillReceipt[]>()
  for (const receipt of receipts) {
    const key = keyOf(receipt)
    const group = receiptGroups.get(key) ?? []
    group.push(receipt)
    receiptGroups.set(key, group)
  }

  const associated = new Map<string, string>()
  for (const pair of pairs) {
    const key = keyOf(pair)
    const counts = phaseCounts.get(key)
    const matched = receiptGroups.get(key) ?? []
    if ((pairCounts.get(key) ?? 0) !== 1 || counts?.started !== 1 || counts.finished !== 1 || matched.length !== 1) continue
    const receipt = matched[0]!
    if (pair.finishStatus !== "completed" || receipt.seq <= pair.finishSeq
      || receipt.skillId === null || receipt.skillId.length < 1 || receipt.skillId.length > 200
      || receipt.agent !== pair.agent || receipt.actionId !== pair.actionId || receipt.nodeId !== pair.nodeId
      || !structurallyEqual(receipt.workScope, pair.workScope)) continue
    associated.set(key, receipt.skillId)
  }
  return associated
}
