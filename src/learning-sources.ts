import { requireLegacyObjectiveBasis } from "./objectives.js"
import { HistoryContributorRequired } from "./engineering-history.js"
import { requireLegacyLedger, requireLegacyAffectedRows, affectedPayloadMember, requireLegacyRecord, classifiedLedgerSQL, assertClassification, SemanticReaderUnavailable, withOwnerSnapshots } from "./semantic-reader.js"
import { canonical, digest, ProcessingBudget, PROCESSING_LIMITS, uid, type Actor } from "./model.js"
import type { SQL, Store } from "./store.js"
import type { EvaluationMember, EvaluationSourceRef } from "./evaluation-store.js"
import { evaluationFrontier, evaluationInvocationActivity, evaluationParticipation, evaluationSessionActivity, evaluationTarget,
  type EvaluationParticipant, type EvaluationParticipation, type EvaluationTarget } from "./evaluation-subject.js"

export type LearningSource = { ref: EvaluationSourceRef; value: Record<string, unknown>; sequence: number }
export type CompletionSourceRoute = { id:string; session_id:string; sequence:number }
export type SubjectSourceAdmission = { namespace: LearningFrontier; sessions: ReadonlySet<string>; completion?:CompletionSourceRoute }
export type LearningFrontier = { ledger: number; objectives: number; objective_links: number; review_requests: number; review_relationships: number }
export const EMPTY_LEARNING_FRONTIER: LearningFrontier = Object.freeze({ ledger: 0, objectives: 0, objective_links: 0, review_requests: 0, review_relationships: 0 })
export const SOURCE_LIMIT = 20000
const snapshotBudget = () => new ProcessingBudget(8 * 1024 * 1024, 1000000)
const guarded = `CASE WHEN typeof(data)='text' AND octet_length(data)<=${PROCESSING_LIMITS.recordChars * 3} THEN data END AS data`
// Preparation metadata is audit material, not another engineering objective.
// Exclusion also withholds dependencies on such rows in historical reports.
const engineeringReview = (column: string) => `CASE WHEN typeof(${column})='text' AND octet_length(${column})<=${PROCESSING_LIMITS.recordChars * 3} AND json_valid(${column}) THEN json_extract(${column},'$.extensions.classification') END IS NOT 'evaluator-preparation'`

