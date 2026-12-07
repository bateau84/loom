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

// E01 noninterference: an unrelated Session whose view is refused still costs
// two actual native decisions. Synthetic owner responses only; no live owner.
// Shape (matched pair): Other = common + A + five C + one Session refused at
// discovery = 14 decisions; the denied arm adds B (discovery allowed, view
// refused) = 16. The fixed forward window is one run list plus attempts 1 and
// 2 with their memberships (5), a cold commit identity (2) and one final (1).
type Arm={b:boolean}
const arm=async({b}:Arm,options:{commits?:number;extraC?:number;cCount?:number;refuseFinal?:boolean;cite?:"commit"|"job"}={})=>{
  const f=fixture(true)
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
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.4.2",core:createLoomCore(author,reader)})
    db=new Database(f.path)
    const locator=(oid:string)=>"https://github.com/"+repo+"/commit/"+oid
    const known=(oid:string)=>({kind:"known",ref:{kind:"github",locator:locator(oid)}})
    const cited=(oid:string)=>options.cite==="job"?{kind:"known",ref:{kind:"github",locator:"https://github.com/"+repo+"/actions/runs/"+(100+commits.indexOf(oid))+"/attempts/3/jobs/"+((100+commits.indexOf(oid))*10+3)}}:known(oid)
    const authored=(oid:string,statement:string)=>({operation:"add",kind:"assessment",statement,verdict:"inconclusive",session_only:true,
      semantic:{version:1,subjects:[{kind:"source",ref:cited(oid)}],limitations:["Reported judgment, not verified."]}})
    const ids:string[]=[]
    for(const oid of commits)ids.push((await host.invoke("record",authored(oid,"Noninterference shared question A "+oid.slice(0,1)),actor.session_id,actor.agent)).result.claims[0].id)
    for(let i=0;i<(options.cCount??5)+(options.extraC??0);i++)ids.push((await host.invoke("record",{operation:"add",kind:"result",statement:"Noninterference shared question C"+i,semantic:{version:1,limitations:["Independent"]}},"t03-c"+i,actor.agent)).result.claims[0].id)
    await host.invoke("record",{operation:"add",kind:"result",statement:"Noninterference shared question D",semantic:{version:1,limitations:["Refused"]}},"t03-d",actor.agent)
    let bClaim:string|undefined
    if(b)bClaim=(await host.invoke("record",{operation:"add",kind:"result",statement:"Noninterference zebrafish B confidential",semantic:{version:1,limitations:["B only"]}},"t03-b",actor.agent)).result.claims[0].id
    const decoded=(r:any)=>r.resources.map((x:string)=>decodeURIComponent(x))
    host.permission.beforeReturn=async req=>{
      const r=decoded(req)
      if(r.some((x:string)=>x.includes("discover:session:t03-d"))||r.some((x:string)=>x.includes("session:t03-b")&&x.includes(":view:"))||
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

test("E01 matched pair: a refused unrelated Session does not change the useful permitted CI frontier",async()=>{
  const query={operation:"discover",question:"Noninterference shared question"}
  const control=await arm({b:false}),denied=await arm({b:true})
  try{
    const c=await control.run(query),d=await denied.run(query)
    expect(c.error).toBeUndefined();expect(d.error).toBeUndefined()
    expect(c.result.status).toBe("available");expect(d.result.status).toBe("available")
    // Actual assertions, including refusals, stay inside the hard allowance.
    expect(c.requests.length).toBe(22)
    expect(d.requests.length).toBe(24)
    // The fixed forward window: run list, attempts 1 and 2, both memberships.
    const shape=(calls:string[])=>calls.map(p=>p.replace(/\?.*/,"").replace(/\/git\/commits\/a+$/,"/commit").replace(/^\/actions\/runs\/100/,""))
    expect(shape(c.calls)).toEqual(shape(d.calls))
    expect(shape(d.calls).slice(-5)).toEqual(["/actions/runs","/attempts/1","/attempts/1/jobs","/attempts/2","/attempts/2/jobs"])
    expect(attempts(c.result)).toEqual(attempts(d.result))
    expect(attempts(d.result).some((a:string)=>a.endsWith(":3"))).toBe(false)
    expect(attempts(d.result).filter((a:string)=>a.startsWith("ci-job")).length).toBe(2)
    // A and C authored basis remain; B is not selected, named or disclosed.
    for(const id of denied.ids)expect(ids(d.result)).toContain(canonical(id))
    expect(ids(d.result)).not.toContain(canonical(denied.bClaim))
    expect(JSON.stringify(d.result)).not.toContain("confidential")
    expect(d.final).toHaveLength(1);expect(c.final).toHaveLength(1)
    expect(d.final[0].resources.some((r:string)=>decodeURIComponent(r).includes("t03-b"))).toBe(false)
    expect(d.final[0].metadata.view_sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(d.requests.at(-1)).toBe(d.final[0])
  }finally{await control.close();await denied.close()}
},60000)

test("E01 insufficient result is unchanged and a final refusal returns no handle",async()=>{
  const denied=await arm({b:true},{refuseFinal:true})
  try{
    const refused=await denied.run({operation:"discover",question:"Noninterference shared question"})
    expect(refused.result?.status).not.toBe("available")
    expect(refused.result?.view).toBeUndefined()
    expect(JSON.stringify(refused.result??{})).not.toContain("handle")
    expect(refused.requests.length).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.permissionCalls)
  }finally{await denied.close()}
},60000)



test("E01 insufficient result is unchanged by the refused Session",async()=>{
  const control=await arm({b:false}),denied=await arm({b:true})
  try{
    // Only B's refused Session could match this question.
    const query={operation:"discover",question:"zebrafish"}
    const c=await control.run(query),d=await denied.run(query)
    expect(c.result.status).toBe("insufficient")
    expect(d.result.status).toBe("insufficient")
    expect(d.final).toHaveLength(1)
    expect(JSON.stringify(d.result.view?.propositions??[])).not.toContain("confidential")
    expect(d.requests.length).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.permissionCalls)
  }finally{await control.close();await denied.close()}
},60000)

test("E01 reused identity: a required exact job citation is kept and identity is funded once",async()=>{
  const control=await arm({b:false},{cite:"job"}),denied=await arm({b:true},{cite:"job"})
  try{
    const query={operation:"discover",question:"Noninterference shared question"}
    const c=await control.run(query),d=await denied.run(query)
    for(const r of [c,d]){
      expect(r.result.status).toBe("available")
      expect(attempts(r.result)).toEqual(["ci-job:100:3"])
      expect(new Set(r.calls).size).toBe(r.calls.length)
      expect(r.final).toHaveLength(1)
      expect(r.requests.length).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.permissionCalls)
    }
    // The refused Session costs exactly its own two actual decisions.
    expect(d.requests.length-c.requests.length).toBe(2)
    expect(d.calls).toEqual(c.calls)
  }finally{await control.close();await denied.close()}
},60000)

const compareInput=(a:Awaited<ReturnType<typeof arm>>)=>({operation:"compare",question:"Noninterference shared question",left:a.known(a.commits[0]),right:a.known(a.commits[1])})
for(const [name,cCount,expected] of [["fitting two-subject plan",0,["ci-attempt:100:1","ci-attempt:100:2","ci-attempt:101:1","ci-attempt:101:2","ci-job:100:1","ci-job:100:2","ci-job:101:1","ci-job:101:2"]],
  ["smaller shape allocation, equal for both sides",3,["ci-attempt:100:1","ci-attempt:101:1","ci-job:100:1","ci-job:101:1"]]] as const)
test("E01 compare uses one budget for two subjects: "+name,async()=>{
  const control=await arm({b:false},{commits:2,cCount}),denied=await arm({b:true},{commits:2,cCount})
  try{
    const c=await control.run(compareInput(control)),d=await denied.run(compareInput(denied))
    for(const r of [c,d]){
      expect(r.result.status).toBe("available")
      expect(attempts(r.result)).toEqual([...expected])
      expect(r.final).toHaveLength(1)
      expect(r.requests.length).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.permissionCalls)
      expect(r.calls.filter((p:string)=>p.includes("/attempts/")&&!p.includes("/jobs")).length).toBe(expected.filter(x=>x.startsWith("ci-attempt")).length)
    }
    expect(d.calls).toEqual(c.calls)
    expect(JSON.stringify(d.result)).not.toContain("confidential")
  }finally{await control.close();await denied.close()}
},60000)

