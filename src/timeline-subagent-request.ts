import type { SQL } from "./store.js"
import { releasableAgentIdentifier } from "./record-labels.js"

export const TIMELINE_SUBAGENT_REQUEST_TABLE = "timeline_subagent_request"

const definitions = [
  {
    type: "table", name: TIMELINE_SUBAGENT_REQUEST_TABLE, tbl_name: TIMELINE_SUBAGENT_REQUEST_TABLE,
    sql: "CREATE TABLE timeline_subagent_request(start_seq INTEGER PRIMARY KEY CHECK (typeof(start_seq)='integer' AND start_seq BETWEEN 1 AND 9007199254740991), start_id TEXT NOT NULL UNIQUE CHECK (typeof(start_id)='text' AND length(start_id)>0), requested_subagent TEXT NOT NULL CHECK (typeof(requested_subagent)='text' AND length(requested_subagent) BETWEEN 1 AND 64 AND length(CAST(requested_subagent AS BLOB)) BETWEEN 1 AND 64 AND substr(requested_subagent,1,1) GLOB '[A-Za-z0-9]' AND requested_subagent NOT GLOB '*[^A-Za-z0-9._-]*'))",
  },
  {
    type: "trigger", name: "timeline_subagent_request_insert", tbl_name: "ledger",
    sql: "CREATE TRIGGER timeline_subagent_request_insert AFTER INSERT ON ledger BEGIN DELETE FROM timeline_subagent_request WHERE start_seq=NEW.seq OR start_id=NEW.id; END",
  },
  {
    type: "trigger", name: "timeline_subagent_request_update", tbl_name: "ledger",
    sql: "CREATE TRIGGER timeline_subagent_request_update AFTER UPDATE ON ledger BEGIN DELETE FROM timeline_subagent_request WHERE start_seq=OLD.seq OR start_id=OLD.id OR start_seq=NEW.seq OR start_id=NEW.id; END",
  },
  {
    type: "trigger", name: "timeline_subagent_request_delete", tbl_name: "ledger",
    sql: "CREATE TRIGGER timeline_subagent_request_delete AFTER DELETE ON ledger BEGIN DELETE FROM timeline_subagent_request WHERE start_seq=OLD.seq OR start_id=OLD.id; END",
  },
] as const

const normalize = (sql: string) => sql.trim().replace(/\s+/g, " ")
const ifAbsent = (sql: string) => sql.replace(/^CREATE (TABLE|TRIGGER) /, "CREATE $1 IF NOT EXISTS ")

type SchemaRow = { type: string; name: string; tbl_name: string; sql: string | null }
export type TimelineRequestSchema = "intact" | "absent" | "defective"

export function inspectTimelineRequestSchema(db: SQL): TimelineRequestSchema {
  const names = definitions.map(item => item.name)
  const rows = db.prepare(`SELECT type,name,tbl_name,sql FROM sqlite_schema
    WHERE lower(name) IN (?,?,?,?) OR lower(tbl_name)=? OR lower(name) GLOB 'timeline_subagent_request_*'`)
    .all(...names, TIMELINE_SUBAGENT_REQUEST_TABLE) as SchemaRow[]
  if (!rows.length) return "absent"
  const expected = new Set<string>(names)
  const stray = rows.some(row => !expected.has(row.name)
    && !(row.type === "index" && row.sql === null && row.name.startsWith("sqlite_autoindex_") && row.tbl_name === TIMELINE_SUBAGENT_REQUEST_TABLE))
  if (stray) return "defective"
  return definitions.every(definition => {
    const row = rows.find(item => item.name === definition.name)
    return row?.type === definition.type && row.tbl_name === definition.tbl_name && row.sql !== null && normalize(row.sql) === normalize(definition.sql)
  }) ? "intact" : "defective"
}

/** Create the exact private schema only when no part exists; never repair or adopt a conflicting object. */
export function installTimelineRequestSchema(db: SQL): Exclude<TimelineRequestSchema, "absent"> {
  const existing = inspectTimelineRequestSchema(db)
  if (existing !== "absent") return existing
  db.exec("SAVEPOINT loom_timeline_subagent_request_schema")
  try {
    for (const definition of definitions) db.exec(ifAbsent(definition.sql))
    if (inspectTimelineRequestSchema(db) !== "intact") {
      db.exec("ROLLBACK TO loom_timeline_subagent_request_schema")
      db.exec("RELEASE loom_timeline_subagent_request_schema")
      return "defective"
    }
    db.exec("RELEASE loom_timeline_subagent_request_schema")
    return "intact"
  } catch (error) {
    try {
      db.exec("ROLLBACK TO loom_timeline_subagent_request_schema")
      db.exec("RELEASE loom_timeline_subagent_request_schema")
    } catch { throw new Error("Timeline request schema cleanup failed; Store transaction must be rolled back", { cause: error }) }
    throw error
  }
}

export function validRequestedSubagent(value: unknown): value is string {
  return releasableAgentIdentifier(value)
}

