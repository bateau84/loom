import { randomUUID } from "node:crypto"
import { canonical, digest, ProcessingBudget, ProcessingLimitError } from "./model.js"
import type { SQL, Store } from "./store.js"
import { withOwnerSnapshots, withOwnerWrite } from "./semantic-reader.js"
import { EvaluationStore, type EvaluationBatch, type EvaluationMember, type EvaluationReport, type EvaluationSourceRef } from "./evaluation-store.js"
import { LearningSources, EMPTY_LEARNING_FRONTIER, type LearningFrontier, type LearningSource } from "./learning-sources.js"
import { EvaluationSubjects, evaluationFrontier, evaluationParticipation, type EvaluationParticipation, type EvaluationSubject, type EvaluationTarget } from "./evaluation-subject.js"
import { EngineeringDispatches, EMPTY_DISPATCH_CURSOR, engineeringDispatchCursor, type EngineeringDispatchCursor } from "./engineering-dispatch.js"

const METHOD = "descriptive-source-analysis/v2"
const INSTRUCTIONS = "Project existing authorized ledger, authored objective links and immutable review sources into observations, not native execution attestations. Keep correction relations and historical reviewed membership distinct; a partial re-review does not clear unreviewed work. Preserve authored versus observed outcomes, source order and scope. Preserve capture-gap flags, missing continuity and bounded attribution separately from processing completeness; count unique source records, never independent gap incidents or complete native history. Deduplicate evidence, not originating goals. Tool completion is not correctness. Skills observed before or after outcomes do not establish causal effect. No model, mutation, experiment or paid dispatch. Missing original sources invalidate dependent reports. Overall completion means all frozen members were processed, never objective success."
export const DESCRIPTIVE_METHOD = { id: METHOD, instruction_sha256: digest(INSTRUCTIONS) }
export const EVALUATOR_BLOCK = Object.freeze({ state: "blocked", reasons: ["native-provenance-unqualified", "protected-recipient-transfer-unqualified", "included-usage-route-unqualified"] })
const QUALIFICATIONS = ["descriptive-not-genuine-evaluator", "native-execution-binding-unknown", "source-occurrence-not-inferred-from-ingestion", "originating-request-independence-unknown", "metadata-is-not-original-tool-content"]
type ObservationCoverage = {
  capture_gap: boolean | null; attribution: string | null; attribution_excerpted: boolean;
  finish_pairing: "paired" | "unestablished" | "not-applicable";
}
type Observation = { source: EvaluationSourceRef; category: string; recorded_at: string | null; order: number; evidence: "observed-metadata" | "authored"; detail: string; work_scope: unknown; coverage?: ObservationCoverage; objective_context?: Record<string, unknown>; review_context?: Record<string, unknown> }
type MemberBody = { method: string; scope: "provisional-session-fragment"; observations: Observation[] }
export type AutomaticResult = { state: "empty" | "complete" | "pending" | "busy"; batch_id?: string; replayed?: boolean; retry_at?: number }
/** Retained/frozen dependencies remain permission inputs after their dispatch
 * leaves the current processing page. Metadata enumeration never grants access. */
export type AutomaticAuthorization = (participation?: EvaluationParticipation, sources?: readonly EvaluationSourceRef[]) => Promise<void>
const mapping = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}

function observationCoverage(data: Record<string, unknown>): ObservationCoverage {
  const attribution = typeof data.attribution === "string" ? data.attribution : null
  return {
    capture_gap: typeof data.capture_gap === "boolean" ? data.capture_gap : null,
    attribution: attribution === null ? null : attribution.slice(0, 200),
    attribution_excerpted: attribution !== null && attribution.length > 200,
    finish_pairing: data.phase !== "finished" ? "not-applicable"
      : attribution === "captured-at-start" ? "paired" : "unestablished",
  }
}

function project(source: LearningSource): Observation {
  const record = source.value, data = mapping(record.data), observed = record.kind === "observation"
  if (source.ref.kind === "objective" || source.ref.kind === "objective-link") {
    const header = source.ref.kind === "objective"
    return { source: source.ref, category: header ? "authored-objective" : "objective-" + record.phase + (record.assessment ? "-" + record.assessment : ""),
      recorded_at: typeof record.recorded_at === "string" ? record.recorded_at : String(record.created_at), order: source.sequence,
      evidence: "authored", detail: "An authored relationship, not certified goal independence, native execution or verified correctness.", work_scope: null,
      objective_context: header ? { objective_id: record.id, label: record.label, unit_key: record.unit_key, originating_source_key: record.source_key }
        : { objective_id: record.objective_id, phase: record.phase, assessment: record.assessment, related_sequence: record.related_sequence,
          source_type: record.source_type, source_id: record.source_id, source_session_id: record.source_session_id, source_at_ms: record.source_at_ms,
          confidence: record.confidence, gap_reason: record.gap_reason,
          original_content: record.source_type === "ledger-record" && record.source_session_id === source.ref.session_id ? "required-original-ledger" : "not-inspected" } }
  }
  if (source.ref.kind === "review-request" || source.ref.kind === "review-relationship") {
    const header = source.ref.kind === "review-request", request = mapping(record.request)
    return { source: source.ref, category: header ? "review-request" : record.declared_verdict ? "review-declared-" + record.declared_verdict : "review-" + record.relationship,
      recorded_at: null, order: source.sequence, evidence: "authored", work_scope: null,
      detail: "Frozen requested scope and qualified associations; a partial re-review never clears unreviewed work or establishes an exact native execution.",
      review_context: header ? { request_id: request.request_id, member_count: (request.members as unknown[]).length,
        frozen_work: record.frozen_work_membership, original_mandate_source: source.ref, rechecks: request.rechecks, native_execution: "unknown", protected_delivery: "withheld" }
        : { request_id: record.request_id, member_ids: record.member_ids, relationship: record.relationship, declared_verdict: record.declared_verdict ?? null,
          verdict_scope: record.verdict_scope ?? null, supersedes: record.supersedes ?? null, relationship_attribution: record.relationship_attribution,
          source_producer: record.source_producer, native_execution: "unknown" } }
  }
  let category = "authored-record", detail = "Authored record; read the original before interpreting its content."
  if (observed) {
    category = "observed-metadata"; detail = "Bounded host observation; neither original content nor exact native review attribution."
    if (data.phase === "finished" && data.status === "error") { category = "tool-error"; detail = "The observed tool returned an error; this alone does not establish objective failure." }
    if (data.phase === "finished" && data.status === "completed") { category = "tool-completed"; detail = "The observed tool returned successfully; this is not proof of a correct result." }
    if (["skill-load-result", "companion-load-result", "agent-context-snapshot"].includes(String(data.phase))) {
      category = "practice-observation"; detail = "Instruction or skill observation; provider exposure, application and causal effect remain unknown."
    }
  } else if (record.kind === "completion") { category = "reported-completion"; detail = "The producer reported completion; independent verification is not established by this record." }
  else if (record.kind === "reopen" || record.kind === "concern") { category = "reported-concern"; detail = "An authored concern or reopening qualifies an earlier completion claim; its original scope must be checked." }
  return { source: source.ref, category, recorded_at: typeof record.created_at === "string" ? record.created_at : null,
    order: source.sequence, evidence: observed ? "observed-metadata" : "authored", detail,
    work_scope: data.work_scope ?? null, ...(observed ? { coverage: observationCoverage(data) } : {}) }
}

export const INCREMENTAL_METHOD = { id: "incremental-source-analysis/v1", instruction_sha256: digest(
  "Process bounded new eligible original sources through an established exact subject. Preserve independent owner frontiers, explicit method checkpoints, earlier concerns and exact unmatched starts. Learning-purpose sources and their causal descendants are excluded. Completed processing or idle is not completion or correctness. Exact later classification may withdraw learning activity, never erase original reports or skip unavailable engineering evidence. No model or original-conversation injection.") }
