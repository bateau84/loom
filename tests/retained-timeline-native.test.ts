import { describe, expect, setSystemTime, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { CandidateIdentity, DispatchPosition, FamilyMember, LookupRead, OwnerRead } from "../src/dispatch-recipient.js"
import type { GenerationGuard, ReleasedAnswer } from "../src/dispatch-release.js"
import type { JournalFact } from "../src/retained-journal.js"
import { classifyFresh, classifyRecipientLifetime, prepareSession } from "../src/session-window.js"
import { readOccurrencePage } from "../src/occurrence-sequence.js"
import { stoppedAnswer, type TimelineAnswer, type TimelineEntryTarget, type TimelineInput, type TimelinePage, type TimelineSubject } from "../src/retained-timeline.js"
import { installSessionMarkSchema, writeSessionMarks } from "../src/session-lifetime-marks.js"
import { createSessionRegistry, type Evidence, type IssueOutcome, type MarksSince } from "../src/session-registry.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store, type RetirableSQL } from "../src/store.js"
import { hookedAdapter, ownerReadScenarios, spyContainment, type Hooked, type OwnerFixture } from "./helpers/owner-read-faults.js"
import { rawRow } from "./helpers/retained-owner.js"

// The Timeline is NEWEST first (BR-010 at 450a3c77): a row recorded later has the later time and is shown first, ties keep ascending `seq`, and a pair's
// `paired_entry` sits on the later member in that display order, which is usually the START. Several helpers below read `startOf` OLDEST first (as
// recorded) so that "the first start" stays the first call a test made.
//
// ARS-025 sections 3, 4.1 (from step 5a) and 5, over a REAL Store: real mark capture, real ledger rows, the real retained-journal fact rule, the
// real window classification and the real registry's generations. Only what the native host would supply is supplied: the family F and its
// handles, the host lookup's released results and the titles. Eligibility is never an input: every case reads it from the Store and its marks.
// ARS-023's examples Y1 to Y7 run against real rows. Nothing here is wired to a route, a handle table or the plugin.

const X = "ses_x"
const KEY = new Uint8Array(8).fill(7)
const fpOf = (n: number) => new Uint8Array(32).fill(n)
const ev = (n: number): NonNullable<Evidence> => ({ fp: fpOf(n), keyId: KEY })
const CURRENT = 1, PREVIOUS = 9
const actor = (session: string, agent = "fixture-engineer") => ({ session_id: session, agent })
const iso = (seconds: number) => new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + seconds * 1000).toISOString()
const ms = (seconds: number) => Date.UTC(2026, 11, 10, 12, 0, 0) + seconds * 1000
const at = <T>(seconds: number, write: () => T): T => { setSystemTime(new Date(iso(seconds))); try { return write() } finally { setSystemTime() } }

const callData = (phase: "started" | "finished", id: string, extra: Record<string, unknown> = {}) => ({
  phase, tool: "subagent", message_id: `msg-${id}`, call_id: `call-${id}`, correlation_key: `key-${id}`, observer_epoch: "epoch", input_digest: "d".repeat(64),
  ...(phase === "started" ? { capture_gap: false } : { result_digest: "r".repeat(64), status: "completed" }), ...extra })

type Admitted = { handle: string; subject: TimelineSubject }
const ioFailure = () => Object.assign(new Error("injected"), { code: "SQLITE_IOERR", errno: 10 })
/**
 * Test-only boundary for a MALFORMED host result. `CandidateIdentity.status` is `"completed"` alone (a failed call is never a candidate), so a
 * result naming any other status cannot be built through the type. The cast is confined here: the code under test must still bind nothing for it.
 */
const malformedStatus = (identity: CandidateIdentity, status: string): CandidateIdentity => ({ ...identity, status } as unknown as CandidateIdentity)

let world: World
/** One disposable Store with the private mark tables, the real registry for every Session of the case, and what the native host would supply. */
class World {
  readonly dir = mkdtempSync(join(tmpdir(), "loom-retained-timeline-"))
  readonly db = new Database(join(this.dir, "ledger.sqlite"))
  readonly raw = sqliteConnection(this.db)
  readonly allReads: Array<{ sql: string; params: unknown[]; mode: "all" | "iterate" }> = []
  /** A statement matching this fails on the real connection with an external I/O failure (the only thing faked), never inside the code under test. */
  fail: RegExp | undefined
  /** A statement matching this fails when it is EXECUTED with these parameters (a read of one Session's marks, not another's). */
  failRun: ((sql: string, params: unknown[]) => boolean) | undefined
  /** A statement matching this fails as a whole: the snapshot's own SAVEPOINT, for instance. */
  failExec: RegExp | undefined
  /** Retirable like the production adapter: since the shared containment (ADR-014 F3a) a Store carries mark capture only over an adapter that can retire. */
  private readonly base: RetirableSQL = {
    get inTransaction() { return world.raw.inTransaction },
    // Mark capture stands only on a retirable adapter (ADR-014 F3a): the injected failures wrap the real adapter and never replace its retirement.
    retire: () => this.raw.retire(),
    exec: sql => { if (this.failExec?.test(sql)) throw ioFailure(); return this.raw.exec(sql) },
    prepare: sql => {
      if (this.fail?.test(sql)) throw ioFailure()
      const statement = this.raw.prepare(sql), failRun = () => this.failRun
      return { get: (...p) => statement.get(...p), run: (...p) => statement.run(...p),
        all: (...p) => {
          world.allReads.push({ sql, params: p, mode: "all" })
          if (failRun()?.(sql, p)) throw ioFailure()
          return statement.all(...p)
        },
        forEachRow: (params, visit) => {
          world.allReads.push({ sql, params, mode: "iterate" })
          if (!statement.forEachRow) throw new Error("fixture: no SQL row iterator")
          statement.forEachRow(params, visit)
        } }
    },
  }
  /** What the Store runs on: the adapter above, or `options.adapter` over it (ADR-016 fault injection). */
  readonly connection: RetirableSQL
  readonly store: Store
  readonly hist: Store["engineeringHistory"]
  readonly members: FamilyMember[] = []
  readonly children = new Map<string, Admitted>()
  /** What the host's persisted part reports for a call (by `call_id`): the child's Session ID, or nothing. */
  readonly reports = new Map<string, string | null>()
  x!: Admitted
  private hw = 0
  private counter = 0
  private readonly abort = new AbortController()
  readonly registry = createSessionRegistry({ signal: this.abort.signal, ledgerBoundary: () => this.hw, mint: () => (++this.counter).toString(16).padStart(64, "0") })

  constructor(options: { marks?: boolean; adapter?: (base: RetirableSQL) => RetirableSQL } = {}) {
    world = this
    this.connection = options.adapter ? options.adapter(this.base) : this.base
    // The private objects move the schema generation, and the journal reads only under a classification admitted for the CURRENT one. So, as for
    // every Store that gets them (`session-marks-private-state.ts`), they are installed into a stopped Store and the Store is opened again.
    new Store(this.connection)
    if (options.marks !== false) expect(installSessionMarkSchema(this.connection)).toBe("intact")
    this.store = new Store(this.connection)
    this.hist = this.store.engineeringHistory
  }
  seq(id: string) { return (this.db.query("SELECT seq FROM ledger WHERE id=?").get(id) as { seq: number }).seq }
  boundary() { return this.hist.ledgerBoundary() }
  issue(id: string, created: number, cur: Evidence, boundary: number): IssueOutcome {
    this.hw = boundary
    const marksSince: MarksSince = () => "clear"
    const answer = this.registry.issueAnswer({ reads: [{ id, created, cur, lookup: cur === null ? "absent" : "slug", observation: this.registry.observe() }], hPost: boundary, marksSince })
    if (answer.kind !== "issued") throw new Error(`fixture: ${answer.kind}`)
    return answer.byId.get(id)!
  }
  subject(outcome: IssueOutcome, cur: Evidence): Admitted {
    if (outcome.kind !== "issued") throw new Error("fixture: not issued")
    const reference = this.registry.resolve(outcome.handle)
    if (!reference) throw new Error("fixture: unknown handle")
    return { handle: outcome.handle, subject: { reference, cur } }
  }
  admitX(cur: Evidence = ev(CURRENT)) { this.x = this.subject(this.issue(X, ms(-100), cur, this.boundary()), cur); return this.x }
  /** An admitted child of X in F: its generation handle is the member's handle and lifetime tag. */
  addChild(id: string, created: number | null, fp = 21, boundary = this.boundary()) {
    const admitted = this.subject(this.issue(id, created ?? 0, ev(fp), boundary), ev(fp))
    this.children.set(id, admitted)
    this.members.push({ child: id, lifetime: admitted.handle, created, handle: admitted.handle })
    return admitted
  }
  /** The host lookup's released results for exactly what base selection chose at `boundary`. */
  lookups(boundary: number, tweak: (identity: CandidateIdentity) => CandidateIdentity = identity => identity): LookupRead {
    const candidates = this.hist.sessionTimelineCandidates({ session: X, boundary, tracking: true })
    if (candidates.status !== "available") throw new Error("fixture: no candidates")
    return { status: "ok", results: candidates.candidates.map(identity => ({ identity: tweak(identity), recipient: this.reports.get(identity.callId) ?? null })) }
  }
  guard(): GenerationGuard { return { callerCurrent: () => this.registry.current(this.x.handle), handleCurrent: handle => this.registry.current(handle) } }
  close() { this.abort.abort(); this.db.close(true); rmSync(this.dir, { recursive: true, force: true }) }
}
const open = (options: { marks?: boolean; adapter?: (base: RetirableSQL) => RetirableSQL } = {}) => new World(options)

const claim = (w: World, seconds: number, statement: string, fp = CURRENT, session = X) =>
  at(seconds, () => w.store.record(actor(session), undefined, { kind: "claim", statement }, { provenance: "explicit", author: ev(fp) }))
/** One call: a start at `seconds`, its paired finish a second later and, when a child is named, the reported-child mark the dispatch capture writes. */
function call(w: World, seconds: number, id: string, child?: { id: string; fp?: number }, startOver: Record<string, unknown> = {}, finishOver: Record<string, unknown> = {}) {
  const started = at(seconds, () => w.store.startObservation(actor(X), callData("started", id, startOver), { author: ev(CURRENT) }))
  const finished = at(seconds + 1, () => w.store.finishObservation(actor(X), callData("finished", id, finishOver), true, true, { copy: true }))!
  if (child) reportedChildMark(w, finished.id, child.fp ?? 21)
  w.reports.set(`call-${id}`, child?.id ?? null)
  return { started, finished }
}
/**
 * The reported-child mark of a finish (ADR-014 section 7, F3b). Its writer is not built (`writeSessionMarks` refuses the role), so the row is
 * inserted in exactly the stored shape the private table's own CHECK constraints accept: a direct, session-less mark with no basis.
 */
const reportedChildMark = (w: World, finishId: string, fp: number) => w.db.query(
  "INSERT INTO session_lifetime_mark(subject,subject_id,role,session_id,fp,key_id,kind,basis,ledger_hw) VALUES('ledger',?,'reported-child',NULL,?,?,'direct',NULL,NULL)")
  .run(w.seq(finishId), fpOf(fp), KEY)
const classify = (w: World, id: string) => w.db.query("UPDATE ledger SET data=json_set(data,'$.data.semantic_v1',json('{}')) WHERE id=?").run(id)

