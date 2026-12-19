// The entry detail route's question link (`src/entry-question-link.ts`; ARS-024 section 9 rules 1 to 3 and section 6, ARS-025 section 4.1) over REAL components: the
// real Store with its private mark tables and real mark capture, the real retained journal projection, the real registry, the real entry handle codec and the real
// `createRootsSourceBridge` Store snapshot (`decide`). Only what the native host would supply is supplied: each Session's admission read (its id, creation time and current
// fingerprint, with the `observe()` pair the route takes before that read). Eligibility, marks and every class are read from the Store; nothing is hand-injected.
// Nothing is wired to a route, a handle table or the plugin, and no host, user data, network or key store is touched: a disposable SQLite file in a private temp directory.
import { afterEach, describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createEntryMarks, createEntryQuestionLinks, type EntryAnswer, type EntryQuestionInput, type QuestionWithheld } from "../src/entry-question-link.js"
import { RetainedJournal } from "../src/retained-journal.js"
import { createRootsSourceBridge } from "../src/roots-source-bridge.js"
import { createEntryHandles } from "../src/session-catalog.js"
import { installSessionMarkSchema, SESSION_LIFETIME_MARK_TABLE } from "../src/session-lifetime-marks.js"
import { createSessionRegistry, type AdmittedRead, type Evidence, type IssueOutcome, type SessionRegistry } from "../src/session-registry.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store, type RetirableSQL } from "../src/store.js"

const VIEWER = "ses_viewer" // X: answered the question and is the Session whose entry is opened
const ASKER = "ses_asker" // t: asked it
const KEY = new Uint8Array(8).fill(7)
const ev = (n: number): NonNullable<Evidence> => ({ fp: new Uint8Array(32).fill(n), keyId: KEY })
const A = 1, B = 2
const LINK_KEYS = ["session", "entry", "kind", "recorded_at"]
const actor = (session: string, agent = "fixture-engineer") => ({ session_id: session, agent })
const HEX64 = /^[0-9a-f]{64}$/

const worlds = new Set<World>()
afterEach(() => { for (const world of [...worlds]) world.close() })

class World {
  readonly dir = mkdtempSync(join(tmpdir(), "loom-entry-question-link-"))
  readonly path = join(this.dir, "ledger.sqlite")
  readonly db = new Database(this.path)
  /** The real adapter, below any `adapter` the test put in front of it. */
  readonly raw: RetirableSQL
  readonly connection: RetirableSQL
  readonly store: Store
  readonly abort = new AbortController()
  readonly bridge
  readonly registry: SessionRegistry
  readonly entries = createEntryHandles(this.abort.signal)
  private counter = 0
  private calls = 0
  /** How many times the bridge asked the Store for containment (an unconfirmed end of a transaction it began). */
  contained = 0

  constructor(options: { rows?: number; marks?: boolean; adapter?: (raw: RetirableSQL) => RetirableSQL } = {}) {
    // The real Store's own settings: WAL, so a writer on another connection is not blocked by a reader's snapshot.
    this.db.exec("PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL")
    this.raw = sqliteConnection(this.db)
    this.connection = options.adapter ? options.adapter(this.raw) : this.raw
    // The private objects move the schema generation, so they are installed into a stopped Store and the Store is opened again (`session-marks-private-state.ts`).
    new Store(this.connection)
    if (options.marks !== false) expect(installSessionMarkSchema(this.connection)).toBe("intact")
    this.store = new Store(this.connection)
    this.bridge = createRootsSourceBridge({ reader: () => undefined, projectID: "project", key: () => null, store: this.connection, contain: () => { this.contained++; return this.store.containUnclosedTransaction() } })
    this.registry = createSessionRegistry({ signal: this.abort.signal, ledgerBoundary: this.bridge.ledgerBoundary, mint: () => (++this.counter).toString(16).padStart(64, "0") })
    this.rows = options.rows
    worlds.add(this)
  }
  private readonly rows: number | undefined

  history(): Pick<Store["engineeringHistory"], "sessionEntry"> {
    if (this.rows === undefined) return this.store.engineeringHistory
    const retained = new RetainedJournal(this.store, this.connection, { rows: this.rows, page: 50 })
    return { sessionEntry: retained.entry.bind(retained) }
  }
  links(over: Partial<Parameters<typeof createEntryQuestionLinks>[0]> = {}, registry: SessionRegistry = this.registry) {
    return createEntryQuestionLinks({ registry, history: this.history(), entries: this.entries, source: this.bridge.source, marks: createEntryMarks(this.connection), tracking: true, ...over })
  }

  // ---- the ledger, through the Store's own write paths ----
  /** A multi-choice question of `asker` to `destination`, its author mark `fp` (none when null). */
  ask(asker: string, destination: string, fp: number | null) {
    return this.store.collaboration.ask(actor(asker, "architect"), undefined, { question: "Which cache policy?", session_id: destination, blocking: false,
      context: "QUESTION-CONTEXT", context_attachments: ["notes/attached.md"], answer_type: "multi-choice",
      choices: [{ id: "lru", answer: "LRU-LABEL" }, { id: "ttl", answer: "TTL-LABEL" }] }, { expected_session: destination }, fp === null ? undefined : { author: ev(fp) })
  }
  answer(answerer: string, questionId: string, fp: number | null = null) {
    return this.store.collaboration.answer(actor(answerer, "coder"), { question_id: questionId, choice_id: "ttl", reason: "TTL fits our clock" }, undefined, fp === null ? undefined : { author: ev(fp) }).record
  }
  /** A claim of `session`, its author mark `fp` (none when null), citing `cited` observations. */
  claim(session: string, fp: number | null, cited: string[] = []) {
    return this.store.record(actor(session), undefined, { kind: "claim", statement: "cached", ...(cited.length ? { evidence_ids: cited } : {}) }, { provenance: "explicit", ...(fp === null ? {} : { author: ev(fp) }) })
  }
  /** A started tool call of `session`, its author mark `fp` (none when null). `n` names the host call. */
  startCall(session: string, fp: number | null, n: number) {
    return this.store.startObservation(actor(session), this.callData("started", n), fp === null ? undefined : { author: ev(fp) })
  }
  /** The finish of call `n`: exactly paired to its start, whose mark it copies only with `copy`. `input` other than the start's makes it an unmatched finish. */
  finishCall(session: string, n: number, over: { copy?: boolean; input?: string } = {}) {
    return this.store.finishObservation(actor(session), { ...this.callData("finished", n), ...(over.input ? { input_digest: over.input } : {}), result_digest: "r".repeat(64), status: "completed" },
      true, true, over.copy ? { copy: true } : undefined)!
  }
  private callData(phase: "started" | "finished", n: number) {
    return { phase, tool: "bash", message_id: "msg", call_id: `call-${n}`, correlation_key: `pair-${n}`, observer_epoch: "epoch", input_digest: "d".repeat(64), ...(phase === "started" ? { capture_gap: false } : {}) }
  }
  /** The entry of `record` as the journal's own list names it. */
  content(session: string, recordId: string) {
    const page = this.store.engineeringHistory.sessionJournal({ session_id: session, boundary: this.boundary(), limit: 50 })
    if (page.status !== "available") throw new Error("fixture: journal unavailable")
    const fact = page.facts.find(candidate => candidate.record_id === recordId)
    if (!fact) throw new Error("fixture: no fact")
    return { record_id: fact.record_id, seq: fact.seq, sha256: fact.sha256 }
  }
  boundary() { return (this.db.query("SELECT COALESCE(MAX(seq),0) AS seq FROM ledger").get() as { seq: number }).seq }
  seqOf(id: string) { return (this.db.query("SELECT seq FROM ledger WHERE id=?").get(id) as { seq: number }).seq }
  /** One more ledger row of `session` carrying a direct author mark `fp` (a later lifetime's activity). */
  activity(session: string, fp: number) {
    const started = this.store.startObservation(actor(session), { phase: "started", tool: "bash", message_id: "msg", call_id: `c${++this.calls}`, correlation_key: `key-${this.calls}`,
      observer_epoch: "epoch", input_digest: "d".repeat(64), capture_gap: false }, { author: ev(fp) })
    return this.seqOf(started.id)
  }

  // ---- what the route supplies: one observation per native read, taken before it ----
  admit(id: string, cur: number | null, created = 1000): AdmittedRead {
    return { id, created, cur: cur === null ? null : ev(cur), lookup: cur === null ? "absent" : "slug", observation: this.registry.observe() }
  }
  /** An earlier answer's issuance, in the bridge's own Store snapshot, as any route does it. */
  issue(...reads: AdmittedRead[]): ReadonlyMap<string, IssueOutcome> {
    const answer = this.bridge.source.decide(({ hPost, marksSince }) => this.registry.issueAnswer({ reads, hPost, marksSince }))
    if (answer.kind !== "issued") throw new Error(`fixture: ${answer.kind}`)
    return answer.byId
  }
  /** The handle X holds before the entry is opened: its first issuance. */
  viewerHandle(cur: number | null = A): string {
    const issued = this.issue(this.admit(VIEWER, cur)).get(VIEWER)
    if (issued?.kind !== "issued") throw new Error("fixture: viewer not issued")
    return issued.handle
  }
  generations(id: string, handle: string) { return this.registry.resolve(handle)?.id === id ? this.registry.resolve(handle)!.generations : undefined }