test("E01 compare that cannot fit is honestly unavailable, with no partial view or final grant",async()=>{
  const denied=await arm({b:true},{commits:2,cCount:9})
  try{
    const r=await denied.run(compareInput(denied))
    expect(r.result.status).toBe("unavailable")
    expect(r.result.view).toBeUndefined()
    expect(r.result.comparison??null).toBeNull()
    expect(r.final).toHaveLength(0)
    expect(r.requests.length).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.permissionCalls)
  }finally{await denied.close()}
},60000)

test("E01 compare final refusal returns no view and no handle",async()=>{
  const denied=await arm({b:true},{commits:2,cCount:0,refuseFinal:true})
  try{
    const r=await denied.run(compareInput(denied))
    expect(r.result?.status).not.toBe("available")
    expect(r.result?.view).toBeUndefined()
    expect(JSON.stringify(r.result??{})).not.toContain("handle")
    expect(r.final).toHaveLength(1)
  }finally{await denied.close()}
},60000)

// Owner-aware spending: a planned stage spends its own held capacity through
// the owner guard and the actual charge, including the last held slot.
const limits={maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000}
const spend=(b:SemanticReadBudget,tag:string,audience:()=>void=()=>{},recover=false)=>b.permission(["loom:test:"+tag],"common",0,audience,()=>{},recover)
const budgetAt=async(used:number)=>{
  const b=new SemanticReadBudget(new AbortController().signal,limits)
  b.reserveFinal(["loom:test:final"],0)
  for(let i=0;i<used;i++)await spend(b,"u"+i)
  return b
}
test("planned owner spends its last held slot; others cannot; a pre-native refusal spends nothing",async()=>{
  const b=await budgetAt(17)
  expect(b.planOwnerWork(7,0)).toEqual({forward:6,reselect:0})
  // Leftover work cannot take planned capacity (24 - 17 used - 1 final - 6 held).
  await expect(spend(b,"outsider")).rejects.toThrow()
  const c=await budgetAt(17)
  c.planOwnerWork(6,0)
  await c.plannedForward(async()=>{
    const before=c.accounting().permissionCalls
    expect(await c.permission(["loom:test:refused"],"common",0,()=>{throw new SemanticReaderUnavailable()},()=>{},true)).toBe(false)
    expect(c.accounting().permissionCalls).toBe(before)
    expect(c.plannedHolds()).toBe(6)
    for(let i=0;i<6;i++){expect(c.canForward("s")).toBe(true);await spend(c,"own"+i)}
    expect(c.plannedHolds()).toBe(0)
    expect(c.canForward("s")).toBe(false)
    await expect(spend(c,"seventh")).rejects.toThrow()
  })
  expect(c.accounting().permissionCalls).toBe(23)
})
test("a native refusal by the planned owner is one actual charge",async()=>{
  const b=await budgetAt(20)
  b.planOwnerWork(3,0)
  await b.plannedForward(async()=>{
    await b.permission(["loom:test:native-refusal"],"common",0,()=>{},()=>{})
    expect(b.accounting().permissionCalls).toBe(21)
    expect(b.plannedHolds()).toBe(2)
  })
})
test("required work outranks a planned reselect and unspent holds leave a replay's opaque count",async()=>{
  const b=await budgetAt(19)
  expect(b.planOwnerWork(2,2)).toEqual({forward:2,reselect:2})
  expect(b.futureOpaqueAdmissions()).toBe(0)
  // Forward cannot buy the reselect capacity; required work can take it.
  await b.plannedForward(async()=>{await spend(b,"f1");await spend(b,"f2")})
  await spend(b,"required")
  expect(b.plannedHolds()).toBe(0)
  expect(b.accounting().permissionCalls).toBe(22)
})