export const INCREMENTAL_SCOPE = "incremental-session-evidence/" + digest(INCREMENTAL_METHOD)
export const INCREMENTAL_RETAINED_LIMIT = 4000
const INCREMENTAL_QUALIFICATIONS = [...QUALIFICATIONS, "idle-is-not-completion", "source-frontiers-are-independent",
  "earlier-reports-remain-immutable", "retained-concerns-are-not-independent-objectives", "unsupported-native-history-is-not-crawled"]
export type IncrementOrigin = { batch_id: string; member_key: string; source_index: number }
export type RetainedObservation = { source: EvaluationSourceRef; category: string; detail: string; recorded_at: string | null; origin: IncrementOrigin }
export type IncrementRetained = { concerns: RetainedObservation[]; unfinished: RetainedObservation[] }
type IncrementObservation = Observation & { origin: IncrementOrigin; phase: string | null; paired_start_id: string | null }
export type IncrementReportBody = {
  format: "loom-incremental-learning-report/v1"; method: string; subject: { subject_id: string; sha256: string }; target: EvaluationTarget;
  previous: { batch_id: string; report_id: string; sha256: string } | null; from: LearningFrontier; through: LearningFrontier; observed: LearningFrontier;
  namespace_through?: LearningFrontier;
  participation?: EvaluationParticipation;
  participant_from?: ParticipantCursor[]; participant_through?: ParticipantCursor[];
  participant_private_reviews_excluded?: number;
  new_sources: number; excluded_sources: number; examined_sources: number; withdrawn_learning_sources: EvaluationSourceRef[];
  earlier_context_sources: number; observations: Record<string, number>; retained: IncrementRetained;
  processing_complete: true; objective_success: "not-assessed"; interpretation: string; qualifications: string[];
}
export type ParticipantCursor = { dispatch_id: string; through: LearningFrontier; owner: number }
export function participantCursors(value: unknown): ParticipantCursor[] {
  if (!Array.isArray(value) || value.length > 64) throw new Error("Invalid engineering participant cursors")
  const rows = value.map(raw => {
    const item = mapping(raw)
    if (Object.keys(item).sort().join() !== "dispatch_id,owner,through" || typeof item.dispatch_id !== "string"
      || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/.test(item.dispatch_id)) throw new Error("Invalid engineering participant cursor")
    return { dispatch_id: item.dispatch_id, through: evaluationFrontier(item.through), owner: incrementInteger(item.owner, 0, 4, "participant owner cursor") }
  })
  if (new Set(rows.map(row => row.dispatch_id)).size !== rows.length) throw new Error("Duplicate engineering participant cursor")
  return rows
}
function cursorBoundary(boundary: Record<string, number | string> | undefined, key: string): ParticipantCursor[] {
  return boundary?.[key] === undefined ? [] : participantCursors(JSON.parse(String(boundary[key])))
}
function dispatchBoundary(boundary: Record<string, number | string> | undefined, key: string): EngineeringDispatchCursor {
  return boundary?.[key] === undefined ? { ...EMPTY_DISPATCH_CURSOR } : engineeringDispatchCursor(JSON.parse(String(boundary[key])))
}
function participantNamespace(subject: EvaluationSubject): LearningFrontier {
  const namespace = { ...(subject.namespace_frontier ?? subject.through) }
  for (const participant of subject.participation?.participants ?? [])
    for (const key of Object.keys(namespace) as Array<keyof LearningFrontier>) namespace[key] = Math.max(namespace[key], participant.through[key])
  return namespace
}
function checkedParticipantCursors(participation: EvaluationParticipation | undefined, prior: ParticipantCursor[]): ParticipantCursor[] {
  const participants = participation?.participants ?? []
  if (prior.some(cursor => !participants.some(item => item.dispatch_id === cursor.dispatch_id)))
    throw new Error("Committed engineering participant is no longer established")
  return participants.map(item => {
    const cursor = prior.find(row => row.dispatch_id === item.dispatch_id) ?? { dispatch_id: item.dispatch_id, through: { ...item.after }, owner: 0 }
    if ((Object.keys(item.after) as Array<keyof LearningFrontier>).some(key => cursor.through[key] < item.after[key] || cursor.through[key] > item.through[key]))
      throw new Error("Engineering participant cursor exceeds its exact dispatch interval")
    return cursor
  })
}
export function processedParticipation(subject: EvaluationSubject, cursors: ParticipantCursor[]): EvaluationParticipation | undefined {
  if (!subject.participation) {
    if (cursors.length) throw new Error("Engineering participant cursor has no subject")
    return undefined
  }
  const checked = checkedParticipantCursors(subject.participation, cursors)
  return { ...subject.participation, participants: subject.participation.participants.map(item => ({ ...item,
    through: checked.find(cursor => cursor.dispatch_id === item.dispatch_id)!.through })) }
}
function incrementInteger(value: unknown, min: number, max: number, name: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) throw new Error("Invalid incremental " + name)
  return value as number
}
const sameFrontier = (a: LearningFrontier, b: LearningFrontier) => canonical(a) === canonical(b)
const encodeFrontier = (prefix: string, frontier: LearningFrontier) => Object.fromEntries(Object.entries(frontier).map(([key, value]) => [prefix + "_" + key, value]))
function frontierFromBoundary(boundary: Record<string, number | string>, prefix: string): LearningFrontier {
  return evaluationFrontier(Object.fromEntries(Object.keys(EMPTY_LEARNING_FRONTIER).map(key => [key, boundary[prefix + "_" + key]])))
}
function parseIncrementBody(value: unknown): IncrementReportBody {
  const body = mapping(value), retained = mapping(body.retained)
  if (body.format !== "loom-incremental-learning-report/v1" || body.method !== INCREMENTAL_METHOD.id
    || !Array.isArray(retained.concerns) || !Array.isArray(retained.unfinished)
    || retained.concerns.length + retained.unfinished.length > INCREMENTAL_RETAINED_LIMIT)
    throw new Error("Incremental report body unavailable")
  evaluationFrontier(body.from); evaluationFrontier(body.through); evaluationFrontier(body.observed)
  if (body.namespace_through !== undefined) evaluationFrontier(body.namespace_through)
  if (body.participation !== undefined) evaluationParticipation(body.participation)
  if (body.participant_from !== undefined) participantCursors(body.participant_from)
  if (body.participant_through !== undefined) participantCursors(body.participant_through)
  return value as IncrementReportBody
}
function incrementObservation(source: LearningSource, origin: IncrementOrigin): IncrementObservation {
  const observation = project(source), data = mapping(source.value.data), phase = typeof data.phase === "string" ? data.phase : null
  if (source.value.kind === "qa" && (data.verdict === "pass" || data.verdict === "fail")) observation.category = "reported-verification-" + data.verdict
  const statement = [data.statement, data.summary, data.reason].find(value => typeof value === "string" && value.trim())
  if (typeof statement === "string") observation.detail = "Authored record: " + statement.slice(0, 1000)
  return { ...observation, origin, phase,
    paired_start_id: phase === "finished" && data.attribution === "captured-at-start" && typeof data.start_id === "string" ? data.start_id : null }
}
const isConcern = (category: string) => ["tool-error", "reported-concern", "reported-verification-fail", "review-declared-fail", "objective-verification-fail", "objective-outcome-fail"].includes(category)
function retainedView(item: RetainedObservation) {
  return { ...item, inspect: { operation: "learning-source", batch_id: item.origin.batch_id, member_key: item.origin.member_key, source_index: item.origin.source_index } }
}
function incrementSummary(body: IncrementReportBody, batchID: string) {
  return { ...body, retained: {
    concerns: body.retained.concerns.slice(0, 8).map(retainedView), unfinished: body.retained.unfinished.slice(0, 8).map(retainedView),
    concern_count: body.retained.concerns.length, unfinished_count: body.retained.unfinished.length,
    concerns_next: body.retained.concerns.length > 8 ? { operation: "learning-report", batch_id: batchID, section: "concerns", after: 8 } : null,
    unfinished_next: body.retained.unfinished.length > 8 ? { operation: "learning-report", batch_id: batchID, section: "unfinished", after: 8 } : null,
  }, previous: body.previous ? { ...body.previous, inspect: { operation: "learning-report", batch_id: body.previous.batch_id } } : null }
}
function boundedIncrementRead<T>(value: T): T {
  // Reserve HTML escaping/navigation space rather than measuring raw JSON alone.
  canonical(value, new ProcessingBudget(60000, 10000))
  return value
}