  /** One entry answer: X's `record`, its question's Session read fresh when `target` is given. */
  open(handle: string, record: { id: string }, input: { viewer?: AdmittedRead; target?: AdmittedRead | "none"; questionSession?: string; boundary?: number } = {}, links = this.links()): EntryAnswer {
    const boundary = input.boundary ?? this.boundary()
    const questionSession = input.questionSession ?? ASKER
    const question: EntryQuestionInput["question"] = input.target === undefined ? undefined
      : { session_id: questionSession, boundary: this.boundary(), ...(input.target === "none" || questionSession === VIEWER ? {} : { admission: input.target }) }
    const viewer = input.viewer ?? this.admit(VIEWER, A)
    return links.answer({ handle, viewer, boundary, content: this.content(VIEWER, record.id), ...(question ? { question } : {}) })
  }
  close() { worlds.delete(this); this.abort.abort(); try { this.db.close(true) } catch { /* already closed */ } rmSync(this.dir, { recursive: true, force: true }) }
}

const released = (answer: EntryAnswer) => {
  if (answer.status !== "released") throw new Error(`expected a released entry, got ${answer.status}`)
  return answer
}
const slot = (answer: EntryAnswer) => (released(answer).entry as Record<string, any>).question as Record<string, any> | null
const entryOf = (answer: EntryAnswer) => released(answer).entry as Record<string, any>
/** What an answer whose question link is withheld must still be: the answerer's own words, never the copied label, never a link. */
const expectWithheld = (answer: EntryAnswer, why: QuestionWithheld) => {
  const entry = entryOf(answer)
  expect(entry.question).toBeNull()
  expect(entry.text).toBeNull() // the choice label is the question's, and goes with its link
  expect(entry).toMatchObject({ kind: "answer", reason: "TTL fits our clock", attachments: [] })
  expect(JSON.stringify(entry)).not.toContain("LABEL")
  expect(released(answer).question).toEqual({ link: "withheld", why })
}

describe("cross-Session question link (ARS-024 section 9 rule 2)", () => {
  test("released only on the target's own fresh admission, as its generation handle; the copied choice and the whole answer follow", () => {
    const w = new World()
    const question = w.ask(ASKER, VIEWER, A)
    const answer = w.answer(VIEWER, question.id)
    const handle = w.viewerHandle()
    const first = w.open(handle, answer, { target: w.admit(ASKER, A) })
    const entry = entryOf(first)
    expect(Object.keys(entry)).toEqual(["kind", "recorded_at", "agent", "work", "attribution", "text", "reason", "question", "attachments"])
    expect(entry.attribution).toBe("provisional") // an unmarked answer: its Session attribution is not established
    expect(Object.keys(entry.question)).toEqual(LINK_KEYS)
    expect(entry).toMatchObject({ kind: "answer", text: "TTL-LABEL", reason: "TTL fits our clock", attachments: [] })
    expect(entry.question).toMatchObject({ kind: "question" })
    expect(first.status === "released" && first.question).toEqual({ link: "cross-session" })
    // The link names the generation THIS answer's issuance created for the question's Session: T1, a registry handle, current.
    expect(entry.question.session).toMatch(HEX64)
    const reference = w.registry.resolve(entry.question.session)
    expect(reference).toMatchObject({ id: ASKER, g: 0, state: "current" })
    // The sealed entry opens only for the question's Session, never as the viewer's own record.
    expect(w.entries.open(entry.question.entry, ASKER)).toMatchObject({ seq: w.seqOf(question.id), record_id: question.id })
    expect(w.entries.open(entry.question.entry, VIEWER)).toBeUndefined()
    // The next visit is T2: the same handle, so a page that holds it stays valid.
    expect(slot(w.open(handle, answer, { target: w.admit(ASKER, A) }))!.session).toBe(entry.question.session)
    // Nothing private leaves: no native ID, fingerprint, key or sequence in what is sent.
    expect(JSON.stringify(first)).not.toMatch(/ses_viewer|ses_asker|"fp"|keyId/)
  })

  test("the question's Session is not admitted: the link and the label are withheld, the answer is kept, and nothing is issued for it", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    const handle = w.viewerHandle()
    const result = w.open(handle, answer, { target: "none" })
    // The projection finds no admitted Session, so no question target exists to decide on.
    expect(entryOf(result).question).toBeNull()
    expect(entryOf(result).text).toBeNull()
    expect(entryOf(result)).toMatchObject({ reason: "TTL fits our clock", attachments: [] })
    expect(released(result).question).toEqual({ link: "none" })
    expect(w.registry.size().ids).toBe(1) // X only
  })

  test("a target without a current fingerprint (K off, an optional miss) is observed but gets no link", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    const handle = w.viewerHandle()
    expectWithheld(w.open(handle, answer, { target: w.admit(ASKER, null) }), "no-current-fingerprint")
    expect(w.registry.size().ids).toBe(2) // withholding does not undo the observation: T1 ran for the target (rule 3)
  })

  test("a question whose mark is another lifetime's (the Session was replaced since it asked) is withheld", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    expectWithheld(w.open(w.viewerHandle(), answer, { target: w.admit(ASKER, B) }), "not-matched")
  })

  test("an unmarked question has no direct author mark to match, and is withheld", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, null).id)
    expectWithheld(w.open(w.viewerHandle(), answer, { target: w.admit(ASKER, A) }), "no-direct-author-mark")
  })

  test("a recurrence in the target's own history (A, B, then A again) is never matched", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    w.activity(ASKER, B)
    w.activity(ASKER, A)
    expectWithheld(w.open(w.viewerHandle(), answer, { target: w.admit(ASKER, A) }), "not-matched")
  })

  test("an unverified issuance (T3) never releases the link, and the next confirmed visit does", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    const handle = w.viewerHandle()
    w.issue(w.admit(ASKER, null)) // the first issuance had no fingerprint: no continuity baseline
    expectWithheld(w.open(handle, answer, { target: w.admit(ASKER, A) }), "issue-not-T1-T2-T4") // T3: sets the baseline, attributes nothing
    expect(slot(w.open(handle, answer, { target: w.admit(ASKER, A) }))).not.toBeNull() // T2 now
  })

  test("a stale observation of the target (T6) withholds only the link: the answer is served", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    const handle = w.viewerHandle()
    const old = w.admit(ASKER, B) // read began before the generation below was created, and shows another lifetime
    w.issue(w.admit(ASKER, A))
    expectWithheld(w.open(handle, answer, { target: old }), "issue-not-T1-T2-T4")
  })

  test("a target that is not directly eligible (its journal is past its bound) is never linked", () => {
    const w = new World({ rows: 3 })
    const question = w.ask(ASKER, VIEWER, A)
    for (let n = 0; n < 4; n++) w.activity(ASKER, A) // the asker's own journal: 5 facts > 3
    const answer = w.answer(VIEWER, question.id)
    const result = w.open(w.viewerHandle(), answer, { target: w.admit(ASKER, A) })
    expect(entryOf(result).question).toBeNull()
    expect(entryOf(result).text).toBeNull()
    expect(entryOf(result)).toMatchObject({ reason: "TTL fits our clock" })
    expect(released(result).question).toEqual({ link: "none" })
  })

  test("the final supersession guard: a handle that is no longer the target's last is withheld", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    const handle = w.viewerHandle()
    // The target's real generation is superseded inside the same synchronous release, after its issuance and before the decision. The later observation is
    // taken first (the route's `observe()` cannot run inside the snapshot), and it is the newer of the two, so the registry confirms the change (T4).
    const target = w.admit(ASKER, A)
    const later = w.admit(ASKER, B)
    const racing: SessionRegistry = { ...w.registry, issueAnswer: input => {
      const result = w.registry.issueAnswer(input)
      const changed = w.registry.issueAnswer({ reads: [later], hPost: input.hPost, marksSince: input.marksSince })
      if (changed.kind !== "issued" || changed.byId.get(ASKER)?.kind !== "issued") throw new Error("fixture: the target did not change")
      return result
    } }
    expectWithheld(w.open(handle, answer, { target }, w.links({}, racing)), "superseded")
    // The guard itself, as the last check before the wire: `current` is asked for the handle that is about to be sent.
    const w2 = new World()
    const answer2 = w2.answer(VIEWER, w2.ask(ASKER, VIEWER, A).id)
    const handle2 = w2.viewerHandle()
    const asked: string[] = []
    const guarded: SessionRegistry = { ...w2.registry, current: candidate => { asked.push(candidate); return false } }
    expectWithheld(w2.open(handle2, answer2, { target: w2.admit(ASKER, A) }, w2.links({}, guarded)), "superseded")
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatch(HEX64)
  })

  test("the question's marks and eligibility come from the answer's one Store snapshot: a row committed after it opened is in none of them", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    const handle = w.viewerHandle()
    const other = new Database(w.path)
    other.exec("PRAGMA busy_timeout=2000")
    const otherStore = new Store(sqliteConnection(other))
    let committed = 0
    // A second connection commits a contrary direct mark for the target while the answer's snapshot is open, after the entry read and before the mark reads.
    const real = w.store.engineeringHistory
    const racing = { sessionEntry: (input: Parameters<typeof real.sessionEntry>[0]) => {
      const result = real.sessionEntry(input)
      otherStore.startObservation(actor(ASKER), { phase: "started", tool: "bash", message_id: "msg", call_id: "late", correlation_key: "late-key", observer_epoch: "epoch",
        input_digest: "d".repeat(64), capture_gap: false }, { author: ev(B) })
      committed = (other.query("SELECT COUNT(*) AS n FROM session_lifetime_mark WHERE session_id=?").get(ASKER) as { n: number }).n
      return result
    } }
    try {
      const first = w.open(handle, answer, { target: w.admit(ASKER, A) }, w.links({ history: racing }))
      expect(committed).toBe(2) // the late mark is committed and visible to its own connection...
      expect(slot(first)).not.toBeNull() // ...and to nothing the answer read
      expect(released(first).question).toEqual({ link: "cross-session" })
      // The next answer takes a later snapshot and sees it: the target's history now shows another lifetime between, so the question is no longer matched.
      const target = first.status === "released" ? slot(first)!.session : ""
      expectWithheld(w.open(handle, answer, { target: w.admit(ASKER, A) }), "not-matched") // T4 (the intervening mark is contrary), and A, B, A is a recurrence
      expect(w.registry.resolve(target)).toMatchObject({ id: ASKER, state: "superseded" })
    } finally { other.close(true) }
  })
})

