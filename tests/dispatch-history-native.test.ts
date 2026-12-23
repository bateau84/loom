import { afterEach, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { Observer } from "../src/context.js"
import { dispatchActivity, isDispatchActivitySql, type DispatchReader } from "../src/dispatch-activity.js"
import { SNAPSHOT_ALLOWLISTS } from "../src/placement-reader.js"
import { DispatchHistory } from "../src/dispatch-history.js"
import { Store } from "../src/store.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { at, iso } from "./helpers/retained-owner.js"

const parent = "ses_parent", child = "ses_child"
const ms = (s: number) => Date.parse(iso(s))
const cleanup: Array<() => void> = []
afterEach(() => { for (const close of cleanup.splice(0)) close() })

// The subset of OpenCode 2.6.6's persisted rows this read uses. In particular
// the tool completes before the child, and the child keeps several idle rounds.
function fixture() {
  const db = new Database(":memory:"), native = new Database(":memory:")
  cleanup.push(() => { db.close(true); native.close(true) })
  const sql = sqliteConnection(db), observer = new Observer(new Store(sql))
  native.exec(`
    CREATE TABLE session_v2(id TEXT PRIMARY KEY,parent_id TEXT,time_created INTEGER,agent TEXT,time_busy INTEGER,time_idle INTEGER,workspace_id TEXT,fork_session_id TEXT);
    CREATE TABLE session_message(id TEXT PRIMARY KEY,session_id TEXT,seq INTEGER,type TEXT,time_created INTEGER,data TEXT);
    CREATE UNIQUE INDEX session_message_session_seq_idx ON session_message(session_id,seq);
    CREATE INDEX session_message_session_type_seq_idx ON session_message(session_id,type,seq);
    CREATE INDEX session_message_session_time_created_id_idx ON session_message(session_id,time_created,id);
    CREATE TABLE session_part(message_id TEXT,session_id TEXT,ordinal INTEGER,type TEXT,call_id TEXT,data TEXT,PRIMARY KEY(message_id,ordinal));
    CREATE INDEX session_part_session_message_idx ON session_part(session_id,message_id,ordinal);
  `)
  const family = new Map([[parent, { created: ms(0), parent: null }], [child, { created: ms(11), parent }]])
  native.query("INSERT INTO session_v2 VALUES(?,?,?,?,NULL,NULL,NULL,NULL)").run(parent, null, ms(0), "general")
  native.query("INSERT INTO session_v2 VALUES(?,?,?,?,NULL,NULL,NULL,NULL)").run(child, parent, ms(11), "reviewer")
  const message = native.query("INSERT INTO session_message VALUES(?,?,?,?,?,?)")
  const part = native.query("INSERT INTO session_part VALUES(?,?,?,'tool',?,?)")
  function dispatch(t: number, outcome: string | null, owned = false) {
    const resume = t !== 10
    const input = { agent: "reviewer", prompt: "private prompt", description: "private description", ...(resume ? { sessionID: child } : {}) }
    const event = { agent: "general", tool: owned ? "loom.dispatch" : "subagent", sessionID: parent, input,
      messageID: "assistant-" + t, id: "call-" + t }
    const status = outcome === "error" ? "error" : "completed"
    const receipt = { child, message: "user-" + t }
    const start = at(iso(t), () => observer.before(event))
    const finish = at(iso(t + 3), () => observer.after({ ...event, status, error: "private error", result: owned
      ? receipt : { metadata: { sessionID: child, status: "running" } } }))!
    if (!owned) {
      message.run(event.messageID, parent, t, "assistant", ms(t), "{}")
      part.run(event.messageID, parent, 0, event.id, JSON.stringify({
        id: event.id, name: "subagent", time: { ran: ms(t), completed: ms(t + 3) },
        state: { status, input, metadata: { sessionID: child, status: "running" } },
      }))
    }
    if (status === "completed") {
      const text = (resume ? "" : "You are a subagent spawned by another session.\n") + input.prompt
      message.run(receipt.message, child, t, "user", ms(t + (owned ? 4 : 2)), JSON.stringify({ text }))
      if (outcome) message.run("terminal-" + t, child, t + 9, "idle", ms(t + 8), JSON.stringify({ outcome }))
      native.query("UPDATE session_v2 SET time_busy=?,time_idle=? WHERE id=?").run(ms(t + 1), outcome ? ms(t + 8) : null, child)
    }
    return { start, finish }
  }
  function history() {
    const h = new DispatchHistory()
    for (const row of db.query("SELECT seq,data FROM ledger ORDER BY seq").all() as { seq: number; data: string }[])
      h.add(sql, parent, row.seq, JSON.parse(row.data))
    return h
  }
  const batches: number[] = []
  const reader: DispatchReader = { readDispatches(calls, members) {
    batches.push(calls.length)
    return dispatchActivity(query => {
      if (!isDispatchActivitySql(query)) throw new Error("Unapproved statement")
      return native.prepare(query)
    }, calls, members)
  } }
  return { dispatch, db, sql, native, family, history, reader, batches, rows: () => history().rows(reader, family, "one") }
}

test("distinct child idle rounds survive later resumes, including failure, interruption and an active execution", async () => {
  const f = fixture()
  f.dispatch(10, "succeeded")
  f.dispatch(40, "interrupted")
  f.dispatch(60, "failed")
  f.dispatch(90, null)
  const rows = f.history().rows(f.reader, f.family, "one")
  expect(rows.map(row => [row.agent, row.mode, row.outcome, row.call_ms, row.elapsed_ms])).toEqual([
    ["reviewer", "new", "succeeded", 3000, 8000],
    ["reviewer", "resume", "aborted", 3000, 8000],
    ["reviewer", "resume", "unsuccessful", 3000, 8000],
    ["reviewer", "resume", "running", 3000, null],
  ])
  expect(rows.every(row => row.child === child && row.confirmed && row.call_status === "completed")).toBe(true)
  expect(rows[2]!.finished_at).toBe(iso(68))
  expect(JSON.stringify(rows)).not.toContain("private")
})

test("a failed request is distinguishable from an execution failure and a completed host call without outcome", () => {
  const f = fixture()
  f.dispatch(10, "error")
  f.dispatch(40, "succeeded")
  const rows = f.history().rows()
  expect(rows[0]).toMatchObject({ confirmed: false, agent: "reviewer", outcome: "unsuccessful", reason: "call error", call_ms: 3000, elapsed_ms: null })
  expect(rows[1]).toMatchObject({ confirmed: false, call_status: "completed", outcome: "unknown", agent: "reviewer", elapsed_ms: null })
  expect(f.rows()[0]).toMatchObject({ confirmed: false, mode: "new", outcome: "unsuccessful", child: null })
})

test("a Loom tool receipt matches an exact delivery even after the wrapper returns and stores no raw child identity", () => {
  const f = fixture()
  const { start, finish } = f.dispatch(10, "succeeded", true)
  f.dispatch(40, "interrupted", true)
  const recorded = JSON.stringify([start, finish])
  for (const marker of [child, "user-10", "private"]) expect(recorded).not.toContain(marker)
  expect(f.rows().map(row => [row.mode, row.outcome])).toEqual([["new", "succeeded"], ["resume", "aborted"]])
  f.native.exec("UPDATE session_message SET id='replacement' WHERE id='user-10'")
  expect(f.rows()[0]).toMatchObject({ confirmed: false, child: null, elapsed_ms: null })
})

test("unadmitted, stale, foreign, forked, prompt-mismatched and duplicate native recipients cannot supply a result", () => {
  const f = fixture()
  f.dispatch(10, "succeeded")
  const reject = () => expect(f.rows()[0]).toMatchObject({ confirmed: false, child: null, outcome: "unknown", elapsed_ms: null })
  f.family.delete(child)
  reject()
  f.family.set(child, { parent, created: ms(13) })
  reject()
  f.family.set(child, { parent, created: ms(11) })
  for (const mutate of [
    "UPDATE session_v2 SET fork_session_id='fork'",
    "UPDATE session_v2 SET workspace_id='workspace'",
    "UPDATE session_v2 SET parent_id='elsewhere'",
    "UPDATE session_v2 SET agent='stranger'",
    "UPDATE session_message SET data='{}' WHERE type='user'",
    "UPDATE session_message SET time_created=time_created+900000 WHERE type='user'",
    "INSERT INTO session_part SELECT message_id,session_id,1,type,call_id,data FROM session_part",
    "UPDATE session_part SET data='{bad'",
  ]) {
    f.native.exec("BEGIN;" + mutate)
    reject()
    f.native.exec("ROLLBACK")
  }
})

test("malformed data affects only its call and an unapproved statement never enters the placement read", () => {
  const f = fixture()
  f.dispatch(10, "succeeded")
  f.dispatch(40, "failed")
  f.dispatch(80, "succeeded")
  f.native.exec("UPDATE session_part SET data='bad' WHERE message_id='assistant-10'; UPDATE session_message SET data='bad' WHERE id='terminal-40'")
  expect(f.rows().map(row => [row.confirmed, row.outcome])).toEqual([[false, "unknown"], [true, "unknown"], [true, "succeeded"]])
  const queries: string[] = []
  dispatchActivity(sql => { queries.push(sql); return f.native.prepare(sql) }, [
    { session: parent, created: ms(0), message: "assistant-80", call: "call-80", agent: "reviewer", start: ms(80), end: ms(83), status: "completed" },
  ], f.family)
  expect(queries.length).toBe(3)
  for (const sql of queries) {
    expect(SNAPSHOT_ALLOWLISTS.history(sql)).toBe(true)
    expect(SNAPSHOT_ALLOWLISTS.history(sql + ";")).toBe(false)
    expect(SNAPSHOT_ALLOWLISTS.placement(sql) || SNAPSHOT_ALLOWLISTS.recipients(sql) || SNAPSHOT_ALLOWLISTS.memory(sql)).toBe(false)
  }
  expect(SNAPSHOT_ALLOWLISTS.history("SELECT data FROM session_message")).toBe(false)
})

test("unpaired legacy attempts retain only a safe recorded name", () => {
  const f = fixture()
  const { start } = f.dispatch(10, "succeeded")
  f.db.exec("DELETE FROM timeline_subagent_request")
  const history = new DispatchHistory()
  history.add(f.sql, parent, 1, { ...start, data: { ...start.data, subagent_type: "legacy" } })
  history.add(f.sql, parent, 2, { ...start, id: "other", data: { ...start.data, call_id: "other", to_agent: "unsafe label" } })
  expect(history.rows().map(row => [row.agent, row.outcome])).toEqual([["legacy", "unknown"], [null, "unknown"]])
})

test("steering inputs that share an execution keep their dispatches without appropriating a common terminal", () => {
  const f = fixture()
  f.dispatch(10, null)
  f.dispatch(40, "succeeded")
  expect(f.rows().map(row => [row.confirmed, row.outcome, row.elapsed_ms])).toEqual([[true, "unknown", null], [true, "unknown", null]])
})

test("a duplicate finish or lost capture invalidates pairing, including across scan windows", () => {
  const f = fixture()
  const { start, finish } = f.dispatch(10, "succeeded")
  const dup = f.history()
  dup.add(f.sql, parent, 3, { ...finish, id: "other" })
  expect(dup.rows()[0]).toMatchObject({ call_ms: null, call_status: null, outcome: "unknown", confirmed: false })
  for (const data of [{ input_digest: "x" }, { capture_gap: true }, { observer_epoch: "old" }]) {
    const h = new DispatchHistory()
    h.add(f.sql, parent, 1, { ...start, data: { ...start.data, ...data } })
    h.add(f.sql, parent, 2, finish)
    expect(h.rows(f.reader, f.family, "one")[0]).toMatchObject({ call_ms: null, outcome: "unknown", child: null })
  }
  expect(f.batches).toEqual([])
})

test("batching preserves late results across weeks of admissions and respects cancellation", async () => {
  const f = fixture(), n = process.env.LOOM_TEST_HISTORY_SCALE === "1" ? 3000 : 260
  for (let i = 0; i < n; i++) f.dispatch(10 + i * 7200, i % 2 === 0 ? "succeeded" : "failed")
  const h = f.history(), rows = h.rows(f.reader, f.family, "one")
  expect(rows).toHaveLength(n)
  expect(rows.every((r, i) => r.elapsed_ms === 8000 && r.outcome === (i % 2 === 0 ? "succeeded" : "unsuccessful"))).toBe(true)
  expect(Math.max(...f.batches)).toBeLessThanOrEqual(128)
  expect(f.batches.length).toBe(Math.ceil(n / 128))
  const signal = new AbortController()
  const batches = h.batches(f.reader, f.family, "one", signal.signal)
  expect(batches.next().value).toBe(128)
  signal.abort(new Error("stopped"))
  expect(() => batches.next()).toThrow("stopped")
}, 90000)
