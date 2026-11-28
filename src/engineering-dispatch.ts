import { randomUUID } from "node:crypto"
import { canonical, digest, uid, type Actor } from "./model.js"
import type { SQL } from "./store.js"
import type { EvaluationSourceRef } from "./evaluation-store.js"
import { evaluationFrontier, type EvaluationInvocation, type EvaluationParticipation } from "./evaluation-subject.js"
import type { LearningFrontier, LearningSources } from "./learning-sources.js"

export type EngineeringDispatch = {
  format: "loom-engineering-dispatch/v1"; dispatch_id: string; source_store_id: string;
  parent_session_id: string; parent_dispatch_id: string | null; agent: string;
  invocation: EvaluationInvocation; prompt_sha256: string; created_at: string;
  state: "preparing" | "running" | "settled" | "uncertain";
  session_id: string | null; input_message_id: string | null;
  after: LearningFrontier; through: LearningFrontier | null;
  observed_message_ids: string[]; reason: string | null;
}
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
    const rows = this.rows("SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE session_id=? LIMIT 257", uid(session))
    if (!rows.length) return null
    return Object.fromEntries(axes.map(key => [key, Math.max(0, ...rows.filter(row => row.state === "settled").map(row => row.through![key]))])) as LearningFrontier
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
      const prior = this.rows("SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE session_id=? ORDER BY rowid DESC LIMIT 257", child.id)
      if (prior.some(row => row.state !== "settled")) throw new Error("Engineering recipient has an unresolved dispatch")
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
      const children = this.rows("SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE parent_dispatch_id=? LIMIT 257", value.dispatch_id)
      if (children.some(child => child.state !== "settled")) return null
      value.through = this.sources.captureNamespaceFrontier(); value.state = "settled"; this.save(value); return value
    })
  }
  sourceEligible(ref: EvaluationSourceRef): boolean {
    if (!ref.session_id) return false
    const rows = this.rows("SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE session_id=? AND state='settled' LIMIT 257", ref.session_id)
    if (ref.kind === "native-call" || ref.kind === "native-message") {
      const message = ref.kind === "native-call" ? ref.message_id : ref.id
      return !!message && rows.some(row => message === row.input_message_id || row.observed_message_ids.includes(message))
    }
    const key = axis(ref.kind), revision = Number(ref.revision)
    return !!key && Number.isSafeInteger(revision) && revision > 0
      && rows.some(row => revision > row.after[key] && revision <= row.through![key])
  }
  snapshot(root: string, namespace: LearningFrontier): EvaluationParticipation {
    uid(root); evaluationFrontier(namespace)
    const participants: EvaluationParticipation["participants"] = [], unresolved: EvaluationParticipation["unresolved"] = []
    const incoming = this.rows("SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE session_id=? AND state='settled' LIMIT 257", root)
    const pending: Array<{ session: string; dispatch: string | null }> = [{ session: root, dispatch: null },
      ...incoming.map(row => ({ session: root, dispatch: row.dispatch_id }))], seen = new Set<string>()
    while (pending.length) {
      const parent = pending.shift()!
      const rows = this.rows("SELECT data_json,sha256 FROM learning_dispatch_bindings WHERE parent_session_id=? AND parent_dispatch_id IS ? ORDER BY rowid LIMIT 257", parent.session, parent.dispatch)
      for (const row of rows) {
        if (seen.has(row.dispatch_id) || seen.size >= 64) throw new Error("Engineering participant selection exceeds bound")
        seen.add(row.dispatch_id)
        // A later enrollment is not retrospectively part of an earlier cutoff.
        if (axes.some(key => row.after[key] > namespace[key])) continue
        if (row.state !== "settled" || !row.session_id || !row.through) {
          unresolved.push({ dispatch_id: row.dispatch_id, parent_dispatch_id: row.parent_dispatch_id,
            parent_session_id: row.parent_session_id, ...(row.session_id ? { session_id: row.session_id } : {}),
            reason: row.reason ?? "dispatch-not-settled" }); continue
        }
        const through = cap(row.through, namespace)
        if (axes.some(key => through[key] < row.after[key])) continue
        participants.push({ dispatch_id: row.dispatch_id, parent_dispatch_id: row.parent_dispatch_id,
          parent_session_id: row.parent_session_id, session_id: row.session_id, after: row.after, through })
        pending.push({ session: row.session_id, dispatch: row.dispatch_id })
      }
    }
    return { source_store_id: this.sources.namespace, participants, unresolved }
  }
}
