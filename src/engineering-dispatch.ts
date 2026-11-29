import { randomUUID } from "node:crypto"
import { canonical, digest, uid, type Actor } from "./model.js"
import type { SQL } from "./store.js"
import type { EvaluationSourceRef } from "./evaluation-store.js"
import { evaluationFrontier, evaluationParticipation, type EvaluationInvocation, type EvaluationParticipant, type EvaluationParticipation } from "./evaluation-subject.js"
import type { LearningFrontier, LearningSources } from "./learning-sources.js"

export type EngineeringDispatch = {
  format: "loom-engineering-dispatch/v1"; dispatch_id: string; source_store_id: string;
  parent_session_id: string; parent_dispatch_id: string | null; agent: string;
  invocation: EvaluationInvocation; prompt_sha256: string; created_at: string;
  state: "preparing" | "running" | "settled" | "uncertain";
  session_id: string | null; input_message_id: string | null;
  after: LearningFrontier; through: LearningFrontier | null;
  observed_message_ids: string[]; reason: string | null;
  settled_order?: number;
}
/** Position belongs to this physical paired store. Supported stopped backup
 * and restore copy its SQLite bytes; row-rewriting imports are not continuation. */
export type EngineeringDispatchCursor = { order: number; position: number }
export const EMPTY_DISPATCH_CURSOR: EngineeringDispatchCursor = Object.freeze({ order: 0, position: 0 })
export function engineeringDispatchCursor(value: unknown): EngineeringDispatchCursor {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || Object.keys(value).sort().join() !== "order,position") throw new Error("Invalid engineering dispatch continuation")
  const cursor = value as EngineeringDispatchCursor
  if (![cursor.order, cursor.position].every(item => Number.isSafeInteger(item) && item >= 0))
    throw new Error("Invalid engineering dispatch continuation")
  return { order: cursor.order, position: cursor.position }
}
const compareCursor = (a: EngineeringDispatchCursor, b: EngineeringDispatchCursor) => a.order - b.order || a.position - b.position
export const DISPATCH_COLUMNS = {
  schema: ["singleton", "version"],
  bindings: ["id", "parent_session_id", "parent_dispatch_id", "session_id", "state", "data_json", "sha256"],
} as const
const axes = ["ledger", "objectives", "objective_links", "review_requests", "review_relationships"] as const
const axis = (kind: string): keyof LearningFrontier | undefined => ({ "ledger-record": "ledger", objective: "objectives",
  "objective-link": "objective_links", "review-request": "review_requests", "review-relationship": "review_relationships" } as const)[kind as "ledger-record"]
const cap = (a: LearningFrontier, b: LearningFrontier): LearningFrontier => Object.fromEntries(axes.map(k => [k, Math.min(a[k], b[k])])) as LearningFrontier

/** Exact enrollment for one fixed engineering operation. It stores provenance
 * and source boundaries, never transcripts, model authority or a work queue. */
