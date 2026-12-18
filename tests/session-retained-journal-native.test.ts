import { test, expect } from "bun:test"
import { createHash } from "node:crypto"
import { createServer } from "node:net"
import { workReference } from "../src/collaboration.js"
import { CATALOG_HEADER, startDashboardListener } from "../src/dashboard-listener.js"
import { ENGINEERING_HISTORY_LIMITS } from "../src/engineering-history.js"
import { releasedEntry, releasedRetainedFact, type JournalTarget } from "../src/retained-journal.js"
import { ENTRY_HANDLE_CHARS, createEntryHandles } from "../src/session-catalog.js"
import type { NativeRow } from "./helpers/fake-native-inventory.js"
import { actor, at, iso, ledgerFile, openOwner, rawRow, UNAVAILABLE_BODY, type RetainedOwner } from "./helpers/retained-owner.js"

// ADR-007 (static contract f3d9380, blob bd9c343) through the REAL Store, ledger file, witness, journal owner, Plan route,
// listener and handle codec. Only the native Session reads are faked. Each case pairs a failing input with a nearby permitted
// one. Rows are written through the Store's own operations, or inserted raw for what the Store never writes.
// Section numbers name the ADR's "Confirmation" cases.

const UNAVAILABLE = JSON.parse(UNAVAILABLE_BODY)
const LINK_KEYS = ["session", "entry", "kind", "recorded_at"]

/** One owner over a fresh ledger file, closed afterwards. */
async function withOwner<T>(rows: NativeRow[], body: (o: RetainedOwner) => Promise<T>, options: { familyQualified?: boolean } = {}) {
  const f = ledgerFile(), o = openOwner(f.file, rows, options)
  try { await o.listed(); return await body(o) } finally { o.close(); f.done() }
}
const claim = (o: RetainedOwner, session: string, agent = "reviewer", time = 0, statement = "A claim", kind: "claim" | "result" | "concern" = "claim") =>
  at(iso(time), () => o.store.record(actor(session, agent), undefined, { kind, statement }))
/** One tool call through the real observer, started at `time` and finished a second later. */
function call(o: RetainedOwner, session: string, agent: string, id: string, tool = "bash", time = 0, status: "completed" | "error" = "completed") {
  const event = { sessionID: session, agent, messageID: `message-${id}`, id, tool, input: { command: "INPUT-SECRET" } }
  const started = at(iso(time), () => o.observer.before(event as never))
  const finished = at(iso(time + 1), () => o.observer.after({ ...event, status, ...(status === "completed" ? { result: { content: "RESULT-SECRET" } } : { error: { message: "ERROR-SECRET" } }) } as never, true))
  return { started: started!, finished: finished! }
}
const tables = (o: RetainedOwner) => JSON.stringify(["ledger", "ledger_semantic_classification", "actions", "plans", "focus"].map(table => o.db.query(`SELECT * FROM ${table} ORDER BY rowid`).all()))
const classify = (o: RetainedOwner, id: string) => o.db.query("UPDATE ledger SET data=json_set(data,'$.data.semantic_v1',json('{}')) WHERE id=?").run(id)
const dataOf = (o: RetainedOwner, id: string) => (o.db.query("SELECT data FROM ledger WHERE id=?").get(id) as { data: string }).data
/** The entry handle of the fact of `kind` (the `nth` of them) in a Session's journal. */
const entryOf = async (o: RetainedOwner, session: string, kind: string, nth = 0) => {
  const { facts } = await o.walk(session)
  const found = facts.filter(fact => fact.kind === kind)[nth]
  if (!found) throw new Error(`no ${kind} #${nth} in ${session}`)
  return found.entry as string
}

test("1, 7 past work: a Store an earlier owner wrote reads the same facts in the same order after a restart; reading writes nothing; an old handle is the unavailable bytes", async () => {
  const f = ledgerFile()
  const earlier = openOwner(f.file, [{ id: "ses_12" }])
  let before: string[], oldHandle: string
  try {
    await earlier.listed()
    // Yesterday's work of Session 12, recorded by a process that has since stopped.
    call(earlier, "ses_12", "coder", "c1", "bash", 0, "error")
    claim(earlier, "ses_12", "coder", 120, "Expiry is computed before the clock skew", "result")
    at(iso(180), () => earlier.store.record(actor("ses_12", "reviewer"), undefined, { kind: "qa", statement: "Boundary case at ttl=0", verdict: "fail" }))
    before = (await earlier.walk("ses_12")).facts.map(fact => fact.kind + "|" + fact.recorded_at + "|" + fact.agent)
    oldHandle = earlier.handle("ses_12").handle
  } finally { earlier.close() }
  const restarted = openOwner(f.file, [{ id: "ses_12" }])
  try {
    await restarted.listed()
    const dump = tables(restarted)
    const after = await restarted.walk("ses_12")
    expect(after.facts.map(fact => fact.kind + "|" + fact.recorded_at + "|" + fact.agent)).toEqual(before)
    expect(before.map(line => line.split("|")[0])).toEqual(["tool-started", "tool-finished", "result", "qa"])
    expect(restarted.witness.hasRows("ses_12")).toBe(false) // None of it was witnessed by this owner: it is only in the Store.
    expect(tables(restarted)).toBe(dump) // Reading writes nothing and backfills nothing.
    // The earlier owner's handle means nothing to the new one, whatever it was issued for.
    const sent: string[] = []
    await restarted.journal.respond(oldHandle, undefined, json => sent.push(json))
    expect(sent).toEqual([UNAVAILABLE_BODY])
    expect(tables(restarted)).toBe(dump)
  } finally { restarted.close(); f.done() }
})

test("2, 5, 6 moved or deleted after admission: only what this instance itself witnessed remains, with the same bytes either way, and none of the rows recorded elsewhere", async () => {
  await withOwner([{ id: "ses_a" }, { id: "ses_b" }], async o => {
    const witnessed = (session: string, agent: string, time: number) => at(iso(time), () => o.witness.bound(session, () => o.store.record(actor(session, agent), undefined, { kind: "claim", statement: "WITNESSED" })))
    witnessed("ses_a", "coder", 0); witnessed("ses_a", "reviewer", 1)
    claim(o, "ses_a", "coder", 2, "UNWITNESSED earlier-process row"); claim(o, "ses_b", "coder", 3, "UNWITNESSED only")
    const admitted = await o.parse("ses_a")
    expect([admitted.scope, admitted.facts.length]).toEqual(["retained", 3])
    expect((await o.parse("ses_b")).facts).toHaveLength(1)
    // S moves to another worktree and records more there (the other instance's rows: this witness never saw them).
    for (const row of o.inventory.state.rows) row.local = false
    claim(o, "ses_a", "coder", 10, "recorded in the other worktree"); claim(o, "ses_b", "coder", 11, "recorded in the other worktree")
    const moved = await o.answer("ses_a")
    const body = JSON.parse(moved)
    expect(body.scope).toBe("this-instance")
    expect(body.facts.map((fact: object) => Object.keys(fact))).toEqual([["kind", "recorded_at", "agent"], ["kind", "recorded_at", "agent"]]) // 2 witnessed; no entry key
    const owned = o.witness.timeline("ses_a")
    if (owned.status !== "available") throw new Error("witness unavailable")
    expect(body.facts).toEqual(owned.events.map(event => ({ kind: event.kind, recorded_at: event.recorded_at, agent: event.agent })))
    // Deletion is the same bytes as a move, and names no reason.
    o.inventory.state.getFails.add("ses_a")
    expect(await o.answer("ses_a")).toBe(moved)
    expect(moved).not.toMatch(/moved|delet|elsewhere|UNWITNESSED|WITNESSED/)
    // 6: rows that were never witnessed give nothing when the Session is moved or deleted, and the two are the same bytes.
    const moveOnly = await o.answer("ses_b")
    o.inventory.state.getFails.add("ses_b")
    expect([moveOnly, await o.answer("ses_b")]).toEqual([UNAVAILABLE_BODY, UNAVAILABLE_BODY])
    // A continuation from one scope is refused in the other, both ways.
    o.inventory.state.getFails.clear()
    for (const row of o.inventory.state.rows) row.local = true
    for (let i = 0; i < 60; i++) { witnessed("ses_a", "coder", 100 + i) }
    const first = JSON.parse(await o.answer("ses_a"))
    expect([first.scope, first.facts.length, typeof first.continuation]).toEqual(["retained", 50, "string"])
    for (const row of o.inventory.state.rows) row.local = false
    expect(await o.answer("ses_a", first.continuation)).toBe(UNAVAILABLE_BODY)
    const fallback = JSON.parse(await o.answer("ses_a"))
    expect([fallback.scope, fallback.facts.length, typeof fallback.continuation]).toEqual(["this-instance", 50, "string"])
    // And the reverse: a fallback continuation is refused once the Session is admitted again.
    expect((await o.parse("ses_a", fallback.continuation)).facts).toHaveLength(12)
    for (const row of o.inventory.state.rows) row.local = true
    expect(await o.answer("ses_a", fallback.continuation)).toBe(UNAVAILABLE_BODY)
  })
})