/** Optional deterministic preparation. This class cannot dispatch Evaluator or grant source access. */
export class AutomaticLearning {
  readonly sources: LearningSources
  readonly history: EvaluationStore
  readonly subjects: EvaluationSubjects
  readonly dispatches: EngineeringDispatches
  private readonly worker = randomUUID()
  constructor(private readonly db: SQL, store: Store, private readonly actionDB: SQL) {
    this.sources = new LearningSources(store, actionDB, db)
    this.dispatches = new EngineeringDispatches(db, this.sources)
    this.sources.bindDispatches(this.dispatches)
    this.subjects = new EvaluationSubjects(db, this.sources)
    this.history = new EvaluationStore(db, (ref, namespace) => this.sources.resolve(ref, namespace) !== null, Date.now, actionDB)
  }

  private analyze(member: EvaluationMember): MemberBody {
    const observations = member.source_refs.map(ref => {
      const source = this.sources.resolve(ref, this.sources.namespace)
      if (!source) throw new Error("Original learning source unavailable")
      return project(source)
    })
    return { method: METHOD, scope: "provisional-session-fragment", observations }
  }

  private priorParticipation(previous: ReturnType<EvaluationStore["incrementalHead"]>) {
    if (!previous) return { cursor: { ...EMPTY_DISPATCH_CURSOR }, cursors: [] as ParticipantCursor[], participation: undefined as EvaluationParticipation | undefined, group: "", paged: false }
    const subject = this.subjects.read(String(previous.boundary.subject_id), previous.owner_session, String(previous.boundary.subject_sha256))
    this.validateParticipantCheckpoint(subject, previous.boundary)
    const cursor = dispatchBoundary(previous.boundary, "dispatch_through"), cursors = cursorBoundary(previous.boundary, "participant_through")
    const retired = canonical(cursor) !== canonical(dispatchBoundary(previous.boundary, "dispatch_from"))
    const participation = retired && subject.participation ? { ...subject.participation, participants: [] } : subject.participation
    return { cursor, cursors: retired ? [] : cursors,
      participation: participation?.participants.length || participation?.unresolved.length ? participation : undefined,
      group: retired ? "" : String(previous.boundary.through_group ?? ""), paged: previous.boundary.dispatch_from !== undefined }
  }
  private continuingCursors(session: string, namespace: LearningFrontier, participation: EvaluationParticipation | undefined,
    prior: ParticipantCursor[], after: EngineeringDispatchCursor): ParticipantCursor[] {
    const covered = this.dispatches.checkpoint(session, namespace, participation, after).covered
    const inherited = new Map(prior.map(cursor => [cursor.dispatch_id, cursor]))
    for (const participant of participation?.participants ?? [])
      if (covered.includes(participant.dispatch_id) && !inherited.has(participant.dispatch_id))
        inherited.set(participant.dispatch_id, { dispatch_id: participant.dispatch_id, through: participant.through, owner: 0 })
    return checkedParticipantCursors(participation, [...inherited.values()])
  }

  private participationWindow(session: string, namespace: LearningFrontier, prior: ReturnType<AutomaticLearning["priorParticipation"]>) {
    const participants = prior.participation?.participants ?? []
    // A successful increment may leave its dispatch page unfinished. Preserve
    // that subject's exact membership until its committed cursors reach every
    // boundary; newly discovered dispatches belong to a later page.
    if (prior.paged && participants.some((participant, index) => !sameFrontier(participant.through, prior.cursors[index]!.through))) {
      const page = this.dispatches.checkpoint(session, namespace, prior.participation, prior.cursor)
      return { participation: prior.participation, through: page.through, more: true }
    }
    // Legacy snapshots have no committed dispatch page and may contain an
    // earlier unresolved row that has since settled at order zero. Establish
    // their first page with fresh settlement metadata and protected capacity.
    return this.dispatches.incrementalSnapshot(session, namespace, prior.cursor,
      !prior.paged && participants.length ? prior.participation : undefined)
  }

  private selectParticipants(session: string, from: LearningFrontier, subject: EvaluationSubject, limit: number, fromOwner: number,
    prior: ParticipantCursor[], nextGroup: string, dispatchFrom = EMPTY_DISPATCH_CURSOR) {
    const cursors = this.continuingCursors(session, participantNamespace(subject), subject.participation, prior, dispatchFrom)
    if (!subject.participation) return { ...this.sources.selectIncrement(session, from, subject.through, limit, fromOwner),
      participant_from: [] as ParticipantCursor[], participant_through: [] as ParticipantCursor[], next_group: "" }
    const groups = [{ id: "", session, through: { ...from }, upper: subject.through, owner: fromOwner },
      ...subject.participation.participants.map((item, index) => ({ id: item.dispatch_id, session: item.session_id,
        through: { ...cursors[index]!.through }, upper: item.through, owner: cursors[index]!.owner }))]
    const refs = new Map<string, EvaluationSourceRef[]>(); let examined = 0, excluded = 0, eligible = 0, excludedPrivateReviews = 0
    let index = Math.max(0, groups.findIndex(group => group.id === nextGroup))
    while (examined < limit) {
      let found = false
      for (let offset = 0; offset < groups.length; offset++) {
        const selectedIndex = (index + offset) % groups.length, group = groups[selectedIndex]!
        if (sameFrontier(group.through, group.upper)) continue
        const result = this.sources.selectIncrement(group.session, group.through, group.upper, 1, group.owner, group.id !== "")
        group.through = result.through; group.owner = result.next_owner
        examined += result.examined; excluded += result.excluded; eligible += result.eligible
        excludedPrivateReviews += result.excluded_private_reviews
        const selected = refs.get(group.id) ?? []; selected.push(...result.members.flatMap(member => member.source_refs)); refs.set(group.id, selected)
        index = (selectedIndex + 1) % groups.length; found = true; break
      }
      if (!found) break
    }
    const members: EvaluationMember[] = []
    for (const [group, sources] of refs) for (let start = 0; start < sources.length; start += 32)
      members.push({ key: "increment:" + (group || session) + ":" + start, kind: "session", source_refs: sources.slice(start, start + 32) })
    return { members, through: groups[0]!.through, upper: subject.through, next_owner: groups[0]!.owner,
      eligible, excluded, examined, excluded_private_reviews: excludedPrivateReviews,
      more: groups.some(group => !sameFrontier(group.through, group.upper)), participant_from: cursors,
      participant_through: groups.slice(1).map(group => ({ dispatch_id: group.id, through: group.through, owner: group.owner })),
      next_group: groups[index]!.id }
  }

