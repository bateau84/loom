import { test, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { randomUUID } from "node:crypto"
import { ENGINEERING_HISTORY_LIMITS } from "../src/engineering-history.js"
import { canonicalTime } from "../src/record-labels.js"
import { createEntryHandles } from "../src/session-catalog.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store } from "../src/store.js"
import type { NativeRow } from "./helpers/fake-native-inventory.js"
import { actor, at, iso, ledgerFile, openOwner, rawRow, UNAVAILABLE_BODY, type RetainedOwner } from "./helpers/retained-owner.js"

// Defensive contract tests for the independent assessment d59f3033 of t3-4 (0aae63d). Synthetic rows only, written straight into a
// temporary ledger file; nothing here reads a live source. Where another process could interleave, a SECOND Store connection to the
// same file commits at a controlled point.
//
// The rule under test is ADR-007 "Whose rows": ONE definition of a journal fact, applied before the bound, the page, the entry and
// every typed relation, so none of them can disagree about what exists.

async function withOwner<T>(rows: NativeRow[], body: (o: RetainedOwner, file: string) => Promise<T>) {
  const f = ledgerFile(), o = openOwner(f.file, rows)
  try { await o.listed(); return await body(o, f.file) } finally { o.close(); f.done() }
}
const claimData = (statement: string, extra: Record<string, unknown> = {}) => ({ statement, evidence_ids: [], artifact_refs: [], verification: "x", ...extra })
const dataOf = (o: RetainedOwner, id: string) => (o.db.query("SELECT data FROM ledger WHERE id=?").get(id) as { data: string }).data
/** `count` readable claims for a Session in one transaction, one second apart. */
function bulk(o: RetainedOwner, session: string, count: number, prefix = session) {
  const insert = o.db.query("INSERT INTO ledger(id,session_id,kind,data) VALUES(?,?,?,?)")
  const base = Date.UTC(2026, 11, 10, 12, 0, 0)
  o.db.exec("BEGIN")
  for (let i = 0; i < count; i++) {
    const id = `${prefix}-${i}`
    insert.run(id, session, "claim", JSON.stringify({ agent: "coder", created_at: new Date(base + i * 1000).toISOString(), data: claimData("x"), id, kind: "claim", session_id: session }))
  }
  o.db.exec("COMMIT")
}
/** One row of each way a row is NOT a journal fact, for `session`. */
function excluded(o: RetainedOwner, session: string, time: number) {
  rawRow(o, { session, kind: "claim", at: iso(time), data: { ...claimData("classified"), semantic_v1: {} } })
  rawRow(o, { session, kind: "claim", agent: "system", at: iso(time), data: claimData("system's") })
  rawRow(o, { session, kind: "claim", at: iso(time), data: { ...claimData("unreadable"), statement: 7 } })
  rawRow(o, { session, kind: "claim", at: "2026-12-10 12:00:06", data: claimData("not the Store's time form") })
  rawRow(o, { session, kind: "observation", at: iso(time), data: { phase: "learning-notice", tool: "bash" } })
}

test("1 the bound counts journal facts only: a journal at the cap with excluded rows beside it is still readable and linked; one fact more is not", async () => {
  const cap = ENGINEERING_HISTORY_LIMITS.records
  await withOwner([{ id: "ses_p" }, { id: "ses_cap", parentID: "ses_p" }], async o => {
    bulk(o, "ses_cap", cap)
    excluded(o, "ses_cap", 5) // Five rows of the journal's kinds that are not facts: 100,005 candidates, exactly 100,000 facts.
    rawRow(o, { session: "ses_p", kind: "claim", at: iso(0), data: claimData("parent's") })
    const first = await o.parse("ses_cap")
    expect([first.scope, first.facts.length, typeof first.continuation]).toEqual(["retained", 50, "string"])
    expect((await o.parse("ses_p")).children).toEqual([o.handle("ses_cap")]) // The family link needs the same eligibility.
    // The excluded rows leave no trace in what is shown: the first page is the one the Store without them gives.
    expect(first.facts.map((fact: { excerpt: string; recorded_at: string }) => fact.recorded_at)[0]).toBe(iso(0))
    // One more FACT passes the cap: the journal is the single unavailable answer, and nothing links it.
    rawRow(o, { session: "ses_cap", kind: "claim", at: iso(cap + 10), data: claimData("one too many") })
    expect(await o.answer("ses_cap")).toBe(UNAVAILABLE_BODY)
    expect((await o.parse("ses_p")).children).toEqual([])
  })
}, 120000)

test("1 start and finish pairing counts only facts: a duplicate that is not one (unreadable time, shape or classification) cannot suppress the link; a readable duplicate does", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    const event = { sessionID: "ses_a", agent: "coder", messageID: "message-1", id: "call-1", tool: "bash", input: { command: "x" } }
    const started = at(iso(0), () => o.observer.before(event as never))!
    const finished = at(iso(1), () => o.observer.after({ ...event, status: "completed", result: { content: "r" } } as never, true))!
    const links = async () => {
      const facts = (await o.walk("ses_a")).facts
      const start = (await o.open("ses_a", facts.find(fact => fact.kind === "tool-started")!.entry)).entry
      const finish = (await o.open("ses_a", facts.find(fact => fact.kind === "tool-finished")!.entry)).entry
      return [start.finish !== null, finish.start !== null]
    }
    expect(await links()).toEqual([true, true])
    const startCopy = (patch: Record<string, unknown>, time: number) => rawRow(o, { session: "ses_a", kind: "observation", at: iso(time), data: { ...started.data, ...patch } })
    const finishCopy = (patch: Record<string, unknown>, time: number) => rawRow(o, { session: "ses_a", kind: "observation", at: iso(time), data: { ...finished.data, ...patch } })
    // Same correlation key / same start named, but not facts.
    rawRow(o, { session: "ses_a", kind: "observation", at: "2026-12-10 12:00:00", data: { ...started.data } })
    rawRow(o, { session: "ses_a", kind: "observation", at: "2026-12-10 12:00:01", data: { ...finished.data } })
    startCopy({ tool: 7 }, 50); finishCopy({ status: "cancelled" }, 51)
    startCopy({ semantic_v1: {} }, 52); finishCopy({ semantic_v1: {} }, 53)
    expect(await links()).toEqual([true, true])
    // A readable duplicate is a fact, and does suppress both directions.
    const duplicate = startCopy({}, 60)
    expect(await links()).toEqual([false, false])
    o.db.query("DELETE FROM ledger WHERE id=?").run(duplicate)
    expect(await links()).toEqual([true, true])
    const second = finishCopy({}, 61)
    expect(await links()).toEqual([false, false])
    o.db.query("DELETE FROM ledger WHERE id=?").run(second)
    expect(await links()).toEqual([true, true])
  })
})

