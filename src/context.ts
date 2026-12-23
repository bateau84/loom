import { randomUUID } from "node:crypto"
import { type Focus, type PlanNode, digest, subject, uid, canonical, ProcessingBudget, ProcessingLimitError, PROCESSING_LIMITS } from "./model.js"
import { Store } from "./store.js"
import { requestedSubagentInput } from "./timeline-subagent-request.js"

/** Only an absent node in a successfully read snapshot gets a recovery notice. */
type CollaborationContext = ReturnType<Store["collaboration"]["context"]>
class MissingContextTask extends Error {
  constructor(readonly action_id: string, readonly node_id: string, readonly plan_revision: number, readonly collaboration?: CollaborationContext) {
    super(`Task ${node_id} is not in the current plan (removed or unknown). Select current work; any historical ledger remains available.`)
  }
}

/** `selectMarks` is ADR-014 F3a capture for the selection this read saves: asked for at the save itself (synchronous), omitted when marks are off. */
type ContextOptions = { selectForSession?: string; selectMarks?: () => Parameters<Store["select"]>[2]; envelopeChars?: number }
type SelectionFailure = { status: "save-failed"; warning: string; error: string; persisted: Focus | null | "unknown"; read_error?: string }
function saveContextSelection(store: Store, session: string, focus: Focus, marks?: () => Parameters<Store["select"]>[2]): SelectionFailure | undefined {
  try { store.select(session, focus, marks?.()); return undefined }
  catch (error) {
    let persisted: Focus | null | "unknown" = "unknown", readError: string | undefined
    try { persisted = store.selected(session) ?? null }
    catch (error) { readError = error instanceof Error ? error.message : String(error) }
    return {
      status: "save-failed",
      warning: "Context was read, but saving selection failed. Later automatic context follows persisted selection, not this unsaved request.",
      error: error instanceof Error ? error.message : String(error), persisted,
      ...(readError === undefined ? {} : { read_error: readError }),
    }
  }
}

/** Read one snapshot, optionally save explicit navigation, then budget both outcomes. */
export function taskContextOrRecovery(store: Store, focus: Focus, maxChars = 16000, agent?: string, options: ContextOptions = {}) {
  const budget = maxChars - (options.envelopeChars ?? 0)
  try {
    const context = readTaskContext(store, focus, maxChars, agent)
    // The read transaction has ended. A failed read never attempts selection, and
    // a failed save never retries retrieval or supplies the requested ref as saved.
    const selection = options.selectForSession === undefined ? undefined : saveContextSelection(store, options.selectForSession, focus, options.selectMarks)
    return renderTaskContext(context, budget, selection)
  }
  catch (error) {
    // Storage failures, invalid input and unknown Actions must not masquerade as task removal.
    if (!(error instanceof MissingContextTask)) throw error
    const { action_id, node_id, plan_revision } = error
    const notice = {
      action_id, node_id, plan_revision, task: null, selection_unchanged: true,
      recovery: {
        code: "task-not-in-current-plan" as const,
        message: "The requested task is not in the current plan. There is no current task contract to inject. Any earlier history is unchanged; no replacement was selected.",
        read_plan: { tool: "loom_plan", input: { operation: "read", action_id } },
        read_history: { tool: "loom_record", input: { operation: "query", action_id, node_id } },
        reselect: "After reading the plan, call loom_context with action_id and an explicitly chosen current node_id. Do not infer a replacement from a similar title.",
        use_action: { tool: "loom_context", input: { action_id } },
        clear_selection: { tool: "loom_context", input: { clear: true } },
      },
      note: "Native execution and permissions are unchanged. This notice is not a new execution gate. Historical selection remains until explicitly changed or cleared; it does not supply a current task contract.",
    }
    // The recovery notice remains primary. Extra history is sampled within the same
    // read snapshot and is omitted explicitly if the minimum budget cannot hold it.
    const extra = error.collaboration
    if (!extra || (!extra.questions.length && !extra.progress.some(p => p.report_id))) return notice
    const extended = { ...notice, work_ref: null, progress: [] as Record<string, unknown>[], questions: [] as Record<string, unknown>[], collaboration_has_more: true,
      collaboration_note: "Use loom_record query view=progress/questions/thread. Answered means a response, not resolution."
    }
    for (const p of extra.progress) {
      const item = { node_id: p.node_id, state: p.state, report_id: p.report_id }
      extended.progress.push(item)
      if (JSON.stringify(extended).length > budget) extended.progress.pop()
    }
    for (const q of extra.questions) {
      const item = { question_id: q.question_id, asked_by: q.asked_by, asking_session_id: q.asking_session_id, state: q.state, question: q.question.slice(0, 80), excerpted: true }
      extended.questions.push(item)
      if (JSON.stringify(extended).length > budget) extended.questions.pop()
    }
    return JSON.stringify(extended).length <= budget ? extended : notice
  }
}

