import type { Database } from "bun:sqlite"
import { sqliteConnection } from "../../src/sqlite-connection.js"
import {
  ensureSessionFingerprintKey, installSessionMarkSchema, planMarkSubjectId, writeSessionMarks, type SessionMarkInput,
} from "../../src/session-lifetime-marks.js"

/**
 * Puts the ADR-014 private objects into a disposable, stopped Store using the real F3a module (166ffa4): the exact
 * `SESSION_MARK_DEFINITIONS` (two tables, three focus triggers), the real key creation and the real mark writer. Nothing here is
 * hand-written DDL and it does not use the Store constructor's qualification-only opt-in, so it also serves a Store the constructor
 * never prepared (a backup taken before or without it). The fingerprints are
 * synthetic: they carry a readable ASCII marker so a disclosure test can search for them, and they are not derived from any Session.
 *
 *  - `none`           the Store as it was before F3
 *  - `schema`         the tables and triggers, no key row, no marks
 *  - `key`            + the Store key K
 *  - `marks`          + one mark per subject kind (ledger author/selection/reference, Plan, focus), all under K
 *  - `marks-key-lost` the same marks, then the key row removed: a copy that lost K
 *
 * Subjects are discovered from the Store itself, so one builder serves a Store created by the current build and a legacy Store upgraded
 * by it. The writer binds an author mark to the Session that wrote the subject (the ledger row's `session_id`, the Plan revision's
 * `saved_by.session_id`, the focus row's own Session), so those marks name Sessions that are also ordinary rows. Only the selection and
 * reference marks name a Session that appears nowhere else.
 */
export type PrivateLevel = "none" | "schema" | "key" | "marks" | "marks-key-lost"
export const SYNTHETIC_SESSIONS = { selection: "ses_PRIVSENT_selection", reference: "ses_PRIVSENT_reference" } as const

/** 32 bytes: a readable marker, then a fill byte that is not ASCII. */
export function syntheticFingerprint(label: string): Buffer {
  const marker = Buffer.from(`FPSENT-${label}-`)
  return Buffer.concat([marker, Buffer.alloc(32 - marker.length, 0xa7)])
}

/** What the oracle must find for a level: K and its id, five marks with their key ids and fingerprints, two private-only Session IDs. */
export function expectedSecretCount(level: PrivateLevel): number {
  return level === "none" || level === "schema" ? 0 : level === "key" ? 2 : level === "marks" ? 2 + 2 * 5 + 2 : 2 * 5 + 2
}

const fail = (message: string): never => { throw new Error(message) }

export function applyPrivateState(db: Database, level: PrivateLevel): { key?: Buffer; keyId?: Buffer } {
  if (level === "none") return {}
  const connection = sqliteConnection(db)
  if (installSessionMarkSchema(connection) !== "intact") fail("The private mark schema did not install")
  if (level === "schema") return {}
  const ensured = ensureSessionFingerprintKey(connection)
  if (ensured.status !== "ready") return fail("The Store key was not created: " + ensured.reason)
  const key = Buffer.from(ensured.key), keyId = Buffer.from(ensured.keyId)
  if (level === "key") return { key, keyId }

  const ledger = db.query("SELECT seq,session_id FROM ledger ORDER BY seq LIMIT 2").all() as { seq: number; session_id: string }[]
  const plan = db.query(`SELECT action_id,revision,json_extract(data,'$.saved_by.session_id') AS saved_by FROM plans
    WHERE json_valid(data) AND json_extract(data,'$.saved_by.session_id') IS NOT NULL ORDER BY action_id,revision DESC LIMIT 1`).get() as { action_id: string; revision: number; saved_by: string } | null
  const focus = db.query("SELECT session_id FROM focus WHERE data<>'null' ORDER BY session_id LIMIT 1").get() as { session_id: string } | null
  if (ledger.length < 2 || !plan || !focus) fail("The Store needs two ledger rows, a Plan saved by a Session and a live selection")
  const mark = (over: Pick<SessionMarkInput, "subject" | "subjectId" | "role" | "sessionId" | "kind" | "basis">, label: string): SessionMarkInput =>
    ({ fp: syntheticFingerprint(label), keyId, ...over })
  const written = (marks: SessionMarkInput[], inTransaction = false) => {
    // A Plan or focus mark carries the ledger high-water read in the writing transaction, so it needs one.
    if (inTransaction) db.exec("BEGIN IMMEDIATE")
    try {
      const result = writeSessionMarks(connection, marks)
      if (result.status !== "written") fail("A synthetic mark was not written: " + result.reason)
      if (inTransaction) db.exec("COMMIT")
    } catch (error) { if (db.inTransaction) db.exec("ROLLBACK"); throw error }
  }
  written([
    mark({ subject: "ledger", subjectId: ledger[0].seq, role: "author", sessionId: ledger[0].session_id, kind: "direct", basis: "explicit" }, "author"),
    mark({ subject: "ledger", subjectId: ledger[0].seq, role: "selection", sessionId: SYNTHETIC_SESSIONS.selection, kind: "copied", basis: null }, "selection"),
  ])
  written([mark({ subject: "ledger", subjectId: ledger[1].seq, role: "ref:origin", sessionId: SYNTHETIC_SESSIONS.reference, kind: "copied", basis: null }, "reference")])
  written([mark({ subject: "plan", subjectId: planMarkSubjectId(plan!.action_id, plan!.revision), role: "author", sessionId: plan!.saved_by, kind: "direct", basis: null }, "plan")], true)
  written([mark({ subject: "focus", subjectId: focus!.session_id, role: "author", sessionId: focus!.session_id, kind: "direct", basis: null }, "focus")], true)
  if (level === "marks-key-lost") db.exec("DELETE FROM session_fingerprint_key")
  return { key, keyId }
}
