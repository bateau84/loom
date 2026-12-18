import { requireLegacyLedger, requireLegacyAffectedRows, affectedPayloadMember, classifiedLedgerSQL, requiredSemanticSQL, SemanticReaderUnavailable } from "./semantic-reader.js"
import { type Action, type Actor, type Focus, type LedgerRecord, type Plan, type PlanNode,
  canonical, digest, uid, ProcessingBudget, ProcessingLimitError, PROCESSING_LIMITS } from "./model.js"
import type { SQL, Store } from "./store.js"
import { SELECTION_NOT_APPLIED, SessionMarkWriteError, copyReferenceMarks, implicitSelection, writeRecordMarks,
  type ImplicitSelection, type OriginMarkCapture, type RecordMarkCapture, type ReferenceSource, type SessionMarkCapture } from "./session-mark-capture.js"

/** A reference to read work, not execution authority or proof that it was performed. */
export type WorkRef = { action_id: string; node_id: string; action_revision: number; plan_revision: number; hash: string }
export type QuestionReference = { action_id: string; kind: "action" | PlanNode["kind"]; id: string }
export type QuestionRecipient = { kind: "agent" | "role" | "dispatcher" | "user"; id?: string }
export type QuestionTarget = { expected_agent?: string; expected_session?: string; expected_parent_session?: string }
export function questionRecipient(raw: unknown): QuestionRecipient {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("recipient must be an object")
  const value = raw as Record<string, unknown>
  fields(value, ["kind", "id"])
  if (value.kind !== "agent" && value.kind !== "role" && value.kind !== "dispatcher" && value.kind !== "user")
    throw new Error("recipient.kind must be agent, role, dispatcher or user")
  if (value.kind === "agent" || value.kind === "role") {
    const id = text(value.id, "recipient.id", 100)
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,99}$/.test(id)) throw new Error("Invalid recipient.id")
    return { kind: value.kind, id }
  }
  if (value.id !== undefined) throw new Error("recipient.id is only valid for agent and role")
  return { kind: value.kind }
}
/** Ephemeral post-COMMIT handoff only. Never stored, exposed by reads, or reconstructed. */
export type AnswerCommit = { record: LedgerRecord;
  resume?: { question_id: string; answer_id: string; asking_session_id: string }
  /** Private immediate handoff; never persisted or returned as native result. */
  resume_basis?: { question_sha256: string; answer_sequence: number }
  continuation?: { owner: "native-subagent-execution"; question_id: string; reason: "direct-native-subagent" }
}
export const QUESTION_DISPATCH = { status: "not-attempted", reason: "policy-capability-unavailable" } as const
function fields(input: Record<string, unknown>, allowed: string[]) {
  for (const field of Object.keys(input)) if (!allowed.includes(field)) throw new Error(`${field} is not supported`)
}
const text = (value: unknown, label: string, max = 16000): string => {
  if (typeof value !== "string" || value.length > max || !value.trim()) throw new Error(`${label} must be 1-${max} characters`)
  return value.trim()
}
function page(after = 0, limit = 20) {
  if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error("Invalid collaboration page (limit 1-50)")
  return { after, limit }
}
function references(input: unknown, label = "artifact_refs"): string[] {
  if (input === undefined) return []
  if (!Array.isArray(input) || input.length > 50 || input.some(s => typeof s !== "string" || s.length > 2000)) throw new Error(`Invalid ${label}`)
  return input
}

export const QUESTION_CHOICE_LIMITS = { count: 20, id: 64, answer: 4000, reason: 8000 } as const
/** New choice fields follow JSON Schema character counts, not UTF-16 units.
 * Iterate without allocating an array; retain the existing aggregate record budget. */
function choiceText(value: unknown, label: string, max: number): string {
  const invalid = () => new Error(`${label} must be nonblank and at most ${max} Unicode code points`)
  if (typeof value !== "string" || !/\S/u.test(value)) throw invalid()
  let count = 0
  for (const _point of value) if (++count > max) throw invalid()
  return value.trim()
}
const choiceID = (value: unknown): string => {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(value))
    throw new Error("choice_id must be 1-64 characters: letters, digits, _, ., :, or -; start with a letter or digit")
  return value
}
type Choice = { id: string; answer: string }
function questionFormat(input: Record<string, unknown>): { answer_type?: "text" | "multi-choice"; choices?: Choice[] } {
  if (input.answer_type === undefined || input.answer_type === "text") {
    if (input.choices !== undefined) throw new Error("choices requires answer_type=multi-choice")
    return input.answer_type === undefined ? {} : { answer_type: "text" }
  }
  if (input.answer_type !== "multi-choice") throw new Error("answer_type must be text or multi-choice")
  if (!Array.isArray(input.choices) || input.choices.length < 2 || input.choices.length > QUESTION_CHOICE_LIMITS.count)
    throw new Error("multi-choice requires 2-20 choices")
  const ids = new Set<string>()
  const choices = input.choices.map(value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Each choice must be an object")
    fields(value, ["id", "answer"])
    const id = choiceID(value.id)
    if (ids.has(id)) throw new Error(`Duplicate choice ID: ${id}`)
    ids.add(id)
    choiceText(value.answer, "choice.answer", QUESTION_CHOICE_LIMITS.answer)
    return { id, answer: value.answer as string }
  })
  return { answer_type: "multi-choice", choices }
}
function answerContent(question: Record<string, unknown>, input: Record<string, unknown>): Record<string, unknown> {
  if (question.answer_type === undefined || question.answer_type === "text") {
    if (input.choice_id !== undefined || input.reason !== undefined || input.status !== undefined) throw new Error("Text questions require answer, not a choice or reason")
    return { answer: text(input.answer, "answer") }
  }
  const format = questionFormat(question)
  if (input.status !== undefined) {
    if (input.status !== "cannot-select" || input.choice_id !== undefined || input.answer !== undefined)
      throw new Error("status must be cannot-select, without choice_id or answer")
    const reason = choiceText(input.reason, "reason", QUESTION_CHOICE_LIMITS.reason)
    return { status: "cannot-select", reason, answer: `Cannot select: ${reason}` }
  }
  if (input.answer !== undefined) throw new Error("multi-choice answers use choice_id, not answer text")
  const id = choiceID(input.choice_id), selected = format.choices!.find(option => option.id === id)
  if (!selected) throw new Error(`Unknown choice_id: ${id}`)
  return { choice_id: id, answer: selected.answer,
    ...(input.reason === undefined ? {} : { reason: choiceText(input.reason, "reason", QUESTION_CHOICE_LIMITS.reason) }) }
}

// Creation and verification admit the same normalized definition. Read callers
// pass one shared budget through all comparisons; do not reset it per reference.
const workReferenceBudget = () => new ProcessingBudget(PROCESSING_LIMITS.contextHashChars, PROCESSING_LIMITS.contextHashValues)

