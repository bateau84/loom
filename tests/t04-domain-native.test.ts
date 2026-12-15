import { SemanticAcknowledgements, executeSemanticRecord, type LocalReturnedTarget, type LocalReadIntent } from "../src/semantic-ack.js"
import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { Store, type SQL } from "../src/store.js"
import { canonical, digest, type LedgerRecord } from "../src/model.js"
import { createHash } from "node:crypto"
import { SemanticReaderUnavailable, SemanticReadInvalidated, type LocalResolvedLedgerPin } from "../src/semantic-reader.js"
import { SemanticReadBudget } from "../src/semantic-read-budget.js"
import { admitCurrentLedgerDomains, prepareCurrentLedgerRead, prepareExactLedgerRead, preparePageRecording, executeLocalReadSelection, resumeLocalReadSelection, resumeAcknowledgementRead, executeExactReadSelection, resumeExactContinuation, resumeExactOrigin, stageExactOrigin, stageCurrentLedgerRead, finishLocalLedgerRead, localReadScope, type LedgerReadAuthority } from "../src/semantic-domain.js"
import { fixture as producerFixture, count, pinOf } from "./t03-preparation/fixture.js"
import { ControlledTaskFixture } from "./t05-host/controlled-task.js"
import type { NativeReadInvocation } from "../src/semantic-native-read.js"
import { executeSemanticHistory } from "../src/semantic-history.js"
import { decodeSemanticHistoryEnvelope } from "../src/semantic-history-wire.js"

const invocation = { sessionID: "reader", agent: "general", messageID: "message", callID: "call" }
const common = ["fixture:authorized-inventory", "/fixture/ledger.sqlite"]
const limits = { maxResources: 902, maxResourceBytes: 1048576, maxResponseBytes: 32768, maxResponseLines: 1000 }
const signal = () => new AbortController().signal
const resource = (id:string) => "loom:evidence:discover:session:" + id
const refusal = () => ({_tag:"Tool.Error",error:{_tag:"Permission.BlockedError"}})
function fixture(ids:readonly string[]) {
  const db = new Database(":memory:")
  const store = new Store(db)
  for (const id of ids) store.record({session_id:id,agent:"author"},undefined,{kind:"result",statement:"Synthetic "+id})
  return {store,db}
}
function owner(denied:string[] = []) {
  const calls:string[][]=[],lookups:string[]=[],audiences:string[][]=[]
  const authority:LedgerReadAuthority={
    invocation,limits,inventoryResources:common,
    assertRoute(){},
    assertAudience(request){audiences.push([...request.resources])},
    assertNative(request){calls.push([...request.resources]);if(request.resources.some(r=>denied.includes(r)))throw refusal()},
    assertSession(id){lookups.push(id)}
  }
  return {authority,calls,lookups,audiences}
}

test("small independent actual Store inventory excludes a refused domain without staging its grants", async()=>{
  const f=fixture(["a","b","c"])
  try {
    const o=owner([resource("b")])
    const budget=new SemanticReadBudget(signal(),limits)
    const result=await admitCurrentLedgerDomains(f.store,o.authority,budget)
    expect(result.domains.map(d=>d.sessionID)).toEqual(["a","c"])
    expect(o.lookups).toEqual(["a","c"])
    expect(o.calls).toHaveLength(6)
    expect(o.audiences).toEqual(o.calls)
    expect(result.domains.flatMap(d=>d.resources)).not.toContain(resource("b"))
    expect(budget.accounting().permissionCalls).toBe(6)
  } finally {f.db.close()}
})
for (const n of [25,300]) test("complete "+n+" Session inventory uses exact same-stage group assertions",async()=>{
  const ids=Array.from({length:n},(_,i)=>"s"+String(i).padStart(3,"0"))
  const f=fixture(ids)
  try{
    const o=owner()
    const result=await prepareCurrentLedgerRead(f.store,{...o.authority,assertBasis(){}},signal(),"current-location",0)
    expect(result.boundary.domains.map(d=>d.sessionID)).toEqual(ids)
    expect(result.candidates.map(c=>c.record.session_id)).toEqual(ids)
    expect(o.calls.map(c=>c.length)).toEqual([2,n,2*n])
    await result.release(JSON.stringify({result:"synthetic"}),0)
    expect(o.calls.map(c=>c.length)).toEqual([2,n,2*n,2+3*n])
    expect(result.budget.accounting().permissionCalls).toBe(4)
    expect(result.budget.accounting().permissionResources).toBe(4+6*n)
  }finally{f.db.close()}
})
test("large refused group supplies no independent decision and is never split",async()=>{
  const ids=Array.from({length:25},(_,i)=>"s"+String(i).padStart(3,"0"))
  const f=fixture(ids)
  try{
    const o=owner([resource(ids[7]!)])
    await expect(admitCurrentLedgerDomains(f.store,o.authority,new SemanticReadBudget(signal(),limits))).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(o.calls.map(c=>c.length)).toEqual([2,25])
    expect(o.lookups).toEqual([])
  }finally{f.db.close()}
})
test("unknown prompt audience performs no native assertion or Session lookup",async()=>{
  const f=fixture(["a"])
  try{
    const o=owner();o.authority.assertAudience=()=>{throw new SemanticReaderUnavailable()}
    await expect(admitCurrentLedgerDomains(f.store,o.authority,new SemanticReadBudget(signal(),limits))).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(o.calls).toEqual([])
    expect(o.lookups).toEqual([])
  }finally{f.db.close()}
})
test("terminal native refusal propagates without subsequent work",async()=>{
  const f=fixture(["a","b","c"])
  try{
    const o=owner(), terminal={_tag:"Tool.Error",error:{_tag:"Permission.DeclinedError"}}
    o.authority.assertNative=request=>{o.calls.push([...request.resources]);if(request.resources.includes(resource("a")))throw terminal}
    let observed:unknown
    try{await admitCurrentLedgerDomains(f.store,o.authority,new SemanticReadBudget(signal(),limits))}catch(error){observed=error}
    expect(observed).toBe(terminal)
    expect(o.calls).toHaveLength(2)
    expect(o.lookups).toEqual([])
  }finally{f.db.close()}
})
test("permission budget keeps final call and actual exact-set capacity reserved",async()=>{
  const b=new SemanticReadBudget(signal(),{...limits,maxResources:2})
  for(let i=0;i<23;i++)await b.permission(["x"],"common",0,async()=>{},async()=>{})
  expect(b.canStage(1)).toBe(false)
  b.reserveFinal(["x","y"],1)
  await expect(b.final(["x","z"],"{}",1,async()=>{},async()=>{})).rejects.toBeInstanceOf(SemanticReaderUnavailable)
  expect(b.accounting().permissionCalls).toBe(23)
})
test("final resource capacity and complete serialized delivery bounds are enforced before release",async()=>{
  const b=new SemanticReadBudget(signal(),{...limits,maxResources:2,maxResponseBytes:8})
  expect(()=>b.reserveFinal(["a","b","c"],1)).toThrow(SemanticReaderUnavailable)
  const c=new SemanticReadBudget(signal(),{...limits,maxResponseBytes:8})
  c.reserveFinal(["a"],1)
  await expect(c.final(["a"],"øøøøø",1,async()=>{},async()=>{})).rejects.toBeInstanceOf(SemanticReaderUnavailable)
  expect(c.accounting().permissionCalls).toBe(0)
})
test("cancellation after actual assertion prevents subsequent work and final release",async()=>{
  const ctl=new AbortController(),b=new SemanticReadBudget(ctl.signal,limits)
  const reason=new Error("cancel")
  await expect(b.permission(["a"],"common",0,async()=>{},async()=>{ctl.abort(reason)})).rejects.toBe(reason)
  expect(()=>b.reserveFinal(["a"],1)).toThrow(reason)
})


test("real local candidate preflight and final assertion exclude denied Session content",async()=>{
  const f=fixture(["a","b","c"])
  try{
    const o=owner([resource("b")])
    const checks:string[]=[]
    const read=await prepareCurrentLedgerRead(f.store,{...o.authority,assertBasis(key){checks.push(key.session_id)}},
      signal(),"current-location",0)
    expect(read.candidates.map(c=>c.record.session_id)).toEqual(["a","c"])
    expect(read.material.map(p=>p.key.kind==="ledger"?p.key.session_id:p.key.kind)).toEqual(["a","c"])
    expect(checks).toEqual(["a","c"])
    const content=JSON.stringify({result:read.candidates.map(c=>c.record.data.statement)})
    expect(await read.release(content,0)).toBe(content)
    expect(o.calls.at(-1)).not.toContain(resource("b"))
    expect(o.calls.at(-1)).toContain(resource("a"))
    expect(o.calls.at(-1)).toContain(resource("c"))
  }finally{f.db.close()}
})
test("revoked final authorization does not release the old view",async()=>{
  const f=fixture(["a"])
  try{
    const o=owner()
    let final=false
    const read=await prepareCurrentLedgerRead(f.store,{...o.authority,assertBasis(){},
      assertNative(request){if(request.metadata.view_sha256){final=true;throw refusal()}}},signal(),"current-location",0)
    await expect(read.release("{}",0)).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(final).toBe(true)
    await expect(read.release("{}",0)).rejects.toBeInstanceOf(SemanticReaderUnavailable)
  }finally{f.db.close()}
})