// Source bound for the aggregate byte/character/value allowance: the widest
// supported shape (the 902-resource profile; 120-character identifiers whose
// every ':' is a percent-encoded triple) stays inside it, with and without the
// two decisions of one refused Session, so an identical permitted union is
// never treated differently because earlier decisions consumed the allowance.
for(const refused of [false,true])test("aggregate allowance bound at the widest supported shape"+(refused?" with one refused Session":""),async()=>{
  const enc=encodeURIComponent
  const sid=(i:number)=>String(i).padStart(3,"0")+":".repeat(117),recipient="r".repeat(1)+":".repeat(119)
  const n=refused?289:290
  const discover=Array.from({length:n},(_,i)=>"loom:evidence:discover:session:"+enc(sid(i)))
  const views=Array.from({length:n},(_,i)=>[
    "loom:evidence:inspect:session:"+enc(sid(i))+":view:engineering-history",
    "loom:evidence:disclose:session:"+enc(sid(i))+":view:engineering-history:recipient:"+enc(recipient)]).flat()
  const repo="o".repeat(39)+"/"+"n".repeat(100)
  const external=Array.from({length:16},(_,i)=>"loom:evidence:external:github:"+repo+":GET:"+enc("/repos/"+repo+"/actions/runs/"+i+"/attempts/1/jobs?per_page=100")+":recipient:"+enc(recipient))
  const common=["loom:test:inventory"]
  const b=new SemanticReadBudget(new AbortController().signal,limits)
  b.reserveFinal([...common,...discover,...views],0)
  await b.permission(common,"common",0,()=>{},()=>{})
  b.inventory(289+1)
  await b.permission(discover,"source",n,()=>{},()=>{})
  await b.permission(views,"source",n,()=>{},()=>{})
  if(refused){await b.permission(["loom:evidence:discover:session:b"],"source",1,()=>{},()=>{});await b.permission(["loom:evidence:inspect:session:b:view:x"],"source",1,()=>{},()=>{})}
  for(const r of external)await b.permission([r],"common",0,()=>{},()=>{})
  const union=[...common,...discover,...views,...external]
  expect(union.length).toBeLessThanOrEqual(limits.maxResources)
  expect(b.tryExtendFinal(union)).toBe(true)
  await b.final(union,"{}",0,()=>{},()=>{})
  const a=b.accounting()
  expect(a.permissionBytes).toBeLessThan(1048576)
  console.log("E01 aggregate bound",JSON.stringify({refused,union:union.length,permissionBytes:a.permissionBytes,permissionChars:a.permissionChars,permissionValues:a.permissionValues}))
},60000)
// An explicit external subject plans its reselect action (one qualification and
// one held recheck) from the request shape, so two refused decisions of an
// unrelated Session cannot remove the action that leftover capacity used to decide.
test("E01 explicit subject: the planned reselect action is kept and callable with and without the refused Session",async()=>{
  const control=await arm({b:false},{cCount:4}),denied=await arm({b:true},{cCount:4})
  try{
    for(const a of [control,denied]){
      const r=await a.run({operation:"discover",question:"Noninterference shared question",subject:a.known(a.commits[0])})
      expect(r.result.status).toBe("available")
      const reselect=r.result.view.navigation.find((n:any)=>n.purpose==="reselect")
      expect(reselect).toBeDefined()
      expect(JSON.stringify(r.result.view.gaps)).not.toContain("requires an independently supplied eligible locator")
      expect(r.final).toHaveLength(1)
      expect(r.requests.length).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.permissionCalls)
      const again=await a.run(reselect.input)
      expect(again.result.status).toBe("available")
      expect(JSON.stringify(again.result)).not.toContain("confidential")
    }
  }finally{await control.close();await denied.close()}
},60000)
