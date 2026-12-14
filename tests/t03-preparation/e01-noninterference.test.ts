import { expect,test } from "bun:test"
import { Database } from "bun:sqlite"
import { canonical } from "../../src/model.js"
import { createLoomCore } from "../../src/plugin.js"
import { registeredLoom } from "../helpers/registered-loom.js"
import { fixture,actor,unavailable } from "./fixture.js"
import type { ExternalOriginalTransport } from "../../src/external-originals.js"
import type { SemanticRecordingOwner } from "../../src/semantic-ack.js"
import type { NativeLedgerReadOwner } from "../../src/semantic-native-read.js"
import { SemanticReadBudget,SEMANTIC_READ_LIMITS } from "../../src/semantic-read-budget.js"
import { SemanticReaderUnavailable } from "../../src/semantic-reader.js"

// E01 noninterference, refusal-neutral capacity (R2). An independently admitted
// Session that admission refuses still costs actual native decisions (1 when
// refused at discovery, 2 when allowed at discovery and refused at view). The
// read must return exactly the permitted-only result (the oracle: the same
// invocation with every refused Session removed) whenever the oracle's actual
// decisions plus the refused Session's fit the allowance, otherwise generic
// unavailable. Synthetic owner responses only; no live owner.
// Arms: control = D (refused at discovery, Rs=1); denied = D + B (refused at
// view, Rs=3); oracle = neither. Each cold commit identity costs 2 decisions.
type Arm={b:boolean}
const arm=async({b}:Arm,options:{commits?:number;extraC?:number;cCount?:number;refuseFinal?:boolean;cite?:"commit"|"job"|"none";noD?:boolean;bAt?:"view"|"discovery"
  // B-shape variation (denied arm only; ignored when b is false). B stays one refused-at-view Session.
  recoveryExclusion?:boolean;bExtra?:number;bRelations?:boolean;cDependsOnB?:boolean;bOrder?:"first"|"afterA"|"late";bSession?:string}={})=>{
  const f=fixture(true)
  const bs=options.bSession??"t03-b"
  const repo="fixture/ci",prefix="/repos/"+repo,repository={id:42,full_name:repo}
  const commits=Array.from({length:options.commits??1},(_,i)=>String.fromCharCode(97+i).repeat(40))
  const routes=new Map<string,unknown>([[prefix,repository]])
  commits.forEach((oid,i)=>{
    const run=100+i,head={id:run,head_sha:oid,repository,head_repository:repository}
    routes.set(prefix+"/git/commits/"+oid,{sha:oid,tree:{sha:"b".repeat(40)},parents:[],message:"Fixture commit",author:{},committer:{}})
    routes.set(prefix+"/actions/runs?head_sha="+oid+"&per_page=10&page=1",{total_count:1,workflow_runs:[{...head,run_attempt:3}]})
    for(const n of [1,2,3]){
      const conclusion=n===3?"success":"failure"
      const job={id:run*10+n,run_id:run,run_attempt:n,head_sha:oid,status:"completed",conclusion}
      routes.set(prefix+"/actions/runs/"+run+"/attempts/"+n,{...head,run_attempt:n,status:"completed",conclusion})
      routes.set(prefix+"/actions/runs/"+run+"/attempts/"+n+"/jobs?per_page=10&page=1",{total_count:1,jobs:[job]})
      routes.set(prefix+"/actions/runs/"+run+"/attempts/"+n+"/jobs?per_page=100",{total_count:1,jobs:[job]})
      routes.set(prefix+"/actions/jobs/"+job.id,job)
    }
  })
  const calls:string[]=[]
  const transport:ExternalOriginalTransport=async path=>{
    calls.push(path)
    if(!routes.has(path))throw Error("Unexpected fixture endpoint "+path)
    return {status:200,body:Buffer.from(JSON.stringify(routes.get(path)))}
  }
  const granted=new Map<string,string>()   // canonical(pin) -> canonical(required): B-shape variants only
  const author:SemanticRecordingOwner={
    assertDeployment(location){if(location.state_path!==f.path)unavailable()},
    forInvocation(){return {...f.authority,
      assertMetadata(pin:any){if(!granted.has(canonical(pin)))f.authority.assertMetadata(pin)},
      assertMaterial(pin:any,required:readonly any[]){
        if(!granted.has(canonical(pin)))return f.authority.assertMaterial(pin,required)
        if(granted.get(canonical(pin))!==canonical(required))unavailable()
      },
      assertFinal(pins:readonly any[],sha:string){f.authority.assertFinal(pins.filter(p=>!granted.has(canonical(p))),sha)},
      acknowledgementLimits:{maxBytes:32768,maxLines:1000},assertWrite(){},assertPageWrite(){},assertAcknowledgement(){}}}
  }
  const reader={
    limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
    assertInvocation(){},assertInventory(){},assertAudience(){},assertSession(){},assertBasis(){},
    assertQualifiedLocator(value:string){if(!value.startsWith("https://github.com/"+repo+"/"))unavailable()},
    github:{transport,assertRepository(name:string){if(name!==repo)unavailable()}}
  } satisfies NativeLedgerReadOwner & {github:{transport:ExternalOriginalTransport;assertRepository(name:string):void}}
  let host:Awaited<ReturnType<typeof registeredLoom>>|undefined,db:Database|undefined
  try{
    f.closeConnection()
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.5.1",core:createLoomCore(author,reader)})
    db=new Database(f.path)
    const locator=(oid:string)=>"https://github.com/"+repo+"/commit/"+oid
    const known=(oid:string)=>({kind:"known",ref:{kind:"github",locator:locator(oid)}})
    const cited=(oid:string)=>options.cite==="job"?{kind:"known",ref:{kind:"github",locator:"https://github.com/"+repo+"/actions/runs/"+(100+commits.indexOf(oid))+"/attempts/3/jobs/"+((100+commits.indexOf(oid))*10+3)}}:known(oid)
    const authored=(oid:string,statement:string)=>({operation:"add",kind:"assessment",statement,verdict:"inconclusive",session_only:true,
      semantic:{version:1,...(options.cite==="none"?{}:{subjects:[{kind:"source",ref:cited(oid)}]}),limitations:["Reported judgment, not verified."]}})
    const ids:string[]=[]
    const aRes:any[]=[],cRes:any[]=[],bRes:any[]=[]
    // B records: the first is the original B record; bExtra adds competitors that match the question.
    // Relations (challenges and assesses to every authorized claim) can only
    // target claims that already exist, so they cover whatever was recorded before B.
    // The synthetic recording authority only admits the pins its fixture was told about. When B relates to
    // or is cited by a record, that record's pins are read back as stored and admitted exactly (pin and its
    // required set), as the authority would admit any pin the recording Session is entitled to read.
    const admit=(r:any)=>{if(b&&(options.bRelations||options.cDependsOnB)){
      const stored=JSON.parse((db!.query("SELECT data FROM ledger WHERE id=?").get(r.record.key.record_id) as {data:string}).data)
      const required=stored.data.semantic_v1.statement.dependencies.required.map((x:any)=>x.pin)
      granted.set(canonical({...r.record,resolution:{kind:"owner-key"}}),canonical(required))
      for(const pin of required)if(!granted.has(canonical(pin)))granted.set(canonical(pin),canonical([]))
    }}
    const recordB=async()=>{
      for(let i=0;i<=(options.bExtra??0);i++){
        // Recording a record has its own 24-owner-call allowance; observed: relating to A and one C claim (each with
        // challenges and assesses) fits, a third target does not. So B relates to A's claim and C0's claim.
        const targets=[aRes[0],cRes[0]].filter(Boolean)   // C0 exists only when B is recorded after the C records
        const relations:any[]=options.bRelations?[
          ...targets.map(r=>({kind:"challenges",target:{kind:"claim",claim:r.claims[0].id},scope:"Synthetic B-only degree variation"})),
          ...targets.map(r=>({kind:"assesses",target:{kind:"claim",claim:r.claims[0].id},scope:"Synthetic B-only assessment"}))]:[]
        const r=await host!.invoke("record",{operation:"add",kind:"result",statement:i===0?"Noninterference zebrafish B confidential":"Noninterference shared question B"+i+" zebrafish confidential",
          semantic:{version:1,limitations:["B only"],...(relations.length?{relations}:{})}},bs,actor.agent)
        bRes.push(r.result)
        // The varied shape really reached the ledger.
        const storedB=JSON.parse((db!.query("SELECT data FROM ledger WHERE id=?").get(r.result.record.key.record_id) as {data:string}).data).data.semantic_v1.statement
        expect((storedB.relations??[]).length).toBe(relations.length)
      }
    }
    const order=options.bOrder??"late"
    if(b&&order==="first")await recordB()
    for(const oid of commits){const r=(await host.invoke("record",authored(oid,"Noninterference shared question A "+oid.slice(0,1)),actor.session_id,actor.agent)).result;aRes.push(r);admit(r);ids.push(r.claims[0].id)}
    if(b&&order==="afterA")await recordB()
    for(let i=0;i<(options.cCount??5)+(options.extraC??0);i++){const r=(await host.invoke("record",{operation:"add",kind:"result",statement:"Noninterference shared question C"+i,semantic:{version:1,limitations:["Independent"]}},"t03-c"+i,actor.agent)).result;cRes.push(r);admit(r);ids.push(r.claims[0].id)}
    if(options.recoveryExclusion)await host.invoke("record",{operation:"add",kind:"result",statement:"zebrafish independently scoped exclusion",
      semantic:{version:1,applicability:[{subject:{kind:"described",description:"zebrafish"},standing:"does-not-apply"}]}},"t03-c0",actor.agent)
    if(!options.noD)await host.invoke("record",{operation:"add",kind:"result",statement:"Noninterference shared question D",semantic:{version:1,limitations:["Refused"]}},"t03-d",actor.agent)
    if(b&&order==="late")await recordB()
    // A C record whose required evidence is B's pin (an authorized Session depending on a refused one).
    if(b&&options.cDependsOnB)admit(bRes[0])
    if(b&&options.cDependsOnB){const dep=(await host.invoke("record",{operation:"add",kind:"result",statement:"Noninterference shared question C dependent on B",
      semantic:{version:1,limitations:["Depends on B"],evidence:[{ref:{kind:"known",ref:{kind:"pin",pin:bRes[0].record}},role:"support"}]}},"t03-c0",actor.agent))
      const stored=JSON.parse((db!.query("SELECT data FROM ledger WHERE id=?").get(dep.result.record.key.record_id) as {data:string}).data).data.semantic_v1.statement
      expect(stored.dependencies.required.some((x:any)=>x.pin.key.record_id===bRes[0].record.key.record_id)).toBe(true)
    }
    const bClaim:string|undefined=b?bRes[0].claims[0].id:undefined
    const decoded=(r:any)=>r.resources.map((x:string)=>decodeURIComponent(x))
    let refuseB=true
    host.permission.beforeReturn=async req=>{
      const r=decoded(req)
      if(r.some((x:string)=>x.includes("discover:session:t03-d"))||refuseB&&r.some((x:string)=>x.includes("session:"+bs)&&(options.bAt==="discovery"?x.includes("discover:"):x.includes(":view:")))||
        options.refuseFinal&&req.metadata?.view_sha256)throw {_tag:"Tool.Error",error:{_tag:"Permission.BlockedError"}}
    }
    return {host,calls,commits,ids,bClaim,bRes,bs,known,prefix,setRefuseB(value:boolean){refuseB=value},run:async(input:Record<string,unknown>,session="t03-fresh")=>{
      const start=host!.permissionRequests.length,callStart=calls.length
      let result:any,error:unknown
      try{result=(await host!.invoke("history",input,session,actor.agent)).result}catch(e){error=e}
      const requests=host!.permissionRequests.slice(start)
      return {result,error,requests,calls:calls.slice(callStart).map(c=>c.replace(prefix,"")),
        final:requests.filter((r:any)=>r.metadata?.view_sha256)}
    },close:async()=>{await host?.close();db?.close(true);f.close()}}
  }catch(error){await host?.close();db?.close(true);f.close();throw error}
}
const attempts=(result:any)=>[...new Set(result.view.propositions.flatMap((p:any)=>p.relations).filter((r:any)=>r.kind==="workflow-head").map((r:any)=>r.from.pin.key.kind+":"+r.from.pin.key.run+":"+r.from.pin.key.attempt))].sort()
const ids=(result:any)=>result.view.propositions.map((p:any)=>canonical(p.id))
// Opaque values (record ids, revisions, tokens, times, fixture paths) normalized;
// order, text, relations, actions and labels are compared as returned.
const scrub=(text:string)=>text
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,"<id>").replace(/[0-9a-f]{64}/g,"<h64>").replace(/\b[0-9a-f]{12}\b/g,"<h12>")
  .replace(/sk1_[A-Za-z0-9_-]+/g,"<token>").replace(/"as_of":"[^"]*"/g,'"as_of":"<t>"').replace(/\/tmp\/loom-t03-local-[A-Za-z0-9]+/g,"<fixture>")
