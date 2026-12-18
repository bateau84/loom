import { agentLabel } from "./record-labels.js"
import type { SkillGroup } from "./retained-journal.js"

/**
 * The consolidated tally of BR-012 / ADR-013 rule 7 ("Tally"): one pure calculation over eligible facts the caller supplies.
 *
 * It decides nothing about WHICH Sessions or facts are eligible. Identity, family selection and walk, raw-row bounds (2,000 and 20,000),
 * eligibility and its final snapshot, storage and handles all belong to the caller. What this module owns is what the numbers mean:
 * - the selected Session and its descendants are combined as facts, never as nested totals, each Session and each fact once;
 * - the four measures (loads, finished tool calls, skill calls completed, skill calls in error), the team (every entry by acting
 *   agent) and the load breakdowns use ARS-020's rules: a finished skill call is not a load, work is keyed by the RECORDED Action and
 *   task, so equal titles never merge, and not counted is never zero;
 * - one budget of eligible entries covers team, tools and loads. A Session is counted whole or not at all, in the order supplied; the
 *   first one that does not fit, and every later one, is left out, and ONLY an entry beyond the budget is evidence of an omission;
 * - a supported answer is always a subtotal of the counted Sessions (U2); this module never says "complete".
 *
 * The caller supplies the descendants in the order they are to be counted (the walk's level order), and may supply no more than the
 * entries needed to see one past the budget: a Session that does not fit is excluded the same way whatever follows it.
 *
 * Not decided here, and flagged for the walk: ADR-013 rule 7 and K9 make a SECOND ARRIVAL at a Session unavailable, while BR-012 says
 * to count it once. Only the walk sees arrivals, so it applies K9 before supplying; a Session supplied twice here is counted once,
 * provided both supplies carry the identical eligible facts.
 */

declare const qualifiedSession: unique symbol
/**
 * A Session identity qualified by its caller (BR-013, ADR-014), never a bare native ID. This module only compares two keys for
 * equality: it derives, normalizes and infers nothing, so the same native ID in two generations is two Sessions, and a key that was
 * not qualified by the caller must not be passed. The brand is a compile-time guard, not validation.
 */
export type QualifiedSession = string & { readonly [qualifiedSession]: true }

type FactBase = { readonly id: string; readonly agent: string }
/**
 * One journal entry the owner has already admitted under the fact rule. `id` is the record's identity, unique among all facts of one
 * read. `agent` is the stored agent string; it is shown through `agentLabel`, so an unrecognized one joins the unattributed group.
 * Every kind is a team entry and spends the budget; only the first two carry a tool or load measure.
 */
export type EligibleFact = FactBase & (
  | { readonly kind: "tool-finished"; readonly tool: string; readonly status: "completed" | "error" }
  | { readonly kind: "skill-loaded"; readonly skill: string
      /** The Action and task the receipt RECORDED, whether or not that Action may be shown. */
      readonly action_id: string | null; readonly node_id: string | null
      /** The Action's shown title, null when it may not be shown. It must be null when `action_id` is. */
      readonly action_title: string | null
      /** The recorded content flag: true included, false not included, null not checked. Never inferred. */
      readonly registered_content_present: boolean | null }
  | { readonly kind: "other" })

export type Contributor = { readonly session: QualifiedSession; readonly facts: readonly EligibleFact[] }

export type StatisticsRequest = Readonly<{
  selected: Contributor
  /** `unavailable` when the caller's read cannot support a combined answer; then nothing of any descendant is released. */
  descendants:
    | { readonly status: "supplied"; readonly contributors: readonly Contributor[]
        /** The caller's own evidence that an eligible descendant was left unread (N_max). Never inferred here. */
        readonly more_eligible_unread: boolean }
    | { readonly status: "unavailable" }
  /** B: the most eligible entries counted, over all Sessions together. */
  budget: number
}>

