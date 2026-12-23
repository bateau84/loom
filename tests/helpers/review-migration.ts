import { strict as assert } from "node:assert"
import type { Database } from "bun:sqlite"
import { snapshot, type Snapshot } from "../fixtures/baseline-c9ffcfa/oracle.js"

// Explicit additive allowances, independent of production DDL. Every pre-existing
// SQL declaration and stored row must still match the untouched v1 snapshot.
const columns: Record<string, string[]> = {
  ledger_origin: ["seq", "record", "origin", "sha256"],
  ledger_semantic_classification: ["seq", "id", "action_id", "session_id"],
  timeline_subagent_request: ["start_seq", "start_id", "requested_subagent"],
  review_store_identity: ["singleton", "store_id"],
  review_requests: ["request_id", "requester_session", "data", "membership_data", "created_at"],
  review_relationships: ["sequence", "id", "request_id", "data"],
  review_issue_intents: ["sequence", "intent_key", "request_id", "attempt_id", "intent_data", "decision_ref", "decision_data",
    "state", "claimant_id", "rejection_reason", "native_outcome", "created_at", "claimed_at", "updated_at"],
  review_issue_outcomes: ["sequence", "attempt_id", "status", "source_ref", "reason", "recorded_at"],
}
const indexes: Array<{ name: string; table: string; columns: string[]; unique: number }> = [
  { name: "ledger_origin_key", table: "ledger_origin", columns: ["origin", "seq"], unique: 0 },
  { name: "ledger_session_skill_load", table: "ledger", columns: ["session_id", "seq"], unique: 0 },
  { name: "ledger_semantic_classification_action", table: "ledger_semantic_classification", columns: ["action_id", "seq"], unique: 0 },
  { name: "ledger_semantic_classification_session", table: "ledger_semantic_classification", columns: ["session_id", "seq"], unique: 0 },
  { name: "sqlite_autoindex_ledger_semantic_classification_1", table: "ledger_semantic_classification", columns: ["id"], unique: 1 },
  { name: "sqlite_autoindex_timeline_subagent_request_1", table: "timeline_subagent_request", columns: ["start_id"], unique: 1 },
  { name: "review_requests_requester", table: "review_requests", columns: ["requester_session", "request_id"], unique: 0 },
  { name: "review_relationships_request", table: "review_relationships", columns: ["request_id", "sequence"], unique: 0 },
  { name: "review_issue_request", table: "review_issue_intents", columns: ["request_id", "sequence"], unique: 0 },
  { name: "review_issue_outcome_attempt", table: "review_issue_outcomes", columns: ["attempt_id", "sequence"], unique: 0 },
  { name: "sqlite_autoindex_review_store_identity_1", table: "review_store_identity", columns: ["store_id"], unique: 1 },
  { name: "sqlite_autoindex_review_requests_1", table: "review_requests", columns: ["request_id"], unique: 1 },
  { name: "sqlite_autoindex_review_relationships_1", table: "review_relationships", columns: ["id"], unique: 1 },
  { name: "sqlite_autoindex_review_issue_intents_1", table: "review_issue_intents", columns: ["intent_key"], unique: 1 },
  { name: "sqlite_autoindex_review_issue_intents_2", table: "review_issue_intents", columns: ["attempt_id"], unique: 1 },
  { name: "sqlite_autoindex_review_issue_intents_3", table: "review_issue_intents", columns: ["decision_ref"], unique: 1 },
]

