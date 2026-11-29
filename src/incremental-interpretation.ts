import { randomUUID } from "node:crypto"
import { canonical, digest, type Actor } from "./model.js"
import { INCREMENTAL_METHOD, INCREMENTAL_SCOPE, participantCursors, processedParticipation,
  type AutomaticLearning, type IncrementReportBody, type RetainedObservation } from "./automatic-learning.js"
import type { IncrementalInterpretationConfig } from "./config.js"
import type { EvaluationMember, EvaluationSourceRef } from "./evaluation-store.js"
import { evaluationFrontier, evaluationParticipation, type EvaluationParticipation } from "./evaluation-subject.js"
import { EMPTY_LEARNING_FRONTIER, type LearningFrontier } from "./learning-sources.js"
import { evaluatorMethod, parseEvaluatorMethod, parseEvaluatorPolicy } from "./evaluator-method.js"
import type { EvaluatorPreparation } from "./evaluator-preparation.js"
import type { EvaluatorExecution, EvaluatorExecutionPins } from "./evaluator-execution.js"
import { EVALUATOR_INTERPRETATION_LIMITS } from "./evaluator-publication.js"
import type { RetrospectivePopulations, RetrospectiveSourceResolver } from "./retrospective-populations.js"

/** These are planning bounds, not inference permission or a token allowance.
 * Source delivery and inference remain bounded by the existing qualified owner. */
export const INCREMENTAL_INTERPRETATION_LIMITS = Object.freeze({ checkpoints: 64, originals: 5000, participants: 64 })
export const incrementalInterpretationScope = (method: NonNullable<IncrementalInterpretationConfig["method"]>) =>
  "incremental-interpretation/" + digest(evaluatorMethod(method))
export type IncrementalInterpretationAccess = {
  /** Caller, current configuration and store access. This does not grant an original. */
  authorize: () => Promise<void>;
  /** Exact frozen current, retained and prior-report dependency union. No live
   * participation discovery or original hydration may occur in this callback. */
  authorizeSources: (sources: EvaluationSourceRef[]) => Promise<void>;
  resolve: RetrospectiveSourceResolver;
}
type Metadata = NonNullable<ReturnType<AutomaticLearning["history"]["incrementalHead"]>>
type FrozenIncrement = ReturnType<AutomaticLearning["history"]["frozenIncrement"]>
type FrozenCoverage = { frozen: FrozenIncrement; participation: EvaluationParticipation | undefined }
type InterpretationRef = { sequence: number; frontier: LearningFrontier; batch_id: string; report_id: string; report_sha256: string }
type Checkpoint = {
  format: "loom-incremental-interpretation-checkpoint/v1";
  kind: "interpreted" | "no-eligible-change";
  from_sequence: number; through_sequence: number; through: LearningFrontier;
  namespace_through?: LearningFrontier;
  subject: { subject_id: string; sha256: string };
  source_batches: Array<{ batch_id: string; report_id: string; sha256: string }>;
  new_sources: number; earlier_context_sources: number;
  interpretation: InterpretationRef | null;
  previous_interpretation: InterpretationRef | null;
  processing_complete: true; objective_success: "not-assessed";
}
export type IncrementalInterpretationResult = {
  state: "disabled" | "empty" | "caught-up" | "waiting" | "pending" | "blocked" | "complete";
  reason: string | null; batch_id?: string; replayed?: boolean; retry_at?: number;
  interpretation?: InterpretationRef | null;
}
const integer = (value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number => {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) throw new Error("Invalid incremental interpretation boundary")
  return value as number
}
const parsed = <T>(value: unknown): T => {
  if (typeof value !== "string") throw new Error("Incremental interpretation boundary unavailable")
  return JSON.parse(value) as T
}
const frontier = (row: Metadata, key: string) => evaluationFrontier(parsed(row.boundary[key]))
const throughSequence = (row: Metadata | null) => row ? integer(row.boundary.through_sequence, 1) : 0
const pins = (row: Metadata): EvaluatorExecutionPins => {
  const keys = ["prepared_batch_id", "request_id", "manifest_sha256", "attempt_id"] as const
  if (keys.some(key => typeof row.boundary[key] !== "string" || !row.boundary[key])) throw new Error("Incremental interpretation preparation unavailable")
  return { batch_id: row.boundary.prepared_batch_id as string, request_id: row.boundary.request_id as string,
    manifest_sha256: row.boundary.manifest_sha256 as string, attempt_id: row.boundary.attempt_id as string }
}
const configMethod = (config: IncrementalInterpretationConfig) => config.method ? parseEvaluatorMethod(config.method) : null
const qualifications = ["idle-is-not-engineering-completion", "method-specific-successful-checkpoints",
  "prepared-input-is-not-inference-authority", "earlier-reports-remain-immutable", "no-original-conversation-injection",
  "inference-uses-existing-qualified-source-route-and-budget-owners", "context-is-delivered-only-through-authorized-S5-readers",
  "model-conclusions-and-source-availability-require-authorized-S5-inspection"]