/** Rows whose JSON is valid and whose bytes fit, but with a field an entry reads in the wrong shape. */
const malformed: Array<[string, { kind: string; data: Record<string, unknown> }]> = [
  ["a claim whose artifact_refs is not a list", { kind: "claim", data: claimData("bad", { artifact_refs: "tests/x.ts" }) }],
  ["a claim whose artifact_refs holds a non-text item", { kind: "claim", data: claimData("bad", { artifact_refs: ["ok", 1] }) }],
  ["a claim whose artifact_refs is null", { kind: "claim", data: claimData("bad", { artifact_refs: null }) }],
  ["a QA whose evidence_ids is not a list", { kind: "qa", data: claimData("bad", { verdict: "fail", evidence_ids: "a" }) }],
  ["a result that cites more than 100 records", { kind: "result", data: claimData("bad", { evidence_ids: Array.from({ length: 101 }, (_, i) => "id" + i) }) }],
  ["a completion whose artifact_refs is null", { kind: "completion", data: { statement: "bad", artifact_refs: null, work_ref: {} } }],
  ["a question with a choice that is not an object", { kind: "question", data: { question: "bad?", choices: ["lru"], blocking: false } }],
  ["a question with a choice that has no label", { kind: "question", data: { question: "bad?", choices: [{ id: "lru" }], blocking: false } }],
  ["a question with choices that are not a list", { kind: "question", data: { question: "bad?", choices: { id: "lru", answer: "LRU" }, blocking: false } }],
  ["a question with attachments that are not a list", { kind: "question", data: { question: "bad?", context_attachments: {}, blocking: false } }],
  ["a question with a recipient kind nobody has", { kind: "question", data: { question: "bad?", recipient: { kind: "robot" }, blocking: false } }],
  ["an answer with attachments that are not text", { kind: "answer", data: { answer: "bad", context_attachments: [1] } }],
]

test("1 a row with a field of the wrong shape is not a fact: absent from the list, never a listed entry that cannot open", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    at(iso(0), () => o.store.record(actor("ses_a", "coder"), undefined, { kind: "claim", statement: "readable one" }))
    at(iso(1), () => o.store.collaboration.ask(actor("ses_a", "architect"), undefined, { question: "A good question?", to_agent: "coder", blocking: false, context_attachments: ["notes.md"] }))
    const baseline = await o.answer("ses_a")
    for (const [index, [label, row]] of malformed.entries()) rawRow(o, { session: "ses_a", kind: row.kind, at: iso(10 + index), data: row.data })
    expect(await o.answer("ses_a")).toBe(baseline) // Byte for byte the Store without them; nothing says how many.
    // Every fact that IS listed opens: a handle is never issued for an entry that cannot be read.
    const { facts } = await o.walk("ses_a")
    expect(facts).toHaveLength(2)
    for (const fact of facts) expect((await o.entry("ses_a", fact.entry)), label(fact.kind)).not.toBe(UNAVAILABLE_BODY)
    expect(o.inventory.reports).toEqual([])
  })
})
const label = (kind: string) => `the listed ${kind} opens`

