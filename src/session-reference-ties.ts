/**
 * O2, owner side (ARS-024 sections 6 and 7, ADR-014 section 5, "Action ties: three separate bases"): the historical Action and Plan ties of
 * one Session, classified under the ISSUED REFERENCE a handle names. ISOLATED OWNER MODULE: no route, listener, startup step or page imports
 * it (only `session-reference-actions.ts`, itself imported by nothing yet, composes it), and it writes nothing (neither the Store nor the registry).
 *
 * What it answers. For a handle the registry issued, the ties the Session shows in its reference's lifetime window W(G): each tie kept is
 * `attributed` (an independent mark inside the window equals the reference's fingerprint) or `qualified` ("Provisional · Session attribution
 * not established"); a tie whose evidence lies outside the window, or belongs to another lifetime, is dropped, and an Action left with no tie
 * is absent. Nothing is ever a NEW tie: this is the history a reader may already follow, never authority to link anything.
 *
 * Who decides what. The REGISTRY decides what a handle names (`resolve`), including a superseded one: no fresh read happens here, so the
 * window is the reference's own and classification is by `session-window`'s O2 rules, not by an ID. `EngineeringHistory.sessionActions` still
 * decides which Actions the Session is tied to and which rows ADR-006 releases (unclassified, existing, bounded); this module only restricts
 * and qualifies its answer, and never widens it. The Store read is `tieEvidence`; the classification is `classifyUnderReference`.
 *
 * Three bases, each classified on its own, and every mark a basis needs must stand (ADR-014 section 5):
 *  - explicit: the record's direct author mark, `basis = explicit`.
 *  - implicit: the author mark `basis = implicit` AND the record's selection mark. The selection mark is a copy of the focus mark and may
 *    only confirm the author mark: equal keeps the author mark's class, a comparable different one excludes the tie, and a missing or
 *    incomparable one caps it at qualified. It never attributes anything by itself.
 *  - Plan revision / current selection: the saving author mark, placed by its `ledger_hw`.
 * A record whose author mark records `basis = none` (it names an Action, but not by the author's own act) and a record with no mark at all
 * (legacy, K off) are at most qualified, and are excluded when they lie outside the window. A finish paired to its start takes the START's
 * place and class (`data.start_id`, written only when the Store paired it); a finish whose named start is not one of this Session's Action
 * records cannot be placed and is excluded. Equal fingerprints alone never join two records.
 *
 * Fresh Plan reporters are NOT decided here and never inherit this reference's window or class: `session-reference-controls` evaluates each
 * reporter on its own (ARS-024 section 9, rules 2 and 5).
 *
 * One snapshot. The reference's direct author marks (which fix the window), the Session's tie evidence and ADR-006's own Action list are read
 * in ONE owner snapshot, in one synchronous block (`Store.ownerRead`; nothing here is `async` and nothing awaits, so no snapshot is held
 * across a yield). A peer lifetime that commits between two of those reads can therefore never put a tie inside a window that its own mark
 * would have closed (ARS-024 V1): every part sees the same commit state. The snapshot is ADR-016's: it is refused with no statement when the
 * connection is in another transaction or cannot say, and an answer is released only after its exact-name end is confirmed. A refusal or a
 * failed end is `read-error`, never a partial answer.
 *
 * Classification loss. When the ledger classification is not admitted, an ACTIVITY tie cannot be told from a restricted one (ADR-006
 * "Independent exclusions"): the Action list is unavailable (`classified`), as `EngineeringHistory.sessionActions` is. A Plan's own ties are
 * different: `plan-save` and `selection` do not read the ledger and stand on their own, so `tiesOf` still answers them, without any activity
 * tie, and says so (`classification: "not-admitted"`): the Plan route shows that Plan with progress withheld and never computes a status.
 */
