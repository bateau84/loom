import { consolidateStatistics, recordedActivity, type Attribution, type Contributor, type EligibleFact, type QualifiedSession, type RecordedActivity } from "./consolidated-statistics.js"
import { pairedRowLocal, type DispatchFact } from "./dispatch-recipient.js"
import { ENGINEERING_HISTORY_LIMITS } from "./engineering-history.js"
import type { FamilySettlement, LifetimeVerdict, Snapshot, SnapshotView } from "./family-settlement.js"
import { traverseFamily } from "./family-traversal.js"
import type { FamilyRead } from "./native-family-inventory.js"
import type { RetainedJournal, StatisticRow } from "./retained-journal.js"
import type { PlacementCheck } from "./session-catalog.js"
import { attributionContext, directHistory } from "./session-fingerprint.js"
import { SESSION_LIFETIME_MARK_TABLE, inspectSessionMarkSchema } from "./session-lifetime-marks.js"
import type { Evidence, Reference } from "./session-registry.js"
import { classifyFresh, prepareSession, type Item } from "./session-window.js"
import type { SQL, Store } from "./store.js"

// The owner's consolidated Recorded activity for one Session and its eligible descendants (ADR-013 rule 7, BR-012, ARS-025 section 7).
//
// ISOLATED OWNER MODULE. No route, listener, page or plugin imports it, and nothing activates it; only the isolated statistics owner
// (`session-statistics-owner.ts`, which supplies the lifetimes through `issue`) does. It joins five reviewed pieces and decides nothing
// they decide: the native family read and placement (supplied), the walk (`family-traversal.ts`), its final settlement (`family-settlement.ts`), the
// Store's journal reads (`RetainedJournal`) and the pure tally (`consolidated-statistics.ts`). Its own work is the three things only an owner can do:
//
//  1. ONE snapshot. The final decision opens exactly one `Store.ownerRead` (ADR-016) on the Loom Store and takes ONE `ledgerBoundary()` inside it. B1 for the
//     selected Session and every member, the lifetime qualification, the marks and every fact are read at that boundary and nowhere else, so who
//     contributes and what they contributed cannot come from two moments. (The walk's own B1 pre-check is a separate, earlier `ownerRead` that only
//     chooses what to read; it decides nothing that counts.) Both are refused with no statement when the connection is in another transaction or cannot
//     say, and neither releases a value until its exact-name end is confirmed; a refusal or a failed end is a failed read, never a figure.
//  2. B1 in three answers. "eligible" and "refused" are decisions; a Store that cannot decide THROWS (`RetainedJournal.decide`), which the settlement
//     reports as a failed read and turns into unavailable. A failure is never an omission, and never a prefix.
//  3. A bounded fact read with ONE budget. B counted entries cover team, tools and loads over ALL Sessions together, and are spent on every eligible fact
//     whatever its attribution label. Facts are read in `PAGE`-row pages and each Session's read stops one past what is left, so no more than B + 1
//     facts are ever HELD for the whole answer, and a Session that does not fit is the first omission: it and everything after it is left out, exactly as
//     the tally decides. The partitions are made by the tally AFTER the budget; a fact's label never decides eligibility, membership or budget. Nothing is
//     tallied here, so no Session is counted twice: the tally runs once, over what this module supplies.
//
//     B + 1 bounds the facts held, NOT what is read. What is read besides them (all synchronous, in the one snapshot, none of it kept across Sessions):
//       - ledger rows that are skipped as another lifetime's (tracking on) spend no budget, so the rows READ per Session are bounded by the journal's
//         own B1 row bound (a Session over it is refused before any of its rows are read), not by B;
//       - direct author marks of a tracked Session, up to `ENGINEERING_HISTORY_LIMITS.records` + 1 each time (the +1 proves an overflow and fails the read).
//         They are read once by `qualify` and once by `facts` (a third time by the own-only read after a failed settlement), never cached, so they are
//         bounded per Session by 2 (3 with the own-only read) times that cap, and not by B;
//       - per page, the marks of the page's rows and of the starts of its finishes: at most 2 * STATISTICS_PAGE rows.
//
// Attribution (ADR-014 section 4, ARS-025 section 7). With `tracking` off no mark is read and every fact is `provisional` (the tally serializes one
// `recorded` block). With it on, each fact is classified against its own Session's CURRENT fingerprint with the reviewed window classification: a
// matched fact is `attributed`, an unestablished one `provisional`, and a DIFFERENT one is not a fact of this lifetime and is not supplied (it spends no
// budget). A finish matched exactly to its start (ADR-007 conditions 1 to 6, `pairedRowLocal`) takes the start's seat and mark, never equal fingerprints
// alone. Marks are read for the page being classified only; a Session's direct marks are read once to prepare it and are not kept.
//
// Identity. A Session is never joined by its native ID alone. The caller supplies, for every Session this module may count, the registry's reference to
// the ID's CURRENT generation and the fingerprint of the native read that admitted it (`lifetime`). The qualified key is that generation's handle, which
// is a different value for the same ID in another generation. A Session with no such input, a reference to another ID, or one that is not the last
// generation fails the read: there is no fallback to the bare ID. A known replacement (marks only, ADR-014 section 4) at the selected Session or any
// surviving member makes the descendant scope unsupported, so the combined figures fall back to the selected Session's own, as for a Family A overflow.
//
// Outcomes. `null` is the one unavailable answer. `scope: "own"` is the selected Session's own figures with descendant coverage unknown: it answers every
// case where the combined figures cannot be supported (a limit, a failed or refused descendant read, a known replacement, a second arrival, N_max or the
// budget lost to a hidden member) while the selected Session itself can still be counted. It is read in the SAME snapshot as an unavailable settlement
// (never a second one) and is part of that snapshot's result, so it is used only if the snapshot closed successfully: a snapshot whose release fails
// yields the unavailable answer, not what was read in it. It is read in its own snapshot when the walk never reached a settlement. Unknown is never
// zero: an own answer carries no descendant figure.
//
// Private handling (OC-003). Nothing here carries a native ID, record ID, ledger position, fingerprint, key, count of a hidden row or the reason for
// a limit. Failures are reported once, as a fixed message naming only the stage.

