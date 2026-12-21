import { test, expect } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store } from "../src/store.js"
import { sqliteConnection } from "../src/sqlite-connection.js"
import { RetainedJournal } from "../src/retained-journal.js"
import { inspectTimelineRequestSchema, requestedSubagentInput } from "../src/timeline-subagent-request.js"
import { canonical } from "../src/model.js"

const actor = { session_id: "session-a", agent: "General" }
const startData = { phase: "started", tool: "subagent", message_id: "message-a", call_id: "call-a" }

function fixture() {
  const db = new Database(":memory:")
  const connection = sqliteConnection(db)
  const store = new Store(connection)
  return { db, connection, store, close: () => db.close(true) }
}

function fileFixture() {
  const dir = mkdtempSync(join(tmpdir(), "loom-request-schema-"))
  const path = join(dir, "ledger.sqlite")
  const db = new Database(path)
  const connection = sqliteConnection(db)
  const store = new Store(connection)
  return { db, path, connection, store, close() { db.close(true); rmSync(dir, { recursive: true, force: true }) } }
}

test("requested subagent names are private start metadata and do not change ledger bytes", () => {
  const f = fixture()
  try {
    const start = f.store.startObservation(actor, startData, undefined, requestedSubagentInput({ agent: "Reviewer" }))
    const ledger = f.db.query("SELECT data FROM ledger WHERE id=?").get(start.id) as { data: string }
    expect(ledger.data).toBe(canonical(start))
    const privateRows = f.db.query("SELECT start_seq,start_id,requested_subagent FROM timeline_subagent_request").all() as
      Array<{ start_seq: number; start_id: string; requested_subagent: string }>
    expect(privateRows).toHaveLength(1)
    expect(privateRows[0]).toMatchObject({ start_id: start.id, requested_subagent: "Reviewer" })
    expect(typeof privateRows[0]?.start_seq).toBe("number")
  } finally { f.close() }
})

test("the private start request is deleted when either ledger identity is deleted or replaced", () => {
  for (const mutation of ["delete", "replace-seq", "replace-id"] as const) {
    const f = fixture()
    try {
      const start = f.store.startObservation(actor, startData, undefined, "Reviewer")
      const seq = (f.db.query("SELECT seq FROM ledger WHERE id=?").get(start.id) as { seq: number }).seq
      if (mutation === "delete") f.db.query("DELETE FROM ledger WHERE seq=?").run(seq)
      if (mutation === "replace-seq") f.db.query("UPDATE ledger SET seq=seq+100 WHERE seq=?").run(seq)
      if (mutation === "replace-id") f.db.query("UPDATE ledger SET id='replacement' WHERE seq=?").run(seq)
      expect(f.db.query("SELECT count(*) AS n FROM timeline_subagent_request").get()).toEqual({ n: 0 })
    } finally { f.close() }
  }
})

test("only a valid own data agent property on a new subagent start is retained", () => {
  const f = fixture()
  try {
    const cases = [
      ["subagent", {}],
      ["subagent", { agent: " reviewer" }],
      ["subagent", { agent: "a".repeat(65) }],
      ["other-tool", { agent: "Reviewer" }],
    ] as const
    for (const [tool, input] of cases)
      f.store.startObservation(actor, { ...startData, tool }, undefined, tool === "subagent" ? requestedSubagentInput(input) : undefined)
    expect(f.db.query("SELECT count(*) AS n FROM ledger").get()).toEqual({ n: 4 })
    expect(f.db.query("SELECT count(*) AS n FROM timeline_subagent_request").get()).toEqual({ n: 0 })
  } finally { f.close() }
})

test("request extraction never invokes an accessor", () => {
  let read = false
  const input = Object.defineProperty({}, "agent", { enumerable: true, get: () => { read = true; return "Reviewer" } })
  expect(requestedSubagentInput(input)).toBeUndefined()
  expect(read).toBe(false)
  const alias = Object.defineProperty({ agent: "Reviewer" }, "to_agent", { enumerable: true, get: () => { read = true; return "Reviewer" } })
  expect(requestedSubagentInput(alias)).toBeUndefined()
  expect(read).toBe(false)
})