// Opaque values (record ids, revisions, tokens, times, fixture paths) are
// normalized. Records that tie on rank are ordered by their opaque random ids
// in every world, so the three arrays of selected items are compared as sets of
// their normalized content; all text, relations, actions and labels are exact.
const normal=(value:any)=>{
  const view=value?.view
  if(!view)return scrub(JSON.stringify(value))
  const sorted=(items:unknown[])=>items.map(x=>scrub(JSON.stringify(x))).sort()
  return scrub(JSON.stringify({...value,view:{...view,propositions:sorted(view.propositions),navigation:sorted(view.navigation),record_references:sorted(view.record_references),expand:undefined}}))
}
const nonB=(r:any,bs="t03-b")=>{const sessions=(res:string[])=>res.map(x=>decodeURIComponent(x))
  return sessions(r.final[0]?.resources??[]).filter((x:string)=>!x.includes("t03-d")&&!x.includes(bs)).map(normalFixture).sort()}
const normalFixture=(x:string)=>scrub(x)
const shape=(calls:string[])=>calls.map(p=>p.replace(/\?.*/,"").replace(/\/git\/commits\/(.)\1+$/,"/commit-$1"))
type Run=Awaited<ReturnType<Awaited<ReturnType<typeof arm>>["run"]>>
// One run of a shape in a fresh fixture, in the given world.
const world=async(world:"oracle"|"control"|"denied",options:Parameters<typeof arm>[1],input:(a:Awaited<ReturnType<typeof arm>>)=>Record<string,unknown>)=>{
  const a=await arm({b:world==="denied"},{...options,noD:world==="oracle"||options.noD})
  try{return {run:await a.run(input(a)),ids:a.ids,bClaim:a.bClaim,bs:a.bs,bRes:a.bRes}}finally{await a.close()}
}
const discover={operation:"discover",question:"Noninterference shared question"}
const subjectless=()=>discover
const comparison=(a:Awaited<ReturnType<typeof arm>>)=>({operation:"compare",question:"Noninterference shared question",left:a.known(a.commits[0]),right:a.known(a.commits[1])})
const explicit=(a:Awaited<ReturnType<typeof arm>>)=>({...discover,subject:a.known(a.commits[0])})
const equalToOracle=(oracle:Run,run:Run,rs:number,bs="t03-b")=>{
  expect(run.error).toBeUndefined()
  expect(run.result.status).toBe(oracle.result.status)
  // Same response (opaque values normalized), owner-call sequence, mapped final union.
  expect(normal(run.result)).toBe(normal(oracle.result))
  expect(shape(run.calls)).toEqual(shape(oracle.calls))
  expect(nonB(run,bs)).toEqual(nonB(oracle))
  expect(run.final).toHaveLength(1)
  expect(run.final[0].resources.some((r:string)=>decodeURIComponent(r).includes(bs))).toBe(false)
  expect(run.requests.length).toBe(oracle.requests.length+rs)
  expect(run.requests.length).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.permissionCalls)
}
const unavailableRun=(run:Run)=>{
  expect(run.error).toBeUndefined()
  expect(run.result.status).toBe("unavailable")
  expect(run.result.view).toBeUndefined();expect(run.result.comparison??null).toBeNull()
  expect(JSON.stringify(run.result)).not.toContain("sk1_")
  expect(run.final).toHaveLength(0)
  expect(run.requests.length).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.permissionCalls)
}
type Row=readonly [name:string,options:Parameters<typeof arm>[1],input:(a:Awaited<ReturnType<typeof arm>>)=>Record<string,unknown>,oracleRequests:number,opaque:number,control:"same"|"unavailable",denied:"same"|"unavailable"]
// Thresholds: equal to the oracle (request count O+Rs) when O+Rs fits, else
// generic unavailable. Observed totals are recorded; no page shape is asserted.
const rows:Row[]=[
  ["subjectless 5C (observed fitting pair)",{cCount:5},subjectless,21,0,"same","same"],
  ["subjectless 6C",{cCount:6},subjectless,23,0,"same","unavailable"],
  ["subjectless 7C",{cCount:7},subjectless,24,0,"unavailable","unavailable"],
  ["compare 0C",{commits:2,cCount:0},comparison,18,0,"same","same"],
  ["compare 2C",{commits:2,cCount:2},comparison,22,0,"same","unavailable"],
  ["compare 4C (one pair per side)",{commits:2,cCount:4},comparison,22,0,"same","unavailable"],
  // The reselect qualification and its held recheck are two opaque admission slots.
  ["explicit subject 4C",{cCount:4},explicit,19,2,"same","same"],
  ["explicit subject 7C",{cCount:7},explicit,22,2,"unavailable","unavailable"],
]
for(const [name,options,input,oracleRequests,opaque,control,denied] of rows)
test("E01 R2 threshold: "+name,async()=>{
  const oracle=await world("oracle",options,input),c=await world("control",options,input),d=await world("denied",options,input)
  expect(oracle.run.result.status).toBe("available")
  expect(oracle.run.requests.length).toBe(oracleRequests)
  console.log("E01 R2 observed",JSON.stringify({name,oracle:oracle.run.requests.length,control:[c.run.result.status,c.run.requests.length],denied:[d.run.result.status,d.run.requests.length],predicted:[oracleRequests+opaque+1,oracleRequests+opaque+3]}))
  if(control==="same")equalToOracle(oracle.run,c.run,1);else unavailableRun(c.run)
  if(denied==="same")equalToOracle(oracle.run,d.run,3);else unavailableRun(d.run)
  // The oracle itself fits only if its decisions plus the refused ones do not exceed 24.
  expect((control==="same")).toBe(oracleRequests+opaque+1<=SEMANTIC_READ_LIMITS.permissionCalls)
  expect((denied==="same")).toBe(oracleRequests+opaque+3<=SEMANTIC_READ_LIMITS.permissionCalls)
  for(const r of [oracle,c,d])if(r.run.result.view){
    expect(JSON.stringify(r.run.result)).not.toContain("confidential")
    if(r.bClaim)expect(ids(r.run.result)).not.toContain(canonical(r.bClaim))
  }
},120000)