/** Facts read per statement. Memory is bounded by this and by the budget, not by the length of a Session's journal. */
export const STATISTICS_PAGE = 500

export type LifetimeInput = Readonly<{
  /** The registry's reference to the ID's CURRENT generation (`g` is the last), read in the answer's own turn. */
  reference: Reference
  /** The fingerprint of the native read that admitted this Session in this request; null (K off, or an optional miss) establishes nothing. */
  cur: Evidence
  /**
   * The instance's ACTIVE fingerprint key ID, supplied by the owner and never taken from `cur` or from a stored mark (ADR-014 section 4). Direct history is
   * judged under this key alone, so a Session whose fresh read missed (`cur` null) still has its same-key history inspected for a replacement. Required
   * whenever tracking is on (a missing or malformed one fails that Session's read); when `cur` is present it must be the same key. Ignored with tracking off.
   */
  keyId: Uint8Array | null
}>

export type FamilyStatisticsDeps = Readonly<{
  journal: Pick<RetainedJournal, "ledgerBoundary" | "decide" | "statisticRows" | "statisticStarts">
  /** The connection the journal reads, and where the private mark rows are read. */
  db: SQL
  /** The Store whose connection is `db`: its `ownerRead` opens each of this module's snapshots (ADR-016). */
  store: Pick<Store, "ownerRead">

  /** B, the counted eligible entries over all Sessions together. Defaults to ARS-020's row budget. */
  budget?: number
  /** The owner's lifetime. */
  signal: AbortSignal
  /** A fixed message naming a stage only, never an ID, path, count or native text. */
  report(message: string): void
}>