test("3 read boundary: a row committed after the boundary read but before the release is absent from that answer and present on the next", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    claim(o, "ses_a", "coder", 0, "before")
    let open!: () => void
    o.inventory.state.readGate = new Promise<void>(resolve => { open = resolve })
    const pending = o.answer("ses_a") // The boundary is read now; the admission read waits on the gate.
    claim(o, "ses_a", "coder", 1, "committed while the admission read was in flight")
    open()
    const held = JSON.parse(await pending)
    expect(held.facts.map((fact: { excerpt: string }) => fact.excerpt)).toEqual(["before"])
    o.inventory.state.readGate = undefined
    expect((await o.parse("ses_a")).facts.map((fact: { excerpt: string }) => fact.excerpt)).toEqual(["before", "committed while the admission read was in flight"])
  })
})

test("every journal read, entry read and continuation takes one admission read of its own Session, and no read is made for a later page's family", async () => {
  await withOwner([{ id: "ses_a" }, { id: "ses_k", parentID: "ses_a" }], async o => {
    for (let i = 0; i < 60; i++) claim(o, "ses_a", "coder", i, "fact " + i)
    claim(o, "ses_k", "coder", 0)
    o.inventory.reads.length = 0; o.inventory.listed.length = 0
    const first = await o.parse("ses_a")
    expect(o.inventory.reads).toEqual(["ses_a"]) // The Session's own admission read, which also gives its Parent.
    expect(o.inventory.listed).toEqual(["ses_a"]) // Children are one native list.
    expect(first.children).toEqual([o.handle("ses_k")])
    o.inventory.reads.length = 0; o.inventory.listed.length = 0
    await o.parse("ses_a", first.continuation)
    await o.open("ses_a", first.facts[0].entry)
    expect([o.inventory.reads, o.inventory.listed]).toEqual([["ses_a", "ses_a"], []])
  })
})

test("4 another worktree: a Session local elsewhere is never listed or linked, and no answer changes because it exists", async () => {
  await withOwner([{ id: "ses_s" }], async o => {
    claim(o, "ses_s", "coder", 0)
    const alone = await o.answer("ses_s")
    // A child of S that lives in another worktree: it has rows and says S is its parent.
    o.inventory.state.rows.push({ id: "ses_t", parentID: "ses_s", local: false })
    claim(o, "ses_t", "coder", 1, "T's own work")
    expect(await o.answer("ses_s")).toBe(alone)
    expect(JSON.parse(alone).children).toEqual([])
    // The same child, local, is linked: the control.
    o.inventory.state.rows.find(row => row.id === "ses_t")!.local = true
    expect(JSON.parse(await o.answer("ses_s")).children).toHaveLength(1)
  })
})

test("8 classified row: absent with no trace; as a citation target not linked, the citing detail byte-identical to the removed case; an earlier handle is unavailable", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    claim(o, "ses_a", "coder", 0, "A"); claim(o, "ses_a", "coder", 20, "C")
    const baseline = await o.answer("ses_a")
    const hidden = claim(o, "ses_a", "coder", 10, "B")
    const withB = JSON.parse(await o.answer("ses_a"))
    expect(withB.facts.map((fact: { excerpt: string }) => fact.excerpt)).toEqual(["A", "B", "C"])
    const handleOfB = withB.facts[1].entry
    expect((await o.open("ses_a", handleOfB)).entry.text).toBe("B")
    classify(o, hidden.id)
    expect(await o.answer("ses_a")).toBe(baseline) // Byte for byte the Store without it.
    expect(await o.entry("ses_a", handleOfB)).toBe(UNAVAILABLE_BODY)
    // A cited observation, same Session and same scope: linked until it is classified.
    const observation = o.store.observe(actor("ses_a", "coder"), undefined, { phase: "started", tool: "bash", message_id: "m", call_id: "k", correlation_key: "key", observer_epoch: "e", input_digest: "d", capture_gap: false })
    at(iso(30), () => o.store.record(actor("ses_a", "reviewer"), undefined, { kind: "qa", statement: "cites it", verdict: "fail", evidence_ids: [observation.id] }))
    const qa = await entryOf(o, "ses_a", "qa")
    const linked = await o.open("ses_a", qa)
    expect(linked.entry.links).toHaveLength(1)
    expect(Object.keys(linked.entry.links[0])).toEqual(LINK_KEYS)
    const original = dataOf(o, observation.id)
    classify(o, observation.id)
    const whenClassified = await o.entry("ses_a", qa)
    expect(JSON.parse(whenClassified).entry.links).toEqual([])
    o.db.query("UPDATE ledger SET data=? WHERE id=?").run(original, observation.id)
    o.db.query("DELETE FROM ledger WHERE id=?").run(observation.id)
    expect(await o.entry("ses_a", qa)).toBe(whenClassified) // Same bytes when it was removed instead.
  })
})

/** A multi-choice question asked by `asker` of `answerer`, answered with the second choice. Returns both rows. */
function askAndAnswer(o: RetainedOwner, asker: string, answerer: string, options: { time?: number; reason?: string } = {}) {
  const time = options.time ?? 0
  const question = at(iso(time), () => o.store.collaboration.ask(actor(asker, "architect"), undefined, { question: "Which cache policy?", session_id: answerer, blocking: false,
    context: "QUESTION-CONTEXT", context_attachments: ["notes/attached.md"], answer_type: "multi-choice",
    choices: [{ id: "lru", answer: "LRU-LABEL" }, { id: "ttl", answer: "TTL-LABEL" }] }, { expected_session: answerer }))
  const answer = at(iso(time + 1), () => o.store.collaboration.answer(actor(answerer, "coder"), { question_id: question.id, choice_id: "ttl", ...(options.reason ? { reason: options.reason } : {}) }).record)
  return { question, answer }
}

test("9 copied choice: the label is shown only while its question links; otherwise null on first read and on redisplay, the list never carries it, the reason stays", async () => {
  await withOwner([{ id: "ses_q" }, { id: "ses_s" }, { id: "ses_elsewhere", local: false }], async o => {
    const { question, answer } = askAndAnswer(o, "ses_q", "ses_s", { reason: "TTL fits our clock" })
    const list = await o.parse("ses_s")
    expect(list.facts).toHaveLength(1)
    // The list cannot depend on the question: a multi-choice answer has no excerpt at all.
    expect(list.facts[0]).toMatchObject({ kind: "answer", excerpt: null, truncated: false })
    expect(JSON.stringify(list)).not.toContain("TTL-LABEL")
    const handle = list.facts[0].entry
    const linked = await o.open("ses_s", handle)
    expect(Object.keys(linked.entry)).toEqual(["kind", "recorded_at", "agent", "work", "text", "reason", "question", "attachments"])
    expect(linked.entry).toMatchObject({ kind: "answer", text: "TTL-LABEL", reason: "TTL fits our clock", attachments: [] })
    expect(Object.keys(linked.entry.question)).toEqual(LINK_KEYS)
    expect(linked.entry.question.session).not.toBeNull() // The question is in Q's own Session, linked by its Session handle.
    // The question's own detail (it is in an admitted Session): choices as the asker wrote them.
    const asked = await o.open("ses_q", linked.entry.question.entry)
    expect(asked.entry).toMatchObject({ kind: "question", text: "Which cache policy?", context: "QUESTION-CONTEXT", blocking: false,
      choices: [{ id: "lru", label: "LRU-LABEL" }, { id: "ttl", label: "TTL-LABEL" }], recipient: { kind: "session", agent: null }, attachments: ["notes/attached.md"] })
    // The question is classified later: the copy is withheld on the next read and on redisplay, and the reason stays.
    const original = dataOf(o, question.id)
    classify(o, question.id)
    for (const attempt of [1, 2]) {
      const withheld = (await o.open("ses_s", handle)).entry
      expect({ attempt, text: withheld.text, reason: withheld.reason, question: withheld.question }).toEqual({ attempt, text: null, reason: "TTL fits our clock", question: null })
    }
    expect(JSON.stringify(await o.answer("ses_s"))).not.toContain("TTL-LABEL")
    // Restored, it is shown again; and when the question's Session is not admitted it is withheld with the very same bytes.
    o.db.query("UPDATE ledger SET data=? WHERE id=?").run(original, question.id)
    expect((await o.open("ses_s", handle)).entry.text).toBe("TTL-LABEL")
    o.inventory.state.rows.find(row => row.id === "ses_q")!.local = false
    const notAdmitted = await o.entry("ses_s", handle)
    expect(JSON.parse(notAdmitted).entry).toMatchObject({ text: null, question: null, reason: "TTL fits our clock" })
    classify(o, question.id)
    o.inventory.state.rows.find(row => row.id === "ses_q")!.local = true
    expect(await o.entry("ses_s", handle)).toBe(notAdmitted) // Restricted, removed or out of scope: the same bytes.
    expect(answer.id).toBeTruthy()
  })
})

