import { randomUUID } from "node:crypto"
import { canonical, digest, uid } from "./model.js"
import type { SQL } from "./store.js"
import type { EvaluatorExecutionGrant, EvaluatorExecutionSubject } from "./evaluator-execution-contract.js"

export type NativeLearningRecipient = { id: string; agent?: string; parentID?: string }
export type LearningRecipientOwner = {
  /** Allocate a fresh native ID. Never supply id or parentID to Session.create. */
  create(): Promise<NativeLearningRecipient>;
  get(id: string): Promise<NativeLearningRecipient>;
  empty(id: string): Promise<boolean>;
}
export type LearningRecipientEnrollment = {
  format: "loom-isolated-learning-recipient/v1"; subject: EvaluatorExecutionSubject; agent: string;
  creation_id: string; state: "creating" | "ready" | "uncertain";
  session_id: string | null; origin: "native-fresh-root" | "trusted-execution-grant";
  grant_sha256: string | null; reason: string | null;
}
export const RECIPIENT_COLUMNS = {
  schema: ["singleton", "version"],
  enrollments: ["semantic_key", "session_id", "state", "data_json", "sha256"],
} as const
const exists = (db: SQL, name: string) => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name)

export function learningRecipientIdentity(db: SQL, session: string): boolean {
  if (!exists(db, "learning_recipient_enrollments")) return false
  const rows = db.prepare("SELECT data_json,sha256 FROM learning_recipient_enrollments WHERE session_id=? LIMIT 2").all(uid(session)) as { data_json: string; sha256: string }[]
  if (rows.length > 1) throw new Error("Learning recipient identity ambiguous")
  if (!rows.length) return false
  const row = rows[0]!, value = JSON.parse(row.data_json) as LearningRecipientEnrollment
  if (digest(value) !== row.sha256 || value.session_id !== session || value.format !== "loom-isolated-learning-recipient/v1")
    throw new Error("Learning recipient identity unavailable")
  // Uncertain/late identities stay excluded. Exclusion never grants execution.
  return true
}

/** Identity preparation inside EvaluationStore. This owns no inference,
 * scheduler, evidence, source permission or resource reservation. */