type ContentCheck = SkillGroup["content_check"]
export type SkillRollup = { skill: string; count: number; content_check: ContentCheck }
export type AgentRollup = { agent: string; count: number; content_check: ContentCheck }
export type WorkRollup = Pick<SkillGroup, "work" | "action_id" | "node_id" | "count" | "content_check">

/** Not counted: neither a finished tool call nor a load receipt was counted. It is never zero. */
export type ToolFigures =
  | { state: "not-counted" }
  | { state: "counted"; tool_calls_recorded: number; skill_tool_calls: { completed: number; error: number }
      /** Zero is a recorded zero: finished calls were counted and no receipt. */
      skill_loads: number
      /** ARS-020's finest groups (skill, shown agent, recorded work). Each rollup below adds up to `skill_loads`. */
      groups: SkillGroup[]; by_skill: SkillRollup[]; by_agent: AgentRollup[]; by_work: WorkRollup[] }
/** Not counted: no entry was counted, which is not zero people. */
export type TeamFigures = { state: "not-counted" } | { state: "counted"; entries: number; by_agent: { agent: string; entries: number }[] }
export type StatisticsFigures = { tools: ToolFigures; team: TeamFigures }

export type ConsolidatedStatistics =
  /** The recorded subtotal of the `counted_sessions` actually counted (the selected Session included), never a family total. */
  | { status: "subtotal"; counted_sessions: number; omission: "established" | "not-established"; figures: StatisticsFigures }
  /** The combined answer is unavailable. These are the selected Session's own figures, descendant coverage unknown. */
  | { status: "selected-only"; figures: StatisticsFigures }
  | { status: "unavailable" }

type Normalized = { readonly key: string; readonly facts: ReadonlyMap<string, EligibleFact>; readonly signature: string; readonly consistent: boolean }

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)
const bad = (what: string): never => { throw new TypeError(`Consolidated statistics: ${what}`) }
const text = (value: unknown, field: string): string => typeof value === "string" ? value : bad(`${field} must be text`)
const nonEmpty = (value: unknown, field: string): string => typeof value === "string" && value !== "" ? value : bad(`${field} must be non-empty text`)
const nullableText = (value: unknown, field: string): string | null => value === null ? null : text(value, field)

/** Reads exactly the contract's fields, so nothing else on a fact (a prompt, a result) can reach an answer. */
function normalizeFact(value: unknown): EligibleFact {
  if (!isRecord(value)) return bad("a fact must be an object")
  const id = nonEmpty(value.id, "fact id"), agent = text(value.agent, "agent")
  switch (value.kind) {
    case "tool-finished": {
      const status = value.status
      if (status !== "completed" && status !== "error") return bad("a finished tool call has status completed or error")
      return { id, agent, kind: "tool-finished", tool: text(value.tool, "tool"), status }
    }
    case "skill-loaded": {
      const action_id = nullableText(value.action_id, "action_id"), node_id = nullableText(value.node_id, "node_id")
      const action_title = nullableText(value.action_title, "action_title")
      if (action_id === null && action_title !== null) return bad("a title needs the Action it names")
      const present = value.registered_content_present
      if (present !== true && present !== false && present !== null) return bad("registered_content_present must be true, false or null")
      return { id, agent, kind: "skill-loaded", skill: text(value.skill, "skill"), action_id, node_id, action_title, registered_content_present: present }
    }
    case "other": return { id, agent, kind: "other" }
    default: return bad("a fact has an unknown kind")
  }
}

function normalizeContributor(value: unknown): Normalized {
  if (!isRecord(value)) return bad("a contributor must be an object")
  const key = nonEmpty(value.session, "session identity")
  if (!Array.isArray(value.facts)) return bad("facts must be a list")
  const facts = new Map<string, EligibleFact>(), signatures = new Map<string, string>()
  let consistent = true
  for (const raw of value.facts as unknown[]) {
    const fact = normalizeFact(raw), signature = JSON.stringify(fact)
    const before = signatures.get(fact.id)
    // The same fact again is the same fact; a different fact under one identity means the supply is not one consistent read.
    if (before === undefined) { facts.set(fact.id, fact); signatures.set(fact.id, signature) } else if (before !== signature) consistent = false
  }
  return { key, facts, signature: JSON.stringify([...signatures.values()].sort()), consistent }
}

