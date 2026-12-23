import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { FamilyStatistics, StoreDispatches, scanFamilyWindow } from "../src/family-activity.js"
import { Observer } from "../src/context.js"
import { olderSessions, readHistoryEntry, readHistoryWindow, type HistoryFilter } from "../src/retained-journal.js"
import { assertClassification, withOwnerSnapshots } from "../src/semantic-reader.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { Store } from "../src/store.js"
import { actor, at, iso, ledgerFile } from "./helpers/retained-owner.js"

// LOOM_TEST_HISTORY_SCALE=1 bun test tests/command-center-scale-native.test.ts
// The same walk runs in CI with fewer calls per revision. Time is simulated, SQLite and the capture paths are real.
const full = process.env.LOOM_TEST_HISTORY_SCALE === "1"
// Full run covers 25,200 tool calls (8,400 of each kind) and 58,800 facts.
const revisions = 12, rounds = full ? 700 : 7
const session = "ses_long", author = actor(session), origin = "project-a"
const calls = [
  { tool: "subagent", input: { agent: "investigator", description: "Check change", prompt: "private prompt" } },
  { tool: "bash", input: { command: "private command" } },
  { tool: "skill", input: { id: "typescript-testing" } },
]

test("history pages preserve every recorded call over weeks, interleaved sessions and two-digit plan revisions", () => {
  const file = ledgerFile(), writer = new Database(file.file), reader = new Database(file.file, { readonly: true })
  try {
    const store = new Store(sqliteConnection(writer)), observer = new Observer(store)
    const captured = <T>(seconds: number, write: () => T) => at(iso(seconds), () => store.withLedgerOrigin(session, origin, write))
    const started = performance.now()
    const action = at(iso(0), () => store.create("Release", "Ship the change", author))
    const focus = { action_id: action.id, node_id: "t1" }
    const ids: string[] = [], firstStarts: string[] = [], tenthRevisionLoads: string[] = []
    for (let revision = 1; revision <= revisions; revision++) {
      const dayStart = (revision - 1) * 2 * 86400
      store.savePlan(action.id, revision - 1, [
        { id: "w1", kind: "wave", title: "Release" },
        { id: "t1", kind: "task", parent: "w1", title: "Change " + revision },
      ], author)
      if (revision === 1) store.select(session, focus)
      at(iso(dayStart), () => store.record(actor("ses_other"), undefined, { kind: "claim", statement: "Other session" }))
      if (revision === 6) store.withLedgerOrigin(session, "project-b", () =>
        store.record(author, undefined, { kind: "claim", statement: "Same session ID at another origin" }))
      for (let i = 0; i < rounds; i++) {
        const messageID = `m-${revision}-${i}`
        for (const [index, call] of calls.entries()) {
          const event = { ...call, sessionID: session, agent: author.agent, messageID, id: messageID + "-" + index }
          const time = dayStart + i * 60 + index * 10
          const start = captured(time, () => observer.before(event))
          const finish = captured(time + 5, () => observer.after({ ...event, status: "completed", result: { content: "private output" } }))!
          if (i === 0 && index === 0) firstStarts.push(start.id)
          ids.push(start.id, finish.id)
          if (call.tool === "skill") {
            // The skill receipt and finish deliberately have identical timestamps, including at page breaks.
            const receipt = captured(time + 5, () => store.observe(author, focus, {
              phase: "skill-load-result", skill_id: call.input.id, call_id: event.id, message_id: messageID,
              work_scope: finish.data.work_scope, registered_content_present: true,
            }, finish.fingerprint))
            ids.push(receipt.id)
            if (revision === 10) tenthRevisionLoads.push(receipt.id)
          }
        }
      }
    }
    const written = performance.now()
    const sql = sqliteConnection(reader)
    const snapshot = <T>(read: () => T) => withOwnerSnapshots([sql], () => {
      assertClassification(sql)
      return read()
    })
    const through = store.engineeringHistory.ledgerBoundary()
    const read = (end: number, before?: number, filter?: HistoryFilter) =>
      snapshot(() => readHistoryWindow(sql, session, end, before, filter, origin))
    function* walk(filter?: HistoryFilter) {
      let cursor: number | undefined
      for (;;) {
        const page = read(through, cursor, filter)
        expect(page.facts.length).toBeLessThanOrEqual(100)
        yield page.facts
        if (page.before === null) return
        expect(page.before).toBeLessThan(cursor ?? through + 1)
        cursor = page.before
      }
    }
    const stats = new FamilyStatistics(), callsByStore = new StoreDispatches()
    const collecting = performance.now()
    let after: number | null = 0
    while (after !== null) {
      const previous: number = after
      after = snapshot(() => scanFamilyWindow(sql, session, origin, through, previous, stats, callsByStore))
      if (after !== null) expect(after).toBeGreaterThan(previous)
    }
    const attempts = callsByStore.history.rows()
    const count = rounds * revisions
    expect(stats.totals).toMatchObject({ records: ids.length, started: count * 3, finished: count * 3, skills: count })
    expect(stats.agents.get(author.agent)).toEqual(stats.totals)
    expect(stats.tools.get("bash")).toEqual({ started: count, finished: count, errors: 0 })
    expect(stats.skills.get("typescript-testing")?.skills).toBe(count)
    expect(attempts.length).toBe(count)
    expect(attempts.every(row => row.call_ms === 5000 && row.elapsed_ms === null && row.outcome === "unknown")).toBe(true)
    if (full) console.log("Family statistics and " + count + " paired attempts in " + Math.round(performance.now() - collecting) + "ms")
    const seen: string[] = []
    let pages = 0, loads = 0, dispatches = 0, commands = 0, newest = 0, oldest = 0
    const reading = performance.now()
    for (const facts of walk()) {
      pages++
      expect(facts.length).toBeGreaterThan(0)
      for (const fact of facts) {
        seen.push(fact.record_id)
        if (fact.kind === "skill-loaded" && fact.fields.skill === "typescript-testing") loads++
        if (fact.kind === "tool-finished" && fact.fields.tool === "subagent") dispatches++
        if (fact.kind === "tool-finished" && fact.fields.tool === "bash") commands++
      }
      if (pages === 1) {
        newest = Date.parse(facts[0].recorded_at)
        captured(24 * 86400, () => store.record(author, focus, { kind: "claim", statement: "Appended during the walk" }))
      }
      oldest = Date.parse(facts.at(-1)!.recorded_at)
    }
    const elapsed = performance.now() - reading
    if (full) console.log(`Wrote ${ids.length} observations in ${Math.round(written - started)}ms, read ${pages} pages in ${Math.round(elapsed)}ms`)
    expect(seen).toEqual([...ids].reverse())
    expect(newest - oldest).toBeGreaterThan(21 * 86400000)
    for (const total of [loads, dispatches, commands]) expect(total).toBe(rounds * revisions)
    const latest = read(through)
    expect(latest.facts[0].record_id).toBe(ids.at(-1)!)
    const dispatch = latest.facts.find(fact => fact.kind === "tool-finished" && fact.fields.tool === "subagent")!
    const entry = snapshot(() => readHistoryEntry(sql, session, dispatch.seq, dispatch.sha256, origin))
    expect(entry.body).toMatchObject({ tool: "subagent", status: "completed", revision: 12, elapsed_ms: 5000 })
    expect(JSON.stringify(entry)).not.toContain("private")
    expect(() => snapshot(() => readHistoryEntry(sql, session, dispatch.seq, dispatch.sha256, "project-b"))).toThrow()
    expect(read(store.engineeringHistory.ledgerBoundary()).facts[0].kind).toBe("claim")

    // A search for the first call must advance through empty windows of 512 candidates each.
    const first = [...walk({ agent: author.agent, until: iso(1) })]
    expect(first[0]).toEqual([])
    expect(first.flat().map(fact => fact.record_id)).toEqual([ids[0]])
    expect(read(through, undefined, { agent: "nobody" }).facts).toEqual([])
    const tenth = [...walk({ kind: "skill-loaded", revision: 10 })]
    expect(tenth.flat().map(fact => fact.record_id)).toEqual([...tenthRevisionLoads].reverse())
    expect(store.plan(action.id).revision).toBe(revisions)
    for (let revision = 1; revision <= revisions; revision++) {
      const row = store.records({ session_id: session, record_id: firstStarts[revision - 1], through }).items[0]
      expect(row.data.work_scope).toMatchObject({ status: "established", work_ref: { plan_revision: revision, ...focus } })
      expect(store.plan(action.id, revision).nodes[1].title).toBe("Change " + revision)
    }
  } finally { reader.close(); writer.close(); file.done() }
}, 600000)

