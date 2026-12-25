import { covered, historyProgress } from "./history-read-model.js"
import { createHash } from "node:crypto"
import { checkedRef, workReference, type WorkRef } from "./collaboration.js"
import { PROCESSING_LIMITS, uid, validatePlan, type Action, type LedgerRecord, type Plan, type PlanNode, type RecordKind } from "./model.js"
import { agentLabel, canonicalTime } from "./record-labels.js"
import { factKind, factRule, listFields, unstamped, type JournalFact } from "./retained-journal.js"
import { classificationAdmitted } from "./semantic-reader.js"
import type { SQL } from "./store.js"

// Read inside the owner's snapshot. Session, Action, origin, sequence and proof
// are internal identities. The owner admits each contributor before release.
export type Initiative = { action: string; title: string; revisions: number[] }
export type InitiativeFilter = { revision?: number | null; node?: string }
export type InitiativeFact = JournalFact & { session_id: string; origin: string | null; revision: number | null; node: string | null }
type Node = Pick<PlanNode, "id" | "kind" | "title" | "parent">
type Row = { seq: number; id: string; kind: RecordKind; session_id: string; data: string; origin: string | null; proof: string | null }

function admit(db: SQL, through: number, before?: number) {
  if (!classificationAdmitted(db) || !Number.isSafeInteger(through) || through < 0 ||
      (before !== undefined && (!Number.isSafeInteger(before) || before < 1))) throw new Error("Invalid initiative read")
}
const positive = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0
const stamped = "ledger JOIN ledger_origin o ON o.seq=ledger.seq AND o.record=ledger.id"
function selectFacts(db: SQL, legacy: boolean, indexed=false) {
  const source=indexed?"(SELECT value wanted FROM json_each(?)) k CROSS JOIN ledger ON ledger.seq=k.wanted CROSS JOIN ledger_origin o ON o.seq=ledger.seq AND o.record=ledger.id":stamped
  return `SELECT ledger.seq,id,kind,session_id,data,${legacy ? "NULL AS origin,NULL" : "o.origin,o.sha256"} AS proof
    FROM ${legacy ? "ledger" : source}
    WHERE ${legacy ? unstamped(db) : "1"} AND action_id=? AND ${factRule("json_type(data,'$.action_id')='text' AND json_extract(data,'$.action_id')=action_id")}`
}

function verified(row: Row, action: string, legacy: boolean) {
  const sha256 = createHash("sha256").update(row.data).digest("hex")
  if (!legacy && (!row.origin || sha256 !== row.proof)) throw new Error("Initiative proof changed")
  const record = JSON.parse(row.data) as LedgerRecord
  if (!positive(row.seq) || record.id !== row.id || record.kind !== row.kind || record.session_id !== row.session_id ||
      record.action_id !== action || !canonicalTime(record.created_at) || typeof record.agent !== "string" || record.agent === "system")
    throw new Error("Invalid initiative record")
  if (record.node_id != null) uid(record.node_id, "node_id")
  return { record, sha256 }
}

function saved(db: SQL, table: "actions" | "action_versions" | "plans", action: string, revision?: number) {
  const limit = table === "plans" ? PROCESSING_LIMITS.storedPlanChars : PROCESSING_LIMITS.recordChars
  const row = db.prepare(`SELECT CASE WHEN typeof(data)='text' AND octet_length(data)<=${limit * 3} THEN data END AS data
    FROM ${table} WHERE ${table === "actions" ? "id=?" : "action_id=? AND revision=?"}`)
    .get(action, ...(table === "actions" ? [] : [revision])) as { data: string } | undefined
  if (!row) return undefined
  if (typeof row.data !== "string" || row.data.length > limit) throw new Error("Invalid saved work")
  return JSON.parse(row.data)
}

function currentAction(db: SQL, id: string): Action {
  const action = saved(db, "actions", uid(id)) as Action | undefined
  if (action?.id !== id || typeof action.title !== "string" || action.title.length > 500) throw new Error("Invalid initiative")
  return action
}

