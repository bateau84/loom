// This graph calculation is not qualification or authorization. Its input must
// contain all supported, eligible acts for one exact portion and only succession
// edges independently established as valid for that same portion.
type FrontierAct = Readonly<{
  id: string
  disposition: "accept" | "dismiss" | "supersede"
  predecessors: readonly string[]
}>

export function resolveControlledFrontier<T extends FrontierAct>(acts: readonly T[]):
  | { state: "resolved"; act: T }
  | { state: "uncovered" }
  | { state: "unknown" } {
  const byId = new Map<string, T>()
  for (const act of acts) {
    if (!act.id.trim() || byId.has(act.id)) return { state: "unknown" }
    byId.set(act.id, act)
  }
  if (acts.length === 0) return { state: "uncovered" }

  const superseded = new Set<string>()
  const visited = new Set<string>()
  const visiting = new Set<string>()
  function visit(act: T): boolean {
    if (visiting.has(act.id)) return false
    if (visited.has(act.id)) return true
    visiting.add(act.id)
    for (const predecessor of act.predecessors) {
      const previous = byId.get(predecessor)
      if (!previous || !visit(previous)) return false
      superseded.add(predecessor)
    }
    visiting.delete(act.id)
    visited.add(act.id)
    return true
  }
  for (const act of acts) if (!visit(act)) return { state: "unknown" }
  const current = acts.filter(act => !superseded.has(act.id))
  return current.length === 1 ? { state: "resolved", act: current[0]! } : { state: "unknown" }
}