test("older reviews exclude stamped rows and resume at the first unread review after the byte limit", () => {
  const db = new Database(":memory:"), sql = sqliteConnection(db)
  try {
    const store = new Store(sql)
    // 24 records fit the row limit, but their UTF-8 bodies exceed the page's 1 MiB budget.
    const ids = Array.from({ length: 24 }, (_, i) => {
      if (i === 12) store.withLedgerOrigin(session, origin, () =>
        store.record(author, undefined, { kind: "claim", statement: "Stamped" }))
      return store.record(author, undefined, {
        kind: i % 2 ? "qa" : "assessment", verdict: "inconclusive", statement: "調".repeat(15900),
      }).id
    })
    const through = store.engineeringHistory.ledgerBoundary()
    expect(store.ownerRead(() => olderSessions(sql))).toEqual([{ session_id: session, through }])
    const read = (before?: number) => store.ownerRead(() => readHistoryWindow(sql, session, through, before, {}, null))
    const first = read()
    expect(first.before).not.toBeNull()
    const second = read(first.before!)
    expect(second.before).toBeNull()
    expect([...first.facts, ...second.facts].map(fact => fact.record_id)).toEqual(ids.reverse())
  } finally { db.close() }
})

test("failed tool calls retain long intervals only for a matching origin and a nonnegative clock", () => {
  const db = new Database(":memory:"), sql = sqliteConnection(db)
  try {
    const store = new Store(sql), observer = new Observer(store)
    function elapsed(id: string, startOrigin: string, end: number) {
      const event = { sessionID: session, messageID: "m", agent: author.agent, id, tool: "bash", input: {} }
      at(iso(1), () => store.withLedgerOrigin(session, startOrigin, () => observer.before(event)))
      at(iso(end), () => store.withLedgerOrigin(session, origin, () =>
        observer.after({ ...event, status: "error", error: { message: "failed" } })))
      return store.ownerRead(() => {
        const through = store.engineeringHistory.ledgerBoundary()
        const [finish] = readHistoryWindow(sql, session, through, undefined, {}, origin).facts
        const entry = readHistoryEntry(sql, session, finish.seq, finish.sha256, origin)
        expect(entry.body).toMatchObject({ tool: "bash", status: "error" })
        return entry.body.elapsed_ms
      })
    }
    expect(elapsed("long", origin, 90001)).toBe(90000000)
    expect(elapsed("other", "project-b", 6)).toBeUndefined()
    expect(elapsed("backward", origin, 0)).toBeUndefined()
  } finally { db.close() }
})
