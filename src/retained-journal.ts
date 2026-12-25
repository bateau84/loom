import { timelineKeys } from "./history-read-model.js"
import { createHash } from "node:crypto"
import { classificationAdmitted, classifiedLedgerSQL, SemanticReaderUnavailable, withOwnerSnapshots } from "./semantic-reader.js"
import { PROCESSING_LIMITS, ProcessingLimitError, uid, type RecordKind } from "./model.js"
import { agentLabel, canonicalTime } from "./record-labels.js"
import { ENTRY_RECORD_ID_BYTES, type SessionIdentity } from "./session-catalog.js"
import type { SQL, Store } from "./store.js"
import { readRequestedSubagent, type RequestedSubagentRead } from "./timeline-subagent-request.js"
import type { SessionPlan, SessionPlanNode, SessionTimelineKind } from "./engineering-history.js"

// The retained Session journal projection (ADR-007).
//
// Owner-only, synchronous and read-only. It reads one Session's own rows in the
// project's Loom Store, up to a read boundary `M` the caller took BEFORE its
// asynchronous admission read, and releases closed facts and one entry's detail.
// It reads no host data, writes nothing and backfills nothing. Admission (that the
// Session is in this site's scope NOW) is the caller's: it is passed in, never
// assumed. A row is a journal fact only by the one rule in `FACT_WHERE`, so the
// list, an entry, a link target and a task link can never disagree about it.
//
// Nothing here is sent as it is. `releasedRetainedFact` and `releasedEntry` are
// the only functions that turn these results into wire objects, and they never
// carry a record ID, ledger position, digest, native identifier or count.

/** A position in recorded order. `consumed` identifies the whole range already read (see `page`). */
export type JournalPosition = Readonly<{ recorded_at: string; seq: number; consumed: string }>
export type JournalUnavailable = "classified" | "limit" | "row" | "revised" | "read-error"
/** The per-kind list keys, in wire order. Text only; never a count, digest or identifier. */
export type JournalFields = Readonly<Record<string, string | boolean | null>>
/**
 * The paired host outcome of a retained `subagent` start (ARS-023 A2): the finish's stored host status when ADR-007's full pairing
 * predicate holds in this snapshot, otherwise null. It says what the host reported for the call, never what the assigned work achieved.
 */
export type Dispatch = Readonly<{ outcome: "completed" | "error" | null }>
export type JournalFact = Readonly<{
  record_id: string; seq: number; sha256: string; kind: SessionTimelineKind; recorded_at: string; agent: string; fields: JournalFields
  /** Tool-call facts only (absent for every other kind): null, or on an exact `subagent` start its paired outcome. */
  dispatch?: Dispatch | null
}>
/** `family`: of the Sessions the caller named, those whose own journal is eligible in the SAME snapshot as `facts`. */
export type JournalPage = { status: "available"; facts: JournalFact[]; next_after: JournalPosition | null; family: string[] }
  | { status: "unavailable"; reason: JournalUnavailable }
/** One row a link may name. It becomes a sealed handle in the owner's release block and is sent as nothing else. */
export type JournalTarget = Readonly<{ session_id: string; record_id: string; seq: number; sha256: string; kind: SessionTimelineKind; recorded_at: string }>
export type EntryWork = Readonly<{ action: string; task: string | null; task_title: string | null; revision: number | null }>
/** `body` holds the per-kind keys in wire order. `start`, `finish` and `question` hold a target or null; `links` an array of targets. */
export type EntryDetail = Readonly<{
  kind: SessionTimelineKind; recorded_at: string; agent: string; work: EntryWork | null; body: Readonly<Record<string, unknown>>
  /** A selected choice, copied verbatim from its question. `body.text` is null; `releasedEntry` shows it only with the question link it was authorized by. */
  copied_text?: string
}>
export type EntryRead = { status: "available"; entry: EntryDetail } | { status: "unavailable"; reason: JournalUnavailable }
/** What the caller learned about the one Session an answer's question belongs to, read before the release block. */
export type QuestionAdmission = Readonly<{ session_id: string; boundary: number; admitted: boolean }>
/** A task's deciding report as the Plan derivation named it: record identity, never time, agent, kind or text. */
export type TaskReport = Readonly<{ record_id: string; session_id: string; kind: "completion" | "reopen" }>
/** The deciding-report roster of a Plan answer: its comparable key, and the distinct Sessions whose admission is to be read for it. */
export type PlanRoster = Readonly<{ key: string; sessions: string[] }>

/** The Action and task a skill-loaded row was recorded under, as the entry route shows them (title and task ID only). */
export type SkillWork = Readonly<{ action: string; task: string | null }>
/**
 * `action_id` and `node_id` are the Action and task the row RECORDED, whether or not that Action can be shown. They key and order the
 * groups, so unscoped work, work under an Action that cannot be shown and two Actions with one title stay apart. `work` is only what
 * may be shown (null when no Action is shown). Neither internal identity is ever sent.
 */
export type SkillGroup = { skill: string; agent: string; work: SkillWork | null; action_id: string | null; node_id: string | null; count: number;
  content_check: { included: number; not_included: number; not_checked: number } }
export type SkillStatisticsMember =
  | { session_id: string; relation: "selected" | "child"; counted: true; tool_calls_recorded: number; skill_tool_calls: { completed: number; error: number };
      /** Null only when the Session has no tool-finished and no skill-loaded fact: never counted is not zero loads. */
      skill_loads: number | null; groups: SkillGroup[] }
  | { session_id: string; relation: "child"; counted: false }
export type SkillStatisticsRead = { status: "available"; members: SkillStatisticsMember[] } | { status: "unavailable"; reason: JournalUnavailable }

/**
 * What ADR-007's pairing predicate and ARS-023 B1 decide from, on every `tool-started` and `tool-finished` fact of any tool. A field is
 * null unless it is stored as text. `startId` is a finish's `start_id` only when its attribution is `captured-at-start`; `captureGap` is a
 * start's own flag. It carries no body, digest of a result or mark.
 */
export type TimelineCall = Readonly<{
  phase: "started" | "finished"; tool: string; status: string | null
  messageId: string | null; callId: string | null; correlationKey: string | null; observerEpoch: string | null; inputDigest: string | null
  startId: string | null; captureGap: boolean
}>
/** One fact of a Session as the Timeline projection reads it (ARS-025 section 3): its place and its call evidence, never its text. */
export type TimelineRow = Readonly<{
  seq: number; id: string; kind: SessionTimelineKind; recorded_at: string; agent: string; bytes: number; call: TimelineCall | null
  /** Private metadata for an exact, newly captured subagent start; never read from ordinary observation JSON. */
  requestedSubagent?: string
  /** Private receipt evidence for the retained Timeline owner; never part of a Timeline occurrence. */
  skillReceipt?: Readonly<{ skillId: string | null; messageId: string | null; callId: string | null; actionId: string | null; nodeId: string | null; workScope: unknown }>
  /** Recorded Action, node and work-scope evidence for exact skill receipt matching. */
  skillCallContext?: Readonly<{ actionId: string | null; nodeId: string | null; workScope: unknown }>
}>
export type TimelineRowsRead = { status: "available"; rows: TimelineRow[] } | { status: "unavailable"; reason: JournalUnavailable }
export type TimelineFactsRead = { status: "available"; facts: Map<number, JournalFact> } | { status: "unavailable"; reason: JournalUnavailable }
export type TimelineAssociationVersionsRead =
  | { status: "available"; versions: Map<number, Readonly<{ record_id: string; seq: number; sha256: string }>> }
  | { status: "unavailable"; reason: JournalUnavailable }

/** Task positions with a `last_report` beyond which no task link is offered (ADR-007 section 4). */
export const TASK_LINK_POSITIONS = 50

const JOURNAL_RECORD_KINDS = ["observation", "claim", "result", "concern", "assessment", "qa", "completion", "reopen", "question", "answer"] as const
const KINDS_SQL = JOURNAL_RECORD_KINDS.map(kind => `'${kind}'`).join(",")
const text = (path: string) => `json_type(data,'$.data.${path}')='text'`
const canonicalJSON = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(",")}]`
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJSON((value as Record<string, unknown>)[key])}`).join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}
const workScopeEvidence = (raw: unknown): Readonly<{ sha256: string }> | undefined => {
  if (raw == null) return undefined
  return { sha256: createHash("sha256").update(canonicalJSON(JSON.parse(String(raw))), "utf8").digest("hex") }
}
// Every field a list fact or an entry reads is checked here, so an entry that is listed can always be opened and a malformed row is
// simply not a fact. (`IS NULL` / `IS NOT`: a missing path is NULL, and a NULL comparison would otherwise pass a violation.)
// (`json_array_length` is a scalar over the row's cached parse; `json_each` parses again. The Store writes `[]` almost always, so that is checked first.)
const textArray = (path: string) => `(json_type(data,'$.data.${path}') IS NULL OR (json_type(data,'$.data.${path}')='array'
  AND (json_array_length(data,'$.data.${path}')=0 OR NOT EXISTS (SELECT 1 FROM json_each(data,'$.data.${path}') WHERE type<>'text'))))`
const evidenceIDs = `(json_type(data,'$.data.evidence_ids') IS NULL OR (json_type(data,'$.data.evidence_ids')='array' AND json_array_length(data,'$.data.evidence_ids')<=100
  AND (json_array_length(data,'$.data.evidence_ids')=0 OR NOT EXISTS (SELECT 1 FROM json_each(data,'$.data.evidence_ids') WHERE type<>'text'))))`
const choicesShape = `(json_type(data,'$.data.choices') IS NULL OR (json_type(data,'$.data.choices')='array' AND NOT EXISTS (SELECT 1 FROM json_each(data,'$.data.choices') AS c
  WHERE c.type<>'object' OR json_type(c.value,'$.id') IS NOT 'text' OR json_type(c.value,'$.answer') IS NOT 'text')))`
