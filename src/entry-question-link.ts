import { releasedEntry, type EntryDetail, type JournalTarget, type LinkIssuer, type QuestionAdmission } from "./retained-journal.js"
import type { EngineeringHistory } from "./engineering-history.js"
import type { EntryHandles } from "./session-catalog.js"
import type { AdmittedRead, SessionRegistry } from "./session-registry.js"
import type { RootsSource } from "./session-roots-catalog.js"
import { decideControl, prepareSession, releaseControl, sameSessionLink, type ControlWithheld } from "./session-window.js"
import type { SQL } from "./store.js"

/**
 * The entry detail route's question link (ARS-024 section 9 and ARS-025 section 4.1, over ADR-014 section 4), as ONE owner method.
 *
 * ISOLATED PRODUCTION MODULE. Nothing imports it: `createSessionJournal` (`src/session-journal.ts`) is unchanged and still issues the question
 * link from today's handle table, so no route, listener, handle table or plugin entry point uses this. Switching the route to it is the
 * integration step that ADR-014's holds keep closed (ARS-024 Confirmation).
 *
 * What the method decides. For the entry of an `answer` the journal projection names the answer's question as a target. That target is
 * released as a link only under the rule for its kind, and nothing else about the entry changes:
 *   - Same Session (rule 1): `session: null`, kept whenever the question is independently eligible in this answer's own read, unless the
 *     viewed Session's fresh classification of that record is `different` (a comparable unequal mark). An unestablished class keeps the link.
 *   - Another Session (rule 2): the question's Session t must be admitted by THIS answer's own native read, `issue` for t must give T1, T2 or
 *     T4, t's current fingerprint must be known, the question's own DIRECT author mark must be comparable and equal to it, t's direct history
 *     must be established, and section 7.3 must classify the record as matched. The link then names t's generation handle, if that generation
 *     is still t's last at the release. No earlier answer's control, no handle from today's table and no equal ID ever stands in for these.
 *   - Otherwise the link is withheld: the slot is null, and the copied choice label goes with it (the projection only allows it with its
 *     link). The answer's own text, reason and attachments are untouched. A withheld link leaves t's observation recorded (rule 3).
 * Start, finish and citation links of the entry are the Session's own records and stay as the route issues them today (`session: null`).
 *
 * What it owns beyond the link. `issue` is one call per answer (I3b), so this method is where the entry answer's issuance happens, for the
 * viewed Session X and, when the question belongs to another admitted Session, for t. X's outcome decides the whole answer as ARS-024 section 6
 * says for a fresh read: T6 and T7 are `unavailable`, and an answer whose request handle is not the generation this read issued (a
 * superseded handle, or T4) is `changed`. T6 or T7 for t withholds only the link.
 *
 * One snapshot. Everything runs inside the single synchronous Store snapshot of the supplied `source.decide`: hPost, every `marksSince`,
 * the entry read (and so the question's eligibility), the direct histories and the question's mark, the issuance and the decision. A mark
 * or row committed by another connection after that snapshot opened is in none of them. `decide` never joins a transaction it did not
 * begin, so the caller must not hold one; `history` and `marks` must be bound to the SAME Store connection as `source`.
 *
 * Not owned. The native admission reads and their `observe()` pairs (the route takes them, one per native read, before its own read);
 * placement and the F2 lookup (`AdmittedRead.cur` and `lookup` come from them); the title and handle of X; the entry handle codec's open.
 * No classification is written here: `session-window` decides every class and control.
 *
 * Private handling (OC-003, I5). Marks and evidence never leave this module: the result carries a fixed reason code, never a fingerprint,
 * key, ID, sequence or digest. A thrown error has a fixed message. A caller bug (a read that does not belong to the answer) throws
 * rather than being decided on, and `source.decide` or the registry failing propagates, so the route's own failure handling applies.
 */