test("E01 R2 matched pair keeps the useful permitted basis: two attempts, A and C, exact final allow",async()=>{
  const c=await world("control",{cCount:5},subjectless),d=await world("denied",{cCount:5},subjectless)
  for(const r of [c,d]){
    expect(attempts(r.run.result).filter((a:string)=>a.startsWith("ci-job"))).toEqual(["ci-job:100:1","ci-job:100:2"])
    expect(attempts(r.run.result).some((a:string)=>a.endsWith(":3"))).toBe(false)
    for(const id of r.ids)expect(ids(r.run.result)).toContain(canonical(id))
    expect(r.run.requests.at(-1)).toBe(r.run.final[0])
    expect(r.run.final[0].metadata.view_sha256).toMatch(/^[0-9a-f]{64}$/)
  }
  expect(c.run.requests.length).toBe(22);expect(d.run.requests.length).toBe(24)
},60000)

test("E01 R2 one-pair compare is equal to the oracle when only a Session refused at discovery is added",async()=>{
  const options={commits:2,cCount:4,noD:true}
  const oracle=await world("oracle",options,comparison),arm1=await world("denied",{...options,bAt:"discovery" as const},comparison)
  expect(attempts(oracle.run.result)).toEqual(["ci-attempt:100:1","ci-attempt:101:1","ci-job:100:1","ci-job:101:1"])
  equalToOracle(oracle.run,arm1.run,1)
},60000)