describe("same-Session question link (rule 1)", () => {
  test("an exact eligible link is kept as `session: null`, with its copied choice", () => {
    const w = new World()
    const question = w.ask(VIEWER, VIEWER, A)
    const answer = w.answer(VIEWER, question.id)
    const handle = w.viewerHandle()
    const result = w.open(handle, answer, { target: w.admit(VIEWER, A), questionSession: VIEWER })
    expect(entryOf(result)).toMatchObject({ text: "TTL-LABEL", reason: "TTL fits our clock" })
    expect(Object.keys(entryOf(result).question)).toEqual(LINK_KEYS)
    expect(entryOf(result).question.session).toBeNull()
    expect(w.entries.open(entryOf(result).question.entry, VIEWER)).toMatchObject({ record_id: question.id })
    expect(released(result).question).toEqual({ link: "same-session" })
    // No second Session was read or issued.
    expect(w.registry.size().ids).toBe(1)
  })

  test("an unmarked record or an unknown current fingerprint is not different: the link is kept", () => {
    const w = new World()
    const unmarked = w.answer(VIEWER, w.ask(VIEWER, VIEWER, null).id)
    const handle = w.viewerHandle()
    expect(entryOf(w.open(handle, unmarked, { target: "none", questionSession: VIEWER })).question.session).toBeNull()
    const w2 = new World()
    const marked = w2.answer(VIEWER, w2.ask(VIEWER, VIEWER, A).id)
    const handle2 = w2.viewerHandle(null)
    expect(entryOf(w2.open(handle2, marked, { viewer: w2.admit(VIEWER, null), target: "none", questionSession: VIEWER })).question.session).toBeNull()
  })

  test("a comparable unequal fresh class (the viewed Session is another lifetime than the one that asked) refuses the link and its label, not the answer", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(VIEWER, VIEWER, B).id) // asked under another lifetime's fingerprint
    const handle = w.viewerHandle(A) // the viewed Session's current lifetime has been A since X was first issued
    expectWithheld(w.open(handle, answer, { target: "none", questionSession: VIEWER }), "different")
  })

  describe("an unreadable part of the evidence", () => {
    const marksWith = (w: World, over: Partial<ReturnType<typeof createEntryMarks>>) => w.links({ marks: { ...createEntryMarks(w.connection), ...over } })
    const unreadableHistory = { direct: () => "unavailable" as const }
    const unreadableMark = { author: () => "unavailable" as const }

    test("a known inequality refuses the link and its label whether or not the direct history can be read", () => {
      for (const over of [{}, unreadableHistory]) {
        const w = new World()
        const answer = w.answer(VIEWER, w.ask(VIEWER, VIEWER, B).id) // the question's own mark is B; the viewed Session is A
        expectWithheld(w.open(w.viewerHandle(A), answer, { target: "none", questionSession: VIEWER }, marksWith(w, over)), "different")
      }
    })

    test("controls: an equal mark, an unmarked question and a mark that cannot be read all keep the link when the history cannot be read", () => {
      for (const [fp, over] of [[A, unreadableHistory], [null, unreadableHistory], [B, unreadableMark], [A, unreadableMark]] as const) {
        const w = new World()
        const answer = w.answer(VIEWER, w.ask(VIEWER, VIEWER, fp).id)
        const result = w.open(w.viewerHandle(A), answer, { target: "none", questionSession: VIEWER }, marksWith(w, over))
        expect(entryOf(result)).toMatchObject({ text: "TTL-LABEL", reason: "TTL fits our clock" })
        expect(entryOf(result).question.session).toBeNull()
        expect(released(result).question).toEqual({ link: "same-session" })
      }
    })
  })

  test("a Store without private mark tables keeps same-Session links and still withholds a cross-Session one", () => {
    const w = new World({ marks: false })
    const same = w.answer(VIEWER, w.ask(VIEWER, VIEWER, null).id)
    const handle = w.viewerHandle()
    expect(entryOf(w.open(handle, same, { target: "none", questionSession: VIEWER })).question.session).toBeNull()
    const cross = w.answer(VIEWER, w.ask(ASKER, VIEWER, null).id)
    expectWithheld(w.open(handle, cross, { target: w.admit(ASKER, A) }), "evidence-unavailable")
  })
})

describe("the viewed Session's own issuance (ARS-024 section 6)", () => {
  test("T6 and T7 are unavailable, and only a request that holds the issued generation's handle is served", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    const handle = w.viewerHandle()
    // T7: the stored creation time is another than the native one: no content, whatever the handle.
    expect(w.open(handle, answer, { viewer: { ...w.admit(VIEWER, null), lookup: "mismatch" }, target: "none" })).toEqual({ status: "unavailable" })
    // An unknown handle is the unavailable body.
    expect(w.open("f".repeat(64), answer)).toEqual({ status: "unavailable" })
    // T4: X's lifetime changed between visits: this read supersedes the handle, and neither it nor the old one gets content.
    expect(w.open(handle, answer, { viewer: w.admit(VIEWER, B) })).toEqual({ status: "changed" })
    expect(w.registry.current(handle)).toBe(false)
    expect(w.open(handle, answer, { viewer: w.admit(VIEWER, B) })).toEqual({ status: "changed" }) // unchanged since, so T2 for the new generation: still not the old handle's
    const fresh = w.registry.resolve(handle)!.generations.at(-1)!.handle
    expect(slot(w.open(fresh, answer, { viewer: w.admit(VIEWER, B), target: w.admit(ASKER, A) }))).not.toBeNull() // the handle that names it is served
  })

  test("a stale observation of the viewed Session (T6) is unavailable, so the page retries", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    const handle = w.viewerHandle()
    const old = w.admit(VIEWER, B)
    w.issue(w.admit(VIEWER, A))
    expect(w.open(handle, answer, { viewer: old })).toEqual({ status: "unavailable" })
  })

  test("an owner lifetime that ends abandons the answer, before or during it", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    const handle = w.viewerHandle()
    const real = w.store.engineeringHistory
    const ending = { sessionEntry: (input: Parameters<typeof real.sessionEntry>[0]) => { const result = real.sessionEntry(input); w.abort.abort(); return result } }
    const before = { handle, viewer: w.admit(VIEWER, A), boundary: w.boundary(), content: w.content(VIEWER, answer.id) } // the route's reads, before the lifetime ends
    expect(w.open(handle, answer, { target: w.admit(ASKER, A) }, w.links({ history: ending }))).toEqual({ status: "abandoned" }) // ends during the answer
    expect(w.links().answer(before)).toEqual({ status: "abandoned" }) // already ended: nothing is issued, resolved or released
  })
})

