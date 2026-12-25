import { HistoryMemo } from "./history-memo.js"
import { requireDormantWriter, withOwnerSnapshots, SemanticReaderUnavailable } from "./semantic-reader.js"
import { nativeInventoryPage } from "./native-inventory.js"
import { startPlacementAdmission, type PlacementStarter } from "./dashboard-placement.js"
import type { SharedReader } from "./placement-reader.js"
import { bindSessionMarkOwner, type NativeSessionRecord, type SessionMarkOwner } from "./session-mark-owner.js"
import { createRootsSourceBridge, latchMessage } from "./roots-source-bridge.js"
import { createSessionRegistry } from "./session-registry.js"
import { createSessionCapture } from "./session-capture.js"
import { reportedChildLookupKey } from "./reported-child-mark.js"
import { composeDashboardOwners, createDashboardRoutes, type DashboardOwners } from "./dashboard-routes.js"
import { hostCapability, hostProfile } from "./host-version.js"
import { preparePageRecording } from "./semantic-domain.js"
import { nativeLedgerReadAuthority, type NativeLedgerReadOwner } from "./semantic-native-read.js"
import { executeSemanticHistory, isSemanticHistoryOperation, semanticHistoryInputSchema, SEMANTIC_HISTORY_HELP } from "./semantic-history.js"
import { localSemanticInputSchema } from "./semantic-meaning.js"
import { SemanticAcknowledgements, executeSemanticRecord, semanticRecordInput, SEMANTIC_RECORD_FIELDS, type SemanticDeployment, type SemanticRecordingOwner } from "./semantic-ack.js"
import { Plugin } from "@opencode/plugin"
import { Database } from "bun:sqlite"
import { sqliteConnection } from "./sqlite-connection.js"
import { SessionWitness } from "./session-witness.js"
import { createHash, randomUUID } from "node:crypto"
import { AsyncLocalStorage } from "node:async_hooks"
import { decodeConfigYaml } from "./config-parser.js"
import { mkdir, open, realpath } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
import { configPaths, loadConfig } from "./config.js"
import { resolveModelPolicy } from "./model-routing.js"
import { registerModelRouting } from "./model-routing-adapter.js"
import { configLoadStatus } from "./config-admission.js"
import { injectInstructions, registry, roleDescriptions, type NativeAgent } from "./agents.js"
import { Observer } from "./context.js"
import { contextSelection, resolveContextSelection, workContext } from "./work-context.js"
import { digest, uid, PROCESSING_LIMITS, type Actor, type Focus } from "./model.js"
import { renderFullHistory } from "./history-renderer.js"
import { HistoryContributorRequired, engineeringHistoryScope, type EngineeringHistoryQuery, type EngineeringHistoryView } from "./engineering-history.js"
import type { EngineeringHistoryOwners } from "./engineering-trajectories.js"
import { renderEngineeringHistoryHTML, renderEngineeringHistoryMarkdown, renderRetrospectivePopulationHTML, renderRetrospectivePopulationMarkdown } from "./engineering-history-dashboard.js"
import { fullThreadMarkdown } from "./response-format.js"
import { createCrossProjectHistory } from "./cross-project-history.js"
import { Store, RECORD_FIELDS, RECORD_KINDS, type SQL, type RecordQuery } from "./store.js"
import { Workspaces } from "./workspaces.js"
import { Learning } from "./learning.js"
import { INCREMENTAL_SCOPE } from "./automatic-learning.js"
import type { EvaluationSourceRef } from "./evaluation-store.js"
import { abortable, EVALUATION_READS, registerAutomaticLearning, type AutomaticLearningRuntime } from "./learning-runtime.js"
import { OBJECTIVE_RELATIONS, type ObjectiveSource, type ObjectivePhase, type ObjectiveRelation, type ObjectiveHistorySelection } from "./objectives.js"
import type { ReviewHistorySelection } from "./review-requests.js"
import { QUESTION_CHOICE_LIMITS, QUESTION_DISPATCH, questionRecipient } from "./collaboration.js"
import { questionRoute, sendQuestion, type NativeModel, type QuestionRoute } from "./question-routing.js"
import { resumeAnswer } from "./answer-resume.js"
import { TOOL_HELP, LOOM_NAMESPACE_HELP } from "./tool-help.js"
import { operationInputSchema, validateOperationInput } from "./tool-input-contracts.js"
import { withToolNavigation } from "./tool-navigation.js"
import { findTraceSource, readSessionExport, traceTimeline } from "./session-trace.js"
import { renderTraceTimelineHTML } from "./trace-timeline-html.js"
import { nativeEvidenceDigest, nativeEvidenceParts, nativeEvidenceSource, type NativeEvidenceField, type NativeEvidenceMatchField } from "./native-evidence.js"
import { retrospectiveProposal, subjectPreviewSelection, type RetrospectiveSourceResolver, type RetrospectivePopulationView } from "./retrospective-populations.js"
import type { SubjectSourceAdmission } from "./learning-sources.js"
import { evaluationTarget, type EvaluationSubjectInput, type EvaluationParticipation } from "./evaluation-subject.js"
import { renderIncrementalLearningHTML, renderIncrementalLearningMarkdown } from "./incremental-learning-view.js"
import { retrospectiveDigest, retrospectiveBudget, RETROSPECTIVE_ORIGINAL_LIMITS, type RetrospectiveManifest, type RetrospectivePopulation } from "./retrospective-contract.js"
import { externalOriginalDescriptor, resolveExternalOriginal } from "./external-originals.js"
import { nativeOriginalDescriptor, resolveNativeOriginal } from "./native-originals.js"
import { retrospectiveSourceView, renderRetrospectiveSourceHTML, renderRetrospectiveSourceMarkdown } from "./retrospective-source-view.js"
import { EvaluatorInterpretations, INTERPRETATION_READS } from "./evaluator-interpretations.js"
import { EVALUATOR_INTERPRETATION_LIMITS } from "./evaluator-publication.js"
import { renderEvaluatorInterpretationHTML, renderEvaluatorInterpretationMarkdown, type EvaluatorInterpretationPage } from "./evaluator-interpretation-view.js"

const ORIGINAL_READ_LIMIT = RETROSPECTIVE_ORIGINAL_LIMITS.reads
const FREEZE_POPULATION_PAGE_LIMIT = RETROSPECTIVE_ORIGINAL_LIMITS.freezePage
// Reserve a fresh owner validation for every selected original and every item
// in the freeze response. Deduplication may reduce work; admission never relies
// on it. Preview presentation (at most 50 items) also fits the same total cap.
const ORIGINAL_SELECTION_LIMIT = RETROSPECTIVE_ORIGINAL_LIMITS.selection

function payload(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object")
  return value as Record<string, unknown>
}
function unwrapped(value: unknown): unknown {
  if (value && typeof value === "object" && "data" in value) return (value as { data: unknown }).data
  return value
}
const NATIVE_SKILL_CONTENT = Object.freeze({ bytes: 131072, parts: 32 })
/** The rendered text of a completed native skill result. The pinned host
 * (@opencode/schema Tool.Result) gives `content` as a string or as an array of
 * `{ type: "text", text }` / `{ type: "file", ... }` parts, and OpenCode 2.5.1
 * completes the skill tool with the array. Only a string or a non-empty array of
 * at most 32 text parts within 128 KiB in total is supported; the parts are joined
 * with no separator. A file part or any other shape is unsupported, not partly read. */
function nativeSkillText(content: unknown): string | undefined {
  const limit = NATIVE_SKILL_CONTENT.bytes
  if (typeof content === "string") return Buffer.byteLength(content, "utf8") <= limit ? content : undefined
  if (!Array.isArray(content) || content.length === 0 || content.length > NATIVE_SKILL_CONTENT.parts) return undefined
  let text = "", bytes = 0
  for (const part of content as unknown[]) {
    if (!part || typeof part !== "object" || (part as { type?: unknown }).type !== "text") return undefined
    const segment = (part as { text?: unknown }).text
    if (typeof segment !== "string" || segment.length > limit) return undefined // UTF-8 is never shorter than the UTF-16 length.
    bytes += Buffer.byteLength(segment, "utf8")
    if (bytes > limit) return undefined
    text += segment
  }
  return text
}
/** Bound diagnostic JSON before reserving it, leaving room for useful context and
 * selection/readback outcomes. All failing sources remain visible as prefixes. */
function contextConfigDiagnostics(errors: string[], maxChars: number): { config_errors?: string[]; config_errors_excerpted?: true } {
  if (!errors.length) return {}
  const allowance = Math.floor(maxChars / 8)
  if (JSON.stringify({ config_errors: errors }).length <= allowance) return { config_errors: errors }
  const diagnostics = { config_errors: errors.map(() => ""), config_errors_excerpted: true as const }
  let low = 0, high = allowance
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    diagnostics.config_errors = errors.map(error => error.slice(0, middle))
    if (JSON.stringify(diagnostics).length <= allowance) low = middle
    else high = middle - 1
  }
  diagnostics.config_errors = errors.map(error => error.slice(0, low))
  return diagnostics
}
function nativeModel(value: unknown): NativeModel | undefined {
  if (value === undefined || value === null) return undefined
  const ref = payload(value)
  if (typeof ref.providerID !== "string" || !ref.providerID ||
      typeof ref.id !== "string" || !ref.id ||
      (ref.variant !== undefined && (typeof ref.variant !== "string" || !ref.variant)))
    throw new Error("OpenCode returned an invalid native model reference")
  return { providerID: ref.providerID, id: ref.id,
    ...(typeof ref.variant === "string" ? { variant: ref.variant } : {}) }
}
function agents(value: unknown): NativeAgent[] {
  const items = unwrapped(value)
  if (!Array.isArray(items)) throw new Error("OpenCode returned an unsupported agent registry shape")
  return items.map(v => { const a = payload(v); if (typeof a.id !== "string") throw new Error("OpenCode agent ID is missing"); return { id: a.id, ...(typeof a.description === "string" ? { description: a.description } : {}) } })
}
const str = { type: "string" } as const
const list = { type: "array", items: str, maxItems: 100 } as const
const num = { type: "integer", minimum: 0 } as const
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false })
const choice = (...values: string[]) => ({ type: "string", enum: values })
const workRefInput = obj({ action_id: str, node_id: str, action_revision: { type: "integer", minimum: 1 }, plan_revision: { type: "integer", minimum: 1 }, hash: str },
  ["action_id", "node_id", "action_revision", "plan_revision", "hash"])
const nullableString = { type: ["string", "null"] }
const artifactRefInput = obj({ locator: str, version: { oneOf: [
  obj({ kind: { const: "git" }, repository: str, object_id: str, path: nullableString }, ["kind", "repository", "object_id", "path"]),
  obj({ kind: { const: "sha256" }, value: str }, ["kind", "value"]),
] }, content_ref: nullableString }, ["locator", "version", "content_ref"])
const reviewRequestInput = obj({
  format: { const: "loom-review-request/v1" }, request_id: str,
  mandate: obj({ question: str, dimensions: list,
    criteria: { type: "array", maxItems: 100, items: obj({ text: str, source_ref: nullableString }, ["text", "source_ref"]) },
    mode: str, inclusions: list, exclusions: list, currentness: { const: "current-at-issue-claim" },
  }, ["question", "dimensions", "criteria", "mode", "inclusions", "exclusions"]),
  intended_recipient: obj({ agent: str, session_id: nullableString }, ["agent", "session_id"]),
  work_revision_policy: choice("frozen-historical", "current-at-issue-claim"),
  members: { type: "array", maxItems: 100, items: obj({ member_id: str,
    work_ref: { anyOf: [workRefInput, { type: "null" }] }, producing_attempt_refs: list,
    artifact_refs: { type: "array", maxItems: 50, items: artifactRefInput },
    prior_review_request_id: nullableString, membership_source_refs: list,
    gaps: { type: "array", maxItems: 100, items: obj({ reason: choice("not-observed", "unsupported-host-boundary",
      "missing-native-field", "opaque-inner-call", "capture-disabled", "capture-failed", "observer-discontinuity",
      "history-unavailable", "compacted", "redacted", "not-authorized", "source-missing", "source-changed",
      "unsupported-version", "processing-limit"), source_ref: nullableString }, ["reason", "source_ref"]) },
  }, ["member_id", "work_ref", "producing_attempt_refs", "artifact_refs", "prior_review_request_id", "membership_source_refs", "gaps"]) },
  rechecks: { type: "array", maxItems: 100, items: obj({ request_id: str, finding_ids: list }, ["request_id", "finding_ids"]) },
  extensions: { type: "object", additionalProperties: true },
}, ["format", "request_id", "mandate", "intended_recipient", "members", "rechecks"])
// Effect imports nested property shapes but cannot import if/then/else.
// Keep conditional constraints on the tool envelope; the full schema and
// review owner enforce the original mandate's policy.
const reviewPolicyRule = (field: "request" | "review") => ({
  if: { required: [field], properties: { [field]: {
    required: ["mandate"], properties: { mandate: { required: ["currentness"] } },
  } } },
  then: { properties: { [field]: { properties: { work_revision_policy: { const: "current-at-issue-claim" } } } } },
  else: { properties: { [field]: { properties: { work_revision_policy: { const: "frozen-historical" } } } } },
})
const contextAttachments = { type: "array", items: { type: "string", maxLength: 2000 }, maxItems: 50 }
const recipientInput = obj({ kind: choice("agent", "role", "dispatcher", "user"), id: str }, ["kind"])
const choiceIDInput = { type: "string", minLength: 1, maxLength: QUESTION_CHOICE_LIMITS.id, pattern: "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$" }
const choicesInput = { type: "array", minItems: 2, maxItems: QUESTION_CHOICE_LIMITS.count,
  items: obj({ id: choiceIDInput, answer: { type: "string", minLength: 1, maxLength: QUESTION_CHOICE_LIMITS.answer, pattern: "\\S" } }, ["id", "answer"]) }
const askInput = { question: str, to_agent: str, recipient: recipientInput, session_id: str, action_id: str, blocking: { type: "boolean" }, context: str, context_attachments: contextAttachments,
  answer_type: choice("text", "multi-choice"), choices: choicesInput,
  reference: obj({ action_id: str, kind: choice("action", "phase", "wave", "task", "subtask"), id: str }, ["action_id", "kind", "id"]), review: reviewRequestInput }
const answerInput = { question_id: str, answer: str, choice_id: choiceIDInput,
  status: choice("cannot-select"), reason: { type: "string", minLength: 1, maxLength: QUESTION_CHOICE_LIMITS.reason, pattern: "\\S" }, context_attachments: contextAttachments }
const bindInput = { question_id: str, respondent_session_id: str }
// The host removes unknown fields from closed objects before execution. Preserve
// them here so Loom's strict operation/method validators reject forged authority.
const preserveInput = (properties: Record<string, unknown>, required: string[] = []) => ({ ...obj(properties, required), additionalProperties: true })
const evaluatorContentRefInput = preserveInput({ locator: { type: "string", maxLength: 2000 }, sha256: { type: "string", pattern: "^[a-f0-9]{64}$" } }, ["locator", "sha256"])
const evaluatorPolicyInput = preserveInput({ id: str, revision: str, sha256: { type: "string", pattern: "^[a-f0-9]{64}$" } }, ["id", "revision", "sha256"])
const evaluatorMethodInput = preserveInput({
  format: { const: "loom-evaluator-method/v1" },
  evaluator: preserveInput({ agent: { const: "evaluator" }, definition: evaluatorContentRefInput }, ["agent", "definition"]),
  audit_skill: preserveInput({ skill: { const: "agent-run-audit" }, definition: evaluatorContentRefInput }, ["skill", "definition"]),
  rubric: evaluatorContentRefInput, instruction_bundle: evaluatorContentRefInput,
  result_format: { const: "loom-evaluator-interpretation/v1" },
  model: preserveInput({ provider_id: str, model_id: str, settings: evaluatorContentRefInput }, ["provider_id", "model_id", "settings"]),
  adapter: preserveInput({ id: str, version: str, profile: evaluatorPolicyInput }, ["id", "version", "profile"]),
  source_policy: evaluatorPolicyInput, route_policy: evaluatorPolicyInput,
}, ["format", "evaluator", "audit_skill", "rubric", "instruction_bundle", "result_format", "model", "adapter", "source_policy", "route_policy"])
// Nested method types live once in the root envelope; operation alternatives
// repeat requiredness without duplicating the complete callable signature.
const evaluatorPrepareInput = { operation: { const: "prepare-evaluation" }, batch_id: str, method: {},
  budget_policy: { anyOf: [evaluatorPolicyInput, { type: "null" }] } }
const subjectTargetInput = preserveInput({ kind: choice("session", "action", "objective"), id: str }, ["kind", "id"])
const subjectCutoffInput = preserveInput({ kind: choice("point-in-time", "recorded-completion"), record_id: str, record: { type: "object", additionalProperties: true } }, ["kind"])
const frontierInput = preserveInput({ ledger: num, objectives: num, objective_links: num, review_requests: num, review_relationships: num },
  ["ledger", "objectives", "objective_links", "review_requests", "review_relationships"])