test("E01 explicit fresh recovery after B loses access",async()=>{
  const a=await arm({b:true},{cCount:1,noD:true,bRelations:true,cDependsOnB:true,recoveryExclusion:true})
  try{
    a.setRefuseB(false)
    const initial=await a.run(discover)
    expect(initial.error).toBeUndefined()
    expect(initial.result.status).toBe("available")
    const pages=async(first:any)=>{
      const views=[first.view]
      while(views.at(-1).next){
        const next=views.at(-1).navigation.find((n:any)=>n.purpose==="continue")
        expect(next).toBeDefined()
        const continued=await a.run(next.input)
        expect(continued.error).toBeUndefined()
        expect(continued.result.status).toBe("available")
        views.push(continued.result.view)
      }
      return views
    }
    const initialText=JSON.stringify(await pages(initial.result))
    expect(initialText).toContain("B confidential")
    expect(initialText).toContain("shared question A")
    expect(initialText).toContain("shared question C0")
    expect(initialText).toContain("Depends on B")
    expect(initialText).toContain("Synthetic B-only")
    const action=initial.result.view.navigation.find((n:any)=>n.purpose==="inspect")
    expect(action).toBeDefined()
    expect((await a.run(action.input)).result.status).toBe("available")
    a.setRefuseB(true)
    expect((await a.run(action.input)).result.status).toBe("invalidated")
    const recovered=await a.run(discover)
    expect(recovered.error).toBeUndefined()
    expect(recovered.result.status).toBe("available")
    const text=JSON.stringify(await pages(recovered.result))
    expect(text).toContain("shared question A")
    expect(text).toContain("shared question C0")
    expect(text).not.toContain("B confidential")
    expect(text).not.toContain(a.bs)
    expect(text).not.toContain(a.bRes[0].record.key.record_id)
    expect(text).not.toContain("Depends on B")
    expect(text).not.toContain("Synthetic B-only")
    const insufficient=await a.run({operation:"discover",question:"zebrafish"})
    expect(insufficient.error).toBeUndefined()
    expect(insufficient.result.status).toBe("insufficient")
    expect(insufficient.result.view).not.toBeNull()
    expect(JSON.stringify(insufficient.result.view)).toContain("zebrafish independently scoped exclusion")
    expect(JSON.stringify(insufficient.result.view)).toContain("does-not-apply")
    expect(JSON.stringify(insufficient.result)).not.toContain("confidential")
    expect(JSON.stringify(insufficient.result)).not.toContain(a.bs)
    expect(JSON.stringify(insufficient.result)).not.toContain(a.bRes[0].record.key.record_id)
    const none=await a.run({operation:"discover",question:"unmatched cobalt xylophone"})
    expect(none.error).toBeUndefined()
    expect(none.result.status).toBe("insufficient")
    expect(none.result.view).toBeNull()
  }finally{await a.close()}
},120000)

test("E01 R2 insufficient result is unchanged and a final refusal returns no view and no handle",async()=>{
  const query={operation:"discover",question:"zebrafish"}
  const oracle=await world("oracle",{cCount:3},()=>query),d=await world("denied",{cCount:3},()=>query)
  expect(oracle.run.result.status).toBe("insufficient");expect(d.run.result.status).toBe("insufficient")
  expect(d.run.final).toHaveLength(1)
  expect(JSON.stringify(d.run.result.view?.propositions??[])).not.toContain("confidential")
  const refused=await world("denied",{cCount:5,refuseFinal:true},subjectless)
  expect(refused.run.result?.status).not.toBe("available")
  expect(refused.run.result?.view).toBeUndefined()
  expect(JSON.stringify(refused.run.result??{})).not.toContain("handle")
  expect(refused.run.final).toHaveLength(1)
  expect(refused.run.requests.length).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.permissionCalls)
  const compareRefused=await world("denied",{commits:2,cCount:0,refuseFinal:true},comparison)
  expect(compareRefused.run.result?.view).toBeUndefined()
  expect(compareRefused.run.final).toHaveLength(1)
},120000)

test("E01 R2 reused identity: a required exact job citation is kept, identity funded once, same as the oracle",async()=>{
  const oracle=await world("oracle",{cite:"job"},subjectless),c=await world("control",{cite:"job"},subjectless),d=await world("denied",{cite:"job"},subjectless)
  for(const r of [oracle,c,d]){
    expect(attempts(r.run.result)).toEqual(["ci-job:100:3"])
    expect(new Set(r.run.calls).size).toBe(r.run.calls.length)
  }
  equalToOracle(oracle.run,c.run,1);equalToOracle(oracle.run,d.run,3)
},60000)