function mergedParticipation(previous: EvaluationParticipation | undefined, current: EvaluationParticipation | undefined): EvaluationParticipation | undefined {
  if (!previous && !current) return undefined
  const namespace = current?.source_store_id ?? previous!.source_store_id
  if (previous && previous.source_store_id !== namespace) throw new Error("Incremental participant source namespace changed")
  const participants = new Map(current?.participants.map(item => [item.dispatch_id, item]) ?? [])
  for (const prior of previous?.participants ?? []) {
    const next = participants.get(prior.dispatch_id)
    if (!next) { participants.set(prior.dispatch_id, prior); continue }
    const { through: priorThrough, ...priorIdentity } = prior, { through: nextThrough, ...nextIdentity } = next
    if (canonical(priorIdentity) !== canonical(nextIdentity)) throw new Error("Incremental participant identity changed")
    const through = { ...nextThrough }
    for (const key of Object.keys(through) as Array<keyof LearningFrontier>) through[key] = Math.max(through[key], priorThrough[key])
    participants.set(prior.dispatch_id, { ...next, through })
  }
  return { source_store_id: namespace, participants: [...participants.values()],
    unresolved: (current?.unresolved ?? []).filter(item => !participants.has(item.dispatch_id)) }
}

/** A bounded consumer of Stage 3 opportunities. This owns neither a scheduler
 * nor an evidence database. Its pending plans and committed cursor are ordinary
 * EvaluationStore batches. Production deliberately omits execution integration. */
export class IncrementalInterpretation {
  constructor(private readonly automatic: AutomaticLearning, private readonly populations: RetrospectivePopulations,
    private readonly preparation: EvaluatorPreparation, private readonly execution?: EvaluatorExecution,
    private readonly clock = Date.now) {}

  private heads(session: string, config: IncrementalInterpretationConfig) {
    const method = configMethod(config), scope = method ? incrementalInterpretationScope(method) : null
    return { method, scope, head: scope ? this.automatic.history.incrementalHead(session, scope) : null,
      complete: scope ? this.automatic.history.incrementalHead(session, scope, true) : null }
  }
  private lastInterpretation(row: Metadata | null): InterpretationRef | null {
    if (!row) return null
    const previous = parsed<InterpretationRef | null>(row.boundary.previous_interpretation)
    if (row.published_state !== "complete" || row.boundary.kind === "no-eligible-change") return previous
    const prepared = pins(row), record = this.automatic.history.readEvaluatorInterpretation(prepared.batch_id, row.owner_session)
    if (!record) throw new Error("Committed incremental interpretation publication unavailable")
    return { sequence: throughSequence(row), frontier: frontier(row, "through_frontier"), batch_id: prepared.batch_id,
      report_id: record.report.id, report_sha256: record.report.sha256 }
  }

  /** Status and navigation only. The S5 reader independently authorizes its
   * complete source union before disclosing any model conclusion. */
  progress(session: string, config: IncrementalInterpretationConfig) {
    const { method, head, complete } = this.heads(session, config), sequence = throughSequence(complete)
    const current = this.automatic.history.incrementalHead(session, INCREMENTAL_SCOPE, true)
    const pending = head && head.id !== complete?.id ? head : null
    // A status read is not permission to hydrate an earlier S5 report, including
    // its protected report identity/fingerprint. The existing prepared batch is
    // only a selector for the separately authorized interpretation endpoint.
    const previous = complete ? parsed<InterpretationRef | null>(complete.boundary.previous_interpretation) : null
    const interpretation = complete?.boundary.kind === "interpreted"
      ? { sequence, frontier: frontier(complete, "through_frontier"), batch_id: pins(complete).batch_id }
      : previous ? { sequence: previous.sequence, frontier: previous.frontier, batch_id: previous.batch_id } : null
    const state = !config.enabled ? "disabled" : !method || !config.budget_policy ? "blocked" : pending ? pending.state === "blocked" ? "blocked" : "pending"
      : !current ? "empty" : current.sequence <= sequence ? "caught-up" : "waiting"
    return { format: "loom-incremental-interpretation-progress/v1", enabled: config.enabled,
      configured: !!method && !!config.budget_policy, method: method ? { id: evaluatorMethod(method).id,
        model: { provider_id: method.model.provider_id, model_id: method.model.model_id } } : null,
      state, reason: !config.enabled ? "incremental-interpretation-disabled" : !method ? "method-not-configured"
        : !config.budget_policy ? "resource-policy-not-configured" : pending && !this.execution ? "evaluator-execution-authority-unavailable" : pending?.blocked_reason ?? null,
      processed: complete ? { sequence, frontier: frontier(complete, "through_frontier"), batch_id: complete.id } : null,
      interpreted: interpretation ? { ...interpretation, inspect: { operation: "evaluation-interpretation", batch_id: interpretation.batch_id } } : null,
      pending: pending ? { batch_id: pending.id,
        from_sequence: integer(pending.boundary.from_sequence, 0), through_sequence: throughSequence(pending),
        preparation: pending.boundary.kind === "no-eligible-change" ? null : { batch_id: pins(pending).batch_id,
          inspect: { operation: "evaluation-preparation", batch_id: pins(pending).batch_id } } } : null,
      execution_authority: this.execution ? "consumer-connected-not-admitted" : "unavailable", qualifications }
  }