describe("what stays as it was, and what is refused of a caller", () => {
  test("start, finish and citation links of other entries are the Session's own records: `session: null`, no issuance beyond X", () => {
    const w = new World()
    const observation = w.store.startObservation(actor(VIEWER), { phase: "started", tool: "bash", message_id: "m", call_id: "c1", correlation_key: "k1", observer_epoch: "epoch",
      input_digest: "d".repeat(64), capture_gap: false }, { author: ev(A) })
    const claim = w.store.record(actor(VIEWER), undefined, { kind: "claim", statement: "cached", evidence_ids: [observation.id] }, { provenance: "explicit", author: ev(A) })
    const handle = w.viewerHandle()
    const result = w.open(handle, claim)
    expect(released(result).question).toEqual({ link: "none" })
    const links = entryOf(result).links as Array<Record<string, any>>
    expect(links).toHaveLength(1)
    expect(Object.keys(links[0]!)).toEqual(LINK_KEYS)
    expect(links[0]!.session).toBeNull()
    expect(w.entries.open(links[0]!.entry, VIEWER)).toMatchObject({ record_id: observation.id })
    expect(w.registry.size().ids).toBe(1)
  })

  // Robustness only, never cited as proof of the product's projection: the real projection names another Session's record only as an admitted question, so the
  // returned detail is edited to model a projection that does not. The method must then fail closed instead of issuing a Session it did not admit.
  test("a projection that names a Session this answer did not admit gets no link, as a question or in any other slot", () => {
    const w = new World()
    const question = w.ask(ASKER, VIEWER, A)
    const answer = w.answer(VIEWER, question.id)
    const observation = w.store.startObservation(actor(VIEWER), { phase: "started", tool: "bash", message_id: "m", call_id: "c9", correlation_key: "k9", observer_epoch: "epoch",
      input_digest: "d".repeat(64), capture_gap: false }, { author: ev(A) })
    const claim = w.store.record(actor(VIEWER), undefined, { kind: "claim", statement: "cached", evidence_ids: [observation.id] }, { provenance: "explicit", author: ev(A) })
    const handle = w.viewerHandle()
    const real = w.store.engineeringHistory
    const foreign = (edit: (body: Record<string, any>) => void) => ({ sessionEntry: (input: Parameters<typeof real.sessionEntry>[0]) => {
      const result = real.sessionEntry(input)
      if (result.status !== "available") return result
      const body = { ...result.entry.body } as Record<string, any>
      edit(body)
      return { status: "available" as const, entry: { ...result.entry, body } }
    } })
    // Another Session's record in a slot that is only ever the viewed Session's own.
    const citing = w.links({ history: foreign(body => { body.links = [{ ...body.links[0], session_id: ASKER }] }) })
    const inLinks = w.open(handle, claim, {}, citing)
    expect(entryOf(inLinks).links).toEqual([])
    // A question target whose Session is not the one admitted in this answer.
    const named = w.links({ history: foreign(body => { body.question = { ...body.question, session_id: "ses_unadmitted" } }) })
    expectWithheld(w.open(handle, answer, { target: w.admit(ASKER, A) }, named), "target-not-admitted")
    // A slot that holds something other than a target is a broken projection: the answer fails (the snapshot refuses it), nothing is released.
    const broken = w.links({ history: foreign(body => { body.question = { session_id: 5 } }) })
    expect(() => w.open(handle, answer, { target: w.admit(ASKER, A) }, broken)).toThrow("could not be decided in one Store snapshot")
    expect(w.connection.inTransaction).toBe(false)
  })

  test("a caller that hands the method a read that does not belong to the answer is refused loudly", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    const handle = w.viewerHandle()
    expect(() => w.open(handle, answer, { viewer: w.admit(ASKER, A) })).toThrow("entry question link: the handle names another Session than the viewer")
    const links = w.links()
    const base = { handle, viewer: w.admit(VIEWER, A), boundary: w.boundary(), content: w.content(VIEWER, answer.id) }
    expect(() => links.answer({ ...base, question: { session_id: VIEWER, boundary: w.boundary(), admission: w.admit(VIEWER, A) } })).toThrow("the viewer's own question has no admission of its own")
    expect(() => links.answer({ ...base, question: { session_id: ASKER, boundary: w.boundary(), admission: w.admit("ses_other", A) } })).toThrow("the question admission names another Session")
  })

  test("the reads of the marks use the private table's real name, and are read-only copies", () => {
    const w = new World()
    w.ask(ASKER, VIEWER, A)
    const marks = createEntryMarks(w.connection)
    const direct = marks.direct(ASKER)
    expect(direct).not.toBe("unavailable")
    expect((direct as readonly Record<string, unknown>[])).toHaveLength(1)
    expect(direct).toMatchObject([{ subject: "ledger", role: "author", kind: "direct", sessionId: ASKER }])
    expect(readFileSync(join(import.meta.dir, "..", "src", "entry-question-link.ts"), "utf8")).toContain(`FROM ${SESSION_LIFETIME_MARK_TABLE} `)
    expect(createEntryMarks(w.connection).author(999)).toBeNull()
    const closed = new World()
    closed.db.close(true)
    expect(createEntryMarks(closed.connection).direct(ASKER)).toBe("unavailable")
  })

  test("reached only through the route composition and the entry route owner, and it reads the private marks only through its own fixed statements", () => {
    const root = join(import.meta.dir, "..")
    const sources = readdirSync(join(root, "src"), { recursive: true, withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith(".ts")).map(e => join(e.parentPath, e.name))
    const importers = (needle: string) => sources.filter(file => new RegExp(`from "\\./${needle}\\.js"`).test(readFileSync(file, "utf8"))).map(file => file.slice(root.length + 1)).sort()
    const importLines = (file: string) => readFileSync(join(root, file), "utf8").match(/^import .* from "\.\/entry-question-link\.js"$/gm)
    // DELIBERATE PIN UPDATE (Action e3d57090, entry route owner): the entry route owner imports it by TYPES only (the owner method is handed in).
    // DELIBERATE PIN UPDATE (Action e3d57090, route assembly, ARS-025 sections 12.1 and 12.6): the lifetime's route composition (`composeDashboardOwners`) is the one VALUE
    // importer. It builds the entry's links once, over the registry, history, entry codec, bridge source and the Store connection, and hands them to the route owner. It
    // names exactly these two constructors; nothing else imports the module, and the route owner is imported by the composition alone (tests/entry-route-owner-native.test.ts).
    expect(importers("entry-question-link")).toEqual([join("src", "dashboard-routes.ts"), join("src", "entry-route-owner.ts")])
    expect(importLines(join("src", "dashboard-routes.ts"))).toEqual(['import { createEntryMarks, createEntryQuestionLinks } from "./entry-question-link.js"'])
    expect(importLines(join("src", "entry-route-owner.ts"))).toEqual(['import type { EntryQuestionInput, EntryQuestionLinks } from "./entry-question-link.js"'])
    // The composition reaches the private marks only through `createEntryMarks`: it names neither the mark module nor its table.
    expect(readFileSync(join(root, "src", "dashboard-routes.ts"), "utf8")).not.toMatch(/session-lifetime-marks|SESSION_LIFETIME_MARK_TABLE|session_lifetime_mark/)
    expect(importers("session-lifetime-marks")).not.toContain(join("src", "entry-question-link.ts"))
    expect(readFileSync(join(root, "src", "session-journal.ts"), "utf8")).not.toContain("entry-question-link")
  })
})

// ---- ARS-025 section 4.4: the requested entry, its attribution and every same-Session link ----------------------------------------------------------------
// Everything below runs the real Store, retained journal, registry, entry codec and the bridge's Store snapshot, exactly as above. Marks are written by the
// Store's own paths (the author mark of a record, the copy a paired finish takes); each class is decided by `session-window` from them.

const unavailableBody = { status: "unavailable" } as const
const changedBody = { status: "changed" } as const
const ENTRY_KEYS = ["kind", "recorded_at", "agent", "work", "attribution"]
/** A projection wrapper that records every entry read, to show what an answer never read. */
const counting = (w: World) => {
  const real = w.store.engineeringHistory
  const spy = { reads: 0, sessionEntry: (input: Parameters<typeof real.sessionEntry>[0]) => { spy.reads++; return real.sessionEntry(input) } }
  return spy
}
const linkKinds = (links: unknown) => (links as Array<Record<string, any>>).map(link => link.kind)