test("local read selection is opaque, recipient/purpose bound and reauthorizes its pinned material",async()=>{
  const f=fixture(["a","b","c"])
  const registry=new SemanticAcknowledgements()
  const actor={session_id:invocation.sessionID,agent:invocation.agent}
  const actual={actor,message_id:invocation.messageID,call_id:invocation.callID,store_instance_id:registry.instance,
    location:{directory:"/fixture",project_id:"fixture",workspace_id:null,state_path:"/fixture/ledger.sqlite"}}
  try{
    const o=owner([resource("b")]),authority={...o.authority,assertBasis(){}}
    const content=await executeLocalReadSelection(f.store,registry,actual,authority,signal(),"current-location","Synthetic question",2,read=>({
      ordered:read.candidates.map(c=>({pin:c.pin,role:"significant"})),
      returnedTargets:[{purpose:"inspect",target:{kind:"source",pin:read.candidates[0]!.pin}}],
      intents:[{purpose:"continue-foundation",position:1},{purpose:"inspect",target:read.candidates[0]!.pin}],
      serialize(tokens){return JSON.stringify({tokens})}
    }))
    const token=JSON.parse(content).tokens[0] as string
    expect(token).toMatch(/^sk1_[A-Za-z0-9_-]{32}$/)
    const count=o.calls.length
    await expect(resumeLocalReadSelection(f.store,registry,actual,authority,signal(),token,"inspect")).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(o.calls.length).toBe(count)
    const foreign={...actual,actor:{...actor,session_id:"foreign"}}
    const foreignAuthority={...authority,invocation:{...invocation,sessionID:"foreign"}}
    await expect(resumeLocalReadSelection(f.store,registry,foreign,foreignAuthority,signal(),token,"continue-foundation")).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(o.calls.length).toBe(count)
    f.store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Later append"})
    const resumed=await resumeLocalReadSelection(f.store,registry,actual,authority,signal(),token,"continue-foundation")
    try{
      expect(resumed.read.candidates.map(c=>c.record.session_id)).toEqual(["a","c"])
      expect(resumed.intent).toEqual({purpose:"continue-foundation",position:1})
      await resumed.read.release("{}",0)
    }finally{resumed.releaseBinding()}
    const denied=owner([resource("a")])
    await expect(resumeLocalReadSelection(f.store,registry,actual,{...denied.authority,assertBasis(){}},signal(),token,"continue-foundation")).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    registry.clear()
    await expect(resumeLocalReadSelection(f.store,registry,actual,authority,signal(),token,"continue-foundation")).rejects.toBeInstanceOf(SemanticReaderUnavailable)
  }finally{registry.clear();f.db.close()}
})


function syntheticMeaning(required:readonly LocalResolvedLedgerPin[]){
  return {version:1,additional:[],statement:{scope:{subjects:[],conditions:null,proposition:null},
    evidence:[],relations:[],limitations:[],open_questions:[],next_discriminating_check:null,checks:[],
    authority:null,applicability:[],dependencies:{required:required.map(pin=>({kind:"source",pin})),qualification:"identified"}}}
}
test("actual Store dependency preflight withholds B and B-dependent C before hydration; shared basis survives hidden changes",async()=>{
  const db=new Database(":memory:")
  const reads:{kind:string;id:string}[]=[]
  const sql:SQL={exec:s=>db.exec(s),prepare(s){
    const q=db.prepare(s)
    return {get:(...args)=>{
      if(s.includes("SELECT profile,dependencies FROM descriptor"))reads.push({kind:"metadata",id:String(args[0])})
      if(s.includes("THEN data END AS data FROM descriptor"))reads.push({kind:"body",id:String(args[0])})
      return q.get(...args)
    },all:(...args)=>q.all(...args),run:(...args)=>q.run(...args)}
  }}
  const store=new Store(sql)
  const pin=(row:LedgerRecord):LocalResolvedLedgerPin=>({key:{kind:"ledger",store_id:store.reviews.storeID,session_id:row.session_id,record_id:row.id},
    revision:digest(row),representation:"ledger-original",resolution:{kind:"owner-key"}})
  const x=store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Shared X"})
  const hidden=store.record({session_id:"b",agent:"author"},undefined,{kind:"result",statement:"Private B"})
  function inject(id:string,session:string,statement:string,required:readonly LocalResolvedLedgerPin[]){
    const row:LedgerRecord={id,session_id:session,agent:"author",kind:"result",created_at:"2026-12-02T12:00:00.000Z",
      data:{statement,evidence_ids:[],artifact_refs:[],verification:"agent-reported; not independently validated by Loom",semantic_v1:syntheticMeaning(required)}}
    db.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)").run(id,null,session,"result",canonical(row))
    return row
  }
  const ca=inject("dependent-a","a","Independent A",[pin(x)])
  const cc=inject("dependent-c","c","Independent C",[pin(x)])
  const cb=inject("withheld-c","c","Private B-dependent C",[pin(hidden),pin(x)])
  try{
    const run=async()=>{
      reads.length=0
      const o=owner([resource("b")])
      const final:{resources:readonly string[];sha:string}[]=[]
      const base=o.authority.assertNative.bind(o.authority)
      const read=await prepareCurrentLedgerRead(store,{...o.authority,assertBasis(){},
        assertNative(req){base(req);if(req.metadata.view_sha256)final.push({resources:req.resources,sha:req.metadata.view_sha256})}},signal(),"current-location",0)
      const rows=read.candidates.map(c=>({statement:c.record.data.statement,basis:c.basis.map(p=>p.key.kind==="ledger"?p.key.record_id:p.key.kind)}))
      expect(rows.map(r=>r.statement).sort()).toEqual(["Independent A","Independent C","Shared X"])
      expect(rows.filter(r=>r.statement!=="Shared X").every(r=>r.basis.includes(x.id))).toBe(true)
      expect(reads.some(r=>r.id===hidden.id)).toBe(false)
      expect(reads.some(r=>r.kind==="body"&&r.id===cb.id)).toBe(false)
      const content=JSON.stringify(rows)
      await read.release(content,0)
      expect(final[0]?.sha).toBe(createHash("sha256").update(content,"utf8").digest("hex"))
      expect(final[0]?.resources).not.toContain(resource("b"))
      expect(reads.some(r=>r.id===hidden.id||r.kind==="body"&&r.id===cb.id)).toBe(false)
      return {rows,final,calls:o.calls,work:read.budget.accounting()}
    }
    const before=await run()
    // Vary denied body, cardinality, dependency degree and relative order.
    db.query("DELETE FROM ledger WHERE id=?").run(hidden.id)
    db.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)").run(hidden.id,null,"b","result",canonical({...hidden,data:{...hidden.data,statement:"Different hidden text"}}))
    for(let i=0;i<12;i++)inject("hidden-"+i,"b","More private material "+i,[pin(x),pin(ca),pin(cc)])
    const after=await run()
    expect(after.rows).toEqual(before.rows)
    expect(after.final).toEqual(before.final)
    expect(after.calls).toEqual(before.calls)
    expect(after.work.recordCandidates).toBe(before.work.recordCandidates)
    expect(after.work.admittedVisits).toBe(before.work.admittedVisits)
    expect(after.work.preflightUnits).toBe(before.work.preflightUnits)
  }finally{db.close()}
})
test("changed pinned material before final assertion invalidates without release",async()=>{
  const f=fixture(["a"])
  try{
    const o=owner(),read=await prepareCurrentLedgerRead(f.store,{...o.authority,assertBasis(){}},signal(),"current-location",0)
    const record=read.candidates[0]!.record
    f.db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({...record,data:{...record.data,statement:"Changed"}}),record.id)
    const calls=o.calls.length
    await expect(read.release("{}",0)).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(o.calls.length).toBe(calls)
  }finally{f.db.close()}
})

test("domain admits only complete designated controlled originals",async()=>{
  const f=fixture([]),o=owner(),abort=signal()
  try{
    const row=f.store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Request"})
    const pin=pinOf(f.store,row)
    const claim={record:pin.key,revision:pin.revision,slot:0}
    const source=new ControlledTaskFixture(claim,claim)
    const actual:NativeReadInvocation={invocation,location:{directory:"/fixture",project_id:"fixture",workspace_id:null,state_path:"/fixture/ledger.sqlite"},
      codemode:false,purpose:"history",signal:abort}
    const storeID=f.store.reviews.storeID,resource="fixture:controlled"
    let mode:"absent"|"complete"|"incomplete"="absent"
    const authority={...o.authority,assertBasis(){},controlledTask:{resource,async read(){
      const portion=source.readDesignated("rollback",actual,storeID)
      if(!portion)return undefined
      return [mode==="complete"?portion:{...portion,publicEvents:portion.publicEvents.map(({namespace,...event})=>event)}]
    }}}
    for(const next of ["absent","incomplete","complete"] as const){
      mode=next
      if(next==="incomplete")source.designate("rollback",actual,storeID)
      const read=await prepareExactLedgerRead(f.store,authority,abort,pin,0)
      if(next==="complete"){
        expect(read.resources).toContain(resource)
        expect([...read.controlledByPlan.values()].flat().map(result=>result.state)).toEqual(["resolved"])
        expect([...read.controlledOriginalsByPlan.values()].flat(2)).toEqual(source.readDesignated("rollback",actual,storeID)!.publicEvents)
      }else{
        expect(read.resources).not.toContain(resource)
        expect(read.controlledByPlan.size).toBe(0)
        expect(read.controlledOriginalsByPlan.size).toBe(0)
      }
      expect(await read.release("{}",0)).toBe("{}")
    }
  }finally{f.db.close()}
})