const recipientShape = `(json_type(data,'$.data.recipient') IS NOT 'object' OR json_extract(data,'$.data.recipient.kind') IN ('agent','role','dispatcher','user'))`
/**
 * The row decodes the same way everywhere. SQLite resolves a repeated object member to its FIRST occurrence and JSON.parse to its LAST, so a
 * document with one is read two ways: SQL would select it by one identity or shape and the decoder would then see another. The Store writes
 * canonical JSON and never repeats a member, so such a row is not a fact. This is required wherever SQL judges a member and JS then reads
 * it: the record's own members and `data` for every row, and for a question also what lies inside `choices` and `recipient`, whose shape
 * SQL checks. (What JS alone reads, such as a work scope, has no second reader to disagree with.)
 */
const repeatedAt = (path: string) => `EXISTS (SELECT 1 FROM json_each(data${path}) GROUP BY key HAVING count(*)>1)`
const uniqueMembers = `NOT ${repeatedAt("")} AND NOT ${repeatedAt(",'$.data'")}`
const uniqueQuestionMembers = `NOT EXISTS (SELECT 1 FROM json_tree(data,'$.data.choices') WHERE parent IS NOT NULL AND typeof(key)='text' GROUP BY parent, key HAVING count(*)>1)
  AND NOT EXISTS (SELECT 1 FROM json_each(data,'$.data.recipient') GROUP BY key HAVING count(*)>1)`
/**
 * The Store's one recorded-time form: UTC with milliseconds, a real instant. The same rule as `journalTime` below, on the SQL side.
 * The round trip through `strftime` is not enough by itself: SQLite 3.53.2 (Bun 1.4.2) accepts hour 24 and prints it back unnormalized,
 * so `T24:00:00.000Z` would pass here and then fail `journalTime`, which makes the whole journal unavailable. Once the text has round-tripped it is
 * exactly `YYYY-MM-DDTHH:MM:SS.mmmZ`, so the hour is characters 12 and 13 and must be below 24, as `Date` demands.
 */
const recordedAt = `json_extract(data,'$.created_at')`
const canonicalSQL = `strftime('%Y-%m-%dT%H:%M:%fZ', ${recordedAt})=${recordedAt} AND substr(${recordedAt},12,2)<'24'`
/**
 * The ONE rule for "a journal fact" (ADR-007 "Whose rows"), shared by the bound, the list, an entry, every typed link target, the pairing
 * counts and a task link. `extra` narrows it further and runs inside the same guard. Everything JSON-shaped sits inside a CASE that is
 * only entered for valid JSON: SQLite does not promise to evaluate separate AND terms in order, and a malformed stored row must not
 * raise. A classified row fails here, in SQL, so its body never crosses the driver.
 */
export const factRule = (extra = "1") => `kind IN (${KINDS_SQL})
  AND typeof(data)='text' AND octet_length(data)<=${PROCESSING_LIMITS.recordChars * 3} AND octet_length(id)<=${ENTRY_RECORD_ID_BYTES}
  AND NOT ${classifiedLedgerSQL("ledger")}
  AND CASE WHEN json_valid(data) THEN (
    ${uniqueMembers}
    AND json_type(data,'$.id')='text' AND json_extract(data,'$.id')=id
    AND json_type(data,'$.session_id')='text' AND json_extract(data,'$.session_id')=session_id
    AND json_type(data,'$.kind')='text' AND json_extract(data,'$.kind')=kind
    AND json_type(data,'$.agent')='text' AND json_extract(data,'$.agent')<>'system'
    AND json_type(data,'$.created_at')='text' AND ${canonicalSQL}
    AND CASE
      WHEN kind='observation' THEN CASE json_extract(data,'$.data.phase')
        WHEN 'started' THEN ${text("tool")}
        WHEN 'finished' THEN ${text("tool")} AND json_extract(data,'$.data.status') IN ('completed','error')
        WHEN 'skill-load-result' THEN ${text("skill_id")}
        WHEN 'companion-load-result' THEN ${text("skill_id")} AND json_extract(data,'$.data.lens') IN ('assessment','qa')
        ELSE 0 END
      WHEN kind IN ('claim','result','concern') THEN ${text("statement")} AND ${textArray("artifact_refs")} AND ${evidenceIDs}
      WHEN kind IN ('assessment','qa') THEN ${text("statement")} AND json_extract(data,'$.data.verdict') IN ('pass','fail','inconclusive')
        AND ${textArray("artifact_refs")} AND ${evidenceIDs}
      WHEN kind='completion' THEN ${text("statement")} AND ${textArray("artifact_refs")}
      WHEN kind='reopen' THEN ${text("statement")}
      WHEN kind='question' THEN ${text("question")} AND ${textArray("context_attachments")} AND ${choicesShape} AND ${recipientShape} AND ${uniqueQuestionMembers}
      WHEN kind='answer' THEN ${text("answer")} AND ${textArray("context_attachments")}
      ELSE 0 END
    AND (${extra})) ELSE 0 END`
/** A fact of Session ?1 at or before boundary ?2. */
const factWhere = (extra = "1") => `session_id=? AND seq<=? AND ${factRule(extra)}`
/** The recorded-time rule the SQL applies (`canonicalSQL`), for the JS that reads the same values back: four-digit years only. */
const journalTime = (value: unknown): value is string => canonicalTime(value) && /^[0-9]{4}-/.test(value)

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value)
const hash = (stored: string) => createHash("sha256").update(stored, "utf8").digest("hex")

class JournalGap extends Error {
  constructor(readonly reason: JournalUnavailable) { super(`Session journal unavailable: ${reason}`) }
}
const failure = (error: unknown): { status: "unavailable"; reason: JournalUnavailable } => ({ status: "unavailable",
  reason: error instanceof JournalGap ? error.reason : error instanceof SemanticReaderUnavailable ? "classified"
    : error instanceof ProcessingLimitError ? "limit" : "read-error" })

export function factKind(kind: RecordKind, phase: unknown, status: unknown): SessionTimelineKind {
  if (kind === "observation") {
    if (phase === "started") return "tool-started"
    if (phase === "finished" && (status === "completed" || status === "error")) return "tool-finished"
    if (phase === "skill-load-result") return "skill-loaded"
    if (phase === "companion-load-result") return "review-lens-loaded"
    throw new JournalGap("row")
  }
  switch (kind) {
    case "claim": case "result": case "concern": case "assessment": case "qa": case "question": case "answer": return kind
    case "completion": return "completion-reported"
    case "reopen": return "reopened"
    default: throw new JournalGap("row")
  }
}

const EXCERPT_CODE_POINTS = 200
/** The first 200 Unicode code points, and whether the text was cut. */
export function excerptOf(value: string): { excerpt: string; truncated: boolean } {
  let count = 0, end = 0
  for (const point of value) {
    if (count === EXCERPT_CODE_POINTS) return { excerpt: value.slice(0, end), truncated: true }
    count++; end += point.length
  }
  return { excerpt: value, truncated: false }
}
/** An answer that carries a copied choice, or a "cannot select": its list entry never carries text, so the list cannot depend on its question. */
const choiceAnswer = (data: Record<string, unknown>) => typeof data.choice_id === "string" || data.status !== undefined

export function listFields(kind: SessionTimelineKind, data: Record<string, unknown>): JournalFields {
  switch (kind) {
    case "tool-started": return { tool: data.tool as string }
    case "tool-finished": return { tool: data.tool as string, status: data.status as string }
    case "skill-loaded": return { skill: data.skill_id as string }
    case "review-lens-loaded": return { lens: data.lens as string, skill: data.skill_id as string }
    case "assessment": case "qa": return { verdict: data.verdict as string, ...excerptOf(data.statement as string) }
    case "question": return excerptOf(data.question as string)
    case "answer": return choiceAnswer(data) ? { excerpt: null, truncated: false } : excerptOf(data.answer as string)
    default: return excerptOf(data.statement as string)
  }
}

type Meta = { seq: number; id: string; kind: SessionTimelineKind; recorded_at: string; agent: string; bytes: number; tied: boolean; dispatch?: Dispatch | null }
/** What `scan` reads of one fact row: its own metadata, and (tool calls only) the evidence the pairing predicate decides from. */
type ScanRow = { seq: number; id: string; kind: RecordKind; bytes: number; created_at: unknown; agent: string; phase: unknown; status: unknown
  subagent: unknown; sig: unknown; gap: unknown; ckey: unknown; sid: unknown }
type Pairing = { meta: Meta; row: ScanRow }
/** A fact row read whole (one lookup by identity). The caller has the same rule's guarantees. */
type Row = { seq: number; id: string; row_kind: RecordKind; kind: SessionTimelineKind; recorded_at: string; agent: string;
  action_id: string | null; node_id: string | null; sha256: string; record: Record<string, unknown>; data: Record<string, unknown> }

const UNMATCHED_CODES = new Set(["capture-gap", "ambiguous-host-call", "missing-start", "already-finished-host-call", "observer-restarted", "actor-mismatch", "input-mismatch"])
const PAIRED_FIELDS = ["correlation_key", "observer_epoch", "input_digest", "tool", "message_id", "call_id"] as const

/**
 * B1 for one Session, as the family walk needs it (ADR-013 rule 7): a decision, never a boolean. "refused" is the journal's row bound
 * (more facts than `limits.rows`); every other reason, and every error, is a failed read and is thrown, so a Store that cannot decide is
 * never read as a Session that is not eligible.
 */
export type JournalDecision = "eligible" | "refused"
/** What ADR-007's pairing decides from, on a tool-call fact (see `scan`). A field is null unless it is stored as text. */
export type StatisticCall = Readonly<{
  phase: "started" | "finished"; tool: string; status: string | null
  messageId: string | null; callId: string | null; correlationKey: string | null; observerEpoch: string | null; inputDigest: string | null
  startId: string | null; captureGap: boolean
}>
/**
 * One fact as the consolidated tally reads it (ARS-025 section 7): its place, the fields the tally keys on and the call evidence pairing needs. Never
 * its text. `action_id` and `node_id` are what the row RECORDED (skill loads only); `action_title` is the Action's current title, null when it may
 * not be shown. They are private to the owner: the tally keys groups with them and then drops them.
 */