describe("the requested entry's class and attribution (ARS-025 section 4.4, ARS-024 section 7.3)", () => {
  test("matched is best-effort, unestablished is provisional, and a different entry is not released at all", () => {
    const w = new World()
    const other = w.claim(VIEWER, B) // another lifetime's mark, recorded first: the history reads B then A, with no recurrence
    const matched = w.claim(VIEWER, A)
    const unmarked = w.claim(VIEWER, null)
    const handle = w.viewerHandle(A)
    const first = w.open(handle, matched)
    expect(Object.keys(entryOf(first))).toEqual([...ENTRY_KEYS, "text", "references", "links"])
    expect(entryOf(first)).toMatchObject({ kind: "claim", attribution: "best-effort", text: "cached" })
    expect(entryOf(w.open(handle, unmarked))).toMatchObject({ kind: "claim", attribution: "provisional" })
    // Not shown, so its entry handle opens nothing: the one unavailable answer, no content and no attribution.
    expect(w.open(handle, other)).toStrictEqual(unavailableBody)
    expect(w.registry.size().ids).toBe(1) // X only
  })

  test("an entry whose class is not established stays provisional: a recurrence in X's history, and an unknown current fingerprint", () => {
    const w = new World()
    const first = w.claim(VIEWER, A)
    w.claim(VIEWER, B)
    w.claim(VIEWER, A) // A, B, A: a recurrence, so equal never means matched (V16)
    expect(entryOf(w.open(w.viewerHandle(A), first)).attribution).toBe("provisional")
    const k = new World()
    const marked = k.claim(VIEWER, A)
    expect(entryOf(k.open(k.viewerHandle(null), marked, { viewer: k.admit(VIEWER, null) })).attribution).toBe("provisional") // K off or an optional miss
  })

  test("with tracking off nothing is classified for the entry: it is released with `attribution: null`, in the same key order", () => {
    const w = new World()
    const other = w.claim(VIEWER, B)
    const matched = w.claim(VIEWER, A)
    const unmarked = w.claim(VIEWER, null)
    const handle = w.viewerHandle(A)
    const off = w.links({ tracking: false })
    for (const record of [other, matched, unmarked]) {
      const answer = w.open(handle, record, {}, off)
      expect(Object.keys(entryOf(answer)).slice(0, 5)).toEqual(ENTRY_KEYS)
      expect(entryOf(answer).attribution).toBeNull()
    }
    // Rule 1 does not depend on tracking: a same-Session link is still refused for a comparable unequal class.
    const cited = new World()
    const contrary = cited.startCall(VIEWER, B, 1)
    const own = cited.startCall(VIEWER, A, 2)
    const claim = cited.claim(VIEWER, A, [contrary.id, own.id])
    expect(linkKinds(entryOf(cited.open(cited.viewerHandle(A), claim, {}, cited.links({ tracking: false }))).links)).toEqual(["tool-started"])
    // The pair is judged as one: a different start is released (nothing is classified), but its finish, which takes the start's class, is not linked, nor is
    // the start from the finish's entry. The finish holds no mark of its own, so only the inherited class can refuse it.
    const pair = new World()
    const start = pair.startCall(VIEWER, B, 1)
    const finish = pair.finishCall(VIEWER, 1)
    const pairHandle = pair.viewerHandle(A)
    expect(entryOf(pair.open(pairHandle, start, {}, pair.links({ tracking: false })))).toMatchObject({ kind: "tool-started", attribution: null, finish: null })
    expect(entryOf(pair.open(pairHandle, finish, {}, pair.links({ tracking: false })))).toMatchObject({ kind: "tool-finished", attribution: null, start: null })
  })

  test("the entry's class is independent of its question: a matched answer with a different same-Session question is released, its question link and label withheld", () => {
    const w = new World()
    const answer = w.answer(VIEWER, w.ask(VIEWER, VIEWER, B).id, A) // asked under another lifetime's mark; answered under X's own
    const result = w.open(w.viewerHandle(A), answer, { target: "none", questionSession: VIEWER })
    expect(entryOf(result).attribution).toBe("best-effort")
    expectWithheld(result, "different")
  })

  test("a different answer is not released with a question that would have linked, and the label never leaves", () => {
    const w = new World()
    const question = w.ask(ASKER, VIEWER, A)
    const answer = w.answer(VIEWER, question.id, B) // X's own mark is another lifetime's: the answer is not a shown row
    const result = w.open(w.viewerHandle(A), answer, { target: w.admit(ASKER, A) })
    expect(result).toStrictEqual(unavailableBody)
    expect(JSON.stringify(result)).not.toContain("LABEL")
    const control = new World()
    const matched = control.answer(VIEWER, control.ask(ASKER, VIEWER, A).id, A)
    const released = control.open(control.viewerHandle(A), matched, { target: control.admit(ASKER, A) })
    expect(entryOf(released)).toMatchObject({ attribution: "best-effort", text: "TTL-LABEL" })
    expect(slot(released)).not.toBeNull()
  })
})

describe("status precedence (ARS-025 section 4.4, ARS-024 section 6)", () => {
  test("`changed` outranks the entry's class and reads no entry: a superseded or T4 handle never releases, classifies or hides anything differently", () => {
    const w = new World()
    const marked = w.claim(VIEWER, A) // different once X's lifetime is B, matched while it is A
    const handle = w.viewerHandle(A)
    const spy = counting(w)
    const links = w.links({ history: spy })
    // T4 now: X's current fingerprint is B. The entry would be `different` (unavailable), but the answer is `changed`: byte-identical to the Timeline's.
    expect(w.open(handle, marked, { viewer: w.admit(VIEWER, B) }, links)).toStrictEqual(changedBody)
    // The handle is now superseded: still `changed`, for any entry.
    expect(w.open(handle, marked, { viewer: w.admit(VIEWER, B) }, links)).toStrictEqual(changedBody)
    expect(spy.reads).toBe(0) // no entry content was read for either
    // Only the generation's own handle is served, and then the entry's class decides: A is not B's lifetime.
    const current = w.registry.resolve(handle)!.generations.at(-1)!.handle
    expect(w.open(current, marked, { viewer: w.admit(VIEWER, B) }, links)).toStrictEqual(unavailableBody)
    expect(spy.reads).toBe(1)
  })

  test("unavailable keeps its own causes: T6, T7, an unknown handle and an unreadable entry never become changed, released or O3", () => {
    const w = new World()
    const claim = w.claim(VIEWER, A)
    const handle = w.viewerHandle(A)
    const old = w.admit(VIEWER, B)
    w.issue(w.admit(VIEWER, A))
    expect(w.open(handle, claim, { viewer: old })).toStrictEqual(unavailableBody) // T6
    expect(w.open(handle, claim, { viewer: { ...w.admit(VIEWER, null), lookup: "mismatch" } })).toStrictEqual(unavailableBody) // T7
    expect(w.open("f".repeat(64), claim)).toStrictEqual(unavailableBody)
    // An entry that is no journal fact of X (its handle opens nothing to read): the projection says so.
    const gone = { handle, viewer: w.admit(VIEWER, A), boundary: w.boundary(), content: { ...w.content(VIEWER, claim.id), seq: 9999 } }
    expect(w.links().answer(gone)).toStrictEqual(unavailableBody)
  })

  test("the owner method has no instance-only fallback: it reads no witness and can answer only for a Session the route admitted", () => {
    const source = readFileSync(join(import.meta.dir, "..", "src", "entry-question-link.ts"), "utf8")
    expect(source).not.toMatch(/session-witness|SessionWitness/)
    expect(source).not.toMatch(/this-instance/)
  })
})

describe("an exactly paired finish takes its start's class and position (ARS-024 section 7.1)", () => {
  test("a finish with no mark of its own is matched exactly when its start is, and the pair links both ways", () => {
    const w = new World()
    const start = w.startCall(VIEWER, A, 1)
    const finish = w.finishCall(VIEWER, 1) // no copy: it holds no mark of its own
    expect(createEntryMarks(w.connection).author(w.seqOf(finish.id))).toBeNull()
    const handle = w.viewerHandle(A)
    const finished = entryOf(w.open(handle, finish))
    expect(finished).toMatchObject({ kind: "tool-finished", matched: true, attribution: "best-effort" })
    expect(w.entries.open(finished.start.entry, VIEWER)).toMatchObject({ record_id: start.id })
    const started = entryOf(w.open(handle, start))
    expect(started).toMatchObject({ kind: "tool-started", attribution: "best-effort" })
    expect(w.entries.open(started.finish.entry, VIEWER)).toMatchObject({ record_id: finish.id })
    expect(finished.start.session).toBeNull()
    expect(started.finish.session).toBeNull()
  })

  test("a finish whose start is different is not released, whatever mark it holds itself; an unmarked start leaves the pair provisional", () => {
    const w = new World()
    const start = w.startCall(VIEWER, B, 1)
    const own = w.finishCall(VIEWER, 1) // would be unestablished on its own (no mark), but it is its start's finish
    const handle = w.viewerHandle(A)
    expect(w.open(handle, own)).toStrictEqual(unavailableBody)
    expect(w.open(handle, start)).toStrictEqual(unavailableBody)
    const unmarked = new World()
    unmarked.startCall(VIEWER, null, 1)
    const finish = unmarked.finishCall(VIEWER, 1, { copy: true })
    expect(entryOf(unmarked.open(unmarked.viewerHandle(A), finish)).attribution).toBe("provisional")
  })

  test("equal fingerprints alone never join two records: an unmatched finish keeps its own class, whatever its same-key start is", () => {
    for (const startMark of [A, B]) {
      const w = new World()
      w.startCall(VIEWER, startMark, 1)
      const stray = w.finishCall(VIEWER, 1, { input: "e".repeat(64) }) // the input differs: not paired, no start named, no mark copied
      const handle = w.viewerHandle(A)
      const result = entryOf(w.open(handle, stray))
      expect(result).toMatchObject({ kind: "tool-finished", matched: false, start: null, attribution: "provisional" })
    }
  })

  test("the finish takes the START's position: after a lifetime change, a finish recorded later is no more attributed than its start", () => {
    const w = new World()
    const start = w.startCall(VIEWER, A, 1)
    w.viewerHandle(A) // generation 0
    // The same fingerprint under another creation time is a new generation that marks cannot tell from the first: items at or below its openHw are unestablished.
    const issued = w.issue(w.admit(VIEWER, A, 2000)).get(VIEWER)
    if (issued?.kind !== "issued") throw new Error("fixture: viewer not issued")
    expect(issued.transition).toBe("T4")
    const finish = w.finishCall(VIEWER, 1, { copy: true }) // recorded after the new generation opened
    const later = w.claim(VIEWER, A)
    const viewer = () => w.admit(VIEWER, A, 2000)
    expect(entryOf(w.open(issued.handle, later, { viewer: viewer() })).attribution).toBe("best-effort") // control: a record of this generation's own time
    expect(entryOf(w.open(issued.handle, start, { viewer: viewer() })).attribution).toBe("provisional")
    expect(entryOf(w.open(issued.handle, finish, { viewer: viewer() })).attribution).toBe("provisional") // its own seq is above openHw: only the start's position decides
  })
})

