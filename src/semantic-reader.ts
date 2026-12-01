import { createHash } from "node:crypto"
import { canonical, digest, ProcessingBudget, PROCESSING_LIMITS, type LedgerRecord } from "./model.js"
import type { SQL } from "./store.js"

/** Dormant reader boundary. No production host profile is qualified to release
 * required semantic material. Legacy readers cannot interpret even its base
 * fields as independent. A scope that depends on such a row is unavailable;
 * an exact independent legacy record retains its original read contract.
 * This is not a native permission, a per-source grant, or a rollback fence. */
export class SemanticReaderUnavailable extends Error {
  constructor() { super("Semantic material unavailable for this reader"); this.name = "SemanticReaderUnavailable" }
}

// A sparse conservative candidate index avoids repeatedly parsing clean legacy
// JSON. ASCII key names can be escaped via Unicode escapes. An escaped key,
// repeated literal data member or reserved prefix makes a row a candidate.
// False positives are classified strictly below. SQLite maintains this
// derived acceleration on INSERT/UPDATE/DELETE, including older writers.
export const semanticCandidateSQL = (column: string) =>
  `(instr(${column}, '"semantic_v')>0 OR instr(${column}, char(92)||'u')>0
    OR instr(substr(${column},instr(${column},'"data"')+6),'"data"')>0)`
// Ordinary prose and artifact values are not extension keys. On a raw
// suspect, discard only fixed nonsemantic value paths. Check duplicate
// enclosing data independently; never remove an unknown extension member.
// The strict json_each classifier still decides every remaining candidate.
export const semanticIndexPredicate = (column: string) => {
  const rest = `json_remove(${column},'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict')`
  return `CASE WHEN ${semanticCandidateSQL(column)} AND json_valid(${column}) THEN ${semanticCandidateSQL(rest)} ELSE 0 END`
}
export const SEMANTIC_INDEX = "ledger_semantic_candidates"
const semanticIndexes = [
  [SEMANTIC_INDEX, "id,session_id,action_id,seq"],
  ["ledger_semantic_action", "action_id,seq"],
  ["ledger_semantic_session", "session_id,seq"],
]
export const semanticIndexDDL = semanticIndexes.map(([name, keys]) =>
  `CREATE INDEX IF NOT EXISTS ${name} ON ledger(${keys}) WHERE ${semanticIndexPredicate("data")}`).join(";")

/** Rebuild only the three derived acceleration indexes, atomically with
 * existing initialization. An older predicate is not a compatible index. */