/** Descendants count for the selected group and dependency groups, NOT its ancestors. */
export function workReference(action: Action, plan: Plan, nodeID: string, budget = workReferenceBudget()): WorkRef {
  uid(nodeID, "node id")
  if (!Array.isArray(plan.nodes) || plan.nodes.length > 300) throw new ProcessingLimitError("work reference exceeds 300 nodes")
  const nodes = new Map(plan.nodes.map(n => [n.id, n])), children = new Map<string, string[]>()
  for (const n of plan.nodes) if (n.parent) {
    const siblings = children.get(n.parent) ?? []
    siblings.push(n.id); children.set(n.parent, siblings)
  }
  const selected = new Map<string, PlanNode>(), expanded = new Set<string>()
  function add(id: string, contained: boolean) {
    const n = nodes.get(id)
    if (!n) throw new Error(`Unknown or removed node: ${id}`)
    if (!selected.has(id)) {
      selected.set(id, n)
      if (n.parent) add(n.parent, false)
      for (const dep of n.depends_on ?? []) add(dep, true)
    }
    if (contained && !expanded.has(id)) {
      expanded.add(id)
      for (const child of children.get(id) ?? []) add(child, true)
    }
  }
  add(nodeID, true)
  const contracts = [...selected.values()].sort((a, b) => a.id.localeCompare(b.id)).map(n => ({
    ...n, depends_on: [...new Set(n.depends_on ?? [])].sort(),
    roles: [...new Set(n.roles ?? [])].sort(), skills: [...new Set(n.skills ?? [])].sort(),
  }))
  return { action_id: action.id, node_id: nodeID, action_revision: action.revision, plan_revision: plan.revision,
    hash: digest({ version: "loom-work/v1", action_id: action.id, goal: { title: action.title, goal: action.goal }, node_id: nodeID, contracts }, budget) }
}
export function checkedRef(value: WorkRef): WorkRef {
  canonical(value, new ProcessingBudget(4096, 100))
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("work_ref from the worked-against context is required")
  const keys = ["action_id", "node_id", "action_revision", "plan_revision", "hash"]
  if (Object.keys(value).some(k => !keys.includes(k))) throw new Error("Unknown work_ref field")
  uid(value.action_id); uid(value.node_id)
  for (const revision of [value.action_revision, value.plan_revision]) if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("work_ref revisions must identify saved work")
  if (typeof value.hash !== "string" || !/^[a-f0-9]{64}$/.test(value.hash)) throw new Error("Invalid work_ref hash")
  return { action_id: value.action_id, node_id: value.node_id, action_revision: value.action_revision,
    plan_revision: value.plan_revision, hash: value.hash }
}

const semantics = "Agent-reported, not independent acceptance. Answered means a response exists, not resolution, approval or permission."
type ReadAllowance = { bytes: number }
/** What a task's status and its last-report attribution read from the newest completion or reopening. */
export type DecidingReport = { id: string; kind: "completion" | "reopen"; session_id: string; agent: string; created_at: string
  work_ref: unknown; work_ref_oversize: boolean; plan_revision: unknown }
const WORK_REF_TEXT_LIMIT = 16384
type Candidate = { seq: number; data_bytes: number }
type QuestionQuery = { action_id: string; node_id?: string; respondent?: string; state?: "open" | "answered" | "all"; after?: number; limit?: number }

// Membership checks on sparse affected rows must consider every decoded
// candidate identity, not only the first JSON path in an ambiguous envelope.
const affectedQuestionNode = (predicate = "1") =>
  `EXISTS (SELECT 1 FROM json_each(l.data) AS node WHERE node.key='node_id' AND (${predicate}))`
function affectedQuestionRespondent(includeRecipient: boolean): string {
  return `EXISTS (SELECT 1 FROM json_each(l.data) AS enclosing
    JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member
    WHERE enclosing.key='data' AND (
      (member.key IN ('to_agent','respondent','expected_agent') AND member.type='text' AND member.value=?)
      ${includeRecipient ? `OR (member.key='recipient' AND EXISTS (
        SELECT 1 FROM json_each(CASE WHEN member.type='object' THEN member.value ELSE '{}' END) AS recipient
        WHERE recipient.key='id' AND recipient.type='text' AND recipient.value=?))` : ""}
    ))`
}