test("domain admits a cited cross-portion mandate only with its designated current target",async()=>{
  const f=fixture([]),o=owner()
  try{
    const row=f.store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Request"})
    const pin=pinOf(f.store,row),claim={record:pin.key,revision:pin.revision,slot:0}
    const other=f.store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Inventory"})
    const otherPin=pinOf(f.store,other),inventoryClaim={record:otherPin.key,revision:otherPin.revision,slot:0}
    const actual:NativeReadInvocation={invocation,location:{directory:"/fixture",project_id:"fixture",workspace_id:null,state_path:"/fixture/ledger.sqlite"},
      codemode:false,purpose:"history",signal:signal()}
    const source=new ControlledTaskFixture(claim,claim,undefined,inventoryClaim)
    source.designate("rollback",actual,f.store.reviews.storeID)
    source.designate("inventory",actual,f.store.reviews.storeID)
    let target:"rollback"|"inventory"="rollback",include=true,current=true
    const authority={...o.authority,assertBasis(){},controlledTask:{resource:"fixture:controlled",async read(){
      const rollback=source.readDesignated("rollback",actual,f.store.reviews.storeID)!
      const inventory=source.readDesignated("inventory",actual,f.store.reviews.storeID)!
      inventory.history.versions=inventory.history.versions.slice(0,1);inventory.history.currentVersion=1
      inventory.publicEvents=inventory.publicEvents.slice(0,1)
      const grant=rollback.history.versions[1]!.event
      if(grant.kind!=="mandate")throw new Error("missing grant")
      if(target==="inventory")grant.mandate={...grant.mandate,...inventory.history.scope}
      rollback.publicEvents=rollback.history.versions.map(({version,event})=>({namespace:rollback.history.namespace,
        task:rollback.history.task,criterion:rollback.history.scope.criterion,portion:rollback.history.scope.portion,version,event:structuredClone(event)}))
      return [{...rollback,current:()=>true},...(include?[{...inventory,current:()=>current}]:[])]
    }}}
    for(const expected of ["rollback","inventory"] as const){
      target=expected
      const read=await prepareCurrentLedgerRead(f.store,authority,signal(),"current-location",0)
      expect([...read.controlledByPlan.values()].flat().map(x=>x.state)).toEqual(expected==="rollback"?["resolved","outstanding"]:["outstanding","outstanding"])
      const events=[...read.controlledOriginalsByPlan.values()].flat(2)
      expect(events.find(x=>x.event.kind==="mandate")?.event).toEqual((await authority.controlledTask.read())[0]!.publicEvents[1]!.event)
      await read.release("{}",0)
    }
    include=false
    const absent=await prepareCurrentLedgerRead(f.store,authority,signal(),"current-location",0)
    expect(absent.controlledByPlan.size).toBe(0)
    include=true;current=false
    const hidden=await prepareCurrentLedgerRead(f.store,authority,signal(),"current-location",0)
    expect(hidden.controlledByPlan.size).toBe(0)
    current=true
    const staged=await prepareCurrentLedgerRead(f.store,authority,signal(),"current-location",0)
    current=false
    await expect(staged.release("{}",0)).rejects.toBeInstanceOf(SemanticReadInvalidated)
  }finally{f.db.close()}
})

test("history renders designated portion guidance and exact original request",async()=>{
  const f=fixture([]),o=owner(),abort=signal(),registry=new SemanticAcknowledgements()
  try{
    const row=f.store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Orchard rollback request"})
    const pin=pinOf(f.store,row),claim={record:pin.key,revision:pin.revision,slot:0}
    const source=new ControlledTaskFixture(claim,claim)
    const actual:NativeReadInvocation={invocation,location:{directory:"/fixture",project_id:"fixture",workspace_id:null,state_path:"/fixture/ledger.sqlite"},
      codemode:false,purpose:"history",signal:abort}
    const context={actor:{session_id:invocation.sessionID,agent:invocation.agent},message_id:invocation.messageID,
      call_id:invocation.callID,store_instance_id:registry.instance,location:actual.location}
    const storeID=f.store.reviews.storeID
    source.designate("rollback",actual,storeID)
    source.designate("inventory",actual,storeID)
    let include=true
    const authority={...o.authority,assertBasis(){},controlledTask:{resource:"fixture:controlled",async read(){
      return include?["rollback","inventory"].flatMap(portion=>{
        const found=source.readDesignated(portion as "rollback"|"inventory",actual,storeID)
        return found?[found]:[]
      }):undefined
    }}}
    const query={operation:"discover",question:"Orchard rollback request"}
    const result=JSON.parse(await executeSemanticHistory(f.store,registry,context,authority,abort,query)).result
    expect(result.view.intent.text).toBe(row.data.statement)
    expect(result.view.intent.basis).toEqual(claim)
    expect(result.view.intent.qualification).toContain("Resolved by orchard-owner")
    expect(result.view.intent.qualification).toContain("Admitted uncovered work remains actionable")
    const events=result.view.intent.qualification.split("\n").filter((line:string)=>line.startsWith("{")).map(JSON.parse)
    const expected=(portion:"rollback"|"inventory")=>{
      const scope={namespace:"t05",task:"orchard",criterion:claim,portion,subjectRevision:"subject-1",conditions:"controlled"}
      const mandate={...scope,id:`grant-${portion}`,version:"1",delegate:"orchard-owner",acts:["accept","dismiss"]}
      const base={namespace:"t05",task:"orchard",criterion:claim,portion}
      return [{...base,version:1,event:{kind:"commitment",scope}},
        {...base,version:2,event:{kind:"mandate",mandate}},
        ...(portion==="rollback"?[{...base,version:3,event:{kind:"act",act:{...scope,id:"accept-rollback",issuer:"orchard-owner",
          mandate:{id:"grant-rollback",version:"1"},kind:"accept",predecessors:[],
          support:{kind:"rationale",text:"Controlled rollback evidence checked."}}}}]:[])]
    }
    expect(events).toEqual([...expected("rollback"),...expected("inventory")])
    const markdown=await executeSemanticHistory(f.store,registry,context,authority,abort,{...query,response_format:"markdown"})
    expect(markdown).toContain("Admitted request and current guidance")
    expect(markdown).toContain("\n\nInert canonical JSON source event quotations:\n\n\\{")
    expect(markdown).not.toContain("\\u000aInert canonical JSON source event quotations")
    expect((decodeSemanticHistoryEnvelope(markdown,true).view as any).intent).toEqual(result.view.intent)
    source.withdraw("rollback")
    source.designate("rollback",actual,storeID)
    const changed=JSON.parse(await executeSemanticHistory(f.store,registry,context,authority,abort,query)).result
    expect(changed.view.intent.qualification).toContain("Current disposition is unconfirmed")
    expect(changed.view.intent.qualification).not.toContain("Resolved by orchard-owner")
    expect(changed.view.intent.qualification).toContain("Admitted uncovered work remains actionable")
    include=false
    const withheld=JSON.parse(await executeSemanticHistory(f.store,registry,context,authority,abort,query)).result
    expect(withheld.view.intent).toBeNull()
    expect(withheld.view.propositions).toEqual(result.view.propositions)
  }finally{f.db.close()}
})

test("controlled contribution is bound to final release and append",async()=>{
  for(const append of [false,true]) for(const changed of [false,true]){
    const f=fixture([])
    try{
      const o=owner(),resource="fixture:controlled",generation={value:1}
      const row=f.store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Synthetic a"})
      const pin=pinOf(f.store,row),claim={record:pin.key,revision:pin.revision,slot:0}
      const actual:NativeReadInvocation={invocation,location:{directory:"/fixture",project_id:"fixture",workspace_id:null,state_path:"/fixture/ledger.sqlite"},
        codemode:false,purpose:"history",signal:signal()}
      const source=new ControlledTaskFixture(claim,claim)
      source.designate("rollback",actual,f.store.reviews.storeID)
      const authority={...o.authority,assertBasis(){},
        controlledTask:{resource,async read(keys:any[]){
          if(!keys.some(key=>canonical(key)===canonical(claim)))return []
          const portion=source.readDesignated("rollback",actual,f.store.reviews.storeID)
          return portion?[{...portion,current:()=>generation.value===1&&portion.current()}]:[]
        }},
        async assertNative(request:any){o.authority.assertNative(request);if(changed&&request.metadata.view_sha256)generation.value++}}
      const read=await prepareCurrentLedgerRead(f.store,authority,signal(),"current-location",0)
      expect(read.resources).toContain(resource)
      let wrote=false
      const run=read.release("{}",0,append?{authorize:async()=>{},append:verify=>{verify();wrote=true}}:undefined)
      if(changed)await expect(run).rejects.toBeInstanceOf(SemanticReadInvalidated)
      else expect(await run).toBe("{}")
      expect(wrote).toBe(append&&!changed)
      expect(o.calls.at(-1)).toContain(resource)
    }finally{f.db.close()}
  }
})