test("10 typed citations: a same-Session observation of the same Action is linked; another Action's, a non-observation row and every attachment string are not", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    const a = o.store.create("Fix cache expiry", "g", actor("ses_a")), b = o.store.create("Other Action", "g", actor("ses_a"))
    o.store.savePlan(a.id, 0, [{ id: "repro", kind: "task", title: "Reproduce" }], actor("ses_a"))
    o.store.select("ses_a", { action_id: a.id })
    const first = call(o, "ses_a", "coder", "c1", "bash", 0)
    const other = (() => { o.store.select("ses_a", { action_id: b.id }); const r = call(o, "ses_a", "coder", "c2", "bash", 10); o.store.select("ses_a", { action_id: a.id }); return r })()
    const noted = claim(o, "ses_a", "coder", 20, "a claim, not an observation")
    expect([first.started.action_id, other.started.action_id]).toEqual([a.id, b.id])
    const cite = (ids: string[], time: number) => at(iso(time), () => o.store.record(actor("ses_a", "reviewer"), { action_id: a.id, node_id: "repro" }, { kind: "qa", statement: "QA text", verdict: "fail", artifact_refs: ["tests/cache.test.ts"], evidence_ids: ids }))
    const qa = cite([first.started.id, first.finished.id], 30)
    const detail = (await o.open("ses_a", await entryOf(o, "ses_a", "qa"))).entry
    expect(Object.keys(detail)).toEqual(["kind", "recorded_at", "agent", "work", "text", "verdict", "references", "links"])
    expect(detail).toMatchObject({ kind: "qa", agent: "reviewer", text: "QA text", verdict: "fail", references: ["tests/cache.test.ts"],
      work: { action: "Fix cache expiry", task: "repro", task_title: null, revision: null } })
    expect(detail.links.map((link: { kind: string }) => link.kind)).toEqual(["tool-started", "tool-finished"]) // Stored order.
    expect(detail.links.every((link: { session: unknown }) => link.session === null)).toBe(true) // Same Session: no Session handle.
    // Not linked: an observation the citing record's Action does not own (rewritten after the write), and a claim named as evidence.
    const tampered = JSON.parse(dataOf(o, qa.id))
    tampered.data.evidence_ids = [first.started.id, other.started.id, noted.id, "no-such-row"]
    o.db.query("UPDATE ledger SET data=? WHERE id=?").run(JSON.stringify(tampered), qa.id)
    const rewritten = (await o.open("ses_a", await entryOf(o, "ses_a", "qa"))).entry
    expect(rewritten.links.map((link: { kind: string }) => link.kind)).toEqual(["tool-started"])
    // Attachment strings are authored text, never links, even when one names a real record.
    const question = at(iso(40), () => o.store.collaboration.ask(actor("ses_a", "architect"), undefined, { question: "Q?", to_agent: "coder", blocking: false, context_attachments: [first.started.id, "tests/x.ts"] }))
    const asked = (await o.open("ses_a", await entryOf(o, "ses_a", "question"))).entry
    expect(asked).toMatchObject({ attachments: [first.started.id, "tests/x.ts"], recipient: { kind: "manual", agent: "coder" } })
    expect(JSON.stringify(asked)).not.toContain("links")
    expect(question.id).toBeTruthy()
  })
})

test("10a cross-Session citations are not navigable: nine other Sessions, in four different states, give the same bytes and one native read", async () => {
  const sessions = Array.from({ length: 9 }, (_, i) => `ses_o${i}`)
  await withOwner([{ id: "ses_s" }, ...sessions.map(id => ({ id }))], async o => {
    const a = o.store.create("Shared Action", "g", actor("ses_s"))
    const cited: string[] = []
    for (const [index, session] of sessions.entries()) {
      o.store.select(session, { action_id: a.id })
      cited.push(call(o, session, "coder", "c" + index, "bash", index * 3).started.id)
    }
    o.store.select("ses_s", { action_id: a.id })
    at(iso(100), () => o.store.record(actor("ses_s", "reviewer"), { action_id: a.id }, { kind: "qa", statement: "cites nine", verdict: "fail", evidence_ids: cited }))
    const qa = await entryOf(o, "ses_s", "qa")
    o.inventory.reads.length = 0
    const baseline = await o.entry("ses_s", qa)
    expect(JSON.parse(baseline).entry.links).toEqual([])
    expect(o.inventory.reads).toEqual(["ses_s"]) // Its own admission, and nothing for any citation.
    const states: Array<[string, () => void]> = [
      ["one cited Session in another worktree", () => { o.inventory.state.rows.find(row => row.id === "ses_o2")!.local = false }],
      ["one cited row classified (before the read)", () => classify(o, cited[3]!)],
      ["one cited row removed", () => { o.db.query("DELETE FROM ledger WHERE id=?").run(cited[4]!) }],
      ["every cited Session unreadable", () => { for (const id of sessions) o.inventory.state.getFails.add(id) }],
    ]
    for (const [label, change] of states) {
      change()
      o.inventory.reads.length = 0
      expect(await o.entry("ses_s", qa), label).toBe(baseline)
      expect(o.inventory.reads, label).toEqual(["ses_s"])
    }
  })
})

test("10b question link, one probe: an answer links its question and reads one admission for that Session; out of scope or classified between the reads, the bytes are the same", async () => {
  await withOwner([{ id: "ses_q" }, { id: "ses_s" }], async o => {
    askAndAnswer(o, "ses_q", "ses_s")
    const handle = (await o.parse("ses_s")).facts[0].entry
    o.inventory.reads.length = 0
    const linked = JSON.parse(await o.entry("ses_s", handle)).entry
    expect(o.inventory.reads).toEqual(["ses_s", "ses_q"]) // Exactly one admission read for the question's Session.
    expect([linked.text, linked.question === null]).toEqual(["TTL-LABEL", false])
    // Q in another worktree.
    o.inventory.state.rows.find(row => row.id === "ses_q")!.local = false
    o.inventory.reads.length = 0
    const away = await o.entry("ses_s", handle)
    expect(o.inventory.reads).toEqual(["ses_s", "ses_q"])
    expect(JSON.parse(away).entry).toMatchObject({ text: null, question: null })
    o.inventory.state.rows.find(row => row.id === "ses_q")!.local = true
    // The question is classified AFTER the pre-read and before the release block: the read of Q is held while it happens.
    const question = (o.db.query("SELECT id FROM ledger WHERE kind='question'").get() as { id: string }).id
    const original = dataOf(o, question)
    let open!: () => void
    o.inventory.state.readGate = new Promise<void>(resolve => { open = resolve })
    const pending = o.entry("ses_s", handle)
    classify(o, question)
    open()
    const between = await pending
    o.inventory.state.readGate = undefined
    expect(between).toBe(away) // The same bytes whether Q was out of scope or the question was classified in between.
    // Restricted before the pre-read: no probe is made at all, and the bytes are still the same.
    o.inventory.reads.length = 0
    expect(await o.entry("ses_s", handle)).toBe(away)
    expect(o.inventory.reads).toEqual(["ses_s"])
    o.db.query("UPDATE ledger SET data=? WHERE id=?").run(original, question)
    expect(JSON.parse(await o.entry("ses_s", handle)).entry.text).toBe("TTL-LABEL")
  })
})

const claimData = (statement: string) => ({ statement, evidence_ids: [], artifact_refs: [], verification: "agent-reported; not independently validated by Loom" })