export type StatisticRow = Readonly<{
  seq: number; id: string; kind: SessionTimelineKind; agent: string
  tool: string | null; status: "completed" | "error" | null
  skill: string | null; action_id: string | null; node_id: string | null; action_title: string | null; registered_content_present: boolean | null
  call: StatisticCall | null
}>

export class RetainedJournal {
  constructor(private store: Store, private db: SQL, private limits: { rows: number; page: number }) {}

  /** Exact optional name for one selected start, read by the Timeline owner in its existing final Store snapshot. */
  requestedSubagent(input: { session: string; boundary: number; startSeq: number; startId: string }): RequestedSubagentRead {
    return readRequestedSubagent(this.db, input)
  }

  /** The Store's largest ledger sequence. A plain read: nothing is held or released. */
  ledgerBoundary(): number {
    const row = this.db.prepare("SELECT COALESCE(MAX(seq),0) AS seq FROM ledger").get() as { seq: unknown }
    if (!integer(row.seq)) throw new Error("Ledger boundary unavailable")
    return row.seq
  }

  /** Classification admitted and the journal within its row bound: the whole of "an eligible journal". */
  eligible(session: string, boundary: number): boolean {
    try { return withOwnerSnapshots([this.db], () => { this.requireEligible(uid(session, "session_id"), boundary); return true }) } catch { return false }
  }

  /**
   * The bound counts FACTS, by the one rule above: a classified, `system`, unreadable or non-step row never counts, so one of them at
   * the cap cannot change what is shown. The cheap count of candidate kinds settles every journal that cannot be over the bound; only a
   * larger one pays for the exact count, which stops one past the bound.
   */
  private requireEligible(session: string, boundary: number) {
    if (!integer(boundary)) throw new Error("Invalid journal boundary")
    // Without an admitted classification a clean row cannot be told from a restricted one. No whole-ledger revalidation runs here.
    if (!classificationAdmitted(this.db)) throw new JournalGap("classified")
    const candidates = this.db.prepare(`SELECT count(*) AS n FROM ledger WHERE session_id=? AND seq<=? AND kind IN (${KINDS_SQL})`).get(session, boundary) as { n: unknown }
    if (!integer(candidates.n)) throw new JournalGap("read-error")
    if (candidates.n <= this.limits.rows) return
    const facts = this.db.prepare(`SELECT count(*) AS n FROM (SELECT 1 FROM ledger WHERE ${factWhere()} LIMIT ${this.limits.rows + 1})`).get(session, boundary) as { n: unknown }
    if (!integer(facts.n)) throw new JournalGap("read-error")
    if (facts.n > this.limits.rows) throw new ProcessingLimitError("Session journal exceeds its row bound")
  }

  /**
   * One ordered page of the Session's retained facts, oldest recorded time first, then `seq` (a stable place inside a tie,
   * not an order claim). A page never ends inside a tie group unless the group alone is longer than a page. A
   * continuation is honoured only while the range it already read is unchanged, tie qualifications included.
   */
  page(input: { session_id: string; boundary: number; after?: JournalPosition; limit?: number; family?: readonly string[] }): JournalPage {
    const session = uid(input.session_id, "session_id"), after = input.after, limit = input.limit ?? this.limits.page
    if (after !== undefined && (!object(after) || !journalTime(after.recorded_at) || !integer(after.seq) || !sha(after.consumed))) throw new Error("Invalid journal position")
    if (!integer(limit) || limit < 1 || limit > this.limits.page) throw new Error(`Journal limit must be 1-${this.limits.page}`)
    try {
      return withOwnerSnapshots([this.db], () => {
        this.requireEligible(session, input.boundary)
        const ordered = this.scan(session, input.boundary)
        // A start's paired outcome is part of what a page already showed: a finish that pairs or stops pairing with a consumed start revises it.
        const consumedBy = (count: number) => hash(JSON.stringify(ordered.slice(0, count).map(meta =>
          [meta.seq, meta.recorded_at, meta.tied, meta.id, meta.kind, meta.agent, meta.bytes, meta.dispatch?.outcome ?? null])))
        let start = 0
        if (after !== undefined) {
          const index = ordered.findIndex(meta => meta.recorded_at > after.recorded_at || (meta.recorded_at === after.recorded_at && meta.seq > after.seq))
          start = index < 0 ? ordered.length : index
          if (consumedBy(start) !== after.consumed) throw new JournalGap("revised")
        }
        let end = Math.min(start + limit, ordered.length)
        if (end < ordered.length && ordered[end - 1]!.recorded_at === ordered[end]!.recorded_at) {
          let earlier = end
          while (earlier > start && ordered[earlier - 1]!.recorded_at === ordered[end]!.recorded_at) earlier--
          if (earlier > start) end = earlier
        }
        const window = ordered.slice(start, end), last = window.at(-1)
        const bodies = this.bodies(session, input.boundary, window)
        // A link target's eligibility is read HERE, in the snapshot that produced these facts: another connection may commit between
        // two snapshots, and an answer that links a Session must have seen its journal exactly as it saw this one.
        const family = [...new Set(input.family ?? [])].filter(id => { try { this.requireEligible(uid(id, "session_id"), input.boundary); return true } catch { return false } })
        return { status: "available", facts: window.map(meta => bodies.get(meta.seq)!), family,
          next_after: end < ordered.length && last ? { recorded_at: last.recorded_at, seq: last.seq, consumed: consumedBy(end) } : null }
      })
    } catch (error) { return failure(error) }
  }

  /**
   * Every fact of the Session at or before `boundary` in `seq` order, with the call evidence a Timeline decides pairing and recipients from
   * (ARS-025 section 3). The ONE fact rule selects them, so a classified, `system`, unreadable or malformed row is not here and can neither
   * make a key unique nor non-unique (ARS-023 B1, "Hidden rows never decide": examples Y3 and Y4). It is a plain read: the caller holds the
   * owner snapshot (`withOwnerSnapshots`) that also reads the marks and the facts' bodies, so the three agree.
   */
  timelineRows(session: string, boundary: number): TimelineRowsRead {
    try {
      return withOwnerSnapshots([this.db], () => {
        const id = uid(session, "session_id")
        this.requireEligible(id, boundary)
        const phase = "json_extract(data,'$.data.phase')", isTool = `kind='observation' AND ${phase} IN ('started','finished')`
        const isReceipt = `kind='observation' AND ${phase}='skill-load-result'`
        const field = (name: string) => `CASE WHEN ${isTool} AND json_type(data,'$.data.${name}')='text' THEN json_extract(data,'$.data.${name}') END`
        const receiptField = (name: string) => `CASE WHEN ${isReceipt} AND json_type(data,'$.data.${name}')='text' THEN json_extract(data,'$.data.${name}') END`
        const rows = this.db.prepare(`SELECT seq,id,kind,octet_length(data) AS bytes,json_extract(data,'$.created_at') AS created_at,data -> '$.agent' AS agent,
          action_id,json_extract(data,'$.node_id') AS node_id,
          CASE WHEN kind='observation' THEN ${phase} END AS phase, CASE WHEN kind='observation' THEN json_extract(data,'$.data.status') END AS status,
          ${field("tool")} AS tool, ${field("message_id")} AS message_id, ${field("call_id")} AS call_id, ${field("correlation_key")} AS correlation_key,
          ${field("observer_epoch")} AS observer_epoch, ${field("input_digest")} AS input_digest,
          ${receiptField("skill_id")} AS skill_id,${receiptField("message_id")} AS receipt_message_id,${receiptField("call_id")} AS receipt_call_id,
          CASE WHEN ${isReceipt} THEN data -> '$.data.work_scope' END AS receipt_work_scope,
          data -> '$.data.work_scope' AS work_scope,
          CASE WHEN kind='observation' AND ${phase}='finished' AND json_extract(data,'$.data.attribution')='captured-at-start' AND json_type(data,'$.data.start_id')='text'
            THEN json_extract(data,'$.data.start_id') END AS start_id,
          CASE WHEN kind='observation' AND ${phase}='started' THEN coalesce(json_type(data,'$.data.capture_gap')='true',0) END AS gap
          FROM ledger WHERE ${factWhere()} ORDER BY seq`).all(id, boundary) as
          { seq: number; id: string; kind: RecordKind; bytes: number; created_at: unknown; agent: string; action_id: unknown; node_id: unknown; phase: unknown; status: unknown; tool: unknown;
            skill_id: unknown; receipt_message_id: unknown; receipt_call_id: unknown; receipt_work_scope: unknown; work_scope: unknown;
            message_id: unknown; call_id: unknown; correlation_key: unknown; observer_epoch: unknown; input_digest: unknown; start_id: unknown; gap: unknown }[]
        const text = (value: unknown) => typeof value === "string" ? value : null
        return { status: "available" as const, rows: rows.map((row): TimelineRow => {
          // The rule already holds in SQL; a disagreement here is a failure, never a silent drop (as in `scan`).
          const stored: unknown = JSON.parse(row.agent)
          if (!journalTime(row.created_at) || !integer(row.seq) || !integer(row.bytes) || typeof stored !== "string" || stored === "system") throw new JournalGap("row")
          const kind = factKind(row.kind, row.phase, row.status)
          const tool = kind === "tool-started" || kind === "tool-finished"
          if (tool && typeof row.tool !== "string") throw new JournalGap("row")
          let requestedSubagent: string | undefined
          if (kind === "tool-started" && row.tool === "subagent") {
            const request = this.requestedSubagent({ session: id, boundary, startSeq: row.seq, startId: row.id })
            if (request.status === "unavailable") throw new JournalGap("read-error")
            if (request.status === "value") requestedSubagent = request.requested_subagent
          }
          return { seq: row.seq, id: row.id, kind, recorded_at: row.created_at, agent: stored, bytes: row.bytes,
            ...(requestedSubagent === undefined ? {} : { requestedSubagent }),
            ...(kind === "skill-loaded" ? { skillReceipt: {
              skillId: text(row.skill_id),
              messageId: text(row.receipt_message_id),
              callId: text(row.receipt_call_id),
              actionId: text(row.action_id), nodeId: text(row.node_id),
              workScope: workScopeEvidence(row.receipt_work_scope),
            } } : {}),
            ...(tool ? { skillCallContext: {
              actionId: text(row.action_id), nodeId: text(row.node_id),
              workScope: workScopeEvidence(row.work_scope),
            } } : {}),
            call: !tool ? null : { phase: kind === "tool-started" ? "started" : "finished", tool: row.tool as string, status: kind === "tool-finished" ? text(row.status) : null,
              messageId: text(row.message_id), callId: text(row.call_id), correlationKey: text(row.correlation_key), observerEpoch: text(row.observer_epoch),
              inputDigest: text(row.input_digest), startId: text(row.start_id), captureGap: row.gap === 1 } }
        }) }
      })
    } catch (error) { return failure(error) }
  }