type Ask = Partial<Omit<TimelineInput, "session" | "self" | "child" | "identity" | "entry" | "remember">> & { owner?: OwnerRead; sealed?: (fact: TimelineEntryTarget) => string | undefined }
const table: Array<DispatchPosition> = []
function ask(w: World, o: Ask = {}): TimelineAnswer {
  const boundary = o.boundary ?? w.boundary()
  const seals = new Map<string, string>()
  const tracking = o.tracking ?? true
  return w.hist.sessionRetainedTimeline({
    session: X, self: { handle: w.x.handle, title: "Fix cache expiry" }, boundary, limit: o.limit ?? 50,
    ...(o.after ? { after: o.after } : {}), key: "owner-key", tracking, fingerprints: o.fingerprints ?? { status: "on", keyId: KEY }, ...(tracking || o.subject ? { subject: o.subject ?? w.x.subject } : {}),
    child: id => w.children.get(id)?.subject,
    reads: o.reads ?? { owner: o.owner ?? { status: "admitted", lifetime: w.x.handle }, family: { status: "ok", members: w.members }, lookups: w.lookups(boundary) },
    generations: o.generations ?? w.guard(),
    identity: member => ({ handle: member.handle!, title: `Title of ${member.child.slice(-1)}` }),
    entry: o.sealed ?? (fact => { if (!seals.has(fact.record_id)) seals.set(fact.record_id, `e_${seals.size + 1}`); return seals.get(fact.record_id) }),
    remember: next => { table.push(next); return `c_${table.length - 1}` },
  })
}
const page = (answer: TimelineAnswer): TimelinePage => {
  if (answer.status !== "page") throw new Error(`expected a page, got ${answer.status}`)
  return answer.body
}
const kinds = (body: TimelinePage) => body.occurrences.map(o => o.occurrence === "note" ? `note:${o.child.title}` : (o.fact as { kind: string }).kind)
const startOf = (body: TimelinePage) => body.occurrences.flatMap(o => o.occurrence === "fact" && (o.fact as { kind: string }).kind === "tool-started" ? [o] : []).reverse()
const dispatchOf = (body: TimelinePage, index = 0) => (startOf(body)[index]!.fact as { dispatch: { outcome: unknown; reported_recipient: { handle: string; title: string } | null } }).dispatch
const notes = (body: TimelinePage) => body.occurrences.flatMap(o => o.occurrence === "note" ? [o] : [])
function recordedSkillRows(w: World, options: { extraFinish?: boolean; duplicateReceipt?: boolean } = {}) {
  const context = { work_scope: { task: "review", tags: ["server"] } }
  const common = { tool: "skill", message_id: "skill-message", call_id: "skill-call", correlation_key: "skill-key",
    observer_epoch: "skill-epoch", input_digest: "a".repeat(64), capture_gap: false, ...context }
  const start = rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(10),
    action: "action-1", node: "task-1", data: { phase: "started", ...common } })
  const finish = rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(11),
    action: "action-1", node: "task-1", data: { phase: "finished", ...common, status: "completed", attribution: "captured-at-start", start_id: start } })
  const receipt = () => rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(12),
    action: "action-1", node: "task-1", data: { phase: "skill-load-result", skill_id: "review-skill", message_id: "skill-message",
      call_id: "skill-call", work_scope: { tags: ["server"], task: "review" } } })
  const receiptID = receipt()
  if (options.extraFinish) rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(13),
    action: "action-1", node: "task-1", data: { phase: "finished", ...common, status: "completed", attribution: "captured-at-start", start_id: start } })
  if (options.duplicateReceipt) receipt()
  return { start, finish, receiptID }
}

describe("owner-private recorded skill association", () => {
  test("projects only the exact stored request onto its subagent phases, including an error finish", () => {
    const w = open()
    try {
      w.admitX()
      const started = at(10, () => w.store.startObservation(actor(X), callData("started", "requested-error"), undefined, "Reviewer"))
      expect(w.db.query("SELECT requested_subagent FROM timeline_subagent_request WHERE start_id=?").get(started.id)).toEqual({ requested_subagent: "Reviewer" })
      rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(11),
        data: callData("finished", "requested-error", { status: "error", attribution: "captured-at-start", start_id: started.id }) })
      at(12, () => w.store.startObservation(actor(X), callData("started", "requested-alone"), undefined, "Researcher"))
      rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(13),
        data: callData("started", "legacy-unrecorded") })
      rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(14),
        data: { ...callData("started", "not-subagent"), tool: "read" } })
      rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(15),
        data: callData("finished", "unmatched-finish", { attribution: "captured-at-start", start_id: "missing" }) })

      const body = page(ask(w, { tracking: false, fingerprints: { status: "off" } }))
      const subagents = body.occurrences.filter(occurrence => occurrence.occurrence === "fact")
        .map(occurrence => occurrence as { fact: { kind: string; tool?: string; status?: string }; requested_subagent?: string | null })
        .filter(occurrence => occurrence.fact.tool === "subagent")
      expect(subagents).toHaveLength(5)
      // Newest first: the unmatched finish, the legacy start, the lone request, then the errored call's finish and its start.
      expect(subagents.map(occurrence => occurrence.requested_subagent)).toEqual([null, null, "Researcher", "Reviewer", "Reviewer"])
      expect(subagents[3]!.fact.status).toBe("error")
      const ordinaryTool = body.occurrences.find(occurrence => occurrence.occurrence === "fact" && "tool" in occurrence.fact && occurrence.fact.tool === "read")!
      expect(Object.hasOwn(ordinaryTool, "requested_subagent")).toBe(false)
      expect(body.family).toBe("links")
      expect(body.occurrences).toHaveLength(6)
      expect(body.occurrences.filter(occurrence => occurrence.occurrence === "note")).toHaveLength(0)
    } finally { w.close() }
  })

  test("withdrawn or changed request metadata invalidates a continuation that consumed the old name", () => {
    for (const replacement of [null, "Research"]) {
      const w = open()
      try {
        w.admitX()
        const started = at(10, () => w.store.startObservation(actor(X), callData("started", `stale-${replacement}`), undefined, "Reviewer"))
        rawRow(w, { session: X, kind: "claim", agent: "fixture-engineer", at: iso(9), data: { statement: "earlier" } })
        const first = page(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1 }))
        expect((first.occurrences[0] as { requested_subagent: string }).requested_subagent).toBe("Reviewer")
        const position = table.at(-1)!
        if (replacement === null) w.db.query("DELETE FROM timeline_subagent_request WHERE start_id=?").run(started.id)
        else w.db.query("UPDATE timeline_subagent_request SET requested_subagent=? WHERE start_id=?").run(replacement, started.id)
        expect(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1, after: position }).status).toBe("changed")
      } finally { w.close() }
    }
  })

  test("a finish carries its off-page start name and invalidates that consumed association when it changes", () => {
    const w = open()
    try {
      w.admitX()
      const started = at(10, () => w.store.startObservation(actor(X), callData("started", "off-page-name"), undefined, "Reviewer"))
      rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(20),
        data: callData("finished", "off-page-name", { attribution: "captured-at-start", start_id: started.id }) })
      rawRow(w, { session: X, kind: "claim", agent: "fixture-engineer", at: iso(5), data: { statement: "before" } })
      const first = page(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1 }))
      expect((first.occurrences[0] as { fact: { kind: string }; requested_subagent: string }).fact.kind).toBe("tool-finished")
      expect((first.occurrences[0] as { requested_subagent: string }).requested_subagent).toBe("Reviewer")
      const position = table.at(-1)!
      w.db.query("UPDATE timeline_subagent_request SET requested_subagent='Research' WHERE start_id=?").run(started.id)
      expect(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1, after: position }).status).toBe("changed")
    } finally { w.close() }
  })

  test("off-page rows return only exact version digests; complete facts are hydrated only for the selected page", () => {
    const w = open()
    try {
      w.admitX()
      const { start, finish, receiptID } = recordedSkillRows(w)
      w.allReads.length = 0
      const body = page(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1 }))
      const versionReads = w.allReads.filter(read => read.mode === "iterate")
      expect(versionReads).toHaveLength(1)
      expect(versionReads[0]!.sql).toContain("SELECT seq,id,data,octet_length(data) AS bytes")
      expect(JSON.parse(versionReads[0]!.params[2] as string)).toEqual([w.seq(start), w.seq(finish), w.seq(receiptID)])
      const bodyReads = w.allReads.filter(read => read.mode === "all" && /SELECT seq,id,kind,data,octet_length\(data\) AS bytes FROM ledger/.test(read.sql))
      expect(bodyReads).toHaveLength(1)
      expect(JSON.parse(bodyReads[0]!.params[2] as string)).toEqual([w.seq(receiptID)]) // newest first: the page is the receipt, the other two are off-page
      expect((body.occurrences[0] as { fact: { kind: string } }).fact.kind).toBe("skill-loaded")
    } finally { w.close() }
  })

  test("associates across raw pages and emits the exact receipt label", () => {
    const w = open()
    try {
      w.admitX()
      recordedSkillRows(w)
      const entry = (fact: TimelineEntryTarget) => `entry-${w.seq(fact.record_id)}`
      // Newest first the rows are the receipt, the finish and the start. Two per page: the finish ends page one with its start still off-page.
      const body = page(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 2, sealed: entry }))
      expect(body.occurrences).toHaveLength(2)
      expect(Object.keys(body)).toEqual(["session", "scope", "tracking", "family", "occurrences", "continuation"])
      expect(JSON.stringify(body)).toContain('"recorded_skill":"review-skill"')
      const finishPhase = body.occurrences[1] as { fact: { kind: string; entry: string }; paired_entry: string | null; recorded_skill: string | null }
      expect(finishPhase.fact.kind).toBe("tool-finished")
      expect(finishPhase.paired_entry).toBeNull() // the finish is the earlier member in display order
      expect(finishPhase.recorded_skill).toBe("review-skill")
      const next = page(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 2, after: table.at(-1), sealed: entry }))
      const startPhase = next.occurrences[0] as { fact: { kind: string }; paired_entry: string | null; recorded_skill: string | null }
      expect(startPhase.fact.kind).toBe("tool-started")
      expect(startPhase.paired_entry).toBe(finishPhase.fact.entry) // the later member, usually the start, points back to its mate on the earlier page
      expect(startPhase.recorded_skill).toBe("review-skill")
    } finally { w.close() }
  })

  test("does not associate an orphan extra finish or a duplicate exact receipt", () => {
    for (const options of [{ extraFinish: true }, { duplicateReceipt: true }]) {
      const w = open()
      try {
        w.admitX()
        recordedSkillRows(w, options)
        const body = page(ask(w, { tracking: false, fingerprints: { status: "off" } }))
        const phases = body.occurrences.filter(o => o.occurrence === "fact" && "recorded_skill" in o) as Array<{ recorded_skill: string | null }>
        expect(phases.length).toBeGreaterThanOrEqual(2)
        expect(phases.every(phase => phase.recorded_skill === null)).toBe(true)
      } finally { w.close() }
    }
  })

  test("paired_entry sits on the later member in display order: usually the start, and the finish when a clock set-back puts the start first", () => {
    for (const [name, startAt, finishAt, later] of [["natural", 10, 20, "tool-started"], ["set-back", 20, 10, "tool-finished"]] as const) {
      const w = open()
      try {
        w.admitX()
        const key = { tool: "edit", message_id: "reverse-message", call_id: "reverse-call", correlation_key: "reverse-key",
          observer_epoch: "reverse-epoch", input_digest: "b".repeat(64) }
        const start = rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(startAt),
          data: { phase: "started", ...key, capture_gap: false } })
        rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(finishAt),
          data: { phase: "finished", ...key, status: "completed", attribution: "captured-at-start", start_id: start } })
        const entry = (fact: TimelineEntryTarget) => `entry-${w.seq(fact.record_id)}`
        const upper = page(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1, sealed: entry }))
        const earlier = upper.occurrences[0] as { fact: { kind: string; entry: string }; paired_entry: string | null }
        expect([name, earlier.fact.kind === later]).toEqual([name, false])
        expect(earlier.paired_entry).toBeNull()
        const lower = page(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1, after: table.at(-1), sealed: entry }))
        const after = lower.occurrences[0] as { fact: { kind: string }; paired_entry: string | null }
        expect([name, after.fact.kind]).toEqual([name, later])
        expect(after.paired_entry).toBe(earlier.fact.entry)
      } finally { w.close() }
    }
  })

  test("an equal-time pair: the later member in display order is the one with the larger seq", () => {
    const w = open()
    try {
      w.admitX()
      const key = { tool: "edit", message_id: "tie-message", call_id: "tie-call", correlation_key: "tie-key", observer_epoch: "tie-epoch", input_digest: "c".repeat(64) }
      const start = rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(10), data: { phase: "started", ...key, capture_gap: false } })
      rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(10),
        data: { phase: "finished", ...key, status: "completed", attribution: "captured-at-start", start_id: start } })
      const entry = (fact: TimelineEntryTarget) => `entry-${w.seq(fact.record_id)}`
      const body = page(ask(w, { tracking: false, fingerprints: { status: "off" }, sealed: entry }))
      const phases = body.occurrences as Array<{ tied: boolean; fact: { kind: string; entry: string }; paired_entry: string | null }>
      expect(phases.map(phase => [phase.fact.kind, phase.tied, phase.paired_entry])).toEqual([["tool-started", true, null], ["tool-finished", true, phases[0]!.fact.entry]])
    } finally { w.close() }
  })

  test("changed receipt association invalidates a consumed phase even when the family read is unavailable", () => {
    const w = open()
    try {
      w.admitX()
      recordedSkillRows(w)
      const reads = { owner: { status: "admitted" as const, lifetime: w.x.handle }, family: { status: "failed" as const },
        lookups: { status: "failed" as const } }
      page(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1, reads }))
      const after = table.at(-1)
      expect(after).toBeDefined()
      rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(14),
        action: "action-1", node: "task-1", data: { phase: "skill-load-result", skill_id: "review-skill",
          message_id: "skill-message", call_id: "skill-call", work_scope: { task: "review", tags: ["server"] } } })
      expect(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1, after, reads }).status).toBe("changed")
    } finally { w.close() }
  })

  test("a competing later finish invalidates the consumed phase pair despite unavailable family reads", () => {
    const w = open()
    try {
      w.admitX()
      const { start } = recordedSkillRows(w)
      const reads = { owner: { status: "admitted" as const, lifetime: w.x.handle }, family: { status: "failed" as const },
        lookups: { status: "failed" as const } }
      page(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1, reads }))
      const after = table.at(-1)
      expect(after).toBeDefined()
      rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(14),
        action: "action-1", node: "task-1", data: { phase: "finished", tool: "skill", message_id: "skill-message", call_id: "skill-call",
          correlation_key: "skill-key", observer_epoch: "skill-epoch", input_digest: "a".repeat(64), status: "completed",
          attribution: "captured-at-start", start_id: start, work_scope: { task: "review", tags: ["server"] } } })
      expect(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1, after, reads }).status).toBe("changed")
    } finally { w.close() }
  })

  test("a same-length receipt edit invalidates a consumed label from the same stored boundary", () => {
    const w = open()
    try {
      w.admitX()
      const { receiptID } = recordedSkillRows(w)
      const reads = { owner: { status: "admitted" as const, lifetime: w.x.handle }, family: { status: "failed" as const },
        lookups: { status: "failed" as const } }
      page(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1, reads }))
      const after = table.at(-1)
      expect(after).toBeDefined()
      w.db.query("UPDATE ledger SET data=json_set(data,'$.data.skill_id',?) WHERE id=?").run("review-skilx", receiptID)
      expect(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 1, after, reads }).status).toBe("changed")
    } finally { w.close() }
  })
})