  private async checked(actor: Actor, access: IncrementalInterpretationAccess, signal: AbortSignal) {
    signal.throwIfAborted(); await access.authorize(); signal.throwIfAborted()
    if (this.automatic.sources.isEvaluationSession(actor.session_id)) throw new Error("Learning activity cannot become an incremental engineering subject")
  }
  private priorBatch(row: Metadata | null): string | null {
    if (!row) return null
    return row.published_state === "complete" && row.boundary.kind !== "no-eligible-change"
      ? pins(row).batch_id : parsed<InterpretationRef | null>(row.boundary.previous_interpretation)?.batch_id ?? null
  }
  private async authorized(actor: Actor, access: IncrementalInterpretationAccess, signal: AbortSignal,
    batches: string[], priorBatches: string[] = []) {
    const increments = [...new Set(batches)].map(id => this.automatic.history.incrementDisclosure(id, actor.session_id))
    const interpretations = [...new Set(priorBatches)].map(id => this.automatic.history.evaluatorInterpretationDisclosure(id, actor.session_id))
    const union = new Map<string, EvaluationSourceRef>()
    for (const disclosure of [...increments, ...interpretations]) {
      if (disclosure.source_store_id !== this.automatic.sources.namespace) throw new Error("Incremental interpretation source namespace changed")
      for (const ref of disclosure.source_refs) union.set(canonical(ref), ref)
    }
    if (union.size > EVALUATOR_INTERPRETATION_LIMITS.dependencies) throw new Error("Incremental interpretation dependency union exceeds its bound")
    // Keep source permission distinct from caller/configuration/file access.
    // Both checks run again after asynchronous work; neither grants inference.
    await this.checked(actor, access, signal)
    await access.authorizeSources([...union.values()]); signal.throwIfAborted()
    await this.checked(actor, access, signal)
    for (const disclosure of increments)
      if (this.automatic.history.incrementDisclosure(disclosure.id, actor.session_id).disclosure_sha256 !== disclosure.disclosure_sha256)
        throw new Error("Incremental interpretation source dependencies changed during authorization")
    for (const disclosure of interpretations)
      if (this.automatic.history.evaluatorInterpretationDisclosure(disclosure.batch_id, actor.session_id).disclosure_sha256 !== disclosure.disclosure_sha256)
        throw new Error("Prior interpretation dependencies changed during authorization")
    return { increments, interpretations }
  }
  private previousBody(session: string, row: Metadata): IncrementReportBody {
    let report = this.automatic.history.report(row.id, session)
    // A late, exact learning-purpose receipt may withdraw an original. It does
    // not license skipping a missing engineering source or rewriting its report.
    if (report?.availability !== "available") report = this.automatic.history.incrementalRecoveryReport(row.id, session,
      ref => this.automatic.sources.isEvaluation(ref))
    if (!report) throw new Error("Increment source checkpoint unavailable")
    return this.automatic.checkedIncrementReport(session, row.id, report)
  }
  private checkpointParticipation(session: string, row: Pick<Metadata, "scope_key" | "method" | "source_store_id" | "published_state" | "boundary">) {
    if (row.scope_key !== INCREMENTAL_SCOPE || canonical(row.method) !== canonical(INCREMENTAL_METHOD)
      || row.source_store_id !== this.automatic.sources.namespace || row.published_state !== "complete")
      throw new Error("Incremental participant source checkpoint mismatch")
    const subject = this.automatic.subjects.read(String(row.boundary.subject_id), session, String(row.boundary.subject_sha256))
    if (subject.origin.kind !== "automatic-checkpoint" || canonical(subject.origin.method) !== canonical(INCREMENTAL_METHOD))
      throw new Error("Incremental participant subject origin mismatch")
    if (!subject.participation) {
      if (row.boundary.participation_sha256 !== undefined || row.boundary.participant_through !== undefined)
        throw new Error("Incremental participant checkpoint has no subject")
      return undefined
    }
    const cursors = participantCursors(parsed(row.boundary.participant_through)), processed = processedParticipation(subject, cursors)!
    if (row.boundary.participation_sha256 !== digest(subject.participation)
      || canonical(cursors.map(cursor => cursor.dispatch_id)) !== canonical(processed.participants.map(participant => participant.dispatch_id)))
      throw new Error("Incremental participant checkpoint mismatch")
    return processed
  }
  private dependencyParticipation(session: string, refs: EvaluationSourceRef[], current: EvaluationParticipation | undefined,
    previous: EvaluationParticipation | undefined) {
    const pool = mergedParticipation(previous, current), selected = new Set<string>()
    let complete = true
    const axes: Readonly<Record<string, keyof LearningFrontier>> = { "ledger-record": "ledger", objective: "objectives",
      "objective-link": "objective_links", "review-request": "review_requests", "review-relationship": "review_relationships" }
    for (const ref of refs) {
      if (ref.session_id === session) continue
      const key = axes[ref.kind], position = Number(ref.revision)
      let participant = pool?.participants.find(item => item.session_id === ref.session_id
        && key && Number.isSafeInteger(position) && position > item.after[key] && position <= item.through[key])
      if (!participant) { complete = false; continue }
      while (participant && !selected.has(participant.dispatch_id)) {
        selected.add(participant.dispatch_id)
        participant = pool!.participants.find(item => item.dispatch_id === participant!.parent_dispatch_id)
      }
    }
    return { complete, participation: mergedParticipation(pool ? { source_store_id: pool.source_store_id,
      participants: pool.participants.filter(item => selected.has(item.dispatch_id)), unresolved: [] } : undefined, current) }
  }
  private retainedParticipation(session: string, items: RetainedObservation[], latest: number,
    current: EvaluationParticipation | undefined, origins: Map<string, FrozenCoverage>) {
    let coverage = current
    const axes: Readonly<Record<string, keyof LearningFrontier>> = { "ledger-record": "ledger", objective: "objectives",
      "objective-link": "objective_links", "review-request": "review_requests", "review-relationship": "review_relationships" }
    for (const item of items) {
      if (item.source.session_id === session) continue
      const origin = item.origin
      let saved = origins.get(origin.batch_id)
      if (!saved) {
        const frozen = this.automatic.history.frozenIncrement(origin.batch_id, session)
        saved = { frozen, participation: this.checkpointParticipation(session, frozen) }; origins.set(origin.batch_id, saved)
      }
      const { frozen, participation: processed } = saved
      if (frozen.sequence > latest
        || canonical(frozen.members.find(member => member.key === origin.member_key)?.source_refs[integer(origin.source_index, 0, 31)]) !== canonical(item.source))
        throw new Error("Retained incremental original member binding mismatch")
      if (!processed) throw new Error("Retained incremental participant checkpoint unavailable")
      const key = axes[item.source.kind], position = Number(item.source.revision)
      const participant = processed.participants.find(participant => participant.session_id === item.source.session_id
        && key && Number.isSafeInteger(position) && position > participant.after[key] && position <= participant.through[key])
      if (!participant) throw new Error("Retained incremental original exceeds its participant checkpoint")
      const participants = [participant]
      let parent = participant.parent_dispatch_id
      while (parent !== null) {
        const ancestor = processed.participants.find(participant => participant.dispatch_id === parent)
        if (!ancestor) break
        participants.unshift(ancestor); parent = ancestor.parent_dispatch_id
      }
      coverage = mergedParticipation({ source_store_id: processed.source_store_id, participants, unresolved: [] }, coverage)
    }
    return coverage
  }
  private async plan(actor: Actor, config: IncrementalInterpretationConfig, access: IncrementalInterpretationAccess, signal: AbortSignal,
    state: ReturnType<IncrementalInterpretation["heads"]>): Promise<Metadata | IncrementalInterpretationResult> {
    const { method, scope, complete, head } = state
    if (!method || !scope || !config.budget_policy) throw new Error("Incremental interpretation is not configured")
    integer(config.min_sources, 1, 1000); integer(config.max_age_ms, 0, 86400000); integer(config.min_interval_ms, 0, 86400000)
    const after = throughSequence(complete), window = this.automatic.history.incrementalWindow(actor.session_id, INCREMENTAL_SCOPE,
      { after, limit: INCREMENTAL_INTERPRETATION_LIMITS.checkpoints })
    if (!window.items.length) return { state: complete ? "caught-up" : "empty", reason: null, replayed: true }
    const total = window.items.reduce((sum, item) => sum + integer(item.boundary.new_sources, 0), 0)
    const now = this.clock(), oldest = Date.parse(window.items[0]!.created_at)
    // Null-evidence bookkeeping never dispatches. Otherwise coalesce a bounded
    // oldest prefix by volume OR age; a sustained stream cannot reset this age.
    if (total && total < config.min_sources && now < oldest + config.max_age_ms)
      return { state: "waiting", reason: "coalescing-new-evidence", retry_at: oldest + config.max_age_ms }
    const priorBatch = this.priorBatch(complete)
    const lastPublication = priorBatch ? this.automatic.history.evaluatorInterpretationDisclosure(priorBatch, actor.session_id) : null
    const interval = lastPublication ? Date.parse(lastPublication.report.created_at) + config.min_interval_ms : 0
    if (total && now < interval)
      return { state: "waiting", reason: "minimum-interpretation-interval", retry_at: interval }

    // Select the bounded prefix from dependency metadata. Every original used
    // to validate any selected report, including inherited concerns that later
    // disappear, must be granted before previousBody()/fromSources() can run.
    const prefix: Metadata[] = [], dependencies = new Map<string, EvaluationSourceRef>()
    const previousSubject = complete ? this.automatic.subjects.read(String(complete.boundary.subject_id), actor.session_id,
      String(complete.boundary.subject_sha256)) : null
    if (previousSubject && (previousSubject.origin.kind !== "automatic-checkpoint"
      || canonical(previousSubject.origin.method) !== canonical(complete!.method)
      || canonical(previousSubject.origin.after) !== canonical(frontier(complete!, "from_frontier"))
      || canonical(previousSubject.through) !== canonical(frontier(complete!, "through_frontier"))))
      throw new Error("Incremental interpretation prior subject checkpoint mismatch")
    // The latest successful checkpoint, including no-eligible-change, bounds
    // inherited source coverage. Keep only descriptors needed by this candidate;
    // unrelated prior results must not become a lifetime participant scope.
    let prefixCoverage: EvaluationParticipation | undefined
    for (const row of window.items) {
      const disclosure = this.automatic.history.incrementDisclosure(row.id, actor.session_id)
      if (canonical(disclosure.method) !== canonical(INCREMENTAL_METHOD) || disclosure.published_state !== "complete")
        throw new Error("Incremental interpretation source method mismatch")
      const processed = mergedParticipation(prefixCoverage, this.checkpointParticipation(actor.session_id, row))
      const { participation: coverage, complete: known } = this.dependencyParticipation(actor.session_id, disclosure.source_refs,
        processed, previousSubject?.participation)
      if (coverage && coverage.participants.length + coverage.unresolved.length > INCREMENTAL_INTERPRETATION_LIMITS.participants) {
        if (!prefix.length) throw new Error("Incremental interpretation participant bound exceeded; no evidence was discarded")
        break
      }
      // Late learning attribution can leave an old report dependency outside
      // the previous subject. Isolate that oldest row for the existing authorized
      // withdrawal/origin checks; unknown coverage cannot admit later candidates.
      if (!known && prefix.length) break
      const next = new Map(dependencies)
      for (const ref of disclosure.source_refs) next.set(canonical(ref), ref)
      if (next.size > INCREMENTAL_INTERPRETATION_LIMITS.originals) {
        if (!prefix.length) throw new Error("Incremental interpretation source/context bound exceeded; no evidence was discarded")
        break
      }
      dependencies.clear(); for (const [key, ref] of next) dependencies.set(key, ref)
      prefix.push(row); prefixCoverage = processed
      if (!known) break
    }
    const batchIDs = prefix.map(row => row.id), priorIDs = priorBatch ? [priorBatch] : []
    const admitted = await this.authorized(actor, access, signal, batchIDs, priorIDs)
    const lastModel = this.lastInterpretation(complete)
    const sources = new Map<string, EvaluationSourceRef>(), selected: Metadata[] = [], sourceBatches: Checkpoint["source_batches"] = [],
      origins = new Map<string, FrozenCoverage>()
    let retained: EvaluationSourceRef[] = [], lastBody: IncrementReportBody | null = null, newCount = 0,
      participation: EvaluationParticipation | undefined, processedCoverage: EvaluationParticipation | undefined
    for (const row of prefix) {
      const frozen = this.automatic.history.frozenIncrement(row.id, actor.session_id)
      if (canonical(frozen.method) !== canonical(INCREMENTAL_METHOD) || frozen.published_state !== "complete")
        throw new Error("Incremental interpretation source method mismatch")
      const body = this.previousBody(actor.session_id, row)
      const refs = frozen.members.flatMap(member => member.source_refs).filter(ref => !this.automatic.sources.isEvaluation(ref))
      const next = new Map(sources)
      for (const ref of refs) next.set(canonical(ref), ref)
      const retainedItems = [...body.retained.concerns, ...body.retained.unfinished]
        .filter(item => !this.automatic.sources.isEvaluation(item.source))
      const context = retainedItems.map(item => item.source)
      const union = new Set([...next.keys(), ...context.map(ref => canonical(ref))])
      if (union.size > INCREMENTAL_INTERPRETATION_LIMITS.originals) {
        if (!selected.length) throw new Error("Incremental interpretation source/context bound exceeded; no evidence was discarded")
        break
      }
      origins.set(row.id, { frozen, participation: body.participation })
      const nextProcessed = mergedParticipation(processedCoverage, body.participation)
      const nextParticipation = this.retainedParticipation(actor.session_id, retainedItems, row.sequence,
        nextProcessed, origins)
      if (nextParticipation && nextParticipation.participants.length + nextParticipation.unresolved.length > INCREMENTAL_INTERPRETATION_LIMITS.participants) {
        if (!selected.length) throw new Error("Incremental interpretation participant bound exceeded; no evidence was discarded")
        break
      }
      const report = admitted.increments.find(item => item.id === row.id)?.report
      if (!report) throw new Error("Increment source checkpoint unavailable")
      sources.clear(); for (const [key, ref] of next) sources.set(key, ref)
      newCount += refs.length; retained = context; lastBody = body; selected.push(row)
      participation = nextParticipation && evaluationParticipation(nextParticipation)
      processedCoverage = nextProcessed
      sourceBatches.push({ batch_id: row.id, report_id: report.id, sha256: report.sha256 })
    }
    if (!lastBody || !selected.length) throw new Error("Incremental interpretation prefix unavailable")
    const selectedBatchIDs = selected.map(row => row.id)
    const earlierContext = retained.filter(ref => !sources.has(canonical(ref)))
    for (const ref of retained) sources.set(canonical(ref), ref)
    const last = selected.at(-1)!, from = complete ? frontier(complete, "through_frontier") : { ...EMPTY_LEARNING_FRONTIER }
    // Establish the exact processed checkpoint, not its broader observed upper
    // frontier. A later concurrent append is outside this population forever.
    await this.authorized(actor, access, signal, selectedBatchIDs, priorIDs)
    const subject = this.automatic.subjects.establishAutomatic(actor.session_id, evaluatorMethod(method), from,
      lastBody.through, lastBody.namespace_through ?? lastBody.through, participation ?? null)
    const budget = parseEvaluatorPolicy(config.budget_policy), refs = [...sources.values()]
    let populationID = "", populationSHA = "", preparedPins: EvaluatorExecutionPins | null = null
    const kind = newCount || lastBody.withdrawn_learning_sources.length ? "interpreted" : "no-eligible-change"
    // Withdrawal with no remaining original has no legal S5 population. It is
    // committed as explicit no-inference bookkeeping, never an interpretation.
    const infer = kind === "interpreted" && refs.length > 0
    if (infer) {
      const manifest = this.populations.fromSources(subject, refs)
      manifest.coverage = { ...manifest.coverage, incremental: { from_sequence: after, through_sequence: last.sequence,
        source_batches: sourceBatches, new_sources: newCount, earlier_context_sources: earlierContext.length,
        previous_interpretation: lastModel ? { ...lastModel, relation: "context" } : null,
        question: "Update the current interpretation using this new evidence, retained unresolved work, and selectively authorized earlier reports. Corrections remain part of their original trajectory." } }
      const population = this.automatic.history.freezeRetrospective(actor, manifest)
      await this.populations.validateForPreparation(actor, population, access.resolve)
      await this.authorized(actor, access, signal, selectedBatchIDs, priorIDs)
      const prepared = this.preparation.prepareRetrospective(actor, population, method, budget)
      if (!prepared.issue || prepared.state !== "prepared") throw new Error("Incremental interpretation preparation incomplete")
      preparedPins = { batch_id: prepared.batch_id, request_id: prepared.request_id, manifest_sha256: prepared.manifest_sha256,
        attempt_id: prepared.issue.attempt.attempt_id }
      populationID = population.population_id; populationSHA = population.manifest_sha256
    }
    const members: EvaluationMember[] = []
    for (let index = 0; index < refs.length; index += 32) members.push({ key: "increment:" + index / 32,
      kind: "session", source_refs: refs.slice(index, index + 32) })
    if (!members.length) members.push({ key: "increment:empty", kind: "session", source_refs: [] })
    await this.authorized(actor, access, signal, selectedBatchIDs, priorIDs)
    const batch = this.automatic.history.freeze({ owner_session: actor.session_id, source_store_id: this.automatic.sources.namespace,
      scope_key: scope, method: evaluatorMethod(method), members, expected_previous_batch_id: head?.id ?? null,
      boundary: { kind: infer ? "interpreted" : "no-eligible-change", from_sequence: after, through_sequence: last.sequence,
        from_frontier: canonical(from), through_frontier: canonical(lastBody.through), subject_id: subject.subject_id, subject_sha256: subject.sha256,
        namespace_through: canonical(subject.namespace_frontier ?? lastBody.namespace_through ?? lastBody.through),
        source_batches: canonical(sourceBatches), new_sources: newCount, earlier_context_sources: earlierContext.length,
        previous_interpretation: canonical(lastModel), population_id: populationID, population_sha256: populationSHA,
        prepared_batch_id: preparedPins?.batch_id ?? "", request_id: preparedPins?.request_id ?? "",
        manifest_sha256: preparedPins?.manifest_sha256 ?? "", attempt_id: preparedPins?.attempt_id ?? "",
        method_manifest: canonical(method), budget_policy: canonical(budget) } })
    this.automatic.subjects.recordActivity({ subject_id: subject.subject_id, actor, phase: "preparation", outcome: "succeeded",
      detail: infer ? "Prepared one bounded exact increment; inference still requires qualified execution authority." : "No eligible change requires inference; retained only a deterministic coverage checkpoint." })
    return this.automatic.history.incrementalHead(actor.session_id, scope)!.id === batch.id
      ? this.automatic.history.incrementalHead(actor.session_id, scope)! : { state: "pending", reason: "concurrent-checkpoint" }
  }