  private validateParticipantCheckpoint(subject: EvaluationSubject, boundary: Record<string, number | string>, body?: IncrementReportBody) {
    if (boundary.dispatch_from !== undefined || boundary.dispatch_through !== undefined) {
      if (boundary.dispatch_from === undefined || boundary.dispatch_through === undefined) throw new Error("Engineering dispatch continuation checkpoint unavailable")
      const from = dispatchBoundary(boundary, "dispatch_from"), through = dispatchBoundary(boundary, "dispatch_through")
      const selected = this.dispatches.checkpoint(subject.target.id, participantNamespace(subject), subject.participation, from)
      const cursors = cursorBoundary(boundary, "participant_through")
      const complete = (subject.participation?.participants ?? []).every((participant, index) =>
        sameFrontier(participant.through, cursors[index]?.through ?? EMPTY_LEARNING_FRONTIER))
      if (canonical(through) !== canonical(complete ? selected.through : from))
        throw new Error("Engineering dispatch continuation advanced before its exact page completed")
      const starts = cursorBoundary(boundary, "participant_from")
      if (selected.covered.some(id => {
        const participant = subject.participation!.participants.find(item => item.dispatch_id === id)!
        const cursor = starts.find(item => item.dispatch_id === id)
        return !cursor || !sameFrontier(cursor.through, participant.through)
      })) throw new Error("Committed engineering ancestor context would be reprocessed")
    }
    if (!subject.participation) {
      if (["participation_sha256", "participant_from", "participant_through", "from_group", "through_group"].some(key => boundary[key] !== undefined)
        || body?.participation !== undefined || body?.participant_from !== undefined || body?.participant_through !== undefined)
        throw new Error("Participant checkpoint has no established subject")
      return
    }
    if (boundary.participation_sha256 !== digest(subject.participation)) throw new Error("Engineering participant snapshot mismatch")
    const from = cursorBoundary(boundary, "participant_from"), through = cursorBoundary(boundary, "participant_through")
    if (canonical(checkedParticipantCursors(subject.participation, from)) !== canonical(from)
      || canonical(checkedParticipantCursors(subject.participation, through)) !== canonical(through)
      || from.some((cursor, index) => (Object.keys(cursor.through) as Array<keyof LearningFrontier>).some(key => cursor.through[key] > through[index]!.through[key])))
      throw new Error("Invalid engineering participant checkpoint")
    for (const key of ["from_group", "through_group"])
      if (typeof boundary[key] !== "string" || boundary[key] !== "" && !from.some(cursor => cursor.dispatch_id === boundary[key]))
        throw new Error("Invalid engineering participant scheduling cursor")
    if (body && (canonical(body.participant_from) !== canonical(from) || canonical(body.participant_through) !== canonical(through)
      || canonical(body.participation) !== canonical(processedParticipation(subject, through))))
      throw new Error("Engineering participant report checkpoint mismatch")
    incrementInteger(boundary.participant_private_reviews_excluded, 0, Number.MAX_SAFE_INTEGER, "private review exclusions")
    if (body && body.participant_private_reviews_excluded !== boundary.participant_private_reviews_excluded)
      throw new Error("Engineering private review coverage mismatch")
  }

  /** Internal structural binding for a previously authorized overall report.
   * A report hash cannot substitute for the subject/cursor that was frozen
   * before processing. This performs no original-owner read. */
  checkedIncrementReport(session: string, batchID: string, report: EvaluationReport): IncrementReportBody {
    const frozen = this.history.frozenIncrement(batchID, session), body = parseIncrementBody(report.body)
    if (frozen.scope_key !== INCREMENTAL_SCOPE || canonical(frozen.method) !== canonical(INCREMENTAL_METHOD)
      || frozen.published_state !== "complete" || report.batch_id !== batchID || report.member_key !== null)
      throw new Error("Incremental report checkpoint mismatch")
    const subject = this.subjects.read(String(frozen.boundary.subject_id), session, String(frozen.boundary.subject_sha256))
    this.validateParticipantCheckpoint(subject, frozen.boundary, body)
    const expectedNamespace = typeof frozen.boundary.namespace_through === "string"
      ? evaluationFrontier(JSON.parse(frozen.boundary.namespace_through)) : undefined
    if (canonical(body.subject) !== canonical({ subject_id: subject.subject_id, sha256: subject.sha256 })
      || canonical(body.target) !== canonical(subject.target)
      || !sameFrontier(body.from, frontierFromBoundary(frozen.boundary, "from"))
      || !sameFrontier(body.through, frontierFromBoundary(frozen.boundary, "through"))
      || !sameFrontier(body.observed, frontierFromBoundary(frozen.boundary, "observed"))
      || !sameFrontier(body.observed, subject.through)
      || canonical(body.namespace_through) !== canonical(expectedNamespace)
      || (body.previous?.batch_id ?? "") !== frozen.boundary.previous_checkpoint
      || body.new_sources !== frozen.boundary.new_sources || body.excluded_sources !== frozen.boundary.excluded_sources
      || body.examined_sources !== frozen.boundary.examined_sources || digest(body.withdrawn_learning_sources) !== frozen.boundary.withdrawn_sha256
      || subject.origin.kind !== "automatic-checkpoint" || !sameFrontier(subject.origin.after, body.from)
      || canonical(subject.origin.method) !== canonical(INCREMENTAL_METHOD))
      throw new Error("Incremental report does not match its frozen evidence boundary")
    if (subject.namespace_frontier && !expectedNamespace) throw new Error("Incremental report namespace checkpoint unavailable")
    if (expectedNamespace && (Object.keys(expectedNamespace).some(key => expectedNamespace[key as keyof LearningFrontier]
      > (subject.namespace_frontier ?? subject.through)[key as keyof LearningFrontier])
      || !sameFrontier(this.sources.namespaceThrough(session, body.through, expectedNamespace), expectedNamespace)))
      throw new Error("Incremental report namespace checkpoint includes unprocessed evidence")
    const dependencies = new Set(report.source_refs.map(ref => canonical(ref)))
    if ([...body.retained.concerns, ...body.retained.unfinished].some(item => !dependencies.has(canonical(item.source))))
      throw new Error("Incremental retained source is outside its report dependencies")
    return body
  }