/** Every page of one chain, by the continuation the `remember` callback stored. */
function walk(w: World, o: Ask = {}) {
  const pages: TimelinePage[] = []
  let after: DispatchPosition | undefined
  for (let guard = 0; guard < 100; guard++) {
    const body = page(ask(w, { ...o, ...(after ? { after } : {}), reads: o.reads }))
    pages.push(body)
    if (body.continuation === null) return pages
    after = table[Number(body.continuation.slice(2))]
  }
  throw new Error("the chain did not end")
}

describe("the merged page (ARS-025 section 3)", () => {
  test("one normal answer: facts, a tied pair, a bound recipient with its outcome, notes only for unbound children, exact key sets and nothing private", () => {
    const w = open()
    try {
      w.admitX()
      claim(w, 0, "Plan the fix")
      call(w, 10, "a", { id: "ses_c" })
      claim(w, 20, "Cache fixed"); claim(w, 20, "Tests pass")
      w.addChild("ses_c", ms(10.5))   // the reported recipient: its note yields to the bound link (ADR-013 rule 1)
      w.addChild("ses_d", ms(30))     // dated note
      w.addChild("ses_e", null)       // undated note
      const body = page(ask(w))
      expect(kinds(body)).toEqual(["note:Title of d", "claim", "claim", "tool-finished", "tool-started", "claim", "note:Title of e"])
      expect(Object.keys(body)).toEqual(["session", "scope", "tracking", "family", "occurrences", "continuation"])
      expect(body).toMatchObject({ scope: "retained", tracking: true, family: "links", continuation: null, session: { handle: w.x.handle, title: "Fix cache expiry" } })
      expect(body.occurrences.map(o => [o.dated, o.tied, o.attribution])).toEqual([
        [true, false, null], [true, true, "best-effort"], [true, true, "best-effort"], [true, false, "best-effort"], [true, false, "best-effort"], [true, false, "best-effort"], [false, false, null]])
      const recipient = w.children.get("ses_c")!.handle
      expect(dispatchOf(body)).toEqual({ outcome: "completed", reported_recipient: { handle: recipient, title: "Title of c" } })
      expect(Object.keys(dispatchOf(body))).toEqual(["outcome", "reported_recipient"])
      // Newest first: the note, two tied claims, the finish, the start, the first claim and the undated note.
      expect((body.occurrences[3] as { fact: { dispatch: unknown } }).fact.dispatch).toBeNull()
      expect(Object.keys(body.occurrences[4]!)).toEqual(["occurrence", "dated", "tied", "attribution", "fact", "paired_entry", "recorded_skill", "requested_subagent"])
      expect((body.occurrences[4] as { requested_subagent: string | null }).requested_subagent).toBeNull()
      expect((body.occurrences[3] as { paired_entry: string | null }).paired_entry).toBeNull() // the finish is the earlier member in display order
      expect((body.occurrences[4] as { paired_entry: string | null }).paired_entry).toBe((body.occurrences[3] as { fact: { entry: string } }).fact.entry) // the start points at its finish
      expect((body.occurrences[3] as { recorded_skill: string | null }).recorded_skill).toBeNull()
      expect(notes(body).map(n => [n.created_at, n.child.handle])).toEqual([[iso(30), w.children.get("ses_d")!.handle], [null, w.children.get("ses_e")!.handle]])
      expect(Object.keys(notes(body)[0]!)).toEqual(["occurrence", "dated", "tied", "attribution", "created_at", "child"])
      expect(Object.keys((body.occurrences[4] as { fact: object }).fact)).toEqual(["kind", "recorded_at", "agent", "entry", "tool", "dispatch"])
      // OC-003: no native ID, ledger position, record ID, digest, key or fingerprint reaches the wire.
      const wire = JSON.stringify(body)
      expect(wire).not.toMatch(/ses_|"seq"|record_id|sha256|call-a|msg-a|key-a|FPSENT/)
      expect(wire.match(/[0-9a-f]{64}/g)!.every(handle => [...w.children.values(), w.x].some(known => known.handle === handle))).toBe(true)
    } finally { w.close() }
  })

  test("the answer is a pure read: repeating it gives the same bytes and writes nothing, in the ledger or in the private marks", () => {
    const w = open()
    try {
      w.admitX(); claim(w, 0, "Plan"); call(w, 10, "a", { id: "ses_c" }); w.addChild("ses_c", ms(10.5)); w.addChild("ses_d", ms(30))
      const dump = () => JSON.stringify([w.db.query("SELECT * FROM ledger ORDER BY seq").all(), w.db.query("SELECT * FROM session_lifetime_mark ORDER BY subject,subject_id,role").all()])
      const before = dump(), boundary = w.boundary()
      const first = JSON.stringify(ask(w, { boundary })), again = JSON.stringify(ask(w, { boundary }))
      expect(again).toBe(first)
      expect(dump()).toBe(before)
    } finally { w.close() }
  })

  test("without tracking nothing is attributed, bound or read from the marks: the outcome is still sent, every recipient is null and the child keeps its note", () => {
    const w = open()
    try {
      w.admitX(); claim(w, 0, "Earlier lifetime", PREVIOUS); claim(w, 1, "Plan"); call(w, 10, "a", { id: "ses_c" }); w.addChild("ses_c", ms(10.5))
      expect(w.hist.sessionTimelineCandidates({ session: X, boundary: w.boundary(), tracking: false })).toEqual({ status: "available", candidates: [] })
      const body = page(ask(w, { tracking: false, subject: w.x.subject, reads: { owner: { status: "admitted", lifetime: w.x.handle }, family: { status: "ok", members: w.members }, lookups: { status: "ok", results: [] } } }))
      expect(body.tracking).toBe(false)
      expect(body.occurrences.every(o => o.attribution === null)).toBe(true)
      // No fingerprint can tell an earlier lifetime's row apart, so it is shown (an exclusion needs a comparable mark).
      expect(kinds(body)).toEqual(["tool-finished", "note:Title of c", "tool-started", "claim", "claim"]) // the note sits at its own creation time
      expect(dispatchOf(body)).toEqual({ outcome: "completed", reported_recipient: null })
    } finally { w.close() }
  })

  test("a Store without the private tables reads as unestablished: facts and notes show, nothing is attributed or looked up, and nothing throws", () => {
    const w = open({ marks: false })
    try {
      w.admitX(); at(0, () => w.store.record(actor(X), undefined, { kind: "claim", statement: "Plan" })); w.addChild("ses_c", ms(5))
      expect(w.hist.sessionTimelineCandidates({ session: X, boundary: w.boundary(), tracking: true })).toEqual({ status: "available", candidates: [] })
      const body = page(ask(w))
      expect(body.occurrences.map(o => [o.occurrence, o.attribution])).toEqual([["note", null], ["fact", "provisional"]])
    } finally { w.close() }
  })
})