export class EngineeringDispatches {
  constructor(private readonly db: SQL, private readonly sources: LearningSources) {}
  private schema(create = false): boolean {
    const rows = this.db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name GLOB 'learning_dispatch_*'").all() as { name: string }[]
    if (!rows.length) {
      if (!create) return false
      this.db.exec(`CREATE TABLE learning_dispatch_schema(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL CHECK(version=1));
        INSERT INTO learning_dispatch_schema VALUES(1,1);
        CREATE TABLE learning_dispatch_bindings(id TEXT PRIMARY KEY,parent_session_id TEXT NOT NULL,parent_dispatch_id TEXT,session_id TEXT,state TEXT NOT NULL,data_json TEXT NOT NULL,sha256 TEXT NOT NULL);
        CREATE INDEX learning_dispatch_parent ON learning_dispatch_bindings(parent_session_id);
        CREATE INDEX learning_dispatch_child ON learning_dispatch_bindings(session_id);
        CREATE UNIQUE INDEX learning_dispatch_exclusive ON learning_dispatch_bindings(session_id) WHERE state IN ('preparing','running');`)
    }
    for (const [table, names] of Object.entries(DISPATCH_COLUMNS)) {
      const columns = this.db.prepare(`PRAGMA table_info(learning_dispatch_${table})`).all() as { name: string }[]
      if (names.some(name => !columns.some(c => c.name === name))) throw new Error("Engineering dispatch schema incomplete")
    }
    const version = this.db.prepare("SELECT singleton,version FROM learning_dispatch_schema").all() as { singleton: number; version: number }[]
    if (version.length !== 1 || version[0]?.singleton !== 1 || version[0]?.version !== 1) throw new Error("Engineering dispatch schema unsupported")
    if (create) this.db.exec(`CREATE INDEX IF NOT EXISTS learning_dispatch_settled_order
      ON learning_dispatch_bindings(COALESCE(json_extract(data_json,'$.settled_order'),0));
      CREATE INDEX IF NOT EXISTS learning_dispatch_parent_order ON learning_dispatch_bindings
      (parent_session_id,state,COALESCE(json_extract(data_json,'$.settled_order'),0));
      CREATE INDEX IF NOT EXISTS learning_dispatch_recipient_order ON learning_dispatch_bindings
      (session_id,state,COALESCE(json_extract(data_json,'$.settled_order'),0));
      CREATE INDEX IF NOT EXISTS learning_dispatch_ancestry ON learning_dispatch_bindings(parent_dispatch_id);`)
    if (create) for (const key of axes) this.db.exec(`CREATE INDEX IF NOT EXISTS learning_dispatch_through_${key}
      ON learning_dispatch_bindings(session_id,state,json_extract(data_json,'$.through.${key}'));`)
    return true
  }
  private transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE")
    try { this.schema(true); const result = fn(); this.db.exec("COMMIT"); return result }
    catch (error) { this.db.exec("ROLLBACK"); throw error }
  }
  private decode(row: { data_json: string; sha256: string }): EngineeringDispatch {
    if (row.data_json.length > 65536) throw new Error("Engineering dispatch exceeds bound")
    const value = JSON.parse(row.data_json) as EngineeringDispatch
    if (digest(value) !== row.sha256 || value.format !== "loom-engineering-dispatch/v1"
      || value.source_store_id !== this.sources.namespace || !Array.isArray(value.observed_message_ids)
      || value.observed_message_ids.length > 512) throw new Error("Engineering dispatch integrity unavailable")
    uid(value.dispatch_id); uid(value.parent_session_id); evaluationFrontier(value.after)
    if (value.through) evaluationFrontier(value.through)
    if (value.state === "settled" && (!value.session_id || !value.input_message_id || !value.through))
      throw new Error("Engineering dispatch completion unavailable")
    if (value.settled_order !== undefined && (value.state !== "settled" || !Number.isSafeInteger(value.settled_order) || value.settled_order < 1))
      throw new Error("Engineering dispatch settlement order unavailable")
    return value
  }
  private rows(sql: string, ...args: unknown[]): EngineeringDispatch[] {
    if (!this.schema()) return []
    const rows = this.db.prepare(sql).all(...args) as { data_json: string; sha256: string }[]
    if (rows.length > 256) throw new Error("Engineering dispatch selection exceeds bound")
    return rows.map(row => this.decode(row))
  }
  read(id: string): EngineeringDispatch {
    const rows = this.rows("SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE id=?", uid(id))
    if (rows.length !== 1) throw new Error("Engineering dispatch unavailable")
    return rows[0]!
  }
  private save(value: EngineeringDispatch): void {
    this.db.prepare(`INSERT INTO learning_dispatch_bindings VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      session_id=excluded.session_id,state=excluded.state,data_json=excluded.data_json,sha256=excluded.sha256`).run(
      value.dispatch_id, value.parent_session_id, value.parent_dispatch_id, value.session_id, value.state, canonical(value), digest(value))
  }
  active(session: string): EngineeringDispatch | null {
    const rows = this.rows("SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE session_id=? AND state IN ('preparing','running') LIMIT 2", uid(session))
    if (rows.length > 1) throw new Error("Engineering dispatch recipient ambiguous")
    return rows[0] ?? null
  }
  isEngineeringSession(session: string): boolean {
    return this.rows("SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE session_id=? LIMIT 1", uid(session)).length > 0
  }
  settledFrontier(session: string): LearningFrontier | null {
    if (!this.isEngineeringSession(session)) return null
    return Object.fromEntries(axes.map(key => {
      const row = this.rows(`SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE session_id=? AND state='settled'
        ORDER BY json_extract(data_json,'$.through.${key}') DESC LIMIT 1`, session)[0]
      return [key, row?.through?.[key] ?? 0]
    })) as LearningFrontier
  }
  begin(actor: Actor, invocation: EvaluationInvocation, agent: string, promptSHA: string): EngineeringDispatch {
    uid(actor.session_id); uid(agent); uid(invocation.message_id); uid(invocation.call_id)
    if (invocation.session_id !== actor.session_id || !/^[a-f0-9]{64}$/.test(promptSHA)) throw new Error("Engineering dispatch invocation invalid")
    return this.transaction(() => {
      const parent = this.active(actor.session_id)
      if (this.isEngineeringSession(actor.session_id) && (!parent || parent.state !== "running"))
        throw new Error("Engineering dispatch parent has no active owned input")
      const value: EngineeringDispatch = { format: "loom-engineering-dispatch/v1", dispatch_id: "dispatch-" + randomUUID(),
        source_store_id: this.sources.namespace, parent_session_id: actor.session_id, parent_dispatch_id: parent?.dispatch_id ?? null,
        agent, invocation, prompt_sha256: promptSHA, created_at: new Date().toISOString(), state: "preparing",
        session_id: null, input_message_id: null, after: this.sources.captureNamespaceFrontier(), through: null,
        observed_message_ids: [], reason: null }
      this.save(value); return value
    })
  }
  bind(id: string, child: { id: string; parentID: string; agent: string }): EngineeringDispatch {
    return this.transaction(() => {
      const value = this.read(id)
      if (value.state !== "preparing" || value.session_id || child.parentID !== value.parent_session_id || child.agent !== value.agent)
        throw new Error("Engineering dispatch native recipient mismatch")
      uid(child.id)
      const prior = this.rows("SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE session_id=? AND state<>'settled' LIMIT 1", child.id)
      if (prior.length) throw new Error("Engineering recipient has an unresolved dispatch")
      value.session_id = child.id
      // Capture after native ownership checks, immediately before the awaited
      // progress returns to the native prompt owner.
      value.after = this.sources.captureNamespaceFrontier()
      this.save(value); return value
    })
  }
  prompt(id: string, session: string, message: string): void {
    this.transaction(() => {
      const value = this.read(id)
      if (value.session_id !== session || value.state !== "preparing" || value.input_message_id)
        throw new Error("Engineering input binding is ambiguous")
      value.input_message_id = uid(message); value.state = "running"; this.save(value)
    })
  }
  observe(session: string, message: string): void {
    const active = this.active(session)
    if (!active || active.observed_message_ids.includes(message)) return
    this.transaction(() => {
      const value = this.read(active.dispatch_id)
      if (value.state !== "running") return
      if (value.observed_message_ids.length >= 512) { value.state = "uncertain"; value.reason = "native-message-binding-limit" }
      else value.observed_message_ids.push(uid(message))
      this.save(value)
    })
  }
  uncertain(id: string, reason: string): void {
    this.transaction(() => {
      const value = this.read(id)
      if (value.state === "settled") return
      value.state = "uncertain"; value.reason = reason.slice(0, 200); this.save(value)
    })
  }
  settle(session: string, inputMessage: string): EngineeringDispatch | null {
    const active = this.active(session)
    if (!active) return null
    return this.transaction(() => {
      const value = this.read(active.dispatch_id)
      if (value.state !== "running" || value.input_message_id !== inputMessage) throw new Error("Engineering settled input mismatch")
      const children = this.rows("SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE parent_dispatch_id=? AND state<>'settled' LIMIT 1", value.dispatch_id)
      if (children.length) return null
      const next = (this.db.prepare(`SELECT COALESCE(MAX(COALESCE(json_extract(data_json,'$.settled_order'),0)),0)+1 AS n
        FROM learning_dispatch_bindings`).get() as { n: number }).n
      if (!Number.isSafeInteger(next)) throw new Error("Engineering dispatch settlement order exceeds bound")
      value.through = this.sources.captureNamespaceFrontier(); value.state = "settled"; value.settled_order = next
      this.save(value); return value
    })
  }
  sourceEligible(ref: EvaluationSourceRef): boolean {
    if (!ref.session_id) return false
    if (ref.kind === "native-call" || ref.kind === "native-message") {
      const message = ref.kind === "native-call" ? ref.message_id : ref.id
      if (!message) return false
      const rows = this.rows(`SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE session_id=? AND state='settled'
        AND (json_extract(data_json,'$.input_message_id')=? OR EXISTS
          (SELECT 1 FROM json_each(data_json,'$.observed_message_ids') WHERE value=?)) LIMIT 1`, ref.session_id, message, message)
      return rows.some(row => message === row.input_message_id || row.observed_message_ids.includes(message))
    }
    const key = axis(ref.kind), revision = Number(ref.revision)
    if (!key || !Number.isSafeInteger(revision) || revision < 1) return false
    const rows = this.rows(`SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE session_id=? AND state='settled'
      AND json_extract(data_json,'$.after.${key}')<? AND json_extract(data_json,'$.through.${key}')>=? LIMIT 1`, ref.session_id, revision, revision)
    return rows.some(row => revision > row.after[key] && revision <= row.through![key])
  }
  /** Prune retired closed roots before traversing their descendants. A child
   * becomes eligible at the settlement order of its last settled ancestor,
   * including an incoming attempt when the selected root is itself reused. */
  private scope(root: string, namespace: LearningFrontier, order = 0) {
    uid(root); evaluationFrontier(namespace)
    const cutoff = (alias: string) => axes.map(key => `json_extract(${alias}.data_json,'$.after.${key}')<=?`).join(" AND ")
    return { sql: `WITH RECURSIVE roots AS (
      SELECT b.rowid AS position,b.*,COALESCE(json_extract(b.data_json,'$.settled_order'),0) AS available_order
      FROM learning_dispatch_bindings b WHERE b.parent_session_id=? AND b.parent_dispatch_id IS NULL
        AND b.state='settled' AND COALESCE(json_extract(b.data_json,'$.settled_order'),0)>=? AND ${cutoff("b")}
      UNION ALL
      SELECT b.rowid,b.*,0 FROM learning_dispatch_bindings b WHERE b.parent_session_id=? AND b.parent_dispatch_id IS NULL
        AND b.state IN ('preparing','running','uncertain') AND ${cutoff("b")}
      UNION ALL
      SELECT b.rowid,b.*,COALESCE(json_extract(p.data_json,'$.settled_order'),0)
      FROM learning_dispatch_bindings p JOIN learning_dispatch_bindings b ON b.parent_dispatch_id=p.id
      WHERE p.session_id=? AND p.state='settled' AND COALESCE(json_extract(p.data_json,'$.settled_order'),0)>=?
        AND b.parent_session_id=p.session_id AND ${cutoff("b")}
    ), scope AS (
      SELECT * FROM roots
      UNION ALL
      SELECT b.rowid,b.*,MAX(p.available_order,COALESCE(json_extract(b.data_json,'$.settled_order'),0))
      FROM learning_dispatch_bindings b JOIN scope p ON b.parent_dispatch_id=p.id AND b.parent_session_id=p.session_id
      WHERE p.state='settled' AND ${cutoff("b")}
    )`, args: [root, order, ...axes.map(key => namespace[key]), root, ...axes.map(key => namespace[key]),
      root, order, ...axes.map(key => namespace[key]), ...axes.map(key => namespace[key])] }
  }
  private participant(row: EngineeringDispatch, namespace: LearningFrontier): EvaluationParticipant {
    if (row.state !== "settled" || !row.session_id || !row.through) throw new Error("Engineering dispatch completion unavailable")
    return { dispatch_id: row.dispatch_id, parent_dispatch_id: row.parent_dispatch_id,
      parent_session_id: row.parent_session_id, session_id: row.session_id, after: row.after, through: cap(row.through, namespace) }
  }
  private unresolved(rows: EngineeringDispatch[]): EvaluationParticipation["unresolved"] {
    return rows.map(row => ({ dispatch_id: row.dispatch_id, parent_dispatch_id: row.parent_dispatch_id,
      parent_session_id: row.parent_session_id, ...(row.session_id ? { session_id: row.session_id } : {}),
      reason: row.reason ?? "dispatch-not-settled" }))
  }
  snapshot(root: string, namespace: LearningFrontier): EvaluationParticipation {
    const scope = this.scope(root, namespace)
    const rows = this.rows(scope.sql + " SELECT data_json,sha256 FROM scope ORDER BY position LIMIT 65", ...scope.args)
    if (rows.length > 64) throw new Error("Engineering participant selection exceeds bound")
    return evaluationParticipation({ source_store_id: this.sources.namespace,
      participants: rows.filter(row => row.state === "settled").map(row => this.participant(row, namespace)),
      unresolved: this.unresolved(rows.filter(row => row.state !== "settled")) }, namespace)
  }
  private ordered(root: string, id: string) {
    const raw = this.db.prepare("SELECT rowid AS position,data_json,sha256 FROM learning_dispatch_bindings WHERE id=?")
      .get(uid(id)) as { position: number; data_json: string; sha256: string } | undefined
    if (!raw) throw new Error("Engineering dispatch continuation binding unavailable")
    const row = this.decode(raw), ancestors: EngineeringDispatch[] = [], seen = new Set([row.dispatch_id])
    let current = row, order = row.settled_order ?? 0
    if (row.state !== "settled") throw new Error("Engineering dispatch continuation is not settled")
    while (current.parent_dispatch_id !== null) {
      if (seen.has(current.parent_dispatch_id) || seen.size >= 64) throw new Error("Engineering dispatch ancestry exceeds bound")
      const parent = this.read(current.parent_dispatch_id)
      if (parent.state !== "settled" || parent.session_id !== current.parent_session_id)
        throw new Error("Engineering dispatch continuation ancestry unavailable")
      seen.add(parent.dispatch_id); order = Math.max(order, parent.settled_order ?? 0)
      if (parent.session_id === root) return { row, ancestors, cursor: { order, position: raw.position } }
      ancestors.unshift(parent); current = parent
    }
    if (current.parent_session_id !== root) throw new Error("Engineering dispatch continuation is outside the selected Session")
    return { row, ancestors, cursor: { order, position: raw.position } }
  }
  /** Existing successful checkpoints prove ancestors already processed before
   * this page. They remain exact bounded context, with no source replay. */
  checkpoint(root: string, namespace: LearningFrontier, participation: EvaluationParticipation | undefined, afterInput: EngineeringDispatchCursor) {
    const after = engineeringDispatchCursor(afterInput), covered: string[] = []
    let through = after
    const participants = participation?.participants ?? [], ids = new Set(participants.map(item => item.dispatch_id))
    for (const participant of participants) {
      const { row, ancestors, cursor } = this.ordered(root, participant.dispatch_id)
      if (canonical(this.participant(row, namespace)) !== canonical(participant)
        || ancestors.some(ancestor => !ids.has(ancestor.dispatch_id)))
        throw new Error("Engineering dispatch continuation identity changed")
      if (compareCursor(cursor, after) <= 0) covered.push(row.dispatch_id)
      else if (compareCursor(cursor, through) > 0) through = cursor
    }
    if (compareCursor(through, after) > 0) {
      const scope = this.scope(root, namespace, after.order)
      const rows = this.rows(scope.sql + ` SELECT data_json,sha256 FROM scope WHERE state='settled'
        AND (available_order>? OR available_order=? AND position>?)
        AND (available_order<? OR available_order=? AND position<=?) ORDER BY available_order,position LIMIT 65`,
        ...scope.args, after.order, after.order, after.position, through.order, through.order, through.position)
      if (rows.length > 64 || rows.some(row => !ids.has(row.dispatch_id))
        || rows.length !== participants.length - covered.length)
        throw new Error("Engineering dispatch continuation skips unprocessed participation")
    }
    return { covered, through }
  }
  /** Bounded automatic continuation; explicit subjects still use snapshot().
   * The caller commits this cursor only after the whole page succeeds. */
  incrementalSnapshot(root: string, namespace: LearningFrontier, afterInput: EngineeringDispatchCursor, legacyParticipation?: EvaluationParticipation) {
    const after = engineeringDispatchCursor(afterInput), scope = this.scope(root, namespace, after.order)
    if (!this.schema()) return { participation: undefined, through: after, more: false }
    // Pre-continuation checkpoints already own participant cursors. Newly
    // unresolved dispatches cannot consume their capacity during the one-time
    // page establishment, but former unresolved rows may now be settled and
    // must join the ordered prefix below before its cursor can advance.
    const unresolvedFilter = legacyParticipation ? " AND id IN (SELECT value FROM json_each(?))" : ""
    const unresolved = this.unresolved(this.rows(scope.sql + " SELECT data_json,sha256 FROM scope WHERE state<>'settled'"
      + unresolvedFilter + " ORDER BY position LIMIT 65", ...scope.args,
      ...(legacyParticipation ? [canonical(legacyParticipation.unresolved.map(item => item.dispatch_id))] : [])))
    if (unresolved.length > 64) throw new Error("Engineering participant selection exceeds bound")
    const rows = this.rows(scope.sql + ` SELECT data_json,sha256 FROM scope WHERE state='settled'
      AND (available_order>? OR available_order=? AND position>?)
      AND ${axes.map(key => `json_extract(data_json,'$.through.${key}')<=?`).join(" AND ")}
      ORDER BY available_order,position LIMIT 65`, ...scope.args, after.order, after.order, after.position, ...axes.map(key => namespace[key]))
    const participants = new Map<string, EvaluationParticipant>()
    let selected = 0, through = after
    for (const row of rows) {
      const ordered = this.ordered(root, row.dispatch_id), next = new Map(participants)
      for (const item of [...ordered.ancestors, row]) next.set(item.dispatch_id, this.participant(item, namespace))
      if (next.size + unresolved.length > 64) break
      participants.clear(); for (const [id, participant] of next) participants.set(id, participant)
      through = ordered.cursor; selected++
    }
    if (rows.length && !selected) throw new Error("Engineering participant selection exceeds bound")
    const participation = participants.size || unresolved.length ? evaluationParticipation({ source_store_id: this.sources.namespace,
      participants: [...participants.values()], unresolved }, namespace) : undefined
    return { participation, through, more: selected < rows.length }
  }
}