describe("same-Session start, finish and citation links (ARS-024 section 9 rule 1)", () => {
  test("a citation whose own class is different is left out; unmarked and matched ones stay, in stored order", () => {
    const w = new World()
    const contrary = w.startCall(VIEWER, B, 1)
    const unmarked = w.startCall(VIEWER, null, 2)
    const own = w.startCall(VIEWER, A, 3)
    const claim = w.claim(VIEWER, A, [contrary.id, unmarked.id, own.id])
    const result = w.open(w.viewerHandle(A), claim)
    const entry = entryOf(result)
    expect(entry.attribution).toBe("best-effort")
    const links = entry.links as Array<Record<string, any>>
    expect(links.map(link => Object.keys(link))).toEqual([LINK_KEYS, LINK_KEYS])
    expect(links.map(link => link.session)).toEqual([null, null])
    expect(links.map(link => (w.entries.open(link.entry, VIEWER) as { record_id: string }).record_id)).toEqual([unmarked.id, own.id])
    expect(w.registry.size().ids).toBe(1)
  })

  test("a cited finish is judged by its paired start; an unmatched one by its own mark alone", () => {
    const w = new World()
    w.startCall(VIEWER, B, 3)
    const stray = w.finishCall(VIEWER, 3, { input: "e".repeat(64) }) // unmatched: unmarked, although a same-key start is another lifetime's
    w.startCall(VIEWER, B, 1)
    const hidden = w.finishCall(VIEWER, 1) // paired to a different start: not shown
    w.startCall(VIEWER, A, 2)
    const shown = w.finishCall(VIEWER, 2) // paired to a matched start: shown, with no mark of its own
    const claim = w.claim(VIEWER, A, [hidden.id, shown.id, stray.id])
    const entry = entryOf(w.open(w.viewerHandle(A), claim))
    expect(linkKinds(entry.links)).toEqual(["tool-finished", "tool-finished"])
    expect((entry.links as Array<Record<string, any>>).map(link => (w.entries.open(link.entry, VIEWER) as { record_id: string }).record_id)).toEqual([shown.id, stray.id])
  })

  // A cited finish is classified from its OWN detail (the second read). The projection of the citing entry is valid; only that second read fails, as
  // `RetainedJournal.entry` reports a read failure (`unavailable`, `read-error`). That is not "no paired start": a different start may stand behind it.
  test("a cited finish whose own detail cannot be read is undecidable and left out, unlike a genuinely unmatched one", () => {
    const w = new World()
    w.startCall(VIEWER, B, 3)
    const stray = w.finishCall(VIEWER, 3, { input: "e".repeat(64) }) // genuinely unmatched: its read succeeds and names no start
    w.startCall(VIEWER, B, 1)
    const hidden = w.finishCall(VIEWER, 1) // paired to a different start, and holds no mark of its own
    w.startCall(VIEWER, A, 2)
    const shown = w.finishCall(VIEWER, 2) // paired to a matched start
    const claim = w.claim(VIEWER, A, [hidden.id, shown.id, stray.id])
    const handle = w.viewerHandle(A)
    const real = w.store.engineeringHistory
    const reads: string[] = []
    /** The citing entry's own read succeeds; the reads of `broken` finishes fail after it. */
    const failing = (...broken: string[]) => w.links({ history: { sessionEntry: input => {
      if (!broken.includes(input.record_id)) return real.sessionEntry(input)
      reads.push(input.record_id)
      return { status: "unavailable", reason: "read-error" }
    } } })
    const cited = (answer: EntryAnswer) => (entryOf(answer).links as Array<Record<string, any>>).map(link => (w.entries.open(link.entry, VIEWER) as { record_id: string }).record_id)
    const open = (...broken: string[]) => w.open(handle, claim, {}, failing(...broken))

    // Control: every second read succeeds. The different pair is left out by its start, the unmatched finish and the matched pair stay.
    expect(cited(open())).toEqual([shown.id, stray.id])
    expect(reads).toEqual([])
    // Its detail is unreadable: it cannot be decided, so it is left out. It must not be linked as an unpaired finish with no mark of its own.
    const result = open(hidden.id)
    expect(cited(result)).toEqual([shown.id, stray.id])
    expect(reads).toEqual([hidden.id])
    // The same failure on the finishes that WOULD be linked leaves each of them out: undecidable is not unmatched, and is not matched either.
    expect(cited(open(stray.id))).toEqual([shown.id])
    expect(cited(open(shown.id))).toEqual([stray.id])
    expect(cited(open(hidden.id, shown.id, stray.id))).toEqual([])
    // Only the citations are affected: the answer, its attribution and its key order are those of the control.
    for (const broken of [[hidden.id], [stray.id], [hidden.id, shown.id, stray.id]]) {
      const answer = open(...broken)
      expect(Object.keys(entryOf(answer))).toEqual(Object.keys(entryOf(open())))
      expect(entryOf(answer)).toMatchObject({ kind: "claim", text: "cached", attribution: "best-effort" })
    }
    expect(w.registry.size().ids).toBe(1)
  })

  // Robustness only (the real projection names no other Session's record in these slots), as the foreign-Session test above.
  test("a start or finish naming another Session is never linked", () => {
    const w = new World()
    const start = w.startCall(VIEWER, A, 1)
    const finish = w.finishCall(VIEWER, 1)
    const handle = w.viewerHandle(A)
    const real = w.store.engineeringHistory
    const foreign = (slot: "start" | "finish") => w.links({ history: { sessionEntry: (input: Parameters<typeof real.sessionEntry>[0]) => {
      const result = real.sessionEntry(input)
      if (result.status !== "available") return result
      const body = { ...result.entry.body } as Record<string, any>
      body[slot] = { ...body[slot], session_id: ASKER }
      return { status: "available" as const, entry: { ...result.entry, body } }
    } } })
    expect(entryOf(w.open(handle, finish, {}, foreign("start"))).start).toBeNull()
    expect(entryOf(w.open(handle, start, {}, foreign("finish"))).finish).toBeNull()
    expect(w.registry.size().ids).toBe(1)
  })
})

describe("an unreadable part of X's evidence never hides a difference and never invents a match (ARS-024 section 7.3)", () => {
  const marksWith = (w: World, over: Partial<ReturnType<typeof createEntryMarks>>) => w.links({ marks: { ...createEntryMarks(w.connection), ...over } })
  const unreadableHistory = { direct: () => "unavailable" as const }

  test("with no readable direct history, an equal mark is provisional, never best-effort, and a different one is still not released", () => {
    const equal = new World()
    const same = equal.claim(VIEWER, A)
    expect(entryOf(equal.open(equal.viewerHandle(A), same, {}, marksWith(equal, unreadableHistory))).attribution).toBe("provisional")
    const readable = new World()
    const control = readable.claim(VIEWER, A)
    expect(entryOf(readable.open(readable.viewerHandle(A), control)).attribution).toBe("best-effort") // control: the same entry, readable history
    const different = new World()
    const other = different.claim(VIEWER, B) // recorded before X's handle: a contrary mark written after it would be a change of lifetime (T4)
    expect(different.open(different.viewerHandle(A), other, {}, marksWith(different, unreadableHistory))).toStrictEqual(unavailableBody)
    // A finish takes its start's different class too.
    const pair = new World()
    pair.startCall(VIEWER, B, 1)
    const finish = pair.finishCall(VIEWER, 1)
    expect(pair.open(pair.viewerHandle(A), finish, {}, marksWith(pair, unreadableHistory))).toStrictEqual(unavailableBody)
    // A citation that is different is left out under the same condition.
    const cited = new World()
    const contrary = cited.startCall(VIEWER, B, 1)
    const claim = cited.claim(VIEWER, A, [contrary.id])
    expect(entryOf(cited.open(cited.viewerHandle(A), claim, {}, marksWith(cited, unreadableHistory))).links).toEqual([])
  })

  test("a mark that cannot be read is no mark: the entry is provisional, not refused and not matched", () => {
    const w = new World()
    const claim = w.claim(VIEWER, A)
    const result = w.open(w.viewerHandle(A), claim, {}, marksWith(w, { author: () => "unavailable" as const }))
    expect(entryOf(result).attribution).toBe("provisional")
    const bare = new World({ marks: false }) // a Store without the private tables has no marks at all
    const unmarked = bare.claim(VIEWER, null)
    expect(entryOf(bare.open(bare.viewerHandle(A), unmarked)).attribution).toBe("provisional")
  })
})