test("controlled continuation replays the admitted basis, not just its verdict",async()=>{
  const f=fixture([]),registry=new SemanticAcknowledgements(),o=owner()
  const row=f.store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Synthetic a"})
  const pin=pinOf(f.store,row),claim={record:pin.key,revision:pin.revision,slot:0}
  const actual={actor:{session_id:invocation.sessionID,agent:invocation.agent},message_id:invocation.messageID,call_id:invocation.callID,
    store_instance_id:registry.instance,location:{directory:"/fixture",project_id:"fixture",workspace_id:null,state_path:"/fixture/ledger.sqlite"}}
  const ownerInvocation:NativeReadInvocation={invocation,location:actual.location,codemode:false,purpose:"history",signal:signal()}
  const source=new ControlledTaskFixture(claim,claim),changedSource=new ControlledTaskFixture(claim,claim)
  source.designate("inventory",ownerInvocation,f.store.reviews.storeID)
  changedSource.withdraw("inventory")
  changedSource.designate("inventory",ownerInvocation,f.store.reviews.storeID)
  let version=1,available=true,hidden=false,changedRequest=false
  const authority={...o.authority,assertBasis(){},controlledTask:{resource:"fixture:controlled",async read(keys:any[]){
    if(!available)return []
    if(!keys.some(key=>canonical(key)===canonical(claim)))return []
    const portion=(version===1?source:changedSource).readDesignated("inventory",ownerInvocation,f.store.reviews.storeID)
    if(!portion)return []
    const visible=changedRequest?{...portion,history:{...portion.history,request:{...claim,revision:"changed"}}}:portion
    const other={...visible,history:{...visible.history,scope:{...visible.history.scope,criterion:{...claim,revision:"hidden"}}},current:()=>false}
    return hidden?[visible,other]:[visible]
  }}}
  try{
    const content=await executeLocalReadSelection(f.store,registry,actual,authority,signal(),"current-location","Question",1,read=>({
      ordered:read.candidates.map(c=>({pin:c.pin,role:"significant"})),returnedTargets:[],
      intents:[{purpose:"continue-foundation",position:0}],serialize(tokens){return JSON.stringify(tokens)}
    }))
    const token=JSON.parse(content)[0] as string
    const resumed=await resumeLocalReadSelection(f.store,registry,actual,authority,signal(),token,"continue-foundation")
    try{
      expect([...resumed.read.controlledByPlan.values()].flat().map(x=>x.state)).toEqual(["outstanding"])
      expect(await resumed.read.release("{}",0)).toBe("{}")
    }finally{resumed.releaseBinding()}
    hidden=true
    const sibling=await resumeLocalReadSelection(f.store,registry,actual,authority,signal(),token,"continue-foundation")
    try{expect(await sibling.read.release("{}",0)).toBe("{}")}finally{sibling.releaseBinding()}
    changedRequest=true
    await expect(resumeLocalReadSelection(f.store,registry,actual,authority,signal(),token,"continue-foundation")).rejects.toBeInstanceOf(SemanticReadInvalidated)
    changedRequest=false
    version=2
    const changed=await prepareCurrentLedgerRead(f.store,authority,signal(),"current-location",0)
    expect([...changed.controlledByPlan.values()].flat().map(x=>x.state)).toEqual(["outstanding"])
    await expect(resumeLocalReadSelection(f.store,registry,actual,authority,signal(),token,"continue-foundation")).rejects.toBeInstanceOf(SemanticReadInvalidated)
    version=1;available=false
    await expect(resumeLocalReadSelection(f.store,registry,actual,authority,signal(),token,"continue-foundation")).rejects.toBeInstanceOf(SemanticReadInvalidated)
    const empty=await executeLocalReadSelection(f.store,registry,actual,authority,signal(),"current-location","Question",1,read=>({
      ordered:read.candidates.map(c=>({pin:c.pin,role:"significant"})),returnedTargets:[],
      intents:[{purpose:"continue-foundation",position:0}],serialize(tokens){return JSON.stringify(tokens)}
    }))
    available=true
    await expect(resumeLocalReadSelection(f.store,registry,actual,authority,signal(),JSON.parse(empty)[0],"continue-foundation")).rejects.toBeInstanceOf(SemanticReadInvalidated)
  }finally{registry.clear();f.db.close()}
})

test("returned page recording replays controlled basis before the real Store append",async()=>{
  const f=producerFixture(),registry=new SemanticAcknowledgements()
  const actor={session_id:"t03-author",agent:"author"}
  const inv={sessionID:actor.session_id,agent:actor.agent,messageID:"message",callID:"call"}
  const actual={actor,message_id:inv.messageID,call_id:inv.callID,store_instance_id:registry.instance,
    location:{directory:f.project,project_id:"t03-local",workspace_id:null,state_path:f.path}}
  const claim={record:f.sourcePin.key,revision:f.sourcePin.revision,slot:0}
  const ownerInvocation:NativeReadInvocation={invocation:inv,location:actual.location,codemode:false,purpose:"history",signal:signal()}
  const source=new ControlledTaskFixture(claim,claim),changedSource=new ControlledTaskFixture(claim,claim)
  source.designate("rollback",ownerInvocation,f.store.reviews.storeID)
  changedSource.withdraw("rollback")
  changedSource.designate("rollback",ownerInvocation,f.store.reviews.storeID)
  let version=1,available=true,generation=1,changeFinal=false
  let pauseFinal:undefined|(()=>Promise<void>)
  const authority={invocation:inv,limits,inventoryResources:[f.path],assertRoute(){},assertAudience(){},assertSession(){},
    assertBasis(){},async assertNative(request:any){if(request.metadata.view_sha256){
      if(changeFinal)generation++
      if(pauseFinal)await pauseFinal()
     }},
     controlledTask:{resource:"fixture:controlled",async read(keys:any[]){
       if(!available)return []
       if(!keys.some(key=>canonical(key)===canonical(claim)))return []
       const captured=generation
       const portion=(version===1?source:changedSource).readDesignated("rollback",ownerInvocation,f.store.reviews.storeID)
       return portion?[{...portion,current:()=>generation===captured&&portion.current()}]:[]
     }}}
  const writer={...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
    assertWrite(){},assertPageWrite(){},assertAcknowledgement(){}}
  try{
    const makeRef=async(scope:"current-location"|"current-session"="current-location",kind:"claim"|"source"="claim")=>{
      const content=await executeLocalReadSelection(f.store,registry,actual,authority,signal(),scope,"Question",1,read=>{
        const pin=read.candidates[0]!.pin
        const target=kind==="claim"?{kind:"claim" as const,claim:{record:pin.key,revision:pin.revision,slot:0}}:{kind:"source" as const,pin}
        return {ordered:[{pin,role:"significant" as const}],returnedTargets:[{purpose:"record-reference" as const,target}],
          intents:[{purpose:"record-reference" as const,target}],serialize:tokens=>JSON.stringify(tokens)}
      })
      return {kind:"returned",target_kind:kind,handle:JSON.parse(content)[0]}
    }
    const record=async(ref:unknown,source?:unknown)=>{
      const s=signal()
      return executeSemanticRecord(f.store,registry,actual,()=>undefined,{kind:"concern",statement:"Recorded",
        semantic:{version:1,relations:[{kind:"addresses",target:ref,scope:"fixture"}],...(source?{evidence:[{ref:source,role:"citation"}]}:{})}},writer,s,
        (refs,admission)=>preparePageRecording(f.store,authority,s,refs,admission),authority)
    }
    available=false
    const emptyParent=await makeRef()
    available=true
    const second=await makeRef("current-session","source"),before=count(f.db)
    await expect(record(emptyParent,second)).rejects.toThrow()
    expect(count(f.db)).toBe(before)
    const ref=await makeRef()
    version=2
    await expect(record(ref)).rejects.toThrow()
    expect(count(f.db)).toBe(before)
    version=1;available=false
    await expect(record(ref)).rejects.toThrow()
    expect(count(f.db)).toBe(before)
    available=true;changeFinal=true
    await expect(record(ref)).rejects.toThrow()
    expect(count(f.db)).toBe(before)
    changeFinal=false
    let entered!:()=>void, resume!:()=>void
    const reached=new Promise<void>(resolve=>{entered=resolve})
    const gate=new Promise<void>(resolve=>{resume=resolve})
    pauseFinal=async()=>{entered();await gate}
    const outcome=record(ref).then(()=>({error:undefined}),error=>({error}))
    try{
      await Promise.race([reached,outcome.then(()=>{throw new Error("record completed before final assertion paused")})])
      generation++
    }finally{resume()}
    expect((await outcome).error).toBeInstanceOf(SemanticReadInvalidated)
    expect(count(f.db)).toBe(before)
    pauseFinal=undefined
    await record(ref,second)
    expect(count(f.db)).toBe(before+1)
  }finally{registry.clear();f.close()}
},15000)