/**
 * Every Session once, in first-supplied order, or undefined when the supply cannot be one consistent read: a Session repeated with other
 * facts, one fact under two Sessions, or one Action under two titles. Nothing is repaired by choosing a side.
 */
function assemble(list: readonly Normalized[]): Normalized[] | undefined {
  const sessions = new Map<string, Normalized>(), owners = new Set<string>(), titles = new Map<string, string | null>()
  const unique: Normalized[] = []
  for (const contributor of list) {
    if (!contributor.consistent) return undefined
    const seen = sessions.get(contributor.key)
    if (seen) { if (seen.signature !== contributor.signature) return undefined; continue }
    sessions.set(contributor.key, contributor)
    unique.push(contributor)
    for (const fact of contributor.facts.values()) {
      if (owners.has(fact.id)) return undefined
      owners.add(fact.id)
      if (fact.kind === "skill-loaded" && fact.action_id !== null) {
        if (titles.has(fact.action_id) && titles.get(fact.action_id) !== fact.action_title) return undefined
        titles.set(fact.action_id, fact.action_title)
      }
    }
  }
  return unique
}

const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const nullFirst = (a: string | null, b: string | null) => a === null || b === null ? (a === null ? 0 : 1) - (b === null ? 0 : 1) : order(a, b)
/** ARS-020's order for recorded work: nothing shown last, then shown Action title, recorded Action (none first), recorded task (none first). */
const byWork = (a: WorkRollup, b: WorkRollup) => (a.work === null ? 1 : 0) - (b.work === null ? 1 : 0)
  || (a.work && b.work ? order(a.work.action, b.work.action) : 0) || nullFirst(a.action_id, b.action_id) || nullFirst(a.node_id, b.node_id)

const emptyCheck = (): ContentCheck => ({ included: 0, not_included: 0, not_checked: 0 })
const addCheck = (into: ContentCheck, present: boolean | null) => { into[present === true ? "included" : present === false ? "not_included" : "not_checked"] += 1 }

/** The figures of already-counted Sessions. Every fact here is distinct and counted. */
function figuresOf(counted: readonly Normalized[]): StatisticsFigures {
  const team = new Map<string, number>(), groups = new Map<string, SkillGroup>()
  let entries = 0, finishedCalls = 0, loads = 0
  const skillCalls = { completed: 0, error: 0 }
  for (const { facts } of counted) for (const fact of facts.values()) {
    entries += 1
    const label = agentLabel(fact.agent)
    team.set(label, (team.get(label) ?? 0) + 1)
    if (fact.kind === "tool-finished") {
      finishedCalls += 1
      if (fact.tool === "skill") skillCalls[fact.status] += 1
    } else if (fact.kind === "skill-loaded") {
      loads += 1
      // The key is what was recorded, not what can be shown: an Action that cannot be shown still keeps its own groups.
      const key = JSON.stringify([fact.skill, label, fact.action_id, fact.node_id])
      const group = groups.get(key) ?? { skill: fact.skill, agent: label, work: fact.action_title === null ? null : { action: fact.action_title, task: fact.node_id },
        action_id: fact.action_id, node_id: fact.node_id, count: 0, content_check: emptyCheck() }
      group.count += 1
      addCheck(group.content_check, fact.registered_content_present)
      groups.set(key, group)
    }
  }
  return {
    team: entries === 0 ? { state: "not-counted" }
      : { state: "counted", entries, by_agent: [...team].map(([agent, n]) => ({ agent, entries: n })).sort((a, b) => order(a.agent, b.agent)) },
    tools: finishedCalls === 0 && loads === 0 ? { state: "not-counted" } : { state: "counted", tool_calls_recorded: finishedCalls, skill_tool_calls: skillCalls, skill_loads: loads, ...rollups(groups) },
  }
}