// ---- ADR-016: the answer runs in the bridge's owned read, closed by the exact name of its savepoint -------------------------------------------------------
// The critic's counterexample (concern c05bf3ac, QA de01e8a7) with the real entry owner, registry, bridge, Store and journal projection on a file-backed WAL
// database. A claim cites a paired finish. The direct-mark read of the answer is the injected step: a ROLLBACK ends the answer's transaction (the snapshot is
// lost) and the read then fails, which the owner swallows as `unavailable`. The cited finish's own detail is read next: its nested snapshot opens a NEW
// transaction, and its RELEASE and its cleanup both fail, so that transaction stays open. A bridge that only asked "is the connection in a transaction?" took
// the replacement for its own and released an answer read across two snapshots. Only the failure of SQLite is injected, never the code under test.

const thrownBy = (fn: () => unknown): unknown => { try { fn() } catch (error) { return error } return undefined }
const injected = () => Object.assign(new Error("injected /home/secret ses_leak"), { code: "SQLITE_IOERR", errno: 10 })
const DIRECT_MARKS = "role='author' AND kind='direct' AND session_id=?"

/** The injected faults, off until `armed`; `fired` proves each one really ran. */
function faultAdapter() {
  const state = { armed: false, lost: false, fired: { directMarks: 0, release: 0, cleanup: 0 }, interleave: undefined as ((sql: string) => void) | undefined }
  const adapter = (raw: RetirableSQL): RetirableSQL => ({
    retire: () => raw.retire(),
    get inTransaction() { return raw.inTransaction },
    exec: sql => {
      if (state.lost && sql === "RELEASE loom_owner_read") { state.fired.release++; throw injected() }
      if (state.lost && sql.startsWith("ROLLBACK TO loom_owner_read")) { state.fired.cleanup++; throw injected() }
      return raw.exec(sql)
    },
    prepare: sql => {
      state.interleave?.(sql) // every read point, the ledger boundary and the journal's ledger reads included
      const prepared = raw.prepare(sql)
      if (!state.armed || !sql.includes(DIRECT_MARKS)) return prepared
      return { get: prepared.get, run: prepared.run, all: () => {
        state.fired.directMarks++
        raw.exec("ROLLBACK") // the answer's transaction is gone, as if SQLite had ended it
        state.lost = true
        throw injected() // swallowed by the entry owner: its marks read as unavailable
      } }
    },
  })
  return { state, adapter }
}