test("E01 R2 explicit subject keeps the planned reselect action, callable, equal to the oracle",async()=>{
  const oracle=await world("oracle",{cCount:4},explicit),d=await world("denied",{cCount:4},explicit)
  for(const r of [oracle,d]){
    const reselect=r.run.result.view.navigation.find((n:any)=>n.purpose==="reselect")
    expect(reselect).toBeDefined()
    expect(JSON.stringify(r.run.result.view.gaps)).not.toContain("requires an independently supplied eligible locator")
  }
  equalToOracle(oracle.run,d.run,3)
  const a=await arm({b:true},{cCount:4})
  try{
    const first=await a.run(explicit(a)),action=first.result.view.navigation.find((n:any)=>n.purpose==="reselect")
    const again=await a.run(action.input)
    expect(again.result.status).toBe("available")
    expect(JSON.stringify(again.result)).not.toContain("confidential")
  }finally{await a.close()}
},120000)

// Grouped admission is unchanged: just over the independent threshold a refused
// required group is generic unavailable although the permitted subset would fit
// independently; no member credit, split, retry or fallback.
test("E01 R2 grouped admission just over the threshold: refused group is unavailable, no member adjustment",async()=>{
  const independent=await world("denied",{cCount:9,noD:true,cite:"none"},subjectless)   // A + 9 C + B = 11 inventory Sessions
  const grouped=await world("denied",{cCount:10,noD:true,cite:"none"},subjectless)       // 12: grouped
  const permitted=await world("oracle",{cCount:10,noD:true,cite:"none"},subjectless)    // the permitted subset alone fits
  // Not unavailable: the permitted subset is answered independently (the
  // documented insufficient/available outcome of the question itself).
  expect(permitted.run.result.status).not.toBe("unavailable")
  expect(independent.run.result.status).toBe(permitted.run.result.status)
  unavailableRun(grouped.run)
  // One group per stage: not a per-member retry or split.
  expect(grouped.run.requests.length).toBeLessThanOrEqual(4)
},120000)

// Budget level. Synthetic callbacks only.
const limits={maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000}
const ok=()=>{}
const decide=(b:SemanticReadBudget,tag:string,audience:()=>void=ok,native:()=>void=ok,recover=false)=>b.permission(["loom:test:"+tag],"common",0,audience,native,recover)
const fresh=()=>new SemanticReadBudget(new AbortController().signal,limits)
// Two refunded source decisions (one refused unit), then `common` more decisions
// and the final reservation: physical room left beyond the final is `24-2-common-1-... `.
const refusedUnit=async(b:SemanticReadBudget)=>{
  b.inventory(1)
  const mark=b.unitMark()
  await b.permission(["loom:evidence:discover:session:b"],"source",1,ok,ok)
  await b.permission(["loom:evidence:inspect:session:b:view:x"],"source",1,ok,ok)
  b.refundRefusedUnit(mark,2)
  return mark
}
const spentTo=async(b:SemanticReadBudget,used:number)=>{
  b.reserveFinal(["loom:test:final"],0)
  for(let i=b.accounting().permissionCalls;i<used;i++)await decide(b,"u"+i)
}
const unavailableCall=async(work:()=>Promise<unknown>)=>{try{await work()}catch(error){return error instanceof SemanticReaderUnavailable}return false}

test("spend boundary: an optional audience refusal at a logical slot costs nothing; an eligible unaffordable decision is sticky",async()=>{
  const b=fresh();await refusedUnit(b);await spentTo(b,23)
  // 23 actual decisions (2 refunded) + the final: no physical slot beyond the final, one logical slot.
  expect(b.canStage(1)).toBe(true)
  const before=b.accounting().permissionCalls
  expect(await b.permission(["loom:test:audience"],"common",0,()=>{throw new SemanticReaderUnavailable()},()=>{throw Error("native must not run")},true)).toBe(false)
  expect(b.accounting().permissionCalls).toBe(before)
  b.check()                                  // not failed: a useful read can continue
  let native=0,finalNative=0
  expect(await unavailableCall(()=>b.permission(["loom:test:eligible"],"common",0,ok,()=>{native++}))).toBe(true)
  expect(native).toBe(0)
  expect(()=>b.check()).toThrow(SemanticReaderUnavailable)                  // sticky
  expect(await unavailableCall(()=>b.final(["loom:test:final"],"{}",0,ok,()=>{finalNative++}))).toBe(true)
  expect(finalNative).toBe(0)                // no final grant after the shortfall
})

test("owner spends through its last entitled slot; others cannot take it; a native refusal is one charge",async()=>{
  const b=fresh();await spentTo(b,17)
  // Decision view: 24 - 17 - final = 6 for the plan; one commit, cold identity: 2 + 5 clipped to 6.
  expect(b.planOwnerWork(1,2,0)).toEqual({forward:6,reselect:0,pairs:2})
  expect(b.canStage(1)).toBe(false)           // not available to other work
  expect(await unavailableCall(()=>decide(b,"outsider"))).toBe(true)
  const c=fresh();await spentTo(c,17);c.planOwnerWork(1,2,0)
  await c.plannedForward(async()=>{
    const before=c.accounting().permissionCalls
    expect(await c.permission(["loom:test:refused"],"common",0,()=>{throw new SemanticReaderUnavailable()},ok,true)).toBe(false)
    expect(c.accounting().permissionCalls).toBe(before)
    expect(c.plannedWork().forward).toBe(6)
    for(let i=0;i<6;i++){expect(c.canForward("s")).toBe(true);await decide(c,"own"+i)}
    expect(c.plannedWork().forward).toBe(0)
    expect(c.canForward("s")).toBe(false)
    expect(await unavailableCall(()=>decide(c,"seventh"))).toBe(true)
  })
  expect(c.accounting().permissionCalls).toBe(23)
})

test("a native refusal by the planned owner is one actual charge and spends one entitlement",async()=>{
  const b=fresh();await spentTo(b,20);b.planOwnerWork(1,0,0)   // forward = 3
  await b.plannedForward(async()=>{
    await decide(b,"native")
    expect(b.accounting().permissionCalls).toBe(21)
    expect(b.plannedWork().forward).toBe(2)
  })
})