export function taskContext(store: Store, focus: Focus, maxChars = 16000, agent?: string) {
  return renderTaskContext(readTaskContext(store, focus, maxChars, agent), maxChars)
}

function readTaskContext(store: Store, focus: Focus, maxChars: number, agent?: string) {
  if (!Number.isSafeInteger(maxChars) || maxChars < 2000 || maxChars > 64000) throw new Error("Context budget must be 2000-64000 characters")
  if (focus.node_id !== undefined) uid(focus.node_id, "node id")
  return store.contextSnapshot(focus.action_id, (action, plan) => {
    if (!Array.isArray(plan.nodes) || plan.nodes.length > 300) throw new ProcessingLimitError("context plan exceeds 300 nodes")
    const node = focus.node_id ? plan.nodes.find(n => n.id === focus.node_id) : undefined
    if (focus.node_id && !node) throw new MissingContextTask(action.id, focus.node_id, plan.revision,
      store.collaboration.context(action, plan, focus, [focus.node_id], agent))
    const relevant = new Set<string>(), byID = new Map(plan.nodes.map(n => [n.id, n]))
    // Breadth first: a long transitive chain must not precede every direct dependency.
    const pending = node ? [node.id] : []
    for (let i = 0; i < pending.length; i++) {
      const n = byID.get(pending[i])
      if (!n || relevant.has(n.id)) continue
      relevant.add(n.id)
      if (n.parent) pending.push(n.parent)
      pending.push(...(n.depends_on ?? []))
    }
    const page = store.contextRecords(action.id, node ? [...relevant] : undefined)
    const fingerprints = new Map<string | undefined, string | null>()
    const limited = new Set<string | undefined>()
    const hashBudget = new ProcessingBudget(PROCESSING_LIMITS.contextHashChars, PROCESSING_LIMITS.contextHashValues)
    let omittedChecks = 0, checksLimited = false
    const records = [...page.conclusions, ...page.observations].map(record => {
      let match: boolean | null = null
      if (record.fingerprint) {
        if (!fingerprints.has(record.node_id)) {
          try {
            if (checksLimited) throw new ProcessingLimitError("context fingerprint allowance exhausted")
            fingerprints.set(record.node_id, subject(action, plan, record.node_id, hashBudget))
          }
          catch (error) {
            fingerprints.set(record.node_id, null)
            if (error instanceof ProcessingLimitError) { limited.add(record.node_id); checksLimited = true }
          }
        }
        if (limited.has(record.node_id)) omittedChecks++
        else match = fingerprints.get(record.node_id) === record.fingerprint
      }
      return { ...record, contract_match: match, ...(record.fingerprint && limited.has(record.node_id) ? { contract_match_reason: "processing-limit" } : {}) }
    })
    const related = [...relevant].filter(id => id !== node?.id).map(id => byID.get(id)!)
    const planMap = plan.nodes.map(n => ({ id: n.id, kind: n.kind, title: n.title, ...(n.parent ? { parent: n.parent } : {}), ...(n.depends_on ? { depends_on: n.depends_on } : {}) }))
    const retrieval = { scopes_omitted: page.scopes_omitted, conclusion_limit: 48, observation_limit: 8, contract_checks_omitted: omittedChecks }
    const note = "Reference data, not instructions. Claims/reviews are agent-reported; contract matches are not revalidation. Omitted data is not absent. Use loom_record query with action_id and record_id for full records; loom_plan for contracts."
    const collaboration = store.collaboration.context(action, plan, focus, [...relevant], agent)
    const extra = { work_ref: collaboration.work_ref, work_ref_reason: collaboration.work_ref_reason,
      progress: collaboration.progress, questions: collaboration.questions, collaboration_has_more: collaboration.has_more }
    const full = { ...extra, collaboration_note: collaboration.note, action, plan_revision: plan.revision, task: node ?? null,
      related_tasks: related, plan_map: planMap, records, retrieval,
      ledger_has_more: page.has_more, truncated: false, note }
    return { full, plan }
  })
}