describe("ADR-016: a transaction lost in a swallowed direct-mark read and reopened by a cited-finish read is never released", () => {
  function citing(w: World) {
    const start = w.startCall(VIEWER, A, 1)
    const finish = w.finishCall(VIEWER, 1, { copy: true })
    const claim = w.claim(VIEWER, A, [finish.id])
    return { start, finish, claim }
  }
  const checkpointBusy = (w: World) => { const fresh = new Database(w.path); try { fresh.exec("PRAGMA busy_timeout=0"); return (fresh.query("PRAGMA wal_checkpoint(TRUNCATE)").get() as { busy: number }).busy } finally { fresh.close(true) } }

  test("the entry answer is not released: the replacement transaction is ended by the fallback ROLLBACK, nothing is retired, and the next answer equals the control", () => {
    const { state, adapter } = faultAdapter()
    const w = new World({ adapter })
    const { claim } = citing(w)
    const handle = w.viewerHandle()
    const control = w.open(handle, claim)
    expect(entryOf(control)).toMatchObject({ kind: "claim", attribution: "best-effort" })
    expect((entryOf(control).links as unknown[]).length).toBe(1) // the cited finish is linked
    state.armed = true
    const error = thrownBy(() => w.open(handle, claim))
    state.armed = false
    expect(state.fired).toEqual({ directMarks: 1, release: 1, cleanup: 1 }) // the lost snapshot, the failed RELEASE and the failed cleanup all really happened
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe("Session roots source: the Store snapshot did not close cleanly")
    expect((error as Error).cause).toBeUndefined()
    expect(JSON.stringify([(error as Error).message, (error as Error).stack])).not.toMatch(/secret|ses_leak|injected/)
    expect(w.connection.inTransaction).toBe(false) // the replacement transaction was ended
    expect(thrownBy(() => w.raw.exec("RELEASE loom_owner_read"))).toMatchObject({ message: expect.stringContaining("no such savepoint") })
    expect([w.contained, w.bridge.retired()]).toEqual([0, false]) // a confirmed end retires and latches nothing
    expect(checkpointBusy(w)).toBe(0)
    state.lost = false
    expect(w.open(handle, claim)).toEqual(control) // the next answer is the control's, to the byte
  })

  // ADR-016 Confirmation 2 for the entry answer. Everything the answer needs (the request's handle, the viewer's admission with its observation, the
  // boundary, the opened entry's content) is built BEFORE the foreign state is set up, so the only thing left to fail is the answer itself. A wrapper around
  // the bridge's `decide` proves the owner really reached it, and that its run callback never ran. The adapter records every statement it is asked to run,
  // prepared or executed; the state it reports is switchable, so `undefined` and a throwing getter are reported by the adapter and not by the test.
  const foreignRows: Array<{ label: string; setup: (w: World, h: { state: "real" | "undefined" | "throws" }) => void; open: boolean; message: RegExp }> = [
    { label: "a plain BEGIN", setup: w => { w.raw.exec("BEGIN") }, open: true, message: /not free for a snapshot$/ },
    { label: "BEGIN IMMEDIATE with an uncommitted INSERT", setup: w => { w.raw.exec("BEGIN IMMEDIATE"); w.raw.prepare("INSERT INTO actions(id,data) VALUES(?,?)").run("uncommitted", "{}") }, open: true, message: /not free for a snapshot$/ },
    { label: "an adapter whose inTransaction is undefined", setup: (_w, h) => { h.state = "undefined" }, open: false, message: /not free for a snapshot$/ },
    { label: "an adapter whose inTransaction getter throws", setup: (_w, h) => { h.state = "throws" }, open: false, message: /not free for a snapshot$/ },
    { label: "a retired adapter", setup: w => { w.raw.retire() }, open: false, message: /not free for a snapshot$/ },
  ]
  for (const row of foreignRows) {
    test(`${row.label}: the entry answer reaches decide and runs no statement, never contains, and shows nothing of it; hPre is refused the same way`, () => {
      const h = { statements: [] as string[], state: "real" as "real" | "undefined" | "throws" }
      const w = new World({ adapter: raw => ({
        retire: () => raw.retire(),
        get inTransaction() { if (h.state === "undefined") return undefined as unknown as boolean; if (h.state === "throws") throw injected(); return raw.inTransaction },
        exec: sql => { h.statements.push(sql); return raw.exec(sql) },
        prepare: sql => { h.statements.push(sql); return raw.prepare(sql) },
      }) })
      const { claim } = citing(w)
      const handle = w.viewerHandle()
      const control = w.open(handle, claim)
      // Everything the route builds, before the foreign state exists.
      const input = { handle, viewer: w.admit(VIEWER, A), boundary: w.boundary(), content: w.content(VIEWER, claim.id) }
      const reached = { decide: 0, run: 0 }
      const links = w.links({ source: { decide: run => { reached.decide++; return w.bridge.source.decide(snapshot => { reached.run++; return run(snapshot) }) } } })
      row.setup(w, h)
      h.statements.length = 0
      const error = thrownBy(() => links.answer(input))
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).toMatch(/^Session roots source: /)
      expect((error as Error).message).toMatch(row.message) // the owner's refusal outcome: the bridge's fixed error, which names nothing
      expect((error as Error).cause).toBeUndefined()
      expect(JSON.stringify([(error as Error).message, (error as Error).stack])).not.toMatch(/secret|ses_leak|injected|uncommitted/)
      expect(reached).toEqual({ decide: 1, run: 0 }) // the answer WAS invoked and reached the bridge; its decision never ran
      expect(h.statements).toEqual([]) // not one statement on the Store adapter: no read of the answer, no savepoint, no release, no rollback
      // hPre is refused the same way, with no statement either.
      const pre = thrownBy(() => w.bridge.ledgerBoundary())
      expect((pre as Error).message).toMatch(/^Session roots source: /)
      expect(h.statements).toEqual([])
      expect([w.contained, w.bridge.retired()]).toEqual([0, false]) // nothing was contained, nothing latched
      if (row.open) {
        expect(w.raw.inTransaction).toBe(true) // the other transaction is left as it was
        if (row.label.includes("INSERT")) {
          expect((w.raw.prepare("SELECT count(*) AS n FROM actions").get() as { n: number }).n).toBe(1) // its own uncommitted row, still there
          const other = new Database(w.path)
          try { expect((other.query("SELECT count(*) AS n FROM actions").get() as { n: number }).n).toBe(0) } finally { other.close(true) } // and uncommitted for everybody else
        }
        w.raw.exec("ROLLBACK")
      }
      if (row.label === "a retired adapter") { expect(() => w.raw.exec("SELECT 1")).toThrow(); return } // nothing can follow a retirement
      h.state = "real"
      h.statements.length = 0
      const next = links.answer({ ...input, viewer: w.admit(VIEWER, A), boundary: w.boundary(), content: w.content(VIEWER, claim.id) })
      expect(next).toEqual(control) // the next answer is the control's: the uncommitted row (if any) never appeared
      expect(reached.run).toBe(1)
      expect(h.statements.length).toBeGreaterThan(0)
      expect((w.raw.prepare("SELECT count(*) AS n FROM actions").get() as { n: number }).n).toBe(0)
    })
  }

  test("a nested failure that is swallowed (the cited finish's detail cannot be read, its cleanup failed) leaves nothing open: the finish is left out and the answer is released", () => {
    const { state, adapter } = faultAdapter()
    const w = new World({ adapter })
    const { claim } = citing(w)
    const handle = w.viewerHandle()
    // No lost transaction here: only the nested snapshot's own RELEASE and cleanup fail, as in the first revision's Confirmation 5.
    const content = w.content(VIEWER, claim.id) // the fixture's own journal read, before the faults
    state.lost = true
    const answer = w.links().answer({ handle, viewer: w.admit(VIEWER, A), boundary: w.boundary(), content })
    state.lost = false
    expect(state.fired.release).toBeGreaterThan(0)
    expect(state.fired.cleanup).toBeGreaterThan(0)
    expect(w.connection.inTransaction).toBe(false)
    expect(thrownBy(() => w.raw.exec("RELEASE loom_owner_read"))).toMatchObject({ message: expect.stringContaining("no such savepoint") })
    expect(answer.status === "released" || answer.status === "unavailable").toBe(true)
    expect([w.contained, w.bridge.retired()]).toEqual([0, false])
    expect(checkpointBusy(w)).toBe(0)
    expect(entryOf(w.open(handle, claim))).toMatchObject({ kind: "claim", attribution: "best-effort" })
  })

  // ADR-016 Confirmation 10 for the entry answer. The peer is a second Store on its own connection of the same file. Its commit is one the answer's
  // outcome DEPENDS on: another lifetime's direct author mark for the question's Session (the asker), which turns the cross-Session question link into
  // `withheld: not-matched` (ARS-024 section 7.3, a recurrence in the target's own history is never matched). The control (no peer), the reference (the peer
  // committed before anything of the answer) and the actual answers differ, so a commit that leaked into the snapshot would be seen. The peer commits ONCE,
  // before the k-th statement the answer prepares, for every k: the ledger boundary read (hPost) is k = 0 and is where the snapshot is fixed, so a commit
  // made before it is part of the snapshot and every later one is not.
  const shape = (answer: EntryAnswer) => answer.status === "released" ? { status: answer.status, question: answer.question, attribution: (answer.entry as Record<string, unknown>).attribution, text: (answer.entry as Record<string, unknown>).text } : { status: answer.status }
  const peerOf = (w: World) => {
    const other = new Database(w.path)
    other.exec("PRAGMA busy_timeout=2000")
    const store = new Store(sqliteConnection(other))
    let n = 0
    return {
      commit: (session: string, fp: number) => { n++; store.startObservation(actor(session), { phase: "started", tool: "bash", message_id: "msg", call_id: `peer-${n}`, correlation_key: `peer-key-${n}`, observer_epoch: "epoch", input_digest: "d".repeat(64), capture_gap: false }, { author: ev(fp) }) },
      commits: () => n,
      close: () => other.close(true),
    }
  }
  /** One world, one cross-Session question, and the answer run with the peer's commit placed at `at`: never, before everything, at the hPre read of the answer's admissions, or before the k-th statement of the answer. */
  function crossSession(at: "never" | "before" | "hPre" | number) {
    const { state, adapter } = faultAdapter()
    const w = new World({ adapter })
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    const handle = w.viewerHandle()
    const peer = peerOf(w)
    try {
      let prepared = 0
      const build = () => ({ handle, viewer: w.admit(VIEWER, A), boundary: w.boundary(), content: w.content(VIEWER, answer.id), question: { session_id: ASKER, boundary: w.boundary(), admission: w.admit(ASKER, A) } })
      if (at === "before") peer.commit(ASKER, B)
      if (at === "hPre") state.interleave = () => { if (peer.commits() === 0) peer.commit(ASKER, B) } // the first statement of the admissions is the ledger boundary read
      const input = build()
      state.interleave = undefined
      const point = typeof at === "number" ? at : -1 // any other placement only counts the statements the answer prepares
      state.interleave = () => { if (prepared++ === point) peer.commit(ASKER, B) }
      const original = w.links().answer(input)
      const statements = prepared
      state.interleave = undefined
      expect(w.connection.inTransaction).toBe(false)
      expect([w.contained, w.bridge.retired()]).toEqual([0, false])
      const next = w.links().answer(build())
      return { original: shape(original), next: shape(next), statements, commits: peer.commits() }
    } finally { peer.close() }
  }

  test("the peer's commit is outcome-changing: the control withholds nothing, the reference withholds the link as not-matched", () => {
    const control = crossSession("never")
    const reference = crossSession("before")
    expect(control.original).toMatchObject({ status: "released", question: { link: "cross-session" } })
    expect(reference.original).toMatchObject({ status: "released", question: { link: "withheld", why: "not-matched" } })
    expect(control.original).not.toEqual(reference.original)
    expect(control.next).toEqual(control.original)
    expect(reference.next).toEqual(reference.original)
  })

  test("a commit at the hPre ledger read is before the snapshot: the answer is decided on it, like the reference", () => {
    const reference = crossSession("before")
    const atHPre = crossSession("hPre")
    expect(atHPre.commits).toBe(1)
    expect(atHPre.original).toEqual(reference.original)
    expect(atHPre.next).toEqual(reference.next)
  })

  test("a commit before the first read of the snapshot (hPost) is part of it; a commit before every later statement of the answer is in neither the answer nor its decision, and the next answer has it", () => {
    const control = crossSession("never")
    const reference = crossSession("before")
    expect(control.statements).toBeGreaterThan(6) // hPost, the issuance's reads, the journal reads, the marks: a real sweep
    let isolated = 0
    for (let k = 0; k < control.statements; k++) {
      const run = crossSession(k)
      expect(run.commits).toBe(1) // the peer committed exactly once, at this point
      if (k === 0) expect(run.original).toEqual(reference.original) // before hPost's read: the snapshot's first read has it
      else { expect(run.original).toEqual(control.original); isolated++ } // after it: the answer is the control's, whatever the commit
      expect(run.next).toEqual(reference.next) // and the next snapshot has it, in every case
    }
    expect(isolated).toBe(control.statements - 1)
  })

  test("the same sweep with a peer commit that cannot change this answer's outcome (a row of an unrelated table) leaves every answer the control's, so the sweep above is not vacuous", () => {
    const { state, adapter } = faultAdapter()
    const w = new World({ adapter })
    const answer = w.answer(VIEWER, w.ask(ASKER, VIEWER, A).id)
    const handle = w.viewerHandle()
    const build = () => ({ handle, viewer: w.admit(VIEWER, A), boundary: w.boundary(), content: w.content(VIEWER, answer.id), question: { session_id: ASKER, boundary: w.boundary(), admission: w.admit(ASKER, A) } })
    const control = shape(w.links().answer(build()))
    const writer = new Database(w.path)
    writer.exec("PRAGMA busy_timeout=2000")
    try {
      let commits = 0
      state.interleave = () => { writer.query("INSERT INTO actions(id,data) VALUES(?,?)").run(`w${++commits}`, "{}") }
      const during = shape(w.links().answer(build()))
      state.interleave = undefined
      expect(commits).toBeGreaterThan(6)
      expect(during).toEqual(control)
    } finally { writer.close(true) }
  })
})