test("the three top-level selector vetoes require own exact primitive string agreement", () => {
  expect(requestedSubagentInput({ agent: "Reviewer" })).toBe("Reviewer")
  expect(requestedSubagentInput({ agent: "Reviewer", name: "Reviewer", subagent_type: "Reviewer", to_agent: "Reviewer" })).toBe("Reviewer")
  expect(requestedSubagentInput({ agent: "Reviewer", name: "reviewer" })).toBeUndefined()
  expect(requestedSubagentInput({ agent: "Reviewer", to_agent: null })).toBeUndefined()
  expect(requestedSubagentInput({ agent: "Reviewer", subagent_type: undefined })).toBeUndefined()
  expect(requestedSubagentInput({ name: "Reviewer" })).toBeUndefined()
})

test("a detected duplicate selector key vetoes capture without reading values", () => {
  let descriptors = 0
  const input = new Proxy({ agent: "Reviewer" }, {
    ownKeys: () => ["agent", "agent"],
    getOwnPropertyDescriptor: () => { descriptors++; return { configurable: true, enumerable: true, value: "Reviewer" } },
  })
  expect(requestedSubagentInput(input)).toBeUndefined()
  expect(descriptors).toBe(0)
})

test("the owner read seam returns a name only for the exact visible started subagent row", () => {
  const f = fixture()
  try {
    const start = f.store.startObservation(actor, startData, undefined, "Reviewer")
    const seq = (f.db.query("SELECT seq FROM ledger WHERE id=?").get(start.id) as { seq: number }).seq
    const journal = new RetainedJournal(f.store, f.connection, { rows: 50, page: 50 })
    const read = (startSeq: number, startId: string, boundary: number) =>
      journal.requestedSubagent({ session: actor.session_id, boundary, startSeq, startId })
    expect(read(seq, start.id, seq)).toEqual({ status: "value", requested_subagent: "Reviewer" })
    expect(read(seq, start.id, seq - 1)).toEqual({ status: "unavailable" })
    expect(read(seq, "other-start", seq)).toEqual({ status: "absent" })
    expect(read(seq, start.id, seq)).not.toHaveProperty("start_id")
    expect(journal.requestedSubagent({ session: "other-session", boundary: seq, startSeq: seq, startId: start.id }))
      .toEqual({ status: "absent" })
  } finally { f.close() }
})

test("a private insert failure rolls back its ledger start in the same Store transaction", () => {
  const db = new Database(":memory:")
  const connection = sqliteConnection(db)
  const prepare = connection.prepare.bind(connection)
  connection.prepare = sql => {
    const statement = prepare(sql)
    return sql.startsWith("INSERT INTO timeline_subagent_request")
      ? { ...statement, run: () => { throw new Error("injected private insert failure") } }
      : statement
  }
  const store = new Store(connection)
  try {
    expect(() => store.startObservation(actor, startData, undefined, "Reviewer")).toThrow()
    expect(db.query("SELECT count(*) AS n FROM ledger").get()).toEqual({ n: 0 })
    expect(db.query("SELECT count(*) AS n FROM timeline_subagent_request").get()).toEqual({ n: 0 })
  } finally { db.close(true) }
})

test("a conflicting optional schema stays untouched and does not disable ordinary Store writes", () => {
  const db = new Database(":memory:")
  try {
    db.exec("CREATE TABLE TIMELINE_SUBAGENT_REQUEST(untrusted TEXT)")
    const connection = sqliteConnection(db)
    const store = new Store(connection)
    expect(inspectTimelineRequestSchema(connection)).toBe("defective")
    const start = store.startObservation(actor, startData, undefined, "Reviewer")
    expect(db.query("SELECT count(*) AS n FROM ledger WHERE id=?").get(start.id)).toEqual({ n: 1 })
    expect(db.query("SELECT name FROM sqlite_schema WHERE lower(name)='timeline_subagent_request'").get()).toEqual({ name: "TIMELINE_SUBAGENT_REQUEST" })
    expect(db.query("PRAGMA table_info(timeline_subagent_request)").all()).toHaveLength(1)
  } finally { db.close(true) }
})