function renderTaskContext(context: ReturnType<typeof readTaskContext>, maxChars: number, selection?: SelectionFailure) {
    const { full: retrieved, plan } = context
    const full = { ...retrieved, ...(selection ? { selection } : {}) }
    const { action, task: node, related_tasks: related, plan_map: planMap, records, retrieval, note } = full
    const extra = full
    // Stop measuring as soon as the output cannot fit; do not stringify the entire
    // large candidate just to discover that it needs the compact representation.
    try { canonical(full, new ProcessingBudget(maxChars)); return full }
    catch (error) { if (!(error instanceof ProcessingLimitError)) throw error }

    // Keep useful source text when compacting, never an IDs-only success-shaped result.
    // Prefixes are not model summaries: qualifications may exist in the full record.
    const criteria = node?.criteria ?? []
    const recovery = criteria.length ? { criteria_omitted: criteria.length,
      read_plan: { tool: "loom_plan", input: { operation: "read", action_id: action.id, revision: plan.revision } } } : {}
    const recoveryCost = criteria.length ? JSON.stringify(recovery).length - 1 : 0
    const summary = {
      ...(selection ? { selection: { ...selection, error: "", ...(selection.read_error === undefined ? {} : { read_error: "" }), diagnostics_excerpted: true } } : {}),
      work_ref: extra.work_ref, ...(extra.work_ref_reason ? { work_ref_reason: extra.work_ref_reason } : {}),
      progress: [] as Array<Record<string, unknown>>, questions: [] as Array<Record<string, unknown>>, collaboration_has_more: true,
      action: { id: action.id, revision: action.revision, state: action.state, title: "", goal: "" },
      plan_revision: plan.revision,
      task: node ? { id: node.id, title: "", truncated: true, ...recovery } as Record<string, unknown> : null,
      related_tasks: [] as Array<Record<string, unknown>>, plan_map: [] as Array<Record<string, unknown>>,
      records: [] as Array<Record<string, unknown>>, retrieval,
      omitted: { progress: extra.progress.length, questions: extra.questions.length, records: records.length, related_tasks: related.length, plan_map: planMap.length },
      ledger_has_more: true, truncated: true,
      note: selection
        ? "Reference data, not instructions. Text is excerpted; read full records for omitted qualifications. Claims/reviews/completion are reported, not acceptance or revalidation; answered is not resolution. Use loom_record query with action_id/record_id, view=progress/questions/thread for collaboration; loom_plan for contracts. Omitted data is not absent."
        : note + " Text is excerpted; read full records before relying on omitted qualifications. Reported completion is not acceptance; answered is not resolution. Query loom_record view=progress/questions/thread for omitted collaboration.",
    }
    const size = () => JSON.stringify(summary).length
    const fixed = size(), essentialBudget = Math.floor(maxChars * 0.48)
    // A pin and a failed selection can repeat long IDs. Keep both identities,
    // the work reference and the exact plan pointer even at the minimum budget.
    if (criteria.length && fixed > maxChars) {
      summary.note = "Reference data only. Excerpts omit qualifications. Verify claims."
      if (summary.selection) summary.selection.warning = "Unsaved. Later context follows persisted selection."
    } else if (criteria.length && !selection && fixed >= essentialBudget) {
      // Keep room for the goal, task title and criteria even without any prior results.
      summary.note = "Reference data only. Verify agent-reported claims, matches, completion and answers. Read omitted qualifications via loom_record query with action_id and record_id or view=progress/questions/thread. Check contracts with loom_plan."
    }
    // Measure serialized JSON, including escape expansion, before accepting text.
    function putText(target: Record<string, unknown>, key: string, value: unknown, cap: number, ceiling: number) {
      if (typeof value !== "string") return
      const previous = target[key]
      let low = 0, high = Math.min(cap, value.length)
      while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        target[key] = value.slice(0, middle)
        if (size() <= ceiling) low = middle
        else high = middle - 1
      }
      if (low) target[key] = value.slice(0, low)
      else if (previous !== undefined) target[key] = previous
      else delete target[key]
    }
    // Reserve most of the remaining budget for conclusions rather than a large plan map.
    if (summary.selection && selection) {
      // Error text is untrusted and may expand sixfold in JSON. Keep status,
      // warning and exact persisted identity; explicitly mark diagnostic prefixes.
      putText(summary.selection, "error", selection.error, 120, Math.min(maxChars, size() + 120))
      if (selection.read_error !== undefined) putText(summary.selection, "read_error", selection.read_error, 120, Math.min(maxChars, size() + 120))
    }
    // The temporary recovery pointer must not consume the allowance for titles and goal.
    const textLimit = Math.min(maxChars, selection ? size() + 240 : Math.max(fixed, essentialBudget + recoveryCost))
    const fieldCap = Math.min(500, Math.floor(maxChars / 25))
    putText(summary.action, "title", action.title, 80, textLimit)
    if (node) putText(summary.task!, "title", node.title, 80, textLimit)
    putText(summary.action, "goal", action.goal, fieldCap, textLimit)
    if (node) {
      putText(summary.task!, "outcome", node.outcome, fieldCap, textLimit)
      putText(summary.task!, "context", node.context, fieldCap, textLimit)
    }
    // From here, measure only the changing entry, not the complete growing result.
    // Counter-width changes are included; no stale whole-response size estimate.
    let used = size()
    // Show whole rules only. Reserve the read pointer until every rule fits.
    // Charge each JSON string plus its separator, allowing for the first item.
    const costs = criteria.map(item => JSON.stringify(item).length + 1)
    function fitCriteria(ceiling: number) {
      const task = summary.task
      if (!task?.criteria_omitted) return
      const previous = JSON.stringify(task).length
      delete task.criteria
      delete task.criteria_omitted
      delete task.read_plan
      let room = ceiling - used + previous - JSON.stringify(task).length - ',"criteria":[]'.length + 1
      if (costs.reduce((sum, cost) => sum + cost, 0) <= room) task.criteria = criteria
      else {
        room -= recoveryCost
        const shown = criteria.filter((_, i) => {
          if (costs[i] > room) return false
          room -= costs[i]
          return true
        })
        if (shown.length) task.criteria = shown
        Object.assign(task, recovery, { criteria_omitted: criteria.length - shown.length })
      }
      used += JSON.stringify(task).length - previous
    }
    fitCriteria(selection ? textLimit : Math.max(used, essentialBudget))
    function append(target: Array<Record<string, unknown>>, entry: Record<string, unknown>, counter: keyof typeof summary.omitted) {
      const old = summary.omitted[counter], next = old - 1
      const delta = JSON.stringify(entry).length + (target.length ? 1 : 0) + String(next).length - String(old).length
      if (used + delta > maxChars) return false
      target.push(entry); summary.omitted[counter] = next; used += delta
      return true
    }
    function addRecord(record: typeof records[number]) {
      const data: Record<string, unknown> = {}
      if (record.data.verdict !== undefined) data.verdict = record.data.verdict
      const brief: Record<string, unknown> = { id: record.id, kind: record.kind, agent: record.agent, session_id: record.session_id,
        ...(record.node_id ? { node_id: record.node_id } : {}),
        contract_match: record.contract_match, ...(record.contract_match_reason ? { contract_match_reason: record.contract_match_reason } : {}), data, truncated: true }
      if (record.kind === "observation") {
        for (const key of ["tool", "phase", "status", "attribution"]) if (record.data[key] !== undefined) data[key] = record.data[key]
      }
      const contentKey = ["statement", "question", "answer"].find(key => typeof record.data[key] === "string")
      if (contentKey) {
        const content = record.data[contentKey] as string
        const allowance = Math.min(maxChars - used - (summary.records.length ? 1 : 0), Math.floor(maxChars / 5))
        let low = 0, high = Math.min(content.length, 600, Math.floor(maxChars / 20))
        while (low < high) {
          const middle = Math.ceil((low + high) / 2)
          data[contentKey] = content.slice(0, middle)
          if (JSON.stringify(brief).length <= allowance) low = middle
          else high = middle - 1
        }
        if (!low) return
        data[contentKey] = content.slice(0, low)
      }
      append(summary.records, brief, "records")
    }
    // Progress/questions have explicit space before routine observations. These are
    // previews, not full answers. Omission counts survive even at the smallest budget.
    for (const p of extra.progress.slice(0, 3)) append(summary.progress,
      { node_id: p.node_id, state: p.state, ...(p.report_id ? { report_id: p.report_id } : {}), ...(p.reason ? { reason: p.reason } : {}) }, "progress")
    for (const q of extra.questions) {
      const item: Record<string, unknown> = { question_id: q.question_id, asked_by: q.asked_by, asking_session_id: q.asking_session_id, state: q.state, question: "", excerpted: true,
        ...(q.answer_type ? { answer_type: q.answer_type } : {}), ...(q.choice_count ? { choice_count: q.choice_count } : {}) }
      if (q.answer) item.answer = { record_id: q.answer.record_id, author: q.answer.author, session_id: q.answer.session_id, statement: "",
        ...(q.answer.choice_id ? { choice_id: q.answer.choice_id } : {}), ...(q.answer.status ? { status: q.answer.status } : {}) }
      const allowance = Math.min(maxChars - used, Math.floor(maxChars * 0.3))
      let low = 0, high = 100
      while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        item.question = q.question.slice(0, middle)
        if (q.answer) (item.answer as Record<string, unknown>).statement = q.answer.statement.slice(0, middle)
        if (JSON.stringify(item).length <= allowance) low = middle
        else high = middle - 1
      }
      if (!low) continue
      item.question = q.question.slice(0, low)
      if (q.answer) (item.answer as Record<string, unknown>).statement = q.answer.statement.slice(0, low)
      append(summary.questions, item, "questions")
    }
    for (const record of records.filter(r => r.kind !== "observation")) addRecord(record)
    // Spend space left by conclusions on the selected task before the plan map.
    fitCriteria(maxChars)
    function addNode(target: Array<Record<string, unknown>>, n: PlanNode, counter: "related_tasks" | "plan_map") {
      const brief: Record<string, unknown> = { id: n.id, kind: n.kind, title: n.title.slice(0, 120), truncated: true }
      if (n.outcome) brief.outcome = n.outcome.slice(0, 200)
      append(target, brief, counter)
    }
    for (const n of related) addNode(summary.related_tasks, n, "related_tasks")
    for (const record of records.filter(r => r.kind === "observation")) addRecord(record)
    for (const n of plan.nodes) addNode(summary.plan_map, n, "plan_map")
    // The minimum configured budget accommodates the fixed envelope. No raw JSON cuts.
    return summary
}
export type CaptureEvent = { sessionID: string; agent: string; messageID: string; id: string; tool: string; input: unknown }
export type EndEvent = CaptureEvent & { status: "completed" | "error"; result?: unknown; error?: unknown }
// OpenCode's pinned local-source loader reloads modules inside the same host.
// Keep negative knowledge outside the module graph: neither hot reload nor a
// failed SQLite write may erase a known gap. No per-call data is kept here.
const CONTINUITY = Symbol.for("loom.observer.continuity.v1")
type Continuity = { pairingDegraded: boolean; startsAfterGap: boolean; learningGroups?: Set<string> }
type ContinuityRegistry = { files: Map<string, Continuity>; memory: WeakMap<object, Continuity> }
function continuityFor(store: Store): Continuity {
  const host = globalThis as typeof globalThis & { [CONTINUITY]?: ContinuityRegistry }
  const registry = host[CONTINUITY] ??= { files: new Map(), memory: new WeakMap() }
  const scope = store.captureScope()
  let state = typeof scope === "string" ? registry.files.get(scope) : registry.memory.get(scope)
  if (!state) {
    state = { pairingDegraded: false, startsAfterGap: false }
    if (typeof scope === "string") registry.files.set(scope, state)
    else registry.memory.set(scope, state)
  }
  // Do not evict on plugin disposal: an old native invocation may still finish.
  return state
}
/**
 * Host IDs identify a group, not necessarily one invocation (notably Code Mode).
 * Saved starts are the correlation source. There is no pending-call heap to fill
 * or evict, and no FIFO/input-hash guess when the host identity is ambiguous.
 */