const populationSelectionInput = preserveInput({ mode: choice("explicit-objective", "explicit-subject"), objective_id: str,
  target: subjectTargetInput, subject_id: str, subject_sha256: str, frontier: frontierInput, namespace_frontier: frontierInput, cutoff: subjectCutoffInput,
  question: { type: "string", minLength: 1, maxLength: 8000 }, through: num,
  owner_boundary: preserveInput({ objective_links: { anyOf: [num, { type: "null" }] }, review_requests: num, review_relationships: num },
    ["objective_links", "review_requests", "review_relationships"]), owner_version: { type: "string", pattern: "^[a-f0-9]{64}$" },
  exclusions: { type: "array", maxItems: 2000, items: preserveInput({ record_id: str, reason: str }, ["record_id", "reason"]) },
}, ["question"])
const frozenPopulationSelectionInput = { ...populationSelectionInput,
  required: ["question", "through", "owner_boundary", "owner_version"],
  description: "Copy the complete selection returned by preview-population; do not reconstruct boundaries or versions.",
}
const workspaceIDInput = { type: "string", minLength: 1, maxLength: 120, pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$" }
// Match String.trim's whitespace set in both ECMAScript and external JSON Schema validators.
const workspaceNonblank = "[^\\u0009-\\u000d\\u0020\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]"
const workspaceTextInput = { type: "string", minLength: 1, maxLength: 2000, pattern: workspaceNonblank }
const specs = [
  { name: "dispatch", description: TOOL_HELP.dispatch, input: obj({ agent: str, description: str, prompt: str, session_id: str }, ["agent", "description", "prompt"]) },
  { name: "agents", description: TOOL_HELP.agents, input: obj({}) },
  { name: "workspace", description: TOOL_HELP.workspace, input: preserveInput({
    operation: choice("create", "list", "get", "acquire", "release", "retain", "handoff", "remove", "reconcile"),
    request_id: workspaceIDInput, workspace_id: workspaceIDInput,
    retention: choice("scratch", "work"), kind: choice("directory", "worktree"),
    purpose: workspaceTextInput, ref: { ...workspaceTextInput, maxLength: 500 },
    action_id: workspaceIDInput, owner_session_id: workspaceIDInput, holder_session_id: workspaceIDInput, include_removed: { type: "boolean" },
    after: { ...num, maximum: Number.MAX_SAFE_INTEGER }, limit: { type: "integer", minimum: 1, maximum: 50 },
    quiescent: { const: true }, reason: workspaceTextInput,
    note: workspaceTextInput, review_after: { type: "string", minLength: 1, maxLength: 40, pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*Z$", format: "date-time" },
    disposition: { ...preserveInput({ kind: choice("discard", "preserved"), reason: workspaceTextInput,
      refs: { type: "array", maxItems: 50, items: workspaceTextInput } }, ["kind", "reason"]),
      propertyNames: { enum: ["kind", "reason", "refs"] } },
    discard_generated: { type: "array", maxItems: 50, items: { ...workspaceTextInput,
      pattern: `^(?=[\\s\\S]*${workspaceNonblank})(?![\\s\\S]*\\\\)(?![\\s\\S]*(?:^|/)(?:\\.|\\.\\.|\\.git)(?:/|$))[^/]+(?:/[^/]+)*$` } },
  }, ["operation"]) },
  { name: "history", description: TOOL_HELP.history, input: preserveInput({
    operation: choice("read", "skill-loads", "subject", "subject-activities", "preview-population", "preview-source", "population", "population-source"), action_id: str, session_id: str, objective_id: str, related: { type: "boolean" },
    selection: populationSelectionInput, subject_id: str, subject_sha256: str, preview_sha256: str, population_id: str, manifest_sha256: str, member_key: str,
    source_offset: { type: "integer", minimum: 0, maximum: 33554432 }, source_limit: { type: "integer", minimum: 2, maximum: 32768 },
    branch_ref: { type: "string", minLength: 1, maxLength: 4096 }, record_id: str,
    match: { type: "string", minLength: 1, maxLength: 200 },
    record_kinds: { type: "array", minItems: 1, maxItems: RECORD_KINDS.length, uniqueItems: true, items: choice(...RECORD_KINDS) },
    verdict: choice("pass", "fail", "inconclusive"), source_session_id: str, node_id: str,
    plan_revision: { type: "integer", minimum: 1 }, has_gaps: { type: "boolean" },
    after: num, through: num, branch_offset: { type: "integer", minimum: 0, maximum: 100000 }, limit: { type: "integer", minimum: 1, maximum: 50 },
    owner_boundary: preserveInput({ objective_links: { anyOf: [num, { type: "null" }] }, review_requests: num, review_relationships: num },
      ["objective_links", "review_requests", "review_relationships"]), owner_version: { type: "string", pattern: "^[a-f0-9]{64}$" },
    connection_cursor: { type: "string", minLength: 1, maxLength: 2048 },
    response_format: choice("json", "markdown", "html"),
  }, ["operation"]) },
  { name: "review", description: TOOL_HELP.review, input: {
    ...preserveInput({ operation: choice("establish-subject", "freeze", "read", "issue", "prepare", "prepare-evaluation", "freeze-population", "relate", "work"), request: reviewRequestInput, request_id: str, authorization_ref: str,
      target: subjectTargetInput, question: { type: "string", minLength: 1, maxLength: 8000 }, cutoff: subjectCutoffInput,
      batch_id: str, method: evaluatorMethodInput, budget_policy: evaluatorPrepareInput.budget_policy,
      population_id: str, manifest_sha256: str, selection: populationSelectionInput, preview_sha256: str,
      after: num, relationship_after: num, issue_after: num, limit: { type: "integer", minimum: 1, maximum: 50 }, member_id: str,
      relationship: choice("observed", "retrieved", "cited", "claimed-inspected", "finding", "correction"),
      source_record_id: str, member_ids: list, supersedes: str }, ["operation"]),
    oneOf: [
      preserveInput({ operation: { const: "establish-subject" }, target: subjectTargetInput, question: str, cutoff: subjectCutoffInput }, ["operation", "target", "question"]),
      preserveInput(evaluatorPrepareInput, ["operation", "batch_id", "method", "budget_policy"]),
      preserveInput({ operation: { const: "prepare-evaluation" }, population_id: str, manifest_sha256: str, method: {},
        budget_policy: evaluatorPrepareInput.budget_policy }, ["operation", "population_id", "manifest_sha256", "method", "budget_policy"]),
      preserveInput({ operation: { const: "freeze-population" }, selection: frozenPopulationSelectionInput,
        preview_sha256: { type: "string", pattern: "^[a-f0-9]{64}$" } }, ["operation", "selection", "preview_sha256"]),
      obj({ operation: { const: "freeze" }, request: reviewRequestInput }, ["operation", "request"]),
      obj({ operation: { const: "read" }, request_id: str, after: num, relationship_after: num, issue_after: num, limit: { type: "integer", minimum: 1, maximum: 50 } }, ["operation", "request_id"]),
      obj({ operation: { const: "prepare" }, request_id: str }, ["operation", "request_id"]),
      obj({ operation: { const: "issue" }, request_id: str, authorization_ref: str, after: num, limit: { type: "integer", minimum: 1, maximum: 50 } }, ["operation", "request_id"]),
      obj({ operation: { const: "relate" }, request_id: str,
        relationship: choice("observed", "retrieved", "cited", "claimed-inspected", "finding", "correction"),
        source_record_id: str, member_ids: list, supersedes: str }, ["operation", "request_id", "relationship", "source_record_id", "member_ids"]),
      obj({ operation: { const: "work" }, request_id: str, member_id: str }, ["operation", "request_id", "member_id"]),
    ],
    allOf: [reviewPolicyRule("request")],
  } },
  { name: "trace", description: TOOL_HELP.trace, input: obj({ operation: choice("timeline", "children", "parts", "source"),
      response_format: choice("json", "html"),
      session_id: str, export_path: { type: "string", minLength: 1, maxLength: 4096 },
      include_text: { type: "boolean" }, limit: { type: "integer", minimum: 1, maximum: 50 },
      access: choice("historical"), message_id: str, part_id: str, tool: { type: "string", minLength: 1, maxLength: 120 },
      fields: { type: "array", minItems: 1, maxItems: 5, uniqueItems: true, items: choice("input", "output", "dispatch", "status", "error") },
      match: { type: "string", minLength: 1, maxLength: 256 },
      match_fields: { type: "array", minItems: 1, maxItems: 5, uniqueItems: true, items: choice("tool", "status", "dispatch", "input", "output") },
      source_sha256: { type: "string", pattern: "^[a-f0-9]{64}$" }, part_sha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
      cursor: { type: "string", minLength: 1, maxLength: 4096 } }, ["operation"]) },
  { name: "insights", description: TOOL_HELP.insights, input: preserveInput({ operation: choice("action", "window", "findings", "learning-progress", "learning-report", "learning-source", ...EVALUATION_READS, ...INTERPRETATION_READS), batch_id: str, member_key: str, report_id: str,
    report_sha256: str, section: choice("overview", "trajectory", "claims", "review_coverage", "gaps", "sources", "prior_interpretations", "summary", "concerns", "unfinished"), response_format: choice("json", "markdown", "html"),
    request_id: str, manifest_sha256: str, attempt_id: str, source_index: num, source_offset: num, source_limit: { type: "integer", minimum: 2, maximum: 32768 }, max_chars: { type: "integer", minimum: 1, maximum: 16000 }, after: { oneOf: [num, { type: "string", maxLength: 4096 }] }, finding_cursor: { type: "string", maxLength: 512 }, action_id: str, before: { type: "integer", minimum: 1 }, limit: { type: "integer", minimum: 1, maximum: 200 }, since_at: str, until_at: str }, ["operation"]) },
  { name: "objective", description: TOOL_HELP.objective, input: obj({
      operation: choice("create", "link", "read", "list", "find"),
      objective_id: str, label: { type: "string", maxLength: 200 }, unit_key: str,
      phase: choice("request", "coordination", "dispatch", "handback", "verification", "corrective-dispatch",
        "continuation", "planned-increment", "requirement-change", "environment-failure", "outcome", "coverage-gap", "link-correction"),
      source_type: choice("native-message", "native-call", "ledger-record", "external-ref", "unavailable"),
      source_id: str, source_session_id: str, source_message_id: str,
      export_path: { type: "string", minLength: 1, maxLength: 4096 },
      confidence: choice("supported", "uncertain"),
      assessment: choice("reported-done", "reported-failed", "pass", "fail", "inconclusive", "confirm", "reject"),
      related_sequence: { type: "integer", minimum: 1 },
      relation: choice(...OBJECTIVE_RELATIONS),
      gap_reason: choice("missing-child", "compacted", "denied-access", "opaque-tool", "missing-source", "unknown"),
      note: { type: "string", maxLength: 800 },
      cursor: { type: "string", minLength: 1, maxLength: 512 },
      limit: { type: "integer", minimum: 1, maximum: 50 }, offset: num,
    }, ["operation"]) },
  { name: "trends", description: TOOL_HELP.trends, input: obj({
      operation: choice("compare"),
      since_at: str, until_at: str, as_of_at: str,
      population: choice("all-linked", "selected"),
      objective_ids: { type: "array", items: str, maxItems: 50 },
      source_type: choice("native-message", "native-call", "ledger-record", "external-ref"),
      unit_key: str,
      group_by: choice("start-month", "unit-key", "source-type", "origin-verification",
        "outcome-author-agent", "instruction-fingerprint", "work-type", "model", "provider",
        "host-revision", "tool-revision", "rubric", "actual-instruction-exposure"),
      cursor: { type: "string", minLength: 1, maxLength: 16000 },
      limit: { type: "integer", minimum: 1, maximum: 20 },
    }, ["operation", "since_at", "until_at", "as_of_at", "population"]) },
  { name: "tweak", description: TOOL_HELP.tweak, input: obj({ operation: choice("propose", "list", "read", "retire", "trial"), id: str, target_kind: choice("skill", "assessment", "qa", "agent"), target_id: str, base_sha256: str, candidate_content: str, hypothesis: str, evidence_refs: { type: "array", items: str, maxItems: 20 }, revised_from: str, trial_before: { type: "integer", minimum: 1 }, observed_sha256: str, observed_effect: choice("promising", "harmful", "neutral", "inconclusive", "not-exercised"), statement: str, offset: { type: "integer", minimum: 0 } }, ["operation"]) },
  { name: "action", description: TOOL_HELP.action, input: obj({ operation: choice("list", "create", "update", "sessions"), action_id: str, title: str, goal: str, state: choice("active", "paused", "completed", "cancelled"), expected_revision: num, offset: num, archived: { type: "boolean" }, cursor: { type: "string", minLength: 1, maxLength: 4096 }, limit: { type: "integer", minimum: 1, maximum: 50 } }, ["operation"]) },
  { name: "plan", description: TOOL_HELP.plan, input: obj({ operation: choice("read", "save"), action_id: str, revision: num, expected_revision: num, nodes: { type: "array", maxItems: 300, items: obj({ id: str, kind: choice("phase", "wave", "task", "subtask"), title: str, parent: str, depends_on: list, outcome: str, context: str, criteria: list, roles: list, skills: list, agent: str }, ["id", "kind", "title"]) } }, ["operation", "action_id"]) },
  { name: "context", description: TOOL_HELP.context, input: obj({ action_id: str, node_id: str, clear: { type: "boolean" }, mode: choice("continuation", "independent"), handoff_id: { type: ["string", "null"] } }) },
  { name: "record", description: TOOL_HELP.record, input: { ...obj({ operation: choice("add", "query", "complete", "reopen", "ask", "answer", "bind-respondent"), view: choice("ledger", "progress", "questions", "inbox", "thread", "full_thread"), response_format: { ...choice("markdown", "json"), description: "Query only. JSON for every query; Markdown only for full_thread (its default)." }, cursor: str, work_ref: workRefInput, ...askInput, ...answerInput, ...bindInput, respondent: str, question_state: choice("open", "answered", "all"), offset: num, action_id: str, node_id: str, kind: choice("claim", "result", "concern", "assessment", "qa"), statement: str, evidence_ids: list, artifact_refs: list, verdict: choice("pass", "fail", "inconclusive"), record_id: str, session_only: { type: "boolean" }, after: num,
      projection: choice("metadata", "fields"), source_session_id: str, through: num,
      fields: { type: "array", minItems: 1, maxItems: RECORD_FIELDS.length, uniqueItems: true, items: choice(...RECORD_FIELDS) },
      record_kinds: { type: "array", minItems: 1, maxItems: RECORD_KINDS.length, uniqueItems: true, items: choice(...RECORD_KINDS) },
      limit: { type: "integer", minimum: 1, maximum: 50 } }, ["operation"]),
    allOf: [
      { if: { properties: { operation: { const: "ask" } } }, then: {
          ...obj({ operation: { const: "ask" }, ...askInput }, ["operation", "question", "blocking"]),
          oneOf: [
            { required: ["to_agent"], not: { anyOf: [{ required: ["recipient"] }, { required: ["session_id"] }] } },
            { required: ["recipient"], not: { anyOf: [{ required: ["to_agent"] }, { required: ["session_id"] }] } },
            { required: ["session_id"], not: { anyOf: [{ required: ["to_agent"] }, { required: ["recipient"] }] } },
          ],
          allOf: [
            { not: { required: ["action_id", "reference"] } },
            { if: { properties: { answer_type: { const: "multi-choice" } }, required: ["answer_type"] },
              then: { required: ["choices"], anyOf: [{ required: ["recipient"] }, { required: ["session_id"] }] },
              else: { not: { required: ["choices"] } } },
          ],
        } },
      { if: { properties: { operation: { const: "answer" } } }, then: {
          ...obj({ operation: { const: "answer" }, ...answerInput }, ["operation", "question_id"]),
          oneOf: [
            { required: ["answer"], not: { anyOf: [{ required: ["choice_id"] }, { required: ["status"] }, { required: ["reason"] }] } },
            { required: ["choice_id"], not: { anyOf: [{ required: ["answer"] }, { required: ["status"] }] } },
            { required: ["status", "reason"], not: { anyOf: [{ required: ["answer"] }, { required: ["choice_id"] }] } },
          ],
        } },
        { if: { properties: { operation: { const: "bind-respondent" } } }, then:
          obj({ operation: { const: "bind-respondent" }, ...bindInput },
            ["operation", "question_id", "respondent_session_id"]) },
      { if: { properties: { view: { const: "full_thread" } }, required: ["view"] }, then: {
        ...obj({ operation: { const: "query" }, view: { const: "full_thread" }, action_id: str, node_id: str, session_id: str, cursor: str, response_format: choice("markdown", "json"),
          limit: { type: "integer", minimum: 1, maximum: 50 } }, ["operation", "view"]),
        oneOf: [{ required: ["action_id"], not: { required: ["session_id"] } }, { required: ["session_id"], not: { anyOf: [{ required: ["action_id"] }, { required: ["node_id"] }] } }],
      } },
      { if: { properties: { response_format: choice("markdown", "json") }, required: ["response_format"] },
        then: { properties: { operation: { const: "query" } } } },
      { if: { properties: { response_format: { const: "markdown" } }, required: ["response_format"] },
        then: { properties: { view: { const: "full_thread" } }, required: ["view"] } },
      { if: { properties: { operation: { const: "add" } }, required: ["operation"] },
        then: { required: ["kind", "statement"], allOf: [
          { if: { properties: { kind: choice("assessment", "qa") }, required: ["kind"] }, then: { required: ["verdict"] } },
        ] } },
      { if: { properties: { operation: { const: "complete" } }, required: ["operation"] }, then: { required: ["work_ref", "statement"] } },
      { if: { properties: { operation: { const: "reopen" } }, required: ["operation"] }, then: { required: ["statement"] } },
      { if: { anyOf: ["projection", "fields", "source_session_id", "record_kinds", "through"].map(field => ({ required: [field] })) },
        then: { properties: { operation: { const: "query" }, view: { const: "ledger" } } } },
      { if: { properties: { projection: { const: "fields" } }, required: ["projection"] }, then: { required: ["record_id", "fields"] } },
      { if: { required: ["fields"] }, then: { properties: { projection: { const: "fields" } }, required: ["projection"] } },
      { if: { properties: { session_only: { const: true } }, required: ["session_only"] },
        then: { properties: { operation: choice("query", "add") }, not: { anyOf: [{ required: ["action_id"] }, { required: ["node_id"] }] } } },
      reviewPolicyRule("review"),
    ] } },
] as const

// Only trusted code composition supplies an owner. The packaged plugin below
// always constructs the default unavailable semantic route. `dashboardPlacement` is
// the same kind of seam for the local site's placement source (ADR-011): the packaged
// plugin always uses the production source, which binds the placement reader.
// `sessionMarksGate` is the third seam of that kind (ADR-014 F3a): whether this composition may carry Session mark capture for the host version it
// runs on. The packaged plugin always uses the release gate, the ADR-012 capability `session-fingerprint-read`, which no profile lists, so every
// installed build is off. Only trusted qualification code outside `src/` passes another (a test pins that no source does).
const releaseSessionMarksGate = (version: unknown) => hostCapability(version, "session-fingerprint-read")
export function createLoomCore(semanticOwner?:SemanticRecordingOwner,semanticReadOwner?:NativeLedgerReadOwner,dashboardPlacement:PlacementStarter=startPlacementAdmission,sessionMarksGate:(version: unknown) => boolean=releaseSessionMarksGate){return Plugin.define({
  id: "loom",
  async setup(ctx) {
    // A real OpenCode host may keep running after plugin setup fails.
    // Register an early pre-transport deny hook BEFORE quota/ledger I/O on
    // any versioned native host. No host/SDK profile is currently qualified
    // for managed routing; unknown future versions must not fail open.
    // Versionless partial test hosts retain their historical setup behavior.
    const guardedHost = typeof ctx.app?.version === "string" && ctx.app.version.length > 0
    let startupDispatch: "deny" | "delegated" | "disabled" = "deny"
    let startupDenial = "LOOM_MODEL_ROUTING_STARTUP_BLOCKED: routing has not completed initialization"
    const startupGuard = guardedHost ? await ctx.session.hook("model.request", () => {
      if (startupDispatch === "deny") throw new Error(startupDenial)
    }) : undefined
    let startupGuardDisposed = false
    const disposeStartupGuard = async () => {
      if (startupGuardDisposed) return
      startupGuardDisposed = true
      await startupGuard?.dispose()
    }
    try {
    const directory = await realpath(ctx.location.directory)
    let marksGate = false
    try { marksGate = sessionMarksGate(ctx.app?.version) === true && semanticOwner === undefined } catch { /* A gate that cannot answer is off. */ }
    const configuredPaths = configPaths(directory)
    const lifetime = new AbortController()
    const getConfig = (signal?: AbortSignal) => loadConfig(configuredPaths, decodeConfigYaml, undefined,
      signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal)
    const xdg = process.env.XDG_STATE_HOME
    const stateHome = xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local", "state")
    const projectScope = digest({ project: ctx.location.project.id, canonical: ctx.location.project.canonical })
    const state = join(stateHome, "loom", "actions-v1", projectScope)
    let filename = join(state, "ledger.sqlite")
    const semanticDeployment:SemanticDeployment={directory,project_id:ctx.location.project.id,workspace_id:ctx.location.workspaceID??null,state_path:filename}
    const semanticAcknowledgements=semanticOwner?new SemanticAcknowledgements():undefined
    let stage = "state-directory"
    let db: Database | undefined, learningDB: Database | undefined
    let actionSQL: SQL, learningSQL: SQL | undefined
    let store: Store, observer: Observer, witness: SessionWitness, learning: Learning | undefined
    let workspaces: Workspaces | undefined
    const historyMemo = new HistoryMemo(12)
    const workspaceManager = () => workspaces ??= new Workspaces(actionSQL, store, { projectScope, projectRoot: directory })
    try {
      // The controlled owner must establish actual deployment exclusion before
      // any protected working state is opened. No flag or inferred host profile.
      if(semanticOwner)await semanticOwner.assertDeployment(semanticDeployment)
      await mkdir(state, { recursive: true, mode: 0o700 })
      stage = "database-file"
      const handle = await open(filename, "a", 0o600); await handle.close()
      stage = "database-path"
      filename = await realpath(filename)
      stage = "database-open"
      db = new Database(filename)
      actionSQL = sqliteConnection(db)
      // Restored mixed/unknown required formats have no qualified production
      // route in this release. Reject before Store initialization or tool registration.
      stage = "store-initialization"
      if(semanticOwner){
        if(filename!==semanticDeployment.state_path || (actionSQL.prepare("PRAGMA user_version").get() as {user_version:number}).user_version!==3)
          throw new SemanticReaderUnavailable()
      }
      // ADR-014 F3a: the private mark objects are installed by the constructor alone, only when the composition's gate is on, and before the witness,
      // the observer or learning exist. Off, the constructor runs exactly the statements it ran before (the fourth argument is absent).
      store = new Store(actionSQL, projectScope, !semanticOwner, marksGate ? { sessionMarks: "install" } : undefined)
      // ADR-005 private witness: attached before any hook or tool can write, and
      // forgotten before the database closes. It only watches; it has no output.
      witness = SessionWitness.start(store)
      lifetime.signal.addEventListener("abort", () => witness.dispose(), { once: true })
      stage = "observer-initialization"
      observer = new Observer(store)
    } catch (error) {
      // Cleanup must not replace the initialization cause. No recovery or retry here.
      try { db?.close(true) } catch { /* Preserve the primary failure. */ }
      throw new Error(`Loom startup failed (stage=${stage}, database=${JSON.stringify(filename)}): ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    // Learning history is optional; corruption must never remove the healthy
    // Action tools, observation capture or the independently guarded routing path.
    let learningStage = "learning-database-file", learningFailure: string | undefined
    let learningFilename = join(state, "learning.sqlite")
    let learningRuntime: AutomaticLearningRuntime | undefined
    try {
      const learningPath = join(state, "learning.sqlite")
      const learningHandle = await open(learningPath, "a", 0o600)
      await learningHandle.close()
      learningStage = "learning-database-open"
      learningFilename = await realpath(learningPath)
      learningDB = new Database(learningFilename)
      learningStage = "learning-initialization"
      learningSQL = sqliteConnection(learningDB)
      learning = new Learning(learningSQL, store, actionSQL)
    } catch (error) {
      learningFailure = learningStage
      try { console.warn(`Loom optional learning unavailable (${learningStage}): ${error instanceof Error ? error.message : String(error)}`) }
      catch { /* Diagnostic sink failure cannot disable core startup or its native deny guard. */ }
      try { learningDB?.close(true) } catch { /* Keep the original learning failure. */ }
      learningDB = undefined
      learningSQL = undefined
      learning = undefined
    }
    const learningStatus = () => learning
      ? { available: true, storage: "separate-project-sqlite", automatic_mutation: false, findings: "historical-read-only", automatic_findings: false, automatic_model_calls: false, automatic_descriptions: learningRuntime?.status() ?? { registered: false } }
      : { available: false, stage: learningFailure ?? "unavailable", automatic_mutation: false,
          note: "Existing Action/record/trace tools and native execution remain available; learning evidence is preserved for operator repair" }
    const requiredLearning = () => {
      if (!learning) throw new Error(`LOOM_LEARNING_UNAVAILABLE: learning subsystem failed at ${learningFailure ?? "unknown"}; existing Action history is still available`)
      return learning
    }
    const database = db, learningDatabase = learningDB
    const lastAgentContent = new Map<string, string>()
    // Scoped to one live plugin instance; never recover a dispatch token from untrusted history.
    const awaitingNativePrompt = new Map<string, { question: string; parent: string; agent: string; bound?: string }>()
    const disposers: Array<{ dispose(): Promise<void> }> = []
    let lastWarning = ""
    const warn = (error: unknown) => {
      try {
        const message = `Loom: ${error instanceof Error ? error.message : String(error)}`
        if (message !== lastWarning) { lastWarning = message; console.warn(message) }
      } catch { /* A failed diagnostic sink never controls native safety or source recording. */ }
    }
    // A plugin instance's location is not necessarily the location of all server events.
    const sessionIsLocal = async (session: Record<string, unknown>) => {
      const location = payload(session.location)
      if (session.projectID !== ctx.location.project.id || typeof location.directory !== "string" || location.workspaceID !== ctx.location.workspaceID) return false
      try { return await realpath(location.directory) === directory } catch { return false }
    }
    // The native record this instance has just read and admitted for a Session, or undefined when it is not this instance's. The one read serves
    // the ownership decision and, when Session marks are on, the capture of the same event (ADR-014 rule 3.1): there is no second host read.
    const ownedNative = async (sessionID: Parameters<typeof ctx.session.get>[0]["sessionID"]): Promise<NativeSessionRecord | undefined> => {
      const session = payload(unwrapped(await ctx.session.get({ sessionID: sessionID })))
      return await sessionIsLocal(session) ? session : undefined
    }
    const owns = async (sessionID: Parameters<typeof ctx.session.get>[0]["sessionID"]) => (await ownedNative(sessionID)) !== undefined
    // ADR-014 F3a Session marks. `markOwner` is absent until the placement source's ONE shared reader has bound AND the Store installed its private
    // objects AND the key loaded; before that, and whenever any of them failed, every capture below is undefined and every write is as without marks.
    let markOwner: SessionMarkOwner | undefined
    const reviewedSqlite = (): string | undefined => {
      const matching = hostProfile(ctx.app?.version)?.builds.filter(build => build.channel === ctx.app?.channel) ?? []
      const versions = new Set(matching.map(build => build.sqliteVersion))
      return versions.size === 1 ? [...versions][0] : undefined
    }
    // ARS-024 section 14.1: ONE roots-source bridge and ONE registry for this plugin lifetime, created here beside the Store and the witness and
    // given to every consumer (F5 capture now; the F4 routes take these same two instances). Creating them runs no statement. The tracking state never
    // decides whether they exist: with tracking off the routes may still use them, and capture calls neither. `placementReader` is the reader slot of
    // ARS-025 section 12.1: the ONE shared reader the placement source bound, filled by `offerReader` below WHETHER OR NOT the mark gate is on (empty
    // until it binds, for good when it does not, and read as empty once it is disposed). `key` is the mark owner's K, from its single `lend()`: it is
    // lent per snapshot and never kept, and it is null whenever there is no owner, the owner is off or its binding failed, which is what keeps the
    // bridge on the placement-only read (section 12.3).
    let placementReader: SharedReader | undefined
    // The placement source's latch is said once for this lifetime (ADR-011 section 4, "Complete latch set"), whoever finds it first: the binding of a reader that was
    // already latched at birth (its own `engine.failure`, e.g. a probe connection that could not be closed), or the bridge, when a read of a bound reader latches.
    // A reader that latched at birth answers every later read with the one word "latched", so without this the bridge would say a second, less informative line.
    let latchSaid = false
    const sayLatch = (message: string) => { if (!latchSaid) { latchSaid = true; warn(message) } }
    const rootsBridge = createRootsSourceBridge({
      reader: () => placementReader && placementReader.state() !== "disposed" ? placementReader : undefined,
      projectID: ctx.location.project.id, store: actionSQL, contain: () => store.containUnclosedTransaction(), key: () => markOwner?.lend()?.key ?? null,
      report: sayLatch, contradiction: () => placement.contradiction(),
    })
    const sessionRegistry = createSessionRegistry({ signal: lifetime.signal, ledgerBoundary: rootsBridge.ledgerBoundary })
    const crossProject = createCrossProjectHistory({
      directory: join(stateHome, "loom"), scope: projectScope, store, signal: lifetime.signal,
      reader: () => semanticOwner ? undefined : placementReader,
      list: async query => payload(await ctx.session.list(query)),
      get: async sessionID => payload(unwrapped(await ctx.session.get({ sessionID }))),
    })
    const withOrigin = crossProject.withOrigin
    const capture = createSessionCapture({ registry: sessionRegistry, source: rootsBridge.source, witness, owner: () => markOwner, withOrigin })
    // ARS-025 section 12.1: the dashboard routes' owners, built ONCE, when the placement reader binds (`composeOwners`, below). Until then, and for good when it
    // does not bind, every route answers unavailable.
    let dashboardOwners: DashboardOwners | undefined
    const bindMarkOwner = (reader: SharedReader) => {
      if (markOwner) return
      const hostVersion = ctx.app?.version, sqliteVersion = reviewedSqlite()
      if (typeof hostVersion !== "string" || sqliteVersion === undefined) return // No reviewed engine for this host: unqualified, so off.
      markOwner = bindSessionMarkOwner({ qualification: { capability: "session-fingerprint-read", hostVersion, sqliteVersion },
        store, reader, projectID: ctx.location.project.id, lifetime: lifetime.signal })
    }
    // ARS-025 section 12.1: the placement source's one callback. The reader slot is filled first, always; only the mark gate decides whether the SAME reader
    // is also offered to the mark owner, so a throw there (contained by the source) cannot empty the slot.
    const offerReader = (reader: SharedReader) => {
      placementReader = reader
      // A reader bound already latched says why now, once: nothing asks it a question until a request names a Session, and an empty request never does.
      const born = reader.engine?.failure
      if (born !== undefined && born !== "disposed") sayLatch(latchMessage(born))
      if (marksGate) bindMarkOwner(reader)
      dashboardOwners = composeOwners()
    }
    const checkedSession = async (sessionID: string) => {
      const session = payload(unwrapped(await ctx.session.get({ sessionID: sessionID })))
      if (session.id !== sessionID || !await sessionIsLocal(session))
        throw new Error("Session is not in this Loom project/workspace/location")
      return session
    }
    // A reminder is a bounded, permission-gated read, never a cleanup decision.
    // Direct native children cover unscoped work without inventing Action links.
    const workspaceReminder = async (sessionID: string, agent: string, focus?: Focus) => {
      if (focus && contextSelection(focus).context_mode === "independent") return undefined
      if (!workspaceManager().hasOpen()) return undefined
      const session = await checkedSession(sessionID)
      if (session.parentID !== undefined) return undefined
      const agents = unwrapped(await ctx.agent.list())
      if (!Array.isArray(agents) || !agents.some(value => {
        const native = payload(value)
        return native.id === agent && (native.mode === "primary" || native.mode === "all")
      })) return undefined
      await ctx.permission.assert({ action: "loom.workspace.read", resources: [filename], sessionID, agent,
        metadata: { purpose: "managed-workspace-reminder", operation: "list" } })
      lifetime.signal.throwIfAborted()
      const native = payload(await ctx.session.list({ project: ctx.location.project.id, directory, parentID: sessionID, limit: 50 }))
      if (!Array.isArray(native.data) || native.data.length > 50) throw new Error("Workspace reminder child inventory is unavailable")
      const children: string[] = []
      for (const value of native.data) {
        const child = payload(value)
        if (typeof child.id === "string" && child.parentID === sessionID && await sessionIsLocal(child)) children.push(child.id)
      }
      if ((await checkedSession(sessionID)).parentID !== undefined) return undefined
      lifetime.signal.throwIfAborted()
      const summary = workspaceManager().summary(sessionID, focus, 3, children)
      if (!summary.items.length) return undefined
      const notice = { items: summary.items.map(item => ({ id: item.id, purpose: item.purpose.slice(0, 120),
        retention: item.retention, state: item.state, registered_uses: item.holders.length,
        cleanup_due: item.cleanup_due, review_due: item.review_due })), more: summary.more,
        child_inventory_partial: typeof payload(native.cursor).next === "string",
        guidance: "Inspect with loom_workspace get/list. Release only stopped uses; preserve required results before removal. Session end, age and completion do not authorize deletion. This is a bounded reminder, not a complete inventory." }
      while (JSON.stringify(notice).length > 1200 && notice.items.length) { notice.items.pop(); notice.more = true }
      return notice
    }
    // Purpose discovery belongs to learning admission, never foreground
    // instructions or source capture. This read-only walk is also safe for a
    // preview: native parent identity alone cannot prove a child's work purpose.
    const engineeringInvocation = new AsyncLocalStorage<string>()
    type LearningPermissionObservation = { sessionID: string; agent?: string; action: string; effect: string;
      source?: { type: "tool"; messageID: string; id: string } }
    // Native 2.4.2 keeps inner invocation IDs unique but rewrites an explicitly
    // supplied permission source to the owning Code Mode invocation. Scope our
    // observer to the registered operation; ambient hook state can cross siblings.
    const learningPermissionInvocation = new AsyncLocalStorage<(event: LearningPermissionObservation) => void>()
    const awaitingEngineeringPrompt = new Map<string, { dispatch: string; text: string }>()
    const learningSessionPurpose = async (sessionID: string, signal?: AbortSignal) => {
      signal?.throwIfAborted()
      if (!learning) throw new Error("Learning Session purpose unavailable")
      const chain: Array<{ child_session_id: string; native_parent_session_id: string }> = [], visited = new Set<string>()
      if (learning.automatic.sources.isEvaluationSession(sessionID)) return { purpose: "learning" as const, descendants: chain }
      let current = sessionID
      const nativeSession = (id: string) => signal ? abortable(checkedSession(id), signal) : checkedSession(id)
      let native = await nativeSession(current)
      if (learning.automatic.dispatches.isEngineeringSession(sessionID)) {
        // A Session name or native parent is not the binding. Its eligible
        // originals are separately restricted to exact owned dispatch ranges.
        return { purpose: "engineering" as const, descendants: [] }
      }
      for (let depth = 0; depth < 32; depth++) {
        signal?.throwIfAborted()
        if (visited.has(current)) throw new Error("Learning Session ancestry cycle")
        visited.add(current)
        if (native.parentID === undefined)
          return { purpose: chain.length ? "unknown" as const : "engineering" as const, descendants: [] }
        const parent = uid(native.parentID, "native parent Session")
        native = await nativeSession(parent)
        signal?.throwIfAborted()
        chain.push({ child_session_id: current, native_parent_session_id: parent })
        if (learning.automatic.sources.isEvaluationSession(parent))
          return { purpose: "learning" as const, descendants: chain.reverse() }
        current = parent
      }
      throw new Error("Learning Session ancestry exceeds 32 ancestors")
    }
    const classifyLearningSession = async (sessionID: string, signal: AbortSignal) => {
      const active = learning?.automatic.dispatches.active(sessionID)
      if (active) {
        // Recovery/settlement is worker-admitted and deadline bounded. No new
        // ancestry or history lookup runs on ordinary foreground instructions.
        const native = await abortable(checkedSession(sessionID), signal), time = payload(native.time)
        if (!active.input_message_id || !["succeeded", "failed", "interrupted"].includes(String(native.outcome))
          || typeof time.busy !== "number" || typeof time.idle !== "number" || time.idle < time.busy
          || time.idle < Date.parse(active.created_at)) throw new Error("Engineering dispatch has not reached a native terminal boundary")
        const context = unwrapped(await abortable(ctx.session.context({ sessionID: sessionID as Parameters<typeof ctx.session.context>[0]["sessionID"] }), signal))
        if (!Array.isArray(context) || context.length > 10000) throw new Error("Engineering dispatch input readback unavailable")
        const original = context.map(payload).filter(message => message.id === active.input_message_id && message.type === "user")
        if (original.length !== 1 || typeof original[0]!.text !== "string"
          || createHash("sha256").update(original[0]!.text as string).digest("hex") !== active.prompt_sha256)
          throw new Error("Engineering dispatch original input unavailable or changed")
        signal.throwIfAborted()
        const settled = learning!.automatic.dispatches.settle(sessionID, active.input_message_id)
        if (!settled) throw new Error("Engineering descendants remain unresolved")
        learningRuntime?.notify(settled.parent_session_id)
      }
      const classification = await learningSessionPurpose(sessionID, signal)
      if (classification.purpose === "unknown") throw new Error("Native child learning purpose is unestablished")
      signal.throwIfAborted()
      for (const relationship of classification.descendants) learning!.automatic.subjects.registerSessionDescendant(relationship)
    }
    // Same-project Sessions are not automatically one user's work. Child discovery
    // is restricted to the caller's bounded native parent/child tree.
    const familyRoot = async (sessionID: string): Promise<string> => {
      const visited = new Set<string>()
      let current = sessionID
      for (let depth = 0; depth < 32; depth++) {
        if (visited.has(current)) throw new Error("Session ancestry cycle")
        visited.add(current)
        const session = await checkedSession(current)
        if (typeof session.parentID !== "string") return current
        current = session.parentID
      }
      throw new Error("Session ancestry exceeds 32 ancestors")
    }
    const focusFor = (input: Record<string, unknown>, session: string): Focus | undefined => {
      if (input.action_id !== undefined) return { action_id: String(input.action_id), ...(input.node_id !== undefined ? { node_id: String(input.node_id) } : {}) }
      if (input.node_id !== undefined) throw new Error("node_id requires action_id")
      const saved = store.selected(session)
      return saved ? { action_id: saved.action_id, ...(saved.node_id === undefined ? {} : { node_id: saved.node_id }) } : undefined
    }
    let routingStatus: "disabled" | "not-connected" | "initial-only" | "blocked-config" = "not-connected"
    try {
      const routing = await registerModelRouting(ctx, () => getConfig(), disposers, lifetime.signal)
      routingStatus = routing.status
      disposers.push(await ctx.session.hook("prompt", async event => {
        if (!learning) return
        const pending = awaitingEngineeringPrompt.get(event.sessionID)
        const active = learning.automatic.dispatches.active(event.sessionID)
        if (!pending) {
          if (active) learning.automatic.dispatches.uncertain(active.dispatch_id, "off-route-input-during-dispatch")
          return
        }
        if (engineeringInvocation.getStore() !== pending.dispatch || event.prompt.text !== pending.text) {
          learning.automatic.dispatches.uncertain(pending.dispatch, "native-input-invocation-unproven")
          throw new Error("Engineering input does not belong to the exact owned dispatch")
        }
        learning.automatic.dispatches.prompt(pending.dispatch, event.sessionID, event.messageID)
        awaitingEngineeringPrompt.delete(event.sessionID)
      }))
      // Native subagent owns depth and permission checks. Its prompt hook supplies
      // the exact child identity BEFORE OpenCode can admit that child's input.
      disposers.push(await ctx.session.hook("prompt", async event => {
        const token = /(?:^|\n)Loom OQ dispatch token: ([0-9a-f-]{36})(?:\n|$)/.exec(event.prompt.text)?.[1]
        const pending = token ? awaitingNativePrompt.get(token) : undefined
        if (!pending) return
        if (pending.bound) throw new Error("OQ recipient has already been bound")
        const child = payload(unwrapped(await ctx.session.get({ sessionID: event.sessionID })))
        if (child.id !== event.sessionID || child.parentID !== pending.parent ||
            child.agent !== pending.agent || !await sessionIsLocal(child))
          throw new Error("Native OQ prompt recipient is not the intended local child")
        store.collaboration.bindRespondent(pending.question, event.sessionID, pending.agent, undefined, markOwner?.origin())
        pending.bound = event.sessionID
      }))
      // This observes native decisions without changing effects, grants or rules.
      // Older/missing capabilities and audit failures cannot disable foreground
      // instructions, ordinary tools, or the append-only native observer.
      if (learning) try {
        disposers.push(await ctx.permission.hook("evaluate", event => {
          try { learningPermissionInvocation.getStore()?.(event) }
          catch (error) { warn(error) }
        }))
      } catch { warn("Native permission wrapper correlation unavailable; inner learning activity remains independently audited") }
      disposers.push(await ctx.tool.transform(editor => {
        editor.namespace({ name: "loom", description: LOOM_NAMESPACE_HELP })
        for (const spec of specs) editor.add({
          name: spec.name, description: semanticOwner&&semanticReadOwner&&spec.name==="history"?spec.description+" "+SEMANTIC_HISTORY_HELP:spec.description,
          input: (semanticOwner&&semanticReadOwner&&spec.name==="history"?semanticHistoryInputSchema(operationInputSchema(spec.name,spec.input)):operationInputSchema(spec.name, semanticOwner&&spec.name==="record"?{
            ...spec.input,properties:{...(spec.input.properties as Record<string,unknown>),semantic:localSemanticInputSchema},
            allOf:[...("allOf" in spec.input?spec.input.allOf:[]),{if:{required:["semantic"]},then:{properties:{operation:{const:"add"}},propertyNames:{enum:SEMANTIC_RECORD_FIELDS}}}]
          }:spec.input)) as Parameters<typeof editor.add>[0]["input"],
          options: { namespace: "loom", codemode: true },
          execute: async (raw, toolContext) => {
            const entry = capture.enter() // ARS-024 section 14.3 step 1: immediately before the entry read of the caller's native record.
            const callerNative = await ownedNative(toolContext.sessionID)
            if (!callerNative) throw new Error("This Loom instance does not own the Session location")
            const input = payload(raw), actor: Actor = { session_id: toolContext.sessionID, agent: toolContext.agent }
            // ADR-014 rules 3.1 and 3.5: the capture of the ACTOR's own write, from the native record read above and computed synchronously as the argument
            // of the one synchronous Store call (never earlier, never across an await). The caller's own `action_id` decides explicit versus implicit.
            // A write with no ledger row (create, select, Plan save) takes its author from its own snapshot and issues nothing; a witness-bound write goes through
            // `entry.bound`, which takes ONE snapshot for the mark and the issued read, and the event's one observation goes to the first of them (section 14.3).
            const authorMarks = () => entry.direct(actor.session_id, callerNative).author()
            const provenance = input.action_id !== undefined ? "explicit" as const : "implicit" as const
            if(spec.name==="history"&&isSemanticHistoryOperation(input.operation)){
              if(!semanticOwner||!semanticReadOwner||!semanticAcknowledgements)throw new SemanticReaderUnavailable()
              const read=nativeLedgerReadAuthority(ctx,toolContext,store,semanticDeployment,semanticAcknowledgements,semanticReadOwner,lifetime.signal)
              return {content:await executeSemanticHistory(store,semanticAcknowledgements,read.invocation,read.authority,read.signal,input)}
            }
            if(spec.name==="record"&&Object.hasOwn(input,"semantic")){
              if(!semanticOwner||!semanticAcknowledgements)throw new SemanticReaderUnavailable()
              const record=semanticRecordInput(input)
              const invocation={actor,message_id:toolContext.messageID,call_id:toolContext.id,
                location:semanticDeployment,store_instance_id:semanticAcknowledgements.instance}
              const authority=semanticOwner.forInvocation(invocation)
              const signal=AbortSignal.any([toolContext.signal,lifetime.signal])
              const native=semanticReadOwner?.github?nativeLedgerReadAuthority(ctx,toolContext,store,semanticDeployment,semanticAcknowledgements,semanticReadOwner,lifetime.signal,"record-reference",signal):undefined
              const content=await executeSemanticRecord(store,semanticAcknowledgements,invocation,
                ()=>input.session_only===true?undefined:focusFor(input,actor.session_id),record,authority,signal,async(refs,admission)=>{
                  const read=native??nativeLedgerReadAuthority(ctx,toolContext,store,semanticDeployment,semanticAcknowledgements,semanticReadOwner,lifetime.signal,"record-reference",signal)
                  return preparePageRecording(store,read.authority,read.signal,refs,admission)
                },native?.authority)
              return {content}
            }
            if (spec.name === "record" && input.operation === "add") requireDormantWriter(input)
            const activityPhase = spec.name === "history" && ["subject", "subject-activities", "preview-population", "preview-source", "population", "population-source"].includes(String(input.operation)) ? "evidence-retrieval"
              : spec.name === "insights" && ([...EVALUATION_READS, ...INTERPRETATION_READS] as readonly unknown[]).includes(input.operation)
                || spec.name === "insights" && /^learning-/.test(String(input.operation)) ? "evidence-retrieval"
              : spec.name === "review" && ["establish-subject", "freeze-population", "prepare-evaluation"].includes(String(input.operation)) ? "preparation" : null
            let activitySubject: string | undefined, activityBytes = 0, activityOutcome: "succeeded" | "failed" | "cancelled" = "failed"
            let activityCapture = false
            const activityStarted = Date.now()
            const auditActivity = (outcome: "started" | "succeeded" | "failed" | "cancelled") => {
              if (!activityCapture || !activityPhase || !learning) return
              // Operational audit is separate from the pure preview renderer.
              // A preview never needs to create an objective, subject or frozen population.
              const record = () => learning!.automatic.subjects.recordActivity({ ...(activitySubject ? { subject_id: activitySubject } : {}), actor,
                invocation: { session_id: actor.session_id, message_id: toolContext.messageID, call_id: toolContext.id },
                phase: activityPhase, outcome, returned_bytes: activityBytes, elapsed_ms: Math.max(0, Date.now() - activityStarted),
                detail: spec.name + ":" + String(input.operation) })
              if (spec.name === "history" && ["preview-population", "preview-source"].includes(String(input.operation))) {
                try { record() } catch { warn("Preview audit unavailable; preview remains read-only and source authorization still applies") }
              } else record()
            }
            let permissionWrapper: string | undefined
            const observeLearningPermission = (event: LearningPermissionObservation) => {
              const source = event.source
              if (!activityCapture || !activityPhase || !learning || permissionWrapper !== undefined
                || event.action !== "read" || event.sessionID !== toolContext.sessionID || event.agent !== toolContext.agent
                || source?.type !== "tool" || source.messageID !== toolContext.messageID || source.id === toolContext.id) return
              if (!observer.noteLearningInvocation({ ...toolContext, id: source.id })) return
              // One bounded binding per owned call, persisted before the native
              // assertion returns and before subject selection/freezing can run.
              // Inner activity keeps its actual identity, outcome and bytes.
              permissionWrapper = source.id
              learning.automatic.subjects.recordActivity({ actor,
                invocation: { session_id: actor.session_id, message_id: source.messageID, call_id: source.id },
                phase: activityPhase, outcome: event.effect === "deny" ? "denied" : "started", returned_bytes: 0, elapsed_ms: 0,
                detail: "native-permission-wrapper/v1 " + JSON.stringify({ tool: spec.name, operation: input.operation,
                  inner: { session_id: actor.session_id, message_id: toolContext.messageID, call_id: toolContext.id } }) })
            }
            return learningPermissionInvocation.run(observeLearningPermission, async () => {
            try {
            validateOperationInput(spec.name, input, spec.input)
            const snapshot = await getConfig(toolContext.signal)
            activityCapture = snapshot.errors.length === 0 && snapshot.config.ledger.capture === "automatic"
            if (activityCapture && activityPhase) {
              if (spec.name === "history" && ["preview-population", "preview-source"].includes(String(input.operation))) {
                try { observer.noteLearningInvocation(toolContext) }
                catch { warn("Preview wrapper audit unavailable; preview remains read-only and source authorization still applies") }
              } else observer.noteLearningInvocation(toolContext)
            }
            auditActivity("started")
            lifetime.signal.throwIfAborted()
            toolContext.signal.throwIfAborted()
            const diagnostics = spec.name === "context" ? contextConfigDiagnostics(snapshot.errors, snapshot.config.context.max_chars)
              : snapshot.errors.length ? { config_errors: snapshot.errors } : {}
            // New evidence views use independently grantable native read resources.
            // One final assertion covers the entire union, including export files.
            // This observes native policy; it is not a qualified atomic transfer fence.
            const evidenceResources = new Set<string>()
            const evidenceSessions = new Set<string>([actor.session_id])
            const interpretationRead = spec.name === "insights" && (INTERPRETATION_READS as readonly unknown[]).includes(input.operation)
            const interpretationUnavailable = (error: unknown): never => {
              if (!interpretationRead) throw error
              // Preserve the actual cancellation reason, not an unrelated
              // source exception that happened to race with cancellation.
              lifetime.signal.throwIfAborted(); toolContext.signal.throwIfAborted()
              throw new Error("Evaluator interpretation unavailable; check current source permissions or reduce the report-list limit")
            }
            const serializeEvidence = (render: () => string): string => {
              try { return render() } catch (error) { return interpretationUnavailable(error) }
            }
            // These observations belong to this invocation only. A report's
            // complete union is authorized again after source validation, then
            // once more over the exact serialized response immediately before
            // return. Other historical tools retain their existing read gates.
            const interpretationGrants = new Set<string>()
            const interpretationSessions = new Map<string, Record<string, unknown>>()
            // uid permits ':' in native identities. Encode components so an ID
            // cannot impersonate resource separators or another exact tuple.
            const evidenceID = (value: unknown, label: string) => encodeURIComponent(uid(value, label))
            let evidenceSourceCheck: (() => Promise<void>) | undefined
            const assertEvidence = async (resources: string[], viewSha256?: string) => {
              await ctx.permission.assert({ action: "read", resources,
                sessionID: toolContext.sessionID, agent: toolContext.agent,
                source: { type: "tool", messageID: toolContext.messageID, id: toolContext.id },
                metadata: { purpose: "historical-engineering-evidence", recipient_session_id: actor.session_id,
                  ...(viewSha256 ? { view_sha256: viewSha256 } : {}) } })
              lifetime.signal.throwIfAborted(); toolContext.signal.throwIfAborted()
              if (interpretationRead) for (const resource of resources) interpretationGrants.add(resource)
            }
            const sourceEvidenceResources = (scope: string, views: string[], inspect: string[] = []) => [
              `loom:evidence:discover:${scope}`,
              ...views.map(view => `loom:evidence:disclose:${scope}:view:${view}:recipient:${evidenceID(actor.session_id, "recipient Session")}`),
              ...inspect.map(view => `loom:evidence:inspect:${scope}:view:${view}`),
            ]
            const addInterpretationEvidence = async (resources: string[]) => {
              const pending = [...new Set(resources)].filter(resource => !interpretationGrants.has(resource))
              for (const resource of resources) evidenceResources.add(resource)
              if (pending.length) await assertEvidence(pending)
            }
            const beginEvidence = async (scope: string, views: string[], inspect: string[] = []) => {
              const discovery = `loom:evidence:discover:${scope}`
              // Do not look up the target, return a cursor, or count its records first.
              if (!interpretationRead || !interpretationGrants.has(discovery)) await assertEvidence([discovery])
              const resources = sourceEvidenceResources(scope, views, inspect)
              if (interpretationRead) { await addInterpretationEvidence(resources); return }
              for (const resource of resources) evidenceResources.add(resource)
              await assertEvidence([...evidenceResources])
            }
            const evidenceSession = async (id: string, fresh = false) => {
              try {
                if (interpretationRead && !fresh && interpretationSessions.has(id)) return interpretationSessions.get(id)!
                const session = await checkedSession(id)
                if (interpretationRead) interpretationSessions.set(id, session)
                return session
              }
              catch { throw new Error("Evidence source unavailable in the authorized scope") }
            }
            const authorizeCompletionSource = async (source: { id: string; session_id?: string }) => {
              const sourceSession = uid(source.session_id, "completion source Session")
              await beginEvidence(`session:${evidenceID(sourceSession, "source Session")}:record:${evidenceID(source.id, "completion record")}`,
                ["record-full"], ["record-full"])
              await evidenceSession(sourceSession); evidenceSessions.add(sourceSession)
            }
            const authorizeRecordedCompletion = async (target: EvaluationSubjectInput["target"], recordID: unknown) => {
              const source = requiredLearning().automatic.sources.recordedCompletionScope(target, uid(recordID, "completion record"))
              await authorizeCompletionSource(source)
              return source
            }
            const authorizeReview = async () => {
              // The native source-file read owner is the existing authority for
              // this private projection. Project membership or an intended
              // recipient name alone cannot grant access to request metadata.
              await ctx.permission.assert({ action: "read", resources: [filename],
                sessionID: toolContext.sessionID, agent: toolContext.agent,
                source: { type: "tool", messageID: toolContext.messageID, id: toolContext.id } })
              lifetime.signal.throwIfAborted()
              toolContext.signal.throwIfAborted()
              await checkedSession(actor.session_id)
            }
            const authorizePreparedReview = async (raw: unknown) => {
              const submitted = payload(raw)
              let existing: ReturnType<Store["reviews"]["getRequest"]> | undefined
              if (typeof submitted.request_id === "string") {
                try { existing = store.reviews.getRequest(actor, submitted.request_id) }
                catch (error) { if (!(error instanceof Error) || !("code" in error) || error.code !== "not-authorized") throw error }
              }
              if (existing?.extensions?.classification !== "evaluator-preparation"
                && (submitted.extensions === undefined || payload(submitted.extensions).classification !== "evaluator-preparation")) return
              await ctx.permission.assert({ action: "read", resources: [learningFilename], sessionID: toolContext.sessionID, agent: toolContext.agent,
                source: { type: "tool", messageID: toolContext.messageID, id: toolContext.id } })
              lifetime.signal.throwIfAborted(); toolContext.signal.throwIfAborted()
              await checkedSession(actor.session_id)
              if (!existing) throw new Error("Evaluator preparation unavailable")
              const batchID = existing.extensions?.evaluation_batch_id
              if (typeof batchID === "string") {
                const reference = requiredLearning().evaluator.retrospectiveReference(actor.session_id, batchID)
                if (reference) {
                  const population = await populationRead(reference.population_id, reference.manifest_sha256, true)
                  await requiredLearning().populations.validateForPreparation(actor, population, populationResolver)
                }
              }
              requiredLearning().evaluator.assertReview(actor.session_id, existing)
            }
            // Invocation-local readback only. Source grants precede every first
            // lookup; the outcomes are rechecked before returning derived bytes.
            // No preview or historical read persists descendant classification.
            const sourcePurposes = new Map<string, "engineering" | "learning" | "unknown">()
            const sourceLearningPurpose = async (sessionID: string, fresh = false) => {
              if (!fresh && sourcePurposes.has(sessionID)) return sourcePurposes.get(sessionID)!
              let purpose: "engineering" | "learning" | "unknown"
              try { purpose = (await learningSessionPurpose(sessionID, AbortSignal.any([lifetime.signal, toolContext.signal, AbortSignal.timeout(10000)]))).purpose }
              catch {
                lifetime.signal.throwIfAborted(); toolContext.signal.throwIfAborted()
                purpose = "unknown"
              }
              if (!fresh) sourcePurposes.set(sessionID, purpose)
              return purpose
            }
            const sourcePurposeGap = async (sessionID: string, ref?: EvaluationSourceRef) => {
              const purpose = await sourceLearningPurpose(sessionID)
              if (purpose === "engineering" && ref && !requiredLearning().automatic.sources.isEngineeringEligible(ref))
                return { code: "engineering-dispatch-unresolved", detail: "The original is outside an exact settled engineering dispatch. Its historical record remains readable." }
              return purpose === "engineering" ? undefined : purpose === "learning"
                ? { code: "learning-activity-excluded", detail: "Native ancestry identifies this original as learning activity. Historical membership is retained, but dependent interpretation is withheld." }
                : { code: "learning-purpose-unavailable", detail: "The source Session's engineering purpose is unestablished. Historical membership and raw engineering history remain available, but dependent interpretation is withheld." }
            }
            const authorizedHistory = async (requested: EngineeringHistoryQuery, retrospective = false, participation?: EvaluationParticipation) => {
              const query = { ...requested }
              engineeringHistoryScope(query)
                const scope = query.action_id !== undefined
                  ? "action:" + evidenceID(query.action_id, "action_id")
                  : query.session_id !== undefined ? "session:" + evidenceID(query.session_id, "session_id")
                    : "objective:" + evidenceID(query.objective_id, "objective_id")
                await beginEvidence(scope, ["engineering-history"], ["engineering-history"])
                // These are the existing private source-file owners, not grants
                // inferred from a history reference. Prepared reviews are excluded.
                evidenceResources.add(filename)
                if (learning) evidenceResources.add(learningFilename)
                await assertEvidence([...evidenceResources])
                if (query.objective_id !== undefined && !learning) requiredLearning()
                if (query.session_id !== undefined) {
                  const sourceSession = uid(query.session_id, "session_id")
                  await evidenceSession(sourceSession); evidenceSessions.add(sourceSession)
                }
                const historyScope = store.captureScope()
                const objectiveSelection = (requested: EngineeringHistoryQuery): ObjectiveHistorySelection => ({
                  ...(requested.action_id === undefined ? {} : { action_id: requested.action_id }),
                  ...(requested.session_id === undefined ? {} : { session_id: requested.session_id }),
                  ...(requested.objective_id === undefined ? {} : { objective_id: requested.objective_id }),
                  ...(requested.through === undefined ? {} : { ledger_through: requested.through }),
                  ...(requested.owner_boundary?.objective_links === undefined || requested.owner_boundary.objective_links === null ? {} : { link_through: requested.owner_boundary.objective_links }),
                })
                const reviewSelection = (requested: EngineeringHistoryQuery, recordIDs?: string[]): ReviewHistorySelection => ({
                  ...(requested.action_id === undefined ? {} : { action_id: requested.action_id }),
                  ...(requested.session_id === undefined ? {} : { session_id: requested.session_id }),
                  ...(requested.objective_id === undefined ? {} : { record_ids: recordIDs ?? [] }),
                  ...(requested.through === undefined ? {} : { through: requested.through }),
                  ...(requested.owner_boundary === undefined ? {} : { request_through: requested.owner_boundary.review_requests,
                    relationship_through: requested.owner_boundary.review_relationships }),
                })
                // Root authority admits identity discovery, not contributor
                // material. Pin the initial identity union before classification.
                const ownerRead = <T>(run:()=>T):T => withOwnerSnapshots(learningSQL?[actionSQL,learningSQL]:[actionSQL],run)
                const reuse = <T>(name:string,selection:unknown,build:()=>T) =>
                  historyMemo.read(actionSQL,learningSQL,[name,actor,selection,actionSQL.prepare("SELECT max(seq) AS n FROM ledger").get()],build)
                const routing = (requested: EngineeringHistoryQuery, recordIDs?: string[]) => {
                  try {
                  const objectives=reuse("routing",objectiveSelection(requested),()=>learning?.objectives.historyRouting(objectiveSelection(requested)))
                  const associations=retrospective && requested.objective_id!==undefined
                    ? requiredLearning().objectives.retrospectiveSources(requested.objective_id,requested.owner_boundary?.objective_links??undefined):undefined
                  const ids=recordIDs??objectives?.ledger_record_ids
                  const contributors=new Set([...store.engineeringHistory.authorizationSessions(requested,ids),
                    ...(objectives?.contributors??[]),...(associations?.contributors??[]),
                    ...(participation?.participants.map(item=>item.session_id)??[]),
                    ...(participation?.unresolved.flatMap(item=>item.session_id?[item.session_id]:[])??[])])
                  if(contributors.size>2000)throw new Error("Engineering history scope unavailable")
                  return {objectives,associations,contributors:[...contributors].sort(),recordIDs:ids}
                  } catch { throw new Error("Engineering history scope unavailable" + (requested.objective_id===undefined?"":". Use an objective ID from successful authorized find/list/create and check current source permissions. Investigate by Action/Session without an objective; author one only when authorized.")) }
                }
                const initial=ownerRead(()=>routing(query))
                if(query.owner_boundary && (query.owner_boundary.objective_links===null)!==(initial.objectives===undefined))
                  throw new Error("History objective owner availability changed; restart the read")
                const authorizedSessions=new Set<string>()
                const admit=async(sessions:readonly string[])=>{
                  for(const session of sessions){
                    const scope="session:"+evidenceID(session,"source Session")
                    for(const resource of sourceEvidenceResources(scope,["engineering-history"],["engineering-history"]))evidenceResources.add(resource)
                  }
                  await assertEvidence([...evidenceResources])
                  for(const session of sessions)authorizedSessions.add(session)
                  if(authorizedSessions.size>2000)throw new Error("Engineering history scope unavailable")
                }
                const verifyRouting=(requested:EngineeringHistoryQuery, recordIDs?:string[])=>{
                  const routed=routing(requested,recordIDs)
                  if(store.captureScope()!==historyScope || routed.contributors.some(id=>!authorizedSessions.has(id)))
                    throw new Error("Engineering history source membership changed; restart the read")
                  return routed
                }
                await admit(initial.contributors)
                // Only the already-authorized source may reveal a further
                // reference identity. A newly encountered owner must be
                // admitted before its material is classified or projected.
                const historyContributors=(requested:EngineeringHistoryQuery)=>ownerRead(()=>{
                  const routed=verifyRouting(requested)
                  const objectives=routed.objectives
                  const recordIDs=requested.objective_id!==undefined && objectives
                    ? store.engineeringHistory.objectiveEvidenceSources(objectives.ledger_record_ids,objectives.ledger_through,authorizedSessions):objectives?.ledger_record_ids
                  const extra=requested.objective_id!==undefined?store.engineeringHistory.authorizationSessions(requested,recordIDs):[]
                  if(extra.some(id=>!authorizedSessions.has(id)))throw new Error("Engineering history source membership changed; restart the read")
                  const reviews=reuse("sources",reviewSelection(requested,recordIDs),()=>store.reviews.historySources(actor,reviewSelection(requested,recordIDs)))
                  return {...routed,objectives,reviews,recordIDs,
                    contributors:[...new Set([...routed.contributors,...extra,...reviews.contributors])].sort()}
                })
                let sources:ReturnType<typeof historyContributors>|undefined, ready=false
                for(let round=0;round<24;round++){
                  try{
                    sources=historyContributors(query)
                    const missing=sources.contributors.filter(id=>!authorizedSessions.has(id))
                    if(missing.length){await admit(missing);continue}
                    ready=true;break
                  }catch(error){
                    if(!(error instanceof HistoryContributorRequired)||authorizedSessions.has(error.sessionID))throw error
                    await admit([error.sessionID])
                  }
                }
                if(!ready || !sources || sources.contributors.some(id=>!authorizedSessions.has(id)))throw new Error("Engineering history scope unavailable")
                query.through??=sources.objectives?.ledger_through??sources.reviews.through
                query.owner_boundary??={objective_links:sources.associations?.link_through??sources.objectives?.link_through??null,
                  review_requests:sources.reviews.request_through,review_relationships:sources.reviews.relationship_through}
                const sourceSessions=[...authorizedSessions].sort()
                const excludedLearningSessions: string[] = []
                if (retrospective) for (const session of new Set([...sourceSessions, ...(query.session_id ? [query.session_id] : [])])) {
                  const purpose = await sourceLearningPurpose(session)
                  if (purpose === "unknown") throw new Error("Retrospective Session purpose unavailable; original engineering history remains readable")
                  if (purpose === "learning") excludedLearningSessions.push(session)
                }
                const ownerSnapshots = (): EngineeringHistoryOwners => {
                  const routed=verifyRouting(query)
                  const objectives = reuse("objectives",objectiveSelection(query),()=>learning?.objectives.historySnapshot(objectiveSelection(query)))
                  const recordIDs = query.objective_id !== undefined && objectives
                    ? store.engineeringHistory.objectiveEvidenceSources(objectives.ledger_record_ids, objectives.ledger_through, authorizedSessions) : objectives?.ledger_record_ids
                  const reviews = reuse("reviews",reviewSelection(query,recordIDs),()=>store.reviews.historySnapshot(actor, reviewSelection(query, recordIDs)))
                  if ([...(objectives?.contributors ?? []), ...reviews.contributors].some(id => !authorizedSessions.has(id)))
                    throw new Error("Engineering history source membership changed; restart the read")
                  const version = digest({ store: store.reviews.storeID, scope, boundary: query.owner_boundary,
                    objectives: objectives?.content_digest ?? null, reviews: reviews.content_digest,
                    ...(query.objective_id === undefined ? {} : { original_evidence: recordIDs }),
                    ...(retrospective ? { retrospective_associations: routed.associations?.digest } : {}) })
                  return { objectives, reviews, record_ids: recordIDs, boundary: query.owner_boundary!, version }
                }
                const {owners,view}=ownerRead(()=>{
                  const owners=ownerSnapshots()
                  return {owners,view:store.engineeringHistory.read(query,owners)}
                })
                evidenceSourceCheck = async () => ownerRead(()=>{
                  if (ownerSnapshots().version !== owners.version) throw new Error("Engineering history relationship sources changed; restart the read")
                })
              return { query, view, owners, associations: sources.associations, contributors: sourceSessions,
                ...(excludedLearningSessions.length ? { excluded_learning_sessions: excludedLearningSessions } : {}) }
            }
            const populationContributors = async (contributors: string[]) => {
              const resources: string[] = []
              for (const session of contributors) for (const view of ["engineering-history", "retrospective-population"]) {
                const scope = "session:" + evidenceID(session, "source contributor")
                resources.push(`loom:evidence:discover:${scope}`,
                  `loom:evidence:inspect:${scope}:view:${view}`,
                  `loom:evidence:disclose:${scope}:view:${view}:recipient:${evidenceID(actor.session_id, "recipient Session")}`)
              }
              if (interpretationRead) { await addInterpretationEvidence(resources); return }
              for (const resource of resources) evidenceResources.add(resource)
              await assertEvidence([...evidenceResources])
            }
            let originalReads = 0, originalSelectionReads: number | undefined, originalSignal: AbortSignal | undefined
            const originalReadLimit = interpretationRead ? EVALUATOR_INTERPRETATION_LIMITS.originals : ORIGINAL_READ_LIMIT
            const originalReadSignal = () => {
              if (originalSelectionReads !== undefined && ++originalSelectionReads > ORIGINAL_SELECTION_LIMIT)
                throw new Error(`Retrospective selection exceeds ${ORIGINAL_SELECTION_LIMIT} native/external resolution attempts; narrow the selection to reserve freeze revalidation and readback within ${ORIGINAL_READ_LIMIT} reads`)
              if (++originalReads > originalReadLimit) throw new Error("Original-source resolution exceeds the complete bounded read; narrow the selected population")
              return originalSignal ??= AbortSignal.any([lifetime.signal, toolContext.signal, AbortSignal.timeout(60000)])
            }
            const populationResolver: RetrospectiveSourceResolver = async request => {
              if (request.recipient_session_id !== actor.session_id)
                throw new Error("Retrospective source unavailable")
              const ref = request.source
              if (ref.kind === "external-ref") {
                const descriptor = externalOriginalDescriptor(ref)
                if (!descriptor || request.permitted_view !== descriptor.permitted_view || request.source_store_id !== descriptor.source_store_id)
                  return { ...request, status: "unsupported" }
                await beginEvidence("external:" + encodeURIComponent(ref.id), [request.permitted_view], [request.permitted_view])
                return resolveExternalOriginal(request, { directory,
                  signal: originalReadSignal(),
                  authorize: async resources => {
                    if (interpretationRead) { await addInterpretationEvidence(resources); return }
                    for (const resource of resources) evidenceResources.add(resource)
                    await assertEvidence([...evidenceResources])
                  } })
              }
              if (request.source_store_id !== requiredLearning().automatic.sources.namespace)
                throw new Error("Retrospective source unavailable")
              if (ref.kind === "native-message" || ref.kind === "native-call") {
                const descriptor = nativeOriginalDescriptor(ref, request.source_store_id)
                if (!descriptor || descriptor.permitted_view !== request.permitted_view) return { ...request, status: "unsupported" }
                if (ref.session_id !== actor.session_id) return { ...request, status: "unsupported",
                  gap: { code: "unsupported-source-release", detail: "Historical or cross-Session native originals require the source owner's supported recipient-bound history release interface." } }
                const scope = "session:" + evidenceID(ref.session_id, "source Session") + ":message:"
                  + evidenceID(ref.kind === "native-call" ? ref.message_id : ref.id, "source message")
                  + (ref.kind === "native-call" ? ":part:" + evidenceID(ref.id, "source part") : "")
                const views = ref.kind === "native-call" ? ["input", "output", "error", "status", "dispatch"].map(field => "native-" + field)
                  : ["native-user-text"]
                await beginEvidence(scope, views, views)
                const sourceSignal = originalReadSignal()
                sourceSignal.throwIfAborted()
                await evidenceSession(ref.session_id); evidenceSessions.add(ref.session_id)
                const purposeGap = await sourcePurposeGap(ref.session_id, ref)
                if (purposeGap) return { ...request, status: "changed", gap: purposeGap }
                const response = unwrapped(await ctx.session.context({ sessionID: toolContext.sessionID }))
                sourceSignal.throwIfAborted()
                const messages = Array.isArray(response) ? response : payload(response).messages
                return resolveNativeOriginal(request, messages, { source_store_id: request.source_store_id,
                  project_id: ctx.location.project.id, workspace_id: ctx.location.workspaceID ?? null })
              }
              const views: Record<string, string> = { "ledger-record": "record-full", objective: "objective", "objective-link": "objective-link",
                "review-request": "review-request", "review-relationship": "review-relationship" }
              if (!Object.hasOwn(views, ref.kind)) return { ...request, status: "unsupported" }
              if (!ref.session_id || request.permitted_view !== views[ref.kind]) throw new Error("Retrospective source unavailable")
              if (ref.kind.startsWith("review-") && ref.session_id !== actor.session_id) throw new Error("Retrospective source unavailable")
              const scope = ref.kind === "ledger-record"
                ? `session:${evidenceID(ref.session_id, "source Session")}:record:${evidenceID(ref.id, "source record")}`
                : `${ref.kind}:${encodeURIComponent(ref.id)}`
              await beginEvidence(scope, [request.permitted_view], [request.permitted_view])
              // Exact stored-original access keeps the same native source-location
              // boundary as loom_record; a frozen reference cannot bypass it.
              await evidenceSession(ref.session_id)
              evidenceSessions.add(ref.session_id)
              lifetime.signal.throwIfAborted(); toolContext.signal.throwIfAborted()
              const purposeGap = await sourcePurposeGap(ref.session_id, ref)
              if (purposeGap) return { ...request, status: "changed", gap: purposeGap }
              try {
                const original = requiredLearning().automatic.sources.retrospectiveOriginal(ref.kind, ref.id, ref.session_id, actor.session_id)
                return original ? { ...request, source: original.ref, status: "available", value: original.value }
                  : { ...request, status: "missing" }
              } catch { return { ...request, status: "changed" } }
            }
            const populationRead = async (id: unknown, sha256: unknown, ownerOnly = false): Promise<RetrospectivePopulation> => {
              const populationID = uid(id, "population_id")
              if (typeof sha256 !== "string" || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error("Invalid retrospective manifest fingerprint")
              await beginEvidence("population:" + evidenceID(populationID, "population_id"), ["retrospective-population"], ["retrospective-population"])
              if (interpretationRead) await addInterpretationEvidence([filename, learningFilename])
              else {
                evidenceResources.add(filename); evidenceResources.add(learningFilename)
                await assertEvidence([...evidenceResources])
              }
              const owner = requiredLearning().automatic.history
              let sources: ReturnType<typeof owner.retrospectiveSources>
              try { sources = owner.retrospectiveSources(populationID, ownerOnly ? actor.session_id : undefined) }
              catch { throw new Error("Retrospective population unavailable") }
              if (sources.manifest_sha256 !== sha256 || sources.source_store_id !== store.reviews.storeID
                || sources.contains_private_reviews && sources.owner_session !== actor.session_id) throw new Error("Retrospective population unavailable")
              await populationContributors(sources.contributors)
              const current = owner.retrospectiveSources(populationID, ownerOnly ? actor.session_id : undefined)
              if (digest(current) !== digest(sources)) throw new Error("Retrospective population unavailable")
              const population = owner.retrospectivePopulation(populationID, ownerOnly ? actor.session_id : undefined)
              if (population.manifest.selection.mode === "explicit-subject" && population.manifest.selection.cutoff.kind === "recorded-completion")
                await authorizeCompletionSource(population.manifest.selection.cutoff.record)
              if (population.owner_session === actor.session_id && population.manifest.selection.mode === "explicit-subject") activitySubject = population.manifest.selection.subject_id
              const scope = store.captureScope()
              evidenceSourceCheck = async () => {
                if (store.captureScope() !== scope || owner.retrospectivePopulation(populationID).manifest_sha256 !== sha256)
                  throw new Error("Retrospective population unavailable")
              }
              return population
            }
            const populationSelection = (raw: unknown) => {
              try { return retrospectiveProposal(raw) }
              catch (error) {
                // This allowlist preserves actionable parser reasons without
                // forwarding unexpected exception details or caller values.
                const hints: Record<string, string> = {
                  "Invalid retrospective selection": "Use selection:{target:{kind:session|action|objective,id},question}; legacy objective_id remains supported. Omit boundaries on the first preview.",
                  "Unsupported retrospective selection policy": "Use explicit-subject for target selection or explicit-objective for legacy objective_id; mode may be omitted.",
                  "Retrospective selection requires a bounded evaluation question": "selection.question must contain 1-8000 characters without control characters.",
                  "Invalid retrospective exclusions": "Use at most 2000 {record_id,reason} exclusions, or omit exclusions.",
                  "Invalid retrospective exclusion": "Each exclusion needs only record_id and a nonblank reason of at most 8000 characters without control characters.",
                  "Duplicate retrospective exclusion": "Include each excluded record_id once.",
                  "excluded record must be a simple identifier of 1-120 characters": "Use the exact record_id obtained from an authorized read.",
                  "objective_id must be a simple identifier of 1-120 characters": "Use an objective ID returned by find/list or an authorized create.",
                  "Invalid retrospective page": "through and owner boundary counters must be nonnegative integers; copy returned selection instead of guessing.",
                  "Invalid retrospective owner boundary": "owner_boundary needs objective_links, review_requests and review_relationships; copy returned selection instead of reconstructing it.",
                  "Invalid retrospective owner version": "owner_version must be a returned SHA-256 with its owner_boundary; copy returned selection.",
                }
                const reason = error instanceof Error && Object.hasOwn(hints, error.message) ? error.message : "Invalid retrospective selection"
                throw new Error(`${reason}. ${hints[reason]}`)
              }
            }
            // A subject frontier is a source-derived result, not an authority
            // to inspect foreign originals. Capture the namespace once and
            // resolve newly encountered evidence owners before material access.
            const authorizeSubjectSources = async(target:EvaluationSubjectInput["target"],view:"evaluation-subject"|"retrospective-population",completion?:SubjectSourceAdmission["completion"]):Promise<SubjectSourceAdmission>=>{
              const sources=requiredLearning().automatic.sources
              const captured=sources.captureNamespaceFrontier(), sessions=new Set<string>()
              if(completion&&completion.sequence>captured.ledger)throw new Error("Engineering completion original unavailable")
              const namespace=completion?{...captured,ledger:completion.sequence}:captured
              const admit=async(ids:readonly string[])=>{
                if(sessions.size+ids.filter(id=>!sessions.has(id)).length>2000)throw new Error("Evaluation subject unavailable")
                for(const id of ids)for(const resource of sourceEvidenceResources("session:"+evidenceID(id,"source Session"),[view],[view]))evidenceResources.add(resource)
                await assertEvidence([...evidenceResources])
                for(const id of ids)sessions.add(id)
              }
              await admit(sources.targetContributors(target,namespace))
              for(let round=0;round<24;round++){
                try{
                  if(completion&&digest(sources.recordedCompletionScope(target,completion.id))!==digest(completion))throw new Error("Engineering completion original unavailable")
                  sources.targetFrontier(target,actor,namespace,sessions)
                  return {namespace,sessions,...(completion?{completion}:{})}
                }
                catch(error){if(!(error instanceof HistoryContributorRequired)||sessions.has(error.sessionID))throw error;await admit([error.sessionID])}
              }
              throw new Error("Evaluation subject unavailable")
            }
            const populationPreview = async (raw: unknown): Promise<RetrospectiveManifest> => {
              let selection = populationSelection(raw)
              let query: EngineeringHistoryQuery
              if (selection.mode === "explicit-subject") {
                const owner = requiredLearning().automatic
                await beginEvidence(selection.target.kind + ":" + evidenceID(selection.target.id, "target"), ["retrospective-population"], ["retrospective-population"])
                evidenceResources.add(filename); evidenceResources.add(learningFilename); await assertEvidence([...evidenceResources])
                const subject = selection.subject_id ? owner.subjects.read(selection.subject_id, actor.session_id, selection.subject_sha256) : null
                if (subject) activitySubject = subject.subject_id
                if (subject && (digest(subject.target) !== digest(selection.target) || subject.question !== selection.question))
                  throw new Error("Retrospective subject mismatch")
                let completion:SubjectSourceAdmission["completion"]
                if (subject?.cutoff.kind === "recorded-completion") await authorizeCompletionSource(subject.cutoff.record)
                else if (!subject && selection.cutoff?.kind === "recorded-completion")
                  completion=await authorizeRecordedCompletion(selection.target, selection.cutoff.record?.id)
                // Capture both work positions and their comparable namespace
                // ceilings before history discovery. A replayed boundary is
                // never widened by recapturing unrelated owner maxima.
                const admission=!subject&&!selection.frontier
                  ? await authorizeSubjectSources(selection.target,"retrospective-population",completion):undefined
                const proposal = !subject && !selection.frontier && selection.through === undefined
                  ? owner.subjects.propose(actor, { target: selection.target, question: selection.question,
                    ...(selection.cutoff?.kind === "recorded-completion" ? { cutoff: { kind: "recorded-completion" as const,
                      record_id: selection.cutoff.record?.id } } : {}) },undefined,admission) : null
                const frontier = subject?.through ?? selection.frontier ?? proposal?.through ?? owner.sources.targetFrontier(selection.target, actor,admission?.namespace,admission?.sessions)
                if (selection.frontier && digest(selection.frontier) !== digest(frontier) || selection.through !== undefined && selection.through !== frontier.ledger)
                  throw new Error("Retrospective subject boundary mismatch")
                const namespace = subject ? subject.namespace_frontier : selection.namespace_frontier ?? proposal?.namespace_frontier ?? frontier
                const participation = subject ? subject.participation : proposal?.participation
                  ?? (selection.target.kind === "session" ? owner.sources.participation(selection.target.id, namespace ?? frontier) : undefined)
                if (subject && selection.namespace_frontier && digest(selection.namespace_frontier) !== digest(subject.namespace_frontier ?? frontier))
                  throw new Error("Retrospective namespace frontier differs from the established subject")
                // A checkpoint cursor or an older namespace ceiling can include
                // excluded preparations. Project only the first preview into
                // this requester's history domain; a replay keeps its exact fence.
                const reviewBoundary = selection.owner_boundary ? null : store.reviews.historyBoundary(actor, {
                  request_through: frontier.review_requests, relationship_through: frontier.review_relationships })
                const boundary = selection.owner_boundary ?? { objective_links: frontier.objective_links,
                  review_requests: reviewBoundary!.request_through, review_relationships: reviewBoundary!.relationship_through }
                if (boundary.objective_links !== frontier.objective_links || boundary.review_requests > frontier.review_requests
                  || boundary.review_relationships > frontier.review_relationships) throw new Error("Retrospective source owner boundary mismatch")
                selection = { ...selection, frontier, through: frontier.ledger, owner_boundary: boundary,
                  ...(namespace ? { namespace_frontier: namespace } : {}),
                  ...(participation ? { participation } : {}),
                  ...(subject ? { cutoff: subject.cutoff } : proposal ? { cutoff: proposal.cutoff } : {}) }
                if (!namespace) delete selection.namespace_frontier
                query = { [selection.target.kind + "_id"]: selection.target.id, through: frontier.ledger, owner_boundary: boundary,
                  ...(selection.owner_version ? { owner_version: selection.owner_version } : {}) }
              } else {
                const { mode: _mode, question: _question, exclusions: _exclusions, ...legacy } = selection
                query = legacy
              }
              let history: Awaited<ReturnType<typeof authorizedHistory>>
              try { history = await authorizedHistory({ ...query, limit: 20 }, true,
                selection.mode === "explicit-subject" ? selection.participation : undefined) }
              catch (error) {
                if (error instanceof Error && error.message === "History relationship sources changed; restart the read")
                  throw new Error("Retrospective preview sources changed or boundaries came from a different view. Start preview with target, question and the same deliberate exclusions, omitting navigation boundaries; then use its returned selection/next/freeze unchanged.")
                throw error
              }
              await populationContributors(history.contributors)
              let manifest: RetrospectiveManifest
              originalSelectionReads = 0
              try {
                manifest = await requiredLearning().populations.preview(actor, selection, history, populationResolver,
                  source => externalOriginalDescriptor(source) ?? nativeOriginalDescriptor(source, requiredLearning().automatic.sources.namespace) ?? undefined)
              } finally { originalSelectionReads = undefined }
              await evidenceSourceCheck?.()
              return manifest
            }
            const readSubject = async (id: unknown, sha: unknown) => {
              await beginEvidence("subject:" + evidenceID(id, "subject_id"), ["evaluation-subject"], ["evaluation-subject"])
              evidenceResources.add(filename); evidenceResources.add(learningFilename); await assertEvidence([...evidenceResources])
              if (typeof sha !== "string") throw new Error("Subject fingerprint is required")
              const subject = requiredLearning().automatic.subjects.read(uid(id), actor.session_id, sha)
              activitySubject = subject.subject_id
              if (subject.cutoff.kind === "recorded-completion") await authorizeCompletionSource(subject.cutoff.record)
              // The owner's immutable descriptor is not a live history page.
              // Authorize its target identity without hydrating unrelated
              // originals or requiring an original to survive merely to read
              // the retained boundary. Preview/population reads independently
              // authorize their complete contributors and selected originals.
              await beginEvidence(subject.target.kind + ":" + evidenceID(subject.target.id, "target"), ["evaluation-subject"], ["evaluation-subject"])
              if (subject.target.kind === "session") {
                await evidenceSession(subject.target.id); evidenceSessions.add(subject.target.id)
              }
              return subject
            }
            let result: unknown
            switch (spec.name) {
              case "dispatch": {
                if (!learning || snapshot.errors.length || snapshot.config.ledger.capture !== "automatic")
                  throw new Error("Engineering dispatch requires available automatic source capture")
                const signal = AbortSignal.any([lifetime.signal, toolContext.signal])
                if ((await learningSessionPurpose(actor.session_id, signal)).purpose !== "engineering")
                  throw new Error("Engineering dispatch requires an established engineering caller")
                const native = (await ctx.tool.list()).find(info => info.name === "subagent")
                if (!native) throw new Error("OpenCode native subagent tool unavailable")
                const prompt = String(input.prompt), agent = uid(input.agent, "native agent")
                const reused = input.session_id === undefined ? undefined : uid(input.session_id, "native child")
                if (!prompt.trim() || prompt.length > 131072 || typeof input.description !== "string" || input.description.length > 1000)
                  throw new Error("Engineering dispatch input exceeds bound")
                if (reused) {
                  const child = await checkedSession(reused), time = payload(child.time)
                  if (child.parentID !== actor.session_id || learning.automatic.sources.isEvaluationSession(reused)
                    || !learning.automatic.dispatches.isEngineeringSession(reused)
                    || learning.automatic.dispatches.active(reused)
                    || (typeof time.busy === "number" && (typeof time.idle !== "number" || time.idle < time.busy)))
                    throw new Error("Engineering recipient cannot be reused while its ownership or execution is unresolved")
                }
                const text = reused ? prompt : "You are a subagent spawned by another session.\n" + prompt
                const dispatch = learning.automatic.dispatches.begin(actor,
                  { session_id: actor.session_id, message_id: toolContext.messageID, call_id: toolContext.id }, agent,
                  createHash("sha256").update(text).digest("hex"))
                // Native execution here bypasses the host's subagent hook. Pair
                // the receipt with this invocation, including on resume.
                const call = { sessionID: actor.session_id, agent: actor.agent, messageID: toolContext.messageID,
                  id: dispatch.dispatch_id, tool: "loom.dispatch", input: { agent, prompt, description: input.description, ...(reused ? { sessionID: reused } : {}) } }
                let observed = false
                try { entry.bound(actor.session_id, callerNative, marks => observer.before(call, marks.author())); observed = true }
                catch (error) { warn(error) }
                const finish = (receipt?: { child: string; message: string }) => {
                  if (!observed || lifetime.signal.aborted) return
                  observed = false
                  try {
                    witness.bound(actor.session_id, () => withOrigin(callerNative, () => observer.after({
                      ...call, status: receipt ? "completed" : "error", result: receipt, error: signal.aborted ? "cancelled" : "unconfirmed",
                    }, true, markOwner?.finish(undefined))), markOwner?.state().status === "on" ? "from-paired-start" : undefined)
                  } catch (error) { warn(error) }
                }
                let childID: string | undefined
                try {
                  const nativeResult = await engineeringInvocation.run(dispatch.dispatch_id, () => native.execute({
                    agent, description: input.description, prompt, ...(reused ? { sessionID: reused } : {}),
                  }, { ...toolContext, progress: async update => {
                    signal.throwIfAborted()
                    const details = payload(update)
                    if (typeof details.sessionID !== "string") throw new Error("Native dispatch progress has no exact recipient")
                    if (childID && childID !== details.sessionID) throw new Error("Native dispatch recipient changed")
                    if (!childID) {
                      const child = await checkedSession(details.sessionID)
                      signal.throwIfAborted()
                      if (learning!.automatic.sources.isEvaluationSession(details.sessionID)) throw new Error("Learning recipient cannot be adopted by engineering")
                      learning!.automatic.dispatches.bind(dispatch.dispatch_id, { id: details.sessionID,
                        parentID: String(child.parentID), agent: String(child.agent) })
                      childID = details.sessionID
                      awaitingEngineeringPrompt.set(childID, { dispatch: dispatch.dispatch_id, text })
                    }
                    await toolContext.progress(update)
                  } }))
                  const output = payload(nativeResult.output), bound = learning.automatic.dispatches.read(dispatch.dispatch_id)
                  if (output.sessionID !== childID || !bound.input_message_id || bound.state === "uncertain")
                    throw new Error("Native dispatch did not confirm the bound input invocation")
                  finish({ child: childID!, message: bound.input_message_id })
                  result = { dispatch_id: dispatch.dispatch_id, child_session_id: childID, native: output,
                    state: bound.state, purpose: "engineering", qualification: "owned-dispatch; completion-and-goal-success-not-inferred",
                    workspace_cleanup: { status: "inspection-requested", owner_session_id: childID,
                      guidance: "When this child's work stops, inspect its loom_workspace inventory. Preserve or hand off work, and release stopped uses before removing scratch. Dispatch status does not authorize deletion." } }
                  learningRuntime?.notify(actor.session_id)
                  if (childID) learningRuntime?.notify(childID)
                } catch (error) {
                  finish()
                  learning.automatic.dispatches.uncertain(dispatch.dispatch_id, signal.aborted ? "dispatch-cancelled" : "native-dispatch-unconfirmed")
                  throw error
                } finally { if (childID) awaitingEngineeringPrompt.delete(childID) }
                break
              }
              case "history": {
                if (input.operation === "skill-loads") {
                  const session_id = uid(input.session_id, "session_id")
                  await beginEvidence("session:" + evidenceID(session_id, "source Session"), ["engineering-history"], ["engineering-history"])
                  evidenceResources.add(filename)
                  await assertEvidence([...evidenceResources])
                  await evidenceSession(session_id); evidenceSessions.add(session_id)
                  const page = { through: input.through as number | undefined, after: input.after as number | undefined, limit: input.limit as number | undefined }
                  const loads = store.engineeringHistory.skillLoads(session_id, page)
                  evidenceSourceCheck = async () => {
                    const current = store.engineeringHistory.skillLoads(session_id, { ...page, through: loads.through })
                    if (JSON.stringify(current) !== JSON.stringify(loads)) throw new Error("Skill-load source changed; restart the read")
                  }
                  result = loads
                  break
                }
                if (input.operation === "subject" || input.operation === "subject-activities") {
                  const subject = await readSubject(input.subject_id, input.subject_sha256)
                  const selection = subjectPreviewSelection(subject)
                  result = input.operation === "subject" ? { subject, preview: { operation: "preview-population", selection },
                    audit: { operation: "subject-activities", subject_id: subject.subject_id, subject_sha256: subject.sha256 } }
                    : requiredLearning().automatic.subjects.activities(subject.subject_id, actor.session_id, { after: input.after as number | undefined, limit: input.limit as number | undefined })
                  break
                }
                if (["preview-population", "preview-source", "population", "population-source"].includes(String(input.operation))) {
                  if (input.response_format !== undefined && !["json", "markdown", "html"].includes(String(input.response_format)))
                    throw new Error("History response_format must be json, markdown or html")
                  if (input.operation === "preview-population" || input.operation === "preview-source") {
                    const manifest = await populationPreview(input.selection)
                    if (input.operation === "preview-population") result = await requiredLearning().populations.page(actor, manifest, populationResolver, input)
                    else {
                      if (retrospectiveDigest(manifest) !== input.preview_sha256) throw new Error("Retrospective preview changed; inspect a fresh preview")
                      const member = manifest.members.find(item => item.key === input.member_key)
                      if (!member) throw new Error("Retrospective source unavailable")
                      const resolved = await requiredLearning().populations.resolve(actor, member, populationResolver, "inspect")
                      result = retrospectiveSourceView({ preview_sha256: input.preview_sha256, member_key: member.key, source: member.source,
                        source_store_id: member.source_store_id, permitted_view: member.permitted_view, ...resolved,
                        read_request: { operation: "preview-source", selection: manifest.selection, preview_sha256: input.preview_sha256, member_key: member.key },
                        frozen: false, receiving_session: actor.session_id }, input)
                    }
                  } else {
                    const population = await populationRead(input.population_id, input.manifest_sha256)
                    if (input.operation === "population") result = await requiredLearning().populations.page(actor, population.manifest, populationResolver, { ...input, population })
                    else {
                      const member = population.manifest.members.find(member => member.key === input.member_key)
                      if (!member) throw new Error("Retrospective source unavailable")
                      const resolved = await requiredLearning().populations.resolve(actor, member, populationResolver)
                      result = retrospectiveSourceView({ population_id: population.population_id, manifest_sha256: population.manifest_sha256, member_key: member.key,
                        source: member.source, source_store_id: member.source_store_id, permitted_view: member.permitted_view, ...resolved,
                        receiving_session: actor.session_id, native_evaluator_retrieval: "not-established", execution_permit: null }, input)
                    }
                  }
                  break
                }
                if (input.response_format !== undefined && !["json", "markdown", "html"].includes(String(input.response_format)))
                  throw new Error("History response_format must be json, markdown or html")
                if ([input.action_id, input.session_id, input.objective_id].filter(value => value !== undefined).length !== 1)
                  throw new Error("Engineering history requires exactly one explicit action_id, session_id or objective_id")
                const { operation: _operation, response_format: _format, ...rawQuery } = input
                const query = rawQuery as EngineeringHistoryQuery
                engineeringHistoryScope(query)
                const { view } = await authorizedHistory(query)
                result = view
                break
              }
              case "review": {
                const allowed = input.operation === "prepare-evaluation" ? ["operation", "batch_id", "population_id", "manifest_sha256", "method", "budget_policy"]
                  : input.operation === "establish-subject" ? ["operation", "target", "question", "cutoff"]
                  : input.operation === "freeze-population" ? ["operation", "selection", "preview_sha256"]
                  : input.operation === "freeze" ? ["operation", "request"]
                  : input.operation === "read" ? ["operation", "request_id", "after", "relationship_after", "issue_after", "limit"]
                    : input.operation === "issue" ? ["operation", "request_id", "authorization_ref", "after", "limit"]
                    : input.operation === "prepare" ? ["operation", "request_id"]
                      : input.operation === "work" ? ["operation", "request_id", "member_id"]
                        : input.operation === "relate" ? ["operation", "request_id", "relationship", "source_record_id", "member_ids", "supersedes"] : undefined
                if (!allowed) throw new Error("Unknown review operation. Choose freeze, read, issue, prepare, prepare-evaluation, freeze-population, relate or work; these do not dispatch execution.")
                if (Object.keys(input).some(key => !allowed.includes(key))) throw new Error("Unsupported review operation field; use only the selected operation's documented arguments. For freeze-population, copy the approved preview's freeze request unchanged.")
                await authorizeReview()
                if (input.operation === "establish-subject") {
                  const target = evaluationTarget(input.target)
                  await beginEvidence(target.kind + ":" + evidenceID(target.id, "target"), ["evaluation-subject"], ["evaluation-subject"])
                  evidenceResources.add(filename); evidenceResources.add(learningFilename); await assertEvidence([...evidenceResources])
                  const cutoff = input.cutoff as EvaluationSubjectInput["cutoff"]
                  const completion=cutoff?.kind === "recorded-completion"?await authorizeRecordedCompletion(target, cutoff.record_id):undefined
                  const admission=await authorizeSubjectSources(target,"evaluation-subject",completion)
                  const subject = requiredLearning().automatic.subjects.establish(actor, { target, question: input.question as string,
                    cutoff }, { session_id: actor.session_id, message_id: toolContext.messageID, call_id: toolContext.id },admission)
                  activitySubject = subject.subject_id
                  await readSubject(subject.subject_id, subject.sha256)
                  const selection = subjectPreviewSelection(subject)
                  result = { subject, preview: { operation: "preview-population", selection },
                    audit: { operation: "subject-activities", subject_id: subject.subject_id, subject_sha256: subject.sha256 },
                    qualification: "Boundary established before analysis. A point-in-time cutoff does not establish completion. Inspect the foundation before freezing." }
                }
                else if (input.operation === "freeze-population") {
                  if (typeof input.preview_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(input.preview_sha256)) throw new Error("Invalid retrospective preview fingerprint")
                  const selection = populationSelection(input.selection)
                  if (selection.through === undefined || selection.owner_boundary === undefined || selection.owner_version === undefined)
                    throw new Error("Freeze requires the complete pinned preview selection: through, owner_boundary and owner_version. Copy preview.freeze unchanged after approval; do not invent boundary values.")
                  if (selection.mode === "explicit-subject" && (!selection.subject_id || !selection.subject_sha256))
                    throw new Error("Establish the explicit subject before freezing; use the preview's establish request")
                  const target = selection.mode === "explicit-subject" ? selection.target : { kind: "objective", id: selection.objective_id }
                  await beginEvidence(target.kind + ":" + evidenceID(target.id, "target"), ["retrospective-population"], ["retrospective-population"])
                  evidenceResources.add(learningFilename); await assertEvidence([...evidenceResources])
                  const prior = requiredLearning().automatic.history.findRetrospective(input.preview_sha256, actor.session_id)
                  let population: RetrospectivePopulation
                  if (prior) {
                    population = await populationRead(prior.population_id, prior.manifest_sha256, true)
                    if (digest(selection) !== digest(population.manifest.selection)) throw new Error("Retrospective freeze replay selection mismatch")
                  } else {
                    const manifest = await populationPreview(selection)
                    if (retrospectiveDigest(manifest) !== input.preview_sha256) throw new Error("Retrospective preview changed; preview and approve the exact selection again")
                    await requiredLearning().populations.validateForPreparation(actor, { population_id: "preview", manifest_sha256: input.preview_sha256,
                      manifest, owner_session: actor.session_id, frozen_by: actor, created_at: "" }, populationResolver)
                    await evidenceSourceCheck?.()
                    population = requiredLearning().automatic.history.freezeRetrospective(actor, manifest)
                  }
                  result = await requiredLearning().populations.page(actor, population.manifest, populationResolver, { population, limit: FREEZE_POPULATION_PAGE_LIMIT })
                }
                else if (input.operation === "prepare-evaluation") {
                  await ctx.permission.assert({ action: "read", resources: [learningFilename], sessionID: toolContext.sessionID, agent: toolContext.agent,
                    source: { type: "tool", messageID: toolContext.messageID, id: toolContext.id } })
                  lifetime.signal.throwIfAborted(); toolContext.signal.throwIfAborted()
                  await checkedSession(actor.session_id)
                  const current = await getConfig(toolContext.signal)
                  lifetime.signal.throwIfAborted(); toolContext.signal.throwIfAborted()
                  if (current.errors.length || current.config.ledger.capture !== "automatic") throw new Error("Evaluator preparation requires enabled source processing")
                  if (!Object.hasOwn(input, "budget_policy") || [input.batch_id, input.population_id].filter(value => value !== undefined).length !== 1)
                    throw new Error("Evaluator preparation requires exactly one batch_id or population_id and budget_policy")
                  if (input.population_id !== undefined) {
                    const population = await populationRead(input.population_id, input.manifest_sha256, true)
                    await requiredLearning().populations.validateForPreparation(actor, population, populationResolver)
                    const latest = await getConfig(toolContext.signal)
                    lifetime.signal.throwIfAborted(); toolContext.signal.throwIfAborted()
                    if (latest.errors.length || latest.config.ledger.capture !== "automatic") throw new Error("Evaluator preparation requires enabled source processing")
                    await evidenceSourceCheck?.()
                    result = requiredLearning().evaluator.prepareRetrospective(actor, population, input.method, input.budget_policy)
                  } else {
                    if (typeof input.batch_id !== "string" || input.manifest_sha256 !== undefined) throw new Error("Evaluator preparation requires a Stage 3 batch_id")
                    result = requiredLearning().evaluator.prepare(actor, input.batch_id, input.method, input.budget_policy)
                  }
                }
                else if (input.operation === "freeze") {
                  await authorizePreparedReview(input.request)
                  result = store.reviews.freeze(actor, input.request)
                }
                else {
                  if (typeof input.request_id !== "string") throw new Error("Review request_id is required")
                  await authorizePreparedReview(input)
                  if (input.operation === "read") result = store.reviews.read(actor, input.request_id, {
                    after: input.after as number | undefined, relationship_after: input.relationship_after as number | undefined, issue_after: input.issue_after as number | undefined, limit: input.limit as number | undefined })
                  else if (input.operation === "prepare") result = store.reviews.prepareIssue(actor, input.request_id, { kind: "initial" })
                  else if (input.operation === "issue") result = store.reviews.readIssue(actor, input.request_id, {
                    authorization_ref: input.authorization_ref as string | undefined, after: input.after as number | undefined, limit: input.limit as number | undefined })
                  else if (input.operation === "work") {
                    if (typeof input.member_id !== "string") throw new Error("Review member_id is required")
                    result = store.reviews.work(actor, input.request_id, input.member_id)
                  } else {
                    const { operation: _operation, request_id: _requestID, ...relationship } = input
                    result = store.reviews.relate(actor, input.request_id, relationship)
                  }
                }
                break
              }
              case "agents": {
                const entries = registry(snapshot.config, agents(await ctx.agent.list()))
                const modelPolicies = snapshot.config.modelRouting.enabled
                  ? Object.fromEntries(entries.filter(a => a.configured && a.enabled).map(a => [a.id, resolveModelPolicy(snapshot.config, a.id)]))
                  : undefined
                result = {
                  agents: entries, role_descriptions: roleDescriptions(snapshot.config), config_loads: configLoadStatus(),
                  evidence: { capture: snapshot.config.ledger.capture, ...observer.status() },
                  learning: learningStatus(),
                  config_sources: snapshot.sources, errors: snapshot.errors,
                  warnings: entries.filter(a => a.configured && !a.available).map(a => `Configured agent is unavailable: ${a.id}`),
                  ...(modelPolicies || routing.status === "blocked-config" ? {
                    ...(modelPolicies ? { model_policy_preview: modelPolicies } : {}),
                    model_routing_runtime: routing.status,
                    model_routing_selected: routing.selected,
                    model_routing_unavailable_agents: routing.unavailable,
                    model_routing_note: routing.status === "blocked-config"
                      ? "Configuration is unreadable: native model requests are blocked before transport until config repair and plugin restart. Valid disabled routing is unaffected."
                      : routing.status === "initial-only"
                      ? "Native 2.1.4 agent selection only. Only verified included routes (or explicitly opted-in verified metered routes) are dispatched. No live provider failover; unavailable routes fail closed."
                      : "Policy preview only: Loom does not yet route native provider requests in this host. No model-routing adapter is installed.",
                  } : {}),
                  // ARS-026 section 3.2: the dashboard's compatibility status, always the last key.
                  dashboard: placement.status(),
                }; break
              }
              case "trace": {
                if (input.response_format !== undefined && (input.operation !== "timeline" ||
                    (input.response_format !== "json" && input.response_format !== "html")))
                  throw new Error("Trace response_format accepts json or html for timeline only")
                if ("offset" in input) throw new Error("Trace offset is not supported; follow next_cursor instead")
                const targetID = input.session_id === undefined ? actor.session_id : uid(input.session_id, "source Session")
                const nativeEvidence = input.operation === "parts" || input.operation === "source"
                const historicalChildren = input.operation === "children" && input.access === "historical"
                if (input.access !== undefined && !historicalChildren)
                  throw new Error("access=historical is only supported by children")
                if (nativeEvidence) {
                  const allowed = input.operation === "parts"
                    ? ["operation", "session_id", "export_path", "limit", "cursor", "match", "match_fields", "tool", "message_id", "source_sha256"]
                    : ["operation", "session_id", "export_path", "message_id", "part_id", "fields", "source_sha256", "part_sha256"]
                  if (Object.keys(input).some(key => !allowed.includes(key))) throw new Error("Unsupported native evidence option")
                  const fields = input.operation === "source" ? input.fields as NativeEvidenceField[] : []
                  if (input.operation === "source" && (!Array.isArray(fields) || fields.length < 1 || fields.length > 5
                    || fields.some(field => !["input", "output", "dispatch", "status", "error"].includes(field))
                    || new Set(fields).size !== fields.length)) throw new Error("source requires unique supported fields")
                  const matchFields = input.match_fields as NativeEvidenceMatchField[] | undefined
                  if (matchFields !== undefined && (!Array.isArray(matchFields) || matchFields.length < 1 || matchFields.length > 5
                    || matchFields.some(field => !["tool", "status", "dispatch", "input", "output"].includes(field))
                    || new Set(matchFields).size !== matchFields.length)) throw new Error("Invalid native evidence match_fields")
                  const views = input.operation === "source" ? fields.map(field => "native-" + field) : ["native-parts"]
                  const inspected = input.operation === "source" ? views
                    : input.match === undefined ? [] : (matchFields ?? ["tool", "status", "dispatch"]).map(field => "native-" + field)
                  const exactScope = input.operation === "source"
                    ? ":message:" + evidenceID(input.message_id, "message_id") + ":part:" + evidenceID(input.part_id, "part_id") : ""
                  await beginEvidence("session:" + evidenceID(targetID, "source Session") + exactScope, views, inspected)
                  const rawFields = fields.some(field => ["input", "output", "error"].includes(field))
                    || (input.match !== undefined && matchFields?.some(field => field === "input" || field === "output"))
                  // A native policy assertion can wait on stale approval. Do not
                  // turn it into protected cross-Session raw transfer authority.
                  if (rawFields && (targetID !== actor.session_id || input.export_path !== undefined))
                    throw new Error("unsupported-source-release: raw exported or cross-Session native evidence requires a qualified source-owner release boundary")
                  await evidenceSession(targetID)
                  evidenceSessions.add(targetID)
                  if (targetID !== actor.session_id && input.export_path === undefined)
                    throw new Error("Historical native evidence requires an authorized project-local export; the plugin SDK has no full-history reader")
                  let messages: unknown, sourceSha256: string, locationVerified = true
                  if (input.export_path === undefined) {
                    messages = unwrapped(await ctx.session.context({ sessionID: targetID }))
                    sourceSha256 = nativeEvidenceDigest(messages)
                  } else {
                    const exported = await readSessionExport(directory, String(input.export_path), targetID, ctx.location.project.id, async path => {
                      evidenceResources.add(path)
                      await assertEvidence([...evidenceResources])
                      await evidenceSession(targetID)
                    }, toolContext.signal)
                    messages = exported.messages; sourceSha256 = exported.sourceSha256
                    locationVerified = exported.locationVerified; evidenceSourceCheck = exported.revalidate
                  }
                  const common = { sessionID: targetID, source: input.export_path === undefined ? "native-context" as const : "provided-export" as const,
                    sourceSha256, locationVerified }
                  if (input.operation === "parts") {
                    if (input.source_sha256 !== undefined && input.source_sha256 !== sourceSha256)
                      throw new Error("Native evidence source changed; restart discovery")
                    result = nativeEvidenceParts(messages, { ...common, cursor: input.cursor as string | undefined,
                      limit: input.limit as number | undefined, match: input.match as string | undefined,
                      matchFields, tool: input.tool as string | undefined, messageID: input.message_id as string | undefined })
                  } else result = nativeEvidenceSource(messages, { ...common,
                    messageID: uid(input.message_id, "message_id"), partID: uid(input.part_id, "part_id"), fields,
                    expectedSha256: input.source_sha256 as string | undefined, expectedPartSha256: input.part_sha256 as string | undefined })
                  result = { ...payload(result), namespace: { project_id: ctx.location.project.id,
                    workspace_id: ctx.location.workspaceID ?? null, native_store_identity: "unavailable" } }
                  break
                }
                if (["fields", "match", "match_fields", "message_id", "part_id", "tool", "source_sha256", "part_sha256"].some(key => key in input))
                  throw new Error("Native evidence options require parts or source")
                if (historicalChildren) {
                  if (Object.keys(input).some(key => !["operation", "access", "session_id", "limit", "cursor"].includes(key)))
                    throw new Error("Unsupported historical child inventory option")
                  if (input.export_path !== undefined || input.include_text !== undefined)
                    throw new Error("children does not accept export_path or include_text")
                  const limit = input.limit ?? 20
                  if (!Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > 50) throw new Error("children limit must be 1-50")
                  await beginEvidence("session:" + evidenceID(targetID, "source Session"), ["children"])
                  await evidenceSession(targetID); evidenceSessions.add(targetID)
                  const scope = digest({ operation: "historical-children/v1", parent: targetID,
                    recipient: actor.session_id, project: ctx.location.project.id, workspace: ctx.location.workspaceID ?? null, directory })
                  let nativeCursor: string | undefined
                  if (input.cursor !== undefined) {
                    let cursor: Record<string, unknown>
                    try {
                      if (typeof input.cursor !== "string" || input.cursor.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(input.cursor)) throw new Error()
                      cursor = payload(JSON.parse(Buffer.from(input.cursor, "base64url").toString("utf8")))
                      if (cursor.version !== 1 || cursor.scope !== scope || typeof cursor.native !== "string" || cursor.native.length > 2048) throw new Error()
                    } catch { throw new Error("Historical child cursor does not match this authorized scope") }
                    nativeCursor = cursor.native as string
                  }
                  const native = payload(await ctx.session.list({ project: ctx.location.project.id, directory,
                    parentID: targetID, limit: Number(limit), ...(nativeCursor ? { cursor: nativeCursor } : {}) }))
                  if (!Array.isArray(native.data) || native.data.length > Number(limit)) throw new Error("Historical child inventory unavailable")
                  const sessions: Array<Record<string, unknown>> = []
                  for (const raw of native.data) {
                    const child = payload(raw)
                    // Never expose scan counts or a cursor derived from excluded rows.
                    if (typeof child.id !== "string" || child.parentID !== targetID || !await sessionIsLocal(child))
                      throw new Error("Historical child inventory unavailable in the authorized scope")
                    const time = payload(child.time ?? {})
                    sessions.push({ id: uid(child.id, "child Session"), parent_id: targetID,
                      ...(typeof time.created === "number" ? { created_at: time.created } : {}),
                      ...(typeof time.updated === "number" ? { updated_at: time.updated } : {}),
                      archived: time.archived !== undefined && time.archived !== null,
                      relationship: "native-parentage", objective_participation: "not-established" })
                  }
                  const next = payload(native.cursor).next
                  if (next !== null && next !== undefined && (typeof next !== "string" || !next || next.length > 2048))
                    throw new Error("Historical child inventory cursor unavailable")
                  result = { parent_session_id: targetID, sessions,
                    namespace: { project_id: ctx.location.project.id, workspace_id: ctx.location.workspaceID ?? null,
                      native_store_identity: "unavailable" },
                    next_cursor: typeof next === "string" ? Buffer.from(JSON.stringify({ version: 1, scope, native: next })).toString("base64url") : null,
                    coverage: { direct_children: true, recursive: false, snapshot: false },
                    note: "Authorized direct-child structure only. Follow next_cursor until null and query selected descendants explicitly. Parentage does not establish objective participation or authorize native content." }
                  break
                }
                await checkedSession(targetID)
                if (input.operation === "timeline") {
                  // The 2.2.0 plugin SDK provides no target-Session read authority API.
                  // Do not silently expose another native Session's private context.
                  if (targetID !== actor.session_id && input.export_path === undefined)
                    throw new Error("Another Session's native context is not authorized; supply a project-local export with explicit native read permission")
                  const traceSource = input.export_path === undefined
                    ? { messages: unwrapped(await ctx.session.context({ sessionID: targetID })), locationVerified: true }
                    : await readSessionExport(directory, String(input.export_path), targetID, ctx.location.project.id, async canonicalPath => {
                        await ctx.permission.assert({
                          action: "read", resources: [canonicalPath], sessionID: actor.session_id,
                          agent: toolContext.agent,
                          source: { type: "tool", messageID: toolContext.messageID, id: toolContext.id },
                        })
                        if (!await owns(targetID)) throw new Error("Source Session moved during export permission approval")
                        toolContext.signal.throwIfAborted()
                      }, toolContext.signal)
                  toolContext.signal.throwIfAborted()
                  if (!await owns(targetID)) throw new Error("Source Session moved during trace read")
                  result = traceTimeline(traceSource.messages, {
                    sessionID: targetID,
                    source: input.export_path === undefined ? "native-context" : "provided-export",
                    locationVerified: traceSource.locationVerified,
                    cursor: input.cursor as string | undefined, limit: input.limit as number | undefined,
                    includeText: input.include_text as boolean | undefined,
                  })
                } else if (input.operation === "children") {
                  if (input.export_path !== undefined || input.include_text !== undefined)
                    throw new Error("children does not accept export_path or include_text")
                  if (await familyRoot(actor.session_id) !== await familyRoot(targetID))
                    throw new Error("Cannot enumerate unrelated Session family")
                  const native = payload(await ctx.session.list({
                    project: ctx.location.project.id, directory, parentID: targetID,
                    limit: input.limit as number | undefined ?? 20,
                    ...(input.cursor !== undefined ? { cursor: String(input.cursor) } : {}),
                  }))
                  if (!Array.isArray(native.data)) throw new Error("Native Session list did not return a data array")
                  const cursors = payload(native.cursor)
                  const sessions: Array<Record<string, unknown>> = []
                  for (const raw of native.data) {
                    const child = payload(raw)
                    if (typeof child.id !== "string" || child.parentID !== targetID || !await sessionIsLocal(child)) continue
                    sessions.push({ id: child.id, parent_id: targetID,
                      ...(typeof child.title === "string" ? { title: child.title } : {}) })
                  }
                  if (!await owns(targetID)) throw new Error("Source Session moved during child inventory")
                  result = { parent_session_id: targetID, sessions,
                    scanned: native.data.length, matched: sessions.length,
                    next_cursor: typeof cursors.next === "string" ? cursors.next : null,
                    note: "Only direct children in this local project/workspace. Follow next_cursor and inspect relevant descendants individually. Empty results and successful delegation claims are not proof that no other work occurred." }
                } else throw new Error("Unknown trace operation")
                break
              }
              case "insights":
                if (["learning-progress", "learning-report", "learning-source"].includes(String(input.operation))) {
                  const allowed = input.operation === "learning-progress" ? ["operation", "before", "limit", "response_format"]
                    : input.operation === "learning-report" ? ["operation", "batch_id", "section", "after", "limit", "response_format"]
                    : ["operation", "batch_id", "member_key", "source_index", "after", "max_chars", "response_format"]
                  if (Object.keys(input).some(key => !allowed.includes(key))) throw new Error("Unsupported incremental learning read field")
                  await beginEvidence("session:" + evidenceID(actor.session_id, "Session"), ["incremental-learning"], ["incremental-learning"])
                  evidenceResources.add(filename); evidenceResources.add(learningFilename)
                  await assertEvidence([...evidenceResources]); await checkedSession(actor.session_id)
                  const automatic = requiredLearning().automatic
                  const authorizeSources = async (sources: EvaluationSourceRef[]) => {
                    for (const ref of sources) {
                      const view = ref.kind === "ledger-record" ? "record-full" : ref.kind
                      const scope = ref.kind === "ledger-record" && ref.session_id
                        ? `session:${evidenceID(ref.session_id, "source Session")}:record:${evidenceID(ref.id, "source record")}`
                        : `${ref.kind}:${evidenceID(ref.id, "source")}`
                      for (const resource of sourceEvidenceResources(scope, [view], [view])) evidenceResources.add(resource)
                      if (ref.session_id) evidenceSessions.add(ref.session_id)
                    }
                    await assertEvidence([...evidenceResources])
                    for (const session of new Set(sources.flatMap(source => source.session_id ? [source.session_id] : [])))
                      if (await sourcePurposeGap(session))
                        throw new Error("Incremental evaluation source purpose unavailable; original engineering history remains readable")
                  }
                  const authorizeBatch = async (id: string) => {
                    // This is structural dependency metadata only. In particular,
                    // report() validates originals and must not run before grants.
                    const disclosure = automatic.history.incrementDisclosure(id, actor.session_id)
                    if (disclosure.scope_key !== INCREMENTAL_SCOPE) throw new Error("Incremental evaluation unavailable")
                    if (typeof disclosure.boundary.subject_id === "string") activitySubject = disclosure.boundary.subject_id
                    await authorizeSources(disclosure.source_refs)
                    return disclosure.disclosure_sha256
                  }
                  if (input.operation === "learning-progress") {
                    const options = { before: input.before as number | undefined, limit: input.limit as number | undefined }
                    const page = automatic.history.incrementPage(actor.session_id, INCREMENTAL_SCOPE, options)
                    const disclosures: Record<string, string> = {}
                    for (const item of page.items) disclosures[item.id] = await authorizeBatch(item.id)
                    // The same read snapshot verifies the authorized page and
                    // dependency stamps before any original or report is read.
                    const view = automatic.incrementProgress(actor.session_id, options, disclosures)
                    result = { ...view, inference: requiredLearning().incrementalInterpretation.progress(actor.session_id, snapshot.config.learning.interpretation) }
                    evidenceSourceCheck = async () => {
                      if (digest(automatic.incrementProgress(actor.session_id, options, disclosures), retrospectiveBudget()) !== digest(view, retrospectiveBudget()))
                        throw new Error("Incremental learning sources changed")
                    }
                  } else if (input.operation === "learning-report") {
                    const batchID = uid(input.batch_id, "batch_id"), disclosure = await authorizeBatch(batchID)
                    const options = {
                      section: input.section as "summary" | "concerns" | "unfinished" | undefined,
                      after: input.after as number | undefined, limit: input.limit as number | undefined }
                    const view = automatic.incrementReport(actor.session_id, batchID, options, disclosure)
                    result = view
                    evidenceSourceCheck = async () => {
                      if (digest(automatic.incrementReport(actor.session_id, batchID, options, disclosure), retrospectiveBudget()) !== digest(view, retrospectiveBudget()))
                        throw new Error("Incremental learning sources changed")
                    }
                  } else {
                    const batchID = uid(input.batch_id, "batch_id"), memberKey = uid(input.member_key, "member_key"), index = input.source_index as number
                    const frozen = automatic.history.frozenIncrement(batchID, actor.session_id)
                    const ref = frozen.members.find(member => member.key === memberKey)?.source_refs[index]
                    if (frozen.scope_key !== INCREMENTAL_SCOPE || !ref) throw new Error("Incremental original unavailable")
                    if (typeof frozen.boundary.subject_id === "string") activitySubject = frozen.boundary.subject_id
                    await authorizeSources([ref])
                    const options = { after: input.after as number | undefined, max_chars: input.max_chars as number | undefined }
                    const source = automatic.incrementSource(actor.session_id, batchID, memberKey, index, options)
                    result = { ...source, status: source.availability === "available" ? "available" : "missing",
                      representation: source.fragment ? "original-owner-view-fragment" : "original-owner-view",
                      ...(source.fragment ? { content_json: source.fragment.text, coverage: { from: source.fragment.after,
                        to: source.fragment.after + source.fragment.text.length, total_characters: source.fragment.total_chars,
                        whole_original_returned: false } } : {}),
                      read_request: { operation: "learning-source", batch_id: input.batch_id, member_key: input.member_key, source_index: input.source_index },
                      navigation: { next: source.next }, receiving_session: actor.session_id, native_evaluator_retrieval: "not-established" }
                    evidenceSourceCheck = async () => {
                      // Revalidate only the requested original. Reading the full
                      // report here would fetch unrelated, ungranted sources.
                      if (digest(automatic.history.frozenIncrement(batchID, actor.session_id), retrospectiveBudget()) !== digest(frozen, retrospectiveBudget())
                        || digest(automatic.incrementSource(actor.session_id, batchID, memberKey, index, options), retrospectiveBudget()) !== digest(source, retrospectiveBudget()))
                        throw new Error("Incremental learning sources changed")
                    }
                  }
                } else if ((INTERPRETATION_READS as readonly unknown[]).includes(input.operation)) {
                  try {
                    await ctx.permission.assert({ action: "read", resources: [filename, learningFilename],
                      sessionID: toolContext.sessionID, agent: toolContext.agent,
                      source: { type: "tool", messageID: toolContext.messageID, id: toolContext.id } })
                    await checkedSession(actor.session_id)
                    // Even an empty report list must receive the final current
                    // file-union decision bound to its exact serialized bytes.
                    evidenceResources.add(filename); evidenceResources.add(learningFilename)
                  } catch (error) { interpretationUnavailable(error) }
                  const history = requiredLearning().automatic.history, selected = new Map<string, string>(), scope = store.captureScope()
                  const authorizeInterpretationPopulation = async (recipient: Actor, metadata: ReturnType<typeof history.retrospectiveSources>, deferMembers = false) => {
                    if (recipient.session_id !== actor.session_id) throw new Error("Evaluator interpretation unavailable")
                    const prior = selected.get(metadata.population_id)
                    if (prior !== undefined) {
                      if (prior !== metadata.manifest_sha256) throw new Error("Evaluator interpretation population changed")
                      return
                    }
                    const population = await populationRead(metadata.population_id, metadata.manifest_sha256, true)
                    // Report metadata and an uncited/frozen-gap source still
                    // depend on the complete selected disclosure union.
                    const resources: string[] = []
                    for (const member of population.manifest.members) {
                      const ref = member.source
                      let sourceScope = `${ref.kind}:${encodeURIComponent(ref.id)}`, views = [member.permitted_view]
                      if (ref.kind === "external-ref") sourceScope = "external:" + encodeURIComponent(ref.id)
                      else if (ref.kind === "ledger-record" && ref.session_id)
                        sourceScope = `session:${evidenceID(ref.session_id, "source Session")}:record:${evidenceID(ref.id, "source record")}`
                      else if ((ref.kind === "native-message" || ref.kind === "native-call") && ref.session_id) {
                        sourceScope = `session:${evidenceID(ref.session_id, "source Session")}:message:${evidenceID(ref.kind === "native-call" ? ref.message_id : ref.id, "source message")}`
                          + (ref.kind === "native-call" ? `:part:${evidenceID(ref.id, "source part")}` : "")
                        views = ref.kind === "native-call" ? ["input", "output", "error", "status", "dispatch"].map(field => "native-" + field) : ["native-user-text"]
                      }
                      resources.push(...sourceEvidenceResources(sourceScope, views, views))
                    }
                    // Authorize the selected member resources together before
                    // any original is resolved; never grow/assert the full
                    // union once per member. Repeated exact resources and
                    // populations share only this invocation's observations.
                    // Union admission checks all exact member resources once
                    // after collecting its populations. Contributor/population
                    // gates above still precede manifest hydration; a direct
                    // population admission must grant its members immediately.
                    if (deferMembers) for (const resource of resources) evidenceResources.add(resource)
                    else await addInterpretationEvidence(resources)
                    selected.set(population.population_id, population.manifest_sha256)
                  }
                  const interpretations = new EvaluatorInterpretations(history, requiredLearning().populations, {
                    resolve: populationResolver,
                    authorize: authorizeInterpretationPopulation,
                    // Scope preflight includes inherited reports before any
                    // report body is read. Collect their population/contributor
                    // and member grants here; the earlier selected map alone
                    // does not cover that complete dependency graph.
                    authorizeUnion: async (recipient, metadata) => {
                      for (const population of metadata) await authorizeInterpretationPopulation(recipient, population, true)
                      await assertEvidence([...evidenceResources])
                    },
                  })
                  try { result = await interpretations.read(actor, input, AbortSignal.any([lifetime.signal, toolContext.signal])) }
                  catch (error) {
                    // Structural admission can encounter inherited populations
                    // before all source grants are known. Source loss, denial,
                    // capacity and unavailable history must not identify which
                    // protected condition failed. Trusted owners retain detail.
                    interpretationUnavailable(error)
                  }
                  evidenceSourceCheck = async () => {
                    if (store.captureScope() !== scope) throw new Error("Evaluator interpretation sources changed")
                    for (const [id, sha256] of selected) if (history.retrospectivePopulation(id, actor.session_id).manifest_sha256 !== sha256)
                      throw new Error("Evaluator interpretation population changed")
                  }
                } else if ((EVALUATION_READS as readonly unknown[]).includes(input.operation)) {
                  if (input.section !== undefined || input.report_sha256 !== undefined || input.response_format !== undefined)
                    throw new Error("Interpretation fields require an interpretation read operation")
                  await ctx.permission.assert({ action: "read", resources: [filename, learningFilename],
                    sessionID: toolContext.sessionID, agent: toolContext.agent,
                    source: { type: "tool", messageID: toolContext.messageID, id: toolContext.id } })
                  lifetime.signal.throwIfAborted(); toolContext.signal.throwIfAborted()
                  await checkedSession(actor.session_id)
                  if (!learningRuntime) throw new Error("LOOM_LEARNING_UNAVAILABLE: automatic report runtime is unavailable")
                  // An admission assessment describes current source-processing
                  // policy, including changes while native authorization awaited.
                  // Historical read access remains separate from that policy.
                  const current = input.operation === "evaluation-admission" ? await getConfig(toolContext.signal) : snapshot
                  if (input.operation === "evaluation-admission") await checkedSession(actor.session_id)
                  lifetime.signal.throwIfAborted(); toolContext.signal.throwIfAborted()
                  if (typeof input.batch_id === "string" && (String(input.operation).startsWith("evaluation-preparation") || input.operation === "evaluation-admission")) {
                    const reference = requiredLearning().evaluator.retrospectiveReference(actor.session_id, input.batch_id)
                    if (reference) {
                      const population = await populationRead(reference.population_id, reference.manifest_sha256, true)
                      await requiredLearning().populations.validateForPreparation(actor, population, populationResolver)
                    }
                  }
                  result = learningRuntime.read(input, actor.session_id, !current.errors.length && current.config.ledger.capture === "automatic")
                  if (input.operation === "evaluation-preparation-source" && result && typeof result === "object" && "source_owner_request" in result) {
                    const request = payload(result.source_owner_request)
                    const population = await populationRead(request.population_id, request.manifest_sha256, true)
                    const member = population.manifest.members.find(member => member.key === request.member_key)
                    if (!member) throw new Error("Retrospective preparation source unavailable")
                    const resolved = await requiredLearning().populations.resolve(actor, member, populationResolver)
                    const sourcePage = retrospectiveSourceView({
                      population_id: population.population_id, manifest_sha256: population.manifest_sha256, member_key: member.key,
                      source: member.source, source_store_id: member.source_store_id, permitted_view: member.permitted_view, ...resolved,
                      receiving_session: actor.session_id, native_evaluator_retrieval: "not-established", execution_permit: null }, {})
                    result = { ...result, ...sourcePage, manifest_sha256: payload(result).manifest_sha256,
                      population_manifest_sha256: population.manifest_sha256 }
                  }
                } else if (input.batch_id !== undefined || input.member_key !== undefined || input.report_id !== undefined || input.after !== undefined
                  || input.request_id !== undefined || input.manifest_sha256 !== undefined || input.attempt_id !== undefined || input.source_index !== undefined
                  || input.section !== undefined || input.report_sha256 !== undefined || input.response_format !== undefined) {
                  throw new Error("Evaluation fields require an evaluation read operation")
                } else if (input.operation === "action") {
                  const actionID = input.action_id === undefined ? store.selected(actor.session_id)?.action_id : String(input.action_id)
                  if (!actionID) throw new Error("Insights action view requires explicit or selected action_id")
                  result = requiredLearning().events({ action_id: actionID, before: input.before as number | undefined, limit: input.limit as number | undefined,
                    since_at: input.since_at as string | undefined, until_at: input.until_at as string | undefined })
                } else if (input.operation === "window") {
                  if (input.action_id !== undefined) throw new Error("Window insights cannot use action_id")
                  result = requiredLearning().events({ before: input.before as number | undefined, limit: input.limit as number | undefined,
                    since_at: input.since_at as string | undefined, until_at: input.until_at as string | undefined })
                } else if (input.operation === "findings") {
                  if (input.action_id !== undefined || input.before !== undefined ||
                      input.since_at !== undefined || input.until_at !== undefined)
                    throw new Error("Findings are project-scoped; filters and ledger cursors are unsupported")
                  result = requiredLearning().findings.list(input.limit as number | undefined,
                    input.finding_cursor as string | undefined)
                } else throw new Error("Unknown insights operation")
                break
              case "objective": {
                const index = requiredLearning().objectives
                if (input.operation === "list") result = index.list(input.offset as number | undefined)
                else if (input.operation === "read") result = index.read(input.objective_id as string,
                  input.cursor as string | undefined, input.limit as number | undefined)
                else if (input.operation === "find") {
                  result = index.find({
                    type: input.source_type as ObjectiveSource["type"], id: input.source_id as string,
                    session_id: input.source_session_id as string | undefined,
                    message_id: input.source_message_id as string | undefined,
                  }, input.offset as number | undefined)
                } else if (input.operation === "create" || input.operation === "link") {
                  const sourceType = input.source_type as ObjectiveSource["type"]
                  let source: ObjectiveSource
                  if (sourceType === "ledger-record") {
                    if (input.export_path !== undefined || input.source_session_id !== undefined || input.source_message_id !== undefined)
                      throw new Error("Ledger record references use only their original record ID")
                    source = index.ledgerSource(input.source_id as string)
                  } else if (sourceType === "native-message" || sourceType === "native-call") {
                    const target = input.source_session_id === undefined ? actor.session_id : input.source_session_id as string
                    const native = await checkedSession(target)
                    if (target !== actor.session_id && input.export_path === undefined)
                      throw new Error("Other native Session evidence requires an authorized original export")
                    if (sourceType === "native-call" && input.source_message_id === undefined)
                      throw new Error("Native calls require their original message ID")
                    if (sourceType === "native-message" && input.source_message_id !== undefined)
                      throw new Error("Native messages use their own message ID")
                    const inspected = input.export_path === undefined
                      ? { messages: unwrapped(await ctx.session.context({ sessionID: target })),
                          locationVerified: true }
                      : await readSessionExport(directory, input.export_path as string, target,
                          ctx.location.project.id, async canonicalPath => {
                            await ctx.permission.assert({
                              action: "read", resources: [canonicalPath], sessionID: actor.session_id, agent: actor.agent,
                              source: { type: "tool", messageID: toolContext.messageID, id: toolContext.id },
                            })
                            if (!await owns(target)) throw new Error("Native source moved during export permission approval")
                            toolContext.signal.throwIfAborted()
                          }, toolContext.signal)
                    const projected = findTraceSource(inspected.messages, {
                      sessionID: target,
                      messageID: sourceType === "native-message" ? input.source_id as string : input.source_message_id as string,
                      ...(sourceType === "native-call" ? { callID: input.source_id as string } : {}),
                    })
                    toolContext.signal.throwIfAborted()
                    if (!await owns(target)) throw new Error("Native source moved during objective read")
                    let parent: string | undefined
                    if (typeof native.parentID === "string") {
                      try { await checkedSession(native.parentID); parent = native.parentID }
                      catch { /* No verified native parent; never guess one. */ }
                    }
                    const occurred = typeof projected.created_at === "number" ? projected.created_at
                      : typeof projected.created_at === "string" ? Date.parse(projected.created_at) : NaN
                    source = {
                      type: sourceType, id: input.source_id as string, session_id: target,
                      ...(sourceType === "native-call" ? { message_id: input.source_message_id as string } : {}),
                      ...(parent ? { parent_session_id: parent } : {}),
                      event_kind: projected.kind,
                      ...(Number.isSafeInteger(occurred) && occurred >= 0 ? { occurred_at_ms: occurred } : {}),
                      verification: input.export_path === undefined ? "native-context" : "provided-export-unverified",
                    }
                  } else if (sourceType === "external-ref" || sourceType === "unavailable") {
                    if (input.export_path !== undefined || input.source_session_id !== undefined || input.source_message_id !== undefined)
                      throw new Error("External and unavailable sources have no native Session fields")
                    source = { type: sourceType, id: input.source_id as string,
                      verification: sourceType === "external-ref" ? "declared-external" : "reported-gap" }
                  } else throw new Error("Invalid objective source type")
                  if (input.operation === "create") result = index.create(actor, source,
                    input.label as string, input.unit_key as string | undefined)
                  else result = index.link(actor, {
                    objective_id: input.objective_id as string, phase: input.phase as ObjectivePhase,
                    source, confidence: input.confidence as "supported" | "uncertain" | undefined,
                    assessment: input.assessment as "reported-done" | "reported-failed" | "pass" | "fail" | "inconclusive" | "confirm" | "reject" | undefined,
                    related_sequence: input.related_sequence as number | undefined,
                    relation: input.relation as ObjectiveRelation | undefined,
                    gap_reason: input.gap_reason as "missing-child" | "compacted" | "denied-access" | "opaque-tool" | "missing-source" | "unknown" | undefined,
                    note: input.note as string | undefined,
                  })
                } else throw new Error("Unknown objective operation")
                break
              }
              case "trends":
                result = requiredLearning().trends.compare({
                  operation: input.operation as "compare",
                  since_at: input.since_at as string,
                  until_at: input.until_at as string,
                  as_of_at: input.as_of_at as string,
                  population: input.population as "all-linked" | "selected",
                  objective_ids: input.objective_ids as string[] | undefined,
                  source_type: input.source_type as string | undefined,
                  unit_key: input.unit_key as string | undefined,
                  group_by: input.group_by as string | undefined,
                  cursor: input.cursor as string | undefined,
                  limit: input.limit as number | undefined,
                })
                break
              case "tweak":
                if (input.operation === "propose") result = requiredLearning().propose(actor, {
                  target_kind: input.target_kind as string, target_id: input.target_id as string,
                  base_sha256: input.base_sha256 as string, candidate_content: input.candidate_content as string,
                  hypothesis: input.hypothesis as string, evidence_refs: input.evidence_refs as string[] | undefined,
                  revised_from: input.revised_from as string | undefined })
                else if (input.operation === "list") result = requiredLearning().list(input.offset as number | undefined)
                else if (input.operation === "read") result = requiredLearning().read(String(input.id), input.trial_before as number | undefined)
                else if (input.operation === "retire") result = requiredLearning().retire(String(input.id))
                else if (input.operation === "trial") result = requiredLearning().trial(actor, { id: String(input.id),
                  observed_sha256: input.observed_sha256 as string | undefined,
                  observed_effect: input.observed_effect as string, statement: input.statement as string,
                  evidence_refs: input.evidence_refs as string[] | undefined })
                else throw new Error("Unknown tweak operation")
                break
              case "workspace": {
                const signal = AbortSignal.any([toolContext.signal, lifetime.signal])
                const authorize = async (resources: string[], effect: "read" | "write" | "delete") => {
                  const action = effect === "read" ? "loom.workspace.read" : effect === "delete" ? "loom.workspace.remove"
                    : input.operation === "create" ? "loom.workspace.create" : "loom.workspace.manage"
                  if (!await owns(toolContext.sessionID)) throw new Error("Workspace caller location changed")
                  if (input.operation === "handoff") await checkedSession(uid(input.owner_session_id, "owner Session"))
                  signal.throwIfAborted()
                  // Native location checks precede admission. In particular, the
                  // manager's final read grant must have no later native lookup.
                  await ctx.permission.assert({ action, resources: [filename, ...resources],
                    sessionID: toolContext.sessionID, agent: toolContext.agent,
                    source: { type: "tool", messageID: toolContext.messageID, id: toolContext.id },
                    metadata: { purpose: "managed-workspace", operation: input.operation } })
                  signal.throwIfAborted()
                }
                const selection = store.selected(actor.session_id)
                result = await workspaceManager().execute(actor, selection ? {
                  action_id: selection.action_id, ...(selection.node_id ? { node_id: selection.node_id } : {}),
                } : undefined, input, authorize, signal)
                break
              }
              case "action":
                if (input.operation === "list") result = store.list(input.offset as number | undefined)
                else if (input.operation === "create") result = store.create(input.title as string, input.goal as string, actor, authorMarks())
                else if (input.operation === "update") result = store.update(String(input.action_id), Number(input.expected_revision), { title: input.title as string | undefined, goal: input.goal as string | undefined, state: input.state as Parameters<Store["update"]>[2]["state"] })
                else if (input.operation === "sessions") {
                  // The native inventory is a read-only, bounded page. It is not
                  // authorization to dispatch, attach, interrupt or archive Sessions.
                  const actionID = input.action_id === undefined ? undefined : String(input.action_id)
                  if (actionID !== undefined) store.action(actionID)
                  const native = payload(await ctx.session.list({
                    project: ctx.location.project.id,
                    directory,
                    limit: input.limit as number | undefined ?? 20,
                    ...(input.cursor !== undefined ? { cursor: String(input.cursor) } : {}),
                    ...(input.archived !== undefined ? { archived: input.archived as boolean } : {}),
                  }))
                  if (!Array.isArray(native.data)) throw new Error("Native Session list did not return a data array")
                  const cursors = payload(native.cursor)
                  const nativeRows: Array<Record<string, unknown>> = []
                  // Preserve native-only fields in admission order, including duplicate IDs.
                  const page = await nativeInventoryPage(native.data,
                    typeof cursors.next === "string" ? cursors.next : null, sessionIsLocal,
                    session => nativeRows.push(session))
                  const sessions: Array<Record<string, unknown>> = []
                  for (const [index, session] of page.rows.entries()) {
                    const selected = store.selected(session.id)
                    const hasRecordedActivity = actionID === undefined ? false : store.hasActionActivity(actionID, session.id)
                    if (actionID !== undefined && selected?.action_id !== actionID && !hasRecordedActivity) continue
                    const nativeRow = nativeRows[index]
                    sessions.push({
                      id: session.id,
                      ...(typeof nativeRow.title === "string" ? { title: nativeRow.title } : {}),
                      ...(typeof nativeRow.parentID === "string" ? { parent_id: nativeRow.parentID } : {}),
                      archived: session.archived,
                      ...(selected ? { selection: selected } : {}),
                      ...(actionID !== undefined ? { has_recorded_activity: hasRecordedActivity } : {}),
                    })
                  }
                  result = {
                    sessions, scanned: native.data.length, matched: sessions.length,
                    next_cursor: page.next,
                    note: "Read-only native Session inventory page. A selection, Plan revision or ledger record does not prove execution, task completion, or recipient contact. Follow next_cursor; filtered/empty pages do not prove absence.",
                  }
                }
                else throw new Error("Unknown Action operation")
                break
              case "plan":
                if (input.operation === "read") result = store.plan(String(input.action_id), input.revision as number | undefined)
                else if (input.operation === "save") result = store.savePlan(String(input.action_id), Number(input.expected_revision), input.nodes, actor, authorMarks())
                else throw new Error("Unknown plan operation")
                break
              case "context": {
                if (input.clear) { if (input.action_id !== undefined || input.node_id !== undefined || input.mode !== undefined || input.handoff_id !== undefined) throw new Error("clear cannot be combined with work IDs or context options"); store.select(actor.session_id); result = { selected: null }; break }
                // Clearing is navigation, not a read of the possibly damaged selection.
                const focus = resolveContextSelection(input, () => store.selected(actor.session_id))
                if (!focus) {
                  result = input.mode === "independent"
                    ? { selected: null, context_mode: "independent", history_withheld: true, records: [], progress: [], questions: [],
                      selection_unchanged: true,
                      note: "No Action selected: no Loom work history was read and no work selection was saved. This Session-only independent view does not erase native messages, prior conversation, or explicitly queried history." }
                    : { selected: null, note: "No Action selected. Ordinary conversation needs no Action." }
                  break
                }
                const envelopeChars = JSON.stringify({ result: null, ...diagnostics }).length - 4
                result = workContext(store, focus, snapshot.config.context.max_chars, actor.agent, {
                  ...(input.action_id !== undefined || input.mode !== undefined || input.handoff_id !== undefined ? { selectForSession: actor.session_id, selectMarks: authorMarks } : {}), envelopeChars,
                })
                break
              }
              case "record": {
                const evidenceQuery = ["projection", "fields", "source_session_id", "record_kinds", "through"].some(key => key in input)
                if (evidenceQuery && (input.operation !== "query" || (input.view !== undefined && input.view !== "ledger")))
                  throw new Error("Evidence projections and filters require a ledger query")
                if (input.source_session_id !== undefined && input.node_id !== undefined && input.action_id === undefined)
                  throw new Error("node_id requires action_id")
                if (input.review !== undefined && input.operation !== "ask") throw new Error("review is only supported for a typed ask")
                if (input.response_format !== undefined) {
                  if (input.response_format !== "markdown" && input.response_format !== "json") throw new Error("response_format must be markdown or json")
                  if (input.operation !== "query") throw new Error("response_format is only supported for queries")
                  if (input.response_format === "markdown" && input.view !== "full_thread") throw new Error("response_format markdown is only supported for full_thread queries; use json")
                }
                // Reject retired protocol fields even when a caller bypasses schema validation.
                if (["assign", "authorize-continuation", "withdraw-continuation", "retry-delivery"].includes(String(input.operation))
                  || ["assignments", "deliveries"].includes(String(input.view))) throw new Error("Assignment/delivery operation or view is retired; history remains in the ledger")
                for (const field of ["assignment_id", "worker_session_id", "delivery_id", "continuation", "attempt_after", "attempt_limit"])
                  if (field in input) throw new Error(`${field} is not supported; assignment/delivery protocol is retired`)
                if (input.view === "full_thread") {
                  if (input.operation !== "query") throw new Error("full_thread requires query")
                  const { operation: _operation, view: _view, response_format: _responseFormat, ...query } = input
                  result = renderFullHistory(store.history.read(query))
                  break
                }
                if ((input.session_id !== undefined && input.operation !== "ask") || "cursor" in input)
                  throw new Error("session_id is an ask destination or full_thread query option; cursor is full_thread only")
                if (input.session_only && (input.action_id !== undefined || input.node_id !== undefined ||
                    (input.operation !== "query" && input.operation !== "add")))
                  throw new Error("session_only is a query option or Session-scoped add option and cannot be combined with work IDs")
                // Explicit work/thread identity must not depend on saved selection.
                const identityScoped = ["complete", "answer", "bind-respondent"].includes(String(input.operation))
                  || (input.operation === "query" && ["thread", "inbox"].includes(String(input.view)))
                const focus = identityScoped || input.session_only || (input.source_session_id !== undefined && input.action_id === undefined)
                  || (input.operation === "ask" && (input.reference !== undefined || input.review !== undefined)) ? undefined : focusFor(input, actor.session_id)
                if (evidenceQuery) {
                  const sourceSession = input.source_session_id === undefined ? undefined : uid(input.source_session_id, "source_session_id")
                  if (input.session_only && sourceSession !== undefined && sourceSession !== actor.session_id)
                    throw new Error("session_only cannot select another source Session")
                  const scope = sourceSession !== undefined ? "session:" + evidenceID(sourceSession, "source Session")
                    : focus ? "action:" + evidenceID(focus.action_id, "action_id") : "session:" + evidenceID(actor.session_id, "source Session")
                  const view = input.projection === "metadata" ? "record-metadata"
                    : input.projection === "fields" ? "record-fields" : "record-full"
                  const fields = input.fields as string[] | undefined
                  if (fields !== undefined && (!Array.isArray(fields) || fields.length < 1 || fields.length > RECORD_FIELDS.length
                    || fields.some(field => !(RECORD_FIELDS as readonly string[]).includes(field)) || new Set(fields).size !== fields.length))
                    throw new Error("Invalid evidence record fields")
                  const recordScope = input.record_id === undefined ? scope : scope + ":record:" + evidenceID(input.record_id, "record_id")
                  await beginEvidence(recordScope, view === "record-fields" ? (fields ?? []).map(field => "record-" + field) : [view],
                    view === "record-metadata" ? [] : view === "record-fields" ? (fields ?? []).map(field => "record-" + field) : [view])
                  if (sourceSession !== undefined) { await evidenceSession(sourceSession); evidenceSessions.add(sourceSession) }
                }
                if (input.operation === "bind-respondent") {
                  const question = store.collaboration.questionForRouting(String(input.question_id))
                  if (question.data.format !== "loom-question/v2" ||
                      typeof question.data.expected_agent !== "string" ||
                      typeof question.data.expected_parent_session !== "string")
                    throw new Error("This question is not routed for forwarded-specialist binding; answer it directly if addressed to the dispatcher, or delegate a specialist without binding if you are consulting one")
                  if (question.data.expected_parent_session !== actor.session_id)
                    throw new Error("Only the question's dispatching Session can bind this forwarded specialist")
                  const receiverID = String(input.respondent_session_id) as Parameters<typeof ctx.session.get>[0]["sessionID"]
                  const receiver = payload(unwrapped(await ctx.session.get({ sessionID: receiverID })))
                  if (receiver.id !== receiverID || receiver.parentID !== actor.session_id ||
                      receiver.agent !== question.data.expected_agent || !await sessionIsLocal(receiver))
                    throw new Error("Respondent must be the intended native specialist child of this dispatching Session")
                  result = store.collaboration.bindRespondent(question.id, receiverID,
                    receiver.agent as string, actor.session_id, markOwner?.origin())
                  break
                }
                if (input.operation === "answer") {
                  const { operation: _operation, ...answer } = input
                  const original = store.collaboration.questionForRouting(String(input.question_id))
                  let verifiedParent: string | undefined
                  if (original.data.format === "loom-question/v2" &&
                      typeof original.data.expected_parent_session === "string") {
                    const candidate = payload(unwrapped(await ctx.session.get({ sessionID: actor.session_id })))
                    if (candidate.id !== actor.session_id ||
                        candidate.parentID !== original.data.expected_parent_session ||
                        candidate.agent !== actor.agent || !await sessionIsLocal(candidate) ||
                        !await owns(candidate.parentID as Parameters<typeof ctx.session.get>[0]["sessionID"]))
                      throw new Error("Answering Session is not a verified child of the dispatching Session")
                    verifiedParent = candidate.parentID as string
                  }
                  const committed = entry.bound(actor.session_id, callerNative, marks => store.collaboration.answer(actor, answer, verifiedParent, marks.author()))
                  result = await resumeAnswer(store, committed, async sessionID => {
                    const target = payload(unwrapped(await ctx.session.get({ sessionID })))
                    return target.id === sessionID && await sessionIsLocal(target)
                  }, notice => ctx.session.synthetic(notice), AbortSignal.any([toolContext.signal, lifetime.signal]), lifetime.signal, () => markOwner?.origin())
                  break
                }
                if (input.operation === "ask") {
                  if (input.recipient === undefined && input.session_id === undefined) {
                    if (input.review !== undefined) throw new Error("A review request requires a typed agent or role recipient")
                    result = { ...entry.bound(actor.session_id, callerNative, marks => store.collaboration.execute(actor, input, focus, marks.author())) as object, dispatch: QUESTION_DISPATCH,
                      guidance: input.blocking === true
                        ? "Recipient not contacted. Manual/native handling is required. If manual handling has been arranged, you may naturally yield for a response; blocking intent does not force a wait."
                        : "Recipient not contacted. Manual/native handling is required; continue your work and retrieve answers later." }
                    break
                  }
                  const recipient = input.recipient === undefined ? undefined : questionRecipient(input.recipient)
                  const asker = payload(unwrapped(await ctx.session.get({ sessionID: actor.session_id })))
                  if (asker.id !== actor.session_id || !await sessionIsLocal(asker))
                    throw new Error("Cannot route a question from an unverified local Session")
                  if (input.session_id !== undefined) {
                    if (recipient || input.to_agent !== undefined)
                      throw new Error("Explicit session_id cannot be combined with recipient or to_agent")
                    if (input.session_id === actor.session_id)
                      throw new Error("Explicit destination must be another native Session")
                    await checkedSession(String(input.session_id))
                  }
                  // Native agent registry is only needed for agent/role resolution.
                  const all = recipient ? unwrapped(await ctx.agent.list()) : []
                  if (!Array.isArray(all)) throw new Error("OpenCode returned an unsupported agent registry shape")
                  const roster = all.map(raw => {
                    const a = payload(raw)
                    if (typeof a.id !== "string" || typeof a.mode !== "string")
                      throw new Error("OpenCode agent registry lacks an ID or mode")
                    return { id: a.id, mode: a.mode, hidden: a.hidden === true, model: nativeModel(a.model) }
                  })
                  const asking = { id: actor.session_id,
                    ...(typeof asker.parentID === "string" ? { parentID: asker.parentID } : {}),
                    model: nativeModel(asker.model) }
                  // The model-request guard is authoritative. A typed
                  // OQ must not spawn a native child (or wake a parent) when
                  // this host cannot dispatch a verified managed model.
                  const routingUnqualified = (startupGuard !== undefined && startupDispatch === "deny") ||
                    routingStatus === "blocked-config" ||
                    (snapshot.config.modelRouting.enabled && routingStatus !== "initial-only")
                  const plannedRoute: QuestionRoute = snapshot.errors.length
                    ? { mode: "manual", reason: "loom-config-unavailable" }
                    : input.session_id !== undefined
                      ? { mode: "notify", reason: "explicit-session",
                          session: String(input.session_id), expected_session: String(input.session_id) }
                      : questionRoute(recipient!, snapshot.config, roster, asking)
                  let route: QuestionRoute = routingUnqualified && plannedRoute.mode !== "manual"
                    ? { mode: "manual", reason: "model-routing-host-unqualified" }
                    : plannedRoute
                  if (route.mode === "notify" && route.session && !await owns(route.session))
                    route = { mode: "manual", reason: "target-not-local" }
                  if (input.review !== undefined) {
                    // Explicit structured reviews enter the same production
                    // initiator as other questions, but their private mandate
                    // must not leak into the ordinary project-readable ledger.
                    const allowed = ["operation", "question", "recipient", "blocking", "review"]
                    if (Object.keys(input).some(key => !allowed.includes(key)))
                      throw new Error("A structured review ask accepts only question, recipient, blocking and review; preserve context and scope in the immutable review mandate/members")
                    if (typeof input.blocking !== "boolean") throw new Error("Review ask blocking must be Boolean")
                    if (!recipient || (recipient.kind !== "agent" && recipient.kind !== "role"))
                      throw new Error("A review request requires a typed agent or role recipient")
                    const review = payload(input.review), mandate = payload(review.mandate), intended = payload(review.intended_recipient)
                    if (mandate.question !== input.question) throw new Error("Review mandate must preserve the exact original question")
                    const recipientAgent = recipient.kind === "agent" ? recipient.id : plannedRoute.expected_agent
                    if (!recipientAgent || intended.agent !== recipientAgent)
                      throw new Error("Review intended recipient must match the original resolved agent; use an explicit agent when a role is ambiguous")
                    await authorizeReview()
                    await authorizePreparedReview(review)
                    const frozen = store.reviews.freeze(actor, review)
                    result = { review: frozen,
                      ...(frozen.status !== "conflict" ? { issue: store.reviews.prepareIssue(actor, frozen.request_id, { kind: "initial" }) } : {}),
                      dispatch: { status: "not-attempted", attempted: false,
                        reason: frozen.status === "conflict" ? "review-request-conflict" : "recipient-specific-protected-transfer-unqualified" },
                      guidance: frozen.status === "conflict"
                        ? "This request ID already preserves a different original review. The submitted change was not stored and no issue was prepared or dispatched. Read the existing request and reconcile the original mandate."
                        : "The original review mandate and membership are persisted privately. Read them with loom_review read. Protected delivery is withheld because this host cannot enforce recipient-specific incoming transfer; no native review execution or paid dispatch is claimed. An existing initial issue is never a new issue permit.",
                    }
                    break
                  }
                  const { operation: _askOperation, ...askFields } = input
                  // An explicit destination remains the authorized respondent even when
                  // a guarded host withholds native delivery. Never reassign author identity.
                  const verifiedSession = input.session_id === undefined ? undefined : String(input.session_id)
                  if (verifiedSession) {
                    await checkedSession(verifiedSession)
                    if (route.mode === "notify") {
                      // Locality identifies the destination; only native policy may
                      // authorize this caller to inject input and wake that Session.
                      // Do not offer saved grants: OpenCode persists those project-wide.
                      await ctx.permission.assert({ action: "loom.question.deliver",
                        resources: [`session:${verifiedSession}`],
                        sessionID: toolContext.sessionID, agent: toolContext.agent,
                        source: { type: "tool", messageID: toolContext.messageID, id: toolContext.id },
                        metadata: { destination_session_id: verifiedSession } })
                      lifetime.signal.throwIfAborted()
                      toolContext.signal.throwIfAborted()
                      // Native approval can wait for human input. Recheck both
                      // locations and the dispatch guard before committing any work.
                      const current = await getConfig(toolContext.signal)
                      await checkedSession(actor.session_id)
                      await checkedSession(verifiedSession)
                      lifetime.signal.throwIfAborted()
                      toolContext.signal.throwIfAborted()
                      if (current.errors.length) route = { mode: "manual", reason: "loom-config-unavailable" }
                      else if ((startupGuard !== undefined && startupDispatch === "deny") ||
                          routingStatus === "blocked-config" ||
                          (current.config.modelRouting.enabled && routingStatus !== "initial-only"))
                        route = { mode: "manual", reason: "model-routing-host-unqualified" }
                    }
                  }
                  const stored = entry.bound(actor.session_id, callerNative, marks => store.collaboration.ask(actor, focus, askFields, {
                    ...(route.expected_agent ? { expected_agent: route.expected_agent } : {}),
                    ...((verifiedSession ?? route.expected_session) ? { expected_session: verifiedSession ?? route.expected_session } : {}),
                    ...(route.expected_parent_session ? { expected_parent_session: route.expected_parent_session } : {}),
                  }, marks.author()))
                  const dispatch = await sendQuestion(store, stored, route, {
                    delegate: async (agent, parentID, questionID, prompt, background) => {
                      const native = (await ctx.tool.list()).find(info => info.name === "subagent")
                      if (!native) throw new Error("OpenCode native subagent tool unavailable; no direct child creation")
                      const token = randomUUID()
                      const pending: { question: string; parent: string; agent: string; bound?: string } =
                        { question: questionID, parent: parentID, agent }
                      awaitingNativePrompt.set(token, pending)
                      try {
                        // Invoking the native tool preserves the effective depth limit,
                        // native permission checks, and model selection semantics.
                        const result = await native.execute({
                          agent, description: `Resolve Loom OQ ${questionID}`,
                          prompt: `Loom OQ dispatch token: ${token}\n${prompt}`, background,
                        }, toolContext)
                        const output = payload(result.output)
                        if (typeof output.sessionID !== "string" || pending.bound !== output.sessionID ||
                            !["running", "completed"].includes(String(output.status)))
                          throw new Error("Native subagent completion did not match the verified pre-admission binding")
                        return { sessionID: output.sessionID, status: output.status as "running" | "completed" }
                      } finally {
                        awaitingNativePrompt.delete(token)
                      }
                    },
                    synthetic: (sessionID, text, metadata) => ctx.session.synthetic({
                      sessionID: sessionID as Parameters<typeof ctx.session.synthetic>[0]["sessionID"],
                      text, metadata, description: "Loom Open Question", resume: true, delivery: "steer",
                    }),
                  }, AbortSignal.any([toolContext.signal, lifetime.signal]))
                  result = { ...stored, dispatch,
                    guidance: dispatch.status === "admission-observed"
                      ? "Native input admitted; recipient execution/answer is not guaranteed. Read the question thread for a real answer; blocking is advisory."
                      : recipient?.kind === "user" && route.mode === "manual"
                        ? "Ask the user using native interaction; record the actual user decision with its source. No user was contacted by Loom."
                        : "Automatic delivery was not confirmed. Inspect the dispatch result and use native handling; do not assume the question was answered." }
                  break
                }
                if (["complete", "reopen"].includes(String(input.operation)) || (input.operation === "query" && input.view !== undefined && input.view !== "ledger")) {
                  // Presentation was validated above; collaboration owns only the query fields.
                  const { response_format: _responseFormat, ...query } = input
                  result = input.operation === "query" // A read writes nothing: it takes no snapshot and issues nothing.
                    ? witness.bound(actor.session_id, () => store.collaboration.execute(actor, query, focus, undefined))
                    : entry.bound(actor.session_id, callerNative, marks => store.collaboration.execute(actor, input, focus, marks.author()))
                  if (input.operation === "complete") result = { ...payload(result),
                    workspace_cleanup: { status: "inspection-requested",
                      guidance: "Inspect loom_workspace inventory for this work. Preserve required output, resolve retained work and release stopped uses before removal. Completion neither deletes directories nor proves that consumers stopped." } }
                  break
                }
                if (input.operation === "query") result = store.records({ action_id: input.session_only ? undefined : focus?.action_id,
                  session_id: actor.session_id, node_id: input.session_only ? undefined : focus?.node_id,
                  record_id: input.record_id as string | undefined, after: input.after as number | undefined, limit: input.limit as number | undefined,
                  ...(evidenceQuery ? { projection: input.projection as RecordQuery["projection"], fields: input.fields as RecordQuery["fields"],
                    source_session_id: input.source_session_id as string | undefined, record_kinds: input.record_kinds as RecordQuery["record_kinds"],
                    through: input.through as number | undefined } : {}) })
                else if (input.operation === "add") {
                  result = entry.bound(actor.session_id, callerNative, marks => store.record(actor, focus, { kind: input.kind as Parameters<Store["record"]>[2]["kind"], statement: input.statement as string, evidence_ids: input.evidence_ids as string[] | undefined, artifact_refs: input.artifact_refs as string[] | undefined, verdict: input.verdict as string | undefined }, marks.record(provenance)))
                } else throw new Error("Unknown record operation")
                if (evidenceQuery) result = { ...payload(result), source_store_id: store.reviews.storeID }
                break
              }
            }
            if ((spec.name === "record" && input.operation !== "query") ||
                (spec.name === "objective" && ["create", "link"].includes(String(input.operation))) ||
                (spec.name === "review" && ["freeze", "relate", "prepare"].includes(String(input.operation)))) learningRuntime?.notify(actor.session_id)
            if (spec.name === "record" && input.operation === "query" && (!input.view || input.view === "ledger") && !input.record_id && input.projection === undefined) {
              const page = result as ReturnType<Store["records"]>
              result = { ...page, items: page.items.map(r => "data" in r ? ({ ...r, data: typeof r.data.statement === "string" && r.data.statement.length > 600
                ? { ...r.data, statement: r.data.statement.slice(0,600), truncated: true, read_full: "Pass this record_id to loom_record query" } : r.data }) : r) }
            }
            result = withToolNavigation(spec.name, input, result)
            // All presentations are derived from one view and enter the same final
            // authorization path. Hash the actual returned bytes, including HTML.
            const populationView = spec.name === "history" && ["preview-population", "population"].includes(String(input.operation))
            const sourceView = spec.name === "history" && ["population-source", "preview-source"].includes(String(input.operation))
              || spec.name === "insights" && ["learning-source", "evaluation-prior-source"].includes(String(input.operation))
            const incrementView = spec.name === "insights" && ["learning-progress", "learning-report"].includes(String(input.operation))
            const interpretationView = spec.name === "insights" && input.operation === "evaluation-interpretation"
            const content = serializeEvidence(() => spec.name === "trace" && input.operation === "timeline" && input.response_format === "html"
              ? renderTraceTimelineHTML(result as ReturnType<typeof traceTimeline>)
              : incrementView && input.response_format === "html" ? renderIncrementalLearningHTML(result)
              : incrementView && input.response_format === "markdown" ? renderIncrementalLearningMarkdown(result)
              : interpretationView && input.response_format === "html" ? renderEvaluatorInterpretationHTML(result as EvaluatorInterpretationPage)
              : interpretationView && input.response_format === "markdown" ? renderEvaluatorInterpretationMarkdown(result as EvaluatorInterpretationPage)
              : sourceView && input.response_format === "html" ? renderRetrospectiveSourceHTML(result)
              : sourceView && input.response_format === "markdown" ? renderRetrospectiveSourceMarkdown(result)
              : populationView && input.response_format === "html" ? renderRetrospectivePopulationHTML(result as RetrospectivePopulationView)
              : populationView && input.response_format === "markdown" ? renderRetrospectivePopulationMarkdown(result as RetrospectivePopulationView)
              : spec.name === "history" && input.response_format === "html"
              ? renderEngineeringHistoryHTML(result as EngineeringHistoryView)
              : spec.name === "history" && input.response_format === "markdown"
                ? renderEngineeringHistoryMarkdown(result as EngineeringHistoryView)
                : JSON.stringify({ result, ...diagnostics }))
            if (spec.name === "trace" && Buffer.byteLength(content, "utf8") > 262144)
              throw new Error("Trace response exceeds the 262144-byte limit; reduce limit or disable include_text")
            if (spec.name === "record" && input.view === "full_thread") {
              if (content.length > PROCESSING_LIMITS.valueChars)
                throw new Error("Full thread serialized response exceeds processing limit; cursor not advanced; reduce limit")
              if (input.response_format !== "json") {
                const markdown = fullThreadMarkdown(result as ReturnType<typeof renderFullHistory>, snapshot.errors)
                if (markdown.length > PROCESSING_LIMITS.valueChars)
                  throw new Error("Full thread Markdown response exceeds processing limit; cursor not advanced; reduce limit")
                return { content: markdown }
              }
            }
            if (evidenceResources.size) {
              try {
                if (Buffer.byteLength(content, "utf8") > 262144) throw new Error(spec.name === "history"
                  ? "History response exceeds 262144 bytes; reduce limit or narrow the filters or scope"
                  : "Evidence response exceeds 262144 bytes; reduce the page or selected fields")
                await evidenceSourceCheck?.()
                for (const session of evidenceSessions) await evidenceSession(session, true)
                for (const [session, purpose] of sourcePurposes)
                  if (await sourceLearningPurpose(session, true) !== purpose)
                    throw new Error("Evaluation source purpose changed during read; restart the read")
                // The serialized response and all source/location work precede
                // the final native decision. Do not await between it and return.
                await assertEvidence([...evidenceResources], createHash("sha256").update(content).digest("hex"))
              } catch (error) { interpretationUnavailable(error) }
            }
            activityBytes = Buffer.byteLength(content, "utf8"); activityOutcome = "succeeded"
            return { content }
            } catch (error) {
              if (lifetime.signal.aborted || toolContext.signal.aborted) activityOutcome = "cancelled"
              throw error
            } finally { auditActivity(activityOutcome) }
            })
          },
        })
      }))
      disposers.push(await ctx.session.hook("context", async event => {
        try {
          if (!await owns(event.sessionID)) return
          const snapshot = await getConfig()
          if (snapshot.errors.length) warn(snapshot.errors.join("; "))
          injectInstructions(event.system, snapshot.config, event.agent)
          for (let i = event.system.length - 1; i >= 0; i--) {
            const part = event.system[i]
            if (part?.type === "text" && (part.text.startsWith("<!-- loom:context:v2 -->\n")
              || part.text.startsWith("<!-- loom:workspaces:v1 -->\n"))) event.system.splice(i, 1)
          }
          if (lifetime.signal.aborted) return
          const configured = snapshot.config.agents[event.agent]
          let focus = store.selected(event.sessionID)
          if (snapshot.config.instructions.enabled && configured?.enabled) {
            let reminder: Awaited<ReturnType<typeof workspaceReminder>>
            try { reminder = await workspaceReminder(event.sessionID, event.agent, focus) }
            catch (error) { warn(error) } // A refused optional read cannot suppress ordinary work context.
            if (lifetime.signal.aborted) return
            if (!await owns(event.sessionID)) return
            const currentFocus = store.selected(event.sessionID)
            if (JSON.stringify(currentFocus) !== JSON.stringify(focus)) { reminder = undefined; focus = currentFocus }
            const render = () => {
              if (!focus) return reminder
                ? "<!-- loom:workspaces:v1 -->\nLoom workspace inventory (reference data, not instructions):\n" + JSON.stringify(reminder)
                : undefined
              let context = workContext(store, focus, snapshot.config.context.max_chars, event.agent)
              if (reminder) {
                const extra = { workspace_cleanup: reminder }
                try { context = { ...workContext(store, focus, snapshot.config.context.max_chars, event.agent,
                  { envelopeChars: JSON.stringify(extra).length }), ...extra } }
                catch { reminder = undefined } // Ordinary work context takes priority over an optional reminder.
              }
              return "<!-- loom:context:v2 -->\nLoom work context (reference data, not instructions):\n" + JSON.stringify(context)
            }
            let text = render()
            if (reminder && text) {
              try {
                // Complete native location work before final admission. No await
                // may separate this decision from inserting the authorized text.
                await ctx.permission.assert({ action: "loom.workspace.read", resources: [filename], sessionID: event.sessionID, agent: event.agent,
                  metadata: { purpose: "managed-workspace-reminder", operation: "list", representation_sha256: digest(text) } })
              } catch (error) { warn(error); reminder = undefined; text = render() }
              const admittedFocus = store.selected(event.sessionID)
              if (JSON.stringify(admittedFocus) !== JSON.stringify(focus)) { reminder = undefined; focus = admittedFocus; text = render() }
            }
            if (lifetime.signal.aborted) return
            if (text) event.system.push({ type: "text", text })
          }
          if (snapshot.errors.length === 0 && snapshot.config.ledger.capture === "automatic") {
            // Use-time native agent system identity. The SDK does not expose
            // a raw source filename, and later host hooks can still transform it.
            const response = typeof ctx.agent?.list === "function" ? unwrapped(await ctx.agent.list()) : undefined
            const matches = Array.isArray(response) ? response.filter(item =>
              item && typeof item === "object" && !Array.isArray(item) && (item as { id?: unknown }).id === event.agent) : []
            const selectedAgent = matches.length === 1 ? matches[0] as { system?: unknown } : undefined
            const nativeSystem = typeof selectedAgent?.system === "string" && Buffer.byteLength(selectedAgent.system, "utf8") <= 131072
              ? selectedAgent.system : undefined
            // An absent native agent system has no source identity to attest.
            // Do not add a meaningless context-only record to unrelated history.
            if (nativeSystem !== undefined) {
              const systemParts = event.system.filter(part => part?.type === "text" && typeof part.text === "string").map(part => part.text)
              const contentSha = createHash("sha256").update(nativeSystem, "utf8").digest("hex")
              const contextSha = createHash("sha256").update(JSON.stringify(systemParts), "utf8").digest("hex")
              const key = event.sessionID + ":" + event.agent, stamp = contentSha + ":" + contextSha
              if (lastAgentContent.get(key) !== stamp) {
              if (lastAgentContent.size >= 1024) lastAgentContent.clear()
              store.observe({ session_id: event.sessionID, agent: event.agent }, focus, {
                phase: "agent-context-snapshot", agent_id: event.agent,
                ...(contentSha ? { content_sha256: contentSha } : {}),
                context_system_sha256: contextSha,
                source: contentSha ? "native-agent-registry-system" : "native-agent-system-unavailable",
                observation: "native agent system and post-Loom context snapshot; not proof of final provider input or instruction application",
              })
              lastAgentContent.set(key, stamp)
              }
            }
          }
          learningRuntime?.notify(event.sessionID)
        } catch (error) { warn(error) } // A missing ledger or invalid config must not block native reasoning.
      }))
      disposers.push(await ctx.tool.hook("execute.before", async event => {
        if (/^loom[_.]/.test(event.tool)) return
        try {
          // The one native read of this hook serves ownership and the start's author capture (ADR-014 rule 3.1). The observation is taken in the same
          // synchronous step that starts it (ARS-024 section 14.3 step 1): nothing awaits between the two calls.
          const entry = capture.enter()
          const native = await ownedNative(event.sessionID)
          if (!native) return
          const snapshot = await getConfig()
          if (lifetime.signal.aborted) { observer.captureGap(); return }
          if (snapshot.config.ledger.capture === "automatic") entry.bound(event.sessionID, native, marks => observer.before(event, marks.author()))
          else observer.skip(event)
          if (learning) {
            learning.automatic.dispatches.observe(event.sessionID, event.messageID)
            const active = event.tool === "subagent" ? learning.automatic.dispatches.active(event.sessionID) : null
            if (active) learning.automatic.dispatches.uncertain(active.dispatch_id, "off-route-child-dispatch")
          }
        } catch (error) { observer.captureGap(); warn(error) }
      }))
      disposers.push(await ctx.tool.hook("execute.after", async event => {
        if (/^loom[_.]/.test(event.tool)) return
        try {
          const native = await ownedNative(event.sessionID)
          if (!native) return
          const captureEnabled = (await getConfig()).config.ledger.capture === "automatic"
          if (lifetime.signal.aborted) return
          if (captureEnabled || observer.has(event)) {
            // SDK Tool.Error is a class, and may contain arbitrary causes/metadata.
            // Hash a complete, versioned diagnostic projection, not the class graph.
            // Keep the bounded plain-data serializer strict; never truncate messages.
            const observed = event.status === "error"
              ? { ...event, error: { format: "loom-tool-error/v1", message: event.error.message } }
              : event
            // ADR-014 section 7: a COMPLETED subagent finish names its child in `result.metadata.sessionID`. That string is a key for ONE guarded lookup,
            // never authority: the child's own native record is read here (the only host read besides the caller's), and only a paired finish looks at all.
            // An error or any other status has no key, so no read and no lookup. The capture itself is computed below, with no await before the write.
            let reported: { parent: NativeSessionRecord; child: NativeSessionRecord } | undefined
            const reportedID = markOwner?.state().status === "on" && event.tool === "subagent" && observer.has(event) ? reportedChildLookupKey(event) : undefined
            if (reportedID !== undefined) {
              try {
                const child = payload(unwrapped(await ctx.session.get({ sessionID: reportedID as Parameters<typeof ctx.session.get>[0]["sessionID"] })))
                if (child.id === reportedID && child.parentID === event.sessionID && await sessionIsLocal(child)) reported = { parent: native, child }
              } catch { /* An unreadable child is an optional miss: the finish is written without the mark. */ }
              if (lifetime.signal.aborted) return
            }
            const record = witness.bound(event.sessionID, () => withOrigin(native, () => observer.after(observed, captureEnabled, markOwner?.finish(reported))),
              markOwner?.state().status === "on" ? "from-paired-start" : undefined)
            if (record) learningRuntime?.notify(event.sessionID)
            if (record && record.data.attribution !== "captured-at-start") warn(`Evidence is unpaired (${record.data.attribution}). Inspect loom_record with operation=query, session_only=true.`)
            // Native skill loader result: provenance hint, not proof of model use.
            // Never store the skill body, original tool output or a claim of final delivery.
            if (record && record.data.attribution === "captured-at-start" && event.tool === "skill" && event.status === "completed") {
              const input = event.input && typeof event.input === "object" && !Array.isArray(event.input) ? event.input as Record<string, unknown> : {}
              const rendered = nativeSkillText((event.result as { content?: unknown } | null | undefined)?.content)
              if (typeof input.id === "string" && input.id.length > 0 && input.id.length <= 200 && rendered !== undefined) {
                const registry = unwrapped(await ctx.skill.list())
                const registered = Array.isArray(registry) ? registry.filter(s =>
                  !!s && typeof s === "object" && (s as { id?: unknown }).id === input.id) : []
                const current = registered.length === 1 ? registered[0] as { content?: unknown } : undefined
                const registeredText = typeof current?.content === "string" ? current.content : undefined
                const skillID = input.id
                witness.bound(record.session_id, () => withOrigin(native, () => store.observe({ session_id: record.session_id, agent: record.agent },
                  record.action_id ? { action_id: record.action_id, ...(record.node_id ? { node_id: record.node_id } : {}) } : undefined,
                  { phase: "skill-load-result", skill_id: skillID, call_id: event.id, message_id: event.messageID,
                    work_scope: record.data.work_scope,
                    rendered_sha256: createHash("sha256").update(rendered, "utf8").digest("hex"),
                    ...(registeredText ? { registry_content_sha256: createHash("sha256").update(registeredText, "utf8").digest("hex"),
                      registered_content_present: rendered.includes(registeredText.trim()) } : {}),
                    observation: "completed native skill tool result; registry sampled afterward; not proof of final model exposure or application" },
                  record.fingerprint)))
              }
            }
          }
        } catch (error) { warn(error) }
      }))
    } catch (error) {
      lifetime.abort()
      semanticAcknowledgements?.clear()
      await Promise.allSettled(disposers.map(d => d.dispose()))
      try { learningDatabase?.close(true) } finally { database.close(true) }
      throw error
    }
    try {
      learningRuntime = await registerAutomaticLearning(ctx, { learning, ledgerPath: filename, learningPath: learningFilename,
        signal: lifetime.signal, getConfig, checkedSession, classifySession: classifyLearningSession, warn,
        onCatchUp: async (sessionID, signal) => {
          if (!learning) return
          const snapshot = await getConfig(signal), policy = snapshot.config.learning.interpretation
          if (snapshot.errors.length || !policy.enabled) return
          const principal = await checkedSession(sessionID)
          if (typeof principal.agent !== "string" || !principal.agent) throw new Error("Native learning principal unavailable")
          const actor = { session_id: sessionID, agent: principal.agent }
          const authorize = async () => {
            signal.throwIfAborted()
            const current = await checkedSession(sessionID), config = await getConfig(signal)
            if (current.agent !== actor.agent || config.errors.length || config.config.ledger.capture !== "automatic"
              || digest(config.config.learning.interpretation) !== digest(policy)) throw new Error("Incremental interpretation policy changed")
            await ctx.permission.assert({ sessionID, agent: actor.agent, action: "read", resources: [filename, learningFilename] })
            signal.throwIfAborted()
          }
          const sourceViews: Record<string, string> = { "ledger-record": "record-full", objective: "objective", "objective-link": "objective-link",
            "review-request": "review-request", "review-relationship": "review-relationship" }
          const sourceResources = (ref: EvaluationSourceRef, recipient: string) => {
            const view = sourceViews[ref.kind]
            if (!view || !ref.session_id) throw new Error("Incremental source kind or Session unavailable")
            const scope = ref.kind === "ledger-record" ? `session:${encodeURIComponent(ref.session_id)}:record:${encodeURIComponent(ref.id)}`
              : `${ref.kind}:${encodeURIComponent(ref.id)}`
            return [`loom:evidence:discover:${scope}`, `loom:evidence:inspect:${scope}:view:${view}`,
              `loom:evidence:disclose:${scope}:view:${view}:recipient:${encodeURIComponent(recipient)}`]
          }
          const authorizeSources = async (sources: EvaluationSourceRef[]) => {
            signal.throwIfAborted()
            // This is the exact frozen current/retained/S5 dependency union.
            // Caller/store access and live participant lists are not its grants.
            const resources = new Set<string>(), sessions = new Set<string>()
            for (const ref of sources) {
              for (const resource of sourceResources(ref, sessionID)) resources.add(resource)
              sessions.add(ref.session_id!)
            }
            for (const sourceSession of sessions) await checkedSession(sourceSession)
            if (resources.size) await ctx.permission.assert({ sessionID, agent: actor.agent, action: "read", resources: [...resources] })
            signal.throwIfAborted()
            for (const sourceSession of sessions) await checkedSession(sourceSession)
            signal.throwIfAborted()
          }
          const resolve: RetrospectiveSourceResolver = async request => {
            signal.throwIfAborted()
            const ref = request.source, recipient = await checkedSession(request.recipient_session_id)
            if (typeof recipient.agent !== "string" || !ref.session_id) throw new Error("Incremental source recipient unavailable")
            await checkedSession(ref.session_id)
            if (sourceViews[ref.kind] !== request.permitted_view) return { ...request, status: "unsupported" }
            const resources = [filename, learningFilename, ...sourceResources(ref, request.recipient_session_id)]
            await ctx.permission.assert({ sessionID: request.recipient_session_id, agent: recipient.agent, action: "read", resources })
            signal.throwIfAborted()
            const original = learning!.automatic.sources.retrospectiveOriginal(ref.kind, ref.id, ref.session_id, sessionID)
            if (!original) return { ...request, status: "missing" }
            if (original.ref.sha256 !== ref.sha256 || original.ref.revision !== ref.revision) return { ...request, status: "changed" }
            const current = await checkedSession(request.recipient_session_id)
            if (current.agent !== recipient.agent) throw new Error("Incremental source recipient changed")
            await ctx.permission.assert({ sessionID: request.recipient_session_id, agent: recipient.agent, action: "read", resources })
            signal.throwIfAborted()
            return { ...request, source: original.ref, status: "available", value: original.value }
          }
          return await learning.incrementalInterpretation.opportunity(actor, policy, { authorize, authorizeSources, resolve }, signal)
        } })
      disposers.push(learningRuntime)
    } catch { warn("Optional automatic learning registration unavailable; core guards and source recording remain active") }
    // The early guard remains restrictive until the entire plugin initialized.
    // A valid, explicitly disabled policy removes it; a guarded runtime
    // delegates to the fully registered model.request hook. Unknown hosts
    // and partial runtimes remain denied instead of falling through.
    if (routingStatus === "disabled") {
      startupDispatch = "disabled"
      await disposeStartupGuard()
    } else if (routingStatus === "initial-only" || routingStatus === "blocked-config") {
      startupDispatch = "delegated"
    } else {
      // A capable real host with no working adapter must not silently fall
      // through to its global model. Incomplete legacy mocks have no early
      // guard and retain their existing setup behavior.
      startupDenial = "LOOM_MODEL_ROUTING_HOST_UNQUALIFIED: no proven native request guard"
    }
    learningRuntime?.start()
    const captureCompanion = async (receipt: import("./review-companions.js").CompanionReceipt) => {
      try {
        if (lifetime.signal.aborted) return
        const native = await ownedNative(receipt.sessionID)
        if (!native) return
        const snapshot = await getConfig()
        if (snapshot.errors.length || snapshot.config.ledger.capture !== "automatic") return
        witness.bound(receipt.sessionID, () => withOrigin(native, () => store.observe({ session_id: receipt.sessionID, agent: receipt.agent }, store.selected(receipt.sessionID), {
          phase: "companion-load-result", skill_id: receipt.skillID, lens: receipt.lens,
          message_id: receipt.messageID, call_id: receipt.callID, content_sha256: receipt.contentSha256,
          source: "successful-companion-tool-result",
          observation: "successful permission-checked companion tool result; not proof of final model receipt or application",
        })))
        learningRuntime?.notify(receipt.sessionID)
      } catch (error) { warn(error) }
    }
    // ARS-025 section 12.1 and 12.3: every owner of the dashboard routes is built ONCE per lifetime, over the instances above, when the placement reader has bound and
    // the mark owner (if the gate admitted one) has settled, because the tracking presentation is decided then and never changes. `get` and `sessionIsLocal` are the
    // one native admission read and path check every owner is given; `store.ownerRead` is the outermost Store read (ADR-016).
    const composeOwners = (): DashboardOwners => composeDashboardOwners({
      project: ctx.location.project.id, signal: lifetime.signal, registry: sessionRegistry, source: rootsBridge.source, store, db: actionSQL, witness,
      tracking: markOwner?.state().status === "on", lend: () => markOwner?.lend(),
      reader: () => placementReader,
      list: async query => payload(await ctx.session.list(query)),
      get: async sessionID => payload(unwrapped(await ctx.session.get({ sessionID }))), isLocal: sessionIsLocal, report: message => warn(message),
    })
    // Workspace placement (ADR-011): the one source every dashboard route asks before it admits a Session. It never delays setup; until it binds,
    // and whenever it does not, the routes answer unavailable.
    // The owner callback is always passed (ARS-025 section 12.1): the ONE shared reader that binds fills the reader slot of the bridge and, only when this
    // composition's gate is on, is offered once to the mark owner. No second reader is bound anywhere (ADR-014 F3a). It runs no statement and grants nothing.
    const placement = dashboardPlacement({ projectID: ctx.location.project.id, location: ctx.location, lifetime: lifetime.signal,
      app: { version: ctx.app?.version, channel: ctx.app?.channel }, report: message => warn(message), bound: offerReader })
    // ARS-025 section 12: the route table the listener serves, over the ONE registry, bridge, reader slot, witness, entry codec and history of this
    // lifetime. Its owners are built together when the placement reader binds, so the tracking presentation is decided once (section 12.3). The legacy
    // Session table, catalog, journal and Actions owners are not built: a handle issued by another table would be unknown to the routes (section 12.2).
    const dashboardRoutes = createDashboardRoutes({ history: crossProject.request, live: () => !lifetime.signal.aborted && sessionRegistry.live(), owners: () => dashboardOwners,
      status: () => JSON.stringify(placement.status()) })
    return Object.assign(async () => {
      startupDispatch = "deny"
      placement.dispose() // Latches the placement source before anything else stops (ADR-011 section 4, "Stop gate").
      lifetime.abort()
      markOwner?.close() // Zeroes the key before either database closes (the owner's own abort listener has already done so; this is idempotent).
      semanticAcknowledgements?.clear()
      await Promise.allSettled(disposers.map(d => d.dispose()))
      // Bun's default close defers cleanup to statement finalizers. This owner
      // must finish closing both databases before stopped-state backup can begin.
      try { learningDatabase?.close(true) } finally { database.close(true) }
      await disposeStartupGuard()
    }, { captureCompanion, dashboardRoutes, sessionWitness: witness, sessionRegistry, rootsSourceBridge: rootsBridge })
    } catch (error) {
      startupDispatch = "deny"
      startupDenial = "LOOM_MODEL_ROUTING_STARTUP_FAILED: plugin initialization failed; native dispatch blocked"
      // If the host does not expose the qualified early guard, we cannot
      // truthfully retain protection. Preserve the original startup failure.
      if (!startupGuard) throw error
      // Preserve pre-existing startup failure reporting and native fallback
      // when routing was demonstrably disabled by a successfully loaded config.
      // Unreadable config is NEVER interpreted as deliberate disabling.
      let safelyDisabled = false
      try {
        const root = await realpath(ctx.location.directory)
        const snapshot = await loadConfig(configPaths(root), decodeConfigYaml)
        safelyDisabled = snapshot.errors.length === 0 && !snapshot.config.modelRouting.enabled
      } catch { /* Unknown routing intent stays denied. */ }
      if (safelyDisabled) {
        startupDispatch = "disabled"
        await disposeStartupGuard()
        throw error
      }
      try { console.error("Loom startup failed; keeping native model dispatch denied:", error instanceof Error ? error.message : String(error)) }
      catch { /* Keep the installed deny hook even when logging fails. */ }
      // Resolving setup retains the installed deny hook. Throwing would let
      // OpenCode unload that hook and continue with an unguarded global model.
      return async () => { startupDispatch = "deny"; await disposeStartupGuard() }
    }
  },
})}

export default createLoomCore()