describe("exclusion before pairing and key counts (ARS-023 B1, examples Y1 to Y7, over real rows)", () => {
  type Variant = { name: string; before?: (w: World) => void; after?: (w: World) => void; bound: boolean; outcome: "completed" | null; shownStarts: number; shownFinishes: number }
  const duplicate = (w: World, seconds: number, over: Record<string, unknown>, marks?: { author: ReturnType<typeof ev> }) =>
    at(seconds, () => w.store.startObservation(actor(X), callData("started", "a", { correlation_key: "other-key", ...over }), marks))
  const variants: Variant[] = [
    { name: "Y1 no other row with the key", bound: true, outcome: "completed", shownStarts: 1, shownFinishes: 1 },
    { name: "Y2 a start of X's previous lifetime carries the key: different, so outside J(b), and not shown", bound: true, outcome: "completed", shownStarts: 1, shownFinishes: 1,
      before: w => { duplicate(w, 4, {}, { author: ev(PREVIOUS) }) } },
    { name: "Y2 a finish of X's previous lifetime carries the key: different, so outside J(b), and not shown", bound: true, outcome: "completed", shownStarts: 1, shownFinishes: 1,
      before: w => {
        const stray = at(4, () => w.store.finishObservation(actor(X), callData("finished", "a", { correlation_key: "old-key" }), true, true))!
        writeSessionMarks(w.connection, [{ subject: "ledger", subjectId: w.seq(stray.id), role: "author", sessionId: X, fp: fpOf(PREVIOUS), keyId: KEY, kind: "direct", basis: "none" }])
      } },
    { name: "Y3 a classified (protected) start carries the key: not a fact", bound: true, outcome: "completed", shownStarts: 1, shownFinishes: 1,
      before: w => { classify(w, duplicate(w, 4, {}, { author: ev(CURRENT) }).id) } },
    { name: "Y4 a malformed finish carries the key: not a fact", bound: true, outcome: "completed", shownStarts: 1, shownFinishes: 1,
      after: w => { rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(40), data: { ...callData("finished", "a"), status: "bogus" } }) } },
    { name: "Y5 an unpaired finish of the same call (eligible, unestablished) rejects the key; the outcome stays completed", bound: false, outcome: "completed", shownStarts: 1, shownFinishes: 2,
      after: w => { at(40, () => w.store.finishObservation(actor(X), callData("finished", "a"), true, true, { copy: true })) } },
    { name: "Y6 an unmarked start of the same call (eligible, unestablished) rejects the key", bound: false, outcome: "completed", shownStarts: 2, shownFinishes: 1,
      after: w => { duplicate(w, 40, {}) } },
  ]
  for (const v of variants) {
    test(v.name, () => {
      const w = open()
      try {
        w.admitX()
        v.before?.(w) // an earlier lifetime's rows come first in the ledger: history [B, A], never [A, B, A]
        claim(w, 0, "Plan")
        call(w, 10, "a", { id: "ses_c" })
        v.after?.(w)
        w.addChild("ses_c", ms(10.5))
        const body = page(ask(w))
        expect(dispatchOf(body)).toEqual({ outcome: v.outcome, reported_recipient: v.bound ? { handle: w.children.get("ses_c")!.handle, title: "Title of c" } : null })
        expect(notes(body).length).toBe(v.bound ? 0 : 1)
        expect(body.occurrences.filter(o => o.occurrence === "fact" && (o.fact as { kind: string }).kind === "tool-started").length).toBe(v.shownStarts)
        expect(body.occurrences.filter(o => o.occurrence === "fact" && (o.fact as { kind: string }).kind === "tool-finished").length).toBe(v.shownFinishes)
      } finally { w.close() }
    })
  }

  test("Y6 outcome: a second start with the SAME correlation key is not unique, so the host outcome is unknown as well", () => {
    const w = open()
    try {
      w.admitX(); call(w, 10, "a", { id: "ses_c" })
      at(40, () => w.store.startObservation(actor(X), callData("started", "a"))) // same key: Loom may record it, the journal may not pair it
      w.addChild("ses_c", ms(10.5))
      const body = page(ask(w))
      expect(dispatchOf(body, 0)).toEqual({ outcome: null, reported_recipient: null })
      expect(notes(body).length).toBe(1)
    } finally { w.close() }
  })

  test("Y7 revocation: a conflict that arrives after the base read (history A, B, A) unbinds the call and qualifies everything, never the other way round", () => {
    const w = open()
    try {
      w.admitX(); claim(w, 0, "Plan"); call(w, 10, "a", { id: "ses_c" }); w.addChild("ses_c", ms(10.5))
      const b = w.boundary()
      const lookups = w.lookups(b)
      expect(lookups.status === "ok" && lookups.results.length).toBe(1) // base selection looked it up: row-local conditions only
      expect(dispatchOf(page(ask(w, { boundary: b })))).toMatchObject({ reported_recipient: { handle: w.children.get("ses_c")!.handle } })
      claim(w, 50, "Other lifetime", PREVIOUS); claim(w, 51, "Back to the first fingerprint", CURRENT)
      const revoked = page(ask(w, { boundary: b, reads: { owner: { status: "admitted", lifetime: w.x.handle }, family: { status: "ok", members: w.members }, lookups } }))
      expect(dispatchOf(revoked)).toEqual({ outcome: "completed", reported_recipient: null })
      expect(revoked.occurrences.filter(o => o.occurrence === "fact").every(o => o.attribution === "provisional")).toBe(true)
      expect(notes(revoked).map(n => [n.attribution, n.child.handle])).toEqual([["provisional", w.children.get("ses_c")!.handle]]) // a known replacement of X
      expect(kinds(revoked)).toEqual(["tool-finished", "note:Title of c", "tool-started", "claim"]) // the rows after b are not here
    } finally { w.close() }
  })

  test("a finish matched exactly to its start takes the start's class, never its own copied mark; an unmatched finish is judged by its own", () => {
    const w = open()
    try {
      w.admitX(); const { finished } = call(w, 10, "a", { id: "ses_c" }); w.addChild("ses_c", ms(10.5))
      // A delayed finish whose copied mark reads as another lifetime's: it is still the start's finish (ARS-024 section 7.1), so it stays matched and bound.
      w.db.query("UPDATE session_lifetime_mark SET fp=? WHERE subject='ledger' AND subject_id=? AND role='author'").run(fpOf(PREVIOUS), w.seq(finished.id))
      const bound = page(ask(w))
      expect(bound.occurrences.filter(o => o.occurrence === "fact").map(o => o.attribution)).toEqual(["best-effort", "best-effort"])
      expect(dispatchOf(bound).reported_recipient).not.toBeNull()
      // Equal fingerprints alone never join two records: with the pairing broken (another input), the finish is its own record and its own mark decides.
      const unmatched = at(30, () => w.store.finishObservation(actor(X), callData("finished", "b"), true, true, { copy: true }))!
      writeSessionMarks(w.connection, [{ subject: "ledger", subjectId: w.seq(unmatched.id), role: "author", sessionId: X, fp: fpOf(PREVIOUS), keyId: KEY, kind: "direct", basis: "none" }])
      expect(unmatched.data.start_id).toBeUndefined()
      const shown = page(ask(w)).occurrences.filter(o => o.occurrence === "fact")
      expect(shown).toHaveLength(2) // the unmatched finish is a different lifetime's row: not sent
    } finally { w.close() }
  })

  test("different-lifetime, protected and malformed rows are never sent and never make a tie: the current row at the same time is not tied", () => {
    const w = open()
    try {
      w.admitX()
      const earlier = claim(w, 5, "Earlier lifetime", PREVIOUS)
      const hidden = claim(w, 5, "Protected", CURRENT)
      classify(w, hidden.id)
      rawRow(w, { session: X, kind: "claim", agent: "fixture-engineer", at: iso(5), data: { statement: 7 } })
      claim(w, 5, "Current", CURRENT)
      const body = page(ask(w))
      expect(earlier.id).not.toBe(hidden.id)
      expect(body.occurrences).toHaveLength(1)
      expect(body.occurrences[0]).toMatchObject({ occurrence: "fact", tied: false, attribution: "best-effort", fact: { kind: "claim", excerpt: "Current" } })
    } finally { w.close() }
  })
})

describe("exact call control, repeated calls and the lifetime of the reported child", () => {
  test("two calls with identical text keep their own destinations, and a host result applies only to exactly its pair", () => {
    const w = open()
    try {
      w.admitX(); call(w, 10, "a", { id: "ses_c" }); call(w, 20, "b", { id: "ses_d" }); w.addChild("ses_c", ms(10.5)); w.addChild("ses_d", ms(20.5)); w.addChild("ses_e", ms(25))
      const body = page(ask(w))
      expect(startOf(body).map((_, i) => dispatchOf(body, i).reported_recipient?.handle)).toEqual([w.children.get("ses_c")!.handle, w.children.get("ses_d")!.handle])
      expect(notes(body).map(n => n.child.handle)).toEqual([w.children.get("ses_e")!.handle])
      // A result that names a candidate by anything but its full identity binds nothing: here the second call's status is not the finish's (a malformed
      // result, built through the one test-only helper) and, separately, its finish is not the paired finish.
      const b = w.boundary()
      for (const tweak of [(identity: CandidateIdentity) => malformedStatus(identity, "error"), (identity: CandidateIdentity) => ({ ...identity, finishId: `${identity.finishId}-other` })]) {
        const wrong = page(ask(w, { reads: { owner: { status: "admitted", lifetime: w.x.handle }, family: { status: "ok", members: w.members },
          lookups: w.lookups(b, identity => identity.callId === "call-b" ? tweak(identity) : identity) } }))
        expect(startOf(wrong).map((_, i) => dispatchOf(wrong, i).reported_recipient?.handle ?? null)).toEqual([w.children.get("ses_c")!.handle, null])
        // The unbound call's child is back in the sequence, in its own place by creation time.
        expect(notes(wrong).map(n => n.child.handle)).toEqual([w.children.get("ses_e")!.handle, w.children.get("ses_d")!.handle])
      }
    } finally { w.close() }
  })

  test("a reported-child mark of the child's previous lifetime is different, so the call is unbound and the child keeps its note; the matching mark binds", () => {
    const w = open()
    try {
      w.admitX(); call(w, 10, "a", { id: "ses_c", fp: 22 }); w.addChild("ses_c", ms(10.5), 21)
      const stale = page(ask(w))
      expect(dispatchOf(stale).reported_recipient).toBeNull()
      expect(notes(stale)).toHaveLength(1)
      const w2 = open()
      try {
        w2.admitX(); call(w2, 10, "a", { id: "ses_c", fp: 21 }); w2.addChild("ses_c", ms(10.5), 21)
        expect(dispatchOf(page(ask(w2))).reported_recipient).not.toBeNull()
      } finally { w2.close() }
    } finally { w.close() }
  })

  test("a call whose finish has no reported-child mark is never a candidate and stays unbound", () => {
    const w = open()
    try {
      w.admitX(); call(w, 10, "a"); w.addChild("ses_c", ms(10.5))
      expect(w.hist.sessionTimelineCandidates({ session: X, boundary: w.boundary(), tracking: true })).toEqual({ status: "available", candidates: [] })
      const body = page(ask(w))
      expect(dispatchOf(body)).toEqual({ outcome: "completed", reported_recipient: null })
      expect(notes(body)).toHaveLength(1)
    } finally { w.close() }
  })

  test("a failed call stays visible with its error and is never attributed: with every mark present it is no candidate and its child keeps the note; a completed call beside it still binds", () => {
    const w = open()
    try {
      w.admitX()
      call(w, 10, "a", { id: "ses_c" }, {}, { status: "error" }); call(w, 20, "b", { id: "ses_d" })
      w.addChild("ses_c", ms(10.5)); w.addChild("ses_d", ms(20.5))
      const b = w.boundary()
      // The base selection offers the host exactly one candidate, the completed call: a failed call is never asked about.
      const offered = w.hist.sessionTimelineCandidates({ session: X, boundary: b, tracking: true })
      expect(offered.status === "available" && offered.candidates.map(identity => identity.callId)).toEqual(["call-b"])
      const body = page(ask(w, { boundary: b }))
      expect(startOf(body).map((_, i) => dispatchOf(body, i))).toEqual([
        { outcome: "error", reported_recipient: null },
        { outcome: "completed", reported_recipient: { handle: w.children.get("ses_d")!.handle, title: "Title of d" } }])
      expect(notes(body).map(n => n.child.handle)).toEqual([w.children.get("ses_c")!.handle])
    } finally { w.close() }
  })

  test("a child whose own history recurs (fingerprints 21, 23, 21) has a conflict: an equal reported-child mark is then unestablished, never matched", () => {
    const w = open()
    try {
      w.admitX(); call(w, 10, "a", { id: "ses_c", fp: 21 })
      claim(w, 2, "c under its first lifetime", 21, "ses_c"); claim(w, 3, "c under another lifetime", 23, "ses_c"); claim(w, 4, "c under the first again", 21, "ses_c")
      w.addChild("ses_c", ms(10.5), 21)
      const body = page(ask(w))
      expect(dispatchOf(body).reported_recipient).toBeNull()
      expect(notes(body)).toHaveLength(1)
    } finally { w.close() }
  })

  test("a child admission that is not its ID's last generation cannot match; one that names another Session is the caller's bug", () => {
    const w = open()
    try {
      w.admitX(); call(w, 10, "a", { id: "ses_c", fp: 21 })
      w.addChild("ses_c", ms(10.5), 20) // c's first generation: another lifetime's fingerprint
      // Another answer supersedes it (T4: another creation time and fingerprint). The family carries the CURRENT handle; marks can now tell the two apart.
      const replaced = w.subject(w.issue("ses_c", ms(10.5) + 1, ev(21), w.boundary()), ev(21))
      w.members.splice(0, 1, { child: "ses_c", lifetime: replaced.handle, created: ms(10.5) + 1, handle: replaced.handle })
      const oldHandle = w.children.get("ses_c")!.handle
      expect(w.registry.current(oldHandle)).toBe(false)
      // The admission handed in is a reference resolved from the OLD handle: it names a generation that is not c's last.
      w.children.set("ses_c", { handle: oldHandle, subject: { reference: w.registry.resolve(oldHandle)!, cur: ev(21) } })
      const stale = page(ask(w))
      expect(dispatchOf(stale).reported_recipient).toBeNull()
      expect(notes(stale).map(n => n.child.handle)).toEqual([replaced.handle])
      // With the current admission the same rows and the same mark do bind: only the generation differs.
      w.children.set("ses_c", replaced)
      expect(dispatchOf(page(ask(w))).reported_recipient?.handle).toBe(replaced.handle)
      // An admission that names another Session is a caller bug, never an answer.
      w.children.set("ses_c", w.subject(w.issue("ses_other", 1, ev(25), w.boundary()), ev(25)))
      expect(() => ask(w)).toThrow(/another Session/)
    } finally { w.close() }
  })

  test("a child replaced with the SAME fingerprint across generations cannot be told apart by marks: the reported-child mark is unestablished (ARS-024 V7)", () => {
    const w = open()
    try {
      w.admitX(); call(w, 10, "a", { id: "ses_c", fp: 21 })
      w.addChild("ses_c", ms(10.5), 21)
      const replaced = w.subject(w.issue("ses_c", ms(10.5) + 1, ev(21), w.boundary()), ev(21))
      w.members.splice(0, 1, { child: "ses_c", lifetime: replaced.handle, created: ms(10.5) + 1, handle: replaced.handle })
      w.children.set("ses_c", replaced)
      expect(dispatchOf(page(ask(w))).reported_recipient).toBeNull()
    } finally { w.close() }
  })
})

