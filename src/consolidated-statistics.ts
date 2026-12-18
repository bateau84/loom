import { agentLabel } from "./record-labels.js"
import type { SkillWork } from "./retained-journal.js"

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
 * - attribution partitions (ARS-025 section 7) are a split of facts ALREADY counted. Contributor and fact deduplication, consistency
 *   and the budget run once, over every fact whatever its label, and only then is each counted fact tallied into the partition it
 *   carries. So a Session is counted in both partitions or in neither, and the partitions add up to the unsplit figures. With tracking
 *   off no label is read into the answer: one `recorded` block, never a fabricated split;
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

/**
 * The partition an ADMITTED fact is tallied in (ADR-014 section 5). `attributed` is a matched fact; `provisional` is an eligible fact
 * whose Session attribution is not established, including every legacy or unmarked one. A different fact is never supplied: it is not
 * eligible, so it has no label here and any other value is a caller defect.
 */
export type Attribution = "attributed" | "provisional"

type FactBase = { readonly id: string; readonly agent: string; readonly attribution: Attribution }
/**
 * One journal entry the owner has already admitted under the fact rule. `id` is the record's identity, unique among all facts of one
 * read. `agent` is the stored agent string; it is shown through `agentLabel`, so an unrecognized one joins the unattributed group.
 * `attribution` decides only the partition, never eligibility, membership or the budget. Every kind is a team entry and spends the
 * budget; only the first two carry a tool or load measure.
 */