test("page recording keeps controlled support scoped to each published parent plan",async()=>{
 for(const scenario of ["stable","changed-x","wrong-slot","absent"] as const){
  const f=producerFixture(),registry=new SemanticAcknowledgements()
  const actor={session_id:"t03-author",agent:"author"}
  const inv={sessionID:actor.session_id,agent:actor.agent,messageID:"message",callID:"call"}
  const actual={actor,message_id:inv.messageID,call_id:inv.callID,store_instance_id:registry.instance,
    location:{directory:f.project,project_id:"t03-local",workspace_id:null,state_path:f.path}}
  const x=f.store.record({session_id:"x",agent:"author"},undefined,{kind:"result",statement:"Synthetic X"})
  const s=f.store.record({session_id:"s",agent:"author"},undefined,{kind:"result",statement:"Synthetic S"})
  const xp=pinOf(f.store,x),sp=pinOf(f.store,s),tp=f.sourcePin
  const claim=(pin:LocalResolvedLedgerPin)=>({record:pin.key,revision:pin.revision,slot:0})
  const ownerInvocation:NativeReadInvocation={invocation:inv,location:actual.location,codemode:false,purpose:"history",signal:signal()}
  const xSource=new ControlledTaskFixture(claim(xp),claim(xp))
  const sSource=new ControlledTaskFixture(claim(sp),claim(sp),scenario==="wrong-slot"?{...claim(tp),slot:1}:claim(tp))
  xSource.designate("rollback",ownerInvocation,f.store.reviews.storeID)
  sSource.designate("rollback",ownerInvocation,f.store.reviews.storeID)
  const authority={invocation:inv,limits,inventoryResources:[f.path],assertRoute(){},assertAudience(){},assertSession(){},
    assertBasis(){},assertNative(){},
    controlledTask:{resource:"fixture:controlled",async read(keys:readonly any[]){
      return keys.flatMap(key=>{
        const id=key.record.record_id
        if(id!==x.id&&id!==s.id)return []
        if(id===s.id&&scenario==="absent")return []
        const expected=id===x.id?claim(xp):claim(sp)
        if(canonical(key)!==canonical(expected))return []
        const portion=(id===x.id?xSource:sSource).readDesignated("rollback",ownerInvocation,f.store.reviews.storeID)
        return portion?[portion]:[]
      })
    }}}
  const writer={...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
    assertWrite(){},assertPageWrite(){},assertAcknowledgement(){}}
  try{
    const snapshots:(readonly (string|null)[])[]=[]
    let xChanged=false
    const select=async(scope:ReturnType<typeof localReadScope>,kind:"claim"|"source",exactRoots?:readonly LocalResolvedLedgerPin[])=>{
      const content=await executeLocalReadSelection(f.store,registry,actual,authority,signal(),scope,"Question",1,read=>{
        const withheld=kind==="source"&&(scenario==="wrong-slot"||scenario==="absent")
        expect([...read.controlledByPlan.values()].map(results=>results.map(result=>[result.scope.criterion.record.record_id,result.state])))
          .toEqual(withheld?[]:kind==="claim"?[[[x.id,xChanged?"unknown":"resolved"]]]:[[[s.id,"resolved"]]])
        const basis=read.selectionBasis.controlledBasisByPlan
        if(withheld){
          expect(basis).toBeUndefined()
          expect(read.controlledBasisByPlan.size).toBe(0)
          expect(read.controlledRequestByPlan.size).toBe(0)
          expect(read.controlledOriginalsByPlan.size).toBe(0)
          expect(read.resources).not.toContain("fixture:controlled")
          snapshots.push([])
        }else{
          expect(basis).toBeDefined()
          snapshots.push([...basis!])
          expect(basis!.map(value=>value!==null)).toEqual(kind==="claim"?[true,false]:[true])
          const [controlled]=read.controlledBasisByPlan.values()
          expect(basis).toEqual(kind==="claim"?[controlled,null]:[controlled])
          expect(read.resources).toContain("fixture:controlled")
        }
        const candidate=read.candidates.find(c=>c.pin.key.record_id===tp.key.record_id)
        expect(candidate).toBeDefined()
        const pin=candidate!.pin
        const target=kind==="claim"?{kind:"claim" as const,claim:claim(pin)}:{kind:"source" as const,pin}
        return {ordered:[{pin,role:"significant"}],returnedTargets:[{purpose:"record-reference",target}],
          intents:[{purpose:"record-reference",target}],serialize:tokens=>JSON.stringify(tokens)}
      },exactRoots?{exactRoots}:undefined)
      return {kind:"returned",target_kind:kind,handle:JSON.parse(content)[0]}
    }
    const a=await select("current-session","claim",[xp])
    const b=await select(localReadScope({kind:"domains",domains:[
      {kind:"session",session_id:actor.session_id},{kind:"session",session_id:"s"}]}),"source")
    expect(snapshots[0]![0]).not.toBe(snapshots[1]![0])
    const before=count(f.db),abort=signal()
    if(scenario==="changed-x"){
      xSource.withdraw("rollback")
      xSource.designate("rollback",ownerInvocation,f.store.reviews.storeID)
      xChanged=true
      await select("current-session","claim",[xp])
      expect(snapshots[2]![0]).not.toBe(snapshots[0]![0])
    }
    const record=executeSemanticRecord(f.store,registry,actual,()=>undefined,{kind:"concern",statement:"Recorded",
      semantic:{version:1,relations:[{kind:"addresses",target:a,scope:"fixture"}],evidence:[{ref:b,role:"citation"}]}},writer,abort,
      (refs,admission)=>preparePageRecording(f.store,authority,abort,refs,admission),authority)
    if(scenario==="changed-x")await expect(record).rejects.toBeInstanceOf(SemanticReadInvalidated)
    else await record
    expect(count(f.db)).toBe(before+(scenario==="changed-x"?0:1))
  }finally{registry.clear();f.close()}
 }
},15000)

test("controlled request requires a consistent admitted exact original",async()=>{
  const f=fixture([]),o=owner(),resource="fixture:controlled"
  try{
    const row=f.store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Synthetic a"})
    const pin=pinOf(f.store,row),claim={record:pin.key,revision:pin.revision,slot:0}
    const actual:NativeReadInvocation={invocation,location:{directory:"/fixture",project_id:"fixture",workspace_id:null,state_path:"/fixture/ledger.sqlite"},
      codemode:false,purpose:"history",signal:signal()}
    for(const mode of ["valid","missing","revision","slot","inconsistent"] as const){
      const request=mode==="revision"?{...claim,revision:"wrong"}:mode==="slot"?{...claim,slot:99}:claim
      const source=new ControlledTaskFixture(claim,request)
      const second=new ControlledTaskFixture(claim,{...claim,slot:99})
      source.designate("rollback",actual,f.store.reviews.storeID)
      second.designate("inventory",actual,f.store.reviews.storeID)
      const authority={...o.authority,assertBasis(){},controlledTask:{resource,async read(keys:any[]){
        if(!keys.some(key=>canonical(key)===canonical(claim)))return []
        const portion=source.readDesignated("rollback",actual,f.store.reviews.storeID)!
        // Exercise a malformed external source despite its declared interface.
        const first=mode==="missing"?{...portion,history:{...portion.history,request:undefined} as unknown as typeof portion.history}:portion
        return mode==="inconsistent"?[first,second.readDesignated("inventory",actual,f.store.reviews.storeID)!]:[first]
      }}}
      const read=await prepareCurrentLedgerRead(f.store,authority,signal(),"current-location",0)
      if(mode==="valid"){
        expect(read.resources).toContain(resource)
        const [resolved]=read.controlledRequestByPlan.values()
        expect(resolved?.key).toEqual({record:read.candidates[0]!.pin.key,revision:read.candidates[0]!.pin.revision,slot:0})
        const statement=read.candidates[0]!.record.data.statement
        if(typeof statement!=="string")throw new Error("fixture statement missing")
        expect(resolved?.text).toBe(statement)
      }else{
        expect(read.resources).not.toContain(resource)
        expect(read.controlledByPlan.size).toBe(0)
        expect(read.controlledBasisByPlan.size).toBe(0)
        expect(read.controlledRequestByPlan.size).toBe(0)
      }
      await read.release("{}",0)
    }
  }finally{f.db.close()}
})

test("unmatched controlled criterion contributes no final resource",async()=>{
  const f=fixture([])
  try{
    const o=owner(),resource="fixture:controlled"
    const row=f.store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Synthetic a"})
    const pin=pinOf(f.store,row),claim={record:pin.key,revision:pin.revision,slot:0}
    const actual:NativeReadInvocation={invocation,location:{directory:"/fixture",project_id:"fixture",workspace_id:null,state_path:"/fixture/ledger.sqlite"},
      codemode:false,purpose:"history",signal:signal()}
    const source=new ControlledTaskFixture({...claim,revision:"different"},claim)
    source.designate("rollback",actual,f.store.reviews.storeID)
    const authority={...o.authority,assertBasis(){},controlledTask:{resource,async read(keys:any[]){
      expect(keys).toEqual([claim])
      const portion=source.readDesignated("rollback",actual,f.store.reviews.storeID)
      return portion?[{...portion,current:()=>false}]:[]
    }}}
    const read=await prepareCurrentLedgerRead(f.store,authority,signal(),"current-location",0)
    expect(read.resources).not.toContain(resource)
    expect(await read.release("{}",0)).toBe("{}")
    expect(o.calls.at(-1)).not.toContain(resource)
  }finally{f.db.close()}
})