describe("paging: more than 50 notes and ties (ARS-025 sections 3 and 5)", () => {
  test("130 notes beside a bound call give 50, 50, 33 occurrences in order, family mode fixed on every page, no repeat and no loss", () => {
    const w = open()
    try {
      w.admitX(); claim(w, 0, "Plan"); call(w, 10, "a", { id: "ses_c0" })
      w.addChild("ses_c0", ms(10.5)) // bound: its note yields to the call's link
      for (let i = 1; i <= 130; i++) w.addChild(`ses_c${i}`, ms(100 + i))
      table.length = 0
      const pages = walk(w)
      expect(pages.map(p => p.occurrences.length)).toEqual([50, 50, 33]) // claim, start, finish and 130 notes
      expect(new Set(pages.map(p => p.family))).toEqual(new Set(["links"]))
      expect(pages.map(p => p.continuation === null)).toEqual([false, false, true])
      expect(pages.map(p => p.continuation)).toEqual(["c_0", "c_1", null])
      const shown = pages.flatMap(notes)
      expect(shown).toHaveLength(130)
      expect(new Set(shown.map(n => n.child.handle)).size).toBe(130)
      expect(shown.map(n => n.created_at)).toEqual(shown.map(n => n.created_at).sort().reverse()) // newest first
      expect(shown.every(n => n.dated && !n.tied)).toBe(true)
      expect(pages.flatMap(p => p.occurrences).filter(o => o.occurrence === "fact")).toHaveLength(3)
    } finally { w.close() }
  })

  test("a tie group longer than a page is split, each part is tied, and the continuation binds the whole group", () => {
    const w = open()
    try {
      w.admitX(); claim(w, 0, "Plan")
      for (let i = 0; i < 60; i++) w.addChild(`ses_t${i}`, ms(100))
      table.length = 0
      const pages = walk(w)
      // Newest first the group of 60 comes before the older claim and alone fills a page from its first row, so it is split from the start.
      expect(pages.map(p => p.occurrences.length)).toEqual([50, 11])
      expect(pages.flatMap(p => p.occurrences).slice(0, 60).every(o => o.tied && o.dated)).toBe(true)
      expect(pages[1]!.occurrences.at(-1)).toMatchObject({ occurrence: "fact", tied: false })
      expect(table[0]!.sequence.group).toBeDefined() // the first page ends INSIDE the group, so the continuation binds the whole group
      expect(table[0]!.upper).toEqual({ upperSeq: w.boundary(), head: [0, ms(100)] })
      // A tie member that appears under that continuation is a changed read, never a splice. It is a note, so the fixed edge never leaves it out.
      w.addChild("ses_t_late", ms(100))
      expect(ask(w, { after: table[0]! })).toEqual({ status: "changed" })
    } finally { w.close() }
  })

  test("a fact recorded after the first page is left out when it is strictly newer, appears in its place when older than the boundary, and changes the read inside the consumed range", () => {
    const w = open()
    try {
      w.admitX(); for (let i = 0; i < 5; i++) claim(w, i * 10, `Claim ${i}`)
      table.length = 0
      const first = page(ask(w, { limit: 2 }))
      expect(first.occurrences.map(o => (o as unknown as { fact: { excerpt: string } }).fact.excerpt)).toEqual(["Claim 4", "Claim 3"])
      const after = table[0]!
      claim(w, 90, "Much newer") // added after the first page and strictly newer than its first row: left out, so More still continues
      const next = page(ask(w, { limit: 2, after }))
      expect(next.occurrences.map(o => (o as unknown as { fact: { excerpt: string } }).fact.excerpt)).toEqual(["Claim 2", "Claim 1"])
      claim(w, 5, "Squeezed in below the boundary") // older than the boundary: it appears in its place
      expect(page(ask(w, { limit: 5, after })).occurrences.map(o => (o as unknown as { fact: { excerpt: string } }).fact.excerpt)).toEqual(["Claim 2", "Claim 1", "Squeezed in below the boundary", "Claim 0"])
      claim(w, 35, "Squeezed in before the boundary") // newer than the boundary but not newer than the head: inside the consumed range
      expect(ask(w, { limit: 2, after })).toEqual({ status: "changed" })
    } finally { w.close() }
  })

  test("repeated appends of one unrelated fact before every More still reach the end of a chain of 120 occurrences, nothing repeated and nothing newer shown", () => {
    const w = open()
    try {
      w.admitX(); for (let i = 0; i < 120; i++) claim(w, i, `Claim ${i}`)
      table.length = 0
      const seen: string[] = []
      let after: DispatchPosition | undefined
      for (let step = 0; step < 10; step++) {
        const body = page(ask(w, { limit: 50, ...(after ? { after } : {}) }))
        seen.push(...body.occurrences.map(o => (o as unknown as { fact: { excerpt: string } }).fact.excerpt))
        if (body.continuation === null) break
        after = table[Number(body.continuation.slice(2))]
        claim(w, 1000 + step, `Unrelated ${step}`) // one new committed fact, added after the first page and newer than everything
      }
      expect(seen).toEqual(Array.from({ length: 120 }, (_, i) => `Claim ${119 - i}`))
      expect(table.every(position => position.upper.upperSeq === table[0]!.upper.upperSeq)).toBe(true) // the edge never moves
    } finally { w.close() }
  })

  // Related appends over a real Store (ARS-025 section 3.3): a fact the edge would leave out is still never hidden when it changes something already shown.
  describe("a related append is a changed read, an unrelated one is not", () => {
    /** Four older claims, then a skill call (start 10, finish 11): the first page of two is [finish, start], with the claims below it. */
    const scene = () => {
      const w = open()
      w.admitX(); for (let i = 0; i < 4; i++) claim(w, i, `Claim ${i}`)
      const common = { tool: "skill", message_id: "edge-message", call_id: "edge-call", correlation_key: "edge-key", observer_epoch: "edge-epoch", input_digest: "d".repeat(64), capture_gap: false }
      const start = rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(10), data: { phase: "started", ...common } })
      rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(11), data: { phase: "finished", ...common, status: "completed", attribution: "captured-at-start", start_id: start } })
      table.length = 0
      const first = page(ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 2 }))
      expect(first.occurrences.map(o => (o as unknown as { fact: { kind: string } }).fact.kind)).toEqual(["tool-finished", "tool-started"])
      return { w, after: table[0]!, common }
    }
    const more = (w: World, after: DispatchPosition) => ask(w, { tracking: false, fingerprints: { status: "off" }, limit: 2, after })

    test("control: an unrelated newer claim is left out and the chain reaches the older claims", () => {
      const { w, after } = scene()
      try {
        claim(w, 50, "Unrelated newer")
        expect(page(more(w, after)).occurrences.map(o => (o as unknown as { fact: { excerpt: string } }).fact.excerpt)).toEqual(["Claim 3", "Claim 2"])
      } finally { w.close() }
    })

    test("the receipt of a shown call, added after the first page and newer than it, is changed (the shown start would gain its recorded skill)", () => {
      const { w, after } = scene()
      try {
        rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(12), data: { phase: "skill-load-result", skill_id: "review-skill", message_id: "edge-message", call_id: "edge-call" } })
        expect(more(w, after)).toEqual({ status: "changed" })
      } finally { w.close() }
    })

    test("a second finish of a shown pair, added after the first page and newer than it, is changed (the pair would be defeated)", () => {
      const { w, after, common } = scene()
      try {
        const start = (w.db.query("SELECT id FROM ledger WHERE json_extract(data,'$.data.phase')='started'").get() as { id: string }).id
        rawRow(w, { session: X, kind: "observation", agent: "fixture-engineer", at: iso(13), data: { phase: "finished", ...common, status: "completed", attribution: "captured-at-start", start_id: start } })
        expect(more(w, after)).toEqual({ status: "changed" })
      } finally { w.close() }
    })

    test("a row that ties with the first row's time is inside the range already read, never left out: changed", () => {
      const { w, after } = scene()
      try {
        claim(w, 11, "Ties with the head") // same recorded time as the finish, a later seq
        expect(more(w, after)).toEqual({ status: "changed" })
      } finally { w.close() }
    })

    test("an edit of a shown row's stored bytes is not served as the same chain", () => {
      const { w, after } = scene()
      try {
        w.db.query("UPDATE ledger SET data=replace(data,'edge-call','edge-call2') WHERE json_extract(data,'$.data.phase')='finished'").run()
        expect(more(w, after).status).not.toBe("page")
      } finally { w.close() }
    })
  })
})

describe("late finish and the frozen cutoff (ARS-023 A2 P6, B8)", () => {
  test("a finish that commits between pages changes a shown outcome; at the frozen boundary the same continuation is untouched", () => {
    const w = open()
    try {
      w.admitX()
      const started = at(10, () => w.store.startObservation(actor(X), callData("started", "a"), { author: ev(CURRENT) }))
      w.reports.set("call-a", null)
      for (let i = 0; i < 3; i++) claim(w, i, `Claim ${i}`)
      const frozen = w.boundary()
      table.length = 0
      const first = page(ask(w, { boundary: frozen, limit: 2 }))
      expect(dispatchOf(first)).toEqual({ outcome: null, reported_recipient: null })
      const after = table[0]!
      const finished = at(30, () => w.store.finishObservation(actor(X), callData("finished", "a"), true, true, { copy: true }))!
      expect(finished.id).not.toBe(started.id)
      // The cutoff is frozen: the finish is beyond it, so the continuation reads the same rows and proceeds.
      expect(page(ask(w, { boundary: frozen, limit: 2, after })).occurrences.length).toBeGreaterThan(0)
      // A later read sees the finish. It is newer than the first page and added after it, so it is a candidate to leave out, but the call it finishes is
      // shown: the start's outcome would differ with it, which is a completed changed read (never a splice, never a page that hides it).
      expect(ask(w, { limit: 2, after })).toEqual({ status: "changed" })
    } finally { w.close() }
  })
})