/** Read originals, never copies in the derived store. The caller supplies native read authority. */
export class LearningSources {
  private dispatches?: { snapshot(session: string, namespace: LearningFrontier): EvaluationParticipation;
    isEngineeringSession(session: string): boolean; sourceEligible(ref: EvaluationSourceRef): boolean;
    settledFrontier(session: string): LearningFrontier | null }
  private ledgerStatement?: ReturnType<SQL["prepare"]>
  constructor(private readonly store: Store, private readonly actionDB: SQL, private readonly learningDB: SQL) {}
  bindDispatches(owner: NonNullable<LearningSources["dispatches"]>): void {
    if (this.dispatches && this.dispatches !== owner) throw new Error("Engineering dispatch owner already bound")
    this.dispatches = owner
  }
  participation(session: string, namespace: LearningFrontier): EvaluationParticipation | undefined {
    const value = this.dispatches?.snapshot(uid(session), evaluationFrontier(namespace))
    if (!value || !value.participants.length && !value.unresolved.length) return undefined
    const checked = evaluationParticipation(value, namespace)
    if (checked.source_store_id !== this.namespace) throw new Error("Engineering dispatch source owner changed")
    return checked
  }
  isEngineeringEligible(ref: EvaluationSourceRef): boolean {
    return !ref.session_id || !this.dispatches?.isEngineeringSession(ref.session_id) || this.dispatches.sourceEligible(ref)
  }
  get namespace() { return this.store.reviews.storeID }
  isEvaluationSession(session: string): boolean { return evaluationSessionActivity(this.learningDB, uid(session)) }
  classificationBoundary(session: string): number {
    uid(session)
    const exists = (name: string) => !!this.learningDB.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name)
    const activities = exists("learning_subject_activities") ? (this.learningDB.prepare("SELECT COALESCE(MAX(sequence),0) AS n FROM learning_subject_activities WHERE session_id=? AND call_id IS NOT NULL").get(session) as { n: number }).n : 0
    const subjects = exists("learning_subject_subjects") ? (this.learningDB.prepare("SELECT COALESCE(MAX(rowid),0) AS n FROM learning_subject_subjects WHERE json_extract(data_json,'$.origin.kind')='native-invocation' AND json_extract(data_json,'$.origin.invocation.session_id')=?").get(session) as { n: number }).n : 0
    const result = activities + subjects
    if (!Number.isSafeInteger(result)) throw new Error("Evaluation activity frontier exceeds processing limit")
    return result
  }

  /** Owner maxima only; no history hydration. Each database contributes its own
   * insertion boundary. This is not a claim of an atomic cross-store timestamp. */
  captureFrontier(session: string): LearningFrontier {
    uid(session, "learning Session")
    const max = (db: SQL, sql: string) => (db.prepare(sql).get(session) as { n: number }).n
    const current = { ledger: max(this.actionDB, "SELECT COALESCE(MAX(seq),0) AS n FROM ledger WHERE session_id=?"),
      objectives: max(this.learningDB, "SELECT COALESCE(MAX(rowid),0) AS n FROM learning_objectives WHERE author_session=?"),
      objective_links: max(this.learningDB, "SELECT COALESCE(MAX(l.sequence),0) AS n FROM learning_objective_links l JOIN learning_objectives o ON o.id=l.objective_id WHERE l.author_session=? AND l.author_session=o.author_session"),
      review_requests: max(this.actionDB, "SELECT COALESCE(MAX(rowid),0) AS n FROM review_requests WHERE requester_session=?"),
      review_relationships: max(this.actionDB, "SELECT COALESCE(MAX(r.sequence),0) AS n FROM review_relationships r JOIN review_requests q ON q.request_id=r.request_id WHERE q.requester_session=?") }
    const settled = this.dispatches?.settledFrontier(session)
    return settled ? Object.fromEntries((Object.keys(current) as Array<keyof LearningFrontier>).map(key => [key, Math.min(current[key], settled[key])])) as LearningFrontier : current
  }

  /** Comparable insertion ceilings for the source namespace. Session progress
   * remains scoped to its own rows, so unrelated appends do not create work. */
  captureNamespaceFrontier(): LearningFrontier {
    const max = (db: SQL, sql: string) => (db.prepare(sql).get() as { n: number }).n
    return { ledger: max(this.actionDB, "SELECT COALESCE(MAX(seq),0) AS n FROM ledger"),
      objectives: max(this.learningDB, "SELECT COALESCE(MAX(rowid),0) AS n FROM learning_objectives"),
      objective_links: max(this.learningDB, "SELECT COALESCE(MAX(sequence),0) AS n FROM learning_objective_links"),
      review_requests: max(this.actionDB, "SELECT COALESCE(MAX(rowid),0) AS n FROM review_requests"),
      review_relationships: max(this.actionDB, "SELECT COALESCE(MAX(sequence),0) AS n FROM review_relationships") }
  }

  /** Normalize a processed Session cursor into a comparable namespace prefix.
   * A partial chunk stops before the first still-unprocessed owned row. Every
   * axis remains capped by the snapshot taken before evidence processing. This
   * metadata read does not admit foreign rows into current membership. */
  namespaceThrough(session: string, processedInput: LearningFrontier, capturedInput: LearningFrontier): LearningFrontier {
    uid(session, "learning Session")
    const processed = evaluationFrontier(processedInput), captured = evaluationFrontier(capturedInput)
    for (const key of Object.keys(processed) as Array<keyof LearningFrontier>)
      if (processed[key] > captured[key]) throw new Error("Session cursor exceeds captured namespace frontier")
    const next = (db: SQL, sql: string, key: keyof LearningFrontier) => {
      const row = db.prepare(sql).get(session, processed[key], captured[key]) as { n: number | null }
      return row.n === null ? captured[key] : row.n - 1
    }
    return {
      ledger: next(this.actionDB, "SELECT MIN(seq) AS n FROM ledger WHERE session_id=? AND seq>? AND seq<=?", "ledger"),
      objectives: next(this.learningDB, "SELECT MIN(rowid) AS n FROM learning_objectives WHERE author_session=? AND rowid>? AND rowid<=?", "objectives"),
      objective_links: next(this.learningDB, "SELECT MIN(l.sequence) AS n FROM learning_objective_links l JOIN learning_objectives o ON o.id=l.objective_id WHERE l.author_session=? AND l.author_session=o.author_session AND l.sequence>? AND l.sequence<=?", "objective_links"),
      review_requests: next(this.actionDB, "SELECT MIN(rowid) AS n FROM review_requests WHERE requester_session=? AND rowid>? AND rowid<=?", "review_requests"),
      review_relationships: next(this.actionDB, "SELECT MIN(r.sequence) AS n FROM review_relationships r JOIN review_requests q ON q.request_id=r.request_id WHERE q.requester_session=? AND r.sequence>? AND r.sequence<=?", "review_relationships"),
    }
  }

  /** Routing only, under the existing root discovery grant. The recorded owner
   * of a missing objective original remains a permission routing identity;
   * it is never interpreted as a surviving original. */
  targetContributors(input: EvaluationTarget, namespace: LearningFrontier): string[] {
    const target=evaluationTarget(input)
    return withOwnerSnapshots([this.actionDB,this.learningDB],()=>{
      if(target.kind==="session")return [target.id]
      if(target.kind==="action")return this.store.engineeringHistory.authorizationSessions({action_id:target.id,through:namespace.ledger})
      const root=this.learningDB.prepare("SELECT author_session FROM learning_objectives WHERE id=?").get(target.id) as {author_session:string}|undefined
      if(!root)throw new Error("Evaluation objective unavailable")
      const rows=this.learningDB.prepare("SELECT source_type,source_id,source_session_id,author_session FROM learning_objective_links WHERE objective_id=? AND sequence<=? ORDER BY sequence LIMIT ?")
        .all(target.id,namespace.objective_links,SOURCE_LIMIT+1) as {source_type:string;source_id:string;source_session_id:string|null;author_session:string}[]
      if(rows.length>SOURCE_LIMIT)throw new Error("Evaluation subject exceeds source limit")
      const sessions=new Set([uid(root.author_session)])
      const actual=this.actionDB.prepare("SELECT session_id FROM ledger WHERE id=? AND seq<=?")
      for(const row of rows){
        sessions.add(uid(row.author_session))
        if(row.source_session_id!==null)sessions.add(uid(row.source_session_id))
        if(row.source_type==="ledger-record"){
          const found=actual.get(row.source_id,namespace.ledger) as {session_id:string}|undefined
          if(found)sessions.add(uid(found.session_id))
        }
      }
      if(sessions.size>2000)throw new Error("Evaluation subject unavailable")
      return [...sessions].sort()
    })
  }
  targetFrontier(input: EvaluationTarget, actor: Actor, namespaceInput?: LearningFrontier, admitted?: ReadonlySet<string>): LearningFrontier {
    return withOwnerSnapshots([this.actionDB,this.learningDB],()=>{
    const target = evaluationTarget(input)
    const namespace = namespaceInput === undefined ? this.captureNamespaceFrontier() : evaluationFrontier(namespaceInput)
    if(admitted)for(const session of this.targetContributors(target,namespace))
      if(!admitted.has(session))throw new HistoryContributorRequired(session)
    const max = (db: SQL, sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n
    let ledger: number
    if (target.kind === "session" || target.kind === "action") {
      this.store.requireLegacyScope(target.kind === "session" ? { session_id: target.id, through: namespace.ledger } : { action_id: target.id, through: namespace.ledger })
      if (target.kind === "action") this.store.action(target.id)
      ledger = max(this.actionDB, `SELECT COALESCE(MAX(seq),0) AS n FROM ledger WHERE ${target.kind}_id=? AND seq<=?`, target.id, namespace.ledger)
    } else {
      if (!this.learningDB.prepare("SELECT 1 FROM learning_objectives WHERE id=?").get(target.id)) throw new Error("Evaluation objective unavailable")
      const rows = this.learningDB.prepare("SELECT source_id FROM learning_objective_links WHERE objective_id=? AND source_type='ledger-record' AND sequence<=? ORDER BY sequence LIMIT ?")
        .all(target.id, namespace.objective_links, SOURCE_LIMIT + 1) as Array<{ source_id: string }>
      if (rows.length > SOURCE_LIMIT) throw new Error("Evaluation subject exceeds source limit")
      // Later authoritative records do not belong to a pinned ledger fence;
      // missing originals still fail through the existing evidence resolver.
      const sequence=this.actionDB.prepare("SELECT seq FROM ledger WHERE id=?")
      const ids = rows.filter(row=>{
        const actual=sequence.get(row.source_id) as {seq:number}|undefined
        return !actual || actual.seq<=namespace.ledger
      }).map(row => row.source_id)
      const selected = this.store.engineeringHistory.objectiveEvidenceSources(ids, namespace.ledger, admitted)
      ledger = max(this.actionDB, "SELECT COALESCE(MAX(seq),0) AS n FROM ledger WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(selected))
    }
    const reviews = this.store.reviews.historyBoundary(actor, { request_through: namespace.review_requests,
      relationship_through: namespace.review_relationships })
    return { ...namespace, ledger, review_requests: reviews.request_through, review_relationships: reviews.relationship_through }
    })
  }

  /** Source-owner routing metadata only. Callers authorize this exact record
   * before recordedCompletion parses or hashes the original content. */
  recordedCompletionScope(input: EvaluationTarget, id: string): CompletionSourceRoute {
    const target = evaluationTarget(input), row = this.actionDB.prepare("SELECT seq,session_id,action_id,kind FROM ledger WHERE id=?")
      .get(uid(id)) as { seq:number; session_id: string; action_id: string | null; kind: string } | undefined
    if (!row || row.kind !== "completion" || target.kind === "session" && row.session_id !== target.id
      || target.kind === "action" && row.action_id !== target.id
      || target.kind === "objective" && !this.learningDB.prepare("SELECT 1 FROM learning_objective_links WHERE objective_id=? AND source_type='ledger-record' AND source_id=? LIMIT 1").get(target.id, id))
      throw new Error("Recorded completion is unavailable in the selected subject")
    return { id, session_id: row.session_id, sequence:row.seq }
  }
  subjectSnapshot<T>(read:()=>T):T {return withOwnerSnapshots([this.actionDB,this.learningDB],read)}
  recordedCompletion(input: EvaluationTarget, id: string, admitted?: ReadonlySet<string>, expected?:CompletionSourceRoute): LearningSource {
    return withOwnerSnapshots([this.actionDB,this.learningDB],()=>{
    const owner = this.recordedCompletionScope(input, id)
    if(expected && canonical(owner)!==canonical(expected))throw new Error("Engineering completion original unavailable")
    if(admitted&&!admitted.has(owner.session_id))throw new HistoryContributorRequired(owner.session_id)
    const source = this.ledger(owner.session_id, owner.id)
    if (!source || this.evaluationPurpose(source.ref, source)) throw new Error("Engineering completion original unavailable")
    return source
    })
  }

  /** Native parts identify the wrapper, while observed inner tools can share
   * its IDs. Never treat that group identity as unique inner-call provenance. */
  isEvaluation(ref: EvaluationSourceRef): boolean {
    return this.subjectSnapshot(()=>this.evaluationPurpose(ref))
  }
  private evaluationPurpose(ref: EvaluationSourceRef, original?: LearningSource): boolean {
    if (!ref.session_id) return false
    if (evaluationSessionActivity(this.learningDB, ref.session_id)) return true
    if (ref.kind === "native-call" && ref.message_id)
      return evaluationInvocationActivity(this.learningDB, { session_id: ref.session_id, message_id: ref.message_id, call_id: ref.id })
    if (ref.kind !== "ledger-record") return false
    const source = original ?? this.ledger(ref.session_id, ref.id)
    if (!source || source.ref.revision !== ref.revision || source.ref.sha256 !== ref.sha256) return false
    const data = source.value.data
    if (!data || typeof data !== "object" || Array.isArray(data)) return false
    const fields = data as Record<string, unknown>
    // Code Mode gives inner tools its outer context. A learning read therefore
    // classifies the observed wrapper, not an engineering shell/read sibling.
    if (fields.tool !== "codemode" && fields.tool !== "execute") return false
    if (fields.learning_purpose === "contains-evaluation") return true
    if (fields.phase === "started") {
      // A later finish can determine the purpose of an earlier pinned
      // start. Admit its exact identity basis before testing purpose, even
      // outside the current increment. Do not treat withheld as engineering.
      requireLegacyAffectedRows(this.actionDB, "c.session_id=? AND l.kind='observation' AND "+
        affectedPayloadMember("start_id")+" AND "+affectedPayloadMember("tool"),
        [ref.session_id,ref.id,fields.tool])
      const finish = this.actionDB.prepare(`SELECT id FROM ledger WHERE session_id=? AND kind='observation'
        AND json_extract(data,'$.data.start_id')=? AND json_extract(data,'$.data.tool')=?
        AND json_extract(data,'$.data.learning_purpose')='contains-evaluation' LIMIT 1`).get(ref.session_id, ref.id, fields.tool) as { id: string } | undefined
      if (finish) {
        const recorded = this.ledger(ref.session_id, finish.id), detail = recorded?.value.data as Record<string, unknown> | undefined
        if (detail?.attribution === "captured-at-start" && detail.message_id === fields.message_id && detail.call_id === fields.call_id) return true
      }
    }
    return typeof fields.message_id === "string" && typeof fields.call_id === "string"
      ? evaluationInvocationActivity(this.learningDB, { session_id: ref.session_id, message_id: fields.message_id, call_id: fields.call_id }) : false
  }

  /** Select only new original-owner positions. At most limit owner rows are
   * examined; exclusions still advance their owner's processed position. Owner
   * interleaving prevents one busy source family from starving the others. */
  selectIncrement(session: string, afterInput: LearningFrontier, upperInput: LearningFrontier, limit = 128, startOwner = 0, excludePrivateReviews = false) {
    return this.subjectSnapshot(()=>{
    uid(session); const after = evaluationFrontier(afterInput), upper = evaluationFrontier(upperInput), through = { ...after }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new Error("Invalid incremental source limit")
    if (!Number.isSafeInteger(startOwner) || startOwner < 0 || startOwner > 4) throw new Error("Invalid incremental owner cursor")
    for (const key of Object.keys(upper) as Array<keyof LearningFrontier>) if (after[key] > upper[key]) throw new Error("Increment cursor exceeds source boundary")
    this.requireLegacyInterval(session, after.ledger, upper.ledger)
    type Candidate = { id: string; sequence: number; kind: string; excluded?: number }
    const queues: Record<keyof LearningFrontier, Candidate[]> = {
      ledger: this.actionDB.prepare("SELECT id,seq AS sequence,'ledger-record' AS kind FROM ledger WHERE session_id=? AND seq>? AND seq<=? ORDER BY seq LIMIT ?").all(session, after.ledger, upper.ledger, limit + 1) as Candidate[],
      objectives: this.learningDB.prepare("SELECT id,rowid AS sequence,'objective' AS kind FROM learning_objectives WHERE author_session=? AND rowid>? AND rowid<=? ORDER BY rowid LIMIT ?").all(session, after.objectives, upper.objectives, limit + 1) as Candidate[],
      objective_links: this.learningDB.prepare("SELECT CAST(l.sequence AS TEXT) AS id,l.sequence,'objective-link' AS kind FROM learning_objective_links l JOIN learning_objectives o ON o.id=l.objective_id WHERE l.author_session=? AND l.author_session=o.author_session AND l.sequence>? AND l.sequence<=? ORDER BY l.sequence LIMIT ?").all(session, after.objective_links, upper.objective_links, limit + 1) as Candidate[],
      review_requests: this.actionDB.prepare(`SELECT request_id AS id,rowid AS sequence,'review-request' AS kind,NOT (${engineeringReview("data")}) AS excluded FROM review_requests WHERE requester_session=? AND rowid>? AND rowid<=? ORDER BY rowid LIMIT ?`).all(session, after.review_requests, upper.review_requests, limit + 1) as Candidate[],
      review_relationships: this.actionDB.prepare(`SELECT r.id,r.sequence,'review-relationship' AS kind,NOT (${engineeringReview("q.data")}) AS excluded FROM review_relationships r JOIN review_requests q ON q.request_id=r.request_id WHERE q.requester_session=? AND r.sequence>? AND r.sequence<=? ORDER BY r.sequence LIMIT ?`).all(session, after.review_relationships, upper.review_relationships, limit + 1) as Candidate[],
    }
    const positions: LearningFrontier = { ...EMPTY_LEARNING_FRONTIER }, selected: EvaluationSourceRef[] = [], budget = snapshotBudget()
    let examined = 0, excluded = 0, excludedPrivateReviews = 0, nextOwner = startOwner
    const keys = Object.keys(queues) as Array<keyof LearningFrontier>
    while (examined < limit) {
      let advanced = false
      for (let offset = 0; offset < keys.length; offset++) {
        const ownerIndex = (nextOwner + offset) % keys.length, key = keys[ownerIndex]!
        const candidate = queues[key][positions[key]]
        if (!candidate) continue
        positions[key]++; examined++; advanced = true; through[key] = candidate.sequence
        nextOwner = (ownerIndex + 1) % keys.length
        if (excludePrivateReviews && candidate.kind.startsWith("review-")) { excluded++; excludedPrivateReviews++; break }
        if (candidate.excluded || evaluationSessionActivity(this.learningDB, session)) { excluded++; break }
        const source = candidate.kind === "ledger-record" ? this.ledger(session, candidate.id)
          : candidate.kind === "objective" || candidate.kind === "objective-link" ? this.objectiveSource(session, candidate.kind, candidate.id)
          : this.reviewSource(session, candidate.kind as "review-request" | "review-relationship", candidate.id)
        if (!source) throw new Error("Increment original unavailable")
        if (this.evaluationPurpose(source.ref, source) || !this.isEngineeringEligible(source.ref)) { excluded++; break }
        canonical(source.value, budget); selected.push(source.ref)
        break
      }
      if (!advanced) break
    }
    for (const key of keys) if (positions[key] >= queues[key].length) through[key] = upper[key]
    const members: EvaluationMember[] = []
    for (let start = 0; start < selected.length; start += 32) members.push({ key: "increment:" + session + ":" + start, kind: "session", source_refs: selected.slice(start, start + 32) })
    return { members, through, upper, eligible: selected.length, excluded, examined, excluded_private_reviews: excludedPrivateReviews,
      next_owner: nextOwner, more: keys.some(key => through[key] < upper[key]) }
    })
  }

  requireLegacyInterval(session: string, after: number, through: number) {
    if (!Number.isSafeInteger(after) || !Number.isSafeInteger(through) || after < 0 || through < after) throw new Error("Invalid ledger interval")
    if (after !== through) requireLegacyLedger(this.actionDB, "session_id=? AND seq>? AND seq<=?", [uid(session), after, through])
  }

  /** Routing metadata only. Source owners still authorize and resolve every
   * original. A settled dispatch is an interval, never the child's whole history. */
  participantReferences(participant: EvaluationParticipant): EvaluationSourceRef[] {
    const { session_id: session, after, through } = participant
    this.requireLegacyInterval(session, after.ledger, through.ledger)
    const query = (db: SQL, sql: string, axis: keyof LearningFrontier, kind: string) =>
      (db.prepare(sql).all(session, after[axis], through[axis], SOURCE_LIMIT + 1) as Array<{ id: string; sequence: number }>).map(row => ({
        kind, id: row.id, session_id: session, revision: String(row.sequence), required: true }))
    const refs = [
      ...query(this.actionDB, "SELECT id,seq AS sequence FROM ledger WHERE session_id=? AND seq>? AND seq<=? ORDER BY seq LIMIT ?", "ledger", "ledger-record"),
      ...query(this.learningDB, "SELECT id,rowid AS sequence FROM learning_objectives WHERE author_session=? AND rowid>? AND rowid<=? ORDER BY rowid LIMIT ?", "objectives", "objective"),
      ...query(this.learningDB, "SELECT CAST(l.sequence AS TEXT) AS id,l.sequence FROM learning_objective_links l JOIN learning_objectives o ON o.id=l.objective_id WHERE l.author_session=? AND l.author_session=o.author_session AND l.sequence>? AND l.sequence<=? ORDER BY l.sequence LIMIT ?", "objective_links", "objective-link"),
      ...query(this.actionDB, `SELECT request_id AS id,rowid AS sequence FROM review_requests WHERE requester_session=? AND rowid>? AND rowid<=? AND ${engineeringReview("data")} ORDER BY rowid LIMIT ?`, "review_requests", "review-request"),
      ...query(this.actionDB, `SELECT r.id,r.sequence FROM review_relationships r JOIN review_requests q ON q.request_id=r.request_id WHERE q.requester_session=? AND r.sequence>? AND r.sequence<=? AND ${engineeringReview("q.data")} ORDER BY r.sequence LIMIT ?`, "review_relationships", "review-relationship"),
    ]
    if (refs.length > SOURCE_LIMIT) throw new Error("Engineering participant exceeds source limit; no prefix was selected")
    return refs
  }

  /** Enumeration is queue metadata, not permission to inspect another Session's sources. */
  sessions(after = "", limit = 100): string[] {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new Error("Invalid learning discovery limit")
    const ledger = (this.actionDB.prepare("SELECT DISTINCT session_id FROM ledger WHERE session_id>? ORDER BY session_id LIMIT ?")
      .all(after, limit) as Array<{ session_id: string }>).map(row => row.session_id)
    const objectives = (this.learningDB.prepare("SELECT DISTINCT author_session FROM learning_objectives WHERE author_session>? ORDER BY author_session LIMIT ?")
      .all(after, limit) as Array<{ author_session: string }>).map(row => row.author_session)
    const reviews = (this.actionDB.prepare(`SELECT DISTINCT requester_session FROM review_requests WHERE requester_session>? AND ${engineeringReview("data")} ORDER BY requester_session LIMIT ?`)
      .all(after, limit) as Array<{ requester_session: string }>).map(row => row.requester_session)
    return [...new Set([...ledger, ...objectives, ...reviews])].sort().slice(0, limit)
  }

  private ledger(session: string, id: string): LearningSource | null {
    return withOwnerSnapshots([this.actionDB],()=>{
    assertClassification(this.actionDB)
    // Exact owner resolution uses one snapshot/statement. Avoid a second
    // classification query for every repeated frozen-reference resolution.
    const statement = this.ledgerStatement ??= this.actionDB.prepare(`WITH selected AS MATERIALIZED (
        SELECT seq,${guarded},${classifiedLedgerSQL("ledger")} AS affected FROM ledger WHERE id=? AND session_id=?
      ), checked AS MATERIALIZED (
        SELECT seq,data,affected FROM selected
      ) SELECT seq,affected,CASE WHEN affected=0 THEN data END AS data FROM checked`)
    const row = statement.get(id, session) as { seq: number; data: string | null; affected: number } | undefined
    if (!row) return null
    if (row.affected) throw new SemanticReaderUnavailable()
    if (typeof row.data !== "string" || row.data.length > PROCESSING_LIMITS.recordChars) throw new Error("Learning source exceeds processing limit")
    const value = JSON.parse(row.data) as Record<string, unknown>
    requireLegacyRecord(value)
    if (value.id !== id || value.session_id !== session) throw new Error("Learning source identity mismatch")
    return { ref: { kind: "ledger-record", id, session_id: session, revision: String(row.seq), sha256: digest(value), required: true }, value, sequence: row.seq }
    })
  }

  resolve(ref: EvaluationSourceRef, namespace: string): LearningSource | null {
    return this.subjectSnapshot(()=>{
    if (namespace !== this.namespace || !ref.session_id) return null
    const source = ref.kind === "ledger-record" ? this.ledger(ref.session_id, ref.id)
      : ref.kind === "objective" || ref.kind === "objective-link" ? this.objectiveSource(ref.session_id, ref.kind, ref.id)
      : ref.kind === "review-request" || ref.kind === "review-relationship" ? this.reviewSource(ref.session_id, ref.kind, ref.id) : null
    return source && source.ref.sha256 === ref.sha256 && source.ref.revision === ref.revision && !this.evaluationPurpose(ref, source)
      && this.isEngineeringEligible(ref) ? source : null
    })
  }

  /** Original-owner lookup for an already authorized retrospective selection.
   * This is deliberately separate from Stage 3's calling-Session population.
   * It supplies bytes/identity, never permission or a recipient release grant. */
  retrospectiveOriginal(kind: string, id: string, sourceSession: string, requester: string): LearningSource | null {
    if (kind === "ledger-record") return this.ledger(sourceSession, id)
    if (kind === "review-request" || kind === "review-relationship") {
      if (sourceSession !== requester) throw new Error("Retrospective source unavailable")
      return this.reviewSource(sourceSession, kind, id)
    }
    if (kind !== "objective" && kind !== "objective-link") return null
    return this.objectiveSource(sourceSession,kind,id,true)
  }

  private objectiveSource(session:string,kind:"objective"|"objective-link",id:string,retrospective=false):LearningSource|null {
    return withOwnerSnapshots([this.actionDB,this.learningDB],()=>{
      // Preserve distinct Stage 3 and retrospective author domains. The
      // original owner identities are selected before cached material.
      const where=kind==="objective"?"id=? AND author_session=?":
        "l.sequence=? AND l.author_session=?"+(retrospective?"":" AND o.author_session=?")
      const args=kind==="objective"||retrospective?[id,session]:[id,session,session]
      const from=kind==="objective"?"learning_objectives":"learning_objective_links l JOIN learning_objectives o ON o.id=l.objective_id"
      const identity=this.learningDB.prepare("SELECT "+(kind==="objective"?"id AS objective_id,rowid AS sequence":"l.objective_id,l.sequence")+" FROM "+from+" WHERE "+where).get(...args) as {objective_id:string;sequence:number}|undefined
      if(!identity)return null
      requireLegacyObjectiveBasis(this.learningDB,this.actionDB,[identity.objective_id],kind==="objective-link"?[identity.sequence]:[])
      const row=this.learningDB.prepare("SELECT "+(kind==="objective"?"rowid AS sequence,*":"l.*")+" FROM "+from+" WHERE "+where).get(...args) as Record<string,unknown>|undefined
      if(!row)throw new Error("Objective source unavailable")
      // Preserve original pre-migration canonical bytes for absent relations.
      if(kind==="objective-link"&&row.relation===null)delete row.relation
      const sequence=Number(row.sequence)
      if(!Number.isSafeInteger(sequence)||sequence<1)throw new Error("Objective source unavailable")
      return {ref:{kind,id,session_id:session,revision:String(sequence),sha256:digest(row),required:true},value:row,sequence}
    })
  }

  private reviewSource(session: string, kind: "review-request" | "review-relationship", id: string): LearningSource | null {
    return withOwnerSnapshots([this.actionDB],()=>{
    const row = (kind === "review-request"
      ? this.actionDB.prepare(`SELECT rowid AS sequence,request_id FROM review_requests WHERE request_id=? AND requester_session=? AND ${engineeringReview("data")}`).get(id, session)
      : this.actionDB.prepare(`SELECT r.sequence,r.request_id FROM review_relationships r JOIN review_requests q ON q.request_id=r.request_id WHERE r.id=? AND q.requester_session=? AND ${engineeringReview("q.data")}`).get(id, session)) as { sequence: number; request_id: string } | undefined
    if (!row) return null
    const value = this.store.reviews.evaluationSource({ session_id: session, agent: "learning-source-reader" }, row.request_id, kind === "review-relationship" ? id : undefined)
    return { ref: { kind, id, session_id: session, revision: String(row.sequence), sha256: digest(value, snapshotBudget()), required: true }, value, sequence: row.sequence }
    })
  }

  /** Freeze the entire permitted population or fail; a safety cap is never a successful prefix. */
  snapshot(session: string): { members: EvaluationMember[]; boundary: Record<string, number | string> } {
    uid(session, "learning Session")
    const connections = [...new Set([this.actionDB, this.learningDB])], opened: SQL[] = []
    try {
      // Separate read snapshots form a vector boundary, not a cross-database
      // atomic snapshot. Publication and every reader revalidate original hashes.
      for (const db of connections) { db.exec("BEGIN"); opened.push(db) }
      this.store.requireLegacyScope({ session_id: session })
      const rows = this.actionDB.prepare("SELECT id,seq FROM ledger WHERE session_id=? ORDER BY seq LIMIT ?")
        .all(session, SOURCE_LIMIT + 1) as Array<{ id: string; seq: number }>
      if (rows.length > SOURCE_LIMIT) throw new Error("Learning population exceeds processing limit; no prefix was published")
      const budget = snapshotBudget(), sources: EvaluationSourceRef[] = [], members: EvaluationMember[] = []
      let count = 0
      const admit = (source: LearningSource | null) => {
        if (!source) throw new Error("Original learning source unavailable while freezing")
        if (++count > SOURCE_LIMIT) throw new Error("Learning population exceeds processing limit; no prefix was published")
        canonical(source.value, budget)
        return source.ref
      }
      const group = (key: string, kind: EvaluationMember["kind"], refs: EvaluationSourceRef[]) => {
        for (let start = 0; start < refs.length; start += 32) members.push({ key: key + ":" + start, kind, source_refs: refs.slice(start, start + 32) })
      }
      for (const row of rows) sources.push(admit(this.ledger(session, row.id)))
      group("session:" + session, "session", sources)
      const objectives = this.learningDB.prepare("SELECT rowid AS sequence,id FROM learning_objectives WHERE author_session=? ORDER BY rowid LIMIT ?")
        .all(session, SOURCE_LIMIT + 1) as Array<{ id: string; sequence: number }>
      let linkBoundary = 0
      for (const objective of objectives) {
        const refs = [admit(this.objectiveSource(session, "objective", objective.id))]
        const links = this.learningDB.prepare("SELECT sequence,source_type,source_id,source_session_id FROM learning_objective_links WHERE objective_id=? AND author_session=? ORDER BY sequence LIMIT ?")
          .all(objective.id, session, SOURCE_LIMIT + 1) as Array<{ sequence: number; source_type: string; source_id: string; source_session_id: string | null }>
        for (const link of links) {
          refs.push(admit(this.objectiveSource(session, "objective-link", String(link.sequence))))
          linkBoundary = Math.max(linkBoundary, link.sequence)
          if (link.source_type === "ledger-record" && link.source_session_id === session) refs.push(admit(this.ledger(session, link.source_id)))
        }
        group("objective:" + objective.id, "objective", refs)
      }
      const reviews = this.actionDB.prepare(`SELECT rowid AS sequence,request_id FROM review_requests WHERE requester_session=? AND ${engineeringReview("data")} ORDER BY rowid LIMIT ?`)
        .all(session, SOURCE_LIMIT + 1) as Array<{ request_id: string; sequence: number }>
      let relationshipBoundary = 0
      for (const review of reviews) {
        const refs = [admit(this.reviewSource(session, "review-request", review.request_id))]
        const relationships = this.actionDB.prepare("SELECT id,sequence FROM review_relationships WHERE request_id=? ORDER BY sequence LIMIT ?")
          .all(review.request_id, SOURCE_LIMIT + 1) as Array<{ id: string; sequence: number }>
        for (const relationship of relationships) {
          const source = this.reviewSource(session, "review-relationship", relationship.id)!
          refs.push(admit(source))
          refs.push(admit(this.ledger(session, String(source.value.source_record_id))))
          relationshipBoundary = Math.max(relationshipBoundary, relationship.sequence)
        }
        group("review:" + review.request_id, "session", refs)
      }
      const eligible = members.map(member => ({ ...member, source_refs: member.source_refs.filter(ref => !this.evaluationPurpose(ref) && this.isEngineeringEligible(ref)) })).filter(member => member.source_refs.length)
      for (const db of opened.reverse()) db.exec("COMMIT")
      return { members: eligible, boundary: { ledger: rows.at(-1)?.seq ?? 0, objectives: objectives.at(-1)?.sequence ?? 0, objective_links: linkBoundary, review_requests: reviews.at(-1)?.sequence ?? 0, review_relationships: relationshipBoundary } }
    } catch (error) { for (const db of opened.reverse()) { try { db.exec("ROLLBACK") } catch {} } throw error }
  }
}