test("11, 12 `system` rows and unreadable rows are never facts: no flag, count or position, and the answer is byte for byte the one without them", async () => {
  await withOwner([{ id: "ses_a" }, { id: "ses_b" }], async o => {
    claim(o, "ses_a", "coder", 0, "visible"); claim(o, "ses_b", "coder", 1, "B's own")
    const baseline = await o.answer("ses_a"), baselineB = await o.answer("ses_b")
    // Loom's own rows written for S while serving another Session's operation.
    rawRow(o, { session: "ses_a", kind: "result", agent: "system", at: iso(2), data: { format: "loom-question-respondent-binding/v1", question_id: "q", session_id: "ses_x", agent: "a" } })
    rawRow(o, { session: "ses_a", kind: "claim", agent: "system", at: iso(2), data: claimData("system claim") })
    // Rows the Store would never have written: oversized, bytes that contradict the session column or the id column, a time that is not
    // the Store's one form, a list field of the wrong type and an observation phase that is not a step. (Invalid JSON cannot be stored at
    // all: the ledger's own expression indexes reject it, and the journal's SQL guards it anyway.)
    rawRow(o, { session: "ses_a", kind: "claim", at: iso(3), data: claimData("x".repeat(400000)) })
    const forged = rawRow(o, { session: "ses_b", kind: "claim", at: iso(4), data: claimData("claims to be B's but is in A's column") })
    o.db.query("UPDATE ledger SET session_id='ses_a' WHERE id=?").run(forged)
    const mismatchedID = rawRow(o, { session: "ses_a", kind: "claim", at: iso(5), data: claimData("id column differs") })
    o.db.query("UPDATE ledger SET id='another-id' WHERE id=?").run(mismatchedID)
    rawRow(o, { session: "ses_a", kind: "claim", at: "2026-12-10 12:00:06", data: claimData("not canonical time") })
    rawRow(o, { session: "ses_a", kind: "claim", at: iso(7), data: { ...claimData(""), statement: 7 } })
    rawRow(o, { session: "ses_a", kind: "observation", at: iso(8), data: { phase: "learning-notice", tool: "bash" } })
    rawRow(o, { session: "ses_a", kind: "observation", at: iso(9), data: { phase: "finished", tool: "bash", status: "cancelled" } })
    rawRow(o, { session: "ses_a", kind: "assignment", at: iso(10), data: { statement: "a legacy kind" } })
    expect(await o.answer("ses_a")).toBe(baseline)
    expect(await o.answer("ses_b")).toBe(baselineB) // The forged row is nobody's.
    // Positive control: a readable row of the same shapes does appear.
    rawRow(o, { session: "ses_a", kind: "claim", at: iso(11), data: claimData("readable") })
    expect((await o.parse("ses_a")).facts.map((fact: { excerpt: string }) => fact.excerpt)).toEqual(["visible", "readable"])
    expect(o.inventory.reports).toEqual([])
  })
})

test("13 hostile text is returned exactly as written, as JSON string values the page can only insert as text; a 131,000-character tool ID is not cut or normalized", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    const hostile = `<img src=x onerror=alert(1)>"'</script> javascript:alert(1)‮evil⁦\u0007\u0000 ../../etc/passwd ses_leak ${"́".repeat(3)}`
    const tool = "T".repeat(131000)
    claim(o, "ses_a", "coder", 0, hostile)
    rawRow(o, { session: "ses_a", kind: "observation", at: iso(1), data: { phase: "started", tool, message_id: "m", call_id: "c", correlation_key: "k", observer_epoch: "e", input_digest: "d" } })
    rawRow(o, { session: "ses_a", kind: "observation", at: iso(2), data: { phase: "skill-load-result", skill_id: hostile } })
    const text = await o.answer("ses_a")
    const body = JSON.parse(text)
    expect(body.facts[0].excerpt).toBe(hostile.trim())
    expect([body.facts[1].tool.length, body.facts[1].tool === tool]).toEqual([131000, true])
    expect(body.facts[2].skill).toBe(hostile)
    const detail = (await o.open("ses_a", body.facts[0].entry)).entry
    expect(detail.text).toBe(hostile.trim())
    // The server adds no markup, link or escape of its own: a control or bidi character is JSON, and nothing else changed.
    expect(JSON.stringify(JSON.parse(text))).toBe(text)
    expect(Object.keys(detail)).not.toContain("html")
  })
})

test("14 changed between list and open: a deleted, rewritten or newly classified row is unavailable on open; work committed into a range already read refuses the continuation", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    const rows = [claim(o, "ses_a", "coder", 0, "one"), claim(o, "ses_a", "coder", 1, "two"), claim(o, "ses_a", "coder", 2, "three")]
    const facts = (await o.parse("ses_a")).facts
    expect((await o.open("ses_a", facts[2].entry)).entry.text).toBe("three") // Control: unchanged opens.
    const original = dataOf(o, rows[0]!.id)
    o.db.query("DELETE FROM ledger WHERE id=?").run(rows[0]!.id)
    expect(await o.entry("ses_a", facts[0].entry)).toBe(UNAVAILABLE_BODY)
    o.db.query("INSERT INTO ledger(seq,id,session_id,kind,data) VALUES((SELECT seq FROM sqlite_sequence WHERE name='ledger')+1,?,?,?,?)").run(rows[0]!.id, "ses_a", "claim", original)
    o.db.query("UPDATE ledger SET data=? WHERE id=?").run(dataOf(o, rows[1]!.id).replace("two", "TWO"), rows[1]!.id) // Same seq, different bytes.
    expect(await o.entry("ses_a", facts[1].entry)).toBe(UNAVAILABLE_BODY)
    classify(o, rows[2]!.id)
    expect(await o.entry("ses_a", facts[2].entry)).toBe(UNAVAILABLE_BODY)
  })
  await withOwner([{ id: "ses_a" }], async o => {
    for (let i = 0; i < 52; i++) claim(o, "ses_a", "reviewer", i, "fact " + i)
    const first = await o.parse("ses_a")
    expect(first.facts).toHaveLength(50)
    claim(o, "ses_a", "coder", 500, "later") // After everything read: the continuation still works.
    expect((await o.parse("ses_a", first.continuation)).facts.map((fact: { excerpt: string }) => fact.excerpt)).toEqual(["fact 50", "fact 51", "later"])
    claim(o, "ses_a", "architect", 25, "committed into the range already read") // A clock set-back: sorts inside it.
    expect(await o.answer("ses_a", first.continuation)).toBe(UNAVAILABLE_BODY)
    expect((await o.parse("ses_a")).facts.some((fact: { excerpt: string }) => fact.excerpt === "committed into the range already read")).toBe(true)
  })
})

test("15 handles: forged, tampered, another owner's, another Session's, from a stopped owner or unrelated to any row are the same bytes; one row and its bytes always give one handle", async () => {
  const f = ledgerFile()
  const earlier = openOwner(f.file, [{ id: "ses_a" }, { id: "ses_b" }])
  let stale = ""
  try {
    await earlier.listed()
    claim(earlier, "ses_a", "coder", 0, "A's"); claim(earlier, "ses_b", "coder", 1, "B's")
    stale = (await earlier.parse("ses_a")).facts[0].entry
  } finally { earlier.close() }
  const o = openOwner(f.file, [{ id: "ses_a" }, { id: "ses_b" }])
  try {
    await o.listed()
    const [a, b] = [(await o.parse("ses_a")).facts[0].entry as string, (await o.parse("ses_b")).facts[0].entry as string]
    expect((await o.open("ses_a", a)).entry.text).toBe("A's") // Control.
    expect((await o.parse("ses_a")).facts[0].entry).toBe(a) // The same row and bytes: the same handle.
    expect(a.length).toBeLessThanOrEqual(ENTRY_HANDLE_CHARS)
    // Nothing readable inside: no record ID, sequence or digest can be recovered from a handle.
    const row = o.db.query("SELECT id,seq,data FROM ledger WHERE session_id='ses_a'").get() as { id: string; seq: number; data: string }
    const opaque = Buffer.from(a, "base64url"), seq = Buffer.alloc(8)
    seq.writeBigUInt64BE(BigInt(row.seq))
    const digest = createHash("sha256").update(row.data, "utf8").digest()
    expect([opaque.includes(Buffer.from(row.id)), opaque.includes(seq), opaque.includes(digest), a.includes(row.id)]).toEqual([false, false, false, false])
    const tampered = a.slice(0, 20) + (a[20] === "A" ? "B" : "A") + a.slice(21)
    const answers = new Set<string>()
    for (const handle of [stale, tampered, "", "A".repeat(256), "A".repeat(300), a.toUpperCase(), a + "=", "../" + a, "x".repeat(60), b]) answers.add(await o.entry("ses_a", handle))
    answers.add(await o.entry("ses_b", a)) // Another Session's handle paired with this entry.
    for (const body of [{ handle: 5, entry: a }, { handle: o.handle("ses_a").handle, entry: 5 }]) await o.journal.entry(body.handle as never, body.entry as never, json => answers.add(json))
    answers.add(await o.entry("ses_a", a).then(() => { o.inventory.dispose(); return o.entry("ses_a", a) })) // The owner stopped: every handle is gone.
    expect([...answers]).toEqual([UNAVAILABLE_BODY])
  } finally { o.close(); f.done() }
  // The codec on its own: round trip, bound to its Session, bounded in size, and gone with its owner.
  const lifetime = new AbortController(), codec = createEntryHandles(lifetime.signal)
  const content = { session: "ses_native_x", seq: 20001, record_id: "6f9cb905-8e5f-4f6e-9e0b-0d9d6f1c2a3b", sha256: "ab".repeat(32) }
  const sealed = codec.seal(content)!
  expect(codec.open(sealed, "ses_native_x")).toEqual({ seq: 20001, record_id: content.record_id, sha256: content.sha256 })
  expect([codec.open(sealed, "ses_native_y"), codec.seal({ ...content, record_id: "r".repeat(200) }), codec.seal({ ...content, sha256: "short" })]).toEqual([undefined, undefined, undefined])
  expect(codec.seal(content)).toBe(sealed)
  expect(createEntryHandles(new AbortController().signal).open(sealed, "ses_native_x")).toBeUndefined() // Another owner generation.
  lifetime.abort()
  expect([codec.open(sealed, "ses_native_x"), codec.seal(content)]).toEqual([undefined, undefined])
})

