import { describe, expect, setSystemTime, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { CandidateIdentity, DispatchPosition, FamilyMember, LookupRead, OwnerRead } from "../src/dispatch-recipient.js"
import type { GenerationGuard, ReleasedAnswer } from "../src/dispatch-release.js"
import type { JournalFact } from "../src/retained-journal.js"
import { stoppedAnswer, type TimelineAnswer, type TimelineInput, type TimelinePage, type TimelineSubject } from "../src/retained-timeline.js"
import { installSessionMarkSchema, writeSessionMarks } from "../src/session-lifetime-marks.js"
import { createSessionRegistry, type Evidence, type IssueOutcome, type MarksSince } from "../src/session-registry.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store, type SQL } from "../src/store.js"
import { rawRow } from "./helpers/retained-owner.js"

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

let world: World
/** One disposable Store with the private mark tables, the real registry for every Session of the case, and what the native host would supply. */
class World {
  readonly dir = mkdtempSync(join(tmpdir(), "loom-retained-timeline-"))
  readonly db = new Database(join(this.dir, "ledger.sqlite"))
  readonly raw = sqliteConnection(this.db)
  /** A statement matching this fails on the real connection with an external I/O failure (the only thing faked), never inside the code under test. */
  fail: RegExp | undefined
  readonly connection: SQL = {
    get inTransaction() { return world.raw.inTransaction },
    exec: sql => this.raw.exec(sql),
    prepare: sql => { if (this.fail?.test(sql)) throw Object.assign(new Error("injected"), { code: "SQLITE_IOERR", errno: 10 }); return this.raw.prepare(sql) },
  }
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

  constructor(options: { marks?: boolean } = {}) {
    world = this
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
const open = (options: { marks?: boolean } = {}) => new World(options)

const claim = (w: World, seconds: number, statement: string, fp = CURRENT, session = X) =>
  at(seconds, () => w.store.record(actor(session), undefined, { kind: "claim", statement }, { provenance: "explicit", author: ev(fp) }))
/** One call: a start at `seconds`, its paired finish a second later and, when a child is named, the reported-child mark the dispatch capture writes. */
function call(w: World, seconds: number, id: string, child?: { id: string; fp?: number }, startOver: Record<string, unknown> = {}) {
  const started = at(seconds, () => w.store.startObservation(actor(X), callData("started", id, startOver), { author: ev(CURRENT) }))
  const finished = at(seconds + 1, () => w.store.finishObservation(actor(X), callData("finished", id), true, true, { copy: true }))!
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

type Ask = Partial<Omit<TimelineInput, "session" | "self" | "child" | "identity" | "entry" | "remember">> & { owner?: OwnerRead; sealed?: (fact: JournalFact) => string | undefined }
const table: Array<DispatchPosition> = []
function ask(w: World, o: Ask = {}): TimelineAnswer {
  const boundary = o.boundary ?? w.boundary()
  const seals = new Map<string, string>()
  const tracking = o.tracking ?? true
  return w.hist.sessionRetainedTimeline({
    session: X, self: { handle: w.x.handle, title: "Fix cache expiry" }, boundary, limit: o.limit ?? 50,
    ...(o.after ? { after: o.after } : {}), key: "owner-key", tracking, ...(tracking || o.subject ? { subject: o.subject ?? w.x.subject } : {}),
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
const startOf = (body: TimelinePage) => body.occurrences.flatMap(o => o.occurrence === "fact" && (o.fact as { kind: string }).kind === "tool-started" ? [o] : [])
const dispatchOf = (body: TimelinePage, index = 0) => (startOf(body)[index]!.fact as { dispatch: { outcome: unknown; reported_recipient: { handle: string; title: string } | null } }).dispatch
const notes = (body: TimelinePage) => body.occurrences.flatMap(o => o.occurrence === "note" ? [o] : [])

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
      expect(kinds(body)).toEqual(["claim", "tool-started", "tool-finished", "claim", "claim", "note:Title of d", "note:Title of e"])
      expect(Object.keys(body)).toEqual(["session", "scope", "tracking", "family", "occurrences", "continuation"])
      expect(body).toMatchObject({ scope: "retained", tracking: true, family: "links", continuation: null, session: { handle: w.x.handle, title: "Fix cache expiry" } })
      expect(body.occurrences.map(o => [o.dated, o.tied, o.attribution])).toEqual([
        [true, false, "best-effort"], [true, false, "best-effort"], [true, false, "best-effort"], [true, true, "best-effort"], [true, true, "best-effort"], [true, false, null], [false, false, null]])
      const recipient = w.children.get("ses_c")!.handle
      expect(dispatchOf(body)).toEqual({ outcome: "completed", reported_recipient: { handle: recipient, title: "Title of c" } })
      expect(Object.keys(dispatchOf(body))).toEqual(["outcome", "reported_recipient"])
      expect((body.occurrences[2] as { fact: { dispatch: unknown } }).fact.dispatch).toBeNull()
      expect(notes(body).map(n => [n.created_at, n.child.handle])).toEqual([[iso(30), w.children.get("ses_d")!.handle], [null, w.children.get("ses_e")!.handle]])
      expect(Object.keys(body.occurrences[1]!)).toEqual(["occurrence", "dated", "tied", "attribution", "fact"])
      expect(Object.keys(notes(body)[0]!)).toEqual(["occurrence", "dated", "tied", "attribution", "created_at", "child"])
      expect(Object.keys((body.occurrences[1] as { fact: object }).fact)).toEqual(["kind", "recorded_at", "agent", "entry", "tool", "dispatch"])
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
      expect(kinds(body)).toEqual(["claim", "claim", "tool-started", "note:Title of c", "tool-finished"]) // the note sits at its own creation time
      expect(dispatchOf(body)).toEqual({ outcome: "completed", reported_recipient: null })
    } finally { w.close() }
  })

  test("a Store without the private tables reads as unestablished: facts and notes show, nothing is attributed or looked up, and nothing throws", () => {
    const w = open({ marks: false })
    try {
      w.admitX(); at(0, () => w.store.record(actor(X), undefined, { kind: "claim", statement: "Plan" })); w.addChild("ses_c", ms(5))
      expect(w.hist.sessionTimelineCandidates({ session: X, boundary: w.boundary(), tracking: true })).toEqual({ status: "available", candidates: [] })
      const body = page(ask(w))
      expect(body.occurrences.map(o => [o.occurrence, o.attribution])).toEqual([["fact", "provisional"], ["note", null]])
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
      expect(kinds(revoked)).toEqual(["claim", "tool-started", "note:Title of c", "tool-finished"]) // the rows after b are not here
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
      // A result that names a candidate by anything but its full identity binds nothing: here the second call's status is not the finish's.
      const b = w.boundary()
      const wrong = page(ask(w, { reads: { owner: { status: "admitted", lifetime: w.x.handle }, family: { status: "ok", members: w.members },
        lookups: w.lookups(b, identity => identity.callId === "call-b" ? { ...identity, status: "error" } : identity) } }))
      expect(startOf(wrong).map((_, i) => dispatchOf(wrong, i).reported_recipient?.handle ?? null)).toEqual([w.children.get("ses_c")!.handle, null])
      // The unbound call's child is back in the sequence, in its own place by creation time.
      expect(notes(wrong).map(n => n.child.handle)).toEqual([w.children.get("ses_d")!.handle, w.children.get("ses_e")!.handle])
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
      expect(shown.map(n => n.created_at)).toEqual(shown.map(n => n.created_at).sort())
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
      // The group alone is longer than a page: the page before it ends where it starts, and the group is split on its own pages.
      expect(pages.map(p => p.occurrences.length)).toEqual([1, 50, 10])
      expect(pages.flatMap(p => p.occurrences).slice(1).every(o => o.tied && o.dated)).toBe(true)
      expect(table[0]!.sequence.group).toBeUndefined()
      expect(table[1]!.sequence.group).toBeDefined() // the second page ends INSIDE the group, so the continuation binds the whole group
      // A tie member that appears under that continuation is a changed read, never a splice.
      w.addChild("ses_t_late", ms(100))
      const changed = ask(w, { after: table[1]! })
      expect(changed).toEqual({ status: "changed" })
    } finally { w.close() }
  })

  test("a fact recorded later than the boundary key continues the chain; one placed before it is a changed read", () => {
    const w = open()
    try {
      w.admitX(); for (let i = 0; i < 5; i++) claim(w, i * 10, `Claim ${i}`)
      table.length = 0
      const first = page(ask(w, { limit: 2 }))
      expect(first.occurrences).toHaveLength(2)
      const after = table[0]!
      claim(w, 90, "Much later")
      expect(page(ask(w, { limit: 2, after })).occurrences).toHaveLength(2) // E4: it sorts after the boundary key
      claim(w, 5, "Squeezed in before the boundary")
      expect(ask(w, { limit: 2, after })).toEqual({ status: "changed" })
    } finally { w.close() }
  })
})

describe("late finish and the frozen cutoff (ARS-023 A2 P6, B8)", () => {
  test("a finish that commits between pages changes a shown outcome; at the frozen boundary the same continuation is untouched", () => {
    const w = open()
    try {
      w.admitX()
      const started = at(10, () => w.store.startObservation(actor(X), callData("started", "a"), { author: ev(CURRENT) }))
      w.reports.set("call-a", null)
      for (let i = 0; i < 3; i++) claim(w, 20 + i, `Claim ${i}`)
      const frozen = w.boundary()
      table.length = 0
      const first = page(ask(w, { boundary: frozen, limit: 2 }))
      expect(dispatchOf(first)).toEqual({ outcome: null, reported_recipient: null })
      const after = table[0]!
      const finished = at(30, () => w.store.finishObservation(actor(X), callData("finished", "a"), true, true, { copy: true }))!
      expect(finished.id).not.toBe(started.id)
      // The cutoff is frozen: the finish is beyond it, so the continuation reads the same rows and proceeds.
      expect(page(ask(w, { boundary: frozen, limit: 2, after })).occurrences.length).toBeGreaterThan(0)
      // A later read sees the finish: the shown start's outcome differs, which is a completed changed read (never a splice).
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