export type EligibleFact = FactBase & (
  | { readonly kind: "tool-finished"; readonly tool: string; readonly status: "completed" | "error" }
  | { readonly kind: "skill-loaded"; readonly skill: string
      /**
       * The Action and task the receipt RECORDED, whether or not that Action may be shown. They key and order the groups, so distinct
       * work stays distinct, and are never a key or field of an answer. The one release (ARS-025 section 7, ruling 093fdec4): when the
       * Action's title may be shown, `node_id` is sent verbatim as `work.task`. The Action ID is never sent, and when no title may be
       * shown (`work` is null) neither ID is.
       */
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
  /**
   * The owner's once-per-instance tracking decision (ARS-025 section 1). True splits every counted figure into `attributed` and
   * `provisional`. False sends one `recorded` block and reads no label into the answer.
   */
  tracking: boolean
}>

export type ContentCheck = { included: number; not_included: number; not_checked: number }
export type SkillRollup = { skill: string; count: number; content_check: ContentCheck }
export type AgentRollup = { agent: string; count: number; content_check: ContentCheck }
/**
 * ARS-020's finest group: skill, shown agent and the work that may be shown, one per recorded Action and task. `work` is non-null only
 * when the recorded Action's title may be shown; then `work.task` is the receipt's recorded `node_id` verbatim, or null when none was
 * recorded. Two groups may show equal work (two Actions with one title and one task name, an Action that cannot be shown); they stay
 * two rows, in the order the recorded identities fixed before they were dropped from the row.
 */
export type WorkGroup = { skill: string; agent: string; work: SkillWork | null; count: number; content_check: ContentCheck }
/** The work-only rollup, one row per recorded Action and task. It is not sent on the wire. */
export type WorkRollup = { work: SkillWork | null; count: number; content_check: ContentCheck }

/**
 * One partition's finished-call and load figures. Zero is a recorded zero. Each breakdown adds up to `skill_loads`. Nothing here
 * carries a Session key, a fact identity, a recorded Action ID, or a recorded task outside a shown `work.task`, so serializing it
 * cannot release one.
 */
export type ToolCounts = { tool_calls_recorded: number; skill_tool_calls: { completed: number; error: number }; skill_loads: number
  groups: WorkGroup[]; by_skill: SkillRollup[]; by_agent: AgentRollup[]; by_work: WorkRollup[] }
/** One partition's entries by acting agent. */
export type TeamCounts = { entries: number; by_agent: { agent: string; entries: number }[] }

/**
 * Counted figures are split in exactly one of two supported ways, decided by `tracking` alone. A partition that holds no fact of a
 * counted measure is a proven recorded zero (an object of zeros), never absent and never "not counted"; `recorded` is never a
 * fabricated stand-in for an unsupported split.
 */
export type Split<T> = { attributed: T; provisional: T } | { recorded: T }

/** Not counted: neither a finished tool call nor a load receipt was counted in the whole counted scope. It is never zero. */
export type ToolFigures = { state: "not-counted" } | ({ state: "counted" } & Split<ToolCounts>)
/** Not counted: no entry was counted in the whole counted scope, which is not zero people. */
export type TeamFigures = { state: "not-counted" } | ({ state: "counted" } & Split<TeamCounts>)
export type StatisticsFigures = { tracking: boolean; tools: ToolFigures; team: TeamFigures }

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
  // A label outside the two (a different fact, an unmarked fact left unlabelled) is a caller defect, never repaired or dropped here.
  const attribution = value.attribution
  if (attribution !== "attributed" && attribution !== "provisional") return bad("attribution must be attributed or provisional")
  switch (value.kind) {
    case "tool-finished": {
      const status = value.status
      if (status !== "completed" && status !== "error") return bad("a finished tool call has status completed or error")
      return { id, agent, attribution, kind: "tool-finished", tool: text(value.tool, "tool"), status }
    }
    case "skill-loaded": {
      const action_id = nullableText(value.action_id, "action_id"), node_id = nullableText(value.node_id, "node_id")
      const action_title = nullableText(value.action_title, "action_title")
      if (action_id === null && action_title !== null) return bad("a title needs the Action it names")
      const present = value.registered_content_present
      if (present !== true && present !== false && present !== null) return bad("registered_content_present must be true, false or null")
      return { id, agent, attribution, kind: "skill-loaded", skill: text(value.skill, "skill"), action_id, node_id, action_title, registered_content_present: present }
    }
    case "other": return { id, agent, attribution, kind: "other" }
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

/** A group while it is tallied: the recorded identities are held only here and dropped once the rows are ordered. */
type PrivateIdentity = { readonly action_id: string | null; readonly node_id: string | null }
type PrivateGroup = WorkGroup & PrivateIdentity

/** ARS-020's order for recorded work: nothing shown last, then shown Action title, recorded Action (none first), recorded task (none first). */
const byWork = (a: Pick<WorkGroup, "work"> & PrivateIdentity, b: Pick<WorkGroup, "work"> & PrivateIdentity) => (a.work === null ? 1 : 0) - (b.work === null ? 1 : 0)
  || (a.work && b.work ? order(a.work.action, b.work.action) : 0) || nullFirst(a.action_id, b.action_id) || nullFirst(a.node_id, b.node_id)

const emptyCheck = (): ContentCheck => ({ included: 0, not_included: 0, not_checked: 0 })
const addCheck = (into: ContentCheck, present: boolean | null) => { into[present === true ? "included" : present === false ? "not_included" : "not_checked"] += 1 }

/** One partition's running tally. */
type Tally = { entries: number; finishedCalls: number; loads: number; skillCalls: { completed: number; error: number }
  team: Map<string, number>; groups: Map<string, PrivateGroup> }
const newTally = (): Tally => ({ entries: 0, finishedCalls: 0, loads: 0, skillCalls: { completed: 0, error: 0 }, team: new Map(), groups: new Map() })

function tally(into: Tally, fact: EligibleFact) {
  into.entries += 1
  const label = agentLabel(fact.agent)
  into.team.set(label, (into.team.get(label) ?? 0) + 1)
  if (fact.kind === "tool-finished") {
    into.finishedCalls += 1
    if (fact.tool === "skill") into.skillCalls[fact.status] += 1
  } else if (fact.kind === "skill-loaded") {
    into.loads += 1
    // The key is what was recorded, not what can be shown: an Action that cannot be shown still keeps its own groups.
    const key = JSON.stringify([fact.skill, label, fact.action_id, fact.node_id])
    // Shown work is the Action title and the recorded task; with no title to show, no work, and neither identity, is released.
    const group = into.groups.get(key) ?? { skill: fact.skill, agent: label, work: fact.action_title === null ? null : { action: fact.action_title, task: fact.node_id },
      action_id: fact.action_id, node_id: fact.node_id, count: 0, content_check: emptyCheck() }
    group.count += 1
    addCheck(group.content_check, fact.registered_content_present)
    into.groups.set(key, group)
  }
}

/**
 * The figures of already-counted Sessions. Every fact here is distinct and counted. Each fact goes to exactly one partition, so the
 * partitions add up to the unsplit figures; `state` is decided over all of them, so a partition with no fact of a counted measure is a
 * recorded zero. With tracking off the one `recorded` partition holds every fact and no label is read.
 */
function figuresOf(counted: readonly Normalized[], tracking: boolean): StatisticsFigures {
  const names = tracking ? ["attributed", "provisional"] as const : ["recorded"] as const
  const partitions = new Map<string, Tally>(names.map(name => [name, newTally()]))
  for (const { facts } of counted) for (const fact of facts.values()) tally(partitions.get(tracking ? fact.attribution : "recorded")!, fact)
  const all = [...partitions.values()]
  const entries = all.reduce((sum, part) => sum + part.entries, 0)
  const toolFacts = all.reduce((sum, part) => sum + part.finishedCalls + part.loads, 0)
  const split = <T>(make: (part: Tally) => T) => Object.fromEntries(names.map(name => [name, make(partitions.get(name)!)])) as Split<T>
  return {
    tracking,
    tools: toolFacts === 0 ? { state: "not-counted" } : { state: "counted", ...split(toolCounts) },
    team: entries === 0 ? { state: "not-counted" } : { state: "counted", ...split(teamCounts) },
  }
}

const teamCounts = (part: Tally): TeamCounts =>
  ({ entries: part.entries, by_agent: [...part.team].map(([agent, entries]) => ({ agent, entries })).sort((a, b) => order(a.agent, b.agent)) })

/**
 * One partition's counts: the finest groups and the three rollups, each a sum of the same loads. The recorded identities decide the
 * order and what is one group or rollup row; they are dropped last, so no row can release one.
 */
function toolCounts(part: Tally): ToolCounts {
  const bySkill = new Map<string, SkillRollup>(), byAgent = new Map<string, AgentRollup>(), byWorkKey = new Map<string, WorkRollup & PrivateIdentity>()
  const fold = <T extends { count: number; content_check: ContentCheck }>(map: Map<string, T>, key: string, make: () => T, group: PrivateGroup) => {
    const row = map.get(key) ?? make()
    row.count += group.count
    for (const field of ["included", "not_included", "not_checked"] as const) row.content_check[field] += group.content_check[field]
    map.set(key, row)
  }
  for (const group of part.groups.values()) {
    fold(bySkill, group.skill, () => ({ skill: group.skill, count: 0, content_check: emptyCheck() }), group)
    fold(byAgent, group.agent, () => ({ agent: group.agent, count: 0, content_check: emptyCheck() }), group)
    fold(byWorkKey, JSON.stringify([group.action_id, group.node_id]),
      () => ({ work: group.work, action_id: group.action_id, node_id: group.node_id, count: 0, content_check: emptyCheck() }), group)
  }
  const content = (check: ContentCheck): ContentCheck => ({ included: check.included, not_included: check.not_included, not_checked: check.not_checked })
  const shown = (work: SkillWork | null): SkillWork | null => work === null ? null : { action: work.action, task: work.task }
  return {
    tool_calls_recorded: part.finishedCalls, skill_tool_calls: part.skillCalls, skill_loads: part.loads,
    groups: [...part.groups.values()].sort((a, b) => order(a.skill, b.skill) || order(a.agent, b.agent) || byWork(a, b))
      .map(group => ({ skill: group.skill, agent: group.agent, work: shown(group.work), count: group.count, content_check: content(group.content_check) })),
    by_skill: [...bySkill.values()].sort((a, b) => order(a.skill, b.skill)),
    by_agent: [...byAgent.values()].sort((a, b) => order(a.agent, b.agent)),
    by_work: [...byWorkKey.values()].sort(byWork).map(row => ({ work: shown(row.work), count: row.count, content_check: content(row.content_check) })),
  }
}

/**
 * Consolidates the selected Session and its supplied descendants. Throws a TypeError for a request that breaks the input contract (a
 * malformed budget, tracking flag, identity, attribution or fact): that is a caller defect, not an answer. A request that is
 * well-formed but cannot be counted returns `selected-only` (the descendants cannot be combined) or `unavailable` (the selected
 * Session cannot be counted either), with no reason, no count of anything left out and no descendant figure.
 *
 * The order of work is the contract: every Session and fact is normalized, deduplicated and checked for one consistent read, and the
 * budget picks WHOLE Sessions, once, over all facts whatever their label. Only then are the counted facts split into partitions.
 */
export function consolidateStatistics(request: StatisticsRequest): ConsolidatedStatistics {
  if (!Number.isSafeInteger(request.budget) || request.budget < 0) bad("the budget must be a non-negative safe integer")
  if (typeof request.tracking !== "boolean") bad("tracking must be true or false")
  const tracking = request.tracking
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
  const ownFigures = figuresOf([own], tracking)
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
  return { status: "subtotal", counted_sessions: counted.length, omission: omission ? "established" : "not-established", figures: figuresOf(counted, tracking) }
}

/** One partition of the wire's tool and load counts (ARS-025 section 7): the finest groups as `by_work`, without recorded identities. */
export type ActivityToolCounts = { tool_calls_recorded: number; skill_tool_calls: { completed: number; error: number }; skill_loads: number
  by_skill: SkillRollup[]; by_agent: AgentRollup[]
  by_work: WorkGroup[] }

/**
 * The statistics body ARS-025 section 7 puts on the wire, without `session` (the owner issues that handle). Every object is rebuilt
 * field by field in the wire's key order, so nothing else can reach it: no Session key, fact, recorded Action or task identity,
 * `counted_sessions`, `omission`, limit or reason.
 * - `by_work` is the component's finest `groups`, one row per group, in the component's order. Two groups that show the same work stay
 *   two rows. The component's own work-only rollup is not sent.
 * - `work` is null, with no identity at all, unless the recorded Action's title may be shown; then `work.task` is the recorded task
 *   verbatim or null. The recorded Action ID is never sent and no task title or other node field exists here (ARS-025 section 7).
 * - `by_skill`, `by_agent` and the team's `by_agent` keep the component's order; nothing is re-sorted here.
 */
export type RecordedActivity = {
  scope: "inclusive" | "own"
  tracking: boolean
  tools: { state: "not-counted" } | ({ state: "counted" } & Split<ActivityToolCounts>)
  team: TeamFigures
}

const content = (check: ContentCheck): ContentCheck => ({ included: check.included, not_included: check.not_included, not_checked: check.not_checked })
const activityTools = (counts: ToolCounts): ActivityToolCounts => ({
  tool_calls_recorded: counts.tool_calls_recorded,
  skill_tool_calls: { completed: counts.skill_tool_calls.completed, error: counts.skill_tool_calls.error },
  skill_loads: counts.skill_loads,
  by_skill: counts.by_skill.map(row => ({ skill: row.skill, count: row.count, content_check: content(row.content_check) })),
  by_agent: counts.by_agent.map(row => ({ agent: row.agent, count: row.count, content_check: content(row.content_check) })),
  by_work: counts.groups.map(group => ({ skill: group.skill, agent: group.agent, work: group.work === null ? null : { action: group.work.action, task: group.work.task },
    count: group.count, content_check: content(group.content_check) })),
})
const activityTeam = (counts: TeamCounts): TeamCounts => ({ entries: counts.entries, by_agent: counts.by_agent.map(row => ({ agent: row.agent, entries: row.entries })) })
/** Maps each partition of one counted figure, keeping the split exactly as the component decided it. */
const partitions = <T, U>(figure: { state: "counted" } & Split<T>, map: (part: T) => U) =>
  "recorded" in figure ? { state: "counted" as const, recorded: map(figure.recorded) }
    : { state: "counted" as const, attributed: map(figure.attributed), provisional: map(figure.provisional) }

/** `null` is the unavailable answer: the caller sends its one unavailable body and nothing else. */
export function recordedActivity(result: ConsolidatedStatistics): RecordedActivity | null {
  if (result.status === "unavailable") return null
  const { tracking, tools, team } = result.figures
  return {
    scope: result.status === "subtotal" ? "inclusive" : "own",
    tracking,
    tools: tools.state === "not-counted" ? { state: "not-counted" } : partitions(tools, activityTools),
    team: team.state === "not-counted" ? { state: "not-counted" } : partitions(team, activityTeam),
  }
}