test("required work outranks a planned reselect and never takes the forward entitlement",async()=>{
  const b=fresh();await spentTo(b,20)
  expect(b.planOwnerWork(1,0,2)).toEqual({forward:1,reselect:2,pairs:2})   // 24-20-final=3: reselect first
  await decide(b,"required")                  // not coverable with both plans outstanding: the reselect plan yields
  expect(b.plannedWork()).toEqual({forward:1,reselect:0})
  expect(b.accounting().permissionCalls).toBe(21)
})

test("plan sizing: the floor and compare all-or-none come from the decision view only",async()=>{
  const a=fresh();await spentTo(a,21)
  expect(a.planOwnerWork(1,2,0)).toEqual({forward:0,reselect:0,pairs:2})   // identity + run list unfunded
  const c=fresh();await spentTo(c,19)
  expect(c.planOwnerWork(2,0,0)).toEqual({forward:3*2*0+2*(1+2*0),reselect:0,pairs:0}) // 4 free: one pair per side needs 6
  const d=fresh();await spentTo(d,22)
  expect(d.planOwnerWork(2,0,0)).toEqual({forward:0,reselect:0,pairs:0})   // not even two run lists: none for both
})

test("refund guards: only an unpinned admission source unit, once, with the measured decisions",async()=>{
  const b=fresh();b.inventory(2)
  const m1=b.unitMark()
  await b.permission(["loom:evidence:discover:session:b"],"source",1,ok,ok)
  expect(()=>b.refundRefusedUnit(m1,2)).toThrow(SemanticReaderUnavailable)   // wrong count: fail closed
  const c=fresh();c.inventory(2)
  const m=c.unitMark()
  await c.permission(["loom:evidence:discover:session:b"],"source",1,ok,ok)
  c.refundRefusedUnit(m,1)
  expect(await unavailableCall(async()=>c.refundRefusedUnit(m,1))).toBe(true)   // no double count
  const d=fresh();const dm=d.unitMark()
  await decide(d,"common-not-source")
  expect(()=>d.refundRefusedUnit(dm,1)).toThrow(SemanticReaderUnavailable)  // a non-source decision is never refunded
  const e=fresh();const em=e.unitMark();e.reserveFinal(["loom:test:f"],0)
  expect(()=>e.refundRefusedUnit(em,1)).toThrow(SemanticReaderUnavailable)  // not after the final reservation
})

test("the decision view never changes the spend view or the receipts",async()=>{
  const plain=fresh(),refused=fresh()
  await refusedUnit(refused)
  await spentTo(plain,10);await spentTo(refused,12)
  const a=plain.accounting(),r=refused.accounting()
  expect(r.permissionCalls-a.permissionCalls).toBe(2)         // every actual decision still counts once
  expect(Object.keys(r).sort()).toEqual(Object.keys(a).sort())  // no refund counter in a receipt
  // Choices see the permitted-only allowance: 24 - 10 decisions - final = 13 in both.
  expect(refused.canStage(13)).toBe(true);expect(refused.canStage(14)).toBe(false)
  expect(plain.canStage(13)).toBe(true);expect(plain.canStage(14)).toBe(false)
})

test("a replay's opaque admissions: one spent opaque plus one held recheck is two; plans and refusals add nothing",async()=>{
  for(const withRefused of [false,true]){
    const b=fresh();if(withRefused)await refusedUnit(b)
    b.reserveFinal(["loom:test:final"],0)
    expect(b.futureOpaqueAdmissions()).toBe(0)
    b.planOwnerWork(1,2,2)                                   // logical entitlements: still zero
    expect(b.futureOpaqueAdmissions()).toBe(0)
    b.takeReselect()
    await b.optionalDecision(()=>{})
    b.reservePermit()
    expect(b.futureOpaqueAdmissions()).toBe(2)
  }
})

// Aggregate byte/character/value allowance. The same permitted decisions and
// the same final union; the refusal world also has one refunded unit of
// measured size. Decision view fits but the real totals do not: sticky failure
// and no final call, while the oracle finishes. Neither fits: identical results.
const bigName=(n:number)=>"loom:evidence:big:"+"x".repeat(n)
const LIMIT=1048576
const witness=async(refused:boolean,extension:(used:number,refundedBytes:number)=>number)=>{
  const b=fresh();let unit=0
  if(refused){
    b.inventory(1);const mark=b.unitMark()
    await b.permission([bigName(100000)],"source",1,ok,ok)
    await b.permission([bigName(100000).replace("big","bigview")],"source",1,ok,ok)
    b.refundRefusedUnit(mark,2);unit=b.accounting().permissionBytes
  }
  b.reserveFinal(["loom:test:final"],0)
  await b.permission([bigName(500000).replace("big","permitted")],"common",0,ok,ok)
  const used=b.accounting().permissionBytes
  return {b,used,unit}
}
const sizeFor=(room:number)=>{const base=JSON.stringify(["loom:test:final",""]).length;return Math.max(1,room-base)}
test("byte witness (a): decision view fits, real totals do not: refusal world fails with no final call, oracle finishes",async()=>{
  const probe=await witness(true,()=>0)
  // Union bytes M with  used-unit+M <= LIMIT < used+M.
  const M=LIMIT-(probe.used-probe.unit)-Math.floor(probe.unit/2)
  const union=["loom:test:final","e".repeat(sizeFor(M))]
  const oracle=await witness(false,()=>0),refused=await witness(true,()=>0)
  expect(oracle.used).toBe(refused.used-refused.unit)
  expect(oracle.b.tryExtendFinal(union)).toBe(true)
  let finalNative=0
  await oracle.b.final(union,"{}",0,ok,()=>{finalNative++})
  expect(finalNative).toBe(1)
  expect(()=>refused.b.tryExtendFinal(union)).toThrow(SemanticReaderUnavailable)
  let refusedFinal=0
  expect(await unavailableCall(()=>refused.b.final(["loom:test:final"],"{}",0,ok,()=>{refusedFinal++}))).toBe(true)
  expect(refusedFinal).toBe(0)
})
test("byte witness (b): neither world fits, the optional extension is skipped identically and the result is unchanged",async()=>{
  const probe=await witness(true,()=>0)
  const M=LIMIT-(probe.used-probe.unit)+1000
  const union=["loom:test:final","e".repeat(sizeFor(M))]
  for(const refused of [false,true]){
    const w=await witness(refused,()=>0)
    expect(w.b.tryExtendFinal(union)).toBe(false)
    let finalNative=0
    await w.b.final(["loom:test:final"],"{}",0,ok,()=>{finalNative++})
    expect(finalNative).toBe(1)
  }
})