test("1 a malformed question is an absent target: its answer opens and reads exactly as one whose question does not exist, with no probe for either", async () => {
  await withOwner([{ id: "ses_q" }, { id: "ses_s" }], async o => {
    const answer = (questionID: string, time: number) => rawRow(o, { session: "ses_s", kind: "answer", at: iso(time),
      data: { format: "loom-answer/v2", question_id: questionID, answer: "ANSWER-TEXT", context_attachments: [], verification: "x" } })
    const broken = rawRow(o, { session: "ses_q", kind: "question", at: iso(0), data: { question: "bad?", choices: [{ id: "lru" }], blocking: false, format: "loom-question/v2" } })
    const first = answer(broken, 1), second = answer(randomUUID(), 2)
    const details = async () => {
      const facts = (await o.walk("ses_s")).facts
      o.inventory.reads.length = 0
      const opened = [await o.open("ses_s", facts[0]!.entry), await o.open("ses_s", facts[1]!.entry)]
      return { opened: opened.map(read => read.entry), reads: [...o.inventory.reads] }
    }
    const { opened, reads } = await details()
    expect(opened.map(entry => [entry.text, entry.question])).toEqual([["ANSWER-TEXT", null], ["ANSWER-TEXT", null]])
    expect({ ...opened[0], recorded_at: "" }).toEqual({ ...opened[1], recorded_at: "" })
    expect(reads).toEqual(["ses_s", "ses_s"]) // Neither answer names a question that costs a native read of another Session.
    expect(first && second).toBeTruthy()
    // The question, repaired, is a fact again: the same answer now probes its Session and links it.
    o.db.query("UPDATE ledger SET data=json_set(data,'$.data.choices',json('[{\"id\":\"lru\",\"answer\":\"LRU\"}]')) WHERE id=?").run(broken)
    o.inventory.reads.length = 0
    const facts = (await o.walk("ses_s")).facts
    const repaired = (await o.open("ses_s", facts[0]!.entry)).entry
    expect([repaired.question === null, o.inventory.reads]).toEqual([false, ["ses_s", "ses_s", "ses_q"]])
  })
})

test("1 the recorded-time rule is one rule: the rows SQL keeps are exactly the ones the Store's own form accepts, and each kept time is one the page can compare as text", async () => {
  const times = ["2026-12-10T12:00:00.000Z", "2026-12-10T12:00:00Z", "2026-12-10 12:00:00.000Z", "2026-13-10T12:00:00.000Z", "2026-02-30T12:00:00.000Z",
    "2024-02-29T12:00:00.000Z", "2023-02-29T12:00:00.000Z", "2026-12-31T23:59:60.000Z", "2026-12-10t12:00:00.000z", "2026-12-10T12:00:00.000+00:00",
    "0000-01-01T00:00:00.000Z", "9999-12-31T23:59:59.999Z", "2026-12-10T24:00:00.000Z", "2026-12-10T12:00:00.0000Z", "2026-12-10T12:00:00.00Z",
    "+010000-01-01T00:00:00.000Z", "-000001-01-01T00:00:00.000Z", "2026-12-10T12:60:00.000Z", "2026-00-10T12:00:00.000Z", "2026-12-00T12:00:00.000Z", " 2026-12-10T12:00:00.000Z", ""]
  await withOwner([{ id: "ses_a" }], async o => {
    for (const time of times) rawRow(o, { session: "ses_a", kind: "claim", at: time, data: claimData("t") })
    const shown = (await o.walk("ses_a")).facts.map(fact => fact.recorded_at as string).sort()
    const accepted = times.filter(time => canonicalTime(time) && /^[0-9]{4}-/.test(time)).sort()
    expect(shown).toEqual(accepted)
    expect(shown.length).toBeGreaterThan(3)
    expect(shown.length).toBeLessThan(times.length)
  })
})

test("15 a handle has one text: the same sealed bytes in any other base64url spelling are refused like an altered handle", async () => {
  const codec = createEntryHandles(new AbortController().signal)
  const sealed = codec.seal({ session: "ses_x", seq: 7, record_id: randomUUID(), sha256: "cd".repeat(32) })!
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
  // The last character carries bits that are not part of any byte: 64 spellings, one of them the sealed text.
  const spellings = [...alphabet].map(character => sealed.slice(0, -1) + character)
  const decoded = spellings.filter(spelling => Buffer.from(spelling, "base64url").equals(Buffer.from(sealed, "base64url")))
  expect(decoded.length).toBeGreaterThan(1) // Node alone accepts several spellings of these bytes: the premise.
  expect(spellings.filter(spelling => codec.open(spelling, "ses_x") !== undefined)).toEqual([sealed])
  for (const altered of [sealed + "=", sealed + "==", sealed.slice(0, 60) + "\n" + sealed.slice(60), " " + sealed, sealed.replace(/-/g, "+").replace(/_/g, "/")])
    expect(codec.open(altered, "ses_x")).toBeUndefined()
  expect(codec.open(sealed, "ses_x")).toMatchObject({ seq: 7 })
})