test("17 a tool's host status is the host's own for that call: an error call in a task later reported complete shows both, and a completed call says nothing about a child or a task", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    const a = o.store.create("Fix cache expiry", "g", actor("ses_a"))
    o.store.savePlan(a.id, 0, [{ id: "repro", kind: "task", title: "Repro" }], actor("ses_a"))
    o.store.select("ses_a", { action_id: a.id, node_id: "repro" })
    const failed = call(o, "ses_a", "coder", "c1", "bash", 0, "error")
    const child = call(o, "ses_a", "coder", "c2", "subagent", 5, "completed")
    at(iso(10), () => o.store.collaboration.complete(actor("ses_a", "coder"), { work_ref: workReference(o.store.action(a.id), o.store.plan(a.id), "repro"), statement: "Fixed and verified" }))
    const facts = (await o.parse("ses_a")).facts
    const finished = facts.filter((fact: { kind: string }) => fact.kind === "tool-finished")
    expect(finished.map((fact: { tool: string; status: string }) => [fact.tool, fact.status])).toEqual([["bash", "error"], ["subagent", "completed"]])
    const error = (await o.open("ses_a", finished[0].entry)).entry, done = (await o.open("ses_a", finished[1].entry)).entry
    expect(Object.keys(error)).toEqual(["kind", "recorded_at", "agent", "work", "tool", "status", "matched", "start", "unmatched"])
    expect([error.status, error.matched, error.unmatched, error.work]).toEqual(["error", true, null, { action: "Fix cache expiry", task: "repro", task_title: null, revision: null }])
    expect([done.tool, done.status]).toEqual(["subagent", "completed"])
    // Nothing in either says the task failed or succeeded, or anything of the child; the error text is never kept.
    const wire = JSON.stringify([error, done, facts])
    expect(wire).not.toMatch(/ERROR-SECRET|RESULT-SECRET|INPUT-SECRET|fail|success|child|prompt|return/i)
    const plan = JSON.parse(await o.plan("ses_a", JSON.parse(o.actions.list(o.handle("ses_a").handle)).actions[0].handle)).plan
    expect(plan.nodes[0].progress.state).toBe("reported-complete")
    expect([failed.finished.data.status, child.finished.data.status]).toEqual(["error", "completed"])
  })
})

test("18 start and finish pairing: both directions agree on the same predicate, the stored `matched` stays a historical report, and a hidden start looks like a missing one", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    const { started, finished } = call(o, "ses_a", "coder", "c1", "subagent", 0)
    const startID = started.id, finishID = finished.id
    const originals = { start: dataOf(o, startID), finish: dataOf(o, finishID) }
    const startSeq = (o.db.query("SELECT seq FROM ledger WHERE id=?").get(startID) as { seq: number }).seq
    const extras: string[] = []
    /** Both entries, read fresh from a new list. A start that is not a readable fact has no entry. */
    const both = async () => {
      const facts = (await o.walk("ses_a")).facts
      const [s, f] = [facts.find(fact => fact.kind === "tool-started"), facts.find(fact => fact.kind === "tool-finished")]
      return { start: s ? (await o.open("ses_a", s.entry)).entry : undefined, finish: f ? (await o.open("ses_a", f.entry)).entry : undefined, entries: { s: s?.entry as string, f: f?.entry as string },
        // ARS-023 A2: the list's paired outcome is decided by the same predicate as the entry's `finish` link, in every case below.
        outcome: s?.dispatch?.outcome ?? null }
    }
    const control = await both()
    expect([control.start.finish?.kind, control.finish.start?.kind, control.finish.matched, control.finish.unmatched, control.start.capture_gap]).toEqual(["tool-finished", "tool-started", true, null, false])
    expect(control.outcome).toBe("completed")
    expect([control.finish.start.entry, control.start.finish.entry]).toEqual([control.entries.s, control.entries.f]) // Each names the other's handle.
    expect((await o.open("ses_a", control.finish.start.entry)).entry.kind).toBe("tool-started")
    const patch = (id: string, path: string, value: unknown) => o.db.query("UPDATE ledger SET data=json_set(data,?,json(?)) WHERE id=?").run(path, JSON.stringify(value), id)
    const restore = () => {
      for (const id of extras.splice(0)) o.db.query("DELETE FROM ledger WHERE id=?").run(id)
      o.db.query("UPDATE ledger SET data=?,seq=? WHERE id=?").run(originals.start, startSeq, startID)
      o.db.query("UPDATE ledger SET data=? WHERE id=?").run(originals.finish, finishID)
    }
    const broken: Array<[string, () => void]> = [
      ["a different row agent", () => patch(startID, "$.agent", "someone-else")],
      ["a different input digest", () => patch(startID, "$.data.input_digest", "f".repeat(64))],
      ["a different correlation key", () => patch(startID, "$.data.correlation_key", "other-key")],
      ["a different observer epoch", () => patch(startID, "$.data.observer_epoch", "other-epoch")],
      ["a different tool", () => patch(startID, "$.data.tool", "other-tool")],
      ["a different message", () => patch(startID, "$.data.message_id", "other-message")],
      ["a different call", () => patch(startID, "$.data.call_id", "other-call")],
      ["a capture gap at the start", () => patch(startID, "$.data.capture_gap", true)],
      ["a start after the finish", () => o.db.query("UPDATE ledger SET seq=(SELECT max(seq)+1 FROM ledger) WHERE id=?").run(startID)],
      ["the finish naming another start", () => patch(finishID, "$.data.start_id", "some-other-start")],
      ["the finish no longer captured at start", () => patch(finishID, "$.data.attribution", "missing-start; not assigned to current work")],
      ["a second start with the same correlation key", () => extras.push(rawRow(o, { session: "ses_a", kind: "observation", at: iso(50), data: { ...JSON.parse(originals.start).data } }))],
      ["a second start of another tool with the same correlation key", () => extras.push(rawRow(o, { session: "ses_a", kind: "observation", at: iso(52), data: { ...JSON.parse(originals.start).data, tool: "bash" } }))],
      ["a second finish naming the start", () => extras.push(rawRow(o, { session: "ses_a", kind: "observation", at: iso(51), data: { ...JSON.parse(originals.finish).data } }))],
    ]
    for (const [label, change] of broken) {
      change()
      const state = await both()
      expect([label, state.start?.finish, state.finish?.start, state.outcome]).toEqual([label, null, null, null])
      // Whatever the finish was recorded as stays the historical report; it is not a current link.
      if (label !== "the finish no longer captured at start" && state.finish) expect([label, state.finish.matched]).toEqual([label, true])
      restore()
      const back = await both()
      expect(back.finish.start).not.toBeNull() // Back to paired.
      expect(back.outcome).toBe("completed")
    }
    // A start that is classified, removed or unreadable is a hidden or missing start: the finish is byte for byte the same.
    const asRead = async () => JSON.stringify((await both()).finish)
    classify(o, startID)
    const classified = await asRead()
    restore()
    o.db.query("DELETE FROM ledger WHERE id=?").run(startID)
    const removed = await asRead()
    o.db.query("INSERT INTO ledger(seq,id,session_id,kind,data) VALUES((SELECT seq FROM sqlite_sequence WHERE name='ledger')+1,?,?,?,?)").run(startID, "ses_a", "observation", originals.start)
    o.db.query("UPDATE ledger SET data=json_set(data,'$.created_at','2026-12-10 12:00:00') WHERE id=?").run(startID) // Unreadable: not the Store's time form.
    const unreadable = await asRead()
    expect(JSON.parse(classified)).toMatchObject({ matched: true, start: null, unmatched: null })
    expect([removed, unreadable]).toEqual([classified, classified])
    o.db.query("UPDATE ledger SET data=? WHERE id=?").run(originals.start, startID)
    // A finish with no captured start is `matched: false`, with its reason code and no link.
    const lone = at(iso(100), () => o.observer.after({ sessionID: "ses_a", agent: "coder", messageID: "m9", id: "c9", tool: "bash", input: { command: "x" }, status: "completed", result: { content: "r" } } as never, true))!
    expect(lone.data.attribution).toBe("missing-start; not assigned to current work")
    const loneEntry = (await o.walk("ses_a")).facts.filter(fact => fact.kind === "tool-finished").at(-1)!
    expect((await o.open("ses_a", loneEntry.entry)).entry).toMatchObject({ matched: false, unmatched: "missing-start", start: null })
    // A reason Loom does not name, or none at all, is `other`: the stored text itself is never shown.
    for (const attribution of ["novel-reason; with a detail that must not leak", "no separator at all", 7]) {
      o.db.query("UPDATE ledger SET data=json_set(data,'$.data.attribution',json(?)) WHERE id=?").run(JSON.stringify(attribution), lone.id)
      const entry = (await o.open("ses_a", (await o.walk("ses_a")).facts.filter(fact => fact.kind === "tool-finished").at(-1)!.entry)).entry
      expect([attribution, entry.matched, entry.unmatched, entry.start]).toEqual([attribution, false, "other", null])
      expect(JSON.stringify(entry)).not.toContain("must not leak")
    }
  })
})