export function assertReviewMigration(db: Database, original: Snapshot, expectedStoreID?: string): string {
  assert.equal(original.user_version, 1, "Migration oracle requires an original v1 snapshot")
  const current = snapshot(db)
  assert.equal(current.user_version, 2)
  const identity = (row: { type: string; name: string }) => row.type + ":" + row.name
  const oldNames = new Set(original.schema.map(identity))
  assert.deepEqual(current.schema.filter(row => oldNames.has(identity(row))), original.schema,
    "A pre-existing schema declaration changed or disappeared")
  for (const [table, rows] of Object.entries(original.tables))
    assert.deepEqual(current.tables[table], rows, "Original storage bytes or types changed in " + table)
  const extra = current.schema.filter(row => !oldNames.has(identity(row)))
    .map(row => ({ type: row.type, name: row.name, tbl_name: row.tbl_name }))
    .sort((a, b) => identity(a).localeCompare(identity(b)))
  const allowed = [
    ...Object.keys(columns).map(name => ({ type: "table", name, tbl_name: name })),
    ...indexes.map(index => ({ type: "index", name: index.name, tbl_name: index.table })),
    ...["insert","update","delete"].map(op=>({type:"trigger",name:"ledger_semantic_classification_"+op,tbl_name:"ledger"})),
    ...["insert","update","delete"].map(op=>({type:"trigger",name:"timeline_subagent_request_"+op,tbl_name:"ledger"})),
    { type: "index", name: "ledger_question_inbox", tbl_name: "ledger" },
  ].sort((a, b) => identity(a).localeCompare(identity(b)))
  assert.deepEqual(extra, allowed, "Migration added unexpected schema objects")
  assert.deepEqual(Object.keys(current.tables).sort(), [...Object.keys(original.tables), ...Object.keys(columns)].sort())
  for (const [table, expected] of Object.entries(columns)) {
    const actual = db.query('PRAGMA table_info("' + table + '")').all() as Array<{ name: string }>
    assert.deepEqual(actual.map(column => column.name), expected, "Unexpected v2 columns in " + table)
    if (table !== "review_store_identity")
      assert.deepEqual(current.tables[table], [], "Migration invented review requests, relationships or execution state")
  }
  for (const expected of indexes) {
    const actual = db.query('PRAGMA index_info("' + expected.name + '")').all() as Array<{ name: string }>
    assert.deepEqual(actual.map(column => column.name), expected.columns)
    const list = db.query('PRAGMA index_list("' + expected.table + '")').all() as Array<{ name: string; unique: number }>
    assert.equal(list.find(index => index.name === expected.name)?.unique, expected.unique)
  }
  // Exact approved additive schema, independently asserted against fixed SQL.
  const expectedDefinitions:Record<string,string> = {
  "ledger_session_skill_load": "CREATE INDEX ledger_session_skill_load ON ledger(session_id, seq) WHERE kind='observation' AND json_extract(data,'$.data.phase')='skill-load-result'",
  "ledger_semantic_classification": "CREATE TABLE ledger_semantic_classification(seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, action_id TEXT, session_id TEXT NOT NULL)",
  "timeline_subagent_request": "CREATE TABLE timeline_subagent_request(start_seq INTEGER PRIMARY KEY CHECK (typeof(start_seq)='integer' AND start_seq BETWEEN 1 AND 9007199254740991), start_id TEXT NOT NULL UNIQUE CHECK (typeof(start_id)='text' AND length(start_id)>0), requested_subagent TEXT NOT NULL CHECK (typeof(requested_subagent)='text' AND length(requested_subagent) BETWEEN 1 AND 64 AND length(CAST(requested_subagent AS BLOB)) BETWEEN 1 AND 64 AND substr(requested_subagent,1,1) GLOB '[A-Za-z0-9]' AND requested_subagent NOT GLOB '*[^A-Za-z0-9._-]*'))",
  "timeline_subagent_request_insert": "CREATE TRIGGER timeline_subagent_request_insert AFTER INSERT ON ledger BEGIN DELETE FROM timeline_subagent_request WHERE start_seq=NEW.seq OR start_id=NEW.id; END",
  "timeline_subagent_request_update": "CREATE TRIGGER timeline_subagent_request_update AFTER UPDATE ON ledger BEGIN DELETE FROM timeline_subagent_request WHERE start_seq=OLD.seq OR start_id=OLD.id OR start_seq=NEW.seq OR start_id=NEW.id; END",
  "timeline_subagent_request_delete": "CREATE TRIGGER timeline_subagent_request_delete AFTER DELETE ON ledger BEGIN DELETE FROM timeline_subagent_request WHERE start_seq=OLD.seq OR start_id=OLD.id; END",
  "ledger_semantic_classification_action": "CREATE INDEX ledger_semantic_classification_action ON ledger_semantic_classification(action_id,seq)",
  "ledger_semantic_classification_session": "CREATE INDEX ledger_semantic_classification_session ON ledger_semantic_classification(session_id,seq)",
  "ledger_semantic_classification_insert": "CREATE TRIGGER ledger_semantic_classification_insert AFTER INSERT ON ledger BEGIN DELETE FROM ledger_semantic_classification WHERE seq=NEW.seq OR id=NEW.id; INSERT INTO ledger_semantic_classification(seq,id,action_id,session_id) SELECT NEW.seq,NEW.id,NEW.action_id,NEW.session_id WHERE CASE WHEN json_valid(NEW.data) THEN (SELECT count(*) FROM json_each(NEW.data) AS enclosing WHERE enclosing.key='data')>1 OR EXISTS (SELECT 1 FROM json_each(NEW.data) AS enclosing JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member WHERE enclosing.key='data' AND member.key GLOB 'semantic_v[0-9]*') ELSE 0 END; END",
  "ledger_semantic_classification_update": "CREATE TRIGGER ledger_semantic_classification_update AFTER UPDATE ON ledger BEGIN DELETE FROM ledger_semantic_classification WHERE seq=OLD.seq OR id=OLD.id OR seq=NEW.seq OR id=NEW.id; INSERT INTO ledger_semantic_classification(seq,id,action_id,session_id) SELECT NEW.seq,NEW.id,NEW.action_id,NEW.session_id WHERE CASE WHEN json_valid(NEW.data) THEN (SELECT count(*) FROM json_each(NEW.data) AS enclosing WHERE enclosing.key='data')>1 OR EXISTS (SELECT 1 FROM json_each(NEW.data) AS enclosing JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member WHERE enclosing.key='data' AND member.key GLOB 'semantic_v[0-9]*') ELSE 0 END; END",
  "ledger_semantic_classification_delete": "CREATE TRIGGER ledger_semantic_classification_delete AFTER DELETE ON ledger BEGIN DELETE FROM ledger_semantic_classification WHERE seq=OLD.seq OR id=OLD.id; END"
}
  for(const [name,sql] of Object.entries(expectedDefinitions))
    assert.equal(current.schema.find(row=>row.name===name)?.sql?.trim().replace(/\s+/g," "),sql.trim().replace(/\s+/g," "))
  const inbox = current.schema.find(row => row.type === "index" && row.name === "ledger_question_inbox")
  assert.equal(inbox?.sql?.replace(/\s+/g, " ").trim(),
    "CREATE INDEX ledger_question_inbox ON ledger(json_extract(data,'$.data.expected_session'),seq) WHERE kind='question' AND json_extract(data,'$.data.format')='loom-question/v2'")
  const rows = db.query("SELECT singleton,store_id FROM review_store_identity").all() as Array<{ singleton: number; store_id: string }>
  assert.equal(rows.length, 1)
  assert.equal(rows[0].singleton, 1)
  assert.match(rows[0].store_id, /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/)
  if (expectedStoreID !== undefined) assert.equal(rows[0].store_id, expectedStoreID, "Restart replaced source-store identity")
  return rows[0].store_id
}
