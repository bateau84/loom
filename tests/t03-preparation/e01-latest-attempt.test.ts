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

// Option D companion to e01-noninterference.test.ts (which is unchanged):
// the same matched-pair shape, but the run-list row is a completed run, so the
// latest attempt 3 is derived from it. Request counts equal E01's.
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
const arm=async({b}:Arm,options:{commits?:number;extraC?:number;cCount?:number;refuseFinal?:boolean;cite?:"commit"|"job"|"none";noD?:boolean;bAt?:"view"|"discovery"}={})=>{
  const f=fixture(true)
  const repo="fixture/ci",prefix="/repos/"+repo,repository={id:42,full_name:repo}
  const commits=Array.from({length:options.commits??1},(_,i)=>String.fromCharCode(97+i).repeat(40))
  const routes=new Map<string,unknown>([[prefix,repository]])
  commits.forEach((oid,i)=>{
    const run=100+i,head={id:run,head_sha:oid,repository,head_repository:repository}
    routes.set(prefix+"/git/commits/"+oid,{sha:oid,tree:{sha:"b".repeat(40)},parents:[],message:"Fixture commit",author:{},committer:{}})
    routes.set(prefix+"/actions/runs?head_sha="+oid+"&per_page=10&page=1",{total_count:1,workflow_runs:[{...head,run_attempt:3,status:"completed",conclusion:"success"}]})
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
  const author:SemanticRecordingOwner={
    assertDeployment(location){if(location.state_path!==f.path)unavailable()},
    forInvocation(){return {...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},assertWrite(){},assertPageWrite(){},assertAcknowledgement(){}}}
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
    for(const oid of commits)ids.push((await host.invoke("record",authored(oid,"Noninterference shared question A "+oid.slice(0,1)),actor.session_id,actor.agent)).result.claims[0].id)
    for(let i=0;i<(options.cCount??5)+(options.extraC??0);i++)ids.push((await host.invoke("record",{operation:"add",kind:"result",statement:"Noninterference shared question C"+i,semantic:{version:1,limitations:["Independent"]}},"t03-c"+i,actor.agent)).result.claims[0].id)
    if(!options.noD)await host.invoke("record",{operation:"add",kind:"result",statement:"Noninterference shared question D",semantic:{version:1,limitations:["Refused"]}},"t03-d",actor.agent)
    let bClaim:string|undefined
    if(b)bClaim=(await host.invoke("record",{operation:"add",kind:"result",statement:"Noninterference zebrafish B confidential",semantic:{version:1,limitations:["B only"]}},"t03-b",actor.agent)).result.claims[0].id
    const decoded=(r:any)=>r.resources.map((x:string)=>decodeURIComponent(x))
    host.permission.beforeReturn=async req=>{
      const r=decoded(req)
      if(r.some((x:string)=>x.includes("discover:session:t03-d"))||r.some((x:string)=>x.includes("session:t03-b")&&(options.bAt==="discovery"?x.includes("discover:"):x.includes(":view:")))||
        options.refuseFinal&&req.metadata?.view_sha256)throw {_tag:"Tool.Error",error:{_tag:"Permission.BlockedError"}}
    }
    return {host,calls,commits,ids,bClaim,known,prefix,run:async(input:Record<string,unknown>,session="t03-fresh")=>{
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
const nonB=(r:any)=>{const sessions=(res:string[])=>res.map(x=>decodeURIComponent(x))
  return sessions(r.final[0]?.resources??[]).filter((x:string)=>!x.includes("t03-d")&&!x.includes("t03-b")).map(normalFixture).sort()}
const normalFixture=(x:string)=>scrub(x)
const shape=(calls:string[])=>calls.map(p=>p.replace(/\?.*/,"").replace(/\/git\/commits\/(.)\1+$/,"/commit-$1"))
type Run=Awaited<ReturnType<Awaited<ReturnType<typeof arm>>["run"]>>
// One run of a shape in a fresh fixture, in the given world.
const world=async(world:"oracle"|"control"|"denied",options:Parameters<typeof arm>[1],input:(a:Awaited<ReturnType<typeof arm>>)=>Record<string,unknown>)=>{
  const a=await arm({b:world==="denied"},{...options,noD:world==="oracle"||options.noD})
  try{return {run:await a.run(input(a)),ids:a.ids,bClaim:a.bClaim}}finally{await a.close()}
}
const discover={operation:"discover",question:"Noninterference shared question"}

const subjectless=()=>discover
const equalToOracle=(oracle:Run,run:Run,rs:number)=>{
  expect(run.error).toBeUndefined()
  expect(run.result.status).toBe(oracle.result.status)
  expect(nonB(run)).toEqual(nonB(oracle))
  expect(run.final).toHaveLength(1)
  expect(run.requests.length).toBe(oracle.requests.length+rs)
  expect(run.requests.length).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.permissionCalls)
}
function relationKinds(result:any){
  return result.view.propositions.flatMap((p:any)=>p.relations).filter((r:any)=>r.kind==="workflow-head").map((r:any)=>r.from.pin.key.kind+":"+r.from.pin.key.run+":"+r.from.pin.key.attempt)
}
test("E01 R2 matched pair with a completed run row includes derived attempt 3 and is unchanged by refused Sessions",async()=>{
  const oracle=await world("oracle",{cCount:5},subjectless),c=await world("control",{cCount:5},subjectless),d=await world("denied",{cCount:5},subjectless)
  for(const r of [oracle,c,d]){
    expect(r.run.result.status).toBe("available")
    expect(attempts(r.run.result).filter((a:string)=>a.startsWith("ci-job"))).toEqual(["ci-job:100:1","ci-job:100:2"])
    // Attempt 3 is present by derivation: an attempt, never a job, never read.
    expect(attempts(r.run.result)).toContain("ci-attempt:100:3")
    expect(relationKinds(r.run.result).some((a:string)=>a.startsWith("ci-job")&&a.endsWith(":3"))).toBe(false)
    expect(r.run.calls.some((p:string)=>/\/attempts\/3(\/|\?|$)/.test(p))).toBe(false)
  }
  // Permitted-only (oracle), control and denied views are identical with the
  // opaque values normalized, and every request count equals E01's.
  expect(normal(c.run.result)).toBe(normal(oracle.run.result))
  expect(normal(d.run.result)).toBe(normal(oracle.run.result))
  expect(shape(c.run.calls)).toEqual(shape(oracle.run.calls))
  expect(shape(d.run.calls)).toEqual(shape(oracle.run.calls))
  expect(c.run.requests.length).toBe(22);expect(d.run.requests.length).toBe(24)
  equalToOracle(oracle.run,c.run,1);equalToOracle(oracle.run,d.run,3)
},60000)