  /**
   * The list facts (kind, time, agent and per-kind keys, never a `dispatch`) of the named rows of `timelineRows`, read by the same rule at the
   * same boundary. Each row must still be the same row (identity and stored length); a disagreement inside one snapshot is a failure.
   */
  timelineFacts(session: string, boundary: number, rows: readonly TimelineRow[]): TimelineFactsRead {
    try {
      return withOwnerSnapshots([this.db], () => {
        const id = uid(session, "session_id"), facts = new Map<number, JournalFact>()
        const metadata = rows.map(row => ({ seq: row.seq, id: row.id, kind: row.kind, recorded_at: row.recorded_at, agent: row.agent, bytes: row.bytes, tied: false }))
        // Association versions can cover the full journal ceiling. Keep each body batch bounded; only the projected fields and digest survive it.
        for (let offset = 0; offset < metadata.length; offset += this.limits.page) {
          for (const [seq, fact] of this.bodies(id, boundary, metadata.slice(offset, offset + this.limits.page))) facts.set(seq, fact)
        }
        return { status: "available" as const, facts }
      })
    } catch (error) { return failure(error) }
  }

  /**
   * Exact versions needed by off-page association and entry sealing. Hash each
   * bounded row batch's encoded bytes, but do not JSON-parse or retain list/detail
   * fields; complete JournalFacts are hydrated only for the current page.
   */
  timelineAssociationVersions(session: string, boundary: number, rows: readonly TimelineRow[]): TimelineAssociationVersionsRead {
    try {
      return withOwnerSnapshots([this.db], () => {
        const id = uid(session, "session_id")
        this.requireEligible(id, boundary)
        const versions = new Map<number, Readonly<{ record_id: string; seq: number; sha256: string }>>()
        for (let offset = 0; offset < rows.length; offset += this.limits.page) {
          const batch = rows.slice(offset, offset + this.limits.page)
          const statement = this.db.prepare(`SELECT seq,id,data,octet_length(data) AS bytes FROM ledger
            WHERE ${factWhere("seq IN (SELECT value FROM json_each(?))")} ORDER BY seq`)
          const metadata = new Map<number, Readonly<{ id: string; sha256: string; bytes: number }>>()
          if (statement.forEachRow === undefined) throw new JournalGap("read-error")
          const visit = statement.forEachRow
          visit([id, boundary, JSON.stringify(batch.map(row => row.seq))], raw => {
            if (!object(raw) || !integer(raw.seq) || typeof raw.id !== "string" || typeof raw.data !== "string" || !integer(raw.bytes))
              throw new JournalGap("row")
            metadata.set(raw.seq, { id: raw.id, sha256: hash(raw.data), bytes: raw.bytes })
          })
          for (const meta of batch) {
            const row = metadata.get(meta.seq)
            if (!row || row.id !== meta.id || row.bytes !== meta.bytes || !sha(row.sha256)) throw new JournalGap("row")
            versions.set(meta.seq, { record_id: row.id, seq: meta.seq, sha256: row.sha256 })
          }
        }
        return { status: "available" as const, versions }
      })
    } catch (error) { return failure(error) }
  }

  /**
   * Recorded tool and skill-load counts (ARS-020) for the selected Session and its candidate direct child Sessions, all at or before
   * `boundary` and in ONE snapshot. `members` is the selected Session first, then the children in the order the caller named them.
   *
   * Every count is a count of facts by the one rule above, so a classified, `system`, unreadable or malformed row is in no count and
   * cannot be told from an absent one. The selected Session must be eligible, or nothing is answered. A child whose own journal is
   * not eligible is left out with no trace. The remaining children share one budget of `limits.rows` counted facts (tool-finished and
   * skill-loaded); the first child that would exceed it, and every later one, is returned as not counted. The budget is decided from
   * visible facts only, so a hidden row can change nothing.
   *
   * `issue` gives a child its handle. It is called synchronously, for a child only AFTER the selected Session and that child have been
   * found eligible in this snapshot, and before the child is counted: a child that is omitted is never offered, so it spends no handle
   * slot or label number, and a child `issue` cannot serve is left out and spends no budget.
   */
  skillStatistics(input: { members: readonly string[]; boundary: number; issue: (session: string) => boolean }): SkillStatisticsRead {
    try {
      return withOwnerSnapshots([this.db], () => {
        const ids = input.members.map(id => uid(id, "session_id"))
        if (ids.length === 0) throw new Error("A statistics read needs the selected Session")
        this.requireEligible(ids[0]!, input.boundary)
        const titles = new Map<string, string | null>()
        const members: SkillStatisticsMember[] = []
        let used = 0, exhausted = false
        for (const [index, session] of ids.entries()) {
          const relation = index === 0 ? "selected" : "child"
          if (index > 0) {
            try { this.requireEligible(session, input.boundary) } catch { continue }
            if (!input.issue(session)) continue
          }
          const tally = exhausted ? undefined : this.tally(session, input.boundary)
          if (index > 0 && (!tally || used + tally.counted > this.limits.rows)) { exhausted = true; members.push({ session_id: session, relation: "child", counted: false }); continue }
          used += tally!.counted
          members.push({ session_id: session, relation, counted: true, tool_calls_recorded: tally!.tools, skill_tool_calls: tally!.skillCalls,
            skill_loads: tally!.tools === 0 && tally!.loads === 0 ? null : tally!.loads, groups: tally!.loads === 0 ? [] : this.skillGroups(session, input.boundary, titles) })
        }
        return { status: "available", members }
      })
    } catch (error) { return failure(error) }
  }

  /** The counts of one Session's tool-finished and skill-loaded facts. Call inside the caller's snapshot. */
  private tally(session: string, boundary: number) {
    const rows = this.db.prepare(`SELECT json_extract(data,'$.data.phase') AS phase, json_extract(data,'$.data.status') AS status,
      coalesce(json_extract(data,'$.data.tool')='skill',0) AS skill, count(*) AS n FROM ledger
      WHERE ${factWhere("kind='observation' AND json_extract(data,'$.data.phase') IN ('finished','skill-load-result')")} GROUP BY 1,2,3`)
      .all(session, boundary) as { phase: unknown; status: unknown; skill: unknown; n: unknown }[]
    const tally = { tools: 0, loads: 0, skillCalls: { completed: 0, error: 0 }, counted: 0 }
    for (const row of rows) {
      if (!integer(row.n)) throw new JournalGap("row")
      if (row.phase === "skill-load-result") tally.loads += row.n
      else if (row.phase === "finished" && (row.status === "completed" || row.status === "error")) {
        tally.tools += row.n
        if (row.skill === 1) tally.skillCalls[row.status] += row.n
      } else throw new JournalGap("row")
      tally.counted += row.n
    }
    return tally
  }

  /**
   * One Session's skill-loaded facts grouped by skill, shown agent label and the work recorded on the row. Work is the entry route's
   * own derivation (Action title and task ID); a row whose Action is not shown has no shown work but keeps its recorded identity in the key. The order is
   * fixed here so the same facts always give the same bytes. Call inside the caller's snapshot.
   */
  private skillGroups(session: string, boundary: number, titles: Map<string, string | null>): SkillGroup[] {
    const rows = this.db.prepare(`SELECT json_extract(data,'$.data.skill_id') AS skill, json_extract(data,'$.agent') AS agent, action_id,
      CASE WHEN json_type(data,'$.node_id')='text' THEN json_extract(data,'$.node_id') END AS node,
      coalesce(json_type(data,'$.data.registered_content_present'),'') AS present, count(*) AS n FROM ledger
      WHERE ${factWhere("kind='observation' AND json_extract(data,'$.data.phase')='skill-load-result'")} GROUP BY 1,2,3,4,5`)
      .all(session, boundary) as { skill: unknown; agent: unknown; action_id: unknown; node: unknown; present: unknown; n: unknown }[]
    const groups = new Map<string, SkillGroup>()
    for (const row of rows) {
      if (typeof row.skill !== "string" || typeof row.agent !== "string" || !integer(row.n) || typeof row.present !== "string"
        || (row.action_id !== null && typeof row.action_id !== "string") || (row.node !== null && typeof row.node !== "string")) throw new JournalGap("row")
      const actionID = row.action_id as string | null, node = row.node as string | null
      if (actionID !== null && !titles.has(actionID)) titles.set(actionID, this.actionTitle(actionID))
      const title = actionID === null ? null : titles.get(actionID) ?? null
      const agent = agentLabel(row.agent)
      // The key is what was recorded, not what can be shown: an Action that cannot be shown still keeps its own groups.
      const key = JSON.stringify([row.skill, agent, actionID, node])
      const group = groups.get(key) ?? { skill: row.skill, agent, work: title === null ? null : { action: title, task: node }, action_id: actionID, node_id: node, count: 0,
        content_check: { included: 0, not_included: 0, not_checked: 0 } }
      group.count += row.n
      group.content_check[row.present === "true" ? "included" : row.present === "false" ? "not_included" : "not_checked"] += row.n
      groups.set(key, group)
    }
    const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
    const nullFirst = (a: string | null, b: string | null) => a === null || b === null ? (a === null ? 0 : 1) - (b === null ? 0 : 1) : order(a, b)
    return [...groups.values()].sort((a, b) => order(a.skill, b.skill) || order(a.agent, b.agent) || (a.work === null ? 1 : 0) - (b.work === null ? 1 : 0)
      || (a.work && b.work ? order(a.work.action, b.work.action) : 0) || nullFirst(a.action_id, b.action_id) || nullFirst(a.node_id, b.node_id))
  }

