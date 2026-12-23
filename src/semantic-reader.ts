import { createHash } from "node:crypto"
import { canonical, digest, ProcessingBudget, PROCESSING_LIMITS, type LedgerRecord, type Actor, type Focus } from "./model.js"
import type { SQL } from "./store.js"
import { validateGitHubPin, type GitHubResolvedPin } from "./semantic-github-pin.js"
import type { SemanticReadBudget } from "./semantic-read-budget.js"
import { inspectLocalMeaning, parseRichDescriptor, richDescriptorSQL, claimPin, type LocalClaimKey } from "./semantic-meaning.js"

/** Dormant reader boundary. No production host profile is qualified to release
 * required semantic material. Legacy readers cannot interpret even its base
 * fields as independent. A scope that depends on such a row is unavailable;
 * an exact independent legacy record retains its original read contract.
 * This is not a native permission, a per-source grant, or a rollback fence. */
export class SemanticReaderUnavailable extends Error {
  constructor() { super("Semantic material unavailable for this reader"); this.name = "SemanticReaderUnavailable" }
}
/** Safe read-lifecycle disposition. No protected identifier or prior view. */
export class SemanticReadInvalidated extends SemanticReaderUnavailable {
  constructor(){super();this.name="SemanticReadInvalidated"}
}

// A02.8: persistent exact classification. The relation is derived, never
// authority. SQLite maintains both conflict identities even with recursive
// triggers disabled. Definitions are mirrored in the offline verifier.
const classificationTable = "ledger_semantic_classification"
const classificationDefinitions: Readonly<Record<string,string>> = {
  "ledger_semantic_classification": "CREATE TABLE ledger_semantic_classification(seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, action_id TEXT, session_id TEXT NOT NULL)",
  "ledger_semantic_classification_action": "CREATE INDEX ledger_semantic_classification_action ON ledger_semantic_classification(action_id,seq)",
  "ledger_semantic_classification_session": "CREATE INDEX ledger_semantic_classification_session ON ledger_semantic_classification(session_id,seq)",
  "ledger_semantic_classification_insert": "CREATE TRIGGER ledger_semantic_classification_insert AFTER INSERT ON ledger BEGIN DELETE FROM ledger_semantic_classification WHERE seq=NEW.seq OR id=NEW.id; INSERT INTO ledger_semantic_classification(seq,id,action_id,session_id) SELECT NEW.seq,NEW.id,NEW.action_id,NEW.session_id WHERE CASE WHEN json_valid(NEW.data) THEN (SELECT count(*) FROM json_each(NEW.data) AS enclosing WHERE enclosing.key='data')>1 OR EXISTS (SELECT 1 FROM json_each(NEW.data) AS enclosing JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member WHERE enclosing.key='data' AND member.key GLOB 'semantic_v[0-9]*') ELSE 0 END; END",
  "ledger_semantic_classification_update": "CREATE TRIGGER ledger_semantic_classification_update AFTER UPDATE ON ledger BEGIN DELETE FROM ledger_semantic_classification WHERE seq=OLD.seq OR id=OLD.id OR seq=NEW.seq OR id=NEW.id; INSERT INTO ledger_semantic_classification(seq,id,action_id,session_id) SELECT NEW.seq,NEW.id,NEW.action_id,NEW.session_id WHERE CASE WHEN json_valid(NEW.data) THEN (SELECT count(*) FROM json_each(NEW.data) AS enclosing WHERE enclosing.key='data')>1 OR EXISTS (SELECT 1 FROM json_each(NEW.data) AS enclosing JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member WHERE enclosing.key='data' AND member.key GLOB 'semantic_v[0-9]*') ELSE 0 END; END",
  "ledger_semantic_classification_delete": "CREATE TRIGGER ledger_semantic_classification_delete AFTER DELETE ON ledger BEGIN DELETE FROM ledger_semantic_classification WHERE seq=OLD.seq OR id=OLD.id; END"
}
const retiredDefinitions: Readonly<Record<string,readonly string[]>> = {
  "ledger_semantic_candidates": [
    "CREATE INDEX ledger_semantic_candidates ON ledger(id,session_id,action_id,seq) WHERE (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0)",
    "CREATE INDEX ledger_semantic_candidates ON ledger(id,session_id,action_id,seq) WHERE CASE WHEN (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0) AND json_valid(data) THEN (instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'), '\"semantic_v')>0 OR instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'), char(92)||'u')>0 OR instr(substr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'\"data\"')+6),'\"data\"')>0) ELSE 0 END",
    "CREATE INDEX ledger_semantic_candidates ON ledger(id,session_id,action_id,seq) WHERE CASE WHEN (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0) AND json_valid(data) THEN json_type(json_remove(data,'$.data'),'$.data') IS NOT NULL OR (json_type(data,'$.data')='object' AND (instr(json_extract(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'$.data'), '\"semantic_v')>0 OR instr(json_extract(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'$.data'), char(92)||'u')>0)) ELSE 0 END"
  ],
  "ledger_semantic_action": [
    "CREATE INDEX ledger_semantic_action ON ledger(action_id,seq) WHERE (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0)",
    "CREATE INDEX ledger_semantic_action ON ledger(action_id,seq) WHERE CASE WHEN (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0) AND json_valid(data) THEN (instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'), '\"semantic_v')>0 OR instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'), char(92)||'u')>0 OR instr(substr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'\"data\"')+6),'\"data\"')>0) ELSE 0 END",
    "CREATE INDEX ledger_semantic_action ON ledger(action_id,seq) WHERE CASE WHEN (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0) AND json_valid(data) THEN json_type(json_remove(data,'$.data'),'$.data') IS NOT NULL OR (json_type(data,'$.data')='object' AND (instr(json_extract(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'$.data'), '\"semantic_v')>0 OR instr(json_extract(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'$.data'), char(92)||'u')>0)) ELSE 0 END"
  ],
  "ledger_semantic_session": [
    "CREATE INDEX ledger_semantic_session ON ledger(session_id,seq) WHERE (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0)",
    "CREATE INDEX ledger_semantic_session ON ledger(session_id,seq) WHERE CASE WHEN (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0) AND json_valid(data) THEN (instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'), '\"semantic_v')>0 OR instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'), char(92)||'u')>0 OR instr(substr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'\"data\"')+6),'\"data\"')>0) ELSE 0 END",
    "CREATE INDEX ledger_semantic_session ON ledger(session_id,seq) WHERE CASE WHEN (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0) AND json_valid(data) THEN json_type(json_remove(data,'$.data'),'$.data') IS NOT NULL OR (json_type(data,'$.data')='object' AND (instr(json_extract(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'$.data'), '\"semantic_v')>0 OR instr(json_extract(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'$.data'), char(92)||'u')>0)) ELSE 0 END"
  ]
}
const normalizedSQL = (sql:string) => sql.trim().replace(/\s+/g," ")
type SchemaObject={type:string;name:string;tbl_name:string;sql:string|null}
const schemaObjects=(db:SQL)=>db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name GLOB 'ledger_semantic_*' OR tbl_name=? ORDER BY name").all(classificationTable) as SchemaObject[]
const generation=(db:SQL)=>(classificationStatement(db,"PRAGMA schema_version").get() as {schema_version:number}).schema_version
const validated=new WeakMap<SQL,number>()
function assertLedgerShape(db:SQL) {
  const cols=db.prepare("PRAGMA table_info(ledger)").all() as {name:string;type:string;notnull:number;pk:number}[]
  const expected=[["seq","INTEGER",0,1],["id","TEXT",1,0],["action_id","TEXT",0,0],["session_id","TEXT",1,0],["kind","TEXT",1,0],["data","TEXT",1,0]]
  if(JSON.stringify(cols.map(c=>[c.name,c.type,c.notnull,c.pk]))!==JSON.stringify(expected))
    throw new SemanticReaderUnavailable()
  const indexes=db.prepare("PRAGMA index_list(ledger)").all() as {name:string;unique:number;partial:number}[]
  if(!indexes.some(i=>i.unique===1&&i.partial===0&&
    JSON.stringify((db.prepare("PRAGMA index_info('"+i.name.replaceAll("'","''")+"')").all() as {name:string}[]).map(c=>c.name))==='["id"]'))throw new SemanticReaderUnavailable()
}
function verifyDefinitions(objects:SchemaObject[]):void {
  const expected=Object.entries(classificationDefinitions)
  if(objects.length!==expected.length+1)throw new SemanticReaderUnavailable()
  for(const [name,sql] of expected) {
    const row=objects.find(o=>o.name===name)
    if(!row||row.sql===null||normalizedSQL(row.sql)!==normalizedSQL(sql))throw new SemanticReaderUnavailable()
  }
  const auto=objects.find(o=>o.name==="sqlite_autoindex_"+classificationTable+"_1")
  if(!auto||auto.type!=="index"||auto.tbl_name!==classificationTable||auto.sql!==null)throw new SemanticReaderUnavailable()
}
function verifyEquality(db:SQL):void {
  // Both directions: compare all authoritative rows to exact derived presence
  // and binding; separately detect orphans. EXISTS streams without a corpus
  // result or an arbitrary total-row/byte limit.
  const row=db.prepare(`SELECT EXISTS(SELECT 1 FROM ledger LEFT JOIN ${classificationTable} c ON c.seq=ledger.seq
    WHERE ((${requiredSemanticSQL("ledger.data")}) IS NOT (c.seq IS NOT NULL))
      OR (c.seq IS NOT NULL AND (c.id IS NOT ledger.id OR c.action_id IS NOT ledger.action_id OR c.session_id IS NOT ledger.session_id)))
    OR EXISTS(SELECT 1 FROM ${classificationTable} c LEFT JOIN ledger ON ledger.seq=c.seq WHERE ledger.seq IS NULL) AS invalid`).get() as {invalid:number}
  if(row.invalid!==0)throw new SemanticReaderUnavailable()
}
export function initializeClassification(db:SQL, refuseAffected=false):void {
  // Caller owns the Store initialization transaction, not a live rebuild.
  assertLedgerShape(db)
  const objects=schemaObjects(db), old=objects.filter(o=>Object.hasOwn(retiredDefinitions,o.name))
  const current=objects.filter(o=>!Object.hasOwn(retiredDefinitions,o.name))
  if(old.some(o=>o.type!=="index"||o.tbl_name!=="ledger"||o.sql===null||
    !retiredDefinitions[o.name]!.some(sql=>normalizedSQL(sql)===normalizedSQL(o.sql!))))throw new SemanticReaderUnavailable()
  if(current.length) {
    if(old.length)throw new SemanticReaderUnavailable()
    verifyDefinitions(current)
  } else {
    for(const row of old)db.exec("DROP INDEX "+row.name)
    for(const sql of Object.values(classificationDefinitions))db.exec(sql)
    // One complete INSERT SELECT streams ledger rows. It allocates no
    // unbounded application array, does not change original rows or sequences.
    db.exec(`INSERT INTO ${classificationTable}(seq,id,action_id,session_id)
      SELECT seq,id,action_id,session_id FROM ledger WHERE ${requiredSemanticSQL("data")}`)
  }
  verifyDefinitions(schemaObjects(db))
  verifyEquality(db)
  if(refuseAffected&&db.prepare("SELECT 1 FROM "+classificationTable+" LIMIT 1").get())throw new SemanticReaderUnavailable()
}
/** Publish the generation captured in the successful owner initialization
 * transaction, not a later observation of a possibly changed schema. */