test("controlled support uses only exact claim slots admitted in the same plan",async()=>{
  const db=new Database(":memory:"),store=new Store(db)
  try{
    const actor={session_id:"a",agent:"author"}
    const support=store.record(actor,undefined,{kind:"result",statement:"Support"})
    const observation=store.observe(actor,undefined,{statement:"Observation"})
    const pin=(row:LedgerRecord):LocalResolvedLedgerPin=>({key:{kind:"ledger",store_id:store.reviews.storeID,session_id:row.session_id,record_id:row.id},
      revision:digest(row),representation:"ledger-original",resolution:{kind:"owner-key"}})
    const root:LedgerRecord={id:"root",session_id:"a",agent:"author",kind:"result",created_at:"2026-12-02T12:00:00.000Z",
      data:{statement:"Root",evidence_ids:[],artifact_refs:[],verification:"agent-reported; not independently validated by Loom",semantic_v1:syntheticMeaning([pin(support),pin(observation)])}}
    db.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)").run(root.id,null,"a","result",canonical(root))
    const claim=(row:LedgerRecord,slot=0)=>({record:pin(row).key,revision:pin(row).revision,slot})
    const good=claim(support),o=owner()
    const actual:NativeReadInvocation={invocation,location:{directory:"/fixture",project_id:"fixture",workspace_id:null,state_path:"/fixture/ledger.sqlite"},
      codemode:false,purpose:"history",signal:signal()}
    for(const [basis,expected] of [[good,["resolved"]],[{...good,revision:"wrong"},[]],[claim(support,1),[]],[claim(observation),[]]] as const){
      const source=new ControlledTaskFixture(claim(root),claim(root),basis)
      source.designate("rollback",actual,store.reviews.storeID)
      const authority={...o.authority,assertBasis(){},assertObservation(){},controlledTask:{resource:"fixture:controlled",async read(keys:readonly any[]){
        expect(keys).toEqual([claim(root)])
        const portion=source.readDesignated("rollback",actual,store.reviews.storeID)
        return portion?[portion]:[]
      }}}
      const read=await prepareExactLedgerRead(store,authority,signal(),pin(root),0)
      expect([...read.controlledByPlan.values()].flat().map(result=>result.state)).toEqual([...expected])
      await read.release("{}",0)
    }
    const other=store.record(actor,undefined,{kind:"result",statement:"Other parent"})
    const rootSource=new ControlledTaskFixture(claim(root),claim(root),good)
    const otherSource=new ControlledTaskFixture(claim(other),claim(other),good)
    rootSource.designate("rollback",actual,store.reviews.storeID)
    otherSource.designate("rollback",actual,store.reviews.storeID)
    const authority={...o.authority,assertBasis(){},assertObservation(){},controlledTask:{resource:"fixture:controlled",async read(keys:readonly any[]){
      if(keys.length!==1)return undefined
      const source=canonical(keys[0])===canonical(claim(root))?rootSource:
        canonical(keys[0])===canonical(claim(other))?otherSource:undefined
      const portion=source?.readDesignated("rollback",actual,store.reviews.storeID)
      return portion?[portion]:[]
    }}}
    const combined=await prepareCurrentLedgerRead(store,authority,signal(),"current-location",0,undefined,{exactRoots:[pin(root),pin(other)]})
    const states=[...combined.controlledByPlan.values()].flat().map(result=>[result.scope.criterion.record.record_id,result.state])
    expect(states).toContainEqual([root.id,"resolved"])
    expect(states.some(([id])=>id===other.id)).toBe(false)
    await combined.release("{}",0)
  }finally{db.close()}
})


test("evidence-bearing ordinary assessment retains its exact observation and eligible locator basis",async()=>{
  const db=new Database(":memory:"),store=new Store(db)
  try{
    const actor={session_id:"a",agent:"author"}
    const obs=store.observe(actor,undefined,{statement:"Synthetic observed result"})
    const locator="https://github.com/example/synthetic/commit/"+"a".repeat(40)
    const root=store.record(actor,undefined,{kind:"assessment",statement:"Synthetic assessment",verdict:"pass",evidence_ids:[obs.id],artifact_refs:[locator]})
    const o=owner(),observations:string[]=[],locators:string[]=[]
    const authority={...o.authority,assertBasis(){},assertObservation(_actor:unknown,_focus:unknown,id:string){observations.push(id)},
      assertArtifactReference(value:string){locators.push(value)}}
    const read=await prepareCurrentLedgerRead(store,authority,signal(),"current-location",0)
    const selected=read.candidates.find(c=>c.pin.key.record_id===root.id)
    expect(selected?.record.data.verdict).toBe("pass")
    expect(selected?.basis.map(p=>p.key.kind==="ledger"?p.key.record_id:p.key.kind).sort()).toEqual([obs.id,root.id].sort())
    expect(observations).toContain(obs.id)
    expect(locators).toContain(locator)
    await read.release(JSON.stringify({result:"controlled"}),0)
  }finally{db.close()}
})

test("unknown retained locator eligibility withholds only its whole dependent ordinary representation",async()=>{
  const db=new Database(":memory:"),store=new Store(db)
  try{
    const actor={session_id:"a",agent:"author"}
    store.record(actor,undefined,{kind:"result",statement:"Independent"})
    store.record(actor,undefined,{kind:"qa",statement:"Private locator basis",verdict:"pass",artifact_refs:["synthetic:unknown"]})
    const o=owner()
    const read=await prepareCurrentLedgerRead(store,{...o.authority,assertBasis(){}},signal(),"current-location",0)
    expect(read.candidates.map(c=>c.record.data.statement)).toEqual(["Independent"])
    await read.release("{}",0)
  }finally{db.close()}
})

test("explicit local domain request admits only those identities; unsupported mixed owner scope does not narrow",async()=>{
  const f=fixture(["a","b","c"])
  try{
    const o=owner()
    const scope=localReadScope({kind:"domains",domains:[{kind:"session",session_id:"c"},{kind:"session",session_id:"a"}]})
    const read=await prepareCurrentLedgerRead(f.store,{...o.authority,assertBasis(){}},signal(),scope,0)
    expect(read.candidates.map(c=>c.record.session_id)).toEqual(["a","c"])
    expect(o.lookups).toEqual(["a","c"])
    await read.release("{}",0)
    expect(o.calls.flat()).not.toContain(resource("b"))
    expect(()=>localReadScope({kind:"domains",domains:[{kind:"session",session_id:"a"},{kind:"repository",locator:"https://github.com/example/synthetic"}]})).toThrow(SemanticReaderUnavailable)
    expect(()=>localReadScope({kind:"domains",domains:[{kind:"session",session_id:"a"},{kind:"session",session_id:"a"}]})).toThrow(SemanticReaderUnavailable)
  }finally{f.db.close()}
})

// The actual final native check can be interactive. A local original
// replaced while it is pending cannot silently become the old result.
test("mutation during final permission wait invalidates the complete current material",async()=>{
  const f=fixture(["a"])
  try{
    const o=owner()
    let record:LedgerRecord|undefined
    const read=await prepareCurrentLedgerRead(f.store,{...o.authority,assertBasis(){},assertNative(request){
      if(request.metadata.view_sha256&&record)f.db.query("UPDATE ledger SET data=? WHERE id=?")
        .run(canonical({...record,data:{...record.data,statement:"Changed during final"}}),record.id)
    }},signal(),"current-location",0)
    record=read.candidates[0]!.record
    await expect(read.release("{}",0)).rejects.toBeInstanceOf(SemanticReadInvalidated)
  }finally{f.db.close()}
})
test("lower lane can use only finished higher reservation and cannot consume final revalidation capacity",()=>{
  const b=new SemanticReadBudget(signal(),limits)
  b.reserveRevalidation({candidates:4,storedBytes:8,units:4,visits:4})
  b.reserveFinal(["a"],0)
  b.allocateLanes({significant:{candidates:4,visits:4},dependencies:{candidates:1,visits:1},subject:{candidates:1,visits:1},chronology:{candidates:1,visits:1}})
  b.candidate("significant",1,4,1)
  b.finishLane("significant");b.transferUnused("significant","dependencies")
  b.candidate("dependencies",4,4,4)
  b.revalidation(2,1)
  expect(b.accounting().recordCandidates).toBe(6)
  expect(b.accounting().storedBytes).toBe(10)
  expect(b.accounting().preflightUnits).toBe(1)
})
test("coherent empty admitted scope is insufficient, not unresolved admission",async()=>{
  const f=fixture([])
  try{
    const o=owner(),read=await prepareCurrentLedgerRead(f.store,{...o.authority,assertBasis(){}},signal(),"current-session",0)
    expect(read.status).toBe("insufficient")
    await read.release("{}",0)
  }finally{f.db.close()}
})


test("exact independent ordinary original resolves scoped observation without scanning Session and refuses a required exact dependency indivisibly",async()=>{
  const db=new Database(":memory:"),store=new Store(db)
  try{
    const actor={session_id:"a",agent:"author"}
    const obs=store.observe(actor,undefined,{statement:"Exact observed basis"})
    const row=store.record(actor,undefined,{kind:"qa",statement:"Exact requested",verdict:"pass",evidence_ids:[obs.id]})
    const unrelated=store.record(actor,undefined,{kind:"result",statement:"Unrelated"})
    const pin:LocalResolvedLedgerPin={key:{kind:"ledger",store_id:store.reviews.storeID,session_id:"a",record_id:row.id},
      revision:digest(row),representation:"ledger-original",resolution:{kind:"owner-key"}}
    const o=owner(),authority={...o.authority,assertBasis(){},assertObservation(){}}
    const read=await prepareExactLedgerRead(store,authority,signal(),pin,0)
    expect(read.candidates.map(c=>c.record.id)).toEqual([row.id])
    expect(read.material.map(p=>p.key.kind==="ledger"?p.key.record_id:p.key.kind).sort()).toEqual([row.id,obs.id].sort())
    expect(o.calls.flat().every(r=>!r.includes(unrelated.id))).toBe(true)
    await read.release("{}",0)
    const denied=owner(["loom:evidence:discover:session:a:record:"+obs.id])
    await expect(prepareExactLedgerRead(store,{...denied.authority,assertBasis(){},assertObservation(){}},signal(),pin,0))
      .rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(denied.calls.flat().every(r=>!r.includes(unrelated.id))).toBe(true)
    expect(denied.calls.filter(call=>call.includes("loom:evidence:discover:session:a:record:"+obs.id)).length).toBe(1)
  }finally{db.close()}
})