  /**
   * B1 for the family walk (ADR-013 rule 7), in the caller's snapshot: "eligible", "refused" (the row bound) or a throw. The boolean `eligible`
   * cannot serve, because it answers false for a Store that could not decide. Not being admitted by the host is the caller's decision, not this one.
   */
  decide(session: string, boundary: number): JournalDecision {
    const id = uid(session, "session_id")
    return withOwnerSnapshots([this.db], () => {
      try { this.requireEligible(id, boundary); return "eligible" as const } catch (error) {
        if (error instanceof ProcessingLimitError) return "refused" as const
        throw error
      }
    })
  }

  /**
   * Up to `limit` facts of one Session after ledger position `after`, in `seq` order, at or before `boundary`: the facts the consolidated tally reads
   * (ADR-013 rule 7 "Tally"), one pass of the ONE fact rule. A page of a statistics read, so the caller never holds more than it asked for. It does
   * not decide eligibility: the caller decided it ("eligible" from `decide`) in the same snapshot and passes the boundary of that snapshot. A row the
   * rule selects that does not decode is a failure, never a silent drop. `titles` is the answer's Action-title cache, so one Action has one title.
   */
  statisticRows(session: string, boundary: number, input: { after: number; limit: number }, titles: Map<string, string | null>): StatisticRow[] {
    if (!integer(input.after) || !integer(input.limit) || input.limit < 1) throw new Error("Invalid statistics page")
    return this.readStatisticRows(uid(session, "session_id"), boundary, "seq>?", [input.after], input.limit, titles)
  }

  /** The `tool-started` facts of the Session with these record IDs, by the same rule and boundary: the starts a finish may be matched to. */
  statisticStarts(session: string, boundary: number, ids: readonly string[], titles: Map<string, string | null>): StatisticRow[] {
    if (ids.length === 0) return []
    return this.readStatisticRows(uid(session, "session_id"), boundary,
      "kind='observation' AND json_extract(data,'$.data.phase')='started' AND id IN (SELECT value FROM json_each(?))", [JSON.stringify(ids)], ids.length, titles)
  }

  private readStatisticRows(session: string, boundary: number, extra: string, params: unknown[], limit: number, titles: Map<string, string | null>): StatisticRow[] {
    return withOwnerSnapshots([this.db], () => {
      if (!integer(boundary)) throw new Error("Invalid journal boundary")
      const phase = "json_extract(data,'$.data.phase')", isTool = `kind='observation' AND ${phase} IN ('started','finished')`, isLoad = `kind='observation' AND ${phase}='skill-load-result'`
      const field = (name: string) => `CASE WHEN ${isTool} AND json_type(data,'$.data.${name}')='text' THEN json_extract(data,'$.data.${name}') END`
      const rows = this.db.prepare(`SELECT seq,id,kind,json_extract(data,'$.created_at') AS created_at,data -> '$.agent' AS agent,action_id,
        CASE WHEN kind='observation' THEN ${phase} END AS phase, CASE WHEN kind='observation' THEN json_extract(data,'$.data.status') END AS status,
        ${field("tool")} AS tool, ${field("message_id")} AS message_id, ${field("call_id")} AS call_id, ${field("correlation_key")} AS correlation_key,
        ${field("observer_epoch")} AS observer_epoch, ${field("input_digest")} AS input_digest,
        CASE WHEN ${isLoad} THEN json_extract(data,'$.data.skill_id') END AS skill,
        CASE WHEN ${isLoad} AND json_type(data,'$.node_id')='text' THEN json_extract(data,'$.node_id') END AS node,
        CASE WHEN ${isLoad} THEN coalesce(json_type(data,'$.data.registered_content_present'),'') END AS present,
        CASE WHEN kind='observation' AND ${phase}='finished' AND json_extract(data,'$.data.attribution')='captured-at-start' AND json_type(data,'$.data.start_id')='text'
          THEN json_extract(data,'$.data.start_id') END AS start_id,
        CASE WHEN kind='observation' AND ${phase}='started' THEN coalesce(json_type(data,'$.data.capture_gap')='true',0) END AS gap
        FROM ledger WHERE ${factWhere(extra)} ORDER BY seq LIMIT ${limit}`).all(session, boundary, ...params) as
        { seq: unknown; id: string; kind: RecordKind; created_at: unknown; agent: string; action_id: unknown; phase: unknown; status: unknown; tool: unknown; message_id: unknown
          call_id: unknown; correlation_key: unknown; observer_epoch: unknown; input_digest: unknown; skill: unknown; node: unknown; present: unknown; start_id: unknown; gap: unknown }[]
      const text = (value: unknown) => typeof value === "string" ? value : null
      return rows.map((row): StatisticRow => {
        // The rule already holds in SQL; a disagreement here would make the bound and the tally differ, so it is a failure, never a silent drop.
        const stored: unknown = JSON.parse(row.agent)
        if (!journalTime(row.created_at) || !integer(row.seq) || typeof stored !== "string" || stored === "system") throw new JournalGap("row")
        const kind = factKind(row.kind, row.phase, row.status)
        const isCall = kind === "tool-started" || kind === "tool-finished"
        if (isCall && typeof row.tool !== "string") throw new JournalGap("row")
        if (kind === "skill-loaded" && (typeof row.skill !== "string" || typeof row.present !== "string")) throw new JournalGap("row")
        if (kind === "tool-finished" && row.status !== "completed" && row.status !== "error") throw new JournalGap("row")
        const actionID = kind === "skill-loaded" && typeof row.action_id === "string" ? row.action_id : null
        if (actionID !== null && !titles.has(actionID)) titles.set(actionID, this.actionTitle(actionID))
        return { seq: row.seq, id: row.id, kind, agent: stored, tool: isCall ? row.tool as string : null,
          status: kind === "tool-finished" ? row.status as "completed" | "error" : null,
          skill: kind === "skill-loaded" ? row.skill as string : null, action_id: actionID, node_id: kind === "skill-loaded" ? text(row.node) : null,
          action_title: actionID === null ? null : titles.get(actionID) ?? null,
          registered_content_present: kind !== "skill-loaded" ? null : row.present === "true" ? true : row.present === "false" ? false : null,
          call: !isCall ? null : { phase: kind === "tool-started" ? "started" : "finished", tool: row.tool as string, status: kind === "tool-finished" ? text(row.status) : null,
            messageId: text(row.message_id), callId: text(row.call_id), correlationKey: text(row.correlation_key), observerEpoch: text(row.observer_epoch),
            inputDigest: text(row.input_digest), startId: text(row.start_id), captureGap: row.gap === 1 } }
      })
    })
  }

  /**
   * Every fact of the Session at or before `boundary`, ordered; only small metadata crosses the driver. The same pass reads what ADR-007's
   * pairing predicate decides from (see `dispatchOutcomes`), so a start's paired outcome costs no statement of its own.
   */
  private scan(session: string, boundary: number): Meta[] {
    const phase = "json_extract(data,'$.data.phase')", isTool = `kind='observation' AND ${phase} IN ('started','finished')`
    const subagent = "json_extract(data,'$.data.tool')='subagent'"
    const rows = this.db.prepare(`SELECT seq,id,kind,octet_length(data) AS bytes,json_extract(data,'$.created_at') AS created_at,data -> '$.agent' AS agent,
      CASE WHEN kind='observation' THEN ${phase} END AS phase,
      CASE WHEN kind='observation' THEN json_extract(data,'$.data.status') END AS status,
      CASE WHEN ${isTool} THEN coalesce(${subagent},0) END AS subagent,
      CASE WHEN ${isTool} AND ${subagent} AND ${PAIRED_FIELDS.map(field => `json_type(data,'$.data.${field}')='text'`).join(" AND ")}
        THEN json_array(${PAIRED_FIELDS.map(field => `json_extract(data,'$.data.${field}')`).join(",")}) END AS sig,
      CASE WHEN kind='observation' AND ${phase}='started' THEN json_type(data,'$.data.capture_gap')='true' END AS gap,
      CASE WHEN kind='observation' AND ${phase}='started' AND json_type(data,'$.data.correlation_key')='text' THEN json_extract(data,'$.data.correlation_key') END AS ckey,
      CASE WHEN kind='observation' AND ${phase}='finished' AND json_type(data,'$.data.start_id')='text' AND json_extract(data,'$.data.attribution')='captured-at-start'
        THEN json_extract(data,'$.data.start_id') END AS sid
      FROM ledger WHERE ${factWhere()} ORDER BY seq`).all(session, boundary) as ScanRow[]
    const metas: Meta[] = []
    const pairing: Pairing[] = []
    for (const row of rows) {
      // The rule already holds in SQL; a disagreement here would make the bound and the list differ, so it is a failure, never a silent drop.
      const stored: unknown = JSON.parse(row.agent)
      if (!journalTime(row.created_at) || !integer(row.seq) || !integer(row.bytes) || typeof stored !== "string" || stored === "system") throw new JournalGap("row")
      const kind = factKind(row.kind, row.phase, row.status)
      metas.push({ seq: row.seq, id: row.id, kind, recorded_at: row.created_at, agent: stored, bytes: row.bytes, tied: false })
      if (kind === "tool-started" || kind === "tool-finished") pairing.push({ meta: metas.at(-1)!, row })
    }
    this.dispatchOutcomes(pairing)
    metas.sort((a, b) => a.recorded_at < b.recorded_at ? -1 : a.recorded_at > b.recorded_at ? 1 : a.seq - b.seq)
    return metas.map((meta, index) => ({ ...meta, tied: metas[index - 1]?.recorded_at === meta.recorded_at || metas[index + 1]?.recorded_at === meta.recorded_at }))
  }