export type FamilyStatisticsRequest = Readonly<{
  /** The selected Session's Loom ID, already admitted by the caller. */
  selected: string
  /** The owner's once-per-instance decision (ARS-025 section 1). */
  tracking: boolean
  /** The reviewed native family read (`NativeFamilyInventory.family`). */
  family(parentID: string): Promise<FamilyRead>
  /** ADR-011 placement of the records one family read admitted. Unavailable is never "fewer". */
  place: PlacementCheck
  /** The lifetime input of one Session, synchronously, inside the final snapshot. Undefined fails the read. */
  lifetime(id: string): LifetimeInput | undefined
  /**
   * The registry's `current`, evaluated synchronously inside the final snapshot (ARS-024 section 9): whether the generation handle is still its ID's last.
   * A `Reference` is a copy taken earlier, so only this says it is not stale. A Session whose generation is not current fails the read.
   */
  current(handle: string): boolean
  /**
   * The owner's one registry step, run once and SYNCHRONOUSLY between the walk and the final snapshot, in the same turn as the snapshot (nothing awaits
   * between them). The walk has read everything it will read, so the owner can issue the lifetimes of exactly the Sessions the final snapshot may ask about
   * (`lifetime`), in one Store decision of its own that reads no fact. `walked` is false when the walk ended unavailable: only the selected Session is then
   * read, for its own figures. Returning anything but `true` stops the read before any snapshot opens (the unavailable answer); a throw is a failed read,
   * reported once, with the same answer. Optional: a caller whose lifetimes exist already supplies none.
   */
  issue?(walked: boolean): boolean
  /**
   * The answer's one hand-over (ARS-025 section 12.9): called exactly once, SYNCHRONOUSLY, as the last step of the same turn that issued the lifetimes, read the
   * final snapshot and tallied it, with the body (without `session`) or null for the unavailable answer. Nothing awaits between the snapshot's own generation
   * checks (`current`) and this call, so what the caller writes from it is as current as those checks. It is not called when the read rejects (the owner's abort,
   * or a broken contract). A throw from it propagates to the caller of `read` and is never swallowed here.
   */
  release(body: RecordedActivity | null): void
}>

export interface FamilyStatistics {
  /**
   * Reads one answer and hands it to `request.release`, once and without a Promise between the final snapshot and that call. Rejects only with the owner's
   * abort or a broken contract, and then `release` was not called.
   */
  read(request: FamilyStatisticsRequest): Promise<void>
}

const MARKS = SESSION_LIFETIME_MARK_TABLE
const MARK_COLUMNS = "m.subject,m.subject_id,m.role,m.session_id,m.fp,m.key_id,m.kind,m.basis,m.ledger_hw"
const markOf = (row: Record<string, unknown>): Readonly<Record<string, unknown>> =>
  ({ subject: row.subject, subjectId: row.subject_id, role: row.role, sessionId: row.session_id, kind: row.kind, fp: row.fp, keyId: row.key_id, basis: row.basis, ledgerHw: row.ledger_hw })
const HANDLE = /^[0-9a-f]{64}$/