  /** One bounded quantum; repeated calls resume durable checkpoints without another idle event. */
  async run(session: string, authorize: AutomaticAuthorization, signal: AbortSignal, options?: { incremental?: boolean; max_sources?: number }): Promise<AutomaticResult> {
    if (options?.incremental) return this.runIncrement(session, authorize, signal, options.max_sources)
    signal.throwIfAborted()
    await authorize()
    signal.throwIfAborted()
    // Finish the already frozen population before selecting later arrivals.
    // A restart must not turn durable partial work into an abandoned prefix.
    let batch = this.history.nextUnfinished(session, "permitted-session-evidence")
    if (batch && canonical(batch.method) !== canonical(DESCRIPTIVE_METHOD)) {
      this.history.block(batch.id, "evaluation-method-changed")
      batch = null
    }
    if (!batch) {
      // The final purpose/eligibility selection and frozen membership commit
      // share the same owner vector, as in incremental establishment.
      batch=withOwnerSnapshots([this.actionDB].filter(db=>db!==this.db),()=>withOwnerWrite(this.db,()=>{
        const frozen=this.sources.snapshot(session)
        return frozen.members.length?this.history.freeze({owner_session:session,scope_key:"permitted-session-evidence",
          source_store_id:this.sources.namespace,boundary:frozen.boundary,method:DESCRIPTIVE_METHOD,members:frozen.members}):null
      }))
      if(!batch)return {state:"empty"}
    }
    if (batch.previous_batch_id) this.history.invalidate(batch.previous_batch_id, session, "later-authorized-source-boundary")
    const acquisition = this.history.claim(batch.id, this.worker)
    if (acquisition.status === "complete") {
      if (batch.state === "incomplete") throw new Error("Completed evaluation is no longer source-retrievable")
      return { state: "complete", batch_id: batch.id, replayed: true }
    }
    if (acquisition.status === "busy") return { state: "busy", batch_id: batch.id, retry_at: acquisition.lease_until_ms }
    const claim = acquisition.claim
    const reusablePrevious = batch.previous_batch_id && canonical(this.history.get(batch.previous_batch_id, session).method) === canonical(DESCRIPTIVE_METHOD)
      ? batch.previous_batch_id : undefined
    let checkingPermission = false
    try {
      const page = this.history.members(batch.id, session, { limit: 20, pending_only: true })
      for (const member of page.items) {
        signal.throwIfAborted()
        let body: unknown
        if (reusablePrevious) {
          const prior = this.history.report(reusablePrevious, session, member.key)
          if (prior?.availability === "available" && canonical(prior.source_refs) === canonical(member.source_refs)) body = prior.body
        }
        body ??= this.analyze(member)
        this.history.checkpoint(claim, member.key, { body, dependencies: [], qualifications: QUALIFICATIONS })
      }
      if (page.next_after !== null) {
        this.history.release(claim, "bounded-quantum-complete")
        return { state: "pending", batch_id: batch.id }
      }
      // Native authorization can change while asynchronous work was in flight.
      checkingPermission = true
      await authorize()
      signal.throwIfAborted()
      checkingPermission = false
      const unique = new Map<string, Observation>()
      let after = 0
      for (;;) {
        const reports = this.history.reports(batch.id, session, { after, limit: 100 })
        for (const member of reports.items) {
          if (member.report?.availability !== "available") throw new Error("Frozen member report is unavailable")
          const body = member.report.body as MemberBody
          for (const observation of body.observations) unique.set(observation.source.kind + ":" + observation.source.id, observation)
        }
        if (reports.next_after === null) break
        after = reports.next_after
      }
      const counts: Record<string, number> = {}, evidence: Record<string, string[]> = {}
      const coverage = { complete_native_history: false, observation_records: 0, capture_gap_flagged_records: 0,
        unknown_capture_continuity_records: 0, unestablished_finish_records: 0,
        qualification: "Counts describe unique original observation records, not distinct gap incidents. Processing every frozen member does not establish complete native capture or history." }
      for (const observation of [...unique.values()].sort((a, b) => a.source.kind.localeCompare(b.source.kind) || a.order - b.order)) {
        counts[observation.category] = (counts[observation.category] ?? 0) + 1
        const sample = evidence[observation.category] ??= []
        if (sample.length < 8) sample.push(observation.source.id)
        if (observation.coverage) {
          coverage.observation_records++
          if (observation.coverage.capture_gap === true) coverage.capture_gap_flagged_records++
          if (observation.coverage.capture_gap === null) coverage.unknown_capture_continuity_records++
          if (observation.coverage.finish_pairing === "unestablished") coverage.unestablished_finish_records++
        }
      }
      const mixed = !!counts["reported-completion"] && (!!counts["tool-error"] || !!counts["reported-concern"])
      const body = { method: METHOD, scope: "permitted-session-population", objective_success: "not-assessed", genuine_evaluator: EVALUATOR_BLOCK,
        population: { complete_through_frozen_boundary: true, members: batch.member_count, source_count: unique.size, authored_objectives: counts["authored-objective"] ?? 0, independent_originating_requests: null },
        observations: counts, coverage, evidence_examples: evidence, evidence_examples_are_exhaustive: false,
        interpretation: mixed ? "Reported completion coexists with errors or concerns. These may describe correction within one goal, not independent successes or failures. Inspect the linked originals before drawing an outcome conclusion."
          : "This is a source-linked provisional description, not a judgement of engineering correctness or objective satisfaction.",
        recommendation: "No canonical change is justified by deterministic metadata analysis alone.",
        gaps: ["Original tool arguments/results and native histories were not newly collected.", "Cross-Session source access and complete objective coverage are not established.", "Practice timing and association do not establish causality."] }
      this.history.publish(claim, { body, dependencies: [], qualifications: QUALIFICATIONS })
      return { state: "complete", batch_id: batch.id }
    } catch (error) {
      try {
        if (signal.aborted || checkingPermission) this.history.release(claim, signal.aborted ? "cancelled" : "permission-unavailable")
        else this.history.block(batch.id, "original-source-or-checkpoint-unavailable", claim)
      } catch { /* A lost commit acknowledgement or newer lease must not be undone. */ }
      throw error
    }
  }
  /** Durable, bounded increments share EvaluationStore checkpoints and claims.
   * The legacy run path remains available for v1 complete-population consumers. */
  async runIncrement(session: string, authorize: AutomaticAuthorization, signal: AbortSignal, maxSources = 128): Promise<AutomaticResult> {
    const limit = incrementInteger(maxSources, 1, 1000, "source limit")
    signal.throwIfAborted()
    await authorize()
    signal.throwIfAborted()
    if (this.sources.isEvaluationSession(session)) return { state: "empty" }
    const head = this.history.incrementalHead(session, INCREMENTAL_SCOPE)
    const previous = this.history.incrementalHead(session, INCREMENTAL_SCOPE, true)
    const prior = this.priorParticipation(previous), priorCursors = prior.cursors
    let batch: Pick<EvaluationBatch, "id" | "source_store_id" | "boundary" | "method" | "published_state"> | null = head && head.published_state !== "complete" ? head : null
    const authorizeIncrement = async (participation?: EvaluationParticipation) => {
      const ids = [...new Set([previous?.id, batch?.id].filter((id): id is string => id !== undefined))]
      const disclosures = ids.map(id => this.history.incrementDisclosure(id, session))
      const sources = new Map<string, EvaluationSourceRef>()
      for (const disclosure of disclosures) {
        if (disclosure.source_store_id !== this.sources.namespace || canonical(disclosure.method) !== canonical(INCREMENTAL_METHOD))
          throw new Error("Incremental authorization source owner or method changed")
        for (const ref of disclosure.source_refs) sources.set(canonical(ref), ref)
      }
      await authorize(participation, [...sources.values()])
      signal.throwIfAborted()
      for (const disclosure of disclosures)
        if (this.history.incrementDisclosure(disclosure.id, session).disclosure_sha256 !== disclosure.disclosure_sha256)
          throw new Error("Incremental processing disclosure changed; authorize its current source union")
    }
    // Recovery uses the already frozen subject. Later participants cannot add
    // permission dependencies, but selected sources must still be authorized
    // before validating any original or retained report.
    if (batch) {
      const subject = this.subjects.read(String(batch.boundary.subject_id), session, String(batch.boundary.subject_sha256))
      await authorizeIncrement(subject.participation)
    }
    // A classified wrapper may have been frozen before its inner purpose became
    // known. Keep that failed batch immutable; reselect from the last success
    // only when EVERY unavailable source has exact learning-purpose provenance.
    if (batch?.published_state === "blocked") {
      const frozen = this.history.frozenIncrement(batch.id, session)
      const unavailable = frozen.members.flatMap(member => member.source_refs)
        .filter(ref => this.sources.resolve(ref, frozen.source_store_id) === null)
      if (unavailable.length && unavailable.every(ref => this.sources.isEvaluation(ref))) batch = null
    }
    const current = batch ? null : { captured: this.sources.captureFrontier(session),
      classification: this.sources.classificationBoundary(session), namespace: this.sources.captureNamespaceFrontier() }
    const dispatchWindow = current ? this.participationWindow(session, current.namespace, prior) : null
    const participation = dispatchWindow?.participation
    const continuationCursors = current ? this.continuingCursors(session, current.namespace, participation, priorCursors, prior.cursor) : []
    const participantsComplete = current && continuationCursors.every(cursor =>
      sameFrontier(cursor.through, participation!.participants.find(item => item.dispatch_id === cursor.dispatch_id)!.through))
    const participationUnchanged = canonical(participation) === canonical(prior.participation)
      && canonical(dispatchWindow?.through ?? prior.cursor) === canonical(prior.cursor)
    if (current && head?.published_state === "complete" && head.id === previous?.id
      && sameFrontier(frontierFromBoundary(head.boundary, "through"), current.captured)
      && head.boundary.classification_sequence === current.classification && participationUnchanged && participantsComplete) {
      if (participation) await authorize(participation)
      signal.throwIfAborted()
      return { state: "complete", batch_id: head.id, replayed: true }
    }
    if (current && (participation || previous)) await authorizeIncrement(participation)
    signal.throwIfAborted()
    let previousReport: EvaluationReport | null = null, withdrawn: EvaluationSourceRef[] = []
    let retained: IncrementRetained = { concerns: [], unfinished: [] }
    if (previous) {
      previousReport = this.history.report(previous.id, session)
      if (!previousReport) throw new Error("Committed incremental checkpoint is missing")
      if (previousReport.availability !== "available")
        previousReport = this.history.incrementalRecoveryReport(previous.id, session, ref => this.sources.isEvaluation(ref))
      const body = this.checkedIncrementReport(session, previous.id, previousReport)
      withdrawn = previousReport.source_refs.filter(ref => this.sources.isEvaluation(ref))
      retained = {
        concerns: body.retained.concerns.filter(item => !this.sources.isEvaluation(item.source)),
        unfinished: body.retained.unfinished.filter(item => !this.sources.isEvaluation(item.source)),
      }
    }
    const from = previous ? frontierFromBoundary(previous.boundary, "through") : { ...EMPTY_LEARNING_FRONTIER }
    const fromOwner = incrementInteger(previous?.boundary.through_owner ?? 0, 0, 4, "source owner cursor")
    const fromGroup = participation?.participants.some(item => item.dispatch_id === prior.group) ? prior.group : ""
    if (current) {
      const { captured, classification } = current
      const observed = captured
      if (sameFrontier(from, observed) && withdrawn.length === 0 && participationUnchanged && participantsComplete)
        return previous ? { state: "complete", batch_id: previous.id, replayed: true } : { state: "empty" }
      // Establish the subject before selecting originals, but make the
      // subject and frozen batch durable together. Ledger membership is pinned
      // in its own read snapshot; a failed specialized basis check cannot
      // leave a derived subject/cursor behind.
      try {
        const admission = withOwnerSnapshots([this.actionDB], () => withOwnerWrite(this.db, () => {
      this.sources.requireLegacyInterval(session, from.ledger, captured.ledger)
      for (const [index, participant] of (participation?.participants ?? []).entries())
        this.sources.requireLegacyInterval(participant.session_id, continuationCursors[index]!.through.ledger, participant.through.ledger)
      const subjectNamespace = this.sources.namespaceThrough(session, captured, current.namespace)
      const subject = this.subjects.establishAutomatic(session, INCREMENTAL_METHOD, from, captured, subjectNamespace, participation ?? null)
      const selected = this.selectParticipants(session, from, subject, limit, fromOwner, priorCursors, fromGroup, prior.cursor)
      const namespaceThrough = this.sources.namespaceThrough(session, selected.through, subject.namespace_frontier ?? subject.through)
      if (sameFrontier(from, selected.through) && !selected.examined && !withdrawn.length && participationUnchanged
        && canonical(selected.participant_from) === canonical(selected.participant_through))
        return { result: (previous ? { state: "complete", batch_id: previous.id, replayed: true } : { state: "empty" }) as AutomaticResult }
      const boundary: Record<string, number | string> = {
        subject_id: subject.subject_id, subject_sha256: subject.sha256, classification_sequence: classification,
        previous_checkpoint: previous?.id ?? "", new_sources: selected.eligible,
        from_owner: fromOwner, through_owner: selected.next_owner,
        namespace_through: canonical(namespaceThrough),
        dispatch_from: canonical(prior.cursor), dispatch_through: canonical(
          (subject.participation?.participants ?? []).every((participant, index) => sameFrontier(participant.through, selected.participant_through[index]!.through))
            ? dispatchWindow!.through : prior.cursor),
        ...(subject.participation ? { participation_sha256: digest(subject.participation),
          participant_from: canonical(selected.participant_from), participant_through: canonical(selected.participant_through),
          participant_private_reviews_excluded: selected.excluded_private_reviews,
          from_group: fromGroup, through_group: selected.next_group } : {}),
        excluded_sources: selected.excluded, examined_sources: selected.examined,
        withdrawn_sha256: digest(withdrawn), ...encodeFrontier("from", from),
        ...encodeFrontier("through", selected.through), ...encodeFrontier("observed", subject.through),
      }
        const frozen = this.history.freeze({ owner_session: session, scope_key: INCREMENTAL_SCOPE, source_store_id: this.sources.namespace,
          method: INCREMENTAL_METHOD, boundary, expected_previous_batch_id: head?.id ?? null,
          // An increment with no selected sources records cursor progress without
          // inventing evidence or a historical objective.
          members: selected.members.length ? selected.members : [{ key: "session:" + session + ":empty", kind: "session", source_refs: [] }] })
          return { batch: frozen }
        }))
        if (admission.result) return admission.result
        batch = admission.batch
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("Incremental checkpoint changed")) return { state: "pending" }
        throw error
      }
    }
    if (!batch || batch.source_store_id !== this.sources.namespace || canonical(batch.method) !== canonical(INCREMENTAL_METHOD))
      throw new Error("Incremental method or source owner changed")
    const subject = this.subjects.read(String(batch.boundary.subject_id), session, String(batch.boundary.subject_sha256))
    await authorizeIncrement(subject.participation)
    this.validateParticipantCheckpoint(subject, batch.boundary)
    if (batch.boundary.dispatch_from !== undefined && canonical(dispatchBoundary(batch.boundary, "dispatch_from")) !== canonical(prior.cursor))
      throw new Error("Engineering dispatch successful continuation changed")
    if (subject.participation && canonical(cursorBoundary(batch.boundary, "participant_from"))
      !== canonical(batch.boundary.dispatch_from === undefined ? checkedParticipantCursors(subject.participation, priorCursors)
        : this.continuingCursors(session, participantNamespace(subject), subject.participation, priorCursors, prior.cursor)))
      throw new Error("Engineering participant successful cursor changed")
    if (subject.origin.kind !== "automatic-checkpoint" || canonical(subject.origin.method) !== canonical(INCREMENTAL_METHOD)
      || !sameFrontier(subject.origin.after, frontierFromBoundary(batch.boundary, "from")))
      throw new Error("Incremental subject origin mismatch")
    if (subject.namespace_frontier && typeof batch.boundary.namespace_through !== "string") throw new Error("Incremental namespace checkpoint unavailable")
    if (typeof batch.boundary.namespace_through === "string") {
      const namespace = evaluationFrontier(JSON.parse(batch.boundary.namespace_through)), through = frontierFromBoundary(batch.boundary, "through")
      const ceiling = subject.namespace_frontier ?? subject.through
      if (Object.keys(namespace).some(key => namespace[key as keyof LearningFrontier] > ceiling[key as keyof LearningFrontier])
        || !sameFrontier(this.sources.namespaceThrough(session, through, namespace), namespace))
        throw new Error("Incremental namespace checkpoint includes unprocessed evidence")
    }
    if (String(batch.boundary.previous_checkpoint) !== (previous?.id ?? "")) throw new Error("Incremental successful checkpoint changed")
    const acquisition = this.history.claim(batch.id, this.worker)
    if (acquisition.status === "busy") return { state: "busy", batch_id: batch.id, retry_at: acquisition.lease_until_ms }
    if (acquisition.status === "complete") return { state: "complete", batch_id: batch.id, replayed: true }
    const claim = acquisition.claim, startedAt = performance.now()
    let checkingPermission = false
    const audit = (outcome: "started" | "succeeded" | "failed" | "cancelled") => this.subjects.recordActivity({
      subject_id: subject.subject_id, actor: { session_id: session, agent: "automatic-learning" }, phase: "evaluation", outcome,
      elapsed_ms: Math.max(0, Math.floor(performance.now() - startedAt)), detail: "Bounded deterministic increment; no model dispatch or original-conversation injection.",
    })
    try {
      audit("started")
      const page = this.history.members(batch.id, session, { limit: 20, pending_only: true })
      for (const member of page.items) {
        signal.throwIfAborted()
        const observations = member.source_refs.map((ref, source_index) => {
          const original = this.sources.resolve(ref, this.sources.namespace)
          if (!original) throw new Error("Original learning source unavailable")
          return incrementObservation(original, { batch_id: batch!.id, member_key: member.key, source_index })
        })
        this.history.checkpoint(claim, member.key, { body: { method: INCREMENTAL_METHOD.id, scope: "incremental-session-fragment", observations },
          dependencies: [], qualifications: INCREMENTAL_QUALIFICATIONS })
      }
      if (page.next_after !== null) {
        this.history.release(claim, "bounded-quantum-complete")
        audit("succeeded")
        return { state: "pending", batch_id: batch.id }
      }
      checkingPermission = true
      await authorizeIncrement(subject.participation)
      checkingPermission = false
      const observations: IncrementObservation[] = []
      let after = 0
      for (;;) {
        const reports = this.history.reports(batch.id, session, { after, limit: 100 })
        for (const member of reports.items) {
          if (member.report?.availability !== "available") throw new Error("Frozen incremental member unavailable")
          const body = member.report.body as { observations: IncrementObservation[] }
          observations.push(...body.observations)
        }
        if (reports.next_after === null) break
        after = reports.next_after
      }
      const counts: Record<string, number> = {}, unique = new Map<string, IncrementObservation>()
      for (const observation of observations) unique.set(canonical(observation.source), observation)
      const concerns = new Map(retained.concerns.map(item => [canonical(item.source), item]))
      const unfinished = new Map(retained.unfinished.map(item => [item.source.id, item]))
      for (const observation of [...unique.values()].sort((a, b) => a.source.kind.localeCompare(b.source.kind) || a.order - b.order)) {
        counts[observation.category] = (counts[observation.category] ?? 0) + 1
        const item: RetainedObservation = { source: observation.source, category: observation.category,
          detail: observation.detail.slice(0, 300), recorded_at: observation.recorded_at, origin: observation.origin }
        if (isConcern(observation.category)) concerns.set(canonical(observation.source), item)
        if (observation.phase === "started") unfinished.set(observation.source.id, item)
        if (observation.paired_start_id !== null) unfinished.delete(observation.paired_start_id)
      }
      if (concerns.size + unfinished.size > INCREMENTAL_RETAINED_LIMIT)
        throw new ProcessingLimitError("Retained incremental work exceeds the supported bound; no checkpoint was advanced")
      retained = { concerns: [...concerns.values()], unfinished: [...unfinished.values()] }
      const context = [...retained.concerns, ...retained.unfinished].filter(item => item.origin.batch_id !== batch!.id)
      const body: IncrementReportBody = {
        format: "loom-incremental-learning-report/v1", method: INCREMENTAL_METHOD.id,
        subject: { subject_id: subject.subject_id, sha256: subject.sha256 }, target: subject.target,
        previous: previousReport ? { batch_id: previousReport.batch_id, report_id: previousReport.id, sha256: previousReport.sha256 } : null,
        from: frontierFromBoundary(batch.boundary, "from"), through: frontierFromBoundary(batch.boundary, "through"),
        ...(typeof batch.boundary.namespace_through === "string" ? { namespace_through: evaluationFrontier(JSON.parse(batch.boundary.namespace_through)) } : {}),
        ...(subject.participation ? { participant_from: cursorBoundary(batch.boundary, "participant_from"),
          participant_through: cursorBoundary(batch.boundary, "participant_through"),
          participant_private_reviews_excluded: Number(batch.boundary.participant_private_reviews_excluded),
          participation: processedParticipation(subject, cursorBoundary(batch.boundary, "participant_through")) } : {}),
        observed: frontierFromBoundary(batch.boundary, "observed"), new_sources: Number(batch.boundary.new_sources),
        excluded_sources: Number(batch.boundary.excluded_sources), examined_sources: Number(batch.boundary.examined_sources),
        withdrawn_learning_sources: withdrawn, earlier_context_sources: new Set(context.map(item => canonical(item.source))).size,
        observations: counts, retained, processing_complete: true, objective_success: "not-assessed",
        interpretation: "This checkpoint describes newly eligible recorded evidence and retained concerns. Idle and completed processing do not establish engineering completion. A later passing check does not erase an unrelated earlier finding.",
        qualifications: INCREMENTAL_QUALIFICATIONS,
      }
      this.history.publish(claim, { body, dependencies: context.map(item => item.source), qualifications: INCREMENTAL_QUALIFICATIONS })
      audit("succeeded")
      return { state: "complete", batch_id: batch.id }
    } catch (error) {
      try {
        if (signal.aborted || checkingPermission) this.history.release(claim, signal.aborted ? "cancelled" : "permission-unavailable")
        else this.history.block(batch.id, "original-source-or-checkpoint-unavailable", claim)
      } catch { /* A committed checkpoint or newer lease must not be undone. */ }
      try { audit(signal.aborted ? "cancelled" : "failed") } catch { /* Preserve the original processing failure. */ }
      throw error
    }
  }

  /** Source-owned exact originals, never a transcript crawler or summary-only read. */
  incrementSource(session: string, batchID: string, memberKey: string, sourceIndex: number,
    input: { after?: number; max_chars?: number } = {}) {
    const frozen = this.history.frozenIncrement(batchID, session)
    if (frozen.source_store_id !== this.sources.namespace || canonical(frozen.method) !== canonical(INCREMENTAL_METHOD))
      throw new Error("Incremental evaluation unavailable")
    const member = frozen.members.find(item => item.key === memberKey)
    const index = incrementInteger(sourceIndex, 0, 31, "source index"), ref = member?.source_refs[index]
    if (!ref) throw new Error("Incremental original unavailable")
    const after = incrementInteger(input.after ?? 0, 0, Number.MAX_SAFE_INTEGER, "original cursor"),
      maxChars = incrementInteger(input.max_chars ?? 16000, 1, 16000, "original page")
    const original = this.sources.resolve(ref, frozen.source_store_id), serialized = original ? canonical(original.value) : null
    if (serialized !== null && after > serialized.length) throw new Error("Incremental original cursor unavailable")
    const whole = serialized !== null && after === 0 && serialized.length <= maxChars
    const end = serialized === null ? 0 : Math.min(serialized.length, after + maxChars), next = serialized !== null && end < serialized.length ? end : null
    return boundedIncrementRead({ format: "loom-incremental-learning-source/v1", batch_id: batchID, member_key: memberKey, source_index: index,
      source: ref, availability: original ? "available" : "source-unavailable", value: whole ? original!.value : null,
      fragment: original && serialized !== null && !whole ? { encoding: "canonical-json", after, text: serialized.slice(after, end), total_chars: serialized.length } : null,
      next_after: next, next: next === null ? null : { operation: "learning-source", batch_id: batchID, member_key: memberKey, source_index: index, after: next, max_chars: maxChars },
      qualification: "Recorded original; source availability does not independently establish the authored claim. Fragment cursors count UTF-16 characters of the canonical original JSON." })
  }

  incrementReport(session: string, batchID: string, input: { section?: "summary" | "concerns" | "unfinished"; after?: number; limit?: number } = {},
    disclosureSHA?: string): ReturnType<AutomaticLearning["readIncrementReport"]> {
    return disclosureSHA === undefined ? this.readIncrementReport(session, batchID, input)
      : this.history.withIncrementDisclosures(session, { [batchID]: disclosureSHA }, () => this.readIncrementReport(session, batchID, input))
  }
  private readIncrementReport(session: string, batchID: string, input: { section?: "summary" | "concerns" | "unfinished"; after?: number; limit?: number }) {
    const frozen = this.history.frozenIncrement(batchID, session)
    if (frozen.scope_key !== INCREMENTAL_SCOPE || frozen.source_store_id !== this.sources.namespace || canonical(frozen.method) !== canonical(INCREMENTAL_METHOD))
      throw new Error("Incremental evaluation unavailable")
    const report = this.history.report(batchID, session)
    const section = input.section ?? "summary"
    if (!["summary", "concerns", "unfinished"].includes(section)) throw new Error("Invalid incremental report section")
    const after = incrementInteger(input.after ?? 0, 0, Number.MAX_SAFE_INTEGER, "report cursor"),
      limit = incrementInteger(input.limit ?? 20, 1, 100, "report page")
    const base = { format: "loom-incremental-learning-report-view/v1", batch_id: batchID,
      subject_id: frozen.boundary.subject_id, section, report_id: report?.id ?? null, report_sha256: report?.sha256 ?? null,
      availability: report?.availability ?? "not-published", navigation: { progress: { operation: "learning-progress" } } }
    if (!report || report.availability !== "available") return { ...base, body: null, items: [], next_after: null }
    const body = this.checkedIncrementReport(session, batchID, report)
    if (section === "summary") return boundedIncrementRead({ ...base, body: incrementSummary(body, batchID), items: [], next_after: null })
    const all = body.retained[section]
    if (after > all.length) throw new Error("Incremental report cursor unavailable")
    const items: Array<ReturnType<typeof retainedView>> = []
    for (const item of all.slice(after, after + limit)) {
      const candidate = { ...base, items: [...items, retainedView(item)], count: all.length, next_after: after + items.length + 1 }
      try { boundedIncrementRead(candidate) } catch (error) { if (items.length && error instanceof ProcessingLimitError) break; throw error }
      items.push(retainedView(item))
    }
    const next = after + items.length < all.length ? after + items.length : null
    return boundedIncrementRead({ ...base, body: null, items, count: all.length, next_after: next,
      next: next === null ? null : { operation: "learning-report", batch_id: batchID, section, after: next, limit } })
  }

  incrementProgress(session: string, input: { before?: number; limit?: number } = {}, disclosures?: Record<string, string>):
    ReturnType<AutomaticLearning["readIncrementProgress"]> {
    return disclosures === undefined ? this.readIncrementProgress(session, input)
      : this.history.withIncrementDisclosures(session, disclosures, () => this.readIncrementProgress(session, input, disclosures))
  }
  private readIncrementProgress(session: string, input: { before?: number; limit?: number }, disclosures?: Record<string, string>) {
    const before = incrementInteger(input.before ?? Number.MAX_SAFE_INTEGER, 1, Number.MAX_SAFE_INTEGER, "progress cursor"),
      limit = incrementInteger(input.limit ?? 5, 1, 20, "progress page")
    const latest = this.history.incrementalHead(session, INCREMENTAL_SCOPE),
      successful = this.history.incrementalHead(session, INCREMENTAL_SCOPE, true)
    const opportunity = this.history.opportunity(session)
    let processingBlock: { reason: string | null; detail?: string; inspect: { tool: string; arguments: { operation: string } } } | null = opportunity?.state === "blocked" ? { reason: opportunity.reason,
      inspect: { tool: "insights", arguments: { operation: "evaluation-status" } } } : null
    const committed = successful ? frontierFromBoundary(successful.boundary, "through") : { ...EMPTY_LEARNING_FRONTIER }
    // Root and participating dispatches advance independently. This is bounded
    // ownership metadata only; report bodies still require their full disclosure
    // grants below. A later child must not look caught up merely because no new
    // root row was appended.
    let observed: LearningFrontier | null = null, caughtUp = false
    try {
      observed = this.sources.captureFrontier(session)
      const namespace = this.sources.captureNamespaceFrontier(), prior = this.priorParticipation(successful)
      const window = this.participationWindow(session, namespace, prior), participation = window.participation
      const cursors = this.continuingCursors(session, namespace, participation, prior.cursors, prior.cursor)
      caughtUp = sameFrontier(observed, committed) && !window.more
        && canonical(window.through) === canonical(prior.cursor) && canonical(participation) === canonical(prior.participation)
        && cursors.every(cursor => sameFrontier(cursor.through, participation!.participants.find(item => item.dispatch_id === cursor.dispatch_id)!.through))
    } catch (error) {
      // Current discovery/capacity can fail independently of an earlier frozen
      // report. A read-time failure cannot clear the worker's persisted purpose
      // or permission block; retain that reason and its inspection request.
      processingBlock ??= { reason: "current-participation-unavailable", detail: error instanceof Error ? error.message : String(error),
        inspect: { tool: "insights", arguments: { operation: "evaluation-status" } } }
    }
    const page = this.history.incrementPage(session, INCREMENTAL_SCOPE, { before, limit })
    if (disclosures && (page.items.length !== Object.keys(disclosures).length || page.items.some(batch => !Object.hasOwn(disclosures, batch.id))))
      throw new Error("Incremental learning page changed; authorize its current source union")
    const show = (row: typeof page.items[number]) => {
      // The report already carries its exact subject and processing cursors.
      // Repeating the serialized frozen boundary can exceed the page budget
      // for one valid 64-participant report; retain its identity and navigation.
      const { boundary: _boundary, ...batch } = this.history.get(row.id, session)
      return { batch, inspect: { operation: "learning-report", batch_id: row.id },
        report: this.incrementReport(session, row.id).body ?? null }
    }
    const items: Array<ReturnType<typeof show>> = []
    const view = (shown: typeof items, nextBefore: number | null) => ({ format: "loom-incremental-learning-progress/v1", session_id: session,
      target: { kind: "session", id: session }, method: INCREMENTAL_METHOD,
      state: processingBlock ? "blocked" : !latest ? opportunity?.state === "pending" ? "pending" : "empty" : shown.find(item => item.batch.id === latest.id)?.batch.state === "incomplete" || latest.published_state === "blocked" ? "blocked" : latest?.published_state === "processing" ? "processing"
        : latest?.published_state === "pending" ? "pending" : caughtUp ? "caught-up" : "pending",
      processing_block: processingBlock,
      observed, committed, latest_successful_batch_id: successful?.id ?? null, latest_batch_id: latest?.id ?? null,
      inference: { state: "unavailable", reasons: EVALUATOR_BLOCK.reasons },
      items: shown, next_before: nextBefore, next: nextBefore === null ? null : { operation: "learning-progress", before: nextBefore, limit },
      navigation: { later_work: observed && observed.ledger > committed.ledger ? { tool: "history", arguments: {
        operation: "read", session_id: session, source_session_id: session, after: committed.ledger, through: observed.ledger, limit: 20 } } : null,
        later_work_qualification: "This opens a separate current ledger range. Later records are outside the original frozen evaluation subject and require their own authorized inspection." },
      qualifications: INCREMENTAL_QUALIFICATIONS })
    for (const row of page.items) {
      const item = show(row), nextBefore = items.length + 1 < page.items.length ? row.sequence : page.next_before
      try { boundedIncrementRead(view([...items, item], nextBefore)) }
      catch (error) { if (!items.length || !(error instanceof ProcessingLimitError)) throw error; break }
      items.push(item)
    }
    return boundedIncrementRead(view(items, items.length < page.items.length ? items.at(-1)!.batch.sequence : page.next_before))
  }

}