export function classificationGeneration(db:SQL):number {return generation(db)}
export function admitClassification(db:SQL, gen:number):void {validated.set(db,gen)}
/** Called inside the same read/write snapshot as material selection. An
 * independent reader or changed generation must validate definitions AND
 * equality before an absent classification can be trusted. */
export function assertClassification(db:SQL):void {
  const gen=generation(db)
  if(validated.get(db)===gen)return
  assertLedgerShape(db)
  verifyDefinitions(schemaObjects(db))
  verifyEquality(db)
  validated.set(db,gen)
}
/** Whether the classification this connection already validated still matches the
 * current schema generation. Unlike assertClassification it never revalidates, so
 * it cannot start the whole-ledger equality scan; a caller with a bounded budget
 * must fail closed when this is false. */
export function classificationAdmitted(db:SQL):boolean {return validated.get(db)===generation(db)}
export function classifiedLedgerSQL(alias="ledger"):string {
  return `EXISTS(SELECT 1 FROM ${classificationTable} WHERE seq=${alias}.seq)`
}

/** Synchronous, nestable owner snapshots; never hold one across an await.
 * Each connection retains its own snapshot, not a cross-store timestamp. */
export function withOwnerSnapshots<T>(connections: readonly SQL[], read: () => T): T {
  const opened: SQL[] = []
  try {
    for (const db of new Set(connections)) { db.exec("SAVEPOINT loom_owner_read"); opened.push(db) }
    const value = read()
    for (const db of opened.reverse()) db.exec("RELEASE loom_owner_read")
    return value
  } catch (error) {
    for (const db of opened.reverse()) try { db.exec("ROLLBACK TO loom_owner_read; RELEASE loom_owner_read") } catch { /* Preserve source failure. */ }
    throw error
  }
}

// A synchronous transaction belongs to the learning owner only. Nested owner
// writes use savepoints; no transaction or source admission spans an await.
// This is not a cross-database commit or a cached authorization decision.
const ownerWrites = new WeakSet<SQL>()
export function withOwnerWrite<T>(db: SQL, write: () => T): T {
  if (ownerWrites.has(db)) return withOwnerSnapshots([db], write)
  db.exec("BEGIN IMMEDIATE")
  ownerWrites.add(db)
  try {
    const result = write()
    db.exec("COMMIT")
    return result
  } catch (error) {
    try { db.exec("ROLLBACK") } catch { /* Preserve the original failure. */ }
    throw error
  } finally { ownerWrites.delete(db) }
}

// Inspect enclosing members, not $.data (SQLite and JS disagree on duplicate
// keys). Explicit null, unsupported versions and ambiguous data are not legacy.
// Invalid legacy JSON retains the existing owner's corruption behavior.
export const requiredSemanticSQL = (column: "data" | "ledger.data" | "source" | "NEW.data") =>
  `CASE WHEN json_valid(${column}) THEN
    (SELECT count(*) FROM json_each(${column}) AS enclosing WHERE enclosing.key='data')>1
    OR EXISTS (
      SELECT 1 FROM json_each(${column}) AS enclosing
      JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member
      WHERE enclosing.key='data' AND member.key GLOB 'semantic_v[0-9]*'
    ) ELSE 0 END`

// Only compiled owner-authored SQL is retained. Every execution binds current
// identifiers and reads current membership from the connection's snapshot.
const classificationStatements = new WeakMap<SQL, Map<string, ReturnType<SQL["prepare"]>>>()
function classificationStatement(db: SQL, sql: string) {
  let statements = classificationStatements.get(db)
  if (!statements) classificationStatements.set(db, statements = new Map())
  const existing = statements.get(sql)
  if (existing) return existing
  const prepared = db.prepare(sql)
  if (statements.size < 32) statements.set(sql, prepared)
  return prepared
}
export function requireLegacyLedger(db: SQL, where: string, params: readonly unknown[] = []): void {
  withOwnerSnapshots([db],()=>{
    assertClassification(db)
    // All predicates are owner-authored. The sparse scope bindings are exact;
    // kind is the only non-derived field used by callers, so consult the
    // authoritative row by seq without scanning clean bodies.
    const predicate=where.replace(/\bkind\b/g,"(SELECT kind FROM ledger WHERE seq=ledger_semantic_classification.seq)")
    if(classificationStatement(db,`SELECT 1 FROM ${classificationTable} WHERE (${predicate}) LIMIT 1`).get(...params))
      throw new SemanticReaderUnavailable()
  })
}

/** Membership predicates for affected originals only. A JSON path is not
 * sufficient for an ambiguous stored envelope: inspect every decoded data
 * object and every immediate member of the named identity field. The key
 * and predicate are owner-authored SQL, never caller-supplied expressions.
 * A match across duplicate objects is a possible dependency, not authority. */
export function affectedPayloadMember(key: "correlation_key" | "start_id" | "tool" | "question_id" | "format" | "expected_session",
  predicate = "member.value=?"): string {
  return `EXISTS (SELECT 1 FROM json_each(l.data) AS enclosing
    JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member
    WHERE enclosing.key='data' AND member.key='${key}' AND member.type='text' AND (${predicate}))`
}