  private async commit(actor: Actor, row: Metadata, interpreted: InterpretationRef | null,
    access: IncrementalInterpretationAccess, signal: AbortSignal): Promise<IncrementalInterpretationResult> {
    const prior = parsed<InterpretationRef | null>(row.boundary.previous_interpretation)
    const priorIDs = [...new Set([...(prior ? [prior.batch_id] : []), ...(interpreted ? [interpreted.batch_id] : [])])]
    await this.authorized(actor, access, signal, [row.id], priorIDs)
    const frozen = this.automatic.history.frozenIncrement(row.id, actor.session_id)
    const claim = this.automatic.history.claim(row.id, "incremental-interpretation-" + randomUUID())
    if (claim.status === "complete") return { state: "complete", reason: null, batch_id: row.id, replayed: true, interpretation: interpreted }
    if (claim.status === "busy") return { state: "pending", reason: "checkpoint-claimed", batch_id: row.id, retry_at: claim.lease_until_ms }
    const body: Checkpoint = { format: "loom-incremental-interpretation-checkpoint/v1", kind: row.boundary.kind as Checkpoint["kind"],
      from_sequence: integer(row.boundary.from_sequence, 0), through_sequence: throughSequence(row), through: frontier(row, "through_frontier"),
      ...(typeof row.boundary.namespace_through === "string" ? { namespace_through: evaluationFrontier(parsed(row.boundary.namespace_through)) } : {}),
      subject: { subject_id: String(row.boundary.subject_id), sha256: String(row.boundary.subject_sha256) },
      source_batches: parsed(row.boundary.source_batches), new_sources: integer(row.boundary.new_sources, 0),
      earlier_context_sources: integer(row.boundary.earlier_context_sources, 0), interpretation: interpreted,
      previous_interpretation: parsed(row.boundary.previous_interpretation), processing_complete: true, objective_success: "not-assessed" }
    try {
      for (const member of frozen.members) this.automatic.history.checkpoint(claim.claim, member.key,
        { body: { format: "loom-incremental-interpretation-member/v1", checkpoint: row.id, interpretation: interpreted }, dependencies: [], qualifications })
      await this.authorized(actor, access, signal, [row.id], priorIDs)
      if (interpreted) {
        const current = this.automatic.history.readEvaluatorInterpretation(interpreted.batch_id, actor.session_id)
        if (!current || current.report.id !== interpreted.report_id || current.report.sha256 !== interpreted.report_sha256)
          throw new Error("S5 publication changed before incremental checkpoint")
      }
      this.automatic.history.publish(claim.claim, { body, dependencies: [], qualifications })
      return { state: "complete", reason: null, batch_id: row.id, interpretation: interpreted }
    } catch (error) {
      try { this.automatic.history.release(claim.claim, signal.aborted ? "cancelled" : "checkpoint-publication-failed") } catch { /* A committed publication is immutable, including a lost ACK. */ }
      throw error
    }
  }