  /**
   * Sets `dispatch` on every tool-call fact: null, or on an exact `subagent` start its paired outcome (ARS-023 A2).
   *
   * This is ADR-007's pairing predicate (`paired`, `finishOf`: "Evidence links" conditions 1-7) decided for all starts in ONE pass over the
   * facts the page's scan already read, in the same snapshot: the two uniqueness counts become two maps built once, so the cost is linear in
   * the journal, never a statement or a scan per start. A fact `scan` did not return is no fact for any count, exactly as in the entry route.
   * Conditions 1-2: the finish is a fact whose phase is `finished` and status `completed` or `error`, and starts later in `seq`. 3: it names
   * the start and was captured at start. 4: same row agent. 5: the six stored fields are equal strings (`sig`). 6: no capture gap. 7: the start is
   * the only started fact with its correlation key, and the finish the only captured finish naming it.
   */
  private dispatchOutcomes(facts: Pairing[]) {
    const startsByKey = new Map<string, number>(), finishesByStart = new Map<string, Pairing[]>()
    for (const fact of facts) {
      const { row } = fact
      if (row.phase === "started" && typeof row.ckey === "string") startsByKey.set(row.ckey, (startsByKey.get(row.ckey) ?? 0) + 1)
      else if (row.phase === "finished" && typeof row.sid === "string") {
        const named = finishesByStart.get(row.sid)
        if (named) named.push(fact); else finishesByStart.set(row.sid, [fact])
      }
    }
    for (const { meta, row } of facts) {
      if (meta.kind === "tool-finished" || row.subagent !== 1) { meta.dispatch = null; continue }
      const finishes = finishesByStart.get(meta.id), only = finishes?.length === 1 ? finishes[0]! : undefined
      const paired = row.sig !== null && row.gap !== 1 && startsByKey.get(row.ckey as string) === 1 && only !== undefined
        && only.meta.seq > meta.seq && only.row.sig === row.sig && only.meta.agent === meta.agent
      const status = only?.row.status
      meta.dispatch = { outcome: paired && (status === "completed" || status === "error") ? status : null }
    }
  }

  private bodies(session: string, boundary: number, window: Meta[]): Map<number, JournalFact> {
    const out = new Map<number, JournalFact>()
    if (!window.length) return out
    const rows = this.db.prepare(`SELECT seq,id,kind,data,octet_length(data) AS bytes FROM ledger
      WHERE ${factWhere("seq IN (SELECT value FROM json_each(?))")}`).all(session, boundary, JSON.stringify(window.map(meta => meta.seq))) as
      { seq: number; id: string; kind: RecordKind; data: string; bytes: number }[]
    const bySeq = new Map(rows.map(row => [row.seq, row]))
    for (const meta of window) {
      const row = bySeq.get(meta.seq)
      // One snapshot: the same row cannot have changed since the scan.
      if (!row || row.id !== meta.id || row.bytes !== meta.bytes) throw new JournalGap("row")
      const record = JSON.parse(row.data) as Record<string, unknown>, data = record.data as Record<string, unknown>
      this.assertRecord(record, session, row.id, row.kind)
      out.set(meta.seq, { record_id: meta.id, seq: meta.seq, sha256: hash(row.data), kind: meta.kind, recorded_at: meta.recorded_at,
        agent: agentLabel(record.agent), fields: listFields(meta.kind, data), ...(meta.dispatch === undefined ? {} : { dispatch: meta.dispatch }) })
    }
    return out
  }

  /** One fact of the Session by identity, read whole, or undefined when the rule does not hold for it. */
  private row(session: string, boundary: number, extra: string, ...params: unknown[]): Row | undefined {
    const found = this.db.prepare(`SELECT seq,id,kind,action_id,data FROM ledger WHERE ${factWhere(extra)}`).get(session, boundary, ...params) as
      { seq: number; id: string; kind: RecordKind; action_id: string | null; data: string } | undefined
    if (!found) return undefined
    const record = JSON.parse(found.data) as Record<string, unknown>, data = record.data
    this.assertRecord(record, session, found.id, found.kind)
    if (!object(data) || !journalTime(record.created_at)) throw new JournalGap("row")
    const phase = data.phase, status = data.status
    return { seq: found.seq, id: found.id, row_kind: found.kind, kind: factKind(found.kind, phase, status), recorded_at: record.created_at, agent: record.agent as string,
      action_id: typeof found.action_id === "string" ? found.action_id : null, node_id: typeof record.node_id === "string" ? record.node_id : null,
      sha256: hash(found.data), record, data }
  }
  /** The decoded record is the one the rule selected: SQLite and JSON.parse read the same identity, Session and agent. */
  private assertRecord(record: Record<string, unknown>, session: string, id: string, kind: RecordKind) {
    if (record.id !== id || record.session_id !== session || record.kind !== kind || typeof record.agent !== "string" || record.agent === "system") throw new JournalGap("row")
  }
  private target(session: string, row: Row): JournalTarget {
    return { session_id: session, record_id: row.id, seq: row.seq, sha256: row.sha256, kind: row.kind, recorded_at: row.recorded_at }
  }

  /**
   * The detail of one entry, from the row the handle named. The row must still be a journal fact of the same Session with the
   * same `seq`, `id` and stored bytes. Every link is decided in this snapshot: nothing is remembered from the list.
   */
  entry(input: { session_id: string; boundary: number; record_id: string; seq: number; sha256: string; question?: QuestionAdmission }): EntryRead {
    const session = uid(input.session_id, "session_id")
    try {
      return withOwnerSnapshots([this.db], () => {
        this.requireEligible(session, input.boundary)
        if (!integer(input.seq) || !sha(input.sha256)) throw new JournalGap("row")
        const row = this.row(session, input.boundary, "id=? AND seq=?", uid(input.record_id, "record_id"), input.seq)
        if (!row || row.sha256 !== input.sha256) throw new JournalGap("row")
        const { body, copied } = this.body(session, input.boundary, row, input.question)
        return { status: "available", entry: { kind: row.kind, recorded_at: row.recorded_at, agent: agentLabel(row.record.agent), work: this.work(row), body,
          ...(copied === undefined ? {} : { copied_text: copied }) } }
      })
    } catch (error) { return failure(error) }
  }

  /**
   * Only for an `answer`: the Session of the one question row its own `question_id` names, before the caller's native admission read.
   * Classification must be admitted in this snapshot first: without it a clean row cannot be told from a restricted one, so nothing is
   * read and no Session is selected. Only two scalars are read, never a body: the answer's `question_id` (by the one rule, so a
   * classified, unreadable or malformed answer gives nothing) and the question's Session (by the same rule, so a classified, unreadable or
   * malformed question costs no probe, exactly like a missing one). A question is older than its answer, so `boundary` bounds both.
   */
  answerQuestionSession(input: { session_id: string; boundary: number; record_id: string; seq: number }): string | undefined {
    try {
      return withOwnerSnapshots([this.db], () => {
        if (!classificationAdmitted(this.db)) return undefined
        const session = uid(input.session_id, "session_id")
        const answer = this.db.prepare(`SELECT json_extract(data,'$.data.question_id') AS question_id FROM ledger
          WHERE ${factWhere("kind='answer' AND id=? AND seq=? AND json_type(data,'$.data.question_id')='text' AND length(json_extract(data,'$.data.question_id'))<=120")}`)
          .get(session, input.boundary, uid(input.record_id, "record_id"), input.seq) as { question_id: unknown } | undefined
        if (typeof answer?.question_id !== "string") return undefined
        const question = this.db.prepare(`SELECT session_id FROM ledger WHERE seq<=? AND id=? AND ${factRule("kind='question'")}`)
          .get(input.boundary, answer.question_id) as { session_id: unknown } | undefined
        return typeof question?.session_id === "string" ? question.session_id : undefined
      })
    } catch { return undefined }
  }

  /** The title of a recorded Action, or null when the Action is missing or unreadable. The one place a row's Action becomes shown work. */
  private actionTitle(actionID: string | null): string | null {
    if (actionID === null) return null
    try {
      if (!this.db.prepare("SELECT 1 FROM actions WHERE id=?").get(actionID)) return null
      return this.store.action(actionID).title
    } catch { return null }
  }

  private work(row: Row): EntryWork | null {
    const action = this.actionTitle(row.action_id)
    if (action === null) return null
    const ref = row.row_kind === "completion" ? (object(row.data.work_ref) ? row.data.work_ref.plan_revision : undefined)
      : row.row_kind === "reopen" ? row.data.plan_revision
        : row.kind === "tool-started" && object(row.data.work_scope) && object(row.data.work_scope.work_ref) ? row.data.work_scope.work_ref.plan_revision : undefined
    const revision = integer(ref) && ref >= 1 ? ref : null
    let title: string | null = null
    if (revision !== null && row.node_id !== null) {
      try { title = this.store.plan(row.action_id!, revision).nodes.find(node => node.id === row.node_id)?.title ?? null } catch { title = null }
    }
    return { action, task: row.node_id, task_title: title, revision }
  }