/** The owner already established its authority and holds the selection
 * snapshot. Search only sparse affected identities, never clean bodies.
 * Ambiguous affected material cannot participate in a match or a negative
 * existence/count decision merely because SQLite's JSON path skips it. */
export function requireLegacyAffectedRows(db: SQL, where: string, params: readonly unknown[] = []): void {
  withOwnerSnapshots([db], () => {
    assertClassification(db)
    if (classificationStatement(db, `SELECT 1 FROM ${classificationTable} c
      CROSS JOIN ledger l ON l.seq=c.seq WHERE (${where}) LIMIT 1`).get(...params))
      throw new SemanticReaderUnavailable()
  })
}

/** A bounded, already-authorized owner selection of exact ledger identities.
 * Batch identifiers only, never cache material or authorization. */
export function requireLegacyLedgerIDs(db:SQL, ids:readonly string[]):void {
  const unique=[...new Set(ids)]
  for(let offset=0;offset<unique.length;offset+=500)
    requireLegacyLedger(db,"id IN (SELECT value FROM json_each(?))",[JSON.stringify(unique.slice(offset,offset+500))])
}

export function hasRequiredSemantic(data: unknown): boolean {
  return !!data && typeof data === "object" && !Array.isArray(data) &&
    Object.keys(data).some(key => /^semantic_v[0-9]/.test(key))
}
export function requireLegacyRecord(record: unknown): void {
  if (record && typeof record === "object" && hasRequiredSemantic((record as { data?: unknown }).data))
    throw new SemanticReaderUnavailable()
}
export function requireDormantWriter(input: unknown): void {
  if (input && typeof input === "object" && (Object.hasOwn(input, "semantic") || hasRequiredSemantic(input)))
    throw new SemanticReaderUnavailable()
}

/** Internal exact local-owner seam. It is deliberately NOT registered as a tool
 * or composed with any production native authority. The supported slice is
 * local ordinary records and observations, with exact required local-original
 * dependencies. Unsupported normalized shapes are unavailable, not downgraded.
 * Source metadata permission, complete material/retention admission and final
 * release are distinct trusted-owner obligations. No caller-supplied flag. */
type LedgerKey = Readonly<{ kind: "ledger"; store_id: string; session_id: string; record_id: string }>
export type LocalResolvedLedgerPin = Readonly<{ key: LedgerKey; revision: string;
  representation: "ledger-original"; resolution: Readonly<{ kind: "owner-key" }> }>