// Spend boundary, aggregate headroom: with adequate native call slots but too
// little real byte headroom for the prospective request (the held final union
// fits), an optional audience refusal spends nothing and leaves the read, the
// forward entitlement and the eventual final allow intact; an eligible request
// fails before any native call or entitlement decrement, stickily, with no final.
const charged=(b:SemanticReadBudget)=>({...b.accounting(),noninteractiveMs:0})
const headroomCase=async()=>{
  const b=fresh()
  b.reserveFinal(["loom:test:final"],0)
  await b.permission([bigName(900000).replace("big","used")],"common",0,ok,ok)
  b.planOwnerWork(1,0,0)
  const prospective=[bigName(200000).replace("big","prospective")]
  return {b,prospective}
}
test("aggregate headroom: an optional audience refusal keeps the read, the entitlement and the final",async()=>{
  const {b,prospective}=await headroomCase()
  const before=charged(b),entitled=b.plannedWork().forward
  expect(entitled).toBeGreaterThan(0)
  let native=0
  await b.plannedForward(async()=>{
    expect(await b.permission(prospective,"common",0,()=>{throw new SemanticReaderUnavailable()},()=>{native++},true)).toBe(false)
  })
  expect(native).toBe(0)
  expect(charged(b)).toEqual(before)             // nothing charged
  expect(b.plannedWork().forward).toBe(entitled)     // entitlement reusable
  b.check()                                          // the read is not failed
  let finalNative=0
  await b.final(["loom:test:final"],"{}",0,ok,()=>{finalNative++})
  expect(finalNative).toBe(1)                        // the eventual final allow
})
test("aggregate headroom: an eligible request fails before native, entitlement decrement and final",async()=>{
  const {b,prospective}=await headroomCase()
  const before=charged(b),entitled=b.plannedWork().forward
  let native=0,finalNative=0
  expect(await unavailableCall(()=>b.plannedForward(()=>b.permission(prospective,"common",0,ok,()=>{native++},true)))).toBe(true)
  expect(native).toBe(0)
  expect(charged(b)).toEqual(before)             // no charge
  expect(b.plannedWork().forward).toBe(entitled)     // entitlement not decremented
  expect(()=>b.check()).toThrow(SemanticReaderUnavailable)   // sticky
  expect(await unavailableCall(()=>b.final(["loom:test:final"],"{}",0,ok,()=>{finalNative++}))).toBe(true)
  expect(finalNative).toBe(0)
})
test("physical slot shortfall: an eligible planned decision fails before the entitlement is decremented",async()=>{
  const b=fresh();await refusedUnit(b);await spentTo(b,23)          // logical room 2, no physical slot beyond the final
  expect(b.planOwnerWork(1,0,0)).toEqual({forward:2,reselect:0,pairs:2})
  let native=0
  expect(await unavailableCall(()=>b.plannedForward(()=>b.permission(["loom:test:eligible"],"common",0,ok,()=>{native++})))).toBe(true)
  expect(native).toBe(0)
  expect(b.plannedWork().forward).toBe(2)
  expect(()=>b.check()).toThrow(SemanticReaderUnavailable)
})

// E01 noninterference under B cardinality, relationship degree and ordering.
// Replaces live denied-arm variants with an offline matched pair on the same
// production path (real SQLite Store, registered host, synthetic owner/GitHub).
// For each workload the oracle and the control are built once; the authorized
// material (A, C, D identities and texts) and the refused Session identities
// (t03-d at discovery, t03-b at view) are held fixed, and only B's shape varies.
// Exception: the cDependsOnB shapes add an authorized record in t03-c0 that cites B's pin, so the
// authorized material is NOT unchanged there. Those shapes are compared with the spec-derived
// permitted-only result (ARS-017 lines ~155 and ~173), in which the whole dependent C record is
// excluded, which is what the oracle (built without B and without that record) represents.
type BShape=Pick<Parameters<typeof arm>[1] & object,"bExtra"|"bRelations"|"cDependsOnB"|"bOrder">
const shapes:Array<[string,BShape]>=[
  ["baseline B (one record, no relations, recorded after A/C/D)",{}],
  ["cardinality: 13 B records",{bExtra:12}],
  ["degree: B challenges and assesses an A claim and a C claim",{bRelations:true}],
  ["degree: a C record depends on B's pin",{cDependsOnB:true}],
  ["order: B recorded before A, C and D",{bOrder:"first"}],
  ["order: B recorded after A, before C and D",{bOrder:"afterA"}],
  ["order: B recorded after A, C and D (explicit late)",{bOrder:"late"}],
  ["combined: 13 B records, relations to A and C0, C depends on B, B last",{bExtra:12,bRelations:true,cDependsOnB:true,bOrder:"late"}],
  ["combined: 13 B records, relations to A, B after A",{bExtra:12,bRelations:true,bOrder:"afterA"}],
  ["combined: 13 B records recorded first",{bExtra:12,bOrder:"first"}],
]
type Workload=readonly [name:string,options:Parameters<typeof arm>[1],input:(a:Awaited<ReturnType<typeof arm>>)=>Record<string,unknown>,oracleRequests:number,fits:boolean]
// permissionCalls is the fixed allowance (24). Oracle decisions + the refused Sessions' 3 fit iff <= 24.
const workloads:Workload[]=[
  ["subjectless 5C (at the cap: 21 + 3 = 24)",{cCount:5},subjectless,21,true],
  ["compare 0C (18 + 3 = 21)",{commits:2,cCount:0},comparison,18,true],
  ["subjectless 6C (23 + 3 = 26 > 24)",{cCount:6},subjectless,23,false],
  ["compare 2C (22 + 3 = 25 > 24)",{commits:2,cCount:2},comparison,22,false],
]
const memo=new Map<string,Promise<unknown>>()
const once=<T>(key:string,make:()=>Promise<T>):Promise<T>=>{if(!memo.has(key))memo.set(key,make());return memo.get(key) as Promise<T>}
const requestsFor=(run:Run,session:string)=>run.requests.filter((r:any)=>r.resources.some((x:string)=>decodeURIComponent(x).includes("session:"+session))).length
// Order of the returned page, unsorted. Items that tie on rank are ordered by random opaque ids in
// every world, so propositions are compared as the sequence of their kinds (A, then Cs); navigation
// purposes and gaps are compared exactly in order.
const pageOrder=(run:Run)=>JSON.stringify({props:run.result.view.propositions.map((p:any)=>scrub(p.text).replace(/(question [AC])\w*$/,"$1")),nav:run.result.view.navigation.map((n:any)=>n.purpose),gaps:scrub(JSON.stringify(run.result.view.gaps))})