// ARS-023 A2 / DS-004 "Isolated Part A": the paired host outcome of a retained `subagent` start, on the journal list only.
/** Only the host's start of a call, as the real observer records it; `ended` records only its end. */
const begun = (o: RetainedOwner, session: string, agent: string, id: string, tool: string, time: number) =>
  at(iso(time), () => o.observer.before({ sessionID: session, agent, messageID: `message-${id}`, id, tool, input: { command: "INPUT-SECRET" } } as never))!
const ended = (o: RetainedOwner, session: string, agent: string, id: string, tool: string, time: number, status: "completed" | "error" = "completed") =>
  at(iso(time), () => o.observer.after({ sessionID: session, agent, messageID: `message-${id}`, id, tool, input: { command: "INPUT-SECRET" }, status,
    ...(status === "completed" ? { result: { content: "RESULT-SECRET" } } : { error: { message: "ERROR-SECRET" } }) } as never, true))!
const DISPATCH = (outcome: "completed" | "error" | null) => ({ outcome, reported_recipient: null })

test("A1 outcome: only a retained subagent start carries `dispatch`; its outcome is the paired finish's host status, and every absent, unpaired, ambiguous or differently spelled case is null", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    call(o, "ses_a", "coder", "b1", "bash", 0)
    call(o, "ses_a", "general", "d1", "subagent", 10, "completed")
    call(o, "ses_a", "general", "d2", "subagent", 20, "error")
    call(o, "ses_a", "general", "d3", "subagent", 30, "completed") // Repeated attempts stay distinct.
    begun(o, "ses_a", "general", "d4", "subagent", 40)             // Started and never finished.
    ended(o, "ses_a", "general", "orphan", "subagent", 50)         // Finished with no start of its own.
    for (const [id, tool, time] of [["m1", "Subagent", 60], ["m2", "SUBAGENT", 70], ["m3", "subagents", 80]] as const) call(o, "ses_a", "general", id, tool, time)
    begun(o, "ses_a", "general", "amb", "subagent", 100); begun(o, "ses_a", "general", "amb", "subagent", 101) // Two starts for one host call:
    ended(o, "ses_a", "general", "amb", "subagent", 102)                                                      // the finish cannot name its start.
    claim(o, "ses_a", "coder", 200)
    const { facts } = await o.walk("ses_a")
    expect(facts.map(fact => [fact.kind, fact.tool ?? null, "dispatch" in fact ? fact.dispatch : "absent"])).toEqual([
      ["tool-started", "bash", null], ["tool-finished", "bash", null],
      ["tool-started", "subagent", DISPATCH("completed")], ["tool-finished", "subagent", null],
      ["tool-started", "subagent", DISPATCH("error")], ["tool-finished", "subagent", null],
      ["tool-started", "subagent", DISPATCH("completed")], ["tool-finished", "subagent", null],
      ["tool-started", "subagent", DISPATCH(null)],
      ["tool-finished", "subagent", null],
      ["tool-started", "Subagent", null], ["tool-finished", "Subagent", null], ["tool-started", "SUBAGENT", null], ["tool-finished", "SUBAGENT", null],
      ["tool-started", "subagents", null], ["tool-finished", "subagents", null],
      ["tool-started", "subagent", DISPATCH(null)], ["tool-started", "subagent", DISPATCH(null)], ["tool-finished", "subagent", null],
      ["claim", null, "absent"]])
    // The finish keeps its own status in the same list, and its dispatch is never non-null: a finish is not a second dispatch.
    expect(facts.filter(fact => fact.kind === "tool-finished").map(fact => fact.status)).toEqual(["completed", "completed", "error", "completed", "completed", "completed", "completed", "completed", "completed"])
    // Nothing else changes the closed key set: `dispatch` follows the kind's own keys.
    expect(Object.keys(facts[2]!)).toEqual(["kind", "recorded_at", "agent", "entry", "tool", "dispatch"])
    expect(Object.keys(facts[2]!.dispatch)).toEqual(["outcome", "reported_recipient"])
    // The entry route has no `dispatch` key, for a start or a finish (ARS-023 A3 P5).
    for (const fact of [facts[2]!, facts[3]!]) expect(Object.keys((await o.open("ses_a", fact.entry)).entry)).not.toContain("dispatch")
    // A finish whose stored status is neither completed nor error is not a journal fact, so it pairs with nothing; a hidden finish the same.
    const finishOf = (id: string) => (o.db.query("SELECT id FROM ledger WHERE json_extract(data,'$.data.phase')='finished' AND json_extract(data,'$.data.call_id')=?").get(id) as { id: string }).id
    const outcomesOf = async () => (await o.walk("ses_a")).facts.filter(fact => fact.dispatch).map(fact => fact.dispatch.outcome)
    const control = await outcomesOf()
    expect(control).toEqual(["completed", "error", "completed", null, null, null])
    // A hidden row is indistinguishable from an absent one: a classified copy of d1's start (same host call) leaves d1 paired and counts for nothing.
    const d1Start = (o.db.query("SELECT data FROM ledger WHERE json_extract(data,'$.data.phase')='started' AND json_extract(data,'$.data.call_id')='d1'").get() as { data: string }).data
    classify(o, rawRow(o, { session: "ses_a", kind: "observation", agent: "general", at: iso(55), data: JSON.parse(d1Start).data }))
    expect(await outcomesOf()).toEqual(control)
    o.db.query("UPDATE ledger SET data=json_set(data,'$.data.status','running') WHERE id=?").run(finishOf("d3"))
    expect(await outcomesOf()).toEqual(["completed", "error", null, null, null, null])
    o.db.query("UPDATE ledger SET data=json_set(data,'$.data.status','completed') WHERE id=?").run(finishOf("d3"))
    classify(o, finishOf("d2"))
    expect(await outcomesOf()).toEqual(["completed", null, "completed", null, null, null])
  })
})

test("A1 outcome is read from the whole snapshot, so a start at the end of page 1 shows the outcome of its finish on page 2, in order and with each finish at its own time", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    for (let i = 0; i < 49; i++) claim(o, "ses_a", "coder", i)
    begun(o, "ses_a", "general", "d1", "subagent", 100); begun(o, "ses_a", "general", "d2", "subagent", 101) // Page 1 ends at 50 facts, inside the pair.
    ended(o, "ses_a", "general", "d1", "subagent", 102); ended(o, "ses_a", "general", "d2", "subagent", 103, "error")
    begun(o, "ses_a", "general", "d3", "subagent", 104)
    const first = await o.parse("ses_a")
    expect(first.facts).toHaveLength(50)
    expect(first.facts.slice(-1).map((fact: { dispatch: unknown }) => fact.dispatch)).toEqual([DISPATCH("completed")])
    const second = await o.parse("ses_a", first.continuation)
    expect(second.facts.map((fact: { kind: string; dispatch?: unknown }) => [fact.kind, fact.dispatch])).toEqual([
      ["tool-started", DISPATCH("error")], ["tool-finished", null], ["tool-finished", null], ["tool-started", DISPATCH(null)]])
  })
})