  private strings(value: unknown): string[] {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.some(item => typeof item !== "string")) throw new JournalGap("row")
    return value as string[]
  }

  private body(session: string, boundary: number, row: Row, question: QuestionAdmission | undefined): { body: Record<string, unknown>; copied?: string } {
    const data = row.data
    if (row.kind === "answer") return this.answer(session, boundary, row, question)
    return { body: this.plainBody(session, boundary, row, data) }
  }

  private plainBody(session: string, boundary: number, row: Row, data: Record<string, unknown>): Record<string, unknown> {
    switch (row.kind) {
      case "claim": case "result": case "concern": case "assessment": case "qa":
        return { text: data.statement, ...(row.kind === "assessment" || row.kind === "qa" ? { verdict: data.verdict } : {}),
          references: this.strings(data.artifact_refs), links: this.citations(session, boundary, row) }
      case "completion-reported": return { text: data.statement, references: this.strings(data.artifact_refs) }
      case "reopened": return { text: data.statement }
      case "question": return { text: data.question, context: typeof data.context === "string" ? data.context : null, choices: this.choices(data),
        blocking: data.blocking === true, recipient: this.recipient(data), attachments: this.strings(data.context_attachments) }
      case "tool-started": return { tool: data.tool, capture_gap: data.capture_gap === true, finish: this.finishOf(session, boundary, row) }
      case "tool-finished": {
        const matched = data.attribution === "captured-at-start"
        const code = typeof data.attribution === "string" ? data.attribution.split(";")[0]!.trim() : ""
        return { tool: data.tool, status: data.status, matched, start: this.startOf(session, boundary, row),
          unmatched: matched ? null : UNMATCHED_CODES.has(code) ? code : "other" }
      }
      case "skill-loaded": return { skill: data.skill_id, content_check: data.registered_content_present === true ? "included"
        : data.registered_content_present === false ? "not-included" : "not-checked" }
      case "review-lens-loaded": return { lens: data.lens, skill: data.skill_id }
      case "answer": throw new JournalGap("row") // Built by `answer`, which owns the copied-choice rule.
    }
  }

  private choices(data: Record<string, unknown>): Array<{ id: string; label: string }> {
    if (data.choices === undefined) return []
    if (!Array.isArray(data.choices)) throw new JournalGap("row")
    return data.choices.map(choice => {
      if (!object(choice) || typeof choice.id !== "string" || typeof choice.answer !== "string") throw new JournalGap("row")
      return { id: choice.id, label: choice.answer }
    })
  }

  private recipient(data: Record<string, unknown>): { kind: string; agent: string | null } {
    const recipient = data.recipient
    if (object(recipient)) {
      const kind = recipient.kind
      if (kind !== "agent" && kind !== "role" && kind !== "dispatcher" && kind !== "user") throw new JournalGap("row")
      return { kind, agent: kind === "agent" || kind === "role" ? agentLabel(recipient.id) : null }
    }
    const manual = data.to_agent ?? data.respondent
    if (typeof manual === "string") return { kind: "manual", agent: agentLabel(manual) }
    return { kind: "session", agent: null }
  }

  /** Cited observations of the SAME Session, in stored order, never from another Session and never by any native read. */
  private citations(session: string, boundary: number, row: Row): JournalTarget[] {
    const cited = row.data.evidence_ids
    if (cited === undefined) return []
    if (!Array.isArray(cited) || cited.length > 100) throw new JournalGap("row")
    const links: JournalTarget[] = [], seen = new Set<string>()
    for (const id of cited) {
      if (typeof id !== "string" || seen.has(id) || id.length > 120) continue
      seen.add(id)
      // A record under an Action cites that Action's observations; a Session-only record cites unscoped ones (`IS` matches NULL).
      const target = this.row(session, boundary, "kind='observation' AND id=? AND action_id IS ?", id, row.action_id)
      if (target) links.push(this.target(session, target))
    }
    return links
  }

  private answer(session: string, boundary: number, row: Row, question: QuestionAdmission | undefined): { body: Record<string, unknown>; copied?: string } {
    const data = row.data
    const asked = typeof data.question_id === "string" ? this.linkedQuestion(session, boundary, row, data.question_id, question) : undefined
    // A selected choice is the question's own label copied verbatim (known lineage). The projection only says it MAY be shown, when the
    // question links in this snapshot; `releasedEntry` shows it only if that link is actually issued. Everything else is the answerer's own.
    let copied: string | undefined, text: string | null = data.answer as string
    if (typeof data.choice_id === "string") {
      const choice = asked?.choices.find(candidate => candidate.id === data.choice_id)
      text = null
      if (asked && choice && choice.label === data.answer) copied = data.answer as string
    }
    return { body: { text, reason: typeof data.reason === "string" ? data.reason : null, question: asked?.target ?? null, attachments: this.strings(data.context_attachments) },
      ...(copied === undefined ? {} : { copied }) }
  }

  /** The answer's question, only when it is an unclassified journal fact of an admitted, eligible Session in this snapshot. */
  private linkedQuestion(session: string, boundary: number, answer: Row, questionID: string, admission: QuestionAdmission | undefined):
    { target: JournalTarget; choices: Array<{ id: string; label: string }> } | undefined {
    if (!admission || !admission.admitted) return undefined
    const other = admission.session_id
    if (other !== session) {
      try { this.requireEligible(other, admission.boundary) } catch { return undefined }
    }
    const found = this.row(other, other === session ? boundary : admission.boundary, "kind='question' AND id=? AND action_id IS ?", questionID, answer.action_id)
    if (!found) return undefined
    return { target: this.target(other, found), choices: this.choices(found.data) }
  }

  /**
   * The pairing predicate (ADR-007 "Evidence links"), the same for both directions. It is decided from the start and finish
   * rows alone plus two uniqueness counts over this Session's facts, so a hidden row cannot be told from an absent one.
   */
  private paired(session: string, boundary: number, start: Row, finish: Row): boolean {
    if (start.row_kind !== "observation" || finish.row_kind !== "observation" || start.kind !== "tool-started" || finish.kind !== "tool-finished") return false
    if (start.seq >= finish.seq) return false
    if (finish.data.attribution !== "captured-at-start" || finish.data.start_id !== start.id) return false
    if (start.record.agent !== finish.record.agent) return false
    for (const field of PAIRED_FIELDS) if (typeof start.data[field] !== "string" || start.data[field] !== finish.data[field]) return false
    if (start.data.capture_gap === true) return false
    const key = start.data.correlation_key as string
    const starts = this.db.prepare(`SELECT count(*) AS n FROM ledger WHERE ${factWhere(`kind='observation' AND json_extract(data,'$.data.phase')='started' AND json_extract(data,'$.data.correlation_key')=?`)}`)
      .get(session, boundary, key) as { n: number }
    const finishes = this.db.prepare(`SELECT count(*) AS n FROM ledger WHERE ${factWhere(`kind='observation' AND json_extract(data,'$.data.phase')='finished' AND json_extract(data,'$.data.start_id')=? AND json_extract(data,'$.data.attribution')='captured-at-start'`)}`)
      .get(session, boundary, start.id) as { n: number }
    return starts.n === 1 && finishes.n === 1
  }

  private startOf(session: string, boundary: number, finish: Row): JournalTarget | null {
    if (typeof finish.data.start_id !== "string") return null
    const start = this.row(session, boundary, "kind='observation' AND id=?", finish.data.start_id)
    return start && this.paired(session, boundary, start, finish) ? this.target(session, start) : null
  }

  private finishOf(session: string, boundary: number, start: Row): JournalTarget | null {
    const found = this.db.prepare(`SELECT id FROM ledger WHERE ${factWhere(`kind='observation' AND json_extract(data,'$.data.phase')='finished' AND json_extract(data,'$.data.start_id')=? AND json_extract(data,'$.data.attribution')='captured-at-start'`)} LIMIT 2`)
      .all(session, boundary, start.id) as { id: string }[]
    if (found.length !== 1) return null
    const finish = this.row(session, boundary, "kind='observation' AND id=?", found[0]!.id)
    return finish && this.paired(session, boundary, start, finish) ? this.target(session, finish) : null
  }

  /**
   * ADR-007 section 4. `positions` are the Plan's task positions that carry a `last_report`, named by the deciding row's
   * record identity. The cutoff counts those visible positions BEFORE any reporting Session is looked at, so which
   * reporters are denied can change no other position. `reporters` maps a Session whose admission was read before the
   * caller's release block to the boundary read before that admission. Call inside the caller's snapshot.
   */
  taskTargets(positions: ReadonlyMap<string, TaskReport>, reporters: ReadonlyMap<string, number>): Map<string, JournalTarget> {
    const targets = new Map<string, JournalTarget>()
    if (positions.size === 0 || positions.size > TASK_LINK_POSITIONS) return targets
    const eligible = new Map<string, boolean>()
    for (const [node, report] of positions) {
      const boundary = reporters.get(report.session_id)
      if (boundary === undefined) continue
      let ok = eligible.get(report.session_id)
      if (ok === undefined) {
        try { this.requireEligible(report.session_id, boundary); ok = true } catch { ok = false }
        eligible.set(report.session_id, ok)
      }
      if (!ok) continue
      const row = this.row(report.session_id, boundary, "kind=? AND id=?", report.kind, report.record_id)
      if (row) targets.set(node, this.target(report.session_id, row))
    }
    return targets
  }

  /**
   * The exact visible roster of deciding reports (node, record, Session and kind of every position) as one comparable key, and the
   * distinct Sessions to read admission for: none beyond the cutoff. The key is what a probe is bound to: a caller that read
   * admission for one roster must not release an answer built from another.
   */
  static roster(positions: ReadonlyMap<string, TaskReport>): PlanRoster {
    const key = [...positions].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([node, report]) => [node, report.record_id, report.session_id, report.kind].join("\u0000")).join("\u0001")
    return { key, sessions: positions.size > TASK_LINK_POSITIONS ? [] : [...new Set([...positions.values()].map(report => report.session_id))] }
  }
}

/** A sealed handle for a target: the owner's codec and handle table are the caller's. `session` is null for the requested Session. */
export type WireLink = { session: string | null; entry: string; kind: SessionTimelineKind; recorded_at: string }
export type LinkIssuer = (target: JournalTarget) => WireLink | undefined

/**
 * The retained list fact: `kind`, `recorded_at`, `agent`, `entry`, then the per-kind keys, and for a tool call `dispatch` (ARS-023 A2): null, or
 * on a `subagent` start its paired host outcome. `reported_recipient` is null unless the caller bound one (ARS-023 B6, ARS-025 section 3):
 * this function decides nothing about a recipient, it only places the identity the Timeline projection decided.
 */
export const releasedRetainedFact = (fact: JournalFact, entry: string, recipient: SessionIdentity | null = null) =>
  ({ kind: fact.kind, recorded_at: fact.recorded_at, agent: fact.agent, entry, ...fact.fields,
    ...(fact.dispatch === undefined ? {} : { dispatch: fact.dispatch && { outcome: fact.dispatch.outcome, reported_recipient: recipient } }) })

