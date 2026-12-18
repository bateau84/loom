import { releasedEntry, type EntryDetail, type JournalTarget, type LinkIssuer, type QuestionAdmission } from "./retained-journal.js"
import type { EngineeringHistory } from "./engineering-history.js"
import { classifyAttribution } from "./session-fingerprint.js"
import type { EntryHandles } from "./session-catalog.js"
import type { AdmittedRead, SessionRegistry } from "./session-registry.js"
import type { RootsSource } from "./session-roots-catalog.js"
import { classifyFresh, decideControl, prepareSession, releaseControl, sameSessionLink, type ControlWithheld, type Fresh, type Item } from "./session-window.js"
import type { SQL } from "./store.js"

/**
 * The entry detail route's owner method (ARS-025 section 4.4 over ARS-024 sections 6, 7.1, 7.3 and 9, and ADR-014 sections 4 and 5), as ONE method.
 *
 * ISOLATED PRODUCTION MODULE. Nothing imports it: `createSessionJournal` (`src/session-journal.ts`) is unchanged and still answers the entry route
 * from today's handle table, so no route, listener, handle table or plugin entry point uses this. Switching the route to it is the integration
 * step that ADR-014's holds keep closed (ARS-024 Confirmation). The route's own part stays the route's: it unseals the entry handle against X
 * (an entry that does not open for X is unavailable and never reaches here), takes the native admission reads with their `observe()` pairs, and
 * calls only for an admitted X. X not admitted, or its read failed, is unavailable there: the entry route has no O3 fallback, so this method
 * has none either.
 *
 * What the method decides, in the order ARS-025 section 4.4 fixes (first match wins):
 *   1. An unknown handle, T6 or T7 for X: `unavailable`.
 *   2. X's request handle is not the generation this read issued (superseded, or T4 now): `changed`, with no entry, link, title or attribution.
 *      It outranks everything below, so a superseded X's entry is never classified or released.
 *   3. The requested entry's class (ARS-024 section 7.3, on the entry's own effective mark and position; a finish matched exactly to its
 *      start takes the start's seq and the start's own mark, section 7.1): `matched` is released as `attribution: "best-effort"`, `unestablished`
 *      as `"provisional"`, and `different` is NOT released (`unavailable`: entry handles open only for rows that are shown, ADR-014 section 5).
 *      With tracking off (`deps.tracking`, ARS-025 section 1) nothing is classified for the entry and it is released with `attribution: null`.
 *   4. The links of the released entry, each under the rule for its slot:
 *   - `start`, `finish` and each citation naming X's own record r, and a same-Session question (rule 1): `session: null`, only when r is
 *     eligible (the projection names only rows that are eligible in this answer's own read) and r's fresh class against X's `cur` is not
 *     `different`. An unestablished class keeps the link. Otherwise the slot is null and a citation is left out. A finish matched exactly to
 *     its start takes the start's class (section 7.1), so an equal fingerprint alone never joins two records and a finish is linked exactly when
 *     its start would be.
 *   - A start, finish or citation naming another Session is never linked (cross-Session citations stay unlinked, ADR-007).
 *   - Another Session's question (rule 2): the question's Session t must be admitted by THIS answer's own native read, `issue` for t must give T1, T2 or
 *     T4, t's current fingerprint must be known, the question's own DIRECT author mark must be comparable and equal to it, t's direct history
 *     must be established, and section 7.3 must classify the record as matched. The link then names t's generation handle, if that generation
 *     is still t's last at the release. No earlier answer's control, no handle from today's table and no equal ID ever stands in for these.
 *   - Otherwise the question link is withheld: the slot is null, and the copied choice label goes with it (the projection only allows it with its
 *     link). The answer's own text, reason and attachments are untouched. A withheld link leaves t's observation recorded (rule 3).
 *
 * What it owns beyond the decision. `issue` is one call per answer (I3b), so this method is where the entry answer's issuance happens, for the
 * viewed Session X and, when the question belongs to another admitted Session, for t. T6 or T7 for t withholds only the link.
 *
 * An unreadable part of X's evidence. A comparable unequal mark is `different` whatever the history (section 7.3), so an unreadable direct
 * history is read as no marks for every rule 1 verdict and can only fail to establish equality, never hide a difference. For the entry's own
 * attribution it additionally makes an equal mark `unestablished`, never `matched`: an unreadable history cannot establish anything. A mark
 * that cannot be read is no mark (unestablished); the question's, the entry's and its start's marks follow the same rule.
 *
 * One snapshot. Everything runs inside the single synchronous Store snapshot of the supplied `source.decide`: hPost, every `marksSince`,
 * the entry read (and so every link's eligibility and pairing), the direct histories and every mark read (the entry's, its start's, each linked
 * record's and the question's), the issuance and the decision. A mark or row committed by another connection after that snapshot opened is in
 * none of them. `decide` never joins a transaction it did not begin, so the caller must not hold one; `history` and `marks` must be bound to
 * the SAME Store connection as `source`.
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
 * `released`: the entry as the journal sends it under `session` (the route wraps it with X's identity): `kind`, `recorded_at`, `agent`, `work`,
 * `attribution`, then the per-kind keys. `changed`: X's reference is not the generation this read issued (a superseded handle, or T4); the body
 * carries no handle and no content. `unavailable`: T6, T7, an unavailable or unreadable entry, or an entry whose own class is `different` (a row
 * that is not shown has no entry handle that opens). `abandoned`: the owner lifetime ended (I3); nothing is released and nothing is stored.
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
  /** The owner's once-per-instance tracking decision (ARS-025 section 1). Off: every entry is released with `attribution: null` and is never classified. */
  tracking: boolean
}>): EntryQuestionLinks {
  const { registry, history, entries, source, marks, tracking } = deps

  /** The projection's target in one slot (`start`, `finish`, `question`), or null. A body that names something else there is a broken projection, never a target to decide on. */
  const targetIn = (detail: EntryDetail, slot: "start" | "finish" | "question"): JournalTarget | null => {
    const target: unknown = detail.body[slot]
    if (target === null || target === undefined) return null
    if (typeof target !== "object") caller(`the entry's ${slot} is not a target`)
    const { session_id, seq } = target as Partial<Record<keyof JournalTarget, unknown>>
    if (typeof session_id !== "string" || typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1) caller(`the entry's ${slot} is not a target`)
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

        // 2. The entry, in this same snapshot: so is every link's eligibility and pairing, and so are the marks and histories read below.
        const admission: QuestionAdmission | undefined = question && { session_id: question.session_id, boundary: question.boundary, admitted: sameSession || targetRead !== undefined }
        const detail = history.sessionEntry({ session_id: viewer.id, boundary, record_id: content.record_id, seq: content.seq, sha256: content.sha256, ...(admission ? { question: admission } : {}) })
        // An owner lifetime that ended during the read abandons the answer: nothing after it can resolve a handle (I3).
        if (!registry.live()) return { status: "abandoned" }
        if (detail.status !== "available") return { status: "unavailable" }
        const target = targetIn(detail.entry, "question"), startTarget = targetIn(detail.entry, "start"), finishTarget = targetIn(detail.entry, "finish")

        // 3. X's evidence, read once for every classification of this answer. An unreadable direct history is read as no marks for rule 1 (see the
        // header); `fresh` below does not trust it for the entry's own attribution. A stored mark that cannot be read is no mark.
        const viewerMarks = marks.direct(viewer.id)
        const snapshot = prepareSession(registry.resolve(own.handle) ?? caller("the issued handle does not resolve"), viewer.cur, viewerMarks === "unavailable" ? [] : viewerMarks)
        const raw = new Map<number, ReturnType<EntryMarks["author"]>>()
        const read = (seq: number) => { let found = raw.get(seq); if (found === undefined) { found = marks.author(seq); raw.set(seq, found) } return found }
        const markOf = (seq: number): unknown => { const found = read(seq); return found === "unavailable" ? null : found }
        const itemOf = (at: Readonly<{ seq: number }>, matchedStart?: Item["matchedStart"]): Item =>
          ({ eligible: true, position: { kind: "ledger", seq: at.seq }, mark: markOf(at.seq), ...(matchedStart ? { matchedStart } : {}) })
        const fresh = (item: Item): Fresh => viewerMarks === "unavailable"
          ? classifyAttribution(viewer.cur, item.matchedStart ? item.matchedStart.mark : item.mark, { kind: "unestablished" }, false)
          : classifyFresh(snapshot, item)
        // Rule 1: a same-Session record r is linked only when it is eligible (the projection names no other) and its fresh class is not different.
        const keeps = (item: Item) => sameSessionLink(snapshot, item) === "link"

        // 4. The requested entry's class and attribution (ARS-025 section 4.4). A finish matched exactly to its start (the projection's `start` is
        // non-null only for the exact pairing predicate of ADR-007) takes the start's seq and the start's own stored mark (ARS-024 section 7.1).
        const entryItem = itemOf(content, startTarget ? { seq: startTarget.seq, mark: markOf(startTarget.seq) } : undefined)
        let attribution: "best-effort" | "provisional" | null = null
        if (tracking) {
          const entryClass = fresh(entryItem)
          if (entryClass === "different") return { status: "unavailable" }
          attribution = entryClass === "matched" ? "best-effort" : "provisional"
        }

        // 5. The decision for the question link.
        let outcome: QuestionLink = { link: "none" }
        let session: string | null | undefined // the link's `session`: null for the viewed Session, a handle, or undefined while withheld
        if (target !== null) {
          const position = { kind: "ledger" as const, seq: target.seq }
          if (target.session_id === viewer.id) {
            // Rule 1. The projection found it eligible in this read; only a comparable unequal fresh class refuses it. That inequality is the
            // question's own mark against the current fingerprint and holds whatever the history (ARS-024 section 7.3), so an unreadable direct
            // history cannot keep the link: it is read as no marks, which can only fail to establish equality, never hide a difference.
            // Without the question's own mark there is nothing to compare, and the link is kept.
            if (keeps(itemOf(target))) { session = null; outcome = { link: "same-session" } } else outcome = { link: "withheld", why: "different" }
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

        // 6. The entry as sent. The question's link is the decision above. Every other link names the viewed Session's own record and is rule 1 on
        // that record's own effective class: a start by its own mark; a finish by the start it is exactly paired to (this entry, so this entry's own
        // mark); a cited finish by its paired start, which the projection names in that finish's own detail. Another Session's record is never linked here.
        // A cited finish whose own detail cannot be read is UNDECIDABLE, which is not "no paired start": a different start may stand behind it, and
        // reading it as an unpaired finish with no mark of its own would link it as unestablished. It is left out, like a different one. Only a
        // detail that was read and names no start is a genuinely unmatched finish, judged by its own mark.
        const pairedStartOf = (finish: JournalTarget): JournalTarget | null | "undecidable" => {
          const found = history.sessionEntry({ session_id: viewer.id, boundary, record_id: finish.record_id, seq: finish.seq, sha256: finish.sha256 })
          return found.status === "available" ? targetIn(found.entry, "start") : "undecidable"
        }
        const ownItem = (linked: JournalTarget): Item | "undecidable" => {
          if (linked === finishTarget) return itemOf(linked, { seq: content.seq, mark: markOf(content.seq) })
          const start = linked !== startTarget && linked.kind === "tool-finished" ? pairedStartOf(linked) : null
          if (start === "undecidable") return start
          return itemOf(linked, start ? { seq: start.seq, mark: markOf(start.seq) } : undefined)
        }
        const link: LinkIssuer = linked => {
          const isQuestion = linked === target
          if (!isQuestion) {
            if (linked.session_id !== viewer.id) return undefined
            const item = ownItem(linked)
            if (item === "undecidable" || !keeps(item)) return undefined
          }
          const entry = entries.seal({ session: linked.session_id, seq: linked.seq, record_id: linked.record_id, sha256: linked.sha256 })
          if (entry === undefined) {
            if (isQuestion) outcome = { link: "withheld", why: "unsealable" }
            return undefined
          }
          if (isQuestion) return session === undefined ? undefined : { session, entry, kind: linked.kind, recorded_at: linked.recorded_at }
          return { session: null, entry, kind: linked.kind, recorded_at: linked.recorded_at }
        }
        const released = releasedEntry(detail.entry, link, attribution)
        if (!registry.live()) return { status: "abandoned" }
        return { status: "released", entry: released, question: outcome }
      })
    },
  }
}