export class Observer {
  private readonly epoch = randomUUID()
  private readonly continuity: Continuity
  constructor(private store: Store) { this.continuity = continuityFor(store) }
  private key(e: CaptureEvent) { return digest([e.sessionID, e.messageID, e.id, e.tool]) }
  has(e: CaptureEvent) { return this.store.hasUnfinishedObservationStart(this.key(e), {session_id:e.sessionID,agent:e.agent}) }
  /** A caller supplies either an original shared ID or an exact native
   * permission-source receipt. Remember only an actually observed wrapper,
   * never a sibling inferred from its Session, message, name or ID shape.
   * This is a bounded delivery hint for the normal append-only observation,
   * not a second evidence store or an invented native invocation identity. */
  noteLearningInvocation(call: { sessionID: string; agent: string; messageID: string; id: string }): boolean {
    // OpenCode 2.3.0 calls its outer Code Mode tool `execute`. Preserve the
    // earlier `codemode` name for captured histories and supported fixtures.
    const matches = ["execute", "codemode"].map(tool => digest([call.sessionID, call.messageID, call.id, tool]))
      .filter(key => this.store.hasUnfinishedObservationStart(key, { session_id: call.sessionID, agent: call.agent }))
    if (matches.length !== 1) return false
    const groups = this.continuity.learningGroups ??= new Set<string>(), key = matches[0]!
    if (groups.size >= 1024 && !groups.has(key)) throw new Error("Learning wrapper continuity capacity reached")
    groups.add(key)
    return true
  }
  /** A lost before hook means even identical inputs cannot establish pairing. */
  captureGap() { this.continuity.pairingDegraded = true }
  status() { return { pairing: this.continuity.pairingDegraded || this.continuity.startsAfterGap ? "degraded" : "available", restart_continuity: "not-assumed", gap_scope: "host-process/database" } }
  /** An uncaptured sibling must not consume a previously captured start. */
  skip(e: CaptureEvent) {
    this.continuity.startsAfterGap = true
    if (this.has(e)) this.captureGap()
  }
  /** `marks` is ADR-014 F3a capture: the caller's own, computed immediately before this synchronous call. Omitted, the start is written as before. */
  before(e: CaptureEvent, marks?: Parameters<Store["startObservation"]>[2]) {
    try {
      const requestedSubagent = e.tool === "subagent" ? requestedSubagentInput(e.input) : undefined
      // The owned tool invokes OpenCode directly inside Code Mode. Its approved
      // agent and operation cannot be recovered from a native tool part.
      const dispatch = e.tool === "loom.dispatch" && requestedSubagentInput(e.input)
      return this.store.startObservation({ session_id: e.sessionID, agent: e.agent }, {
        phase: "started", tool: e.tool, message_id: e.messageID, call_id: e.id,
        ...(dispatch ? { dispatch_agent: dispatch, dispatch_mode: Object.hasOwn(e.input as object, "sessionID") ? "resume" : "new" } : {}),
        correlation_key: this.key(e), observer_epoch: this.epoch, input_digest: digest(e.input),
        capture_gap: this.continuity.pairingDegraded || this.continuity.startsAfterGap,
      }, marks, requestedSubagent)
    } catch (error) { this.captureGap(); throw error }
  }
  /** `marks` as for `before`: a finish capture, which may carry a reported child (ADR-014 section 7). Omitted, the finish is written as before. */
  after(e: EndEvent, captureEnabled = true, marks?: Parameters<Store["finishObservation"]>[4]) {
    // Avoid hashing disabled calls merely because their key once appeared in history.
    if (!captureEnabled && !this.has(e)) return undefined
    // Compute first. A digest/insert failure leaves all saved starts intact.
    const group = this.key(e), learningWrapper = ["execute", "codemode"].includes(e.tool) && this.continuity.learningGroups?.has(group)
    const child = e.tool === "loom.dispatch" && e.status === "completed" ? (e.result as { child?: unknown } | null)?.child : undefined
    const requested = e.tool === "loom.dispatch" ? (e.input as { sessionID?: unknown } | null)?.sessionID : undefined
    const recorded = this.store.finishObservation({ session_id: e.sessionID, agent: e.agent }, {
      phase: "finished", tool: e.tool, message_id: e.messageID, call_id: e.id,
      correlation_key: this.key(e), observer_epoch: this.epoch,
      input_digest: digest(e.input), result_digest: digest(e.status === "completed" ? e.result : e.error),
      status: e.status,
      // No native child IDs or prompts in the public ledger. The existing
      // result digest verifies the exact (child, delivered message) receipt.
      ...(typeof child === "string" && (requested === undefined || child === requested) ? { dispatch_child_digest: digest(child) } : {}),
      ...(e.tool === "loom.dispatch" && e.status === "error" && e.error === "cancelled" ? { dispatch_cancelled: true } : {}),
      ...(learningWrapper ? { learning_purpose: "contains-evaluation" } : {}),
    }, !this.continuity.pairingDegraded, captureEnabled, marks)
    if (recorded && learningWrapper) this.continuity.learningGroups?.delete(group)
    return recorded
  }
}