/** Discover by an eligible family record, never by a matching title, focus or directory. */
export function listInitiatives(db: SQL, family: readonly { id: string; origin: string | null; through?: number }[], through: number, legacy = false): Initiative[] {
  admit(db, through)
  const members = family.filter(member => legacy ? member.origin === null : !!member.origin)
  if (!members.length || (!legacy && !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ledger_origin'").get())) return []
  // One indexed pass over family keys. Check full journal eligibility and the
  // digest on one witness per Action, falling back if the newest row is hidden.
  // Legacy grants were indexed per Session. A later write must not discover
  // another Action's title even if its Session was already in the index.
  const keys = JSON.stringify(members.map(m => [m.id, m.origin, m.through ?? through]))
  const candidates = !legacy && covered(db,through) && historyProgress(db).through===through ?
    db.prepare(`SELECT action action_id,max(last) last FROM json_each(?) m CROSS JOIN history_idx_actions a
      ON a.session=json_extract(m.value,'$[0]') AND a.origin=json_extract(m.value,'$[1]')
      GROUP BY action ORDER BY last DESC`).all(keys) as {action_id:string;last:number}[] : db.prepare(`SELECT action_id,MAX(ledger.seq) AS last FROM json_each(?) f
    ${legacy ? "CROSS JOIN ledger ON session_id=json_extract(f.value,'$[0]') AND ledger.seq<=min(?,json_extract(f.value,'$[2]'))" :
      `CROSS JOIN ledger_origin o ON o.origin=json_extract(f.value,'$[1]') AND o.seq<=?
       CROSS JOIN ledger ON ledger.seq=o.seq AND ledger.id=o.record AND session_id=json_extract(f.value,'$[0]')`}
    WHERE action_id IS NOT NULL AND ${legacy ? unstamped(db) : "1"} GROUP BY action_id ORDER BY last DESC`)
    .all(keys, through) as { action_id: string; last: number }[]
  const facts = selectFacts(db, legacy)
  const newest = db.prepare(`${facts} AND ledger.seq=?`)
  const earlier = db.prepare(`${facts} AND ledger.seq<? AND ${legacy
    ? "EXISTS (SELECT 1 FROM json_each(?) f WHERE session_id=json_extract(f.value,'$[0]') AND ledger.seq<=json_extract(f.value,'$[2]'))"
    : "(session_id,o.origin) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))"}
    ORDER BY ledger.seq DESC LIMIT 1`)
  const versions = db.prepare("SELECT revision FROM plans WHERE action_id=? ORDER BY revision DESC")
  const result: Initiative[] = []
  for (const { action_id: id, last } of candidates) {
    const row = (newest.get(id, last) ?? earlier.get(id, last, keys)) as Row | undefined
    if (!row) continue
    verified(row, id, legacy)
    const { title } = currentAction(db, id)
    const revisions = (versions.all(id) as { revision: number }[]).map(v => v.revision).filter(positive)
    result.push({ action: id, title, revisions })
  }
  return result
}

// Resolve the original contract. A missing or ambiguous reference cannot be
// repaired from today's selection, equivalent fingerprints or a reused node ID.
function historicalWork(db: SQL, current: Action) {
  const id = current.id
  const references = new Map<string, string>()
  let last: Plan | undefined
  function plan(revision: number): Plan | undefined {
    if (last?.revision === revision) return last
    const stored = saved(db, "plans", id, revision) as Plan | undefined
    if (stored?.revision !== revision) return undefined
    return last = { revision, nodes: validatePlan(stored.nodes) }
  }
  function recorded(record: LedgerRecord): number | null {
    const data = record.data, scope = data.work_scope as { status: string; work_ref: WorkRef } | undefined
    if (record.kind === "observation" && (scope?.status !== "established" || Object.keys(scope).length !== 2)) return null
    if (record.kind !== "observation" && data.work_ref === undefined) {
      if (!positive(data.plan_revision)) return null
      const stored = plan(data.plan_revision)
      return stored && (!record.node_id || stored.nodes.some(n => n.id === record.node_id)) ? stored.revision : null
    }
    let ref: WorkRef
    try { ref = checkedRef(record.kind === "observation" ? scope!.work_ref : data.work_ref as WorkRef) }
    catch { return null }
    if (ref.action_id !== id || ref.node_id !== record.node_id) return null
    const key = JSON.stringify([ref.action_revision, ref.plan_revision, ref.node_id])
    if (!references.has(key)) {
      const original: Action | undefined = current.revision === ref.action_revision ? current : saved(db, "action_versions", id, ref.action_revision)
      const stored = plan(ref.plan_revision)
      if (original?.id !== id || original.revision !== ref.action_revision || !stored?.nodes.some(n => n.id === ref.node_id)) return null
      references.set(key, workReference(original, stored, ref.node_id).hash)
    }
    return references.get(key) === ref.hash ? ref.plan_revision : null
  }
  return { plan, recorded }
}

function branch(nodes: Node[], root: string) {
  const parents = new Map(nodes.map(n => [n.id, n.parent]))
  if (!parents.has(root)) throw new Error("Unknown initiative node")
  const selected = new Set<string>()
  for (const node of nodes) {
    for (let id: string | undefined = node.id; id; id = parents.get(id)) {
      if (id === root) { selected.add(node.id); break }
    }
  }
  return selected
}

/** Read all contributors to the Action. A continuation may follow an empty
 * window for sparse filters. The caller carries the same through across pages. */
export function readInitiative(db: SQL, action: string, through: number, filter: InitiativeFilter = {}, before?: number, legacy = false):
    { facts: InitiativeFact[]; nodes: Node[]; before: number | null } {
  admit(db, through, before)
  const history = historicalWork(db, currentAction(db, action))
  let nodes: Node[] = []
  if (filter.revision != null) {
    const plan = positive(filter.revision) && history.plan(filter.revision)
    if (!plan) throw new Error("Unknown initiative revision")
    nodes = plan.nodes.map(({ id, title, kind, parent }) => ({ id, title, kind, ...(parent ? { parent } : {}) }))
  }
  const selected = filter.node === undefined ? undefined : branch(nodes, filter.node)
  const ceiling = before === undefined ? through : Math.min(through, before - 1)
  const indexed=!legacy && positive(filter.revision) && covered(db,through)
  const keys = indexed ? db.prepare("SELECT seq,bytes FROM history_idx_facts WHERE action=? AND plan=? AND seq<=? ORDER BY seq DESC LIMIT 513")
    .all(action,filter.revision,ceiling) as {seq:number;bytes:number}[] : db.prepare("SELECT seq,octet_length(data) AS bytes FROM ledger WHERE action_id=? AND seq<=? ORDER BY seq DESC LIMIT 513")
    .all(action, ceiling) as { seq: number; bytes: number }[]
  const facts: InitiativeFact[] = []
  if (!keys.length) return { facts, nodes, before: null }
  let count = 0, bytes = 0
  for (const key of keys) {
    if (count >= 512 || (count && bytes + key.bytes > 2 ** 20)) break
    count++
    bytes += key.bytes
  }
  const floor = keys[count - 1]!.seq
  const rows = db.prepare(`${selectFacts(db, legacy,indexed)} AND ledger.seq BETWEEN ? AND ?
    ORDER BY ledger.seq DESC LIMIT ${filter.revision === undefined ? 101 : 512}`).all(...(indexed?[JSON.stringify(keys.slice(0,count).map(k=>k.seq))]:[]),action, floor, ceiling) as Row[]
  for (const row of rows) {
    const { record, sha256 } = verified(row, action, legacy)
    const revision = history.recorded(record), node = record.node_id ?? null
    if ((filter.revision !== undefined && filter.revision !== revision) || (selected && (!node || !selected.has(node)))) continue
    if (facts.length === 100) return { facts, nodes, before: facts.at(-1)!.seq }
    const kind = factKind(row.kind, record.data.phase, record.data.status)
    facts.push({ record_id: row.id, seq: row.seq, sha256, kind, recorded_at: record.created_at, agent: agentLabel(record.agent),
      fields: listFields(kind, record.data), session_id: row.session_id, origin: row.origin, revision, node })
  }
  return { facts, nodes, before: keys.length > count ? floor : null }
}