export function createFamilyStatistics(deps: FamilyStatisticsDeps): FamilyStatistics {
  const { journal, db, signal } = deps
  const budget = deps.budget ?? ENGINEERING_HISTORY_LIMITS.records
  if (!Number.isSafeInteger(budget) || budget < 0) throw new TypeError("Family statistics: the budget must be a non-negative safe integer")
  const failed = (stage: string) => deps.report(`Family statistics read failed (${stage})`)

  /** The Session's direct author marks wherever they sit (ADR-014 section 4). Bounded by the journal's own row bound: more fails the read. */
  const directMarks = (session: string): readonly unknown[] => {
    if (inspectSessionMarkSchema(db) !== "intact") return []
    const cap = ENGINEERING_HISTORY_LIMITS.records
    const rows = db.prepare(`SELECT ${MARK_COLUMNS} FROM ${MARKS} AS m WHERE m.subject='ledger' AND m.role='author' AND m.kind='direct' AND m.session_id=? LIMIT ${cap + 1}`)
      .all(session) as Record<string, unknown>[]
    if (rows.length > cap) throw new RangeError("direct mark history exceeds its bound")
    return rows.map(markOf)
  }

  /** The author marks written WITH the named rows of the Session (a finish's copy included): nothing is inferred from another row. */
  const rowMarks = (session: string, seqs: readonly number[]): ReadonlyMap<number, Readonly<Record<string, unknown>>> => {
    if (seqs.length === 0 || inspectSessionMarkSchema(db) !== "intact") return new Map()
    const rows = db.prepare(`SELECT ${MARK_COLUMNS} FROM ${MARKS} AS m JOIN ledger AS l ON l.seq=m.subject_id
      WHERE m.subject='ledger' AND m.role='author' AND l.session_id=? AND m.subject_id IN (SELECT value FROM json_each(?))`).all(session, JSON.stringify(seqs)) as Record<string, unknown>[]
    return new Map(rows.map(row => [row.subject_id as number, markOf(row)]))
  }

  const asDispatch = (row: StatisticRow): DispatchFact =>
    ({ seq: row.seq, id: row.id, agent: row.agent, time: null, meta: "", author: "unestablished", call: row.call && { ...row.call, authorMark: false, reportedChildMark: false } })

  const toFact = (row: StatisticRow, attribution: Attribution): EligibleFact => {
    const base = { id: row.id, agent: row.agent, attribution }
    if (row.kind === "tool-finished") return { ...base, kind: "tool-finished", tool: row.tool!, status: row.status! }
    if (row.kind === "skill-loaded")
      return { ...base, kind: "skill-loaded", skill: row.skill!, action_id: row.action_id, node_id: row.node_id, action_title: row.action_title, registered_content_present: row.registered_content_present }
    return { ...base, kind: "other" }
  }

  /** Everything one final snapshot reads, at ITS boundary. Made once per snapshot; nothing here outlives it. */
  function readAt(boundary: number, request: FamilyStatisticsRequest) {
    const { tracking } = request
    const titles = new Map<string, string | null>()
    const decided = new Map<string, "eligible" | "refused">()
    let used = 0, exhausted = false

    /** The owner-supplied active key of a tracked Session, or a failed read. Never defaulted from `cur`, which may be null, nor from any mark. */
    const activeKeyOf = (life: LifetimeInput): Uint8Array => {
      const key = life.keyId
      if (!(key instanceof Uint8Array) || directHistory("probe", key, []).kind !== "history") throw new TypeError("no usable active key for a tracked Session")
      if (life.cur !== null && !Buffer.from(key).equals(Buffer.from(life.cur.keyId))) throw new TypeError("the fresh fingerprint is not under the active key")
      return key
    }
    const lifetimeOf = (id: string): LifetimeInput => {
      const input = request.lifetime(id)
      const reference = input?.reference
      // No ID-only joining: the lifetime must be this ID's, and its current generation.
      if (!input || !reference || reference.id !== id || !Array.isArray(reference.generations) || reference.generations.length === 0
        || reference.g !== reference.generations.length - 1 || !HANDLE.test(String(reference.generations[reference.g]?.handle))) throw new TypeError("no usable lifetime for the Session")
      // The reference is a copy from an earlier turn: the registry says whether this generation is still the ID's last, now.
      if (request.current(reference.generations[reference.g]!.handle) !== true) throw new TypeError("the Session's generation was superseded")
      // A tracked lifetime is usable only under the owner's active key. This is the one door every read of a Session goes through (qualification, its key,
      // its facts and the selected Session's own-only figures), so no path counts a Session whose key is missing, malformed or contradicted by its `cur`.
      if (tracking) activeKeyOf(input)
      return input
    }
    const keyOf = (id: string): QualifiedSession => {
      const reference = lifetimeOf(id).reference
      return reference.generations[reference.g]!.handle as QualifiedSession
    }

    /** One page of rows to the class each has against the Session's current fingerprint. Marks of this page's rows (and their starts) only. */
    const classify = (session: string, snapshot: ReturnType<typeof prepareSession>, page: readonly StatisticRow[]) => {
      const byId = new Map(page.map(row => [row.id, row]))
      const wanted = new Set<string>()
      for (const row of page) if (row.kind === "tool-finished" && row.call?.startId && !byId.has(row.call.startId)) wanted.add(row.call.startId)
      const starts = journal.statisticStarts(session, boundary, [...wanted], titles)
      for (const start of starts) byId.set(start.id, start)
      const marks = rowMarks(session, [...new Set([...page.map(row => row.seq), ...starts.map(start => start.seq)])])
      const classes = new Map<number, ReturnType<typeof classifyFresh>>()
      for (const row of page) {
        const item: Item = { eligible: true, position: { kind: "ledger", seq: row.seq }, mark: marks.get(row.seq) }
        const start = row.kind === "tool-finished" && row.call?.startId ? byId.get(row.call.startId) : undefined
        classes.set(row.seq, classifyFresh(snapshot, start && start.kind === "tool-started" && pairedRowLocal(asDispatch(start), asDispatch(row))
          ? { ...item, matchedStart: { seq: start.seq, mark: marks.get(start.seq) } } : item))
      }
      return classes
    }

    /** The Session's eligible facts, in order, stopping at the first `limit + 1` of them. A different fact is skipped and spends nothing. */
    const factsOf = (id: string, limit: number): EligibleFact[] => {
      const snapshot = tracking ? (() => { const life = lifetimeOf(id); return prepareSession(life.reference, life.cur, directMarks(id)) })() : undefined
      const out: EligibleFact[] = []
      for (let after = 0; ;) {
        // Never more rows than can still be needed: the one that proves the budget is exceeded is the last one read.
        const asked = Math.min(STATISTICS_PAGE, limit + 1 - out.length)
        const page = journal.statisticRows(id, boundary, { after, limit: asked }, titles)
        if (page.length === 0) break
        after = page[page.length - 1]!.seq
        const classes = snapshot ? classify(id, snapshot, page) : undefined
        for (const row of page) {
          const verdict = classes?.get(row.seq)
          if (verdict === "different") continue
          out.push(toFact(row, verdict === "matched" ? "attributed" : "provisional"))
          if (out.length > limit) return out
        }
        if (page.length < asked) break
      }
      return out
    }

    const eligible = (id: string) => { const decision = journal.decide(id, boundary); decided.set(id, decision); return decision }
    const view: SnapshotView<readonly EligibleFact[]> = {
      eligible,
      qualify(id): LifetimeVerdict {
        const life = lifetimeOf(id)
        if (tracking) {
          // The direct history is inspected under the ACTIVE key whether or not this request's own read produced a fingerprint: `cur` null adds nothing to
          // the history, but a stored [A, B] under the active key is a replacement all the same (epoch >= 1). The key is never inferred from `cur` or marks.
          const context = attributionContext(directHistory(id, activeKeyOf(life), directMarks(id)), life.cur)
          if (context.kind === "context" && context.knownReplacement) return { kind: "known-replacement" }
        }
        return { kind: "qualified", session: keyOf(id) }
      },
      facts(id) {
        if (decided.get(id) !== "eligible") throw new TypeError("facts of a Session that was not decided eligible in this snapshot")
        // One budget over every Session, spent in the order the tally counts them. After the first one that does not fit nothing more is read.
        if (exhausted) return []
        const remaining = budget - used
        const rows = factsOf(id, remaining)
        if (rows.length > remaining) exhausted = true
        else used += rows.length
        return rows
      },
    }

    /** The selected Session's own figures, independent of any descendant. Undefined when it is refused or cannot be read. */
    const own = (): Contributor | undefined => {
      try {
        if (eligible(request.selected) !== "eligible") return undefined
        return { session: keyOf(request.selected), facts: factsOf(request.selected, budget) }
      } catch {
        signal.throwIfAborted()
        failed("own")
        return undefined
      }
    }
    return { view, own }
  }

  /** The one final snapshot: one `ownerRead`, one boundary taken inside it. */
  const inSnapshot = <Result>(request: FamilyStatisticsRequest, inside: (read: ReturnType<typeof readAt>) => Result): Result =>
    deps.store.ownerRead(() => inside(readAt(journal.ledgerBoundary(), request)))

  const contributor = (member: { session: QualifiedSession; facts: readonly EligibleFact[] }): Contributor => ({ session: member.session, facts: member.facts })

  return {
    async read(request) {
      if (typeof request.selected !== "string" || request.selected === "") throw new TypeError("Family statistics start at a Session ID")
      if (typeof request.tracking !== "boolean") throw new TypeError("Family statistics need the tracking decision")
      signal.throwIfAborted()
      const walk = await traverseFamily({
        selected: request.selected, family: request.family, signal, report: deps.report,
        eligibility: {
          place: request.place,
          // The B1 pre-check: its own earlier snapshot and boundary. It only chooses what the walk reads; the final decision is `inSnapshot`.
          preCheck: ids => deps.store.ownerRead(() => {
            const boundary = journal.ledgerBoundary()
            return new Set(ids.filter(id => journal.decide(id, boundary) === "eligible"))
          }),
        },
      })

      if (request.issue) {
        // Synchronous and in the turn of the snapshot below: what it issues is read by `lifetime` and `current` inside that one snapshot, and by nothing else.
        let proceed = false
        try { proceed = request.issue(walk.status === "walked") === true } catch {
          signal.throwIfAborted()
          failed("issue")
        }
        if (!proceed) return request.release(null)
      }

      let selectedOnly: Contributor | undefined
      let settlement: FamilySettlement<readonly EligibleFact[]> | undefined
      if (walk.status === "walked") {
        // `settle` turns a failed Loom read into the unavailable settlement and throws only the owner's abort or a broken contract (a defect).
        const opener: Snapshot<readonly EligibleFact[]> = inside => {
          selectedOnly = undefined // A snapshot the opener runs again starts from nothing.
          // A combined answer that cannot be supported still has the selected Session's own, read in THIS snapshot at THIS boundary. It travels WITH the
          // snapshot's result and is taken only once the snapshot has closed: a snapshot whose release fails is a failed read, and nothing read in it survives.
          const completed = inSnapshot(request, read => {
            const result = inside(read.view)
            const own = (result as FamilySettlement<readonly EligibleFact[]>).status === "unavailable" ? read.own() : undefined
            return { result, own }
          })
          selectedOnly = completed.own
          return completed.result
        }
        settlement = walk.settle(opener)
      } else {
        try { selectedOnly = inSnapshot(request, read => read.own()) } catch (error) {
          signal.throwIfAborted()
          failed("snapshot")
        }
      }
      signal.throwIfAborted()

      if (settlement?.status === "settled") {
        return request.release(recordedActivity(consolidateStatistics({
          selected: contributor(settlement.selected), budget, tracking: request.tracking,
          descendants: { status: "supplied", contributors: settlement.descendants.map(contributor), more_eligible_unread: settlement.more_eligible_unread },
        })))
      }
      if (selectedOnly === undefined) return request.release(null)
      return request.release(recordedActivity(consolidateStatistics({ selected: selectedOnly, budget, tracking: request.tracking, descendants: { status: "unavailable" } })))
    },
  }
}