export class IsolatedLearningSessions {
  constructor(private readonly db: SQL) {}
  private schema(create = false): boolean {
    const tables = this.db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name GLOB 'learning_recipient_*'").all() as { name: string }[]
    if (!tables.length) {
      if (!create) return false
      this.db.exec(`CREATE TABLE learning_recipient_schema(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL CHECK(version=1));
        INSERT INTO learning_recipient_schema VALUES(1,1);
        CREATE TABLE learning_recipient_enrollments(semantic_key TEXT PRIMARY KEY,session_id TEXT UNIQUE,state TEXT NOT NULL,data_json TEXT NOT NULL,sha256 TEXT NOT NULL);`)
    }
    for (const [table, names] of Object.entries(RECIPIENT_COLUMNS)) {
      const columns = this.db.prepare(`PRAGMA table_info(learning_recipient_${table})`).all() as { name: string }[]
      if (names.some(name => !columns.some(c => c.name === name))) throw new Error("Learning recipient schema incomplete")
    }
    const version = this.db.prepare("SELECT singleton,version FROM learning_recipient_schema").all() as { singleton: number; version: number }[]
    if (version.length !== 1 || version[0]?.singleton !== 1 || version[0]?.version !== 1) throw new Error("Learning recipient schema unsupported")
    return true
  }
  private transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE")
    try { this.schema(true); const result = fn(); this.db.exec("COMMIT"); return result }
    catch (error) { this.db.exec("ROLLBACK"); throw error }
  }
  read(subject: EvaluatorExecutionSubject): LearningRecipientEnrollment | null {
    if (!this.schema()) return null
    const row = this.db.prepare("SELECT data_json,sha256 FROM learning_recipient_enrollments WHERE semantic_key=?").get(subject.semantic_key) as { data_json: string; sha256: string } | undefined
    if (!row) return null
    if (row.data_json.length > 65536) throw new Error("Learning recipient enrollment exceeds bound")
    const value = JSON.parse(row.data_json) as LearningRecipientEnrollment
    if (digest(value) !== row.sha256 || value.format !== "loom-isolated-learning-recipient/v1"
      || canonical(value.subject) !== canonical(subject)) throw new Error("Learning recipient enrollment conflict")
    return value
  }
  private save(value: LearningRecipientEnrollment): void {
    this.db.prepare(`INSERT INTO learning_recipient_enrollments VALUES(?,?,?,?,?) ON CONFLICT(semantic_key) DO UPDATE SET
      session_id=excluded.session_id,state=excluded.state,data_json=excluded.data_json,sha256=excluded.sha256`).run(
      value.subject.semantic_key, value.session_id, value.state, canonical(value), digest(value))
  }
  private check(native: NativeLearningRecipient, agent: string, id?: string): void {
    uid(native.id)
    if (native.parentID !== undefined || native.agent !== agent || (id !== undefined && native.id !== id))
      throw new Error("Learning recipient is not the exact standalone root")
  }
  async prepare(subject: EvaluatorExecutionSubject, agent: string, native: LearningRecipientOwner, signal?: AbortSignal): Promise<{ session_id: string; agent: string }> {
    uid(agent); uid(subject.owner_session); signal?.throwIfAborted()
    const claimed = this.transaction(() => {
      const existing = this.read(subject)
      if (existing) return { value: existing, fresh: false }
      const value: LearningRecipientEnrollment = { format: "loom-isolated-learning-recipient/v1", subject, agent,
        creation_id: randomUUID(), state: "creating", session_id: null, origin: "native-fresh-root", grant_sha256: null, reason: null }
      this.save(value); return { value, fresh: true }
    })
    const enrollment = claimed.value
    if (enrollment.agent !== agent || enrollment.origin !== "native-fresh-root") throw new Error("Learning recipient creation contract conflict")
    if (!claimed.fresh) {
      if (enrollment.state !== "ready" || !enrollment.session_id) throw new Error("Learning recipient creation uncertain; no retry or adoption")
      const actual = await native.get(enrollment.session_id)
      this.check(actual, agent, enrollment.session_id)
      signal?.throwIfAborted()
      // Reusing an established identity is not another input permit. The
      // execution authority inventories any existing input/effect separately.
      return { session_id: enrollment.session_id, agent }
    }
    let identity: string | null = null
    try {
      const created = await native.create()
      identity = uid(created.id)
      // Retain the late identity even if cancellation won the native create.
      // No other operation may treat the creating record as a usable permit.
      this.transaction(() => {
        const current = this.read(subject)!
        if (current.creation_id !== enrollment.creation_id || current.state !== "creating") throw new Error("Learning recipient creation changed")
        current.session_id = identity; this.save(current)
      })
      signal?.throwIfAborted()
      this.check(created, agent)
      const actual = await native.get(identity)
      this.check(actual, agent, identity)
      if (!await native.empty(identity)) throw new Error("Fresh learning recipient already has input")
      signal?.throwIfAborted()
      this.transaction(() => {
        const current = this.read(subject)!
        if (current.creation_id !== enrollment.creation_id || current.state !== "creating" || current.session_id !== identity)
          throw new Error("Learning recipient creation changed")
        current.state = "ready"; this.save(current)
      })
      return { session_id: identity, agent }
    } catch (error) {
      this.transaction(() => {
        const current = this.read(subject)!
        if (current.creation_id !== enrollment.creation_id) throw new Error("Learning recipient creation conflict")
        current.state = "uncertain"; current.session_id = identity ?? current.session_id;
        current.reason = signal?.aborted ? "creation-cancelled" : "creation-unconfirmed"; this.save(current)
      })
      throw error
    }
  }
  /** A trusted owner's grant establishes identity, never an input/source permit.
   * The native qualification additionally requires the fresh-root preparation
   * above; other fixture grants cannot claim that creation evidence. */
  bindGrant(grant: EvaluatorExecutionGrant): void {
    this.transaction(() => {
      const current = this.read(grant.subject), sha = digest(grant)
      if (current) {
        if (current.state !== "ready" || current.session_id !== grant.recipient.session_id || current.agent !== grant.recipient.agent
          || (current.grant_sha256 !== null && current.grant_sha256 !== sha)) throw new Error("Learning grant differs from enrolled recipient")
        current.grant_sha256 = sha; this.save(current); return
      }
      this.save({ format: "loom-isolated-learning-recipient/v1", subject: grant.subject, agent: grant.recipient.agent,
        creation_id: randomUUID(), state: "ready", session_id: grant.recipient.session_id, origin: "trusted-execution-grant", grant_sha256: sha, reason: null })
    })
  }
}