/** The finest groups and the three rollups, each a sum of the same loads. */
function rollups(groups: ReadonlyMap<string, SkillGroup>) {
  const bySkill = new Map<string, SkillRollup>(), byAgent = new Map<string, AgentRollup>(), byWorkKey = new Map<string, WorkRollup>()
  const fold = <T extends { count: number; content_check: ContentCheck }>(map: Map<string, T>, key: string, make: () => T, group: SkillGroup) => {
    const row = map.get(key) ?? make()
    row.count += group.count
    for (const field of ["included", "not_included", "not_checked"] as const) row.content_check[field] += group.content_check[field]
    map.set(key, row)
  }
  for (const group of groups.values()) {
    fold(bySkill, group.skill, () => ({ skill: group.skill, count: 0, content_check: emptyCheck() }), group)
    fold(byAgent, group.agent, () => ({ agent: group.agent, count: 0, content_check: emptyCheck() }), group)
    fold(byWorkKey, JSON.stringify([group.action_id, group.node_id]),
      () => ({ work: group.work, action_id: group.action_id, node_id: group.node_id, count: 0, content_check: emptyCheck() }), group)
  }
  return {
    groups: [...groups.values()].sort((a, b) => order(a.skill, b.skill) || order(a.agent, b.agent) || byWork(a, b)),
    by_skill: [...bySkill.values()].sort((a, b) => order(a.skill, b.skill)),
    by_agent: [...byAgent.values()].sort((a, b) => order(a.agent, b.agent)),
    by_work: [...byWorkKey.values()].sort(byWork),
  }
}

/**
 * Consolidates the selected Session and its supplied descendants. Throws a TypeError for a request that breaks the input contract (a
 * malformed budget, identity or fact): that is a caller defect, not an answer. A request that is well-formed but cannot be counted
 * returns `selected-only` (the descendants cannot be combined) or `unavailable` (the selected Session cannot be counted either), with
 * no reason, no count of anything left out and no descendant figure.
 */
export function consolidateStatistics(request: StatisticsRequest): ConsolidatedStatistics {
  if (!Number.isSafeInteger(request.budget) || request.budget < 0) bad("the budget must be a non-negative safe integer")
  const selected = normalizeContributor(request.selected)
  const supply = request.descendants
  let descendants: Normalized[] | undefined, unread = false
  if (supply.status === "supplied") {
    if (typeof supply.more_eligible_unread !== "boolean") bad("more_eligible_unread must be true or false")
    if (!Array.isArray(supply.contributors)) bad("descendants must be a list")
    descendants = supply.contributors.map(normalizeContributor)
    unread = supply.more_eligible_unread
  } else if (supply.status !== "unavailable") bad("the descendant supply has an unknown status")

  // The selected Session alone: it is counted, or nothing is released.
  const own = assemble([selected])?.[0]
  if (!own || own.facts.size > request.budget) return { status: "unavailable" }
  const ownFigures = figuresOf([own])
  if (!descendants) return { status: "selected-only", figures: ownFigures }
  const family = assemble([selected, ...descendants])
  // Never turn an inconsistent combined read into a subtotal by dropping a contributor.
  if (!family) return { status: "selected-only", figures: ownFigures }

  const counted = [own]
  let remaining = request.budget - own.facts.size, omission = unread
  for (const contributor of family.slice(1)) {
    // An entry beyond the budget exists exactly when this Session does not fit; exactly filled, with nothing left, is no omission.
    if (contributor.facts.size > remaining) { omission = true; break }
    remaining -= contributor.facts.size
    counted.push(contributor)
  }
  return { status: "subtotal", counted_sessions: counted.length, omission: omission ? "established" : "not-established", figures: figuresOf(counted) }
}