/** The private marks one answer reads, inside the snapshot `source.decide` opened. Read-only; rows are copies. */
export interface EntryMarks {
  /** Every direct ledger author mark naming `session`, whatever its key (the input of `directHistory` and of W(G)); `unavailable` on any failure or past the bound. */
  direct(session: string): readonly Readonly<Record<string, unknown>>[] | "unavailable"
  /** The stored `author` mark row of ledger record `seq` (whatever its kind), `null` when it has none; `unavailable` on any failure. */
  author(seq: number): Readonly<Record<string, unknown>> | null | "unavailable"
}

/**
 * A history longer than this is `unavailable`, never truncated. It equals the bound of the other readers of these rows. Written out with the
 * table name, because the mark module is imported only by the capture path and the two reviewed readers (a pin of
 * `session-mark-capture-native.test.ts`); a test ties this text to `SESSION_LIFETIME_MARK_TABLE`.
 */
export const ENTRY_MARK_READ_LIMIT = 100_000
const MARK_COLUMNS = "subject,subject_id,role,session_id,kind,fp,key_id,basis,ledger_hw"
const DIRECT_SQL = `SELECT ${MARK_COLUMNS} FROM session_lifetime_mark WHERE subject='ledger' AND role='author' AND kind='direct' AND session_id=? LIMIT ?`
const AUTHOR_SQL = `SELECT ${MARK_COLUMNS} FROM session_lifetime_mark WHERE subject='ledger' AND subject_id=? AND role='author'`
const bytes = (value: unknown): Uint8Array | undefined => value instanceof Uint8Array ? Uint8Array.from(value) : undefined
const markOf = (row: Record<string, unknown>): Readonly<Record<string, unknown>> => Object.freeze({
  subject: row.subject, subjectId: row.subject_id, role: row.role, sessionId: row.session_id, kind: row.kind,
  fp: bytes(row.fp), keyId: bytes(row.key_id), basis: row.basis, ledgerHw: row.ledger_hw,
})

/**
 * Store-backed marks. A Store without the private tables has no marks at all (default off), which reads as an error here and so as `unavailable`:
 * a control then needs a mark it cannot find and is withheld, and a same-Session link, which only a comparable unequal mark can refuse, is kept.
 */
export function createEntryMarks(store: SQL): EntryMarks {
  return {
    direct(session) {
      try {
        const rows = store.prepare(DIRECT_SQL).all(session, ENTRY_MARK_READ_LIMIT + 1) as Record<string, unknown>[]
        return rows.length > ENTRY_MARK_READ_LIMIT ? "unavailable" : rows.map(markOf)
      } catch { return "unavailable" }
    },
    author(seq) {
      try {
        const row = store.prepare(AUTHOR_SQL).get(seq) as Record<string, unknown> | undefined | null
        return row ? markOf(row) : null
      } catch { return "unavailable" }
    },
  }
}

export type EntryQuestionInput = Readonly<{
  /** The request's Session handle, issued by `registry`. Its Session must be `viewer`. */
  handle: string
  /** X, the viewed Session: its own admission read, with the observation taken immediately before that read (I3a). */
  viewer: AdmittedRead
  /** The read boundary taken before the admission reads. */
  boundary: number
  /** The opened entry handle's record, sequence and stored-bytes digest. */
  content: Readonly<{ record_id: string; seq: number; sha256: string }>
  /**
   * Only for an answer whose question the journal named (`answerQuestionSession`) and only when X was admitted. `boundary` is the ledger
   * boundary the route took before reading that Session. `admission` is that Session's own admission read and is absent when it was not
   * admitted. For the question of X itself `session_id` is X's, `boundary` is X's, and there is no `admission`: X's own read is it.
   */
  question?: Readonly<{ session_id: string; boundary: number; admission?: AdmittedRead }>
}>

/** Why the link was kept out. A fixed code, safe to log. */
export type QuestionWithheld = ControlWithheld | "target-not-admitted" | "evidence-unavailable" | "unsealable" | "different"