describe("outcomes and the release guard (ARS-025 section 4.1 from step 5a; ARS-024 section 9)", () => {
  const family = (w: World): Pick<TimelineInput["reads"], "family"> => ({ family: { status: "ok", members: w.members } })
  const withOwner = (w: World, owner: OwnerRead): TimelineInput["reads"] => ({ owner, ...family(w), lookups: w.lookups(w.boundary()) })
  const chain = (w: World) => { w.admitX(); for (let i = 0; i < 4; i++) claim(w, i, `Claim ${i}`); w.addChild("ses_d", ms(10)); table.length = 0; page(ask(w, { limit: 2 })); return table[0]! }

  test("an owner read that failed: a later page is Interrupted while X's generation is current, and the journal rule once another answer superseded it; a first page is the journal rule", () => {
    const w = open()
    try {
      const after = chain(w)
      const failed: OwnerRead = { status: "failed" }
      expect(ask(w, { after, reads: withOwner(w, failed) })).toEqual({ status: "interrupted" }) // 5b
      expect(ask(w, { reads: withOwner(w, failed) })).toEqual({ status: "journal-rule" }) // 5b first page
      w.issue(X, ms(-100) + 1, ev(26), w.boundary()) // a known replacement of X: T4, so the request's handle is superseded
      expect(w.registry.current(w.x.handle)).toBe(false)
      expect(ask(w, { after, reads: withOwner(w, failed) })).toEqual({ status: "journal-rule" }) // step 6, never interrupted
    } finally { w.close() }
  })

  test("an admission that completed and refused X is the journal rule; one that admitted another lifetime of X than the chain's is a changed view", () => {
    const w = open()
    try {
      const after = chain(w)
      expect(ask(w, { after, reads: withOwner(w, { status: "lost" }) })).toEqual({ status: "journal-rule" }) // 5a
      expect(ask(w, { reads: withOwner(w, { status: "lost" }) })).toEqual({ status: "journal-rule" })
      expect(ask(w, { after, reads: withOwner(w, { status: "admitted", lifetime: "another-generation" }) })).toEqual({ status: "changed" })
    } finally { w.close() }
  })

  test("X's generation superseded at the release: X admitted gives a changed view, nothing of the page is released", () => {
    const w = open()
    try {
      chain(w)
      const superseded: GenerationGuard = { callerCurrent: () => false, handleCurrent: () => true }
      expect(ask(w, { generations: superseded })).toEqual({ status: "changed" })
    } finally { w.close() }
  })

  test("a family member's generation that is no longer last stops the page: unavailable on a first page, Interrupted on a later one, with no content either way", () => {
    const w = open()
    try {
      const after = chain(w)
      const stale = w.children.get("ses_d")!.handle
      w.issue("ses_d", ms(10) + 1, ev(27), w.boundary()) // T4 on a child: its old handle is superseded and must not be released
      expect(w.registry.current(stale)).toBe(false)
      expect(ask(w)).toEqual({ status: "unavailable" })
      expect(ask(w, { after })).toEqual({ status: "interrupted" })
    } finally { w.close() }
  })

  test("the journal unavailable inside the snapshot (classification not admitted): later page Interrupted, first page the plain unavailable body", () => {
    const w = open()
    try {
      const after = chain(w)
      const reads = withOwner(w, { status: "admitted", lifetime: w.x.handle }) // the host lookup ran at the base, before the schema moved
      w.connection.exec("CREATE TABLE schema_generation_probe(x)") // the schema generation moves: the classification must be admitted again
      expect(w.hist.sessionTimelineCandidates({ session: X, boundary: w.boundary(), tracking: true })).toEqual({ status: "unavailable" })
      expect(ask(w, { after, reads })).toEqual({ status: "interrupted" })
      expect(ask(w, { reads })).toEqual({ status: "unavailable" })
    } finally { w.close() }
  })

  test("a read that fails inside the snapshot (the marks, or the page bodies) is a failed L_f: Interrupted later, unavailable first, and a loss of X still outranks it", () => {
    const w = open()
    try {
      const after = chain(w)
      const reads = withOwner(w, { status: "admitted", lifetime: w.x.handle })
      table.length = 0
      for (const failing of [/FROM session_lifetime_mark AS m JOIN ledger/, /FROM json_each\(\?\)/, /FROM session_lifetime_mark AS m WHERE/]) {
        w.fail = failing
        expect(ask(w, { after, reads }), String(failing)).toEqual({ status: "interrupted" })
        expect(ask(w, { reads }), String(failing)).toEqual({ status: "unavailable" })
        expect(ask(w, { after, reads: { ...reads, owner: { status: "lost" } } }), String(failing)).toEqual({ status: "journal-rule" }) // precedence 1
        expect(ask(w, { after, reads: { ...reads, owner: { status: "failed" } } }), String(failing)).toEqual({ status: "interrupted" })
      }
      w.fail = undefined
      expect(table).toHaveLength(0) // a stopped answer stores no continuation
      expect(page(ask(w, { reads })).occurrences.length).toBeGreaterThan(0)
    } finally { w.close() }
  })

  test("an entry that cannot be sealed makes the whole page unavailable, and nothing is stored for a continuation", () => {
    const w = open()
    try {
      w.admitX(); for (let i = 0; i < 3; i++) claim(w, i, `Claim ${i}`)
      table.length = 0
      expect(ask(w, { limit: 2, sealed: () => undefined })).toEqual({ status: "unavailable" })
      expect(table).toHaveLength(0)
    } finally { w.close() }
  })

  test("the status mapping for answers the module cannot return fails closed (ARS-024 section 9, 'Statuses the module cannot return')", () => {
    const admitted: OwnerRead = { status: "admitted", lifetime: "g" }
    const rows: Array<[ReleasedAnswer["status"], OwnerRead, boolean, ReturnType<typeof stoppedAnswer>]> = [
      ["changed", admitted, false, "unavailable"], ["interrupted", admitted, false, "unavailable"], ["unavailable", admitted, true, "interrupted"],
      ["changed", admitted, true, "changed"], ["interrupted", admitted, true, "interrupted"], ["unavailable", admitted, false, "unavailable"],
      ["unavailable", { status: "failed" }, false, "journal-rule"], ["lost", admitted, false, "changed"], ["lost", { status: "lost" }, true, "journal-rule"],
      ["lost", { status: "failed" }, true, "journal-rule"], ["unavailable-plain", admitted, false, "unavailable"],
    ]
    for (const [status, owner, later, expected] of rows) expect(stoppedAnswer({ status } as Exclude<ReleasedAnswer, { status: "page" }>, owner, later), `${status} ${owner.status} ${later}`).toBe(expected)
  })

  test("input contracts are the caller's: a limit above a page, a boundary that is not a position, tracking without the subject, and a subject of another Session all throw without a value", () => {
    const w = open()
    try {
      w.admitX(); claim(w, 0, "Plan")
      const reads = withOwner(w, { status: "admitted", lifetime: w.x.handle })
      expect(() => ask(w, { limit: 51, reads })).toThrow(/limit/)
      expect(() => ask(w, { boundary: -1, reads })).toThrow(/boundary/)
      const other = w.subject(w.issue("ses_o", 1, ev(30), w.boundary()), ev(30)).subject
      expect(() => ask(w, { subject: other, reads })).toThrow(/another Session/)
      expect(() => w.hist.sessionRetainedTimeline({ ...({} as TimelineInput), session: X, boundary: 1, limit: 1, tracking: true })).toThrow(/fresh admission/)
    } finally { w.close() }
  })
})


describe("a child's recipient lifetime: the veto of ADR-014 section 7 at every finish position (authority 07228829; dispatcher answer 9e277aed)", () => {
  const replace = (w: World, id: string, created: number, cur: Evidence) => {
    const next = w.subject(w.issue(id, created, cur, w.boundary()), cur)
    const index = w.members.findIndex(member => member.child === id)
    w.members.splice(index, 1, { child: id, lifetime: next.handle, created, handle: next.handle })
    w.children.set(id, next)
    return next
  }
  const bound = (w: World) => dispatchOf(page(ask(w)))

  test("an equal-tag earlier generation vetoes a finish AFTER openHw: the call and the child's note stay, no recipient; the fresh classifier would bind it", () => {
    const w = open()
    try {
      w.admitX(); w.addChild("ses_c", ms(5), 21)
      const next = replace(w, "ses_c", ms(5) + 1, ev(21))
      const { finished } = call(w, 10, "a", { id: "ses_c", fp: 21 }) // written after the replacement was issued: its seq is beyond openHw
      expect(w.seq(finished.id)).toBeGreaterThan(next.subject.reference.generations[1]!.openHw!)
      const body = page(ask(w))
      expect(dispatchOf(body)).toEqual({ outcome: "completed", reported_recipient: null })
      expect(kinds(body)).toEqual(["tool-finished", "tool-started", "note:Title of c"]) // the note sits at the child's creation time
      expect(notes(body).map(n => n.child.handle)).toEqual([next.handle])
      // The same snapshot, mark and position: section 4's fresh table says matched; section 7's veto is what withholds it.
      const snapshot = prepareSession(next.subject.reference, ev(21), [])
      const mark = { fp: fpOf(21), keyId: KEY }
      const item = { eligible: true, position: { kind: "ledger", seq: w.seq(finished.id) }, mark } as const
      expect(classifyFresh(snapshot, item)).toBe("matched")
      expect(classifyRecipientLifetime(snapshot, mark)).toBe("unestablished")
      // Equal ID and generation number never stand for the same generation: a member whose handle is not the admission's own cannot match either.
      w.members.splice(0, 1, { ...w.members[0]!, handle: w.x.handle, lifetime: w.x.handle })
      expect(bound(w).reported_recipient).toBeNull()
    } finally { w.close() }
  })

  test("a generation whose OWN issuance is unknown, or an earlier one that is incomparable, vetoes even when the fresh read would be separable", () => {
    const wOwn = open()
    try {
      wOwn.admitX(); wOwn.addChild("ses_c", ms(5), 20)
      // g1 was issued with no fingerprint (an optional miss); the answer's fresh read later knows one that differs from g0's.
      const next = wOwn.subject(wOwn.issue("ses_c", ms(5) + 1, null, wOwn.boundary()), ev(21))
      wOwn.members.splice(0, 1, { child: "ses_c", lifetime: next.handle, created: ms(5) + 1, handle: next.handle }); wOwn.children.set("ses_c", next)
      call(wOwn, 10, "a", { id: "ses_c", fp: 21 })
      expect(bound(wOwn).reported_recipient).toBeNull()
    } finally { wOwn.close() }
    const wKey = open()
    try {
      wKey.admitX()
      // g0 was compared under ANOTHER key: marks cannot tell it from g1, whatever the fingerprints are.
      const otherKey: Evidence = { fp: fpOf(20), keyId: new Uint8Array(8).fill(9) }
      const first = wKey.subject(wKey.issue("ses_c", ms(5), otherKey, wKey.boundary()), otherKey)
      wKey.children.set("ses_c", first); wKey.members.push({ child: "ses_c", lifetime: first.handle, created: ms(5), handle: first.handle })
      replace(wKey, "ses_c", ms(5) + 1, ev(21))
      call(wKey, 10, "a", { id: "ses_c", fp: 21 })
      expect(bound(wKey).reported_recipient).toBeNull()
      expect(notes(page(ask(wKey)))).toHaveLength(1)
    } finally { wKey.close() }
  })

  test("a first-generation child and a separable replacement keep their match after openHw; a comparable unequal mark is different and never binds", () => {
    const first = open()
    try {
      first.admitX(); first.addChild("ses_c", ms(5), 21); call(first, 10, "a", { id: "ses_c", fp: 21 })
      expect(bound(first).reported_recipient).not.toBeNull()
      // Only the handle half of R7 is checkable here: a member carrying another handle than the admission's generation is not that admission.
      // That the admission came from THIS answer's own issuance is the owner's obligation (see `TimelineInput.child`) and is not tested here.
      // The call and the child's note are kept.
      first.members.splice(0, 1, { ...first.members[0]!, handle: first.x.handle, lifetime: first.x.handle })
      expect(bound(first).reported_recipient).toBeNull()
      expect(notes(page(ask(first)))).toHaveLength(1)
    } finally { first.close() }
    const unknown = open()
    try {
      // g0 whose own fingerprint is unknown is not separable, but the veto is for g >= 1 only: a first generation keeps its match.
      unknown.admitX()
      const g0 = unknown.subject(unknown.issue("ses_c", ms(5), null, unknown.boundary()), ev(21))
      unknown.children.set("ses_c", g0); unknown.members.push({ child: "ses_c", lifetime: g0.handle, created: ms(5), handle: g0.handle })
      call(unknown, 10, "a", { id: "ses_c", fp: 21 })
      expect(bound(unknown).reported_recipient).toEqual({ handle: g0.handle, title: "Title of c" })
    } finally { unknown.close() }
    const separable = open()
    try {
      separable.admitX(); separable.addChild("ses_c", ms(5), 20)
      const next = replace(separable, "ses_c", ms(5) + 1, ev(21)) // g0 = 20, g1 = 21: marks separate them
      call(separable, 10, "a", { id: "ses_c", fp: 21 })
      expect(bound(separable).reported_recipient).toEqual({ handle: next.handle, title: "Title of c" })
    } finally { separable.close() }
    const different = open()
    try {
      different.admitX(); different.addChild("ses_c", ms(5), 20)
      replace(different, "ses_c", ms(5) + 1, ev(21))
      call(different, 10, "a", { id: "ses_c", fp: 20 }) // the report names g0's fingerprint: comparable and unequal to g1
      expect(bound(different).reported_recipient).toBeNull()
    } finally { different.close() }
  })
})

describe("a note's epoch, conflict and qualification are part of the consumed prefix and every tie group (ADR-013 rules 4 and 5)", () => {
  const as = (w: World, fp: number): { subject: TimelineSubject } => ({ subject: { reference: w.x.subject.reference, cur: ev(fp) } })
  /** Three notes, X's own history written AFTER them, a first page of two notes, and the frozen boundary the chain continues at. */
  function firstPage(w: World, history: number[], fp: number) {
    w.admitX()
    for (let i = 0; i < 3; i++) w.addChild(`ses_n${i}`, ms(10 + i))
    history.forEach((mark, i) => claim(w, -100 - i, `history ${i}`, mark)) // older than the notes, so the first page of two is two notes
    const frozen = w.boundary()
    table.length = 0
    const first = page(ask(w, { boundary: frozen, limit: 2, ...as(w, fp) }))
    return { first, frozen, after: table[0]! }
  }
  const next = (w: World, frozen: number, after: DispatchPosition, fp: number) => ask(w, { boundary: frozen, limit: 2, after, ...as(w, fp) })

  test("qualification alone: X becomes a known replacement between pages, so the consumed notes change and the continuation is a changed read", () => {
    const w = open()
    try {
      const { first, frozen, after } = firstPage(w, [2], 2) // history [2], current 2: no replacement
      expect(notes(first).map(n => n.attribution)).toEqual([null, null])
      expect(page(next(w, frozen, after, 2)).occurrences.length).toBeGreaterThan(0) // the same read continues
      expect(next(w, frozen, after, 4)).toEqual({ status: "changed" }) // current 4 differs from the last entry: the notes are now qualified
    } finally { w.close() }
  })

  test("conflict alone: the same epoch and qualification, but the current fingerprint now recurs, so the continuation is a changed read", () => {
    const w = open()
    try {
      const { first, frozen, after } = firstPage(w, [2, 3], 4) // history [2, 3], current 4: replacement, no conflict
      expect(notes(first).map(n => n.attribution)).toEqual(["provisional", "provisional"])
      expect(page(next(w, frozen, after, 4)).occurrences.length).toBeGreaterThan(0)
      expect(next(w, frozen, after, 2)).toEqual({ status: "changed" }) // current 2 equals an earlier entry: conflict, with epoch 1 and the qualification unchanged
    } finally { w.close() }
  })

  test("epoch alone: a direct mark that commits after the frozen cutoff adds a change but not a conflict, and the qualification stays: still a changed read", () => {
    const w = open()
    try {
      const { first, frozen, after } = firstPage(w, [9], 1) // history [9], current 1: replacement, epoch 0, no conflict
      expect(notes(first).map(n => n.attribution)).toEqual(["provisional", "provisional"])
      claim(w, 200, "a later change", 7) // [9, 7], current 1: epoch 1, still a replacement, still no conflict
      expect(w.boundary()).toBeGreaterThan(frozen)
      expect(next(w, frozen, after, 1)).toEqual({ status: "changed" })
    } finally { w.close() }
  })

  test("a tie group longer than a page binds the same evidence: the continuation inside the group changes with the qualification", () => {
    const w = open()
    try {
      w.admitX()
      for (let i = 0; i < 60; i++) w.addChild(`ses_t${i}`, ms(100))
      claim(w, -200, "history", 2) // older than the group, so the group comes first and fills the page
      const frozen = w.boundary()
      table.length = 0
      page(ask(w, { boundary: frozen, limit: 50, ...as(w, 2) }))
      const after = table[0]!
      expect(after.sequence.group).toBeDefined() // ended inside the tie group
      expect(page(ask(w, { boundary: frozen, limit: 50, after, ...as(w, 2) })).occurrences.length).toBe(11) // ten notes and the matched claim
      expect(ask(w, { boundary: frozen, limit: 50, after, ...as(w, 4) })).toEqual({ status: "changed" })
    } finally { w.close() }
  })

  test("the sequence itself compares the evidence: a note whose epoch, conflict or qualification differs is another occurrence", () => {
    const children = (evidence: { epoch: number | null; conflict: boolean | null; qualified: boolean }) => [0, 1, 2].map(i => ({ child: `c${i}`, lifetime: "L", created: 10 + i, evidence }))
    const base = { epoch: 0, conflict: false, qualified: false }
    const first = readOccurrencePage({ facts: [], children: children(base) }, undefined, 2)
    if (first.status !== "page" || first.next === null) throw new Error("fixture")
    expect(readOccurrencePage({ facts: [], children: children(base) }, first.next, 2).status).toBe("page")
    for (const changed of [{ ...base, epoch: 1 }, { ...base, conflict: true }, { ...base, qualified: true }, { epoch: null, conflict: null, qualified: false }]) {
      expect(readOccurrencePage({ facts: [], children: children(changed) }, first.next, 2), JSON.stringify(changed)).toEqual({ status: "changed" })
    }
    expect(() => readOccurrencePage({ facts: [], children: children({ epoch: -1, conflict: false, qualified: false }) }, undefined, 2)).toThrow(/note evidence/)
  })
})