test("standalone original origin binds exact stream, target, purpose and recipient, reauthorizes without unrelated discovery",async()=>{
  const db=new Database(":memory:"),store=new Store(db),registry=new SemanticAcknowledgements()
  try{
    const row=store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Exact standalone"})
    store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Unrelated"})
    const pin:LocalResolvedLedgerPin={key:{kind:"ledger",store_id:store.reviews.storeID,session_id:"a",record_id:row.id},revision:digest(row),
      representation:"ledger-original",resolution:{kind:"owner-key"}}
    const actual={actor:{session_id:invocation.sessionID,agent:invocation.agent},message_id:invocation.messageID,call_id:invocation.callID,
      store_instance_id:registry.instance,location:{directory:"/fixture",project_id:"fixture",workspace_id:null,state_path:"/fixture/ledger.sqlite"}}
    const o=owner(),authority={...o.authority,assertBasis(){}}
    const streamHash=createHash("sha256").update(canonical(row),"utf8").digest("hex")
    const content=await executeExactReadSelection(store,registry,actual,authority,signal(),pin,2,read=>({
      stream_sha256:streamHash,from:0,to:1,
      intents:[{purpose:"original-next",offset:1,fragment_bound:8192},{purpose:"record-reference",target:{kind:"source",pin:read.candidates[0]!.pin}}],
      serialize:tokens=>JSON.stringify({tokens})
    }))
    const [next,ref]=JSON.parse(content).tokens as string[]
    const count=o.calls.length
    await expect(resumeExactContinuation(store,registry,actual,authority,signal(),ref!,()=>true)).rejects.toBeInstanceOf(SemanticReadInvalidated)
    await expect(resumeLocalReadSelection(store,registry,actual,authority,signal(),next!,"continue-foundation")).rejects.toBeInstanceOf(SemanticReadInvalidated)
    expect(o.calls.length).toBe(count)
    const resumed=await resumeExactContinuation(store,registry,actual,authority,signal(),next!,(read,origin)=>
      read.candidates[0]?.pin.revision===origin.representation_sha256&&origin.stream_sha256===streamHash)
    try{expect(resumed.intent).toEqual({purpose:"original-next",offset:1,fragment_bound:8192});await resumed.read.release("{}",0)}
    finally{resumed.releaseBinding()}
    const borrowed=await resumeExactOrigin(store,registry,actual,authority,signal(),ref!,"record-reference",(_,origin)=>origin.stream_sha256===streamHash,"source")
    borrowed.releaseBinding()
    db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({...row,data:{...row.data,statement:"Changed"}}),row.id)
    await expect(resumeExactContinuation(store,registry,actual,authority,signal(),next!,()=>true)).rejects.toBeInstanceOf(SemanticReadInvalidated)
  }finally{registry.clear();db.close()}
})

// The origin and target are staged under one budget; their actual dependency
// resources are retained in the final union even when only the target is
// projected. A failed origin cannot be replaced by an independently found row.
test("standalone origin and targeted local selection share one final material union",async()=>{
  const db=new Database(":memory:"),store=new Store(db),registry=new SemanticAcknowledgements()
  try{
    const row=store.record({session_id:"a",agent:"author"},undefined,{kind:"result",statement:"Origin"})
    const other=store.record({session_id:"b",agent:"author"},undefined,{kind:"result",statement:"Target"})
    const pin:LocalResolvedLedgerPin={key:{kind:"ledger",store_id:store.reviews.storeID,session_id:"a",record_id:row.id},revision:digest(row),
      representation:"ledger-original",resolution:{kind:"owner-key"}}
    const actual={actor:{session_id:invocation.sessionID,agent:invocation.agent},message_id:invocation.messageID,call_id:invocation.callID,
      store_instance_id:registry.instance,location:{directory:"/fixture",project_id:"fixture",workspace_id:null,state_path:"/fixture/ledger.sqlite"}}
    const o=owner(),authority={...o.authority,assertBasis(){}}
    const streamHash=digest(row)
    const result=await executeExactReadSelection(store,registry,actual,authority,signal(),pin,1,()=>({
      stream_sha256:streamHash,from:0,to:1,intents:[{purpose:"expand",target:{kind:"source",pin},direction:"incoming",role:null,question:"Related work?",limit:8}],
      serialize:tokens=>JSON.stringify({tokens})
    }))
    const token=JSON.parse(result).tokens[0] as string, before=o.calls.length
    const budget=new SemanticReadBudget(signal(),limits)
    const origin=await stageExactOrigin(store,registry,actual,authority,budget,token,"expand",(record,origin)=>digest(record)===origin.stream_sha256)
    try{
      const target=await stageCurrentLedgerRead(store,authority,budget,localReadScope({kind:"domains",domains:[{kind:"session",session_id:"b"}]}))
      const read=await finishLocalLedgerRead(store,authority,budget.signal,target,0,undefined,undefined,[origin])
      expect(read.candidates.map(c=>c.record.id)).toEqual([other.id])
      expect(read.material.map(p=>p.key.kind==="ledger"?p.key.record_id:p.key.kind).sort()).toEqual([row.id,other.id].sort())
      await read.release("{}",0)
      expect(o.calls.slice(before).at(-1)).toContain("loom:evidence:discover:session:a:record:"+row.id)
      expect(o.calls.slice(before).at(-1)).toContain(resource("b"))
      expect(budget.accounting().permissionCalls).toBe(o.calls.length-before)
    }finally{origin.releaseBinding()}
  }finally{registry.clear();db.close()}
})


// Genuine ordinary Store records: observation X is shared supporting
// material, not a significant proposition or a primary foundation member.
function supportingPageFixture(){
  const db=new Database(":memory:"),store=new Store(db),registry=new SemanticAcknowledgements()
  const a={session_id:"a",agent:"author"},c={session_id:"c",agent:"reviewer"}
  const focus={action_id:store.create("Synthetic work","Shared observations",a).id}
  const x=store.observe(a,focus,{statement:"Shared observation X"})
  const y=store.observe(a,focus,{statement:"Other required observation Y"})
  const assessment=store.record(a,focus,{kind:"assessment",statement:"Assessment A",verdict:"pass",evidence_ids:[x.id,y.id]})
  const qa=store.record(c,focus,{kind:"qa",statement:"QA C",verdict:"pass",evidence_ids:[x.id]})
  const pin=(row:LedgerRecord):LocalResolvedLedgerPin=>({key:{kind:"ledger",store_id:store.reviews.storeID,session_id:row.session_id,record_id:row.id},
    revision:digest(row),representation:"ledger-original",resolution:{kind:"owner-key"}})
  const actual={actor:{session_id:invocation.sessionID,agent:invocation.agent},message_id:invocation.messageID,call_id:invocation.callID,
    store_instance_id:registry.instance,location:{directory:"/fixture",project_id:"fixture",workspace_id:null,state_path:"/fixture/ledger.sqlite"}}
  return {db,store,registry,x,y,assessment,qa,pin,actual}
}

test("T04.3 M01 explicitly returned supporting observation is a page-bound target, not an ordered member",async()=>{
  const f=supportingPageFixture()
  try{
    const o=owner(),authority={...o.authority,assertBasis(){},assertObservation(){}}
    const x=f.pin(f.x),target={kind:"source" as const,pin:x}
    const result=await executeLocalReadSelection(f.store,f.registry,f.actual,authority,signal(),"current-location","Shared evidence?",2,read=>{
      expect(read.candidates.map(c=>c.record.id)).toEqual([f.assessment.id,f.qa.id])
      expect(read.material).toContainEqual(x)
      expect(read.originals.find(original=>canonical(original.pin)===canonical(x))).toEqual({pin:x,record:f.x,claimSlots:0,required:[]})
      expect(read.originals.find(original=>canonical(original.pin)===canonical(f.pin(f.y)))?.required).toEqual([])
      expect(read.originals.find(original=>canonical(original.pin)===canonical(f.pin(f.assessment)))?.required).toEqual([x,f.pin(f.y)])
      expect(read.originals.find(original=>canonical(original.pin)===canonical(f.pin(f.qa)))?.required).toEqual([x])
      expect(read.originals).toHaveLength(4)
      return {
        ordered:read.candidates.map(c=>({pin:c.pin,role:"significant"})),
        returnedTargets:[{purpose:"inspect" as const,target},{purpose:"record-reference" as const,target}],
        intents:[{purpose:"inspect",target:x},{purpose:"record-reference",target}],
        serialize(tokens){return JSON.stringify({source:x,tokens})}
      }
    })
    const [inspect,reference]=JSON.parse(result).tokens as string[]
    expect(inspect).toMatch(/^sk1_[A-Za-z0-9_-]{32}$/)
    expect(reference).not.toBe(inspect)
    const beforeWrong=o.calls.length
    await expect(resumeLocalReadSelection(f.store,f.registry,f.actual,authority,signal(),reference!,"inspect")).rejects.toBeInstanceOf(SemanticReadInvalidated)
    await expect(resumeLocalReadSelection(f.store,f.registry,f.actual,authority,signal(),reference!,"record-reference","claim")).rejects.toBeInstanceOf(SemanticReadInvalidated)
    expect(o.calls.length).toBe(beforeWrong)
    const start=o.calls.length
    const resumed=await resumeLocalReadSelection(f.store,f.registry,f.actual,authority,signal(),inspect!,"inspect")
    try{
      expect(resumed.selection.ordered.map(m=>m.pin.key.record_id)).toEqual([f.assessment.id,f.qa.id])
      expect(resumed.read.candidates.map(m=>m.pin.key.record_id)).toEqual([f.assessment.id,f.qa.id])
      expect(resumed.intent).toEqual({purpose:"inspect",target:x})
      expect(resumed.selection.returnedTargets).toEqual([{purpose:"inspect",target},{purpose:"record-reference",target}])
      expect(resumed.read.material).toContainEqual(x)
      expect(resumed.read.material).toContainEqual(f.pin(f.y))
      const original=resumed.read.originals.find(item=>canonical(item.pin)===canonical(x))
      expect(original?.record).toEqual(f.x)
      expect(original?.claimSlots).toBe(0)
      expect(resumed.read.originals).toHaveLength(4)
      const output=JSON.stringify({source:original})
      expect(await resumed.read.release(output,0)).toBe(output)
      expect(o.calls.at(-1)).toEqual([...resumed.selection.resources])
      expect(o.calls.at(-1)).toContain(resource("c"))
      expect(resumed.read.budget.accounting().permissionCalls).toBe(o.calls.length-start)
      expect(o.calls.slice(start).flat().some(r=>r.includes(":record:"))).toBe(false)
    }finally{resumed.releaseBinding()}
    const referenceRead=await resumeLocalReadSelection(f.store,f.registry,f.actual,authority,signal(),reference!,"record-reference","source")
    try{
      expect(referenceRead.intent).toEqual({purpose:"record-reference",target})
      expect(referenceRead.read.originals.some(item=>canonical(item.pin)===canonical(x))).toBe(true)
      await referenceRead.read.release(JSON.stringify({reference:target}),0)
    }finally{referenceRead.releaseBinding()}
    // X and its original owner stay authorized when C is revoked, but the
    // parent page cannot detach its supporting inspection/reference from C.
    const denied=owner([resource("c")]),revoked={...denied.authority,assertBasis(){},assertObservation(){}}
    await expect(resumeLocalReadSelection(f.store,f.registry,f.actual,revoked,signal(),inspect!,"inspect")).rejects.toBeInstanceOf(SemanticReadInvalidated)
    await expect(resumeLocalReadSelection(f.store,f.registry,f.actual,revoked,signal(),reference!,"record-reference","source")).rejects.toBeInstanceOf(SemanticReadInvalidated)
    expect(denied.calls.flat().some(r=>r.includes(":record:"))).toBe(false)
    expect(denied.calls.some(call=>call.length===resumed.selection.resources.length)).toBe(false)
    const independent=await prepareExactLedgerRead(f.store,revoked,signal(),x,0)
    expect(independent.candidates.map(candidate=>candidate.record)).toEqual([f.x])
    await independent.release(JSON.stringify({source:independent.candidates[0]!.pin}),0)
  }finally{f.registry.clear();f.db.close()}
})