/** All progress and question/answer events are append-only ledger records. */
export class Collaboration {
  constructor(private store: Store, private db: SQL) {
    db.exec(`CREATE TABLE IF NOT EXISTS action_versions (
      action_id TEXT NOT NULL REFERENCES actions(id), revision INTEGER NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY(action_id, revision));
      CREATE INDEX IF NOT EXISTS ledger_progress ON ledger(action_id,json_extract(data,'$.node_id'),seq)
        WHERE kind IN ('completion','reopen');
      CREATE INDEX IF NOT EXISTS ledger_questions ON ledger(action_id,seq) WHERE kind='question';
      CREATE INDEX IF NOT EXISTS ledger_answers ON ledger(action_id,json_extract(data,'$.data.question_id'),seq) WHERE kind='answer';
      CREATE INDEX IF NOT EXISTS ledger_question_inbox ON ledger(json_extract(data,'$.data.expected_session'),seq)
        WHERE kind='question' AND json_extract(data,'$.data.format')='loom-question/v2';
`)

  }
  /** Called inside the Action update transaction, before mutating the old object. */
  preserveAction(action: Action) {
    this.db.prepare("INSERT OR IGNORE INTO action_versions(action_id,revision,data) VALUES(?,?,?)")
      .run(action.id, action.revision, canonical(action, new ProcessingBudget(PROCESSING_LIMITS.recordChars)))
  }
  /**
   * `marked` is true only for a write that carries ADR-014 F3a marks (after `Store.captured`). Only such a write takes the Store's failure
   * boundary, which is also the Store's own and never begins a transaction of its own; every other write keeps its original path.
   */
  private atomic<T>(write: boolean, run: () => T, marked = false): T {
    this.db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN")
    try { const result = run(); this.db.exec("COMMIT"); return result }
    catch (error) {
      if (marked) return this.store.failTransaction(error)
      this.db.exec("ROLLBACK"); throw error
    }
  }
  /** The caller's marks for a ledger row `actor` writes: none for a system actor (rule 3.5) and on an adapter that cannot be retired. */
  private captured<T>(requested: T | undefined, actor?: Actor): T | undefined { return this.store.captured(requested, actor) }
  /**
   * Rule 3.3 for a write whose Action came from the saved selection. Decided inside the write transaction from the current selection mark
   * and the author fingerprint the caller supplied, before any scope-dependent validation. Nothing is judged without tracking or without a
   * selection: an Action the author named (explicit, identity-scoped and system writes) never reaches here.
   */
  private judged(actor: Actor, marks: SessionMarkCapture | undefined, focus: Focus | undefined): ImplicitSelection | undefined {
    if (!marks || !focus) return undefined
    return implicitSelection(this.db, actor.session_id, marks.author, focus, this.store.selected(actor.session_id))
  }
  private originalAction(current: Action, revision: number): Action {
    if (current.revision === revision) return current
    const row = this.db.prepare(`SELECT CASE WHEN typeof(data)='text' AND octet_length(data)<=${PROCESSING_LIMITS.recordChars * 3} THEN data END AS data
      FROM action_versions WHERE action_id=? AND revision=?`).get(current.id, revision) as { data: string } | undefined
    if (!row) throw new Error("Worked-against Action revision is unavailable; no completion recorded")
    if (typeof row.data !== "string" || row.data.length > PROCESSING_LIMITS.recordChars) throw new ProcessingLimitError("historical Action exceeds read limit")
    return JSON.parse(row.data) as Action
  }
  private candidates(sql: string, params: unknown[]): Candidate[] {
    return this.db.prepare(sql).all(...params) as Candidate[]
  }
  private load(rows: Candidate[], allowance: ReadAllowance) {
    for (const row of rows) {
      if (!Number.isSafeInteger(row.data_bytes) || row.data_bytes < 0) throw new ProcessingLimitError("invalid collaboration row size")
      allowance.bytes += row.data_bytes
      if (allowance.bytes > 4194304) throw new ProcessingLimitError("collaboration read exceeds 4 MiB; use a smaller page or exact record_id")
    }
    return this.store.hydrateLedger(rows)
  }
  private record(id: string, kind: "question", allowance: ReadAllowance = { bytes: 0 }): LedgerRecord {
    this.store.requireLegacyScope({ record_id: id })
    const candidates = this.candidates("SELECT seq,octet_length(data) AS data_bytes FROM ledger WHERE id=? AND kind=?", [uid(id), kind])
    const record = this.load(candidates, allowance)[0]
    if (!record) throw new Error(`Unknown ${kind}: ${id}`)
    return record
  }
  /** Caller owns a write transaction. Never substitutes a current definition. */
  private verifyReference(ref: WorkRef) {
    const original = this.originalAction(this.store.action(ref.action_id), ref.action_revision)
    if (workReference(original, this.store.plan(ref.action_id, ref.plan_revision), ref.node_id).hash !== ref.hash)
      throw new Error("work_ref does not match the recorded definition; no record saved")
    return original
  }
  /** Exact historical definition. The caller owns the read/write snapshot. */
  resolveWork(input: WorkRef) {
    const ref = checkedRef(input), action = this.verifyReference(ref)
    const plan = this.store.plan(ref.action_id, ref.plan_revision)
    const node = plan.nodes.find(node => node.id === ref.node_id)
    if (!node) throw new Error("Historical work definition is unavailable")
    return { action, plan, node }
  }
  /** `marks` is ADR-014 F3a capture, off unless supplied. The call names its work_ref, so the author's basis is explicit; nothing is judged. */
  complete(actor: Actor, input: { work_ref: WorkRef; statement: string; artifact_refs?: string[] }, requested?: SessionMarkCapture): LedgerRecord {
    const marks = this.captured(requested, actor)
    canonical(input, new ProcessingBudget(PROCESSING_LIMITS.recordChars))
    const ref = checkedRef(input.work_ref), statement = text(input.statement, "statement"), artifact_refs = references(input.artifact_refs)
    return this.atomic(true, () => {
      const original = this.verifyReference(ref)
      const record = this.store.append({ ...actor, action_id: ref.action_id, node_id: ref.node_id, kind: "completion",
        data: { statement, work_ref: ref,
          work_goal: { title: original.title, goal: original.goal }, artifact_refs, verification: "Performing agent reports work finished; not acceptance or proof" } })
      if (marks) writeRecordMarks(this.db, record.id, actor.session_id, marks.author, "explicit", undefined)
      return record
    }, marks !== undefined)
  }
  /**
   * `marks` is ADR-014 F3a capture, off unless supplied. `provenance` is how the caller obtained the Action (the call named `action_id`, or
   * the saved selection was applied). Only an implicit one is judged (rule 3.3); a blocked selection proceeds as with no selection, which
   * for a reopening is the existing "Provide action_id or select an Action" refusal, plus the fixed remedy.
   */
  reopen(actor: Actor, focus: Focus, statement: string, requested?: RecordMarkCapture): LedgerRecord {
    const marks = this.captured(requested, actor)
    const judging = marks?.provenance === "implicit"
    // A judged selection is decided before the scope-dependent node check, so a blocked one never meets it (rule 3.3, "Order").
    const early = judging ? undefined : uid(focus.node_id, "node id"), reason = text(statement, "statement")
    return this.atomic(true, () => {
      const selection = judging ? this.judged(actor, marks, focus) : undefined
      if (selection?.blocked) throw new Error(`Provide action_id or select an Action for this operation (${SELECTION_NOT_APPLIED})`)
      const node = early ?? uid(focus.node_id, "node id")
      const plan = this.store.plan(focus.action_id), previous = this.latest(focus.action_id, node)
      if (!plan.nodes.some(n => n.id === node) && !previous) throw new Error("Unknown node without progress history")
      const record = this.store.append({ ...actor, ...focus, kind: "reopen", data: { statement: reason, previous_report_id: previous?.id, plan_revision: plan.revision } })
      if (marks) writeRecordMarks(this.db, record.id, actor.session_id, marks.author, marks.provenance, judging ? selection?.mark : undefined)
      return record
    }, marks !== undefined)
  }
  /**
   * `marks` is ADR-014 F3a capture, off unless supplied. The basis is derived here, because only this method knows where the Action came
   * from: `explicit` when the call named `action_id` or `reference`, `implicit` when the saved selection `focus` was applied (and then
   * judged by rule 3.3, a blocked one leaving the question with no Action, as with no selection), `none` otherwise.
   */
  ask(actor: Actor, focus: Focus | undefined, input: Record<string, unknown>, target: QuestionTarget = {}, requested?: SessionMarkCapture): LedgerRecord {
    const marks = this.captured(requested, actor)
    canonical(input, new ProcessingBudget(PROCESSING_LIMITS.recordChars))
    fields(input, ["question", "to_agent", "recipient", "session_id", "action_id", "blocking", "context", "context_attachments", "reference", "answer_type", "choices"])
    const question = text(input.question, "question"), format = questionFormat(input)
    const destination = input.session_id === undefined ? undefined : uid(input.session_id, "destination session_id")
    if ([input.to_agent, input.recipient, destination].filter(v => v !== undefined).length !== 1)
      throw new Error("Supply exactly one of to_agent (legacy manual), recipient, or destination session_id")
    if (destination && target.expected_session !== destination)
      throw new Error("Explicit destination Session must be verified before recording the question")
    if (input.action_id !== undefined && input.reference !== undefined)
      throw new Error("Explicit action_id cannot be combined with reference")
    const to_agent = input.to_agent === undefined ? undefined : text(input.to_agent, "to_agent", 100)
    const recipient = input.recipient === undefined ? undefined : questionRecipient(input.recipient)
    if (format.answer_type === "multi-choice" && !recipient && !destination)
      throw new Error("multi-choice requires a typed recipient or verified destination Session; to_agent supports text questions only")
    if (typeof input.blocking !== "boolean") throw new Error("blocking must be an explicit Boolean")
    const blocking = input.blocking, context = input.context === undefined ? undefined : text(input.context, "context", 8000)
    const context_attachments = references(input.context_attachments, "context_attachments")
    return this.atomic(true, () => {
      // Rule 3.3, before any scope-dependent step: only a saved selection that is about to supply the Action is judged. A blocked one is
      // not inherited, so the question has no Action, exactly as with no selection.
      const named = input.action_id !== undefined || input.reference !== undefined
      const selection = named ? undefined : this.judged(actor, marks, focus)
      const applied = selection?.blocked ? undefined : focus
      let reference: QuestionReference | undefined
      if (input.action_id !== undefined) {
        const actionID = uid(input.action_id, "action_id")
        reference = { action_id: actionID, kind: "action", id: actionID }
      } else if (input.reference !== undefined) {
        const ref = input.reference
        if (!ref || typeof ref !== "object" || Array.isArray(ref)) throw new Error("reference must be an object")
        fields(ref as Record<string, unknown>, ["action_id", "kind", "id"])
        const r = ref as Record<string, unknown>, action_id = uid(r.action_id), id = uid(r.id)
        if (r.kind !== "action" && r.kind !== "phase" && r.kind !== "wave" && r.kind !== "task" && r.kind !== "subtask") throw new Error("Invalid reference kind")
        reference = { action_id, id, kind: r.kind }
      } else if (applied) {
        const node = applied.node_id === undefined ? undefined : this.store.plan(applied.action_id).nodes.find(n => n.id === applied.node_id)
        if (applied.node_id !== undefined && !node) throw new Error("Unknown or removed selected node")
        reference = { action_id: applied.action_id, id: applied.node_id ?? applied.action_id, kind: node?.kind ?? "action" }
      }
      let association: Focus | undefined, revisions: Record<string, number> = {}
      if (reference) {
        const action = this.store.action(reference.action_id), plan = this.store.plan(action.id)
        if (reference.kind === "action") {
          if (reference.id !== action.id) throw new Error("Action reference id must match action_id")
        } else {
          const node = plan.nodes.find(n => n.id === reference.id)
          if (!node || node.kind !== reference.kind) throw new Error("Unknown reference node or kind mismatch")
        }
        association = { action_id: action.id, ...(reference.kind !== "action" ? { node_id: reference.id } : {}) }
        revisions = { action_revision: action.revision, plan_revision: plan.revision }
      }
      const record = this.store.append({ ...actor, ...association, kind: "question", data: { format: recipient || destination ? "loom-question/v2" : "loom-question/v1",
        question, ...format, ...(recipient ? { recipient, ...target } : destination ? { expected_session: destination } : { to_agent }), blocking,
        context, context_attachments, reference, ...revisions } })
      if (marks) writeRecordMarks(this.db, record.id, actor.session_id, marks.author, !reference ? "none" : named ? "explicit" : "implicit", named ? undefined : selection?.mark)
      return record
    }, marks !== undefined)
  }
  // Routing preflight reads the exact question, not unrelated answer pages.
  // The actual mutation rechecks the same question and its dependencies after
  // native verification, inside the owner transaction.
  questionForRouting(questionID:string): LedgerRecord {
    return this.atomic(false,()=>this.record(questionID,"question"))
  }
  private admitBindingBasis(question:LedgerRecord, through?:number): void {
    requireLegacyAffectedRows(this.db,"l.kind='result'"+
      (through===undefined?"":" AND c.seq<=?")+" AND "+affectedPayloadMember("question_id")+" AND "+
      affectedPayloadMember("format"),[...(through===undefined?[]:[through]),question.id,"loom-question-respondent-binding/v1"])
  }
  private admitAnswerBasis(question:LedgerRecord, bounds: { through?: number; after?: number } = {}): void {
    const { through, after } = bounds
    requireLegacyAffectedRows(this.db,"l.kind='answer' AND c.action_id IS ?"+
      (through===undefined?"":" AND c.seq<=?")+(after===undefined?"":" AND c.seq>?")+" AND "+affectedPayloadMember("question_id"),
      [question.action_id??null,...(through===undefined?[]:[through]),...(after===undefined?[]:[after]),question.id])
  }
  /** Bind one verified native child before allowing it to receive or answer the question. */
  bindRespondent(questionID: string, sessionID: string, agent: string, dispatcherSession?: string, requested?: OriginMarkCapture): LedgerRecord {
    const marks = this.captured(requested)
    uid(sessionID, "respondent Session"); uid(questionID, "question ID")
    return this.atomic(true, () => {
      const question = this.record(questionID, "question")
      if (question.data.format !== "loom-question/v2" || question.data.expected_agent !== agent ||
          question.data.expected_session || question.data.expected_parent_session !== dispatcherSession)
        throw new Error("Question is not owned by this dispatching Session or respondent")
      this.admitBindingBasis(question)
      const bound = this.db.prepare(`SELECT 1 FROM ledger WHERE kind='result'
        AND json_extract(data,'$.data.format')='loom-question-respondent-binding/v1'
        AND json_extract(data,'$.data.question_id')=? LIMIT 1`).get(questionID)
      if (bound) throw new Error("Question respondent is already bound")
      const record = this.store.append({ session_id: question.session_id, agent: "system",
        ...(question.action_id ? { action_id: question.action_id } : {}),
        ...(question.node_id ? { node_id: question.node_id } : {}),
        kind: "result", data: { format: "loom-question-respondent-binding/v1",
          question_id: questionID, session_id: sessionID, agent,
          ...(dispatcherSession ? { parent_session_id: dispatcherSession } : {}),
          qualification: "Verified respondent Session identity, not proof of delivery, execution or answer" } })
      // A system record has no actor (rule 3.5): no author mark and no basis. Its row Session is the question's author, an origin; the
      // respondent and dispatcher Session IDs in data are arbitrary IDs and get no mark.
      if (marks?.copy === true) copyReferenceMarks(this.db, record.id, [{ field: "question_id", recordId: question.id }])
      return record
    }, marks !== undefined)
  }
  /**
   * `marks` is ADR-014 F3a capture, off unless supplied. The answerer is the actor and gets the only direct mark. The question's author
   * is an origin and gets only a copy of its author mark as `ref:question_id`. The answer takes its question's Action, so its basis is
   * `explicit` when the question has one and `none` when it has none; nothing is judged (identity-scoped, never selection-scoped).
   */
  answer(actor: Actor, input: Record<string, unknown>, verifiedParentSession?: string, requested?: SessionMarkCapture): AnswerCommit {
    const marks = this.captured(requested)
    canonical(input, new ProcessingBudget(PROCESSING_LIMITS.recordChars))
    fields(input, ["question_id", "answer", "context_attachments", "choice_id", "reason", "status"])
    const context_attachments = references(input.context_attachments, "context_attachments")
    const committed = this.atomic(true, () => {
      const question = this.record(input.question_id as string, "question")
      // Earlier draft writers allowed unverified v1 selections. Keep that history
      // readable, but require a new typed question rather than inheriting its authority gap.
      if (question.data.answer_type === "multi-choice" && question.data.format !== "loom-question/v2")
        throw new Error("Legacy multi-choice question is read-only; ask a new question with a typed recipient or verified destination session_id")
      if (question.data.format === "loom-question/v2") {
        const expectedAgent = question.data.expected_agent
        let expectedSession = question.data.expected_session
        if (!expectedAgent && !expectedSession) throw new Error("Question has no authorized respondent; arrange routing first")
        if (expectedAgent && actor.agent !== expectedAgent) throw new Error("Answering agent does not match the intended respondent")
        if (question.data.expected_parent_session !== undefined &&
            verifiedParentSession !== question.data.expected_parent_session)
          throw new Error("Answering Session is not a verified child of the dispatching Session")
        if (expectedAgent) {
          this.admitBindingBasis(question)
          const bound = this.db.prepare(`SELECT json_extract(data,'$.data.session_id') AS session_id
            FROM ledger WHERE kind='result'
            AND json_extract(data,'$.data.format')='loom-question-respondent-binding/v1'
            AND json_extract(data,'$.data.question_id')=? LIMIT 1`).get(question.id) as { session_id?: string } | undefined
          if (typeof bound?.session_id !== "string") {
            if (question.data.expected_parent_session) throw new Error("Forwarded question is not bound to an intended specialist Session")
            throw new Error("Question has no verified receiving Session")
          }
          expectedSession = bound.session_id
        }
        if (expectedSession && actor.session_id !== expectedSession)
          throw new Error("Answering Session does not match the intended respondent")
      }
      const answer = answerContent(question.data, input)
      this.admitAnswerBasis(question)
      const prior = this.db.prepare("SELECT 1 FROM ledger WHERE kind='answer' AND action_id IS ? AND json_extract(data,'$.data.question_id')=? LIMIT 1").get(question.action_id??null,question.id)
      // No selection, current node, Plan or host availability is required to preserve an answer.
      const record = this.store.append({ ...actor, action_id: question.action_id, node_id: question.node_id, kind: "answer",
        data: { format: question.data.format === "loom-question/v2" ? "loom-answer/v2" : "loom-answer/v1",
          question_id: question.id, ...answer, context_attachments,
          verification: question.data.format === "loom-question/v2"
            ? "Intended respondent identity checked; response only, not resolution, approval, user provenance or execution permission"
            : "Response only; not resolution, approval or execution permission" } })
      if (marks) {
        // A system actor has no author mark or basis (rule 3.5), but the question's author is still a genuine origin: its copy stands.
        writeRecordMarks(this.db, record.id, actor.session_id, actor.agent === "system" ? undefined : marks.author, record.action_id ? "explicit" : "none", undefined)
        copyReferenceMarks(this.db, record.id, [{ field: "question_id", recordId: question.id }])
      }
      const position=this.db.prepare("SELECT seq FROM ledger WHERE id=?").get(record.id) as {seq:number}|undefined
      if(!position||!Number.isSafeInteger(position.seq))throw new Error("Committed answer position unavailable")
      return { record, question, first: !prior, position:position.seq }
    }, marks !== undefined)
    // atomic() has returned only after COMMIT succeeded. No callback or native I/O
    // runs inside the transaction. Later answers never inherit a lost handoff.
    const { record, question, first } = committed
    if (!first || question.data.blocking !== true ||
        (question.data.format !== "loom-question/v1" && question.data.format !== "loom-question/v2"))
      return { record }
    // Direct typed OQs use OpenCode's native subagent continuation. On 2.3.0,
    // even blocking dispatch returns a running child handle; native completion
    // later notifies the parent and may start another model turn. A separate
    // Loom answer notice would duplicate that continuation.
    if (question.data.format === "loom-question/v2" && typeof question.data.expected_agent === "string" &&
        question.data.expected_parent_session === undefined && question.data.expected_session === undefined)
      return { record, continuation: { owner: "native-subagent-execution", question_id: question.id,
        reason: "direct-native-subagent" } }
    return { record, resume: { question_id: question.id, answer_id: record.id,
      asking_session_id: question.session_id },
      resume_basis:{question_sha256:digest(question),answer_sequence:committed.position} }
  }
  /** Recheck the exact already-committed basis after the native target lookup.
   * Later independent answers cannot change which answer was first at its
   * commit boundary. This is not a new permission or native delivery grant. */
  private admitAnswerHandoff(committed:AnswerCommit):LedgerRecord {
    const {resume,basis,record}={resume:committed.resume,basis:committed.resume_basis,record:committed.record}
    if(!resume||!basis||resume.answer_id!==record.id)throw new SemanticReaderUnavailable()
    const question=this.record(resume.question_id,"question")
    if(digest(question)!==basis.question_sha256||question.session_id!==resume.asking_session_id)
      throw new SemanticReaderUnavailable()
    this.store.requireLegacyScope({record_id:record.id,session_id:record.session_id})
    this.admitAnswerBasis(question,{through:basis.answer_sequence})
    const candidate=this.candidates("SELECT seq,octet_length(data) AS data_bytes FROM ledger WHERE id=? AND session_id=? AND kind='answer' AND seq=?",
      [record.id,record.session_id,basis.answer_sequence])
    const actual=this.load(candidate,{bytes:0})[0]
    if(!actual)throw new SemanticReaderUnavailable()
    const {sequence:_sequence,...original}=actual
    if(digest(original)!==digest(record))throw new SemanticReaderUnavailable()
    if(question.data.format==="loom-question/v2"&&typeof question.data.expected_agent==="string"){
      this.admitBindingBasis(question,basis.answer_sequence)
      const bound=this.db.prepare(`SELECT json_extract(data,'$.data.session_id') AS session_id FROM ledger
        WHERE kind='result' AND json_extract(data,'$.data.format')='loom-question-respondent-binding/v1'
        AND json_extract(data,'$.data.question_id')=? AND seq<=? LIMIT 1`).get(question.id,basis.answer_sequence) as {session_id?:string}|undefined
      if(bound?.session_id!==record.session_id)throw new SemanticReaderUnavailable()
    }
    return question
  }
  assertAnswerHandoff(committed:AnswerCommit):void {
    this.atomic(false,()=>{this.admitAnswerHandoff(committed)})
  }
  /** `marks` is ADR-014 F3a capture, off unless supplied. A system record: no author mark and no basis, only the origin copies of rule 3.5. */
  annotateAnswerHandoff(committed:AnswerCommit,data:Record<string,unknown>,requested?:OriginMarkCapture):LedgerRecord {
    const marks=this.captured(requested)
    return this.atomic(true,()=>{
      const question=this.admitAnswerHandoff(committed)
      const record=committed.record
      const saved=this.store.append({session_id:record.session_id,agent:"system",kind:"result",
        ...(record.action_id?{action_id:record.action_id}:{}),...(record.node_id?{node_id:record.node_id}:{}),data})
      if(marks?.copy===true&&data.format==="loom-answer-resume/v1"){
        // The IDs the data names, only where they are exactly the records the admission above just read: the answer and its question.
        const sources:ReferenceSource[]=[]
        if(data.answer_id===record.id)sources.push({field:"answer_id",recordId:record.id})
        if(data.question_id===question.id)sources.push({field:"question_id",recordId:question.id})
        copyReferenceMarks(this.db,saved.id,sources)
      }
      return saved
    }, marks !== undefined)
  }
  private latest(action: string, node: string, allowance: ReadAllowance = { bytes: 0 }) {
    requireLegacyLedger(this.db, "action_id=? AND kind IN ('completion','reopen')", [action])
    const rows = this.candidates(`SELECT seq,octet_length(data) AS data_bytes FROM ledger
      WHERE action_id=? AND json_extract(data,'$.node_id')=? AND kind IN ('completion','reopen') ORDER BY seq DESC LIMIT 1`, [action, node])
    return this.load(rows, allowance)[0]
  }
  /**
   * The newest completion or reopening of one task, reduced to the bounded
   * fields status and attribution need. The statement, evidence and artifact
   * text are never selected, so a long report neither crosses the driver nor
   * counts against a read allowance. The caller has already applied the
   * Action-wide classification guard (`guardReports`); a classified or
   * semantically affected deciding row still fails closed here.
   */
  private deciding(action: string, node: string): DecidingReport | undefined {
    const row = this.db.prepare(`SELECT id, session_id, kind, octet_length(data) AS bytes,
        ${classifiedLedgerSQL("ledger")} AS classified, ${requiredSemanticSQL("data")} AS affected,
        data -> '$.agent' AS agent, data -> '$.created_at' AS created_at,
        json_type(data,'$.data.work_ref') AS ref_type,
        CASE WHEN json_type(data,'$.data.work_ref')='object' AND length(data -> '$.data.work_ref')<=${WORK_REF_TEXT_LIMIT}
          THEN data -> '$.data.work_ref' END AS work_ref,
        data -> '$.data.plan_revision' AS plan_revision
      FROM ledger WHERE action_id=? AND json_extract(data,'$.node_id')=? AND kind IN ('completion','reopen') ORDER BY seq DESC LIMIT 1`)
      .get(action, node) as { id: string; session_id: string; kind: string; bytes: number; classified: number; affected: number; agent: string | null;
        created_at: string | null; ref_type: string | null; work_ref: string | null; plan_revision: string | null } | undefined
    if (!row) return undefined
    if (row.classified || row.affected) throw new SemanticReaderUnavailable()
    const short = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max
    if (!Number.isSafeInteger(row.bytes) || row.bytes < 0 || row.bytes > PROCESSING_LIMITS.recordChars * 3)
      throw new ProcessingLimitError("stored ledger row exceeds its byte allowance; history is unchanged")
    // Every field is selected as its JSON token (`->`) and decoded here, the way the original ledger read decodes the
    // whole record. SQLite's own string decoding would replace an unpaired surrogate and cut a label at a NUL.
    // The actor is the host string the registered writer stored, bounded only by the row (checked above): the writer
    // admits any such label, so readers keep it. Only the Plan view shortens it for display (EngineeringHistory.agentLabel).
    const token = (text: string | null): unknown => text === null ? undefined : JSON.parse(text)
    const agent = token(row.agent), created_at = token(row.created_at)
    if ((row.kind !== "completion" && row.kind !== "reopen") || typeof agent !== "string" || !short(created_at, 64))
      throw new Error("Stored report is invalid or changed; history is unchanged")
    return { id: uid(row.id), kind: row.kind, session_id: uid(row.session_id), agent, created_at, work_ref: token(row.work_ref),
      work_ref_oversize: row.ref_type === "object" && row.work_ref === null, plan_revision: token(row.plan_revision) }
  }
  /** One Action-wide check, before any task is read: a classified completion or reopening anywhere in the Action refuses all of its statuses. */
  private guardReports(action: string) {
    requireLegacyLedger(this.db, "action_id=? AND kind IN ('completion','reopen')", [action])
  }
  private progressAt(action: Action, plan: Plan, node: string, budget: ProcessingBudget) {
    const last = this.deciding(action.id, node), current_node = plan.nodes.some(n => n.id === node)
    let state: "open" | "reported-complete" | "needs-reconfirmation" | "validity-unknown" = "open"
    let reason: string | undefined
    if (last?.kind === "completion") {
      if (!current_node) { state = "needs-reconfirmation"; reason = "node-not-in-current-plan" }
      else try {
        if (last.work_ref_oversize) throw new ProcessingLimitError("work reference exceeds its read limit")
        const ref = checkedRef(last.work_ref as WorkRef)
        state = workReference(action, plan, node, budget).hash === ref.hash ? "reported-complete" : "needs-reconfirmation"
      } catch (error) {
        if (!(error instanceof ProcessingLimitError)) throw error
        state = "validity-unknown"; reason = "processing-limit"
      }
    }
    const item = { node_id: node, state, current_node, ...(last ? { report_id: last.id, reported_by: last.agent,
      session_id: last.session_id, reported_at: last.created_at, work_ref: last.work_ref } : {}), ...(reason ? { reason } : {}) }
    return { item, report: last }
  }
  progress(actionID: string, nodeID?: string, offset = 0, limit = 20) {
    page(offset, limit)
    if (nodeID !== undefined) uid(nodeID, "node id")
    return this.store.contextSnapshot(actionID, (action, plan) => this.progressSnapshot(action, plan, nodeID, offset, limit))
  }
  /** `progress` for an Action and Plan the caller already read inside its own synchronous read snapshot. */
  progressSnapshot(action: Action, plan: Plan, nodeID?: string, offset = 0, limit = 20) {
    page(offset, limit)
    if (nodeID !== undefined) uid(nodeID, "node id")
    const ids = nodeID === undefined ? plan.nodes.map(n => n.id) : [nodeID]
    const wanted = ids.slice(offset, offset + limit)
    if (wanted.length) this.guardReports(action.id)
    const budget = workReferenceBudget()
    return { items: wanted.map(id => this.progressAt(action, plan, id, budget).item),
      next_offset: ids.length > offset + limit ? offset + limit : null, plan_revision: plan.revision, note: semantics }
  }
  /**
   * Every task of `plan` with the report that decided its status, derived
   * exactly as `progress` derives it, in the same pages of 50 (so the same
   * work-reference budget applies). The classification guard runs once for the
   * Action even when the Plan has no tasks. Inside the caller's read snapshot.
   */
  planProgress(action: Action, plan: Plan): Array<{ item: ReturnType<Collaboration["progressAt"]>["item"]; report?: DecidingReport }> {
    this.guardReports(action.id)
    const out: Array<{ item: ReturnType<Collaboration["progressAt"]>["item"]; report?: DecidingReport }> = []
    for (let offset = 0; offset < plan.nodes.length; offset += 50) {
      const budget = workReferenceBudget()
      for (const node of plan.nodes.slice(offset, offset + 50)) out.push(this.progressAt(action, plan, node.id, budget))
    }
    return out
  }
  private questionRows(q: QuestionQuery, relevant?: string[], agent?: string, newest = false) {
    uid(q.action_id)
    const { after, limit } = page(q.after, q.limit)
    if (q.node_id !== undefined) uid(q.node_id)
    if (q.respondent !== undefined) text(q.respondent, "respondent", 100)
    const state = q.state ?? "open"
    if (!["open", "answered", "all"].includes(state)) throw new Error("Question state must be open, answered or all")
    const params: unknown[] = [q.action_id, after], affectedParams: unknown[] = [...params]
    let filter = "q.action_id=? AND q.kind='question' AND q.seq>?"
    let affectedFilter = "c.action_id=? AND l.kind='question' AND c.seq>?"
    if (q.node_id !== undefined) {
      filter += " AND json_extract(q.data,'$.node_id')=?"; params.push(q.node_id)
      affectedFilter += " AND " + affectedQuestionNode("node.type='text' AND node.value=?")
      affectedParams.push(q.node_id)
    }
    const recipient = "(json_extract(q.data,'$.data.to_agent')=? OR json_extract(q.data,'$.data.respondent')=? OR json_extract(q.data,'$.data.recipient.id')=? OR json_extract(q.data,'$.data.expected_agent')=?)"
    const agentRecipient = "(json_extract(q.data,'$.data.to_agent')=? OR json_extract(q.data,'$.data.respondent')=? OR json_extract(q.data,'$.data.expected_agent')=?)"
    if (q.respondent !== undefined) {
      filter += ` AND ${recipient}`; params.push(...Array(4).fill(q.respondent))
      affectedFilter += " AND " + affectedQuestionRespondent(true)
      affectedParams.push(q.respondent,q.respondent)
    }
    if (relevant !== undefined) {
      if (relevant.length > 300) throw new ProcessingLimitError("question context exceeds 300 nodes")
      filter += ` AND (json_extract(q.data,'$.node_id') IS NULL${relevant.length ? ` OR json_extract(q.data,'$.node_id') IN (${relevant.map(() => "?").join(",")})` : ""}${agent ? ` OR ${agentRecipient}` : ""})`
      params.push(...relevant); if (agent) params.push(...Array(3).fill(agent))
      const possible = ["NOT " + affectedQuestionNode(), affectedQuestionNode("node.type='null'")]
      if (relevant.length) {
        possible.push(affectedQuestionNode(`node.type='text' AND node.value IN (${relevant.map(() => "?").join(",")})`))
        affectedParams.push(...relevant)
      }
      if (agent) { possible.push(affectedQuestionRespondent(false)); affectedParams.push(agent) }
      affectedFilter += ` AND (${possible.join(" OR ")})`
    }
    // Admit the complete possible question membership before applying state,
    // ordering or the visible page limit. Unrelated nodes/respondents must
    // not affect this decision; ambiguous matching candidates still withhold it.
    requireLegacyAffectedRows(this.db,affectedFilter,affectedParams)
    // Admit all answers that can affect this filtered question selection,
    // including its state predicate, ordering and lookahead, not every answer
    // in the Action. The question candidates have already been admitted.
    requireLegacyAffectedRows(this.db,"l.kind='answer' AND c.action_id=? AND "+
      affectedPayloadMember("question_id",`member.value IN (SELECT q.id FROM ledger q WHERE ${filter})`),
      [q.action_id,...params])
    if (state !== "all") filter += ` AND ${state === "open" ? "NOT " : ""}EXISTS (SELECT 1 FROM ledger a
      WHERE a.kind='answer' AND a.action_id=q.action_id AND json_extract(a.data,'$.data.question_id')=q.id)`
    const order = newest && state === "answered"
      ? "(SELECT a.seq FROM ledger a WHERE a.kind='answer' AND a.action_id=q.action_id AND json_extract(a.data,'$.data.question_id')=q.id ORDER BY a.seq DESC LIMIT 1) DESC,q.seq DESC"
      : `q.seq ${newest ? "DESC" : "ASC"}`
    return this.candidates(`SELECT q.seq,octet_length(q.data) AS data_bytes FROM ledger q WHERE ${filter} ORDER BY ${order} LIMIT ?`, [...params, limit + 1])
  }
  private answerRows(question: LedgerRecord, after: number, limit: number, newest = false) {
    // A thread continuation does not derive state from earlier answer pages.
    // Mutations and question summaries still admit their full required basis.
    this.admitAnswerBasis(question,{after})
    return this.candidates(`SELECT seq,octet_length(data) AS data_bytes FROM ledger WHERE action_id IS ? AND kind='answer'
      AND json_extract(data,'$.data.question_id')=? AND seq>? ORDER BY seq ${newest ? "DESC" : "ASC"} LIMIT ?`, [question.action_id ?? null, question.id, after, limit + 1])
  }
  private briefQuestion(question: LedgerRecord, allowance: ReadAllowance, preview = 240) {
    const answers = this.answerRows(question, 0, 1, true)
    const latest = this.load(answers.slice(0, 1), allowance)[0]
    const answerText = latest ? String(latest.data.answer ?? latest.data.statement)
      + (typeof latest.data.reason === "string" && latest.data.status !== "cannot-select" ? `\nReason: ${latest.data.reason}` : "") : ""
    return { question_id: question.id, node_id: question.node_id, asked_by: question.agent, asking_session_id: question.session_id,
      respondent: question.data.to_agent ?? question.data.respondent ?? question.data.expected_agent ?? question.data.expected_session ?? (question.data.recipient as QuestionRecipient | undefined)?.kind,
      ...(question.data.recipient ? { recipient: question.data.recipient } : {}),
      ...(question.data.answer_type ? { answer_type: question.data.answer_type } : {}),
      ...(Array.isArray(question.data.choices) ? { choice_count: question.data.choices.length } : {}),
      state: answers.length ? "answered" : "open", asked_plan_revision: question.data.plan_revision, question: String(question.data.question ?? question.data.statement).slice(0, preview),
      ...(latest ? { answer: { record_id: latest.id, author: latest.agent, session_id: latest.session_id, statement: answerText.slice(0, preview),
        ...(typeof latest.data.choice_id === "string" ? { choice_id: latest.data.choice_id } : {}),
        ...(latest.data.status === "cannot-select" ? { status: "cannot-select" } : {}) } } : {}),
      answers_have_more: answers.length > 1, excerpted: true }
  }
  questions(query: QuestionQuery) {
    return this.atomic(false, () => {
      this.store.action(query.action_id)
      const allowance = { bytes: 0 }
      const { limit } = page(query.after, query.limit), rows = this.questionRows(query)
      return { items: this.load(rows.slice(0, limit), allowance).map(q => this.briefQuestion(q, allowance)),
        next_after: rows.length > limit ? rows[limit - 1].seq : null, note: semantics + " Excerpts may omit qualifications; query view=thread with question_id for the original and all answers." }
    })
  }
  /** Durable incoming questions for the actual calling Session, across Actions and Session-only scope. */
  inbox(sessionID: string, state: QuestionQuery["state"] = "open", after = 0, limit = 20) {
    uid(sessionID, "destination Session")
    if (!["open", "answered", "all"].includes(state)) throw new Error("Question state must be open, answered or all")
    const pageRequest = page(after, limit)
    return this.atomic(false, () => {
      const allowance = { bytes: 0 }
      requireLegacyAffectedRows(this.db,"l.kind='question' AND c.seq>? AND "+
        affectedPayloadMember("expected_session"),[pageRequest.after,sessionID])
      requireLegacyAffectedRows(this.db,"l.kind='answer' AND "+
        affectedPayloadMember("question_id",`member.value IN (SELECT q.id FROM ledger q WHERE q.kind='question'
          AND q.action_id IS c.action_id AND q.seq>? AND json_extract(q.data,'$.data.format')='loom-question/v2'
          AND json_extract(q.data,'$.data.expected_session')=?)`),[pageRequest.after,sessionID])
      // IN keeps the outer TEXT column's affinity from disabling the existing
      // question-id expression index. Persisted question IDs are strings.
      const answerExists = `EXISTS (SELECT 1 FROM ledger a WHERE a.kind='answer' AND
        a.action_id IS q.action_id AND json_extract(a.data,'$.data.question_id') IN (q.id))`
      const stateFilter = state === "all" ? "" : ` AND ${state === "open" ? "NOT " : ""}${answerExists}`
      const rows = this.candidates(`SELECT q.seq,octet_length(q.data) AS data_bytes FROM ledger q
        WHERE q.kind='question' AND q.seq>? AND json_extract(q.data,'$.data.format')='loom-question/v2'
          AND json_extract(q.data,'$.data.expected_session')=?${stateFilter}
        ORDER BY q.seq ASC LIMIT ?`, [pageRequest.after, sessionID, pageRequest.limit + 1])
      return { items: this.load(rows.slice(0, pageRequest.limit), allowance).map(q => this.briefQuestion(q, allowance)),
        next_after: rows.length > pageRequest.limit ? rows[pageRequest.limit - 1].seq : null,
        note: semantics + " Inbox is scoped to the actual calling Session. Notification is best-effort; retrieve full threads for answers." }
    })
  }
  thread(questionID: string, after = 0, limit = 20, actionID?: string) {
    page(after, limit)
    return this.atomic(false, () => {
      const allowance = { bytes: 0 }
      const question = this.record(questionID, "question", allowance)
      if (actionID !== undefined && actionID !== question.action_id) throw new Error("Question belongs to another Action")
      const rows = this.answerRows(question, after, limit)
      return { question, answers: this.load(rows.slice(0, limit), allowance),
        next_after: rows.length > limit ? rows[limit - 1].seq : null, note: semantics }
    })
  }
  /**
   * Route only the new operations; original ledger add/query behavior stays in the plugin. `marks` is ADR-014 F3a capture, off unless
   * supplied; each operation derives its own basis, as the methods it calls do.
   */
  execute(actor: Actor, input: Record<string, unknown>, focus?: Focus, marks?: SessionMarkCapture): unknown {
    const operation = input.operation, view = input.view
    const key = operation === "query" ? `query:${view}` : String(operation)
    const allowed: Record<string, string[]> = {
      complete: ["operation", "work_ref", "statement", "artifact_refs", "action_id", "node_id"],
      reopen: ["operation", "action_id", "node_id", "statement"],
      ask: ["operation", "question", "to_agent", "recipient", "session_id", "action_id", "blocking", "context", "context_attachments", "reference", "answer_type", "choices"],
      answer: ["operation", "question_id", "answer", "context_attachments", "choice_id", "reason", "status"],
      "query:progress": ["operation", "view", "action_id", "node_id", "offset", "limit"],
      "query:questions": ["operation", "view", "action_id", "node_id", "respondent", "question_state", "after", "limit"],
      "query:inbox": ["operation", "view", "question_state", "after", "limit"],
      "query:thread": ["operation", "view", "question_id", "action_id", "after", "limit"],
    }
    if (!allowed[key]) throw new Error("Unknown collaboration operation/view")
    for (const field of Object.keys(input)) if (!allowed[key].includes(field)) throw new Error(`${field} is not supported by ${key}`)
    if (operation === "complete") {
      const ref = checkedRef(input.work_ref as WorkRef)
      if ((input.action_id !== undefined && input.action_id !== ref.action_id) || (input.node_id !== undefined && input.node_id !== ref.node_id)) throw new Error("Explicit scope disagrees with work_ref")
      return this.complete(actor, { work_ref: ref, statement: input.statement as string, artifact_refs: input.artifact_refs as string[] | undefined }, marks)
    }
    const { operation: _operation, ...content } = input
    if (operation === "answer") return this.answer(actor, content, undefined, marks).record
    if (view === "thread") return this.thread(input.question_id as string, input.after as number | undefined, input.limit as number | undefined, input.action_id as string | undefined)
    if (view === "inbox") return this.inbox(actor.session_id, input.question_state as QuestionQuery["state"], input.after as number | undefined, input.limit as number | undefined)
    if (operation === "ask") return this.ask(actor, focus, content, {}, marks)
    if (!focus) throw new Error("Provide action_id or select an Action for this operation")
    // The caller's focus is the call's own `action_id` or the saved selection, and only this input says which.
    if (operation === "reopen") return this.reopen(actor, focus, input.statement as string,
      marks && { ...marks, provenance: input.action_id !== undefined ? "explicit" : "implicit" })
    if (view === "progress") return this.progress(focus.action_id, focus.node_id, input.offset as number | undefined, input.limit as number | undefined)
    // Unlike ordinary ledger queries, questions default to the selected Action,
    // not its Task: the recipient can discover incoming questions from other nodes.
    return this.questions({ action_id: focus.action_id, node_id: input.node_id as string | undefined, respondent: input.respondent as string | undefined,
      state: input.question_state as QuestionQuery["state"], after: input.after as number | undefined, limit: input.limit as number | undefined })
  }
  /** Caller owns the existing Action/Plan/ledger snapshot. Never writes on a context read. */
  context(action: Action, plan: Plan, focus: Focus, relevant: string[], agent?: string) {
    const allowance = { bytes: 0 }
    const budget = workReferenceBudget()
    let work_ref: WorkRef | null = null, work_ref_reason: string | undefined
    if (focus.node_id && !plan.nodes.some(n => n.id === focus.node_id)) work_ref_reason = "node-not-in-current-plan"
    else if (focus.node_id) try { work_ref = workReference(action, plan, focus.node_id, budget) }
    catch (error) { if (!(error instanceof ProcessingLimitError)) throw error; work_ref_reason = "processing-limit" }
    const ids = focus.node_id ? relevant : plan.nodes.map(n => n.id)
    if (ids.length) this.guardReports(action.id)
    const progress = ids.slice(0, 16).map(id => this.progressAt(action, plan, id, budget).item)
      .filter(p => p.report_id || p.node_id === focus.node_id)
    const q = { action_id: action.id, limit: 6, state: "open" as const }
    const open = this.questionRows(q, focus.node_id ? relevant : undefined, agent)
    const answered = this.questionRows({ ...q, limit: 2, state: "answered" }, focus.node_id ? relevant : undefined, agent, true)
    const questions = this.load([...open.slice(0, 6), ...answered.slice(0, 2)], allowance).map(q => this.briefQuestion(q, allowance, 160))
    return { work_ref, ...(work_ref_reason ? { work_ref_reason } : {}), progress, questions,
      has_more: ids.length > 16 || open.length > 6 || answered.length > 2,
      note: "Reported progress, not acceptance. Answered=response exists, not resolution or approval. Use loom_record query view=progress/questions/thread for more; thread needs question_id. Read full answers before consequential decisions." }
  }
}