import type { EngineeringHistory, SessionActionSummary, SessionActionTie, SessionActionsPosition } from "./engineering-history.js"
import { SESSION_ACTIONS_LIMITS } from "./engineering-history.js"
import { compareFingerprints } from "./session-fingerprint.js"
import { directAuthorMarks, tieEvidence, type ActivityRow, type StoredMarkRow, type TieEvidence } from "./session-reference-marks.js"
import type { SessionRegistry } from "./session-registry.js"
import { classifyUnderReference, prepareSession, type Item, type MatchedStart, type SessionSnapshot, type Verdict } from "./session-window.js"
import type { SQL, Store } from "./store.js"

export type TieAttribution = "attributed" | "qualified"
export type ClassifiedTie = Readonly<{ tie: SessionActionTie; attribution: TieAttribution }>
/** The ADR-006 summary with its ties classified. `attribution` is the best of the kept ties: one attributed tie establishes the Action. */
export type ReferenceActionSummary = Omit<SessionActionSummary, "ties"> & Readonly<{ ties: readonly ClassifiedTie[]; attribution: TieAttribution }>
export type ReferenceTiesUnavailable = "unknown-handle" | "no-window" | "untied" | "classified" | "limit" | "defective" | "read-error" | "drift"
export type ReferenceActionList =
  | Readonly<{ status: "available"; reference: "current" | "superseded"; actions: readonly ReferenceActionSummary[]; next_after: SessionActionsPosition | null }>
  | Readonly<{ status: "unavailable"; reason: ReferenceTiesUnavailable }>
export type ReferenceTieAnswer =
  | Readonly<{ status: "available"; reference: "current" | "superseded"; attribution: TieAttribution; ties: readonly ClassifiedTie[]
    /** `not-admitted`: no activity tie was read or can be told from a restricted one, and the Plan's progress is withheld (ADR-006). */
    classification: "admitted" | "not-admitted" }>
  | Readonly<{ status: "unavailable"; reason: ReferenceTiesUnavailable }>

type Class = TieAttribution | "excluded"
const RANK: Readonly<Record<Class, number>> = { excluded: 0, qualified: 1, attributed: 2 }
const better = (a: Class, b: Class): Class => (RANK[a] >= RANK[b] ? a : b)
const classOf = (verdict: Verdict): Class => verdict.verdict
const capped = (c: Class): Class => (c === "attributed" ? "qualified" : c)
const isDirectAuthor = (mark: StoredMarkRow | null): mark is StoredMarkRow => mark !== null && mark.kind === "direct" && mark.role === "author"

/** One Session activity row's class under the reference. `byId` holds this Session's Action-naming rows, to find a finish's start. */
function activityClass(snapshot: SessionSnapshot, row: ActivityRow, byId: ReadonlyMap<string, ActivityRow>): Class {
  let origin = row
  let matchedStart: MatchedStart | undefined
  if (row.startId !== null) {
    const start = byId.get(row.startId)
    if (start === undefined || start.actionId !== row.actionId || start.startId !== null) return "excluded"
    origin = start
    matchedStart = { seq: start.seq, mark: isDirectAuthor(start.author) ? start.author : null }
  }
  // A record's own mark counts only when it is its own direct author mark; a copy on a record that is not a paired finish is no evidence.
  const mark = matchedStart === undefined && !isDirectAuthor(row.author) ? null : row.author
  const verdict = classifyUnderReference(snapshot, { eligible: true, position: { kind: "ledger", seq: row.seq }, mark, ...(matchedStart ? { matchedStart } : {}) })
  const base = classOf(verdict)
  if (base === "excluded" || !isDirectAuthor(origin.author)) return base
  switch (origin.author.basis) {
    case "explicit": return base
    case "implicit": {
      if (origin.selection === null) return capped(base)
      const confirmed = compareFingerprints(origin.author, origin.selection)
      return confirmed === "different" ? "excluded" : confirmed === "equal" ? base : capped(base)
    }
    default: return capped(base) // basis none: the Action was not the author's own act or a checked selection
  }
}