export function requestedSubagentInput(input: unknown): string | undefined {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return undefined
  try {
    const prototype = Object.getPrototypeOf(input)
    if (prototype !== Object.prototype && prototype !== null) return undefined
    const keys = Reflect.ownKeys(input)
    for (const key of ["agent", "subagent_type", "name", "to_agent"])
      if (keys.filter(candidate => candidate === key).length > 1) return undefined
    const descriptor = Object.getOwnPropertyDescriptor(input, "agent")
    if (!descriptor || !("value" in descriptor)) return undefined
    const agent = descriptor.value
    if (!validRequestedSubagent(agent)) return undefined
    for (const key of ["subagent_type", "name", "to_agent"]) {
      const veto = Object.getOwnPropertyDescriptor(input, key)
      if (veto && (!("value" in veto) || typeof veto.value !== "string" || veto.value !== agent)) return undefined
    }
    return agent
  } catch { return undefined }
}

export type RequestedSubagentRead =
  | Readonly<{ status: "value"; requested_subagent: string }>
  | Readonly<{ status: "absent" | "invalid" | "unavailable" }>

/** Owner-scoped exact lookup; callers must run it inside their existing Store snapshot. */
const schemaByReader=new WeakMap<SQL,{version:number;schema:TimelineRequestSchema}>()
function requestSchema(db:SQL){
  const version=(db.prepare("PRAGMA schema_version").get() as {schema_version:number}).schema_version
  const prior=schemaByReader.get(db)
  if(prior?.version===version)return prior.schema
  const schema=inspectTimelineRequestSchema(db)
  schemaByReader.set(db,{version,schema})
  return schema
}
export function readRequestedSubagent(db: SQL, input: { session: string; boundary: number; startSeq: number; startId: string }): RequestedSubagentRead {
  if (!Number.isSafeInteger(input.boundary) || input.boundary < 0 || !Number.isSafeInteger(input.startSeq) || input.startSeq < 1
    || input.startSeq > input.boundary || !input.session || !input.startId) return { status: "unavailable" }
  try {
    const schema = requestSchema(db)
    if (schema === "absent") return { status: "absent" }
    if (schema === "defective") return { status: "invalid" }
    const row = db.prepare(`SELECT r.requested_subagent FROM timeline_subagent_request AS r
      JOIN ledger AS l ON l.seq=r.start_seq AND l.id=r.start_id
      WHERE r.start_seq=? AND r.start_id=? AND l.session_id=? AND l.seq<=?
        AND l.kind='observation' AND json_extract(l.data,'$.data.phase')='started'
        AND json_extract(l.data,'$.data.tool')='subagent' LIMIT 1`)
      .get(input.startSeq, input.startId, input.session, input.boundary) as { requested_subagent?: unknown } | undefined
    if (!row) return { status: "absent" }
    return validRequestedSubagent(row.requested_subagent)
      ? { status: "value", requested_subagent: row.requested_subagent }
      : { status: "invalid" }
  } catch { return { status: "unavailable" } }
}

export function writeRequestedSubagent(db: SQL, input: { session: string; startSeq: number; startId: string; value: unknown }): void {
  if (!validRequestedSubagent(input.value)) return
  const row = db.prepare(`SELECT 1 AS present FROM ledger
    WHERE seq=? AND id=? AND session_id=? AND kind='observation'
      AND json_extract(data,'$.data.phase')='started'
      AND json_extract(data,'$.data.tool')='subagent'`).get(input.startSeq, input.startId, input.session)
  if (!row) throw new Error("Timeline request start is not the inserted subagent observation")
  db.prepare("INSERT INTO timeline_subagent_request(start_seq,start_id,requested_subagent) VALUES(?,?,?)")
    .run(input.startSeq, input.startId, input.value)
}

// The caller has already verified the observation type, session and phase
// before packing the start. Match both source identities in the live snapshot.
export function requestedBatch(db:SQL, starts:[number,string][]) {
  const values=new Map<number,RequestedSubagentRead>()
  let fallback:RequestedSubagentRead={status:"absent"}
  try {
    const schema=requestSchema(db)
    if(schema==="defective")fallback={status:"invalid"}
    if(schema==="intact" && starts.length && db.prepare("SELECT 1 FROM timeline_subagent_request LIMIT 1").get()){
      const rows=db.prepare(`SELECT start_seq,requested_subagent FROM json_each(?) k
        CROSS JOIN timeline_subagent_request ON start_seq=json_extract(k.value,'$[0]') AND start_id=json_extract(k.value,'$[1]')`)
        .all(JSON.stringify(starts)) as {start_seq:number,requested_subagent:unknown}[]
      for(const r of rows)values.set(r.start_seq,validRequestedSubagent(r.requested_subagent)?
        {status:"value",requested_subagent:r.requested_subagent}:{status:"invalid"})
    }
  }catch{fallback={status:"unavailable"}}
  return (seq:number)=>values.get(seq)??fallback
}
