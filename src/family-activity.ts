import { prefix } from "./history-prefix.js"
import { requestedBatch } from "./timeline-subagent-request.js"
import { covered, historyProgress } from "./history-read-model.js"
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

  addGroup(g:{dimension:string;n:number;first:string;last:string}) {
    const [agent,kind,phase,tool,status,skill_id,lens,verdict]=JSON.parse(g.dimension)
    this.add({agent,kind,created_at:g.first,data:{phase,tool,status,skill_id,lens,verdict}},g.n,g.last)
  }

  add(row: Pick<LedgerRecord,"agent"|"kind"|"created_at"|"data">,n=1,last=row.created_at) {
    const { kind, data, created_at } = row
    if (!this.first || created_at < this.first) this.first = created_at
    if (!this.last || last > this.last) this.last = last
    const agent = group(this.agents, agentLabel(row.agent), counts)
    const add = (key: keyof Counts) => { this.totals[key]+=n; agent[key]+=n }
    add("records")
    if (kind === "assessment" || kind === "qa") {
      add(kind === "qa" ? "qa" : "assessments")
      if (data.verdict === "fail") add("failedReviews")
    }
    if (kind !== "observation") return
    if (data.phase === "started" || data.phase === "finished") {
      const tool = group(this.tools, data.tool as string, () => ({ started: 0, finished: 0, errors: 0 }))
      add(data.phase)
      tool[data.phase]+=n
      if (data.phase === "finished" && data.status === "error") { add("errors"); tool.errors+=n }
    } else if (data.phase === "skill-load-result" || data.phase === "companion-load-result") {
      const skill = group(this.skills, data.skill_id as string, () => ({ skills: 0, assessmentLoads: 0, qaLoads: 0 }))
      const field = data.phase === "skill-load-result" ? "skills" : data.lens === "qa" ? "qaLoads" : "assessmentLoads"
      add(field)
      skill[field]+=n
    }
  }
}

export type Pin = { record_id: string; sha256: string }
export class StoreDispatches {
  readonly originals=new Set<string>()
  readonly history = new DispatchHistory()
  readonly pins = new Map<number, Pin>()
}

