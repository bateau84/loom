import type { SQL } from "./store.js"
import { requiredSemanticSQL } from "./semantic-predicate.js"
import { createHash } from "node:crypto"
import { releasableAgentIdentifier } from "./record-labels.js"

// Only the ordinary, classification-free prefix can take the fast path.
// The writer checks every original, including unstamped and ineligible rows.
// A schema change or edit inside the prefix invalidates its proof atomically.
const schema = [
  "CREATE TABLE history_prefix_state(id INTEGER PRIMARY KEY CHECK(id=1),generation INTEGER,through INTEGER,writing INTEGER,ordinary INTEGER)",
  "CREATE TABLE history_prefix_calls(session TEXT,origin TEXT,first INTEGER,body TEXT,PRIMARY KEY(session,origin,first)) WITHOUT ROWID",
]
for (const table of ["ledger", "ledger_origin", "history_prefix_calls"]) {
  for (const op of ["INSERT", "UPDATE", "DELETE"]) {
    const guard = table === "history_prefix_calls" ? "writing=0" : op === "INSERT" ? "NEW.seq<=through" : "1"
    schema.push(
      `CREATE TRIGGER history_prefix_${table}_${op} AFTER ${op} ON ${table} WHEN EXISTS(SELECT 1 FROM history_prefix_state WHERE ${guard}) BEGIN UPDATE history_prefix_state SET generation=-1; END`,
    )
  }
}
const checks = new WeakMap<SQL, { version: number; ok: boolean }>()
function generation(db: SQL) {
  const version = (db.prepare("PRAGMA schema_version").get() as { schema_version: number }).schema_version
  const prior = checks.get(db)
  if (prior?.version === version) return prior.ok ? version : undefined
  const rows = db.prepare("SELECT sql FROM sqlite_schema WHERE name GLOB 'history_prefix_*'").all() as { sql: string }[]
  const ok = rows.length === schema.length && rows.every((r) => schema.includes(r.sql))
  checks.set(db, { version, ok })
  return ok ? version : undefined
}
export function prefix(db: SQL) {
  const version = generation(db)
  if (version === undefined) return
  return (
    (db
      .prepare("SELECT through,ordinary FROM history_prefix_state WHERE id=1 AND generation=? AND writing=0")
      .get(version) as { through: number; ordinary: number } | null) ?? undefined
  )
}
const fields = [
  "phase",
  "tool",
  "call_id",
  "message_id",
  "start_id",
  "correlation_key",
  "observer_epoch",
  "input_digest",
  "attribution",
  "status",
  "dispatch_mode",
  "dispatch_agent",
  "requested_subagent",
  "subagent_type",
  "to_agent",
  "capture_gap",
  "dispatch_cancelled",
  "dispatch_child_digest",
  "result_digest",
]
function compact(raw: string) {
  const { id, session_id, created_at, agent, kind, data } = JSON.parse(raw)
  const values = Object.fromEntries(
    fields
      .filter((k) => data[k] !== undefined)
      .map((k) => {
        const v = data[k]
        return [k, typeof v === "boolean" || (typeof v === "string" && v.length <= 512) ? v : null]
      }),
  )
  return {
    id,
    session_id,
    created_at,
    agent: releasableAgentIdentifier(agent) ? agent : "!" + createHash("sha256").update(agent).digest("hex"),
    kind,
    data: values,
  }
}
// Called within the projection transaction. Upgrading an already populated
// Store visits only one bounded range per transaction as well.
export function advancePrefix(db: SQL, target: number, limit: number) {
  if (generation(db) === undefined) {
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name GLOB 'history_prefix_*'").get())
      throw Error("Unexpected history prefix schema")
    for (const sql of schema) db.exec(sql)
    db.exec("INSERT INTO history_prefix_state VALUES(1,-1,0,0,1)")
  }
  const version = generation(db)!
  const prior = prefix(db)
  if (!prior || prior.through > target) {
    db.exec("UPDATE history_prefix_state SET writing=1")
    db.prepare(
      "DELETE FROM history_prefix_calls WHERE (session,origin,first) IN (SELECT session,origin,first FROM history_prefix_calls LIMIT ?)",
    ).run(limit)
    if (db.prepare("SELECT 1 FROM history_prefix_calls LIMIT 1").get()) return
    db.prepare("UPDATE history_prefix_state SET through=0,ordinary=1,writing=0,generation=?").run(version)
  }
  const start = prefix(db)!.through
  if (start >= target) return
  const keys = db
    .prepare("SELECT seq,octet_length(data) bytes FROM ledger WHERE seq>? AND seq<=? ORDER BY seq LIMIT ?")
    .all(start, target, limit) as { seq: number; bytes: number }[]
  let end = start,
    size = 0
  for (const k of keys) {
    if (size && size + k.bytes > 524288) break
    size += k.bytes
    end = k.seq
  }
  if (end === start) return
  const semantic = db
    .prepare(`SELECT 1 FROM ledger WHERE seq>? AND seq<=? AND (${requiredSemanticSQL("ledger.data")}) LIMIT 1`)
    .get(start, end)
  const rows = db
    .prepare(
      `SELECT f.session,f.origin,f.seq,l.data,o.sha256 FROM history_idx_facts f
   CROSS JOIN ledger l ON l.seq=f.seq AND l.id=f.id CROSS JOIN ledger_origin o ON o.seq=l.seq AND o.record=f.id AND o.origin=f.origin
   WHERE f.seq>? AND f.seq<=? AND f.valid=1 AND f.tool IN ('subagent','loom.dispatch','loom_dispatch') ORDER BY f.seq`,
    )
    .all(start, end) as { session: string; origin: string; seq: number; data: string; sha256: string }[]
  const groups = new Map<string, typeof rows>()
  for (const row of rows) {
    const key = JSON.stringify([row.session, row.origin])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(row)
  }
  db.exec("UPDATE history_prefix_state SET writing=1")
  for (const group of groups.values()) {
    const first = group[0]!
    db.prepare("INSERT INTO history_prefix_calls VALUES(?,?,?,?)").run(
      first.session,
      first.origin,
      first.seq,
      JSON.stringify(group.map((r) => [r.seq, r.sha256, compact(r.data)])),
    )
  }
  db.prepare("UPDATE history_prefix_state SET through=?,writing=0,ordinary=min(ordinary,?)").run(end, semantic ? 0 : 1)
}
