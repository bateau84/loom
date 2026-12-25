import { advancePrefix, prefix } from "./history-prefix.js"
import { createHash } from "node:crypto"
import type { SQL } from "./store.js"
import type { LedgerRecord } from "./model.js"
import { agentLabel } from "./record-labels.js"
import { factKind, factRule, recordedRevision, type HistoryFilter } from "./retained-journal.js"
import { classificationAdmitted } from "./semantic-reader.js"

// The projection contains no prompts or tool bodies. All detail reads return
// to the admitted originals. Only stamped history participates.
const schema = [
  "CREATE TABLE history_idx_state(singleton INTEGER PRIMARY KEY CHECK(singleton=1), through INTEGER NOT NULL, dirty INTEGER NOT NULL, writing INTEGER NOT NULL)",
  "CREATE TABLE history_idx_facts(seq INTEGER PRIMARY KEY, id TEXT UNIQUE, session TEXT, origin TEXT, action TEXT, stamp TEXT, kind TEXT, agent TEXT, tool TEXT, revision INTEGER, plan INTEGER, bytes INTEGER, dimension TEXT, valid INTEGER)",
  "CREATE TABLE history_idx_groups(session TEXT,origin TEXT,dimension TEXT,n INTEGER,first TEXT,last TEXT,PRIMARY KEY(session,origin,dimension)) WITHOUT ROWID",
  "CREATE TABLE history_idx_actions(session TEXT,origin TEXT,action TEXT,last INTEGER,PRIMARY KEY(session,origin,action)) WITHOUT ROWID",
  ...["stamp", "agent", "kind", "tool", "revision"].map(
    (k) => "CREATE INDEX history_idx_" + k + " ON history_idx_facts(session,origin," + k + ",seq,bytes)",
  ),
  "CREATE INDEX history_idx_plan ON history_idx_facts(action,plan,seq,bytes)",
  "CREATE INDEX history_idx_invalid ON history_idx_facts(session,origin,seq) WHERE valid=0",
  "CREATE INDEX history_idx_dispatch ON history_idx_facts(session,origin,seq) WHERE tool IN ('subagent','loom.dispatch','loom_dispatch')",
]
for (const table of ["ledger", "ledger_origin", "history_idx_facts", "history_idx_groups", "history_idx_actions"]) {
  for (const op of ["INSERT", "UPDATE", "DELETE"]) {
    const guard = table.startsWith("history_idx_")
      ? "writing=0"
      : op !== "INSERT"
        ? "1"
        : table === "ledger_origin"
          ? "NEW.seq<=through"
          : "(NEW.seq>0 AND NEW.seq<=through) OR EXISTS(SELECT 1 FROM history_idx_facts WHERE id=NEW.id)"
    schema.push(`CREATE TRIGGER history_idx_guard_${table}_${op} BEFORE ${op} ON ${table}
      WHEN EXISTS(SELECT 1 FROM history_idx_state WHERE dirty=0 AND (${guard}))
      BEGIN UPDATE history_idx_state SET dirty=1; END`)
  }
}
const checked = new WeakMap<SQL, { version: number; ok: boolean }>()
function intact(db: SQL) {
  const version = (db.prepare("PRAGMA schema_version").get() as { schema_version: number }).schema_version
  const prior = checked.get(db)
  if (prior?.version === version) return prior.ok
  const rows = db.prepare("SELECT sql FROM sqlite_schema WHERE name GLOB 'history_idx_*'").all() as { sql: string }[]
  const ok = rows.length === schema.length && rows.every((r) => schema.includes(r.sql))
  checked.set(db, { version, ok })
  return ok
}
function state(db: SQL) {
  if (!intact(db)) return
  return db.prepare("SELECT through,dirty FROM history_idx_state WHERE singleton=1 AND writing=0").get() as
    { through: number; dirty: number } | undefined
}
export function historyProgress(db: SQL) {
  const target = (db.prepare("SELECT coalesce(max(seq),0) AS n FROM ledger").get() as { n: number }).n
  const s = state(db)
  const verified=prefix(db)?.through??0
  return {
    target,
    through: s?.through ?? 0,
    state: s?.dirty ? "rebuilding" : s && s.through === target && verified===target ? "ready" : "indexing",
  }
}
export function covered(db: SQL, boundary: number) {
  if (!classificationAdmitted(db)) return false
  const s = state(db)
  return (
    !!s && !s.dirty && s.through >= boundary && !db.prepare("SELECT 1 FROM ledger_semantic_classification LIMIT 1").get()
  )
}
type Raw = {
  seq: number
  id: string
  session_id: string
  action_id: string | null
  data: string
  origin: string
  sha256: string
  bytes: number
}
function project(row: Raw) {
  const record = JSON.parse(row.data) as LedgerRecord
  const { data, kind, created_at } = record
  const agent = agentLabel(record.agent),
    observation = kind === "observation"
  const tool = observation && typeof data.tool === "string" ? data.tool : null
  const load = observation && (data.phase === "skill-load-result" || data.phase === "companion-load-result")
  const dimension = JSON.stringify([
    agent,
    kind,
    observation ? data.phase : null,
    tool,
    data.status === "error" ? "error" : null,
    load ? data.skill_id : null,
    load ? data.lens : null,
    data.verdict === "fail" ? "fail" : null,
  ])
  const revision = recordedRevision(data)
  const plan = observation ? revision : recordedRevision({ work_ref: data.work_ref, plan_revision: data.plan_revision })
  return [
    row.seq,
    row.id,
    row.session_id,
    row.origin,
    record.action_id === row.action_id ? row.action_id : null,
    created_at,
    factKind(kind, data.phase, data.status),
    agent,
    tool,
    revision,
    plan,
    row.bytes,
    dimension,
    Number(createHash("sha256").update(row.data).digest("hex") === row.sha256),
  ]
}