export type SemanticResolvedPin=LocalResolvedLedgerPin|GitHubResolvedPin
export function isLedgerPin(pin:SemanticResolvedPin):pin is LocalResolvedLedgerPin{return pin.key.kind==="ledger"}
export function semanticPin(value:unknown,storeID:string):SemanticResolvedPin{
  if(mapping(value)&&mapping(value.key)&&value.key.kind==="ledger")return localPin(value,storeID)
  return validateGitHubPin(value)??unavailable()
}
export type RetainedOwnerAuthority = {
  /** Current exact owner admission through the same invocation budget, never a grant from a retained pin. */
  assertExternal?(pin:GitHubResolvedPin):Promise<void>
  assertRoute(): void | Promise<void>
  assertMetadata(pin: LocalResolvedLedgerPin): void | Promise<void>
  // The owner establishes completeness and eligibility for this actual use,
  // including an empty dependency array; a stored qualification is not a grant.
  assertMaterial(pin: LocalResolvedLedgerPin, required: readonly SemanticResolvedPin[]): void | Promise<void>
  assertFinal(material: readonly SemanticResolvedPin[], contentSHA256: string): void | Promise<void>
  // Existing scoped original-resolution authority. For a historical legacy
  // record, actor/focus are its recorded membership context, NOT the caller
  // or a grant. The actual invoking recipient/use remains owner-bound.
  assertObservation?(actor:Actor,focus:Focus|undefined,id:string):void|Promise<void>
  // Current retention/use of a declared locator, never an exact external pin.
  assertArtifactReference?(locator:string):void|Promise<void>
}
const unavailable = (): never => { throw new SemanticReaderUnavailable() }
const mapping = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const exact = (v: unknown, keys: readonly string[]): v is Record<string, unknown> =>
  mapping(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const identifier = (v: unknown): string => {
  if (typeof v !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(v)) return unavailable()
  return v
}
export function localPin(value: unknown, storeID: string): LocalResolvedLedgerPin {
  if (!exact(value, ["key", "revision", "representation", "resolution"])
    || !exact(value.key, ["kind", "store_id", "session_id", "record_id"])
    || value.key.kind !== "ledger" || value.key.store_id !== storeID
    || value.representation !== "ledger-original" || typeof value.revision !== "string"
    || !/^[a-f0-9]{64}$/.test(value.revision)
    || !exact(value.resolution, ["kind"]) || value.resolution.kind !== "owner-key") return unavailable()
  return Object.freeze({ key: Object.freeze({ kind: "ledger" as const, store_id: storeID,
    session_id: identifier(value.key.session_id), record_id: identifier(value.key.record_id) }),
    revision: value.revision, representation: "ledger-original" as const, resolution: Object.freeze({ kind: "owner-key" as const }) })
}

// SQL sees only structural fields and exact dependency descriptors until the
// owner admits the complete closure. No statements, verdicts, labels or
// arbitrary extension data enter the metadata result. All paths are literals.
const jt = (path: string, type: string) => "json_type(data,'" + path + "') IS '" + type + "'"
const keys = (path: string, allowed: readonly string[], complete = true) => {
  const table = "json_each(data,'" + path + "')"
  return "(" + jt(path, "object") + " AND (SELECT COUNT(*) FROM " + table + ")=(SELECT COUNT(DISTINCT key) FROM " + table + ")"
    + (complete ? " AND (SELECT COUNT(*) FROM " + table + ")=" + allowed.length : "")
    + " AND NOT EXISTS (SELECT 1 FROM " + table + " WHERE key NOT IN (" + allowed.map(k => "'" + k + "'").join(",") + ")))"
}
const empty = (path: string) => "(" + jt(path, "array") + " AND json_array_length(data,'" + path + "')=0)"
const normal = "$.data.semantic_v1", meaning = normal + ".statement", scope = meaning + ".scope", basis = meaning + ".dependencies"
const dataFields = ["statement", "evidence_ids", "artifact_refs", "verification"]
const rootIdentity = [keys("$", ["id", "session_id", "agent", "kind", "created_at", "action_id", "node_id", "fingerprint", "data"], false),
  jt("$.id", "text"), jt("$.session_id", "text"), jt("$.kind", "text"), jt("$.agent", "text"), jt("$.created_at", "text"),
  "json_extract(data,'$.id')=id", "json_extract(data,'$.session_id')=session_id", "json_extract(data,'$.kind')=kind",
  "json_extract(data,'$.action_id') IS action_id"].join(" AND ")
const rootHeader=[rootIdentity,jt("$.data.statement","text"),jt("$.data.verification","text"),empty("$.data.evidence_ids"),empty("$.data.artifact_refs")].join(" AND ")
const stringArray=(path:string,count:number,max:number)=>
  "("+jt(path,"array")+" AND json_array_length(data,'"+path+"')<="+count+
  " AND NOT EXISTS(SELECT 1 FROM json_each(data,'"+path+"') WHERE type!='text' OR length(value)>"+max+"))"
const rootShape=rootHeader+" AND kind IN ('claim','result','concern')"
const ordinaryShape=[rootIdentity,jt("$.data.statement","text"),jt("$.data.verification","text"),
  stringArray("$.data.evidence_ids",100,120),stringArray("$.data.artifact_refs",50,2000),"kind IN ('claim','result','concern','assessment','qa')",
  "((kind NOT IN ('assessment','qa') AND json_type(data,'$.data.verdict') IS NULL) OR json_extract(data,'$.data.verdict') IN ('pass','fail','inconclusive'))"
].join(" AND ")
const legacyShape=[ordinaryShape,keys("$.data",[...dataFields,"verdict","plan_revision"],false),
  "(json_type(data,'$.data.plan_revision') IS NULL OR (json_type(data,'$.data.plan_revision')='integer' AND json_extract(data,'$.data.plan_revision') BETWEEN 1 AND 9007199254740991))",
  "NOT ("+requiredSemanticSQL("data")+")"].join(" AND ")
const richShape=[ordinaryShape,keys("$.data",[...dataFields,"semantic_v1","verdict"],false),
  jt(normal,"object"),jt(normal+".version","integer"),"json_extract(data,'"+normal+".version')=1"
].join(" AND ")
const normalizedShape = [keys("$.data", [...dataFields, "semantic_v1"]), keys(normal, ["version", "statement", "additional"]),
  jt(normal + ".version", "integer"), "json_extract(data,'" + normal + ".version')=1", empty(normal + ".additional"),
  keys(meaning, ["scope", "evidence", "relations", "limitations", "open_questions", "next_discriminating_check", "checks", "authority", "applicability", "dependencies"]),
  keys(scope, ["subjects", "conditions", "proposition"]), empty(scope + ".subjects"), jt(scope + ".conditions", "null"), jt(scope + ".proposition", "null"),
  ...["evidence", "relations", "limitations", "open_questions", "checks", "applicability"].map(k => empty(meaning + "." + k)),
  jt(meaning + ".next_discriminating_check", "null"), jt(meaning + ".authority", "null"), keys(basis, ["required", "qualification"]),
  "json_extract(data,'" + basis + ".qualification')='identified'", jt(basis + ".required", "array"),
  "json_array_length(data,'" + basis + ".required')<=100",
  "NOT EXISTS(SELECT 1 FROM json_each(data,'"+basis+".required') WHERE json_extract(value,'$.kind') IS NOT 'source')"].join(" AND ")
const profileSQL = "CASE WHEN json_valid(data) THEN CASE WHEN " + legacyShape + " THEN 'legacy'"
  + " WHEN " + rootShape + " AND " + normalizedShape + " THEN 'v1-base'"
  + " WHEN " + richShape + " THEN 'v1-rich'"
  + " WHEN " + rootIdentity + " AND kind='observation' AND "+jt("$.data","object")+" AND NOT ("+requiredSemanticSQL("data")+") THEN 'observation' END END"
// Defer the cyclic semantic-meaning import until a descriptor is queried.
const metadataSQL = () => "WITH selected AS MATERIALIZED (SELECT data," + profileSQL
  + " AS profile,session_id,action_id FROM ledger WHERE id=? AND session_id=? AND typeof(data)='text' AND octet_length(data)<=393216 AND length(data)<=131072), "
  + "descriptor AS MATERIALIZED (SELECT data,profile,CASE WHEN profile='v1-base' THEN json_extract(data,'" + basis + ".required') WHEN profile='legacy' THEN json_object('session_id',session_id,'action_id',action_id,'agent',json_extract(data,'$.agent'),'node_id',json_extract(data,'$.node_id'),'evidence_ids',json_extract(data,'$.data.evidence_ids')) WHEN profile='v1-rich' THEN json_object('nodes',json("+richDescriptorSQL+"),'session_id',session_id,'action_id',action_id,'evidence_ids',json_extract(data,'$.data.evidence_ids')) WHEN profile='observation' THEN json_object('session_id',session_id,'action_id',action_id) END AS dependencies FROM selected) "
type Descriptor = { profile: "legacy" | "v1-base" | "v1-rich" | "observation"; dependencies: string }
function descriptor(db: SQL, key:LedgerKey): Descriptor {
  const row = db.prepare(metadataSQL() + "SELECT profile,dependencies FROM descriptor").get(key.record_id, key.session_id) as Descriptor | undefined
  if (!row || (row.profile !== "legacy" && row.profile !== "v1-base" && row.profile !== "v1-rich" && row.profile !== "observation") || typeof row.dependencies !== "string"
    || row.dependencies.length > (row.profile==="v1-rich"?4194304:PROCESSING_LIMITS.recordChars)) return unavailable()
  if(row.profile==="legacy"||row.profile==="observation")requireLegacyLedger(db,"id=?",[key.record_id])
  return row
}
function richMeta(meta:Descriptor){
  let value:unknown
  try{value=JSON.parse(meta.dependencies)}catch{return unavailable()}
  if(!exact(value,["nodes","session_id","action_id","evidence_ids"])||!Array.isArray(value.nodes)
    ||!Array.isArray(value.evidence_ids)||value.evidence_ids.length>100)return unavailable()
  return {nodes:JSON.stringify(value.nodes),session:identifier(value.session_id),
    action:value.action_id===null?null:identifier(value.action_id),ids:value.evidence_ids.map(identifier)}
}
function legacyMeta(meta:Descriptor){
  let value:unknown
  try{value=JSON.parse(meta.dependencies)}catch{return unavailable()}
  if(!exact(value,["session_id","action_id","agent","node_id","evidence_ids"])||
    !Array.isArray(value.evidence_ids)||value.evidence_ids.length>100||typeof value.agent!=="string"||!value.agent)return unavailable()
  const session=identifier(value.session_id),action=value.action_id===null?null:identifier(value.action_id)
  const node=value.node_id===null?null:identifier(value.node_id)
  if(node!==null&&action===null)return unavailable()
  const actor:Actor={session_id:session,agent:value.agent}
  const focus:Focus|undefined=action===null?undefined:{action_id:action,...(node===null?{}:{node_id:node})}
  return {session,action,actor,focus,ids:value.evidence_ids.map(identifier)}
}
function observationMeta(meta:Descriptor){
  let value:unknown
  try{value=JSON.parse(meta.dependencies)}catch{return unavailable()}
  if(!exact(value,["session_id","action_id"]))return unavailable()
  return {session:identifier(value.session_id),action:value.action_id===null?null:identifier(value.action_id)}
}
function checkObservationTargets(meta:Descriptor,staged:ReadonlyMap<string,{pin:LocalResolvedLedgerPin;meta:Descriptor}>){
  if(meta.profile!=="v1-rich"&&meta.profile!=="legacy")return
  const scope=meta.profile==="legacy"?legacyMeta(meta):richMeta(meta)
  for(const id of scope.ids){
    const target=[...staged.values()].find(t=>t.pin.key.record_id===id)
    if(!target||target.meta.profile!=="observation")return unavailable()
    const observed=observationMeta(target.meta)
    if(scope.action===null?(observed.action!==null||observed.session!==scope.session):observed.action!==scope.action)return unavailable()
  }
}
// Only explicitly stored pins. Legacy evidence IDs are separately resolved
// and admitted by stage(), and checked against the admitted exact originals
// again under the write transaction. An empty pin list is not independence.
function dependencies(meta: Descriptor, storeID: string): readonly SemanticResolvedPin[] {
  if(meta.profile==="legacy"){legacyMeta(meta);return []}
  if(meta.profile==="observation"){observationMeta(meta);return []}
  if(meta.profile==="v1-rich")return parseRichDescriptor(richMeta(meta).nodes,storeID).roots
  let value: unknown
  try { value = JSON.parse(meta.dependencies) } catch { return unavailable() }
  if (!Array.isArray(value) || value.length > 100 || canonical(value, new ProcessingBudget(PROCESSING_LIMITS.recordChars)) !== meta.dependencies) return unavailable()
  const pins = value.map((entry: unknown) => {
    if (!exact(entry, ["kind", "pin"]) || entry.kind !== "source") return unavailable()
    return semanticPin(entry.pin, storeID)
  })
  if (new Set(pins.map(pin => canonical(pin))).size !== pins.length) return unavailable()
  return Object.freeze(pins)
}
function descriptorClaims(meta:Descriptor,storeID:string):readonly LocalClaimKey[]{
  return meta.profile==="v1-rich"?parseRichDescriptor(richMeta(meta).nodes,storeID).claims:[]
}
function descriptorSlots(meta:Descriptor,storeID:string):number{
  return meta.profile==="observation"?0:meta.profile==="v1-rich"?parseRichDescriptor(richMeta(meta).nodes,storeID).slots:1
}
function checkClaimTarget(claim:LocalClaimKey,storeID:string,staged:ReadonlyMap<string,{pin:LocalResolvedLedgerPin;meta:Descriptor}>):void{
  const pin=claimPin(claim,storeID), target=staged.get(canonical(pin.key))
  if(!target||target.pin.revision!==pin.revision||claim.slot>=descriptorSlots(target.meta,storeID))return unavailable()
}
function originalBytes(db:SQL,key:LedgerKey,meta:Descriptor):string{
  // Revalidate the structural descriptor in the SAME SQLite statement as body
  // retrieval. A new dependency introduced after admission must not be hydrated.
  if(meta.profile==="legacy"||meta.profile==="observation")requireLegacyLedger(db,"id=?",[key.record_id])
  const row = db.prepare(metadataSQL() + "SELECT CASE WHEN profile=? AND dependencies=? THEN data END AS data FROM descriptor")
    .get(key.record_id, key.session_id, meta.profile, meta.dependencies) as { data: string | null } | undefined
  if (!row || typeof row.data !== "string") return unavailable()
  return row.data
}
function decodeOriginal(bytes:string,pin:LocalResolvedLedgerPin,meta:Descriptor):LedgerRecord{
  let record: LedgerRecord
  try { record = JSON.parse(bytes) as LedgerRecord } catch { return unavailable() }
  if (canonical(record, new ProcessingBudget(PROCESSING_LIMITS.recordChars)) !== bytes || digest(record) !== pin.revision
    || record.id !== pin.key.record_id || record.session_id !== pin.key.session_id
    || typeof record.agent !== "string" || !record.agent || typeof record.created_at !== "string" || !record.created_at) return unavailable()
  if(meta.profile==="observation"){
    if(record.kind!=="observation"||hasRequiredSemantic(record.data))return unavailable()
    return record
  }
  if(typeof record.data.statement !== "string" || !record.data.statement.trim()
    || record.data.verification !== "agent-reported; not independently validated by Loom") return unavailable()
  if(meta.profile==="legacy"){
    const basis=legacyMeta(meta)
    if(record.data.statement.length>16000||canonical(record.data.evidence_ids)!==canonical(basis.ids)||
      !Array.isArray(record.data.artifact_refs)||record.data.artifact_refs.length>50||
      record.data.artifact_refs.some(locator=>typeof locator!=="string"||locator.length>2000))return unavailable()
  }
  if(meta.profile==="v1-rich"){
    const checked=inspectLocalMeaning(record.data.semantic_v1,pin.key.store_id,{session_id:record.session_id,agent:record.agent})
    if(canonical(checked.roots)!==canonical(dependencies(meta,pin.key.store_id))||
      canonical(checked.claims)!==canonical(descriptorClaims(meta,pin.key.store_id)))return unavailable()
  }
  return record
}
function original(db:SQL,pin:LocalResolvedLedgerPin,meta:Descriptor,work?:SemanticReadBudget):LedgerRecord{
  work?.check()
  const bytes=originalBytes(db,pin.key,meta)
  work?.preflightHydration(Buffer.byteLength(bytes,"utf8"))
  return decodeOriginal(bytes,pin,meta)
}

/** A legacy evidence ID is not an exact pin. The existing observation owner
 * authorization must precede this bounded scoped original resolution. Only
 * ordinary observations in the recorded Action/Session qualify. No legacy
 * parent body is read here, and no external source is resolved. */
function resolveLegacyObservation(db:SQL,storeID:string,scope:ReturnType<typeof legacyMeta>,id:string,work?:SemanticReadBudget):LocalResolvedLedgerPin{
  work?.preflight(1,0)
  return withOwnerSnapshots([db],()=>{
    const row=db.prepare("SELECT session_id FROM ledger WHERE id=? AND kind='observation' AND "+
      (scope.action===null?"action_id IS NULL AND session_id=?":"action_id=?"))
      .get(id,scope.action??scope.session) as {session_id:unknown}|undefined
    if(!row)return unavailable()
    const key:LedgerKey={kind:"ledger",store_id:storeID,session_id:identifier(row.session_id),record_id:id}
    const meta=descriptor(db,key)
    if(meta.profile!=="observation")return unavailable()
    const bytes=originalBytes(db,key,meta)
    work?.preflightHydration(Buffer.byteLength(bytes,"utf8"))
    const pin=localPin({key,revision:createHash("sha256").update(bytes,"utf8").digest("hex"),
      representation:"ledger-original",resolution:{kind:"owner-key"}},storeID)
    decodeOriginal(bytes,pin,meta)
    return pin
  })
}

/** The writer must not commit a whole-base record that exceeds the same
 * exact projection boundary as its admitted reader. No disclosure here. */
export function localBaseContent(root:LocalResolvedLedgerPin,selected:LedgerRecord):string {
  const content = canonical({ claim: { record: root.key, revision: root.revision, slot: 0 }, statement: selected.data.statement,
    actor: { session_id: selected.session_id, agent: selected.agent }, qualification: "agent-reported; not independently validated by Loom" })
  if (Buffer.byteLength(content, "utf8") > 32768) return unavailable()
  return content
}

/** One independently requested exact whole-base projection. The returned bytes
 * are internal composition evidence, not a registered semantic history response.
 * No partial result on denial, unsupported shape, revocation or cancellation.
 * Separate exact calls are independent, not a fallback after failed group admission. */
export function readAdmittedLocalBase(db:SQL,storeID:string,requested:unknown,authority:RetainedOwnerAuthority,signal:AbortSignal){
  return readLocalMaterial(db,storeID,requested,authority,signal,false)
}
export function readAdmittedLocalOriginal(db:SQL,storeID:string,requested:unknown,authority:RetainedOwnerAuthority,signal:AbortSignal,work?:SemanticReadBudget){
  return readLocalMaterial(db,storeID,requested,authority,signal,true,work)
}
async function readLocalMaterial(db: SQL, storeID: string, requested: unknown,
  authority: RetainedOwnerAuthority, signal: AbortSignal,exactOriginal:boolean,work?:SemanticReadBudget): Promise<string> {
  signal.throwIfAborted()
  const root = localPin(requested, storeID)
  const staged = new Map<string, { pin: LocalResolvedLedgerPin; meta: Descriptor }>(), pending = new Set<string>()
  const external=new Map<string,GitHubResolvedPin>()
  let calls = 0
  const boundary = async (run: () => void | Promise<void>) => {
    signal.throwIfAborted()
    // All owner stages (including legacy resolution/locator checks and route)
    // use the same allowance, with the final call reserved.
    if (++calls > 23) return unavailable()
    await run()
    signal.throwIfAborted()
  }
  await boundary(()=>authority.assertRoute())
  const stage = async (pin: LocalResolvedLedgerPin): Promise<void> => {
    const key = canonical(pin.key), prior = staged.get(key)
    if (prior) { if (prior.pin.revision !== pin.revision) return unavailable(); return }
    if (pending.has(key) || staged.size + pending.size + external.size >= 10) return unavailable()
    pending.add(key)
    await boundary(() => authority.assertMetadata(pin))
    work?.preflight(1,0)
    const meta=withOwnerSnapshots([db],()=>{
      const actual=db.prepare("SELECT store_id FROM review_store_identity WHERE singleton=1").get() as {store_id:string}|undefined
      if(actual?.store_id!==storeID)return unavailable()
      return descriptor(db,pin.key)
    })
    const required=[...dependencies(meta,storeID)]
    if(meta.profile==="legacy"){
      const scope=legacyMeta(meta)
      for(const id of new Set(scope.ids)){
        if(!authority.assertObservation)return unavailable()
        await boundary(()=>authority.assertObservation!(scope.actor,scope.focus,id))
        const prior=[...staged.values()].find(unit=>unit.pin.key.record_id===id)
        if(prior){
          if(prior.meta.profile!=="observation")return unavailable()
          required.push(prior.pin)
        }else{
          if(staged.size+pending.size+external.size>=10)return unavailable()
          const resolved=resolveLegacyObservation(db,storeID,scope,id,work)
          await stage(resolved)
          required.push(resolved)
        }
      }
    }
    work?.preflight(0,required.length)
    for(const dep of required)if(isLedgerPin(dep))await stage(dep)
    const claims=descriptorClaims(meta,storeID)
    work?.preflight(0,claims.length)
    for(const claim of claims)checkClaimTarget(claim,storeID,staged)
    checkObservationTargets(meta,staged)
    await boundary(() => authority.assertMaterial(pin, required))
    // Do not turn a refused containing unit's private external locator into
    // a native request. Local closure and current material authority first.
    for(const dep of required)if(!isLedgerPin(dep)){
      const key=canonical(dep.key),prior=external.get(key)
      if(prior){if(canonical(prior)!==canonical(dep))return unavailable();continue}
      if(!authority.assertExternal||staged.size+pending.size+external.size>=10)return unavailable()
      await authority.assertExternal(dep);signal.throwIfAborted();external.set(key,dep)
    }
    pending.delete(key); staged.set(key, { pin, meta })
  }
  await stage(root)
  if(!exactOriginal&&staged.get(canonical(root.key))?.meta.profile==="observation")return unavailable()
  await boundary(()=>authority.assertRoute())
  // All admitted original bodies are checked in one coherent synchronous
  // snapshot. Legacy unpinned observation IDs have already been resolved
  // under their explicit owner grant; the parent's complete basis is admitted.
  const hydrate=()=>withOwnerSnapshots([db],()=>{
    let selected:LedgerRecord|undefined,hydrated=0
    const locators=new Set<string>()
    for(const {pin,meta} of staged.values()){
      const record=original(db,pin,meta,work)
      hydrated+=Buffer.byteLength(canonical(record),"utf8")
      if(hydrated>4194304)return unavailable()
      if(meta.profile==="legacy"){
        const refs=record.data.artifact_refs
        if(!Array.isArray(refs))return unavailable()
        for(const locator of refs){if(typeof locator!=="string")return unavailable();locators.add(locator)}
      }
      if(canonical(pin.key)===canonical(root.key))selected=record
    }
    if(!selected)return unavailable()
    return {selected,locators}
  })
  let {selected,locators}=hydrate()
  // The legacy original's locator text is acquired only after whole-unit
  // material admission; separately authorize its actual retention/use before
  // final release. A locator is not an exact external source or permission.
  for(const locator of locators){
    if(!authority.assertArtifactReference)return unavailable()
    await boundary(()=>authority.assertArtifactReference!(locator))
  }
  // No transaction spans an await. Recheck all exact bytes and scope/ID
  // descriptors after locator authorization, not just the selected parent.
  if(locators.size)({selected}=hydrate())
  const content = exactOriginal?canonical(selected,new ProcessingBudget(PROCESSING_LIMITS.recordChars)):localBaseContent(root,selected)
  const material = Object.freeze([...staged.values()].map(unit => unit.pin as SemanticResolvedPin).concat([...external.values()]))
  const sha256 = createHash("sha256").update(content, "utf8").digest("hex")
  signal.throwIfAborted()
  await authority.assertFinal(material, sha256)
  signal.throwIfAborted()
  return content
}


/** Revalidate the complete already-admitted exact local closure under the
 * producer's existing synchronous Store transaction. No external I/O or new
 * authorization; a new/changed/unadmitted dependency is a failed write. */
export function recheckLocalBaseMaterial(db: SQL, storeID: string, material:readonly SemanticResolvedPin[],claims:readonly LocalClaimKey[]=[],work?:SemanticReadBudget):void {
  if(material.length>9)return unavailable()
  const actual=db.prepare("SELECT store_id FROM review_store_identity WHERE singleton=1").get() as {store_id:string}|undefined
  if(actual?.store_id!==storeID)return unavailable()
  const expected=new Map<string,SemanticResolvedPin>()
  for(const value of material){
    const pin=semanticPin(value,storeID), key=canonical(pin.key)
    if(expected.has(key))return unavailable()
    expected.set(key,pin)
  }
  const staged=[...expected.values()].filter(isLedgerPin).map(pin=>{
    work?.preflight(1,0)
    const meta=descriptor(db,pin.key),required=dependencies(meta,storeID)
    work?.preflight(0,required.length)
    for(const dep of required){
      const existing=expected.get(canonical(dep.key))
      if(!existing||canonical(existing)!==canonical(dep))return unavailable()
    }
    return {pin,meta}
  })
  const byKey=new Map(staged.map(unit=>[canonical(unit.pin.key),unit]))
  for(const unit of staged)checkObservationTargets(unit.meta,byKey)
  const allClaims=[...claims,...staged.flatMap(unit=>descriptorClaims(unit.meta,storeID))]
  work?.preflight(0,allClaims.length)
  for(const claim of allClaims)checkClaimTarget(claim,storeID,byKey)
  let bytes=0
  for(const {pin,meta} of staged){
    const record=original(db,pin,meta,work)
    bytes+=Buffer.byteLength(canonical(record),"utf8")
    if(bytes>4194304)return unavailable()
  }
}


/** A source owner must independently establish complete actual material and
 * intended-use eligibility for this metadata unit. No positive production
 * implementation is supplied. These callbacks are non-interactive owner
 * checks, not native assertions or a new permission mechanism. An empty
 * dependency list or stored qualification does not establish independence. */
export type LocalCandidateAuthority = {
  /** Private exact external owner admission; the adapter owns all native calls. */
  assertExternal?(pin:GitHubResolvedPin):Promise<void>
  /** Indivisible replay only: called with the actual eligible local closure
   * after every containing unit and locator has qualified. */
  assertExternalGroup?(pins:readonly GitHubResolvedPin[]):Promise<void>
  assertBasis(key:LedgerKey, required:readonly SemanticResolvedPin[]):void|Promise<void>
  /** Same scoped observation owner contract as the retained exact reader. */
  assertObservation?(actor:Actor,focus:Focus|undefined,id:string):void|Promise<void>
  /** Authority to use a retained locator, NOT authority to fetch an external original. */
  assertArtifactReference?(locator:string):void|Promise<void>
  assertQualifiedLocator?(locator:string):void|Promise<void>
}
type CandidateLocator=Readonly<{kind:"artifact"|"qualified";locator:string}>
type CandidateMetadata = Readonly<{key:LedgerKey;meta:Descriptor;required:readonly SemanticResolvedPin[];
  revision:string|null;locators:readonly CandidateLocator[];visits:number}>
const candidateKinds="('claim','result','concern','assessment','qa')"
function candidateIdentity(db:SQL,storeID:string){
  const row=db.prepare("SELECT store_id FROM review_store_identity WHERE singleton=1").get() as {store_id:string}|undefined
  if(row?.store_id!==storeID)return unavailable()
}
function candidateMetadata(db:SQL,key:LedgerKey,through:number):Descriptor{
  // Membership and owner boundary before descriptor extraction. No new row
  // outside the admitted append boundary can substitute for an old unit.
  if(!db.prepare("SELECT 1 FROM ledger WHERE id=? AND session_id=? AND seq<=?")
    .get(key.record_id,key.session_id,through))return unavailable()
  return Object.freeze(descriptor(db,key))
}
function candidateLocators(db:SQL,key:LedgerKey,meta:Descriptor,through:number):readonly CandidateLocator[]{
  if(meta.profile==="observation"||meta.profile==="v1-base")return []
  // Called only after the required owner/dependency closure is admitted.
  // Return only actual locator identities, not statements or arbitrary values.
  // The validated closed descriptor grammar precedes this projection.
  const rows=db.prepare("WITH selected AS MATERIALIZED (SELECT data FROM ledger WHERE id=? AND session_id=? AND seq<=? "+
    "AND typeof(data)='text' AND octet_length(data)<=393216), "+
    "locators AS (SELECT 'artifact' AS kind, value AS locator FROM selected,json_each(data,'$.data.artifact_refs') "+
    "UNION ALL SELECT 'qualified',json_extract(CASE WHEN node.type='object' THEN node.value ELSE '{}' END,'$.locator') "+
    "FROM selected,json_tree(data,'$.data.semantic_v1') AS node "+
    "WHERE node.type='object' AND json_extract(CASE WHEN node.type='object' THEN node.value ELSE '{}' END,'$.state')='qualified') "+
    "SELECT kind,locator FROM locators ORDER BY kind,locator LIMIT 2001")
    .all(key.record_id,key.session_id,through) as {kind:unknown;locator:unknown}[]
  if(rows.length>2000)return unavailable()
  return Object.freeze(rows.map(row=>{
    if((row.kind!=="artifact"&&row.kind!=="qualified")||typeof row.locator!=="string"||
      row.locator.length>(row.kind==="artifact"?2000:PROCESSING_LIMITS.recordChars))return unavailable()
    return Object.freeze({kind:row.kind,locator:row.locator})
  }))
}
function candidatePin(key:LedgerKey,revision:string):LocalResolvedLedgerPin{
  return localPin({key,revision,representation:"ledger-original",resolution:{kind:"owner-key"}},key.store_id)
}
function candidateSize(db:SQL,key:LedgerKey,through:number){
  const row=db.prepare("SELECT octet_length(data) AS bytes FROM ledger WHERE id=? AND session_id=? AND seq<=?")
    .get(key.record_id,key.session_id,through) as {bytes:number}|undefined
  if(!row||!Number.isSafeInteger(row.bytes)||row.bytes<1||row.bytes>393216)return unavailable()
  return row.bytes
}
function candidateBytes(db:SQL,unit:CandidateMetadata,through:number,budget:SemanticReadBudget,mode:"preflight"|"significant"|"dependencies"|"revalidate"="significant"){
  const current=candidateMetadata(db,unit.key,through)
  if(current.profile!==unit.meta.profile||current.dependencies!==unit.meta.dependencies||
    canonical(candidateLocators(db,unit.key,current,through))!==canonical(unit.locators))return unavailable()
  const size=candidateSize(db,unit.key,through)
  if(mode==="preflight")budget.preflightHydration(size)
  else if(mode==="revalidate")budget.revalidation(size,unit.visits)
  else budget.candidate(mode,1,size,unit.visits)
  const bytes=originalBytes(db,unit.key,unit.meta)
  if(Buffer.byteLength(bytes,"utf8")!==size)return unavailable()
  const pin=candidatePin(unit.key,createHash("sha256").update(bytes,"utf8").digest("hex"))
  if(unit.revision!==null&&unit.revision!==pin.revision)return unavailable()
  return {pin,record:decodeOriginal(bytes,pin,unit.meta)}
}
/** A legacy evidence ID may identify an observation only within the recorded
 * Action or unscoped Session. Even this identity query applies the positively
 * admitted Session filter; a foreign/denied row is never resolved. */
function candidateObservationKey(db:SQL,storeID:string,through:number,allowed:readonly string[]|undefined,
  scope:ReturnType<typeof legacyMeta>,id:string):LedgerKey{
  // Exact reads resolve only the scoped observation identity after the
  // observation-owner check; native exact checks precede its descriptor/body.
  if(allowed!==undefined&&!allowed.length)return unavailable()
  const filter=allowed===undefined?"":"AND session_id IN ("+allowed.map(()=>"?").join(",")+") "
  const row=db.prepare("SELECT session_id FROM ledger WHERE id=? AND kind='observation' AND seq<=? "+
    filter+"AND "+(scope.action===null?"action_id IS NULL AND session_id=?":"action_id=?"))
    .get(id,through,...(allowed??[]),scope.action??scope.session) as {session_id:unknown}|undefined
  if(!row)return unavailable()
  return Object.freeze({kind:"ledger",store_id:storeID,session_id:identifier(row.session_id),record_id:id})
}
function checkCandidateObservations(meta:Descriptor,units:ReadonlyMap<string,CandidateMetadata>){
  if(meta.profile!=="legacy"&&meta.profile!=="v1-rich")return
  const scope=meta.profile==="legacy"?legacyMeta(meta):richMeta(meta)
  for(const id of scope.ids){
    const target=[...units.values()].find(unit=>unit.key.record_id===id)
    if(!target||target.meta.profile!=="observation"||target.revision===null)return unavailable()
    const observed=observationMeta(target.meta)
    if(scope.action===null?(observed.action!==null||observed.session!==scope.session):observed.action!==scope.action)
      return unavailable()
  }
}
/** Internal coherent metadata preflight over already admitted Sessions.
 * Every complete whole-record unit uses the existing exact reader's shape,
 * original and dependency validators. Legacy observation pin acquisition is
 * separately owner-authorized and charged before admitting the parent.
 * No matching/hydration of a parent until all required material qualifies. */
/** Internal exact originals already hydrated under the admitted owner plan.
 * The descriptor's slot count is not inferred from projector input. Retaining
 * supporting originals here neither ranks them nor offers navigation. */
export type LocalReadOriginal=Readonly<{pin:LocalResolvedLedgerPin;record:LedgerRecord;claimSlots:number;required?:readonly SemanticResolvedPin[]}>
export type ExactLocalCandidate=Readonly<{
  root:LocalResolvedLedgerPin
  expected?:readonly SemanticResolvedPin[]
  admit(key:LocalResolvedLedgerPin["key"]):Promise<void>
}>
export async function stageLocalLedgerCandidates(db:SQL,storeID:string,through:number,sessions:readonly string[],
  budget:SemanticReadBudget,authority:LocalCandidateAuthority,exact?:ExactLocalCandidate){
  budget.check()
  if(!Number.isSafeInteger(through)||through<0||!authority||typeof authority.assertBasis!=="function")return unavailable()
  const allowed=new Set(sessions.map(identifier)),allowedIDs=[...allowed].sort()
  const roots:LedgerKey[]=[]
  const exactRoot=exact?localPin(exact.root,storeID):undefined
  const expected=exact?.expected?new Map(exact.expected.map(value=>{const pin=semanticPin(value,storeID);return [canonical(pin.key),pin] as const})):undefined
  if(expected&&(expected.size!==exact!.expected!.length||!exactRoot||canonical(expected.get(canonical(exactRoot.key)))!==canonical(exactRoot)))return unavailable()
  if(exactRoot){budget.preflight(1,0);roots.push(exactRoot.key)}
  for(const session of exactRoot?[]:allowedIDs){
    budget.check()
    const rows=withOwnerSnapshots([db],()=>{
      candidateIdentity(db,storeID)
      return db.prepare("SELECT id FROM ledger WHERE session_id=? AND seq<=? AND kind IN "+candidateKinds+
        " ORDER BY id LIMIT ?").all(session,through,budget.remainingPreflight()+1) as {id:unknown}[]
    })
    budget.preflight(rows.length,0)
    for(const row of rows)roots.push(Object.freeze({kind:"ledger",store_id:storeID,session_id:session,record_id:identifier(row.id)}))
  }
  async function authorizeLocator(ref:CandidateLocator){
    budget.check()
    if(ref.kind==="artifact"){
      if(!authority.assertArtifactReference)return unavailable()
      await authority.assertArtifactReference(ref.locator)
    }else{
      if(!authority.assertQualifiedLocator)return unavailable()
      await authority.assertQualifiedLocator(ref.locator)
    }
    budget.check()
  }
  const candidates:{root:LedgerKey;units:readonly CandidateMetadata[];external:readonly GitHubResolvedPin[]}[]=[]
  for(const root of roots){
    const staged=new Map<string,CandidateMetadata>(),pending=new Set<string>(),external=new Map<string,GitHubResolvedPin>()
    async function stage(key:LedgerKey,revision:string|null,isRoot=false):Promise<boolean>{
      budget.check()
      if(!exact&&!allowed.has(key.session_id))return false
      const id=canonical(key),previous=staged.get(id)
      if(expected){
        const prior=expected.get(id)
        if(!prior||(revision!==null&&prior.revision!==revision))return false
        revision=prior.revision
      }
      if(previous)return revision===null||previous.revision===revision
      if(pending.has(id)||staged.size+pending.size+external.size>=10)return false
      if(!isRoot)budget.preflight(1,0)
      pending.add(id)
      try{
        if(exact){await exact.admit(key);budget.check();allowed.add(key.session_id)}
        const meta=withOwnerSnapshots([db],()=>{candidateIdentity(db,storeID);return candidateMetadata(db,key,through)})
        if(isRoot&&meta.profile==="observation"&&!exact)return false
        const required=[...dependencies(meta,storeID)]
        for(const dep of required){
          budget.preflight(0,1)
          if(isLedgerPin(dep)&&!await stage(dep.key,dep.revision))return false
        }
        if(meta.profile==="legacy"){
          const scope=legacyMeta(meta)
          for(const evidence of new Set(scope.ids)){
            budget.preflight(0,1)
            if(!authority.assertObservation)return false
            await authority.assertObservation(scope.actor,scope.focus,evidence);budget.check()
            const expectedObservation=expected?[...expected.values()].filter(isLedgerPin).find(pin=>pin.key.record_id===evidence):undefined
            if(expected&&!expectedObservation)return false
            const observed=withOwnerSnapshots([db],()=>candidateObservationKey(db,storeID,through,
              expectedObservation?[expectedObservation.key.session_id]:exact?undefined:allowedIDs,scope,evidence))
            if(!await stage(observed,null))return false
            const keyID=canonical(observed),unit=staged.get(keyID)
            if(!unit||unit.meta.profile!=="observation")return false
            // Only this independently admitted scoped original is acquired
            // here; never read the parent's body to learn a dependency pin.
            const row=withOwnerSnapshots([db],()=>candidateBytes(db,unit,through,budget,"preflight"))
            staged.set(keyID,Object.freeze({...unit,revision:row.pin.revision}))
            required.push(row.pin)
          }
        }
        const claims=descriptorClaims(meta,storeID)
        const evidenceCount=meta.profile==="legacy"?legacyMeta(meta).ids.length:meta.profile==="v1-rich"?richMeta(meta).ids.length:0
        budget.preflight(0,evidenceCount+claims.length)
        checkCandidateObservations(meta,staged)
        for(const claim of claims){
          const pin=claimPin(claim,storeID),target=staged.get(canonical(pin.key))
          if(!target||target.revision!==pin.revision||claim.slot>=descriptorSlots(target.meta,storeID))return false
        }
        await authority.assertBasis(key,Object.freeze(required));budget.check()
        // Required local closure and the containing unit must qualify
        // before its external locator can enter any owner/native request.
        for(const dep of required)if(!isLedgerPin(dep)){
          const id=canonical(dep.key),previous=external.get(id)
          if(expected&&canonical(expected.get(id)??null)!==canonical(dep))return false
          if(previous){if(canonical(previous)!==canonical(dep))return false;continue}
          if((!authority.assertExternal&&!authority.assertExternalGroup)||staged.size+pending.size+external.size>=10)return false
          if(!authority.assertExternalGroup)await authority.assertExternal!(dep)
          budget.check();external.set(id,dep)
        }
        // The complete record basis qualifies before legacy locator
        // identities are extracted; no inferred exact legacy source.
        const locators=withOwnerSnapshots([db],()=>{
          const current=candidateMetadata(db,key,through)
          if(current.profile!==meta.profile||current.dependencies!==meta.dependencies)return unavailable()
          return candidateLocators(db,key,meta,through)
        })
        budget.preflight(0,locators.length)
        for(const locator of locators)await authorizeLocator(locator)
        pending.delete(id)
        staged.set(id,Object.freeze({key,meta,required:Object.freeze(required),revision,locators,visits:required.length+evidenceCount+claims.length+locators.length}))
        return true
      }catch(error){
        // Preserve terminal native errors and cancellation. A failed budget
        // must not turn a seemingly recoverable unit refusal into exclusion.
        budget.signal.throwIfAborted()
        if(error instanceof SemanticReaderUnavailable&&!(error instanceof SemanticReadInvalidated)){
          budget.check()
          return false
        }
        throw error
      }
    }
    if(await stage(root,exactRoot?.revision??null,true))candidates.push({root,units:Object.freeze([...staged.values()]),external:Object.freeze([...external.values()])})
    else if(exact)return unavailable()
  }
  if(authority.assertExternalGroup){
    const pins=Object.freeze([...new Map(candidates.flatMap(c=>c.external).map(p=>[canonical(p),p])).values()])
    await authority.assertExternalGroup(pins);budget.check()
  }
  // Origin reuse verifies the exact old closure under current authority
  // before any subsequent target lookup or fresh selection. This is
  // owner preflight, not relevance matching or a reusable receipt.
  let verifiedOrigin:LedgerRecord|undefined
  if(expected){
    const units=candidates[0]?.units??[]
    if(units.length+(candidates[0]?.external.length??0)!==expected.size)return unavailable()
    withOwnerSnapshots([db],()=>{
      candidateIdentity(db,storeID)
      for(const unit of units){
        const row=candidateBytes(db,unit,through,budget,"preflight")
        if(expected.get(canonical(row.pin.key))?.revision!==row.pin.revision)return unavailable()
        if(canonical(row.pin.key)===canonical(exactRoot!.key))verifiedOrigin=row.record
      }
    })
    if(!verifiedOrigin)return unavailable()
  }
  // Measure only admitted representations and repeated exact dependencies;
  // denied Session/record bodies and degree do not spend the admitted lanes.
  const cost=withOwnerSnapshots([db],()=>{
    candidateIdentity(db,storeID)
    const value={significantRows:0,dependencyRows:0,significantVisits:0,dependencyVisits:0,storedBytes:0}
    for(const candidate of candidates)for(const unit of candidate.units){
      budget.check()
      const root=canonical(unit.key)===canonical(candidate.root)
      if(root){value.significantRows++;value.significantVisits+=unit.visits}
      else{value.dependencyRows++;value.dependencyVisits+=unit.visits}
      value.storedBytes+=candidateSize(db,unit.key,through)
    }
    return Object.freeze(value)
  })
  let hydrated=false
  let material:readonly SemanticResolvedPin[]|undefined
  const hydrate=()=>{
    if(hydrated)return unavailable()
    hydrated=true
    return withOwnerSnapshots([db],()=>{
      candidateIdentity(db,storeID)
      const result:{pin:LocalResolvedLedgerPin;record:LedgerRecord;basis:readonly SemanticResolvedPin[]}[]=[]
      const originals=new Map<string,LocalReadOriginal>()
      for(const candidate of candidates){
        const closure:SemanticResolvedPin[]=[]
        let selected:{pin:LocalResolvedLedgerPin;record:LedgerRecord}|undefined
        for(const unit of candidate.units){
          const id=canonical(unit.key)
          const row=candidateBytes(db,unit,through,budget,id===canonical(candidate.root)?"significant":"dependencies")
          const prior=originals.get(id)
          if(prior&&prior.pin.revision!==row.pin.revision)return unavailable()
          if(!prior)originals.set(id,Object.freeze({...row,claimSlots:descriptorSlots(unit.meta,storeID),required:unit.required}))
          closure.push(row.pin)
          if(id===canonical(candidate.root))selected=row
        }
        if(!selected)return unavailable()
        result.push(Object.freeze({...selected,basis:Object.freeze([...closure,...candidate.external])}))
      }
      const retained=Object.freeze([...originals.values()])
      material=Object.freeze([...new Map<string,SemanticResolvedPin>([...retained.map(original=>original.pin),...candidates.flatMap(c=>c.external)].map(pin=>[canonical(pin.key),pin])).values()])
      return {candidates:Object.freeze(result),material,originals:retained}
    })
  }
  const revalidate=async()=>{
    if(!material)return unavailable()
    for(const candidate of candidates)for(const unit of candidate.units){
      budget.check()
      if(unit.meta.profile==="legacy"){
        const scope=legacyMeta(unit.meta)
        for(const id of new Set(scope.ids)){
          if(!authority.assertObservation)return unavailable()
          await authority.assertObservation(scope.actor,scope.focus,id);budget.check()
          const key=withOwnerSnapshots([db],()=>candidateObservationKey(db,storeID,through,exact?[...allowed].sort():allowedIDs,scope,id))
          if(!unit.required.some(pin=>canonical(pin.key)===canonical(key)))return unavailable()
        }
      }
      await authority.assertBasis(unit.key,unit.required);budget.check()
      for(const locator of unit.locators)await authorizeLocator(locator)
    }
    verifyCurrent()
  }
  const verifyCurrent=()=>{
    if(!material)return unavailable()
    const expected=new Map(material.map(pin=>[canonical(pin.key),pin]))
    withOwnerSnapshots([db],()=>{
      candidateIdentity(db,storeID)
      for(const candidate of candidates)for(const unit of candidate.units){
        const row=candidateBytes(db,unit,through,budget,"revalidate")
        if(expected.get(canonical(row.pin.key))?.revision!==row.pin.revision)return unavailable()
      }
    })
  }
  return {hydrate,revalidate,verifyCurrent,cost,verifiedOrigin,externalPins:Object.freeze([...new Map(candidates.flatMap(c=>c.external).map(p=>[canonical(p),p])).values()]),scannedSessions:Object.freeze([...allowed].sort())}
}