/** A Plan revision or the current selection: placed by the `ledger_hw` of its saving or selecting author mark. No mark: no position (legacy). */
function placedClass(snapshot: SessionSnapshot, mark: StoredMarkRow | null): Class {
  const placed = mark !== null && mark.kind === "direct" && mark.role === "author" && Number.isSafeInteger(mark.ledgerHw) ? mark : null
  const item: Item = placed === null
    ? { eligible: true, position: { kind: "none" }, mark: null }
    : { eligible: true, position: { kind: "hw", hw: placed.ledgerHw as number }, mark: placed }
  return classOf(classifyUnderReference(snapshot, item))
}

/** The classified ties of one Action, from the evidence read for the Session. `kinds` are the ties ADR-006 reports for it. */
function classifyAction(snapshot: SessionSnapshot, evidence: TieEvidence, byId: ReadonlyMap<string, ActivityRow>, actionId: string, kinds: ReadonlySet<SessionActionTie>): ClassifiedTie[] {
  const kept: ClassifiedTie[] = []
  const keep = (tie: SessionActionTie, c: Class) => { if (c !== "excluded") kept.push({ tie, attribution: c }) }
  if (kinds.has("activity")) keep("activity", (evidence.activity.get(actionId) ?? []).reduce<Class>((best, row) => better(best, activityClass(snapshot, row, byId)), "excluded"))
  if (kinds.has("plan-save")) keep("plan-save", (evidence.plans.get(actionId) ?? []).reduce<Class>((best, row) => better(best, placedClass(snapshot, row.mark)), "excluded"))
  if (kinds.has("selection") && evidence.focusAction === actionId) keep("selection", placedClass(snapshot, evidence.focus))
  return kept
}
const bestOf = (ties: readonly ClassifiedTie[]): TieAttribution => (ties.some(t => t.attribution === "attributed") ? "attributed" : "qualified")

export interface SessionReferenceTies {
  /**
   * The Session's classified Action list under `handle`: Actions oldest-created first, those left with no tie dropped, at most `limit` (1 to
   * 50, default 50) per page, `after` being the position the previous page returned. Synchronous: one answer, one Store state.
   */
  list(input: { handle: unknown; after?: SessionActionsPosition; limit?: number }): ReferenceActionList
  /**
   * The classified ties of one Action under `handle`, for the Plan answer's gate. `untied` when nothing survives. Never reads a Plan body. With
   * the ledger classification not admitted the independent `plan-save` and `selection` ties are still answered (no `activity` tie, and
   * `classification: "not-admitted"`); when none survives the answer is `classified`, not `untied`, because an activity tie may exist.
   */
  tiesOf(input: { handle: unknown; actionId: string }): ReferenceTieAnswer
  /**
   * `tiesOf`'s answer for a caller that is already INSIDE its one owned read (ARS-025 section 11.3 step 7.2: the Plan answer's final
   * `bridge.source.decide`), which a second outermost `ownerRead` would refuse (ADR-016). It opens no read of its own and reads the registry as
   * it stands when it is called, so a reporter issuance made earlier in the same read has already closed a generation. Outside a transaction it
   * answers `read-error`: the one snapshot cannot be had, and a partial one is never released.
   */
  tiesWithin(input: { handle: unknown; actionId: string }): ReferenceTieAnswer
}