/** A multi-choice question asked by `asker` of `answerer` and answered with the second choice. */
function askAndAnswer(o: RetainedOwner, asker: string, answerer: string) {
  const question = at(iso(0), () => o.store.collaboration.ask(actor(asker, "architect"), undefined, { question: "Which cache policy?", session_id: answerer, blocking: false,
    answer_type: "multi-choice", choices: [{ id: "lru", answer: "LRU-LABEL" }, { id: "ttl", answer: "TTL-LABEL" }] }, { expected_session: answerer }))
  const answer = at(iso(1), () => o.store.collaboration.answer(actor(answerer, "coder"), { question_id: question.id, choice_id: "ttl", reason: "TTL fits" }).record)
  return { question, answer }
}

test("2 a copied choice is shown only with the question link actually sent: with the handle table full and no handle yet for the question's Session, the label is withheld too", async () => {
  /** An answer in `ses_s` to a question in `ses_q`, which the table knows nothing of until the link is issued. */
  async function read(fillTable: boolean) {
    const f = ledgerFile(), o = openOwner(f.file, [{ id: "ses_s" }])
    try {
      await o.listed()
      o.inventory.state.rows.push({ id: "ses_q" }) // Local for the admission read, but never listed: no handle yet.
      askAndAnswer(o, "ses_q", "ses_s")
      const entry = (await o.parse("ses_s")).facts[0].entry as string
      if (fillTable) for (let i = 0; o.inventory.handles.issue(`filler-${i}`); i++);
      expect(o.inventory.handles.entry("ses_q")).toBeUndefined()
      o.inventory.reads.length = 0
      const bytes = await o.entry("ses_s", entry)
      // Either way the question's Session was admitted (the projection found and authorized the link) ...
      expect(o.inventory.reads).toEqual(["ses_s", "ses_q"])
      return { bytes, entry: JSON.parse(bytes).entry }
    } finally { o.close(); f.done() }
  }
  const control = await read(false)
  expect([control.entry.text, control.entry.question === null]).toEqual(["TTL-LABEL", false])
  // ... but with no room for Q's handle the link cannot be sent, and the copy of the question's label goes with it.
  const full = await read(true)
  expect([full.entry.text, full.entry.question, full.entry.reason]).toEqual([null, null, "TTL fits"])
  expect(full.bytes).not.toContain("TTL-LABEL")
}, 120000)

test("3 a page and its family links come from one snapshot: a connection that commits between the page read and the target check cannot change what that answer links", async () => {
  await withOwner([{ id: "ses_p" }, { id: "ses_c", parentID: "ses_p" }], async (o, file) => {
    at(iso(0), () => o.store.record(actor("ses_p", "coder"), undefined, { kind: "claim", statement: "parent" }))
    at(iso(1), () => o.store.record(actor("ses_c", "coder"), undefined, { kind: "claim", statement: "child" }))
    expect((await o.parse("ses_p")).children).toEqual([o.handle("ses_c")]) // The control.
    expect((await o.parse("ses_c")).parent).toEqual(o.handle("ses_p"))
    // Another Store connection changes the schema the classification was admitted for, AFTER this connection read the page's facts.
    const other = new Database(file)
    let fired = 0
    const prepare = o.db.prepare.bind(o.db)
    o.db.prepare = ((sql: string) => {
      const statement = prepare(sql)
      if (!/json_each\(\?\)/.test(sql) || fired) return statement
      const all = statement.all.bind(statement)
      statement.all = ((...params: never[]) => { const rows = all(...params); fired++; other.exec("CREATE TABLE schema_generation_probe(x)"); return rows }) as typeof statement.all
      return statement
    }) as typeof o.db.prepare
    try {
      const during = await o.parse("ses_p")
      expect(fired).toBe(1) // The other connection committed in the middle of this read.
      // One snapshot: the answer is exactly the one the state before that commit gives, link included.
      expect([during.scope, during.children, during.facts.length]).toEqual(["retained", [o.handle("ses_c")], 1])
    } finally { o.db.prepare = prepare as typeof o.db.prepare; other.close() }
    // The next read sees the new state, as every later read does.
    expect(await o.answer("ses_p")).toBe(UNAVAILABLE_BODY)
    expect(await o.answer("ses_c")).toBe(UNAVAILABLE_BODY)
  })
})
