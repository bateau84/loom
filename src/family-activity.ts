import { createHash } from "node:crypto"
import type { SQL } from "./store.js"
import type { LedgerRecord } from "./model.js"
import { agentLabel, canonicalTime } from "./record-labels.js"
import { factRule, unstamped } from "./retained-journal.js"
import { classificationAdmitted } from "./semantic-reader.js"
import { DispatchHistory } from "./dispatch-history.js"

const counts = () => ({
  records: 0, started: 0, finished: 0, errors: 0, skills: 0, assessmentLoads: 0, qaLoads: 0,
  assessments: 0, qa: 0, failedReviews: 0,
})
type Counts = ReturnType<typeof counts>
function group<T>(groups: Map<string, T>, key: string, empty: () => T) {
  if (!groups.has(key)) groups.set(key, empty())
  return groups.get(key)!
}

export class FamilyStatistics {
  readonly totals = counts()
  readonly agents = new Map<string, Counts>()
  readonly tools = new Map<string, { started: number; finished: number; errors: number }>()
  readonly skills = new Map<string, { skills: number; assessmentLoads: number; qaLoads: number }>()
  first?: string
  last?: string

  add(row: LedgerRecord) {
    const { kind, data, created_at } = row
    if (!this.first || created_at < this.first) this.first = created_at
    if (!this.last || created_at > this.last) this.last = created_at
    const agent = group(this.agents, agentLabel(row.agent), counts)
    const add = (key: keyof Counts) => { this.totals[key]++; agent[key]++ }
    add("records")
    if (kind === "assessment" || kind === "qa") {
      add(kind === "qa" ? "qa" : "assessments")
      if (data.verdict === "fail") add("failedReviews")
    }
    if (kind !== "observation") return
    if (data.phase === "started" || data.phase === "finished") {
      const tool = group(this.tools, data.tool as string, () => ({ started: 0, finished: 0, errors: 0 }))
      add(data.phase)
      tool[data.phase]++
      if (data.phase === "finished" && data.status === "error") { add("errors"); tool.errors++ }
    } else if (data.phase === "skill-load-result" || data.phase === "companion-load-result") {
      const skill = group(this.skills, data.skill_id as string, () => ({ skills: 0, assessmentLoads: 0, qaLoads: 0 }))
      const field = data.phase === "skill-load-result" ? "skills" : data.lens === "qa" ? "qaLoads" : "assessmentLoads"
      add(field)
      skill[field]++
    }
  }
}

export type Pin = { record_id: string; sha256: string }
export class StoreDispatches {
  readonly history = new DispatchHistory()
  readonly pins = new Map<number, Pin>()
}

// Bound both CPU and body bytes. Ascending scans feed the dispatch matcher in
// start/finish order. A sequence is meaningful only in the named Store.
export function scanFamilyWindow(db: SQL, id: string, origin: string | null, through: number, after: number,
  stats: FamilyStatistics, dispatches: StoreDispatches): number | null {
  if (!classificationAdmitted(db)) throw new Error("Unverified store")
  const keys = db.prepare(`SELECT seq,octet_length(data) AS bytes FROM ledger
    WHERE session_id=? AND seq>? AND seq<=? ORDER BY seq LIMIT 257`).all(id, after, through) as {seq:number;bytes:number}[]
  if (!keys.length) return null
  let bytes = 0, count = 0
  for (const key of keys) {
    if (count === 256 || (count && bytes + key.bytes > 2 ** 20)) break
    bytes += key.bytes
    count++
  }
  const last = keys[count - 1]!.seq
  const join = origin === null ? "" : "JOIN ledger_origin o ON o.seq=ledger.seq AND o.record=ledger.id AND o.origin=?"
  const rows = db.prepare(`SELECT ledger.seq,id,kind,data,${origin === null ? "NULL" : "o.sha256"} AS proof
    FROM ledger ${join} WHERE session_id=? AND ledger.seq>? AND ledger.seq<=?
    AND ${origin === null ? unstamped(db) : "1"} AND ${factRule()} ORDER BY ledger.seq`)
    .all(...(origin === null ? [] : [origin]), id, after, last) as
    {seq:number;id:string;kind:string;data:string;proof:string|null}[]
  for (const row of rows) {
    const record = JSON.parse(row.data) as LedgerRecord
    const sha256 = createHash("sha256").update(row.data).digest("hex")
    if (record.session_id !== id || record.kind !== row.kind || record.id !== row.id ||
        !canonicalTime(record.created_at) || (origin !== null && sha256 !== row.proof)) throw new Error("Changed record")
    stats.add(record)
    if (record.kind === "observation" && ["subagent", "loom.dispatch", "loom_dispatch"].includes(String(record.data.tool))) {
      dispatches.pins.set(row.seq, { record_id: row.id, sha256 })
      dispatches.history.add(db, id, row.seq, record)
    }
  }
  return count < keys.length ? last : null
}