describe("the confirmed key decides the history: missing current, stale-only and mixed keys, and off (ADR-014 d6bf809 sections 2 and 4)", () => {
  const OLD = new Uint8Array(8).fill(9)
  const asNull = (w: World): TimelineSubject => ({ reference: w.x.subject.reference, cur: null })
  /** A claim of X whose author mark was computed under another key: what K lost or replaced leaves behind. */
  const claimUnder = (w: World, seconds: number, statement: string, fp: number, keyId: Uint8Array) =>
    at(seconds, () => w.store.record(actor(X), undefined, { kind: "claim", statement }, { provenance: "explicit", author: { fp: fpOf(fp), keyId } }))
  const noteLabels = (body: TimelinePage) => notes(body).map(n => n.attribution)

  test("a missing current fingerprint keeps the epoch the marks under the confirmed key show; an empty history shows none", () => {
    const w = open()
    try {
      w.admitX(); claim(w, 1, "an earlier lifetime", 9); claim(w, 2, "a later lifetime", 7); w.addChild("ses_c", ms(30))
      const body = page(ask(w, { subject: asNull(w) }))
      expect(noteLabels(body)).toEqual(["provisional"])
      expect(body.occurrences.filter(o => o.occurrence === "fact").every(o => o.attribution === "provisional")).toBe(true)
    } finally { w.close() }
    const clean = open()
    try {
      clean.admitX(); claim(clean, 1, "one lifetime", 9); clean.addChild("ses_c", ms(30))
      expect(noteLabels(page(ask(clean, { subject: asNull(clean) })))).toEqual([null])
    } finally { clean.close() }
  })

  test("stale-only: marks under a lost key are incomparable, so they qualify nothing and change nothing, with the current read present or missing", () => {
    for (const subject of [undefined, "null"] as const) {
      const w = open()
      try {
        w.admitX(); for (let i = 0; i < 3; i++) w.addChild(`ses_n${i}`, ms(10 + i))
        claimUnder(w, -100, "old key A", 9, OLD); claimUnder(w, -101, "old key B", 7, OLD) // epoch 1 under the OLD key only
        const as = subject ? { subject: asNull(w) } : {}
        const frozen = w.boundary()
        table.length = 0
        expect(noteLabels(page(ask(w, { boundary: frozen, limit: 2, ...as })))).toEqual([null, null])
        const after = table[0]!
        claimUnder(w, -102, "old key C", 5, OLD) // a further old-key change is invisible to the confirmed key
        expect(page(ask(w, { boundary: frozen, limit: 2, after, ...as })).occurrences.length).toBeGreaterThan(0)
      } finally { w.close() }
    }
  })

  test("mixed keys: only the confirmed key's entries count, so a replacement under it qualifies even when the old key shows none, and the old key's never does", () => {
    const w = open()
    try {
      w.admitX(); w.addChild("ses_c", ms(30))
      claimUnder(w, 1, "old key A", 9, OLD); claimUnder(w, 2, "old key B", 7, OLD) // a replacement under the old key
      claim(w, 3, "confirmed key", 4) // one entry under the confirmed key
      expect(noteLabels(page(ask(w, { subject: asNull(w) })))).toEqual([null])
      claim(w, 4, "confirmed key, changed", 6) // now [4, 6] under the confirmed key
      expect(noteLabels(page(ask(w, { subject: asNull(w) })))).toEqual(["provisional"])
    } finally { w.close() }
  })

  test("off: nothing is read or attributed; tracking without a confirmed key is the caller's bug, never a guessed one", () => {
    const w = open()
    try {
      w.admitX(); claim(w, 1, "history", 9); claim(w, 2, "history", 7); call(w, 10, "a", { id: "ses_c" }); w.addChild("ses_c", ms(10.5))
      const body = page(ask(w, { tracking: false, subject: w.x.subject, fingerprints: { status: "off" }, reads: { owner: { status: "admitted", lifetime: w.x.handle }, family: { status: "ok", members: w.members }, lookups: { status: "ok", results: [] } } }))
      expect(body.tracking).toBe(false)
      expect(body.occurrences.every(o => o.attribution === null)).toBe(true)
      expect(dispatchOf(body).reported_recipient).toBeNull()
      expect(() => ask(w, { fingerprints: { status: "off" } })).toThrow(/confirmed fingerprint key/)
    } finally { w.close() }
  })

  test("a current fingerprint under another key than the confirmed one is not this instance's read: it classifies nothing, for X and for a child", () => {
    const w = open()
    try {
      w.admitX(); claim(w, 1, "history", 1); call(w, 10, "a", { id: "ses_c" }); const c = w.addChild("ses_c", ms(10.5))
      expect(dispatchOf(page(ask(w))).reported_recipient).not.toBeNull() // control: the same rows bind under the confirmed key
      w.children.set("ses_c", { handle: c.handle, subject: { reference: c.subject.reference, cur: { fp: fpOf(21), keyId: OLD } } })
      expect(dispatchOf(page(ask(w))).reported_recipient).toBeNull()
      const foreign: TimelineSubject = { reference: w.x.subject.reference, cur: { fp: fpOf(CURRENT), keyId: OLD } }
      expect(page(ask(w, { subject: foreign })).occurrences.filter(o => o.occurrence === "fact").every(o => o.attribution === "provisional")).toBe(true)
    } finally { w.close() }
    // The case that matters: everything is under the lost key (the marks AND the stale current read), which would match if it were accepted.
    const stale = open()
    try {
      stale.admitX(); claimUnder(stale, 1, "old key", CURRENT, OLD)
      const { finished } = call(stale, 10, "a", { id: "ses_c" }); stale.addChild("ses_c", ms(10.5))
      stale.db.query("UPDATE session_lifetime_mark SET key_id=? WHERE subject='ledger' AND subject_id=? AND role='reported-child'").run(OLD, stale.seq(finished.id))
      const c = stale.children.get("ses_c")!
      stale.children.set("ses_c", { handle: c.handle, subject: { reference: c.subject.reference, cur: { fp: fpOf(21), keyId: OLD } } })
      const foreignX: TimelineSubject = { reference: stale.x.subject.reference, cur: { fp: fpOf(CURRENT), keyId: OLD } }
      const body = page(ask(stale, { subject: foreignX }))
      expect(dispatchOf(body).reported_recipient).toBeNull()
      expect(body.occurrences.filter(o => o.occurrence === "fact" && (o.fact as { kind: string }).kind === "claim").map(o => o.attribution)).toEqual(["provisional"])
    } finally { w.close() }
  })

  test("the evidence is part of the note's identity: a read that lost the current fingerprint is not the read that had it", () => {
    const w = open()
    try {
      w.admitX(); for (let i = 0; i < 3; i++) w.addChild(`ses_n${i}`, ms(10 + i))
      claim(w, -100, "one", 9); claim(w, -101, "two", 7)
      const frozen = w.boundary()
      table.length = 0
      page(ask(w, { boundary: frozen, limit: 2 })) // current 1: history [9, 7] is a replacement with epoch 1, no conflict
      const after = table[0]!
      expect(page(ask(w, { boundary: frozen, limit: 2, after, subject: asNull(w) })).occurrences.length).toBeGreaterThan(0) // same evidence without the current read
    } finally { w.close() }
  })
})