test("T04.3 M01 exact returned targets require real representation, revision, claim slot and declared purpose",async()=>{
  const f=supportingPageFixture()
  try{
    const x=f.pin(f.x),y=f.pin(f.y),a=f.pin(f.assessment)
    const source=(pin:LocalResolvedLedgerPin)=>({kind:"source" as const,pin})
    const claim=(pin:LocalResolvedLedgerPin,slot:number)=>({kind:"claim" as const,claim:{record:pin.key,revision:pin.revision,slot}})
    const offered=(purpose:LocalReturnedTarget["purpose"],target:LocalReturnedTarget["target"]):LocalReturnedTarget=>({purpose,target})
    const inspect=(pin:LocalResolvedLedgerPin):LocalReadIntent=>({purpose:"inspect",target:pin})
    const ref=(target:LocalReturnedTarget["target"]):LocalReadIntent=>({purpose:"record-reference",target})
    const wrongRevision={...x,revision:"f".repeat(64)}
    const forged={...x,key:{...x.key,record_id:"not-an-admitted-original"}}
    // Deliberately malformed runtime representation, not a valid pin type.
    const wrongRepresentation={...x,representation:"record-fields"} as unknown as LocalResolvedLedgerPin
    const cases:{name:string;targets:LocalReturnedTarget[];intent:LocalReadIntent}[]=[
      {name:"unreturned supporting dependency",targets:[offered("inspect",source(x))],intent:inspect(y)},
      {name:"unreturned ordered root",targets:[],intent:inspect(a)},
      {name:"fabricated original",targets:[offered("inspect",source(forged))],intent:inspect(forged)},
      {name:"wrong revision",targets:[offered("inspect",source(wrongRevision))],intent:inspect(wrongRevision)},
      {name:"wrong representation",targets:[offered("inspect",source(wrongRepresentation))],intent:inspect(wrongRepresentation)},
      {name:"wrong purpose",targets:[offered("inspect",source(x))],intent:ref(source(x))},
      {name:"observation is not a claim",targets:[offered("record-reference",claim(x,0))],intent:ref(claim(x,0))},
      {name:"unsupported claim slot",targets:[offered("record-reference",claim(a,1))],intent:ref(claim(a,1))},
      {name:"negative claim slot",targets:[offered("record-reference",claim(a,-1))],intent:ref(claim(a,-1))},
      {name:"claim is not inspect source",targets:[offered("inspect",claim(a,0))],intent:inspect(a)},
    ]
    for(const example of cases){
      const o=owner(),authority={...o.authority,assertBasis(){},assertObservation(){}}
      let serialized=false,final=false
      const attempt=executeLocalReadSelection(f.store,f.registry,f.actual,{...authority,assertNative(request){
        if(request.metadata.view_sha256)final=true
        return authority.assertNative(request)
      }},signal(),"current-location",example.name,1,read=>({
        ordered:read.candidates.map(candidate=>({pin:candidate.pin,role:"significant"})),
        returnedTargets:example.targets,intents:[example.intent],
        serialize(tokens){serialized=true;return JSON.stringify({tokens})}
      }))
      await expect(attempt).rejects.toBeInstanceOf(SemanticReaderUnavailable)
      expect({name:example.name,serialized,final}).toEqual({name:example.name,serialized:false,final:false})
    }
    // The existing owner descriptor exposes exactly slot zero for this
    // genuine ordinary assessment. No inference of a claim on observation X.
    const o=owner(),authority={...o.authority,assertBasis(){},assertObservation(){}}
    const target=claim(a,0)
    const content=await executeLocalReadSelection(f.store,f.registry,f.actual,authority,signal(),"current-location","Actual claim slot",1,read=>({
      ordered:read.candidates.map(candidate=>({pin:candidate.pin,role:"significant"})),
      returnedTargets:[offered("record-reference",target)],intents:[ref(target)],
      serialize(tokens){return JSON.stringify({target,tokens})}
    }))
    const token=JSON.parse(content).tokens[0] as string
    const resolved=await resumeLocalReadSelection(f.store,f.registry,f.actual,authority,signal(),token,"record-reference","claim")
    try{
      expect(resolved.intent).toEqual(ref(target))
      expect(resolved.read.originals.find(original=>canonical(original.pin)===canonical(a))?.claimSlots).toBe(1)
      await resolved.read.release(JSON.stringify({target}),0)
    }finally{resolved.releaseBinding()}
  }finally{f.registry.clear();f.db.close()}
})

test("T04.3 M01 supporting-original handles are not published when parent final authority is revoked",async()=>{
  const f=supportingPageFixture()
  try{
    const o=owner(),x=f.pin(f.x),target={kind:"source" as const,pin:x}
    const stages:string[]=[]
    let tokens:readonly string[]=[]
    let revoke=false
    const authority={...o.authority,assertBasis(){},assertObservation(){},assertNative(request:Parameters<LedgerReadAuthority["assertNative"]>[0]){
      o.authority.assertNative(request)
      if(request.metadata.view_sha256){
        stages.push("final")
        expect(request.resources).toContain(resource("c"))
        if(revoke)throw refusal()
      }
    }}
    const publish=()=>executeLocalReadSelection(f.store,f.registry,f.actual,authority,signal(),"current-location","Shared supporting observation",2,read=>({
      ordered:read.candidates.map(c=>({pin:c.pin,role:"significant"})),
      returnedTargets:[{purpose:"inspect",target},{purpose:"record-reference",target}],
      intents:[{purpose:"inspect",target:x},{purpose:"record-reference",target}],
      serialize(staged){
        tokens=[...staged]
        expect(()=>f.registry.borrowLocalSelection(f.actual,tokens[0]!,"inspect")).toThrow(SemanticReaderUnavailable)
        expect(()=>f.registry.borrowLocalSelection(f.actual,tokens[1]!,"record-reference","source")).toThrow(SemanticReaderUnavailable)
        return JSON.stringify({target,tokens})
      }
    }))
    revoke=true
    await expect(publish()).rejects.toBeInstanceOf(SemanticReadInvalidated)
    expect(stages).toEqual(["final"])
    expect(tokens).toHaveLength(2)
    expect(()=>f.registry.borrowLocalSelection(f.actual,tokens[0]!,"inspect")).toThrow(SemanticReaderUnavailable)
    expect(()=>f.registry.borrowLocalSelection(f.actual,tokens[1]!,"record-reference","source")).toThrow(SemanticReaderUnavailable)
    revoke=false
    await publish()
    const resumed=await resumeLocalReadSelection(f.store,f.registry,f.actual,authority,signal(),tokens[0]!,"inspect")
    try{
      revoke=true
      await expect(resumed.read.release(JSON.stringify({source:x}),0)).rejects.toBeInstanceOf(SemanticReadInvalidated)
      expect(stages).toEqual(["final","final","final"])
    }finally{resumed.releaseBinding()}
  }finally{f.registry.clear();f.db.close()}
})