  private continuation(actor: Actor, row: Metadata, config: IncrementalInterpretationConfig,
    result: IncrementalInterpretationResult): IncrementalInterpretationResult {
    const latest = this.automatic.history.incrementalHead(actor.session_id, INCREMENTAL_SCOPE, true)
    return result.state === "complete" && latest && latest.sequence > throughSequence(row)
      ? { ...result, retry_at: this.clock() + Math.max(1, row.boundary.kind === "interpreted" ? config.min_interval_ms : 0) } : result
  }

  /** Invoked only by the established Stage 3 opportunity loop. A pending exact
   * request is recovered before considering newly appended evidence. */
  async opportunity(actor: Actor, config: IncrementalInterpretationConfig, access: IncrementalInterpretationAccess,
    signal: AbortSignal): Promise<IncrementalInterpretationResult> {
    if (!config.enabled) return { state: "disabled", reason: "incremental-interpretation-disabled" }
    if (!config.method || !config.budget_policy) return { state: "blocked", reason: !config.method ? "method-not-configured" : "resource-policy-not-configured" }
    await this.checked(actor, access, signal)
    const state = this.heads(actor.session_id, config)
    const planned = state.head && state.head.id !== state.complete?.id ? state.head : await this.plan(actor, config, access, signal, state)
    if (!("boundary" in planned)) return planned
    const row = planned
    const previous = parsed<InterpretationRef | null>(row.boundary.previous_interpretation)
    const priorIDs = previous ? [previous.batch_id] : []
    // Pending work uses only its immutable membership and retained prior
    // interpretation. Later children are not new recovery dependencies.
    await this.authorized(actor, access, signal, [row.id], priorIDs)
    const subject = this.automatic.subjects.read(String(row.boundary.subject_id), actor.session_id, String(row.boundary.subject_sha256))
    const through = frontier(row, "through_frontier"), namespace = typeof row.boundary.namespace_through === "string"
      ? evaluationFrontier(parsed(row.boundary.namespace_through)) : through
    if (subject.origin.kind !== "automatic-checkpoint" || canonical(subject.origin.method) !== canonical(row.method)
      || canonical(subject.origin.after) !== canonical(frontier(row, "from_frontier")) || canonical(subject.through) !== canonical(through)
      || subject.namespace_frontier && (typeof row.boundary.namespace_through !== "string" || canonical(subject.namespace_frontier) !== canonical(namespace))
      || canonical(this.automatic.sources.namespaceThrough(actor.session_id, through, namespace)) !== canonical(namespace))
      throw new Error("Incremental interpretation namespace checkpoint changed")
    if (row.boundary.kind === "no-eligible-change") return this.continuation(actor, row, config, await this.commit(actor, row, null, access, signal))
    if (!this.execution) return { state: "blocked", reason: "evaluator-execution-authority-unavailable", batch_id: row.id }
    const retry = Date.parse(row.updated_at) + integer(config.min_interval_ms, 0, 86400000)
    if (row.state === "blocked" && this.clock() < retry) return { state: "waiting", reason: row.blocked_reason, batch_id: row.id, retry_at: retry }
    const selected = pins(row), start = this.clock()
    const population = this.automatic.history.retrospectivePopulation(String(row.boundary.population_id), actor.session_id)
    if (population.manifest_sha256 !== row.boundary.population_sha256) throw new Error("Incremental interpretation population changed")
    // This also repairs an interrupted preparation write, with the exact saved
    // method and policy. Current configuration never replaces pending inputs.
    await this.populations.validateForPreparation(actor, population, access.resolve)
    await this.authorized(actor, access, signal, [row.id], priorIDs)
    const prepared = this.preparation.prepareRetrospective(actor, population, parsed(row.boundary.method_manifest), parsed(row.boundary.budget_policy))
    if (prepared.batch_id !== selected.batch_id || prepared.request_id !== selected.request_id || prepared.manifest_sha256 !== selected.manifest_sha256
      || prepared.issue?.attempt.attempt_id !== selected.attempt_id) throw new Error("Incremental interpretation preparation changed")
    this.automatic.subjects.recordActivity({ subject_id: String(row.boundary.subject_id), actor, phase: "evaluation", outcome: "started",
      detail: "Attempted the existing qualified execution consumer for the retained exact increment." })
    try {
      const saved = this.automatic.history.readExecution(selected.batch_id, actor.session_id)
      const resumeReservation = saved?.receipts.at(-1)?.execution === "reserved" && !prepared.issue?.attempt.claimant_id
      const completed = saved && !resumeReservation ? await this.execution.recover(actor, selected) : await this.execution.execute(actor, selected, signal)
      signal.throwIfAborted()
      if (completed.receipt.execution !== "completed" || completed.receipt.budget !== "settled") {
        this.automatic.subjects.recordActivity({ subject_id: String(row.boundary.subject_id), actor, phase: "evaluation", outcome: "failed",
          elapsed_ms: Math.max(0, this.clock() - start), detail: "Execution remains " + completed.receipt.execution + "; cursor and frozen input retained." })
        const reason = "evaluator-execution-" + completed.receipt.execution
        try { this.automatic.history.block(row.id, reason) } catch { /* Another checkpoint claimant owns its current state. */ }
        const settling = ["reserved", "admitted", "unknown"].includes(completed.receipt.execution)
          || completed.receipt.execution === "completed"
        return { state: "blocked", reason, batch_id: row.id,
          ...(settling ? { retry_at: this.clock() + Math.max(1000, config.min_interval_ms) } : {}) }
      }
      const publication = await this.execution.publish(actor, selected, signal)
      const interpreted: InterpretationRef = { sequence: throughSequence(row), frontier: frontier(row, "through_frontier"),
        batch_id: selected.batch_id, report_id: publication.report_id, report_sha256: publication.report_sha256 }
      const committed = await this.commit(actor, row, interpreted, access, signal)
      this.automatic.subjects.recordActivity({ subject_id: String(row.boundary.subject_id), actor, phase: "publication", outcome: "succeeded",
        elapsed_ms: Math.max(0, this.clock() - start), detail: "S5 interpretation published and the method checkpoint committed outside the engineering conversation." })
      return this.continuation(actor, row, config, committed)
    } catch (error) {
      this.automatic.subjects.recordActivity({ subject_id: String(row.boundary.subject_id), actor, phase: "evaluation", outcome: signal.aborted ? "cancelled" : "failed",
        elapsed_ms: Math.max(0, this.clock() - start), detail: "Interpretation did not commit: " + (error instanceof Error ? error.message : String(error)).slice(0, 1000) })
      if (signal.aborted) throw error
      const reason = error instanceof Error ? error.message.slice(0, 500) : "incremental-interpretation-failed"
      try { this.automatic.history.block(row.id, reason) } catch { /* A successful concurrent/lost-ACK publication stays committed. */ }
      return { state: "blocked", reason, batch_id: row.id, retry_at: this.clock() + Math.max(1000, config.min_interval_ms) }
    }
  }
}