describe("recipientLifetime has no position and its veto is independent (ARS-023 18d1d54 D27 R1 to R10)", () => {
  type Row = { subjectId: number; fp: number; keyId?: Uint8Array }
  const direct = (id: string, rows: Row[]) => rows.map(row => ({ subject: "ledger", subjectId: row.subjectId, role: "author", sessionId: id, kind: "direct", fp: fpOf(row.fp), keyId: row.keyId ?? KEY, basis: "none", ledgerHw: null }))
  /** The child's registry reference after one issuance per entry (each a new creation time, so each a new generation), and the prepared snapshot. */
  function snapshot(gens: Array<Evidence>, cur: Evidence, marks: Row[] = []) {
    const w = open()
    try {
      let last!: Admitted
      gens.forEach((evidence, index) => { last = w.subject(w.issue("ses_c", ms(5) + index, evidence, w.boundary() + index), evidence) })
      return prepareSession(last.subject.reference, cur, direct("ses_c", marks))
    } finally { w.close() }
  }
  const mark = (fp: number, keyId = KEY) => ({ fp: fpOf(fp), keyId })
  const A = ev(20), B = ev(21)

  test("R1 and R2: a first generation and a separable replacement match an equal mark; the earlier lifetime's mark is different", () => {
    expect(classifyRecipientLifetime(snapshot([A], A), mark(20))).toBe("matched")
    const sep = snapshot([A, B], B)
    expect(classifyRecipientLifetime(sep, mark(21))).toBe("matched")
    expect(classifyRecipientLifetime(sep, mark(20))).toBe("different")
  })

  test("R3: equal-tag generations A, B, A' are unestablished for an equal mark and different for a comparable unequal one, whatever the history", () => {
    const veto = snapshot([A, B, A], A)
    expect(classifyRecipientLifetime(veto, mark(20))).toBe("unestablished")
    expect(classifyRecipientLifetime(veto, mark(21))).toBe("different")
    // The veto does not depend on the history being established, empty or in conflict.
    for (const marks of [[], [{ subjectId: 5, fp: 20 }, { subjectId: 5, fp: 21 }], [{ subjectId: 5, fp: 20 }, { subjectId: 6, fp: 21 }, { subjectId: 7, fp: 20 }]] satisfies Row[][]) {
      const snap = snapshot([A, B, A], A, marks)
      expect(classifyRecipientLifetime(snap, mark(20)), JSON.stringify(marks)).toBe("unestablished")
      expect(classifyRecipientLifetime(snap, mark(21)), JSON.stringify(marks)).toBe("different")
    }
  })

  test("a generation whose own issuance is unknown, or an earlier one that is incomparable, is not sep(G): the fresh read does not lift the veto", () => {
    for (const gens of [[A, null], [{ fp: fpOf(20), keyId: new Uint8Array(8).fill(9) } as Evidence, B]]) {
      const snap = snapshot(gens, B)
      expect(classifyRecipientLifetime(snap, mark(21))).toBe("unestablished")
      expect(classifyRecipientLifetime(snap, mark(20))).toBe("different")
    }
  })

  test("R5 and R8: an unestablished or conflicted history gives unestablished for an equal mark and different for an unequal one; another key or no current read is unestablished", () => {
    const dup = snapshot([A], A, [{ subjectId: 5, fp: 20 }, { subjectId: 5, fp: 21 }])
    expect(classifyRecipientLifetime(dup, mark(20))).toBe("unestablished")
    expect(classifyRecipientLifetime(dup, mark(21))).toBe("different")
    const conflict = snapshot([A], A, [{ subjectId: 5, fp: 20 }, { subjectId: 6, fp: 21 }, { subjectId: 7, fp: 20 }])
    expect(classifyRecipientLifetime(conflict, mark(20))).toBe("unestablished")
    expect(classifyRecipientLifetime(conflict, mark(21))).toBe("different")
    expect(classifyRecipientLifetime(snapshot([A], A), mark(20, new Uint8Array(8).fill(9)))).toBe("unestablished")
    for (const probe of [mark(20), mark(21)]) expect(classifyRecipientLifetime(snapshot([A], null), probe)).toBe("unestablished")
  })

  test("R3 over a real Store: a finish before, AT and after openHw is unbound in all three, and the child keeps its one note", () => {
    const w = open()
    try {
      w.admitX()
      w.addChild("ses_c", ms(5), 21)
      const replace = (created: number, fp: number) => {
        const next = w.subject(w.issue("ses_c", created, ev(fp), w.boundary()), ev(fp))
        w.members.splice(0, 1, { child: "ses_c", lifetime: next.handle, created, handle: next.handle }); w.children.set("ses_c", next)
        return next
      }
      replace(ms(5) + 1, 30) // B
      call(w, 10, "before", { id: "ses_c", fp: 21 })
      const last = call(w, 20, "at", { id: "ses_c", fp: 21 })
      const a2 = replace(ms(5) + 2, 21) // A', equal tags to A: openHw is the ledger boundary now, which is the last finish's seq
      expect(a2.subject.reference.generations[2]!.openHw).toBe(w.seq(last.finished.id))
      call(w, 30, "after", { id: "ses_c", fp: 21 })
      const body = page(ask(w))
      expect(startOf(body).map((_, i) => dispatchOf(body, i).reported_recipient)).toEqual([null, null, null])
      expect(notes(body).map(n => n.child.handle)).toEqual([a2.handle])
      expect(startOf(body).map((_, i) => dispatchOf(body, i).outcome)).toEqual(["completed", "completed", "completed"])
    } finally { w.close() }
  })

  test("R10 (static): the reported-child mark is read by (subject, finish seq, role) and no position, openHw or fresh classifier feeds recipientLifetime", () => {
    const window = readFileSync(join(import.meta.dir, "..", "src", "session-window.ts"), "utf8")
    const body = window.slice(window.indexOf("export function classifyRecipientLifetime"), window.indexOf("// ---- links and controls"))
    expect(body.length).toBeGreaterThan(100)
    expect(classifyRecipientLifetime.length).toBe(2) // (snapshot, mark): there is no position or item to compare
    const code = body.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")
    for (const forbidden of [/position/i, /openHw/, /classifyFresh/, /downgrade/i, /numericPosition/]) expect(code, String(forbidden)).not.toMatch(forbidden)
    const timeline = readFileSync(join(import.meta.dir, "..", "src", "retained-timeline.ts"), "utf8")
    const recipient = timeline.slice(timeline.indexOf("const recipientClass"), timeline.indexOf("const released = releaseDispatchPage"))
    expect(recipient).toContain("marks.get(finish.seq)?.reported")
    expect(recipient.replace(/\/\/.*$/gm, "")).not.toMatch(/position|openHw|classifyFresh/i)
    expect(timeline).toContain("l.seq=m.subject_id") // the mark rows are joined to the Session's own facts by the finish seq, never by a child ID
  })
})

describe("failures outside the journal's own guards are failed reads, never exceptions, and the release precedence still holds (ARS-024 section 9)", () => {
  const withOwner = (w: World, owner: OwnerRead, lookups: LookupRead = w.lookups(w.boundary())): TimelineInput["reads"] => ({ owner, family: { status: "ok", members: w.members }, lookups })
  const lostGuard = (w: World): GenerationGuard => ({ callerCurrent: () => false, handleCurrent: handle => w.registry.current(handle) })
  /** X, a call that reported a child (so the child's own marks are read), a first page already served and the continuation of it. */
  function recipientChain(w: World) {
    w.admitX(); claim(w, 0, "Plan"); call(w, 10, "a", { id: "ses_c" }); w.addChild("ses_c", ms(10.5)); claim(w, 20, "Later one"); claim(w, 21, "Later two")
    table.length = 0
    expect(page(ask(w, { limit: 2 })).occurrences.length).toBeGreaterThan(0)
    return { after: table[0]!, reads: withOwner(w, { status: "admitted", lifetime: w.x.handle }) }
  }
  const childRead = (id: string) => (sql: string, params: unknown[]) => /m\.role='author' AND m\.kind='direct'/.test(sql) && params[0] === id
  const admitted = (w: World): OwnerRead => ({ status: "admitted", lifetime: w.x.handle })

  test("a read of ONLY the recipient child's marks fails: a first page is unavailable, a later page Interrupted, and no exception, page or continuation comes out", () => {
    const w = open()
    try {
      const { after, reads } = recipientChain(w)
      table.length = 0
      w.failRun = childRead("ses_c")
      expect(ask(w, { reads })).toEqual({ status: "unavailable" })
      expect(ask(w, { after, reads })).toEqual({ status: "interrupted" })
      expect(table).toHaveLength(0)
      w.failRun = undefined
      expect(page(ask(w, { after, reads })).occurrences.length).toBeGreaterThan(0) // the same continuation succeeds when the read does
    } finally { w.close() }
  })

  test("X's loss outranks a failed child read: a refused or superseded X is the journal rule or a changed view, never Interrupted", () => {
    const w = open()
    try {
      const { after, reads } = recipientChain(w)
      w.failRun = childRead("ses_c")
      expect(ask(w, { after, reads: { ...reads, owner: { status: "lost" } } })).toEqual({ status: "journal-rule" })
      expect(ask(w, { reads: { ...reads, owner: { status: "lost" } } })).toEqual({ status: "journal-rule" })
      expect(ask(w, { after, reads, generations: lostGuard(w) })).toEqual({ status: "changed" }) // X admitted, its generation superseded
      expect(ask(w, { reads: { ...reads, owner: { status: "failed" } } })).toEqual({ status: "journal-rule" }) // 5b on a first page
      expect(ask(w, { after, reads: { ...reads, owner: { status: "admitted", lifetime: "another" } } })).toEqual({ status: "changed" })
    } finally { w.close() }
  })

  test("a chain that never asked for recipients does not read a child: an outcomes-only continuation is unaffected by the child's failing read", () => {
    const w = open()
    try {
      w.admitX(); claim(w, 0, "Plan"); call(w, 10, "a", { id: "ses_c" }); w.addChild("ses_c", ms(10.5)); claim(w, 20, "Later one"); claim(w, 21, "Later two")
      const reads = withOwner(w, admitted(w), { status: "failed" }) // the optional host lookup failed: outcomes only
      table.length = 0
      page(ask(w, { limit: 2, reads }))
      w.failRun = childRead("ses_c")
      expect(page(ask(w, { after: table[0]!, reads })).occurrences.length).toBeGreaterThan(0)
    } finally { w.close() }
  })

  test("the snapshot itself failing to open is a failed read: unavailable or Interrupted, with the same precedence, and candidates are unavailable", () => {
    const w = open()
    try {
      const { after, reads } = recipientChain(w)
      table.length = 0
      w.failExec = /^SAVEPOINT loom_owner_(read|txn_\d+)$/ // the base read's snapshot and the final read's owned transaction alike
      expect(ask(w, { reads })).toEqual({ status: "unavailable" })
      expect(ask(w, { after, reads })).toEqual({ status: "interrupted" })
      expect(ask(w, { after, reads: { ...reads, owner: { status: "lost" } } })).toEqual({ status: "journal-rule" })
      expect(ask(w, { reads: { ...reads, owner: { status: "failed" } } })).toEqual({ status: "journal-rule" })
      expect(ask(w, { after, reads, generations: lostGuard(w) })).toEqual({ status: "changed" })
      expect(w.hist.sessionTimelineCandidates({ session: X, boundary: w.boundary(), tracking: true })).toEqual({ status: "unavailable" })
      expect(table).toHaveLength(0)
      w.failExec = undefined
      expect(page(ask(w, { after, reads })).occurrences.length).toBeGreaterThan(0)
    } finally { w.close() }
  })

  test("the final read's own owned transaction failing to open (ADR-016) is the same failed L_f, with X's loss and a stale generation still first, while the base read L0 still answers", () => {
    const w = open()
    try {
      const { after, reads } = recipientChain(w)
      table.length = 0
      const candidates = w.hist.sessionTimelineCandidates({ session: X, boundary: w.boundary(), tracking: true })
      w.failExec = /^SAVEPOINT loom_owner_txn_\d+$/
      expect(ask(w, { reads })).toEqual({ status: "unavailable" })
      expect(ask(w, { after, reads })).toEqual({ status: "interrupted" })
      expect(ask(w, { after, reads: { ...reads, owner: { status: "lost" } } })).toEqual({ status: "journal-rule" })
      expect(ask(w, { after, reads, generations: lostGuard(w) })).toEqual({ status: "changed" })
      expect(w.hist.sessionTimelineCandidates({ session: X, boundary: w.boundary(), tracking: true })).toEqual(candidates)
      expect(candidates.status).toBe("available")
      expect(table).toHaveLength(0)
      w.failExec = undefined
      expect(page(ask(w, { after, reads })).occurrences.length).toBeGreaterThan(0)
    } finally { w.close() }
  })

  test("an X that is not admitted reads nothing from the Store (ADR-016): no statement of any kind, for either verdict, on a first and a later page", () => {
    let hooked!: Hooked
    const w = open({ adapter: base => { hooked = hookedAdapter(base); return hooked.shared } })
    try {
      const { after, reads } = recipientChain(w)
      const cases: Array<[OwnerRead, boolean, string]> = [
        [{ status: "lost" }, false, "journal-rule"], [{ status: "lost" }, true, "journal-rule"],
        [{ status: "failed" }, false, "journal-rule"], [{ status: "failed" }, true, "interrupted"],
      ]
      const boundary = w.boundary() // the fixture's own read of the boundary is not the projection's
      for (const [owner, later, status] of cases) {
        hooked.trace.length = 0
        expect(ask(w, { boundary, ...(later ? { after } : {}), reads: { ...reads, owner } }), `${owner.status}${later ? ", later" : ""}`).toEqual({ status } as TimelineAnswer)
        expect(hooked.trace).toEqual([])
      }
      // The same request for an admitted X does read the Store, so the empty traces above are not an artifact of the fixture.
      hooked.trace.length = 0
      expect(page(ask(w, { boundary, after, reads })).occurrences.length).toBeGreaterThan(0)
      expect(hooked.trace.length).toBeGreaterThan(0)
    } finally { w.close() }
  })

  test("a broken contract is still the caller's bug while the Store is failing: it is thrown, never turned into an unavailable answer", () => {
    const w = open()
    try {
      const { reads } = recipientChain(w)
      w.failExec = /^SAVEPOINT loom_owner_(read|txn_\d+)$/
      expect(() => ask(w, { reads, limit: 51 })).toThrow(/limit/)
    } finally { w.close() }
  })
})

// ADR-016: the final read L_f is `Store.ownerRead`. The scenarios are the Confirmation's, run through the projection over a real WAL Store with a second connection as the writer.
ownerReadScenarios("retained Timeline final read", (): OwnerFixture => {
  let hooked!: Hooked
  const w = open({ adapter: base => { hooked = hookedAdapter(base); return hooked.shared } })
  const containment = spyContainment(w.store)
  w.admitX(); claim(w, 0, "Plan"); claim(w, 1, "Next")
  let input: Ask = {}
  const before = () => { const boundary = w.boundary(); input = { boundary, reads: { owner: { status: "admitted", lifetime: w.x.handle }, family: { status: "ok", members: w.members }, lookups: w.lookups(boundary) } } }
  before()
  return {
    file: join(w.dir, "ledger.sqlite"), hooked, store: w.store, containment,
    path: { before, run: () => ask(w, input), served: answer => expect(kinds(page(answer))).toEqual(["claim", "claim"]), refused: answer => expect(answer).toEqual({ status: "unavailable" }) },
    close: () => { try { w.close() } catch { rmSync(w.dir, { recursive: true, force: true }) } },
  }
})