/** `none`: the projection named no question target (no question, its Session not admitted, or its journal not eligible): there was nothing to decide. */
export type QuestionLink =
  | Readonly<{ link: "none" }>
  | Readonly<{ link: "same-session" | "cross-session" }>
  | Readonly<{ link: "withheld"; why: QuestionWithheld }>

/**
 * `released`: the entry as the journal sends it under `session` (the route wraps it with X's identity). `changed`: X's reference is not the
 * generation this read issued (a superseded handle, or T4); the body carries no handle and no content. `unavailable`: T6, T7, an unavailable
 * or unreadable entry. `abandoned`: the owner lifetime ended (I3); nothing is released and nothing is stored.
 */
export type EntryAnswer =
  | Readonly<{ status: "released"; entry: Record<string, unknown>; question: QuestionLink }>
  | Readonly<{ status: "changed" | "unavailable" | "abandoned" }>

export interface EntryQuestionLinks {
  /** Synchronous: one Store snapshot, no `await`. */
  answer(input: EntryQuestionInput): EntryAnswer
}

/** Messages name the rule broken, never a value (I5). */
function caller(what: string): never { throw new TypeError(`entry question link: ${what}`) }

export function createEntryQuestionLinks(deps: Readonly<{
  /** The owner's one registry, and so the owner lifetime (I3): the same one that issued the request's handle. */
  registry: SessionRegistry
  history: Pick<EngineeringHistory, "sessionEntry">
  entries: Pick<EntryHandles, "seal">
  /** The supplied Store snapshot of `createRootsSourceBridge`: hPost and `marksSince`, read in it. */
  source: Pick<RootsSource, "decide">
  marks: EntryMarks
}>): EntryQuestionLinks {
  const { registry, history, entries, source, marks } = deps

  /** The projection's question target, or null. A body that names something else in that slot is a broken projection, never a target to decide on. */
  const questionOf = (detail: EntryDetail): JournalTarget | null => {
    const target: unknown = detail.body.question
    if (target === null || target === undefined) return null
    if (typeof target !== "object") caller("the entry's question is not a target")
    const { session_id, seq } = target as Partial<Record<keyof JournalTarget, unknown>>
    if (typeof session_id !== "string" || typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1) caller("the entry's question is not a target")
    return target as JournalTarget
  }

  return {
    answer(input) {
      const { handle, viewer, boundary, content, question } = input
      if (!registry.live()) return { status: "abandoned" }
      const reference = registry.resolve(handle)
      if (reference === undefined) return { status: "unavailable" }
      if (reference.id !== viewer.id) caller("the handle names another Session than the viewer")
      const sameSession = question !== undefined && question.session_id === viewer.id
      if (question !== undefined) {
        if (sameSession && question.admission !== undefined) caller("the viewer's own question has no admission of its own")
        if (question.admission !== undefined && question.admission.id !== question.session_id) caller("the question admission names another Session")
      }
      const targetRead = sameSession ? undefined : question?.admission
      const reads: readonly AdmittedRead[] = targetRead === undefined ? [viewer] : [viewer, targetRead]

      return source.decide(({ hPost, marksSince }): EntryAnswer => {
        // 1. One issuance for the whole answer (I3b). The viewed Session decides the answer; the question's Session decides only its link.
        const issued = registry.issueAnswer({ reads, hPost, marksSince })
        if (issued.kind === "aborted") return { status: "abandoned" }
        if (issued.kind === "unavailable") return { status: "unavailable" }
        const own = issued.byId.get(viewer.id)
        if (own === undefined || own.kind !== "issued") return { status: "unavailable" } // T6 or T7
        // Only the current lifetime of X is served, and only under the handle that names it (ARS-024 section 6): T4, T1 and any other handle are `changed`.
        if ((own.transition !== "T2" && own.transition !== "T3") || own.handle !== handle) return { status: "changed" }

        // 2. The entry, in this same snapshot: so is the question's eligibility, its mark and the histories below.
        const admission: QuestionAdmission | undefined = question && { session_id: question.session_id, boundary: question.boundary, admitted: sameSession || targetRead !== undefined }
        const detail = history.sessionEntry({ session_id: viewer.id, boundary, record_id: content.record_id, seq: content.seq, sha256: content.sha256, ...(admission ? { question: admission } : {}) })
        // An owner lifetime that ended during the read abandons the answer: nothing after it can resolve a handle (I3).
        if (!registry.live()) return { status: "abandoned" }
        if (detail.status !== "available") return { status: "unavailable" }
        const target = questionOf(detail.entry)

        // 3. The decision for the question link.
        let outcome: QuestionLink = { link: "none" }
        let session: string | null | undefined // the link's `session`: null for the viewed Session, a handle, or undefined while withheld
        if (target !== null) {
          const position = { kind: "ledger" as const, seq: target.seq }
          if (target.session_id === viewer.id) {
            // Rule 1. The projection found it eligible in this read; only a comparable unequal fresh class refuses it. That inequality is the
            // question's own mark against the current fingerprint and holds whatever the history (ARS-024 section 7.3), so an unreadable direct
            // history cannot keep the link: it is read as no marks, which can only fail to establish equality, never hide a difference.
            // Without the question's own mark there is nothing to compare, and the link is kept.
            const viewerMarks = marks.direct(viewer.id), questionMark = marks.author(target.seq)
            const verdict = questionMark === "unavailable" ? "link"
              : sameSessionLink(prepareSession(registry.resolve(own.handle) ?? caller("the issued handle does not resolve"), viewer.cur, viewerMarks === "unavailable" ? [] : viewerMarks), { eligible: true, position, mark: questionMark })
            if (verdict === "link") { session = null; outcome = { link: "same-session" } } else outcome = { link: "withheld", why: "different" }
          } else if (targetRead === undefined || target.session_id !== targetRead.id) {
            outcome = { link: "withheld", why: "target-not-admitted" }
          } else {
            // Rule 2, on the target's own fresh admission in this answer.
            const t = issued.byId.get(targetRead.id)
            const targetMarks = marks.direct(targetRead.id), questionMark = marks.author(target.seq)
            if (t === undefined) caller("the answer issued nothing for the question's Session")
            if (targetMarks === "unavailable" || questionMark === "unavailable") outcome = { link: "withheld", why: "evidence-unavailable" }
            else {
              const tReference = t.kind === "issued" ? registry.resolve(t.handle) : undefined
              const decision = decideControl({ issued: t, snapshot: tReference === undefined ? undefined : prepareSession(tReference, targetRead.cur, targetMarks),
                record: { eligible: true, position, authorMark: questionMark } })
              if (decision.kind === "withheld") outcome = { link: "withheld", why: decision.reason }
              // The final supersession guard, in the same synchronous block as the release (V27b).
              else if (releaseControl(decision, current => registry.current(current)) === "released") { session = decision.handle; outcome = { link: "cross-session" } }
              else outcome = { link: "withheld", why: "superseded" }
            }
          }
        }

        // 4. The entry as sent. The question's link is the decision above; every other link is the viewed Session's own record, as today.
        const link: LinkIssuer = linked => {
          const entry = entries.seal({ session: linked.session_id, seq: linked.seq, record_id: linked.record_id, sha256: linked.sha256 })
          if (entry === undefined) {
            if (linked === target) outcome = { link: "withheld", why: "unsealable" }
            return undefined
          }
          if (linked === target) return session === undefined ? undefined : { session, entry, kind: linked.kind, recorded_at: linked.recorded_at }
          return linked.session_id === viewer.id ? { session: null, entry, kind: linked.kind, recorded_at: linked.recorded_at } : undefined
        }
        const released = releasedEntry(detail.entry, link)
        if (!registry.live()) return { status: "abandoned" }
        return { status: "released", entry: released, question: outcome }
      })
    },
  }
}