// One contiguous, atomic batch. The watermark advances across ineligible
// records as well. No application callback is made with the write lock held.
export function advanceHistoryModel(db: SQL, limit = 512) {
  if (db.inTransaction !== false || !Number.isSafeInteger(limit) || limit < 1 || limit > 1024)
    throw Error("Invalid history batch")
  db.exec("BEGIN IMMEDIATE")
  try {
    if (!intact(db)) {
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name GLOB 'history_idx_*'").get())
        throw Error("Unexpected history schema")
      for (const sql of schema) db.exec(sql)
      db.exec("INSERT INTO history_idx_state VALUES(1,0,0,0)")
    }
    const s = state(db)
    if (!s) throw Error("History state unavailable")
    db.exec("UPDATE history_idx_state SET writing=1")
    if (s.dirty) {
      db.exec(`DELETE FROM history_idx_facts WHERE seq IN (SELECT seq FROM history_idx_facts LIMIT ${limit});
        DELETE FROM history_idx_groups WHERE (session,origin,dimension) IN (SELECT session,origin,dimension FROM history_idx_groups LIMIT ${limit});
        DELETE FROM history_idx_actions WHERE (session,origin,action) IN (SELECT session,origin,action FROM history_idx_actions LIMIT ${limit});
        UPDATE history_idx_state SET through=0,dirty=0 WHERE NOT EXISTS(SELECT 1 FROM history_idx_facts)
          AND NOT EXISTS(SELECT 1 FROM history_idx_groups) AND NOT EXISTS(SELECT 1 FROM history_idx_actions)`)
    } else {
      const keys = db
        .prepare("SELECT seq,octet_length(data) bytes FROM ledger WHERE seq>? ORDER BY seq LIMIT ?")
        .all(s.through, limit) as { seq: number; bytes: number }[]
      let end = s.through,
        size = 0
      for (const key of keys) {
        if (size && size + key.bytes > 524288) break
        size += key.bytes
        end = key.seq
      }
      if (end > s.through) {
        const rows = db
          .prepare(
            `SELECT ledger.seq,id,session_id,action_id,data,origin,sha256,octet_length(data) bytes
          FROM ledger CROSS JOIN ledger_origin o ON o.seq=ledger.seq AND o.record=ledger.id
          WHERE ledger.seq>? AND ledger.seq<=? AND ${factRule()}`,
          )
          .all(s.through, end) as Raw[]
        if (rows.length)
          db.prepare(
            `INSERT INTO history_idx_facts SELECT ${Array.from({ length: 14 }, (_, i) => "json_extract(value,'$[" + i + "]')").join(",")} FROM json_each(?)`,
          ).run(JSON.stringify(rows.map(project)))
        db.prepare(
          `INSERT INTO history_idx_groups SELECT session,origin,dimension,count(*),min(stamp),max(stamp)
          FROM history_idx_facts WHERE seq>? GROUP BY session,origin,dimension
          ON CONFLICT DO UPDATE SET n=n+excluded.n,first=min(first,excluded.first),last=max(last,excluded.last)`,
        ).run(s.through)
        db.prepare(
          `INSERT INTO history_idx_actions SELECT session,origin,action,max(seq) FROM history_idx_facts
          WHERE seq>? AND action IS NOT NULL GROUP BY session,origin,action
          ON CONFLICT DO UPDATE SET last=excluded.last`,
        ).run(s.through)
        db.prepare("UPDATE history_idx_state SET through=?").run(end)
      }
    }
    db.exec("UPDATE history_idx_state SET writing=0")
    const current=state(db)!
    if(!current.dirty)advancePrefix(db,current.through,limit)
    const progress = historyProgress(db)
    db.exec("COMMIT")
    return progress
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
}

export function timelineKeys(
  db: SQL,
  session: string,
  origin: string | undefined | null,
  through: number,
  ceiling: number,
  f: HistoryFilter,
) {
  if (!origin || !Object.values(f).some(Boolean) || !covered(db, through)) return
  const conditions = ["session=?", "origin=?", "seq<=?"],
    args: unknown[] = [session, origin, ceiling]
  for (const [col, value] of Object.entries({
    kind: f.kind,
    agent: f.agent,
    tool: f.tool,
    revision: f.revision,
    stamp: f.until,
  })) {
    if (value === undefined) continue
    conditions.push(col + (col === "stamp" ? "<=?" : "=?"))
    args.push(value)
  }
  return db
    .prepare("SELECT seq,bytes FROM history_idx_facts WHERE " + conditions.join(" AND ") + " ORDER BY seq DESC LIMIT 513")
    .all(...args) as { seq: number; bytes: number }[]
}