/** `store` is the Store whose connection is `db` (and `history`'s): its `ownerRead` is the answer's one outermost read (ADR-016). */
export function createSessionReferenceTies(deps: { db: SQL; store: Pick<Store, "ownerRead">; registry: SessionRegistry; history: Pick<EngineeringHistory, "sessionActions"> }): SessionReferenceTies {
  /** The reference's snapshot and this Session's evidence, or why neither can be had. */
  const prepare = (handle: unknown): { id: string; state: "current" | "superseded"; snapshot: SessionSnapshot; evidence: TieEvidence; byId: Map<string, ActivityRow> } | ReferenceTiesUnavailable => {
    if (!deps.registry.live()) return "unknown-handle"
    const reference = deps.registry.resolve(handle)
    if (reference === undefined) return "unknown-handle"
    const marks = directAuthorMarks(deps.db, reference.id)
    if (typeof marks === "string") return marks
    // O2 makes no fresh read, so there is no current fingerprint: only the reference's window and the marks decide.
    const snapshot = prepareSession(reference, null, marks)
    const evidence = tieEvidence(deps.db, reference.id)
    if (typeof evidence === "string") return evidence
    const byId = new Map<string, ActivityRow>()
    for (const rows of evidence.activity.values()) for (const row of rows) byId.set(row.id, row)
    return { id: reference.id, state: reference.state, snapshot, evidence, byId }
  }

  /** The classified ties of one Action, from the caller's snapshot. Throws only for a read failure. */
  const tiesIn = (input: { handle: unknown; actionId: string }): ReferenceTieAnswer => {
    const ready = prepare(input.handle)
    if (typeof ready === "string") return { status: "unavailable", reason: ready }
    if (!deps.db.prepare("SELECT 1 FROM actions WHERE id=?").get(input.actionId)) return { status: "unavailable", reason: "untied" }
    const kinds = new Set<SessionActionTie>()
    if (ready.evidence.activity.has(input.actionId)) kinds.add("activity")
    if (ready.evidence.plans.has(input.actionId)) kinds.add("plan-save")
    if (ready.evidence.focusAction === input.actionId) kinds.add("selection")
    const ties = classifyAction(ready.snapshot, ready.evidence, ready.byId, input.actionId, kinds)
    if (ties.length > 0) return { status: "available", reference: ready.state, attribution: bestOf(ties), ties, classification: ready.evidence.activityAdmitted ? "admitted" : "not-admitted" }
    return { status: "unavailable", reason: ready.evidence.activityAdmitted ? "untied" : "classified" }
  }

  return {
    list(input) {
      const limit = input.limit ?? SESSION_ACTIONS_LIMITS.page
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > SESSION_ACTIONS_LIMITS.page) throw new RangeError("Action limit")
      try {
        return deps.store.ownerRead((): ReferenceActionList => {
          const ready = prepare(input.handle)
          if (typeof ready === "string") return { status: "unavailable", reason: ready }
          // Without an admitted classification the list is unavailable (`classified`): ADR-006's own `sessionActions` answers it below.
          const collected: ReferenceActionSummary[] = []
          let cursor = input.after
          // One more kept Action than the page needs tells whether a later page exists, so a continuation never leads to an empty page.
          scan: for (;;) {
            const page = deps.history.sessionActions({ session_id: ready.id, ...(cursor ? { after: cursor } : {}) })
            if (page.status !== "available") return { status: "unavailable", reason: page.reason === "drift" || page.reason === "untied" ? "read-error" : page.reason }
            for (const action of page.actions) {
              const ties = classifyAction(ready.snapshot, ready.evidence, ready.byId, action.action_id, new Set(action.ties))
              if (ties.length === 0) continue
              collected.push({ action_id: action.action_id, title: action.title, goal: action.goal, state: action.state, created_at: action.created_at, plan: action.plan, ties, attribution: bestOf(ties) })
              if (collected.length > limit) break scan
            }
            if (page.next_after === null) break
            cursor = page.next_after
          }
          const shown = collected.slice(0, limit)
          const last = shown.at(-1)
          return { status: "available", reference: ready.state, actions: shown, next_after: collected.length > limit && last ? { created_at: last.created_at, action_id: last.action_id } : null }
        })
      } catch { return { status: "unavailable", reason: "read-error" } }
    },

    tiesOf(input) {
      try { return deps.store.ownerRead(() => tiesIn(input)) } catch { return { status: "unavailable", reason: "read-error" } }
    },

    tiesWithin(input) {
      // The caller's owned read is the only snapshot there is; outside one, every statement below would be its own.
      if (deps.db.inTransaction !== true) return { status: "unavailable", reason: "read-error" }
      try { return tiesIn(input) } catch { return { status: "unavailable", reason: "read-error" } }
    },
  }
}