// Bound both CPU and body bytes. Ascending scans feed the dispatch matcher in
// start/finish order. A sequence is meaningful only in the named Store.
export function scanFamilyWindow(db: SQL, id: string, origin: string | null, through: number, after: number,
  stats: FamilyStatistics, dispatches: StoreDispatches): number | null {
  if (!classificationAdmitted(db)) throw new Error("Unverified store")
  // A negative continuation represents a member whose rollup has already
  // been counted. Never restart its original scan partway through a report.
  if(origin && after<=0 && covered(db,through)){
    if(!after){
      if(db.prepare("SELECT 1 FROM history_idx_facts WHERE session=? AND origin=? AND seq<=? AND valid=0 LIMIT 1").get(id,origin,through))
        throw Error("Changed record")
      const groups=(historyProgress(db).through===through ?
        db.prepare("SELECT dimension,n,first,last FROM history_idx_groups WHERE session=? AND origin=?").all(id,origin):
        db.prepare("SELECT dimension,count(*) n,min(stamp) first,max(stamp) last FROM history_idx_facts WHERE session=? AND origin=? AND seq<=? GROUP BY dimension").all(id,origin,through)
      ) as {dimension:string;n:number;first:string;last:string}[]
      for(const g of groups)stats.addGroup(g)
    }
    if((prefix(db)?.through??0)>=through && !dispatches.originals.has(id)){
      const blocks=db.prepare(`SELECT first,body FROM history_prefix_calls WHERE session=? AND origin=? AND first>? AND first<=? ORDER BY first LIMIT 9`)
        .all(id,origin,-after,through) as {first:number;body:string}[]
      const rows=blocks.slice(0,8).flatMap(b=>JSON.parse(b.body) as [number,string,LedgerRecord][]).filter(([seq])=>seq<=through)
      const requested=requestedBatch(db,rows.filter(([, ,r])=>r.data.tool==="subagent"&&r.data.phase==="started").map(([seq,,r])=>[seq,r.id]))
      for(const [seq,sha256,record] of rows){
        dispatches.pins.set(seq,{record_id:record.id,sha256})
        dispatches.history.add(db,id,seq,record,requested(seq))
      }
      return blocks.length>8?-blocks[7]!.first:null
    }
    if(after && !dispatches.originals.has(id))throw Error("Dispatch projection changed")
    dispatches.originals.add(id)
    const keys=db.prepare(`SELECT seq,bytes FROM history_idx_facts INDEXED BY history_idx_dispatch
      WHERE session=? AND origin=? AND seq>? AND seq<=? AND tool IN ('subagent','loom.dispatch','loom_dispatch')
      ORDER BY seq LIMIT 257`).all(id,origin,-after,through) as {seq:number;bytes:number}[]
    if(!keys.length)return null
    let bytes=0,count=0
    for(const key of keys){
      if(count===256 || (count && bytes+key.bytes>2**20))break
      bytes+=key.bytes
      count++
    }
    const calls=db.prepare(`SELECT l.seq,l.data,o.sha256 FROM json_each(?) k
      CROSS JOIN ledger l ON l.seq=k.value CROSS JOIN ledger_origin o ON o.seq=l.seq AND o.record=l.id
      WHERE l.session_id=? AND o.origin=? ORDER BY l.seq`)
      .all(JSON.stringify(keys.slice(0,count).map(k=>k.seq)),id,origin) as {seq:number;data:string;sha256:string}[]
    if(calls.length!==count)throw Error("Missing dispatch")
    for(const row of calls){
      const record=JSON.parse(row.data) as LedgerRecord
      if(createHash("sha256").update(row.data).digest("hex")!==row.sha256)throw Error("Changed dispatch")
      dispatches.pins.set(row.seq,{record_id:record.id,sha256:row.sha256})
      dispatches.history.add(db,id,row.seq,record)
    }
    return count<keys.length ? -keys[count-1]!.seq : null
  }
  if(after<0)throw Error("Index changed during report")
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

// A family often has thousands of short-lived children in one Store. Fetch
// their rollups together. Dispatch-bearing members still use ordered windows.
export function countIndexedMembers(db:SQL,members:readonly {id:string,origin:string}[],through:number,
  stats:FamilyStatistics,records:Map<string,number>) {
  if(!covered(db,through)||historyProgress(db).through!==through)return []
  const keys=JSON.stringify(members.map(m=>[m.id,m.origin]))
  const join="f.session=json_extract(m.value,'$[0]') AND f.origin=json_extract(m.value,'$[1]')"
  if(db.prepare(`SELECT 1 FROM json_each(?) m CROSS JOIN history_idx_facts f ON ${join} WHERE f.valid=0 LIMIT 1`).get(keys))
    throw Error("Changed record")
  const calls=new Set((db.prepare(`SELECT json_extract(m.value,'$[0]') session FROM json_each(?) m
    WHERE EXISTS(SELECT 1 FROM history_idx_facts f INDEXED BY history_idx_dispatch WHERE ${join} AND f.tool IN ('subagent','loom.dispatch','loom_dispatch'))`).all(keys) as {session:string}[]).map(r=>r.session))
  const groups=db.prepare(`SELECT session,dimension,n,first,last FROM json_each(?) m CROSS JOIN history_idx_groups f ON ${join} LIMIT 4097`)
    .all(keys) as {session:string;dimension:string;n:number;first:string;last:string}[]
  if(groups.length>4096)return []
  for(const g of groups){
    if(calls.has(g.session))continue
    stats.addGroup(g)
    records.set(g.session,(records.get(g.session)??0)+g.n)
  }
  return members.filter(m=>!calls.has(m.id))
}