test("A1 outcome is bound into the consumed prefix: a finish that pairs, or a second start that unpairs, a start already read makes the next page revised, and an unrelated later record does not", async () => {
  const pageOne = async (o: RetainedOwner, finish: boolean) => {
    for (let i = 0; i < 49; i++) claim(o, "ses_a", "coder", i)
    begun(o, "ses_a", "general", "d1", "subagent", 100)  // The 50th fact: the last of page 1.
    if (finish) ended(o, "ses_a", "general", "d1", "subagent", 101)
    claim(o, "ses_a", "coder", 200); claim(o, "ses_a", "coder", 201)
    const first = await o.parse("ses_a")
    expect(first.facts.at(-1).dispatch).toEqual(DISPATCH(finish ? "completed" : null))
    expect(first.continuation).not.toBeNull()
    return first.continuation as string
  }
  // P4: an unfinished start on page 1 whose finish arrives (recorded between the start and the later records) is a changed read.
  await withOwner([{ id: "ses_a" }], async o => {
    const next = await pageOne(o, false)
    ended(o, "ses_a", "general", "d1", "subagent", 101)
    expect(await o.answer("ses_a", next)).toBe(UNAVAILABLE_BODY)
    expect((await o.parse("ses_a")).facts.find((fact: { dispatch?: unknown }) => fact.dispatch).dispatch).toEqual(DISPATCH("completed")) // A fresh read shows it.
  })
  // The same finish arriving AFTER every other fact is also a changed read: the start's outcome is what changed, not the order of what follows.
  await withOwner([{ id: "ses_a" }], async o => {
    const next = await pageOne(o, false)
    ended(o, "ses_a", "general", "d1", "subagent", 500)
    expect(await o.answer("ses_a", next)).toBe(UNAVAILABLE_BODY)
  })
  // A pairing that stops: a second start with the same host call turns a completed start ambiguous (condition 7), so page 1's outcome is stale.
  await withOwner([{ id: "ses_a" }], async o => {
    const next = await pageOne(o, true)
    begun(o, "ses_a", "general", "d1", "subagent", 300)
    expect(await o.answer("ses_a", next)).toBe(UNAVAILABLE_BODY)
  })
  // Controls: an unrelated record, a finish of another call, and a start of another call change no consumed outcome, so the continuation reads on.
  for (const [label, write] of [["an unrelated claim", (o: RetainedOwner) => claim(o, "ses_a", "coder", 300)],
    ["another call's finish", (o: RetainedOwner) => { begun(o, "ses_a", "general", "e1", "subagent", 150); ended(o, "ses_a", "general", "e1", "subagent", 151) }]] as const) {
    await withOwner([{ id: "ses_a" }], async o => {
      const next = await pageOne(o, false)
      write(o)
      const second = await o.parse("ses_a", next)
      expect(second.facts, label).not.toBeUndefined()
      expect(second.facts.length, label).toBeGreaterThanOrEqual(2)
    })
  }
})

test("A1 outcome adds no statement per start and no host statement: a page costs the same statements for 3 dispatches and for 40, and the native reads and placement checks equal those of the same journal of ordinary calls", async () => {
  const statements = async (calls: number, tool: string) => withOwner([{ id: "ses_a" }], async o => {
    for (let i = 0; i < calls; i++) call(o, "ses_a", "general", `d${i}`, tool, i * 2)
    const prepared: string[] = []
    const prepare = o.db.prepare.bind(o.db)
    o.db.prepare = ((sql: string) => { prepared.push(sql); return prepare(sql) }) as never
    const first = await o.parse("ses_a")
    const hostReads = JSON.stringify([o.inventory.reads, o.inventory.listed, o.inventory.placement.state.calls])
    return { prepared: prepared.length, facts: first.facts.length, hostReads }
  })
  const small = await statements(3, "subagent"), large = await statements(40, "subagent")
  expect([small.facts, large.facts]).toEqual([6, 50])
  expect(large.prepared).toBe(small.prepared) // One pass over the snapshot, whatever the number of starts.
  const ordinary = await statements(40, "bash")
  expect(ordinary.hostReads).toBe(large.hostReads) // A2 issues no host statement of its own (ARS-023 A3 P8).
  expect(ordinary.prepared).toBe(large.prepared)
})

// The 100,000-row insert and the reads after it take 6-9 s on a CPU of a busy host and up to about 18 s on a CPU shared with one more busy
// process, against a 10 s deadline. The deadline is a hang detector with room for a loaded runner, not a performance bound.
test("20 family eligibility: a real child links both ways; a fork, a child elsewhere, a child over the row bound and a failed read each omit only their own link; an unqualified host reads nothing", async () => {
  const rows: NativeRow[] = [{ id: "ses_p" }, { id: "ses_child", parentID: "ses_p" }, { id: "ses_fork", parentID: "ses_p", fork: true },
    { id: "ses_away", parentID: "ses_p", local: false }, { id: "ses_big", parentID: "ses_p" }]
  await withOwner(rows, async o => {
    for (const id of ["ses_p", "ses_child", "ses_fork", "ses_big"]) claim(o, id, "coder", 0, "work of " + id)
    const big = o.db.query("INSERT INTO ledger(id,session_id,kind,data) VALUES(?,?,?,?)")
    o.db.exec("BEGIN")
    for (let i = 0; i < ENGINEERING_HISTORY_LIMITS.records; i++)
      big.run(`big-${i}`, "ses_big", "claim", JSON.stringify({ agent: "coder", created_at: iso(i), data: claimData("x"), id: `big-${i}`, kind: "claim", session_id: "ses_big" }))
    o.db.exec("COMMIT")
    const parent = await o.parse("ses_p")
    // The child over the 100,000-row bound has no readable journal, so it is not linked; nor is the fork or the child elsewhere.
    expect(parent.children).toEqual([o.handle("ses_child")])
    expect((await o.parse("ses_child")).parent).toEqual(o.handle("ses_p"))
    expect(await o.answer("ses_big")).toBe(UNAVAILABLE_BODY) // Beyond the bound the journal is unavailable, with the single answer.
    expect((await o.parse("ses_fork")).parent).toBeNull()
    // The same child, one row fewer than the bound, is eligible again.
    o.db.query("DELETE FROM ledger WHERE id='big-0'").run()
    expect((await o.parse("ses_p")).children).toEqual([o.handle("ses_child"), o.handle("ses_big")])
    // A failed read omits only its own link: the parent's own read fails for its child, the list fails for the parent's children.
    o.inventory.state.getFails.add("ses_p")
    const noParent = await o.parse("ses_child")
    expect([noParent.parent, noParent.facts.length]).toEqual([null, 1])
    o.inventory.state.getFails.clear(); o.inventory.state.listFails.add("ses_p")
    const noChildren = await o.parse("ses_p")
    expect([noChildren.children, noChildren.facts.length]).toEqual([[], 1])
    o.inventory.state.listFails.clear()
    expect(JSON.stringify(parent)).not.toMatch(/fork|elsewhere|bound|fail|omit/i)
  }, { familyQualified: true })
  await withOwner(rows.slice(0, 2), async o => {
    claim(o, "ses_p", "coder", 0); claim(o, "ses_child", "coder", 1)
    o.inventory.reads.length = 0
    const [p, c] = [await o.parse("ses_p"), await o.parse("ses_child")]
    expect([p.children, c.parent, p.facts.length, o.inventory.reads, o.inventory.listed]).toEqual([[], null, 1, ["ses_p", "ses_child"], []]) // Only each Session's own admission.
  }, { familyQualified: false })
}, 60000)

/** One Session with every kind of step ADR-007 lists, and a Plan task whose deciding report is one of them. */
async function everyKind(o: RetainedOwner) {
  const a = o.store.create("Fix cache expiry", "g", actor("ses_a"))
  o.store.savePlan(a.id, 0, [{ id: "repro", kind: "task", title: "Repro" }], actor("ses_a"))
  o.store.select("ses_a", { action_id: a.id, node_id: "repro" })
  const pair = call(o, "ses_a", "coder", "CALLID-7d41e2a9c0b5", "bash", 0)
  at(iso(10), () => o.store.observe(actor("ses_a", "coder"), { action_id: a.id, node_id: "repro" }, { phase: "skill-load-result", skill_id: "systematic-debugging", registered_content_present: true }))
  at(iso(11), () => o.store.observe(actor("ses_a", "reviewer"), { action_id: a.id, node_id: "repro" }, { phase: "companion-load-result", skill_id: "software-engineering", lens: "qa" }))
  at(iso(12), () => o.store.record(actor("ses_a", "coder"), { action_id: a.id, node_id: "repro" }, { kind: "claim", statement: "Claim text" }))
  at(iso(13), () => o.store.record(actor("ses_a", "coder"), { action_id: a.id, node_id: "repro" }, { kind: "result", statement: "Result text", evidence_ids: [pair.started.id] }))
  at(iso(14), () => o.store.record(actor("ses_a", "coder"), { action_id: a.id, node_id: "repro" }, { kind: "concern", statement: "Concern text" }))
  at(iso(15), () => o.store.record(actor("ses_a", "reviewer"), { action_id: a.id, node_id: "repro" }, { kind: "assessment", statement: "Assessment text", verdict: "pass" }))
  at(iso(16), () => o.store.record(actor("ses_a", "reviewer"), { action_id: a.id, node_id: "repro" }, { kind: "qa", statement: "QA text", verdict: "fail", artifact_refs: ["tests/cache.test.ts"], evidence_ids: [pair.finished.id] }))
  at(iso(17), () => o.store.collaboration.complete(actor("ses_a", "coder"), { work_ref: workReference(o.store.action(a.id), o.store.plan(a.id), "repro"), statement: "Completed", artifact_refs: ["PR-1"] }))
  at(iso(18), () => o.store.collaboration.reopen(actor("ses_a", "reviewer"), { action_id: a.id, node_id: "repro" }, "Reopened text"))
  const asked = askAndAnswer(o, "ses_a", "ses_b", { time: 20 }) // The question is in S; its answer is in another Session.
  const textQuestion = at(iso(30), () => o.store.collaboration.ask(actor("ses_b", "architect"), undefined, { question: "Plain question?", session_id: "ses_a", blocking: true, context_attachments: [] }, { expected_session: "ses_a" }))
  at(iso(31), () => o.store.collaboration.answer(actor("ses_a", "coder"), { question_id: textQuestion.id, answer: "Plain answer" }))
  return { action: a, pair, asked }
}
const LIST_KEYS: Record<string, string[]> = {
  "tool-started": ["tool", "dispatch"], "tool-finished": ["tool", "status", "dispatch"], "skill-loaded": ["skill"], "review-lens-loaded": ["lens", "skill"],
  claim: ["excerpt", "truncated"], result: ["excerpt", "truncated"], concern: ["excerpt", "truncated"], "completion-reported": ["excerpt", "truncated"],
  reopened: ["excerpt", "truncated"], question: ["excerpt", "truncated"], assessment: ["verdict", "excerpt", "truncated"], qa: ["verdict", "excerpt", "truncated"],
  answer: ["excerpt", "truncated"] }