test("a long-lived Store revalidates an intact schema after another schema change", () => {
  const f = fileFixture()
  try {
    const other = new Database(f.path)
    try { other.exec("CREATE TABLE unrelated_schema_change(id INTEGER PRIMARY KEY)") } finally { other.close() }
    const start = f.store.startObservation(actor, startData, undefined, "Reviewer")
    expect(f.db.query("SELECT count(*) AS n FROM timeline_subagent_request WHERE start_id=?").get(start.id)).toEqual({ n: 1 })
    const deleter = new Database(f.path)
    try { deleter.query("DELETE FROM ledger WHERE id=?").run(start.id) } finally { deleter.close() }
    expect(f.db.query("SELECT count(*) AS n FROM timeline_subagent_request").get()).toEqual({ n: 0 })
  } finally { f.close() }
})

test("a long-lived Store with a missing delete trigger omits the name and creates no orphan", () => {
  const f = fileFixture()
  try {
    const other = new Database(f.path)
    try { other.exec("DROP TRIGGER timeline_subagent_request_delete") } finally { other.close() }
    expect(inspectTimelineRequestSchema(f.connection)).toBe("defective")
    const start = f.store.startObservation(actor, startData, undefined, "Reviewer")
    expect(f.db.query("SELECT count(*) AS n FROM ledger WHERE id=?").get(start.id)).toEqual({ n: 1 })
    expect(f.db.query("SELECT count(*) AS n FROM timeline_subagent_request").get()).toEqual({ n: 0 })
    const deleter = new Database(f.path)
    try { deleter.query("DELETE FROM ledger WHERE id=?").run(start.id) } finally { deleter.close() }
    expect(f.db.query("SELECT count(*) AS n FROM timeline_subagent_request").get()).toEqual({ n: 0 })
    expect(inspectTimelineRequestSchema(f.connection)).toBe("defective")
  } finally { f.close() }
})

test("a requested name cannot attach to a non-subagent start", () => {
  const f = fixture()
  try {
    f.store.startObservation(actor, { ...startData, tool: "bash" }, undefined, "Reviewer")
    expect(f.db.query("SELECT count(*) AS n FROM timeline_subagent_request").get()).toEqual({ n: 0 })
  } finally { f.close() }
})

test("ledger insert and key replacement invalidate private rows by both old and new keys", () => {
  const f = fixture()
  try {
    const start = f.store.startObservation(actor, startData, undefined, "Reviewer")
    const seq = (f.db.query("SELECT seq FROM ledger WHERE id=?").get(start.id) as { seq: number }).seq
    f.db.query("INSERT INTO timeline_subagent_request VALUES (?,?,?)").run(1000, "future-start", "FutureName")
    f.db.query(`INSERT INTO ledger(seq,id,action_id,session_id,kind,data) VALUES (1000,'future-start',NULL,?,'observation',?)`)
      .run(actor.session_id, JSON.stringify({ kind: "observation", session_id: actor.session_id, agent: "General",
        id: "future-start", created_at: "2026-12-21T00:00:00.000Z",
        data: { phase: "started", tool: "subagent" } }))
    expect(f.db.query("SELECT count(*) AS n FROM timeline_subagent_request").get()).toEqual({ n: 1 })

    f.db.query("INSERT INTO timeline_subagent_request VALUES (?,?,?)").run(2000, "replacement-start", "Replacement")
    f.db.query("UPDATE ledger SET seq=2000,id='replacement-start' WHERE seq=?").run(seq)
    expect(f.db.query("SELECT count(*) AS n FROM timeline_subagent_request").get()).toEqual({ n: 0 })
  } finally { f.close() }
})