/** One statistics member as sent: a closed key set, with the Session as its issued identity (handle and title) and no internal identity. */
export const releasedSkillStatistics = (member: SkillStatisticsMember, session: SessionIdentity) => member.counted
  ? { session, relation: member.relation, counted: true as const, tool_calls_recorded: member.tool_calls_recorded,
    skill_tool_calls: { completed: member.skill_tool_calls.completed, error: member.skill_tool_calls.error }, skill_loads: member.skill_loads,
    groups: member.groups.map(group => ({ skill: group.skill, agent: group.agent, work: group.work && { action: group.work.action, task: group.work.task },
      count: group.count, content_check: { included: group.content_check.included, not_included: group.content_check.not_included, not_checked: group.content_check.not_checked } })) }
  : { session, relation: member.relation, counted: false as const }

const LINK_SLOTS = new Set(["start", "finish", "question"])
/**
 * The entry detail: `kind`, `recorded_at`, `agent`, `work`, then the per-kind keys with their links issued or null. `attribution` is the one key
 * ARS-025 section 4.4 adds, placed directly after `work`; the owner decides it. Left undefined (today's route), the key is absent.
 */
export function releasedEntry(detail: EntryDetail, link: LinkIssuer, attribution?: "best-effort" | "provisional" | null): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(detail.body)) {
    body[key] = key === "links" ? (value as JournalTarget[]).flatMap(target => link(target) ?? [])
      : LINK_SLOTS.has(key) ? (value ? link(value as JournalTarget) ?? null : null) : value
  }
  // The copied choice has exactly the lineage of its question: with no question link in the answer actually sent (a full handle table, an
  // unsealable target), the label is withheld too, whatever the projection found.
  if (detail.copied_text !== undefined && body.question) body.text = detail.copied_text
  return { kind: detail.kind, recorded_at: detail.recorded_at, agent: detail.agent, work: detail.work, ...(attribution === undefined ? {} : { attribution }), ...body }
}

/** The Session handle and entry handle of one task's deciding report. */
export type TaskLinkIssuer = (target: JournalTarget) => { session: string; entry: string } | undefined
/**
 * The saved Plan with each linked task's `last_report.entry: { session, entry }` (ADR-007 section 4). Nothing else changes: a
 * position without a link, without a `last_report` or whose handles cannot be issued is returned exactly as the projection read it.
 */
export function releasedPlan(plan: SessionPlan, links: ReadonlyMap<string, JournalTarget>, issue: TaskLinkIssuer): SessionPlan | Omit<SessionPlan, "nodes"> & { nodes: unknown[] } {
  if (plan.state !== "saved" || links.size === 0) return plan
  return { ...plan, nodes: plan.nodes.map((node: SessionPlanNode) => {
    const target = links.get(node.id), report = node.progress?.last_report
    const entry = target && report ? issue(target) : undefined
    return entry && report ? { ...node, progress: { ...node.progress, last_report: { ...report, entry } } } : node
  }) }
}

// Only records that did not receive any origin proof are candidates for the
// operator's older-record index. A stamp from a different profile stays hidden.
export function unstamped(db: SQL) {
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ledger_origin'").get()
    ? "NOT EXISTS (SELECT 1 FROM ledger_origin o WHERE o.seq=ledger.seq)" : "1"
}
export function olderSessions(db: SQL) {
  if (!classificationAdmitted(db)) throw new JournalGap("classified")
  return db.prepare(`SELECT session_id,MAX(seq) AS through FROM ledger WHERE ${unstamped(db)} AND ${factRule()} GROUP BY session_id`)
    .all() as { session_id: string; through: number }[]
}

export type HistoryFilter = Readonly<{ kind?: string; agent?: string; tool?: string; until?: string; revision?: number }>

/**
 * One seek into a single Session, in the caller's admitted read snapshot.
 * Bound even a sparse filter by candidate rows. A short or empty page with
 * a continuation is not the end. The extra candidate is never consumed.
 */
export function readHistoryWindow(db: SQL, session: string, through: number, before?: number,
  filter: HistoryFilter = {}, origin?: string | null): { facts: JournalFact[]; before: number | null } {
  if (!classificationAdmitted(db) || !integer(through) || (before !== undefined && !integer(before))) throw new JournalGap("classified")
  const ceiling = before === undefined ? through : Math.min(through, before - 1)
  const indexed = timelineKeys(db,uid(session,"session_id"),origin,through,ceiling,filter)
  const keys = indexed ?? db.prepare("SELECT seq,octet_length(data) AS bytes FROM ledger WHERE session_id=? AND seq<=? ORDER BY seq DESC LIMIT 513")
    .all(uid(session, "session_id"), ceiling) as {seq: number; bytes: number}[]
  if (!keys.length) return { facts: [], before: null }
  let count = 0, bytes = 0
  for (const key of keys) {
    if (count >= 512 || (count && bytes + key.bytes > 2 ** 20)) break
    count++
    bytes += key.bytes
  }
  const floor = keys[count - 1]!.seq
  const facts: JournalFact[] = []
  const from = indexed ? "(SELECT value wanted FROM json_each(?)) k CROSS JOIN ledger ON ledger.seq=k.wanted" : "ledger"
  const source = origin == null ? from : from+" CROSS JOIN ledger_origin o ON o.seq=ledger.seq AND o.record=ledger.id AND o.origin=?"
  const rows = db.prepare(`SELECT ledger.seq,id,kind,data,${origin == null ? "NULL" : "o.sha256"} AS proof FROM ${source}
    WHERE session_id=? AND ledger.seq BETWEEN ? AND ? AND ${origin === null ? unstamped(db) : "1"} AND ${factRule()} ORDER BY ledger.seq DESC LIMIT ${Object.values(filter).some(Boolean) ? 512 : 101}`)
    .all(...(indexed?[JSON.stringify(keys.slice(0,count).map(k=>k.seq))]:[]),...(origin == null ? [] : [origin]), session, floor, ceiling) as
    { seq: number; id: string; kind: RecordKind; data: string; proof: string | null }[]
  for (const row of rows) {
    const record = JSON.parse(row.data), data = record.data
    if (!integer(row.seq) || !journalTime(record.created_at) || record.id !== row.id || record.session_id !== session ||
        record.kind !== row.kind || typeof record.agent !== "string" || record.agent === "system") throw new JournalGap("row")
    const kind = factKind(row.kind, data.phase, data.status), agent = agentLabel(record.agent)
    const revision = recordedRevision(data)
    if ((filter.kind && filter.kind !== kind) || (filter.agent && agent !== filter.agent) ||
        (filter.tool && (row.kind !== "observation" || data.tool !== filter.tool)) ||
        (filter.until && record.created_at > filter.until) || (filter.revision && filter.revision !== revision)) continue
    if (facts.length === 100) return { facts, before: facts.at(-1)!.seq }
    const sha256 = hash(row.data)
    if (origin != null && sha256 !== row.proof) throw new JournalGap("revised")
    facts.push({ record_id: row.id, seq: row.seq, sha256, kind, recorded_at: record.created_at, agent,
      fields: listFields(kind, data) })
  }
  return { facts, before: keys.length > count ? floor : null }
}

export function recordedRevision(data: Record<string, unknown>): number | undefined {
  const ref = object(data.work_scope) && data.work_scope.status === "established" ? data.work_scope.work_ref : data.work_ref
  const value = object(ref) ? ref.plan_revision : data.plan_revision
  return integer(value) && value > 0 ? value : undefined
}

/** Detail of one pinned fact. No joins to unverified questions, references, Actions or other Sessions. */
export function readHistoryEntry(db: SQL, session: string, seq: number, sha256: string, origin?: string | null) {
  if (!classificationAdmitted(db) || !integer(seq)) throw new JournalGap("classified")
  const row = db.prepare(`SELECT id,kind,data FROM ledger WHERE session_id=? AND seq=? AND ${factRule()}
    ${origin === null ? "AND " + unstamped(db) : origin === undefined ? "" : "AND EXISTS (SELECT 1 FROM ledger_origin o WHERE o.seq=ledger.seq AND o.record=ledger.id AND o.origin=? AND o.sha256=?)"}`)
    .get(session, seq, ...(origin == null ? [] : [origin, sha256])) as {id:string; kind:RecordKind; data:string} | undefined
  if (!row || hash(row.data) !== sha256) throw new JournalGap("revised")
  const record = JSON.parse(row.data), data = record.data
  const kind = factKind(row.kind, data.phase, data.status)
  const text = kind === "question" ? data.question : kind === "answer" ? (choiceAnswer(data) ? undefined : data.answer)
    : row.kind === "observation" ? undefined : data.statement
  let elapsed_ms: number | undefined
  if (kind === "tool-finished" && data.attribution === "captured-at-start" && typeof data.start_id === "string") {
    const start = db.prepare(`SELECT data FROM ledger WHERE id=? AND session_id=? AND seq<? AND ${factRule()}
      ${origin === null ? "AND " + unstamped(db) : origin === undefined ? "" : "AND EXISTS (SELECT 1 FROM ledger_origin o WHERE o.seq=ledger.seq AND o.record=ledger.id AND o.origin=?)"}`)
      .get(data.start_id, session, seq, ...(origin == null ? [] : [origin])) as {data: string} | undefined
    if (start) {
      const first = JSON.parse(start.data)
      const verified = origin == null || db.prepare("SELECT 1 FROM ledger_origin WHERE record=? AND origin=? AND sha256=? AND seq=(SELECT seq FROM ledger WHERE id=?)")
        .get(data.start_id, origin, hash(start.data), data.start_id)
      const interval = Date.parse(record.created_at) - Date.parse(first.created_at)
      if (verified && first.kind === "observation" && first.data.phase === "started" && first.data.tool === data.tool &&
          first.agent === record.agent && first.data.capture_gap !== true && integer(interval) &&
          PAIRED_FIELDS.every(field => typeof first.data[field] === "string" && first.data[field] === data[field])) elapsed_ms = interval
    }
  }
  const { excerpt, truncated, ...fields } = listFields(kind, data)
  return { kind, recorded_at: record.created_at, agent: agentLabel(record.agent),
    body: { ...fields, text, revision: recordedRevision(data), elapsed_ms,
      ...(kind === "skill-loaded" ? { content_check: data.registered_content_present === true ? "included" :
        data.registered_content_present === false ? "not-included" : "not-checked" } : {}) } }
}