const DETAIL_KEYS: Record<string, string[]> = {
  claim: ["text", "references", "links"], result: ["text", "references", "links"], concern: ["text", "references", "links"],
  assessment: ["text", "verdict", "references", "links"], qa: ["text", "verdict", "references", "links"], "completion-reported": ["text", "references"], reopened: ["text"],
  question: ["text", "context", "choices", "blocking", "recipient", "attachments"], answer: ["text", "reason", "question", "attachments"],
  "tool-started": ["tool", "capture_gap", "finish"], "tool-finished": ["tool", "status", "matched", "start", "unmatched"],
  "skill-loaded": ["skill", "content_check"], "review-lens-loaded": ["lens", "skill"] }

test("23 wire: the key set of every kind in the list and in the detail is exactly the table's, nothing forbidden appears, and the programmatic read equals the route", async () => {
  await withOwner([{ id: "ses_a" }, { id: "ses_b" }], async o => {
    const { action, pair } = await everyKind(o)
    const text = await o.answer("ses_a")
    const body = JSON.parse(text)
    expect(Object.keys(body)).toEqual(["session", "scope", "parent", "children", "facts", "continuation"])
    expect(body.facts.map((fact: { kind: string }) => fact.kind)).toEqual(["tool-started", "tool-finished", "skill-loaded", "review-lens-loaded", "claim", "result", "concern",
      "assessment", "qa", "completion-reported", "reopened", "question", "answer"])
    const wire = [text]
    for (const fact of body.facts) {
      expect(Object.keys(fact), fact.kind).toEqual(["kind", "recorded_at", "agent", "entry", ...LIST_KEYS[fact.kind]!])
      const entry = JSON.parse(await o.entry("ses_a", fact.entry))
      wire.push(JSON.stringify(entry))
      expect(Object.keys(entry.entry), fact.kind).toEqual(["kind", "recorded_at", "agent", "work", ...DETAIL_KEYS[fact.kind]!])
      expect(Object.keys(entry)).toEqual(["session", "entry"])
    }
    // Fixed words: the recipient's shape, the content check and the host status, and the work the entry belonged to.
    const detail = async (kind: string) => (await o.open("ses_a", body.facts.find((fact: { kind: string }) => fact.kind === kind).entry)).entry
    expect((await detail("skill-loaded")).content_check).toBe("included")
    expect(await detail("review-lens-loaded")).toMatchObject({ lens: "qa", skill: "software-engineering", agent: "reviewer" })
    expect((await detail("question")).recipient).toEqual({ kind: "session", agent: null })
    expect(await detail("answer")).toMatchObject({ text: "Plain answer", reason: null, question: expect.objectContaining({ session: expect.any(String) }) })
    expect(await detail("completion-reported")).toMatchObject({ references: ["PR-1"], work: { action: "Fix cache expiry", task: "repro", task_title: "Repro", revision: 1 } })
    expect((await detail("tool-started")).work).toEqual({ action: "Fix cache expiry", task: "repro", task_title: "Repro", revision: 1 }) // From the start's own recorded work scope.
    // Nothing the site must never show: identifiers, positions, digests, correlation material, the internal markers or counts of omitted links.
    const ids = (o.db.query("SELECT id FROM ledger").all() as Array<{ id: string }>).map(row => row.id)
    const digests = [pair.started.data.input_digest, pair.finished.data.result_digest, pair.started.data.correlation_key, pair.started.data.observer_epoch, pair.started.data.message_id, pair.started.data.call_id]
    const joined = wire.join("\n")
    for (const secret of [...ids, ...digests, action.id, "sha256", "record_id", "\"seq\"", "learning_purpose", "work_goal", "verification", "INPUT-SECRET", "RESULT-SECRET", "omitted", "count"])
      expect(joined, String(secret)).not.toContain(String(secret))
    // The programmatic read and the route are one projection through one released shape.
    const history = o.store.engineeringHistory, boundary = history.ledgerBoundary()
    const read = history.sessionJournal({ session_id: "ses_a", boundary })
    if (read.status !== "available") throw new Error("unavailable")
    const seal = (fact: { seq: number; record_id: string; sha256: string }, session = "ses_a") => o.inventory.entries.seal({ session, seq: fact.seq, record_id: fact.record_id, sha256: fact.sha256 })!
    expect(body.facts).toEqual(read.facts.map(fact => JSON.parse(JSON.stringify(releasedRetainedFact(fact, seal(fact))))))
    for (const [index, fact] of read.facts.entries()) {
      const target = await o.entry("ses_a", body.facts[index].entry)
      const direct = history.sessionEntry({ session_id: "ses_a", boundary, record_id: fact.record_id, seq: fact.seq, sha256: fact.sha256,
        ...(fact.kind === "answer" ? { question: { session_id: history.answerQuestionSession({ session_id: "ses_a", boundary, record_id: fact.record_id, seq: fact.seq }) ?? "ses_a", boundary, admitted: true } } : {}) })
      if (direct.status !== "available") throw new Error("unavailable")
      const link = (t: JournalTarget) => ({ session: t.session_id === "ses_a" ? null : o.inventory.handles.issue(t.session_id)!.handle, entry: seal(t, t.session_id), kind: t.kind, recorded_at: t.recorded_at })
      expect(JSON.parse(target).entry).toEqual(JSON.parse(JSON.stringify(releasedEntry(direct.entry, link))))
    }
    // The same bytes through the real listener.
    const probe = createServer()
    await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
    const port = (probe.address() as { port: number }).port
    await new Promise<void>(resolve => probe.close(() => resolve()))
    const listener = await startDashboardListener(port, { catalog: o.inventory.catalog, journal: o.journal, actions: o.actions })
    try {
      const origin = `http://127.0.0.1:${port}`
      const post = async (path: string, request: object) => (await fetch(origin + path, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", [CATALOG_HEADER]: "1" }, body: JSON.stringify(request) })).text()
      expect(await post("/catalog/session/timeline", { handle: o.handle("ses_a").handle })).toBe(text)
      expect(await post("/catalog/session/entry", { handle: o.handle("ses_a").handle, entry: body.facts[8].entry })).toBe(await o.entry("ses_a", body.facts[8].entry))
      expect(await post("/catalog/session/entry", { handle: o.handle("ses_b").handle, entry: body.facts[8].entry })).toBe(UNAVAILABLE_BODY)
    } finally { await listener?.close() }
  })
})

test("an admitted Session with no readable rows is a retained journal with no facts, never a claim that nothing happened", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    const empty = await o.parse("ses_a")
    expect(empty).toMatchObject({ scope: "retained", parent: null, children: [], facts: [], continuation: null })
    expect(Object.keys(empty)).toEqual(["session", "scope", "parent", "children", "facts", "continuation"])
  })
})

test("the retained journal, an entry and a task link are unavailable while the classification is not admitted for the current schema, and return when it is", async () => {
  await withOwner([{ id: "ses_a" }], async o => {
    const { facts } = await o.walk("ses_a")
    expect(facts).toEqual([])
    claim(o, "ses_a", "coder", 0, "one")
    const handle = (await o.parse("ses_a")).facts[0].entry
    o.db.exec("CREATE TABLE schema_generation_probe(x)") // Any schema change moves the generation the classification was admitted for.
    expect(await o.answer("ses_a")).toBe(UNAVAILABLE_BODY)
    expect(await o.entry("ses_a", handle)).toBe(UNAVAILABLE_BODY)
    expect(o.store.engineeringHistory.journalEligible({ session_id: "ses_a", boundary: o.store.engineeringHistory.ledgerBoundary() })).toBe(false)
  })
})