export function installSemanticIndexes(db: SQL): void {
  for (const [name, keys] of semanticIndexes) {
    const existing = db.prepare("SELECT sql FROM sqlite_schema WHERE type='index' AND name=?").get(name) as { sql: string } | undefined
    const expected = `CREATE INDEX ${name} ON ledger(${keys}) WHERE ${semanticIndexPredicate("data")}`
    if (existing && existing.sql !== expected) db.exec("DROP INDEX " + name)
  }
  db.exec(semanticIndexDDL)
}
export function hasCurrentSemanticIndex(db: SQL): boolean {
  const row = db.prepare("SELECT sql FROM sqlite_schema WHERE type='index' AND name=?").get(SEMANTIC_INDEX) as { sql: string } | undefined
  return !!row && row.sql === `CREATE INDEX ${SEMANTIC_INDEX} ON ledger(id,session_id,action_id,seq) WHERE ${semanticIndexPredicate("data")}`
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
export const requiredSemanticSQL = (column: "data" | "ledger.data" | "source") =>
  `CASE WHEN json_valid(${column}) THEN
    (SELECT count(*) FROM json_each(${column}) AS enclosing WHERE enclosing.key='data')>1
    OR EXISTS (
      SELECT 1 FROM json_each(${column}) AS enclosing
      JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member
      WHERE enclosing.key='data' AND member.key GLOB 'semantic_v[0-9]*'
    ) ELSE 0 END`

/** Bound complete suspected membership, then inspect those descriptors.
 * The limit is a refusal threshold, never successful truncated classification.
 * Only owner-authored SQL predicates and bound values enter this function.
 * The sparse index is not an old-binary isolation mechanism. */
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
export function requireLegacyLedger(db: SQL, where: string, params: readonly unknown[] = [], indexed = true): void {
  const index = /\bid\s*(?:=\?|IN\s*\()/i.test(where) ? SEMANTIC_INDEX : where.includes("session_id=?") ? "ledger_semantic_session"
    : where.includes("action_id=?") || where.includes("action_id IS ?") ? "ledger_semantic_action" : SEMANTIC_INDEX
  const table = indexed ? "ledger INDEXED BY " + index : "ledger"
  const condition = `(${semanticIndexPredicate("data")}) AND (${where})`
  // Both the bounded candidate set and its exact classifier share this
  // statement snapshot; no separate probe/classification race.
  const row = classificationStatement(db, `WITH suspected AS MATERIALIZED (
      SELECT seq,octet_length(data) AS bytes FROM ${table} WHERE ${condition} LIMIT 2001
    ), allowance AS (SELECT count(*) AS n,coalesce(sum(bytes),0) AS total,coalesce(max(bytes),0) AS largest FROM suspected)
    SELECT CASE WHEN n>2000 OR total>67108864 OR largest>393216 THEN 1
      ELSE EXISTS(SELECT 1 FROM suspected JOIN ledger USING(seq) WHERE ${requiredSemanticSQL("ledger.data")}) END AS unavailable
    FROM allowance`).get(...params) as { unavailable: number }
  if (row.unavailable !== 0) throw new SemanticReaderUnavailable()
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
 * or composed with any production native authority. The supported slice is a
 * whole, single authored statement with only resolved local-original source
 * dependencies. Other normalized shapes are unavailable, not downgraded.
 * Source metadata permission, complete material/retention admission and final
 * release are distinct trusted-owner obligations. No caller-supplied flag. */
type LedgerKey = Readonly<{ kind: "ledger"; store_id: string; session_id: string; record_id: string }>
export type LocalResolvedLedgerPin = Readonly<{ key: LedgerKey; revision: string;
  representation: "ledger-original"; resolution: Readonly<{ kind: "owner-key" }> }>
export type RetainedOwnerAuthority = {
  assertRoute(): void | Promise<void>
  assertMetadata(pin: LocalResolvedLedgerPin): void | Promise<void>
  // The owner establishes completeness and eligibility for this actual use,
  // including an empty dependency array; a stored qualification is not a grant.
  assertMaterial(pin: LocalResolvedLedgerPin, required: readonly LocalResolvedLedgerPin[]): void | Promise<void>
  assertFinal(material: readonly LocalResolvedLedgerPin[], contentSHA256: string): void | Promise<void>
}
const unavailable = (): never => { throw new SemanticReaderUnavailable() }
const mapping = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const exact = (v: unknown, keys: readonly string[]): v is Record<string, unknown> =>
  mapping(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k))
const identifier = (v: unknown): string => {
  if (typeof v !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(v)) return unavailable()
  return v
}
function localPin(value: unknown, storeID: string): LocalResolvedLedgerPin {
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
const rootShape = [keys("$", ["id", "session_id", "agent", "kind", "created_at", "action_id", "node_id", "fingerprint", "data"], false),
  jt("$.id", "text"), jt("$.session_id", "text"), jt("$.kind", "text"), jt("$.agent", "text"), jt("$.created_at", "text"),
  "json_extract(data,'$.id')=id", "json_extract(data,'$.session_id')=session_id", "json_extract(data,'$.kind')=kind",
  "json_extract(data,'$.action_id') IS action_id", "kind IN ('claim','result','concern')",
  jt("$.data.statement", "text"), jt("$.data.verification", "text"), empty("$.data.evidence_ids"), empty("$.data.artifact_refs")].join(" AND ")
const normalizedShape = [keys("$.data", [...dataFields, "semantic_v1"]), keys(normal, ["version", "statement", "additional"]),
  jt(normal + ".version", "integer"), "json_extract(data,'" + normal + ".version')=1", empty(normal + ".additional"),
  keys(meaning, ["scope", "evidence", "relations", "limitations", "open_questions", "next_discriminating_check", "checks", "authority", "applicability", "dependencies"]),
  keys(scope, ["subjects", "conditions", "proposition"]), empty(scope + ".subjects"), jt(scope + ".conditions", "null"), jt(scope + ".proposition", "null"),
  ...["evidence", "relations", "limitations", "open_questions", "checks", "applicability"].map(k => empty(meaning + "." + k)),
  jt(meaning + ".next_discriminating_check", "null"), jt(meaning + ".authority", "null"), keys(basis, ["required", "qualification"]),
  "json_extract(data,'" + basis + ".qualification')='identified'", jt(basis + ".required", "array"),
  "json_array_length(data,'" + basis + ".required')<=100"].join(" AND ")
const profileSQL = "CASE WHEN json_valid(data) THEN CASE WHEN " + rootShape
  + " THEN CASE WHEN " + keys("$.data", dataFields) + " THEN 'legacy'"
  + " WHEN " + normalizedShape + " THEN 'v1-base' END END END"
const metadataSQL = "WITH selected AS MATERIALIZED (SELECT data," + profileSQL
  + " AS profile FROM ledger WHERE id=? AND session_id=? AND typeof(data)='text' AND octet_length(data)<=393216 AND length(data)<=131072), "
  + "descriptor AS MATERIALIZED (SELECT data,profile,CASE WHEN profile='v1-base' THEN json_extract(data,'" + basis + ".required') WHEN profile='legacy' THEN '[]' END AS dependencies FROM selected) "
type Descriptor = { profile: "legacy" | "v1-base"; dependencies: string }
function descriptor(db: SQL, pin: LocalResolvedLedgerPin): Descriptor {
  const row = db.prepare(metadataSQL + "SELECT profile,dependencies FROM descriptor").get(pin.key.record_id, pin.key.session_id) as Descriptor | undefined
  if (!row || (row.profile !== "legacy" && row.profile !== "v1-base") || typeof row.dependencies !== "string"
    || row.dependencies.length > PROCESSING_LIMITS.recordChars) return unavailable()
  return row
}
function dependencies(meta: Descriptor, storeID: string): readonly LocalResolvedLedgerPin[] {
  let value: unknown
  try { value = JSON.parse(meta.dependencies) } catch { return unavailable() }
  if (!Array.isArray(value) || value.length > 100 || canonical(value, new ProcessingBudget(PROCESSING_LIMITS.recordChars)) !== meta.dependencies) return unavailable()
  const pins = value.map((entry: unknown) => {
    if (!exact(entry, ["kind", "pin"]) || entry.kind !== "source") return unavailable()
    return localPin(entry.pin, storeID)
  })
  if (new Set(pins.map(pin => canonical(pin))).size !== pins.length) return unavailable()
  return Object.freeze(pins)
}
function original(db: SQL, pin: LocalResolvedLedgerPin, meta: Descriptor): LedgerRecord {
  // Revalidate the structural descriptor in the SAME SQLite statement as body
  // retrieval. A new dependency introduced after admission must not be hydrated.
  const row = db.prepare(metadataSQL + "SELECT CASE WHEN profile=? AND dependencies=? THEN data END AS data FROM descriptor")
    .get(pin.key.record_id, pin.key.session_id, meta.profile, meta.dependencies) as { data: string | null } | undefined
  if (!row || typeof row.data !== "string") return unavailable()
  let record: LedgerRecord
  try { record = JSON.parse(row.data) as LedgerRecord } catch { return unavailable() }
  if (canonical(record, new ProcessingBudget(PROCESSING_LIMITS.recordChars)) !== row.data || digest(record) !== pin.revision
    || record.id !== pin.key.record_id || record.session_id !== pin.key.session_id
    || typeof record.agent !== "string" || !record.agent || typeof record.created_at !== "string" || !record.created_at
    || typeof record.data.statement !== "string" || !record.data.statement.trim()
    || record.data.verification !== "agent-reported; not independently validated by Loom") return unavailable()
  return record
}

/** One independently requested exact whole-base projection. The returned bytes
 * are internal composition evidence, not a registered semantic history response.
 * No partial result on denial, unsupported shape, revocation or cancellation.
 * Separate exact calls are independent, not a fallback after failed group admission. */
export async function readAdmittedLocalBase(db: SQL, storeID: string, requested: unknown,
  authority: RetainedOwnerAuthority, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted()
  const root = localPin(requested, storeID)
  await authority.assertRoute()
  signal.throwIfAborted()
  const staged = new Map<string, { pin: LocalResolvedLedgerPin; meta: Descriptor }>(), pending = new Set<string>()
  let calls = 0
  const boundary = async (run: () => void | Promise<void>) => {
    signal.throwIfAborted()
    // Two owner stages per unit, with the final call reserved.
    if (++calls > 23) return unavailable()
    await run()
    signal.throwIfAborted()
  }
  const stage = async (pin: LocalResolvedLedgerPin): Promise<void> => {
    const key = canonical(pin.key), prior = staged.get(key)
    if (prior) { if (prior.pin.revision !== pin.revision) return unavailable(); return }
    if (pending.has(key) || staged.size + pending.size >= 10) return unavailable()
    pending.add(key)
    await boundary(() => authority.assertMetadata(pin))
    const actual = db.prepare("SELECT store_id FROM review_store_identity WHERE singleton=1").get() as { store_id: string } | undefined
    if (actual?.store_id !== storeID) return unavailable()
    const meta = descriptor(db, pin), required = dependencies(meta, storeID)
    for (const dep of required) await stage(dep)
    await boundary(() => authority.assertMaterial(pin, required))
    pending.delete(key); staged.set(key, { pin, meta })
  }
  await stage(root)
  await authority.assertRoute()
  signal.throwIfAborted()
  // All source work is synchronous after route revalidation and before final
  // authorization. Read each exact owner representation only after admission.
  let selected: LedgerRecord | undefined
  let hydrated = 0
  for (const { pin, meta } of staged.values()) {
    const record = original(db, pin, meta)
    hydrated += Buffer.byteLength(canonical(record), "utf8")
    if (hydrated > 4194304) return unavailable()
    if (canonical(pin.key) === canonical(root.key)) selected = record
  }
  if (!selected) return unavailable()
  const content = canonical({ claim: { record: root.key, revision: root.revision, slot: 0 }, statement: selected.data.statement,
    actor: { session_id: selected.session_id, agent: selected.agent }, qualification: "agent-reported; not independently validated by Loom" })
  if (Buffer.byteLength(content, "utf8") > 32768) return unavailable()
  const material = Object.freeze([...staged.values()].map(unit => unit.pin))
  const sha256 = createHash("sha256").update(content, "utf8").digest("hex")
  signal.throwIfAborted()
  await authority.assertFinal(material, sha256)
  signal.throwIfAborted()
  return content
}