for(const [workName,options,input,oracleRequests,fits] of workloads){
  const base={...options}
  const oracleOf=()=>once("oracle:"+workName,()=>world("oracle",base,input))
  const controlOf=()=>once("control:"+workName,()=>world("control",base,input))
  const baselineOf=()=>once("baseline:"+workName,()=>world("denied",base,input))
  // The C record that depends on B lives in Session t03-c0; with no C Session it would add an authorized Session, so those shapes do not apply.
  for(const [shapeName,shape] of shapes.filter(([,x])=>!(x.cDependsOnB&&(base.cCount??5)===0)))
  test("E01 B-shape noninterference ["+workName+"] "+shapeName,async()=>{
    const oracle=await oracleOf(),control=await controlOf(),baseline=await baselineOf()
    const d=await world("denied",{...base,...shape},input)
    // The workload is what we think it is, and B was really present and refused at view.
    expect(oracle.run.result.status).toBe("available")
    expect(oracle.run.requests.length).toBe(oracleRequests)
    expect(d.bClaim).toBeDefined()
    expect(d.bRes.length).toBe(1+(shape.bExtra??0))
    // Fixed refused-Session charge: D (discovery) 1 + B (view) 2, whatever B's shape.
    expect(requestsFor(d.run,"t03-b")).toBe(requestsFor(baseline.run,"t03-b"))
    expect(requestsFor(d.run,"t03-d")).toBe(requestsFor(baseline.run,"t03-d"))
    expect(requestsFor(d.run,"t03-b")+requestsFor(d.run,"t03-d")).toBe(3)
    expect(d.run.requests.length).toBe(baseline.run.requests.length)
    if(fits){
      // Feasible budget: exactly the permitted-only result, no unavailable alternative.
      expect(oracleRequests+3).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.permissionCalls)
      expect(d.run.result.status).toBe("available")
      equalToOracle(oracle.run,d.run,3)
      expect(d.run.requests.length).toBe(oracleRequests+3)
      expect(pageOrder(d.run)).toBe(pageOrder(oracle.run))
      expect(scrub(JSON.stringify(d.run.result.view.gaps))).toBe(scrub(JSON.stringify(oracle.run.result.view.gaps)))
      expect(d.run.final[0].resources.map((r:string)=>decodeURIComponent(r)).filter((r:string)=>!r.includes("t03-d")&&!r.includes("t03-b")).length).toBe(oracle.run.final[0].resources.length)
      expect(JSON.stringify(d.run.result)).not.toContain("confidential");expect(JSON.stringify(d.run.result)).not.toContain("zebrafish")
      expect(ids(d.run.result)).not.toContain(canonical(d.bClaim!))
      for(const r of d.bRes??[])expect(JSON.stringify(d.run.result)).not.toContain(canonical(r))
    }else{
      // Genuine exhaustion: the same allowance is enough without a refused B (control: D only; oracle: neither).
      expect(oracleRequests+3).toBeGreaterThan(SEMANTIC_READ_LIMITS.permissionCalls)
      expect(oracle.run.result.status).toBe("available")
      expect(control.run.result.status).toBe("available")
      expect(control.run.requests.length).toBe(oracleRequests+1)
      expect(oracleRequests+1).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.permissionCalls)
      unavailableRun(d.run)
      expect(JSON.stringify(d.run.result)).not.toContain("handle")
      expect(JSON.stringify(d.run.result)).not.toContain("confidential");expect(JSON.stringify(d.run.result)).not.toContain("zebrafish")
      // The refusal is the generic one and is the baseline's, byte for byte once opaque values are normalized.
      expect(normal(d.run.result)).toBe(normal(baseline.run.result))
      expect(d.run.result.view).toBeUndefined()
      expect(d.bRes.length).toBeGreaterThan(0)
      for(const r of d.bRes){
        expect(JSON.stringify(d.run.result)).not.toContain(canonical(r.record.key.record_id))
        for(const c of r.claims)expect(JSON.stringify(d.run.result)).not.toContain(canonical(c.id))
      }
    }
  },180000)
}

// Matched pair, clearly separate: B's position in the Session-id sort order. This needs a
// different B Session id (everything else identical), so the denied Session identity is NOT
// held fixed across the pair members; it is fixed within each member and the authorized
// material, oracle and workload are identical for all of them.
for(const [workName,options,input,oracleRequests,fits] of workloads.slice(0,3))
for(const [position,bSession] of [["before every other Session","t03-0b"],["between t03-c0 and t03-c1","t03-c0b"],["after every other Session","t03-zb"]] as const)
test("E01 B Session-id order pair ["+workName+"] B sorts "+position,async()=>{
  const oracle=await once("oracle:"+workName,()=>world("oracle",options,input))
  const baseline=await once("baseline:"+workName,()=>world("denied",options,input))
  const d=await world("denied",{...options,bSession},input)
  expect(d.bs).toBe(bSession);expect(d.bClaim).toBeDefined()
  expect(requestsFor(d.run,bSession)).toBe(requestsFor(baseline.run,"t03-b"))
  expect(requestsFor(d.run,bSession)+requestsFor(d.run,"t03-d")).toBe(3)
  if(fits){
    expect(d.run.result.status).toBe("available")
    equalToOracle(oracle.run,d.run,3,bSession)
    expect(pageOrder(d.run)).toBe(pageOrder(oracle.run))
  }else{
    expect(oracle.run.result.status).toBe("available")
    unavailableRun(d.run)
    expect(normal(d.run.result)).toBe(normal(baseline.run.result))
  }
},180000)
