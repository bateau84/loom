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
  readonly connection: RetirableSQL
  readonly store: Store
  readonly abort = new AbortController()
  readonly bridge
  readonly registry: SessionRegistry
  readonly entries = createEntryHandles(this.abort.signal)
  private counter = 0
  private calls = 0

  constructor(options: { rows?: number; marks?: boolean } = {}) {
    // The real Store's own settings: WAL, so a writer on another connection is not blocked by a reader's snapshot.
    this.db.exec("PRAGMA busy_timeout=2000; PRAGMA journal_mode=WAL")
    this.connection = sqliteConnection(this.db)
    // The private objects move the schema generation, so they are installed into a stopped Store and the Store is opened again (`session-marks-private-state.ts`).
    new Store(this.connection)
    if (options.marks !== false) expect(installSessionMarkSchema(this.connection)).toBe("intact")
    this.store = new Store(this.connection)
    this.bridge = createRootsSourceBridge({ reader: () => undefined, projectID: "project", key: () => null, store: this.connection, contain: () => this.store.containUnclosedTransaction() })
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
    return createEntryQuestionLinks({ registry, history: this.history(), entries: this.entries, source: this.bridge.source, marks: createEntryMarks(this.connection), ...over })
  }

  // ---- the ledger, through the Store's own write paths ----
  /** A multi-choice question of `asker` to `destination`, its author mark `fp` (none when null). */
  ask(asker: string, destination: string, fp: number | null) {
    return this.store.collaboration.ask(actor(asker, "architect"), undefined, { question: "Which cache policy?", session_id: destination, blocking: false,
      context: "QUESTION-CONTEXT", context_attachments: ["notes/attached.md"], answer_type: "multi-choice",
      choices: [{ id: "lru", answer: "LRU-LABEL" }, { id: "ttl", answer: "TTL-LABEL" }] }, { expected_session: destination }, fp === null ? undefined : { author: ev(fp) })
  }
  answer(answerer: string, questionId: string) {
    return this.store.collaboration.answer(actor(answerer, "coder"), { question_id: questionId, choice_id: "ttl", reason: "TTL fits our clock" }).record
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
    expect(Object.keys(entry)).toEqual(["kind", "recorded_at", "agent", "work", "text", "reason", "question", "attachments"])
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

  test("not activated: no source module imports it, and it reads the private marks only through its own fixed statements", () => {
    const root = join(import.meta.dir, "..")
    const sources = readdirSync(join(root, "src"), { recursive: true, withFileTypes: true }).filter(e => e.isFile() && e.name.endsWith(".ts")).map(e => join(e.parentPath, e.name))
    const importers = (needle: string) => sources.filter(file => new RegExp(`from "\\./${needle}\\.js"`).test(readFileSync(file, "utf8"))).map(file => file.slice(root.length + 1)).sort()
    expect(importers("entry-question-link")).toEqual([])
    expect(importers("session-lifetime-marks")).not.toContain(join("src", "entry-question-link.ts"))
    expect(readFileSync(join(root, "src", "session-journal.ts"), "utf8")).not.toContain("entry-question-link")
  })
})
