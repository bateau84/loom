import { expect,test } from "bun:test"
import { Database } from "bun:sqlite"
import { canonical } from "../../src/model.js"
import { createHash } from "node:crypto"
import { createLoomCore } from "../../src/plugin.js"
import { registeredLoom } from "../helpers/registered-loom.js"
import { fixture,actor,count,raw,unavailable } from "./fixture.js"
import type { ExternalOriginalTransport, DocumentContinuityEvidence } from "../../src/external-originals.js"
import type { SemanticRecordingOwner } from "../../src/semantic-ack.js"
import type { NativeLedgerReadOwner } from "../../src/semantic-native-read.js"
import { isLedgerPin } from "../../src/semantic-reader.js"
import { futureReadFits, SemanticReadBudget, SEMANTIC_READ_LIMITS } from "../../src/semantic-read-budget.js"

for(const scenario of ["existing","M01 conflicting head","M02 optional refusal","M03 exact subjects","T08 pinned frontier"] as const)test("T06 registered CI journey: "+scenario,async()=>{
  const f=fixture(true)
  const repo="fixture/ci",oid="a".repeat(40),prefix="/repos/"+repo,repository_id=42
  const locator="https://github.com/"+repo+"/commit/"+oid
  const repository={id:repository_id,full_name:repo},head={id:100,head_sha:oid,repository,head_repository:repository}
  const routes=new Map<string,unknown>([[prefix,repository],[prefix+"/git/commits/"+oid,{sha:oid,tree:{sha:"b".repeat(40)},parents:[],message:"Fixture commit",author:{},committer:{}}],
    [prefix+"/git/commits/"+"c".repeat(40),{sha:"c".repeat(40),tree:{sha:"b".repeat(40)},parents:[],message:"Different checkout",author:{},committer:{}}],
    [prefix+"/actions/runs?head_sha="+oid+"&per_page=10&page=1",{total_count:1,workflow_runs:[{...head,run_attempt:2}]}]])
  for(const n of [1,2]){
    const conclusion=n===1?"failure":"success"
    routes.set(prefix+"/actions/runs/100/attempts/"+n,{...head,run_attempt:n,status:"completed",conclusion})
    const job={id:10+n,run_id:100,run_attempt:n,head_sha:oid,status:"completed",conclusion}
    routes.set(prefix+"/actions/runs/100/attempts/"+n+"/jobs?per_page=10&page=1",{total_count:1,jobs:[job]})
    routes.set(prefix+"/actions/runs/100/attempts/"+n+"/jobs?per_page=100",{total_count:1,jobs:[job]})
    routes.set(prefix+"/actions/jobs/"+(10+n),job)
    routes.set(prefix+"/actions/jobs/"+(10+n)+"/logs","fixture checkout "+("c".repeat(40))+"\n"+("test event 🚲\n".repeat(900)))
  }
  const calls:string[]=[]
  let abortLog:AbortController|undefined,abortAudience:AbortController|undefined
  let changeHead=false,changedHead=false,denyCollection=false,denyRevision=false,denyLocator=false
  const transport:ExternalOriginalTransport=async path=>{
    calls.push(path)
    if(path.endsWith("/logs")&&abortLog)abortLog.abort(new Error("Controlled actual source cancellation"))
    if(!routes.has(path))throw Error("Unexpected fixture endpoint")
    if(changeHead&&path===prefix+"/actions/jobs/11")changedHead=true
    const original=routes.get(path)
    const value=changedHead&&path.startsWith(prefix+"/actions/")&&original&&typeof original==="object"?
      JSON.parse(JSON.stringify(original).replaceAll(oid,"c".repeat(40))):original
    return {status:200,body:Buffer.from(path.endsWith("/logs")?String(value):JSON.stringify(value))}
  }
  let write=true,external=true,host:Awaited<ReturnType<typeof registeredLoom>>|undefined,db:Database|undefined
  const exact={key:{kind:"git-commit",repo:{host:"github.com",repository_id},commit:oid},revision:"commit:"+oid,representation:"owner-fields",resolution:{kind:"github",locator}}
  const writeMaterial:unknown[][]=[],combined:unknown[]=[]
  const author:SemanticRecordingOwner={
    assertDeployment(location){if(location.state_path!==f.path)unavailable()},
    forInvocation(invocation){return {...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
      assertWrite(proposal,material){
        if(!write||JSON.parse(proposal).actor.session_id!==invocation.actor.session_id)unavailable()
        writeMaterial.push([...material])
      },
      assertPageWrite(proposal,material,parent){
        if(!write||JSON.parse(proposal).actor.session_id!==invocation.actor.session_id)unavailable()
        combined.push(parent);writeMaterial.push([...material])
      },
      assertAcknowledgement(){if(!write)unavailable()}
    }}
  }
  const reader={
    limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
    assertInvocation(){},assertInventory(){},
    assertAudience(_actual,request){
      if(denyCollection&&request.resources.some(r=>decodeURIComponent(r).includes("/actions/runs?head_sha=")))unavailable()
      if(denyRevision&&request.resources.some(r=>decodeURIComponent(r).includes("/git/commits/"+"c".repeat(40)))){
        abortAudience?.abort(new Error("Controlled external dependency cancellation"))
        unavailable()
      }
    },assertSession(){},assertBasis(){},
    assertQualifiedLocator(value:string){if(denyLocator||!value.startsWith("https://github.com/"+repo+"/"))unavailable()},
    github:{transport,assertRepository(name:string){if(!external||name!==repo)unavailable()}}
  } satisfies NativeLedgerReadOwner & {github:{transport:ExternalOriginalTransport;assertRepository(name:string):void}}
  try{
    f.closeConnection()
    const start=()=>registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.5.1",core:createLoomCore(author,reader)})
    host=await start()
    db=new Database(f.path)
    const input={operation:"add",kind:"assessment",statement:"Quorum restore freshness assessment",verdict:"inconclusive",session_only:true,
      semantic:{version:1,subjects:[{kind:"source",ref:{kind:"known",ref:{kind:"github",locator}}}],limitations:["Reported judgment, not verified."]}}
    const before=count(db)
    write=false
    await expect(host.invoke("record",input,actor.session_id,actor.agent)).rejects.toThrow()
    expect(count(db)).toBe(before)
    write=true
    const ack=(await host.invoke("record",input,actor.session_id,actor.agent)).result
    expect(ack.format).toBe("loom-semantic-record/v1")
    const original=raw(db,ack.record.key.record_id),saved=JSON.parse(original)
    expect(saved.data.artifact_refs).toEqual([])
    expect(saved.action_id).toBeUndefined()
    expect(saved.data.semantic_v1.statement.scope.subjects[0].ref.pin).toEqual(exact)
    expect(saved.data.semantic_v1.statement.dependencies.required).toContainEqual({kind:"source",pin:exact})
    expect(writeMaterial.at(-1)).toContainEqual(exact)
    expect(JSON.stringify(ack)).not.toContain(locator)
    expect(JSON.stringify(ack)).not.toContain('"resolution"')
    expect(calls.some(path=>path.includes("/actions/"))).toBe(false)
    await host.close();host=await start()
    const discovered=(await host.invoke("history",{operation:"discover",question:"Quorum restore freshness assessment?"},actor.session_id,actor.agent)).result
    expect(discovered.status).toBe("available")
    expect(discovered.view.propositions.some((p:any)=>canonical(p.id)===canonical(ack.claims[0].id))).toBe(true)
    const relations=discovered.view.propositions.flatMap((p:any)=>p.relations)
    expect(relations.some((rel:any)=>rel.kind==="references-commit")).toBe(true)
    expect(relations.filter((rel:any)=>rel.kind==="workflow-head").length).toBeGreaterThanOrEqual(4)
    expect(discovered.view.navigation.some((a:any)=>a.purpose==="inspect"&&a.target?.key.kind==="ci-job"&&a.target.key.attempt===1)).toBe(true)
    expect(discovered.view.navigation.some((a:any)=>a.purpose==="inspect"&&a.target?.key.kind==="ci-job"&&a.target.key.attempt===2)).toBe(true)
    expect(JSON.stringify(discovered)).not.toContain('"resolution"')
    expect(calls.some(path=>path.endsWith("/logs"))).toBe(false)
    const old=discovered.view.navigation.find((a:any)=>a.purpose==="inspect"&&a.target?.key.kind==="ci-job"&&a.target.key.attempt===1)
    if(scenario==="T08 pinned frontier"){
      // A later completed attempt is outside this already issued partial
      // history basis. It may contribute to a fresh selection, not silently
      // replace the exact contributing proof of a returned action.
      const runs=prefix+"/actions/runs?head_sha="+oid+"&per_page=10&page=1"
      const third=prefix+"/actions/runs/100/attempts/3"
      routes.set(runs,{total_count:1,workflow_runs:[{...head,run_attempt:3,status:"completed",conclusion:"success"}]})
      routes.set(third,{...head,run_attempt:3,status:"completed",conclusion:"success"})
      const thirdJob={id:13,run_id:100,run_attempt:3,head_sha:oid,status:"completed",conclusion:"success"}
      routes.set(third+"/jobs?per_page=10&page=1",{total_count:1,jobs:[thirdJob]})
      routes.set(third+"/jobs?per_page=100",{total_count:1,jobs:[thirdJob]})
      const start=calls.length
      const retained=(await host.invoke("history",old.input,actor.session_id,actor.agent)).result
      expect(retained.status).toBe("available")
      expect(retained.representation.pin).toEqual(old.target)
      expect(calls.slice(start).some(path=>path.startsWith(third))).toBe(false)
      const freshStart=calls.length
      const fresh=(await host.invoke("history",{operation:"discover",question:"Quorum restore freshness assessment?"},actor.session_id,actor.agent)).result
      expect(fresh.status).toBe("available")
      // The fresh forward window is fixed (run list, attempts 1 and 2 with
      // memberships). The completed run-list row establishes its own latest
      // attempt 3 by derivation: no attempt-3 read and no attempt-3 job.
      const freshFacts=fresh.view.propositions.flatMap((p:any)=>p.relations).filter((r:any)=>r.kind==="workflow-head")
      const freshAttempts=freshFacts.map((r:any)=>r.from.pin.key.attempt)
      expect(freshAttempts).toContain(1);expect(freshAttempts).toContain(2);expect(freshAttempts).toContain(3)
      expect(freshFacts.some((r:any)=>r.from.pin.key.kind==="ci-attempt"&&r.from.pin.key.attempt===3&&r.basis.includes("success"))).toBe(true)
      expect(freshFacts.some((r:any)=>r.from.pin.key.kind==="ci-job"&&r.from.pin.key.attempt===3)).toBe(false)
      expect(calls.slice(freshStart).some(path=>path.startsWith(third))).toBe(false)
      // The opposite control: a selected conclusion changes, so the
      // returned parent is invalid before any child lookup/log access.
      const first=prefix+"/actions/runs/100/attempts/1"
      routes.set(first,{...head,run_attempt:1,status:"completed",conclusion:"success"})
      const invalidStart=calls.length
      const invalid=(await host.invoke("history",old.input,actor.session_id,actor.agent)).result
      expect(invalid.status).toBe("invalidated")
      expect(invalid.fragment).toBeUndefined()
      expect(calls.slice(invalidStart).some(path=>path===prefix+"/actions/jobs/11"||path.endsWith("/logs"))).toBe(false)
      return
    }
    if(scenario==="M01 conflicting head"){
      changeHead=true
      const rejected=(await host.invoke("history",old.input,actor.session_id,actor.agent)).result
      expect(changedHead).toBe(true)
      expect(rejected.status).toBe("invalidated")
      expect(rejected.fragment).toBeUndefined()
      expect(rejected.navigation).toBeUndefined()
      expect(calls.some(p=>p.endsWith("/logs"))).toBe(false)
      changeHead=false;changedHead=false
      const recovered=(await host.invoke("history",old.input,actor.session_id,actor.agent)).result
      expect(recovered.status).toBe("available")
      return
    }
    if(scenario==="M02 optional refusal"){
      const query={operation:"discover",question:"Quorum restore freshness assessment?"}
      denyCollection=true
      const start=calls.length
      const result=(await host.invoke("history",query,actor.session_id,actor.agent)).result
      expect(result.status).toBe("available")
      expect(result.view.propositions.some((p:any)=>canonical(p.id)===canonical(ack.claims[0].id))).toBe(true)
      expect(result.view.propositions.flatMap((p:any)=>p.relations).some((r:any)=>r.kind==="workflow-head")).toBe(false)
      expect(calls.slice(start).some(p=>p.includes("/actions/"))).toBe(false)
      denyCollection=false
      const rerun=prefix+"/actions/runs/100/attempts/2"
      routes.set(rerun,{...head,run_attempt:2,status:"in_progress",conclusion:null})
      const partial=(await host.invoke("history",query,actor.session_id,actor.agent)).result
      expect(partial.status).toBe("available")
      const facts=partial.view.propositions.flatMap((p:any)=>p.relations).filter((r:any)=>r.kind==="workflow-head")
      expect(facts.some((r:any)=>r.from.pin.key.kind==="ci-job"&&r.from.pin.key.attempt===1&&r.basis.includes("failure"))).toBe(true)
      expect(facts.some((r:any)=>r.from.pin.key.attempt===2)).toBe(false)
      expect(partial.view.coverage.every((x:any)=>x.state==="partial")).toBe(true)
      // M06: B requires a separate retained external revision. Its
      // refusal is required for B, not for independently eligible A/C.
      const other="c".repeat(40),otherLocator="https://github.com/"+repo+"/commit/"+other
      const bRef={kind:"known",ref:{kind:"github",locator:otherLocator}}
      const b=(await host.invoke("record",{...input,statement:"Quorum restore freshness assessment B confidential control",semantic:{version:1,
        subjects:[{kind:"source",ref:bRef}],limitations:["B dependent only"]}},actor.session_id,actor.agent)).result
      const c=(await host.invoke("record",{...input,statement:"Quorum restore freshness assessment C independent support",semantic:{version:1,
        subjects:[{kind:"described",description:"Quorum restore freshness"}],limitations:["Independent supporting judgment"]}},actor.session_id,actor.agent)).result
      // Keep optional collection refusal independent of B's required
      // identity refusal; A and C must survive with no B contribution.
      denyCollection=true
      const parent=(await host.invoke("history",query,actor.session_id,actor.agent)).result
      expect(parent.status).toBe("available")
      for(const id of [ack.claims[0].id,b.claims[0].id,c.claims[0].id])
        expect(parent.view.propositions.some((p:any)=>canonical(p.id)===canonical(id))).toBe(true)
      const parentInspect=parent.view.navigation.find((n:any)=>n.purpose==="inspect"&&canonical(n.target)===canonical(ack.record))
      expect(parentInspect).toBeDefined()
      denyRevision=true
      const beforeCalls=calls.length,beforeAssertions=host.permissionRequests.length
      const surviving=(await host.invoke("history",query,actor.session_id,actor.agent)).result
      expect(surviving.status).toBe("available")
      for(const id of [ack.claims[0].id,c.claims[0].id])
        expect(surviving.view.propositions.some((p:any)=>canonical(p.id)===canonical(id))).toBe(true)
      const publicView=JSON.stringify(surviving)
      expect(publicView).not.toContain("B confidential control")
      expect(publicView).not.toContain(b.record.key.record_id)
      expect(publicView).not.toContain(other)
      expect(calls.slice(beforeCalls)).not.toContain(prefix+"/git/commits/"+other)
      const final=host.permissionRequests.slice(beforeAssertions).filter(req=>req.metadata?.view_sha256)
      expect(final).toHaveLength(1)
      expect(final[0].resources.some((r:string)=>decodeURIComponent(r).includes("/git/commits/"+oid))).toBe(true)
      expect(final[0].resources.some((r:string)=>decodeURIComponent(r).includes(other))).toBe(false)
      const invalidParent=(await host.invoke("history",parentInspect.input,actor.session_id,actor.agent)).result
      expect(invalidParent.status).toBe("invalidated")
      expect(invalidParent.fragment).toBeUndefined()
      const survivingInspect=surviving.view.navigation.find((n:any)=>n.purpose==="inspect"&&canonical(n.target)===canonical(ack.record))
      expect(survivingInspect).toBeDefined()
      const admittedAgain=(await host.invoke("history",survivingInspect.input,actor.session_id,actor.agent)).result
      expect(admittedAgain.status).toBe("available")
      expect(admittedAgain.representation.pin).toEqual(ack.record)
      const exactB=(await host.invoke("history",{operation:"inspect",ref:{kind:"pin",pin:b.record},representation:"ledger-original"},actor.session_id,actor.agent)).result
      expect(exactB.status).not.toBe("available")
      expect(exactB.fragment).toBeUndefined()
      const exactExternal=(await host.invoke("history",{operation:"inspect",ref:bRef.ref,representation:"owner-fields"},actor.session_id,actor.agent)).result
      expect(exactExternal.status).not.toBe("available")
      const refusedCompare=(await host.invoke("history",{operation:"compare",question:"Quorum restore freshness",
        left:{kind:"known",ref:{kind:"github",locator}},right:bRef},actor.session_id,actor.agent)).result
      expect(refusedCompare.status).not.toBe("available")
      expect(refusedCompare.comparison??null).toBeNull()
      expect(refusedCompare.view??null).toBeNull()
      denyRevision=false
      host.permission.beforeReturn=async req=>{
        if(req.resources.some((r:string)=>decodeURIComponent(r).includes("/git/commits/"+other)))throw Error("Terminal external dependency refusal")
      }
      try{
        await expect(host.invoke("history",query,actor.session_id,actor.agent)).rejects.toThrow("Terminal external dependency refusal")
      }finally{host.permission.beforeReturn=undefined}
      denyRevision=true;abortAudience=new AbortController()
      try{
        await expect(host.tools.get("history").execute(query,{sessionID:actor.session_id,agent:actor.agent,messageID:"message",id:"tool-call",signal:abortAudience.signal})).rejects.toThrow("Controlled external dependency cancellation")
      }finally{abortAudience=undefined;denyRevision=false}
      const restored=(await host.invoke("history",query,actor.session_id,actor.agent)).result
      expect(restored.status).toBe("available")
      expect(restored.view.propositions.some((p:any)=>canonical(p.id)===canonical(b.claims[0].id))).toBe(true)
      expect(raw(db,ack.record.key.record_id)).toBe(original)
      return
    }
    if(scenario==="M03 exact subjects"){
      const other="c".repeat(40),otherLocator="https://github.com/"+repo+"/commit/"+other
      const otherHead={id:101,head_sha:other,repository,head_repository:repository}
      routes.set(prefix+"/actions/runs?head_sha="+other+"&per_page=10&page=1",{total_count:1,workflow_runs:[{...otherHead,run_attempt:1}]})
      routes.set(prefix+"/actions/runs/101/attempts/1",{...otherHead,run_attempt:1,status:"completed",conclusion:"success"})
      routes.set(prefix+"/actions/runs/101/attempts/1/jobs?per_page=10&page=1",{total_count:1,jobs:[{id:21,run_id:101,run_attempt:1,head_sha:other,status:"completed",conclusion:"success"}]})
      const ref=(url:string)=>({kind:"known",ref:{kind:"github",locator:url}})
      const aRef=ref(locator),bRef=ref(otherLocator)
      const b=(await host.invoke("record",{...input,statement:"Contrary revision beta judgment",semantic:{version:1,
        subjects:[{kind:"source",ref:bRef}],checks:[{proposition:"Revision B check",subject:{kind:"source",ref:bRef},
          result:"pass",coverage:"B only"}],limitations:["B only"]}},actor.session_id,actor.agent)).result
      const known=(await host.invoke("history",{operation:"discover",question:"Completely different vocabulary",subject:aRef},actor.session_id,actor.agent)).result
      expect(known.status).toBe("available")
      expect(known.view.subject.ref.pin.key).toEqual(exact.key)
      expect(known.view.propositions.some((p:any)=>canonical(p.id)===canonical(ack.claims[0].id))).toBe(true)
      expect(known.view.propositions.some((p:any)=>canonical(p.id)===canonical(b.claims[0].id))).toBe(false)
      expect(JSON.stringify(known)).not.toContain('"resolution"')
      const fresh=known.view.navigation.find((n:any)=>n.purpose==="reselect")
      expect(fresh.input.subject.ref.pin.key).toEqual(exact.key)
      const again=(await host.invoke("history",fresh.input,actor.session_id,actor.agent)).result
      expect(again.status).toBe("available")
      expect(again.view.subject.ref.pin.key).toEqual(exact.key)
      // Exact subject remains meaningful even if the distinct public
      // locator disclosure is unavailable; do not broaden reselect.
      denyLocator=true
      const oldInspect=known.view.navigation.find((n:any)=>n.purpose==="inspect"&&n.target?.key.kind==="git-commit")
      expect(oldInspect).toBeDefined()
      const invalidParent=(await host.invoke("history",oldInspect.input,actor.session_id,actor.agent)).result
      expect(invalidParent.status).toBe("invalidated")
      const locatorDenied=(await host.invoke("history",fresh.input,actor.session_id,actor.agent)).result
      expect(locatorDenied.status).toBe("available")
      expect(locatorDenied.view.subject.ref.pin.key).toEqual(exact.key)
      expect(locatorDenied.view.navigation.some((n:any)=>n.purpose==="reselect")).toBe(false)
      expect(JSON.stringify(locatorDenied)).not.toContain(locator)
      denyLocator=false
      const compare={operation:"compare",question:"Exact revision comparison",left:aRef,right:bRef,limit:2}
      const compared=(await host.invoke("history",compare,actor.session_id,actor.agent)).result
      expect(compared.status).toBe("available")
      expect(compared.comparison.left_propositions).toEqual([ack.claims[0].id])
      expect(compared.comparison.right_propositions).toEqual([b.claims[0].id])
      const facts=compared.view.propositions.flatMap((p:any)=>p.relations).filter((r:any)=>r.kind==="workflow-head")
      expect(facts.some((r:any)=>r.from.pin.key.run===100&&r.to.key.commit===oid)).toBe(true)
      expect(facts.some((r:any)=>r.from.pin.key.run===101&&r.to.key.commit===other)).toBe(true)
      expect(compared.view.propositions.find((p:any)=>canonical(p.id)===canonical(b.claims[0].id)).checks[0].coverage).toBe("B only")
      // T08 S01: exercise a real returned comparison continuation, not a
      // separately rendered fixture. A comparison side includes the same
      // complete public pin as its basis, even on an empty-membership side.
      const single=(await host.invoke("history",{...compare,limit:1},actor.session_id,actor.agent)).result
      expect(single.status).toBe("available")
      const next=single.view.navigation.find((n:any)=>n.purpose==="continue")
      expect(next).toBeDefined()
      const jsonPage=(await host.invoke("history",next.input,actor.session_id,actor.agent)).result
      expect(jsonPage.status).toBe("available")
      const beforeMarkdown=host.permissionRequests.length
      const markdown=(await host.tools.get("history").execute({...next.input,response_format:"markdown"},{
        sessionID:actor.session_id,agent:actor.agent,messageID:"message",id:"tool-call",signal:new AbortController().signal
      })).content
      const marker="\n\n## Complete machine-readable result\n\n    "
      const appendix=markdown.lastIndexOf(marker)
      expect(appendix).toBeGreaterThan(0)
      const markdownPage=JSON.parse(markdown.slice(appendix+marker.length)).result
      expect(markdownPage.status).toBe("available")
      expect(markdownPage.comparison).toEqual(jsonPage.comparison)
      const view=markdownPage.view as typeof jsonPage.view
      expect(view.propositions).toEqual(jsonPage.view.propositions)
      const navigationMeaning=(actions:any[])=>actions.map(({input,...action})=>{
        const {handle,...rest}=input
        return {...action,input:rest}
      })
      const referenceMeaning=(refs:any[])=>refs.map(({reference,...offer})=>({...offer,reference:{kind:reference.kind,target_kind:reference.target_kind}}))
      expect(navigationMeaning(view.navigation)).toEqual(navigationMeaning(jsonPage.view.navigation))
      expect(referenceMeaning(view.record_references)).toEqual(referenceMeaning(jsonPage.view.record_references))
      const final=host.permissionRequests.slice(beforeMarkdown).filter(r=>r.metadata?.view_sha256)
      expect(final).toHaveLength(1)
      expect(final[0].metadata?.view_sha256).toBe(createHash("sha256").update(markdown,"utf8").digest("hex"))
      expect(Buffer.byteLength(markdown,"utf8")).toBeLessThanOrEqual(32768)
      expect(markdown.split("\n").length).toBeLessThanOrEqual(1000)
      const human=markdown.slice(0,appendix)
        .replace(/\\([\\`*_{}\[\]()#+.!|~-])/g,"$1")
      const line=human.split("\n").find((l:string)=>l.startsWith("Comparison: "))
      expect(line).toBeDefined()
      const comparison=JSON.parse(line!.slice("Comparison: ".length))
      expect(comparison.left_propositions).toEqual(jsonPage.comparison.left_propositions)
      expect(comparison.right_propositions).toEqual(jsonPage.comparison.right_propositions)
      for(const side of ["left","right"] as const){
        const exact=jsonPage.comparison[side].ref.pin
        const projected=comparison[side].ref
        expect(projected.pin.identity).toEqual(exact)
        expect(projected.basis).toEqual([{page_pin:projected.pin.page_pin}])
        expect(Number.isSafeInteger(projected.pin.page_pin)).toBe(true)
        expect(human.split(JSON.stringify(exact)).length-1).toBe(1)
      }
      expect(comparison.left.ref.pin.page_pin).not.toBe(comparison.right.ref.pin.page_pin)
      denyRevision=true
      const refused=(await host.invoke("history",compare,actor.session_id,actor.agent)).result
      expect(refused.status).not.toBe("available")
      expect(refused.comparison??null).toBeNull()
      expect(refused.view??null).toBeNull()
      denyRevision=false
      return
    }
    const pageOffer=discovered.view.record_references.find((a:any)=>a.target?.pin?.key.kind==="ci-job"&&a.target.pin.key.attempt===1)
    expect(pageOffer).toBeDefined()
    const combinedInput={operation:"add",kind:"result",statement:"Explicit different checkout evidence",semantic:{version:1,evidence:[
      {ref:pageOffer.reference,role:"citation",stage:"cited"},
      {ref:{kind:"known",ref:{kind:"github",locator:"https://github.com/"+repo+"/commit/"+"c".repeat(40)}},role:"tested-checkout",stage:"cited"}
    ]}}
    const beforeCombined=count(db)
    const blockedCalls=calls.length
    const foreign=(await host.invoke("history",old.input,"foreign-recipient",actor.agent)).result
    expect(foreign.status).toBe("invalidated")
    expect(calls.length).toBe(blockedCalls)
    external=false
    await expect(host.invoke("record",combinedInput,actor.session_id,actor.agent)).rejects.toThrow()
    expect(count(db)).toBe(beforeCombined)
    external=true
    const resourceLimit=reader.limits.maxResources
    reader.limits.maxResources=2
    await expect(host.invoke("record",combinedInput,actor.session_id,actor.agent)).rejects.toThrow()
    expect(count(db)).toBe(beforeCombined)
    reader.limits.maxResources=resourceLimit
    write=false
    await expect(host.invoke("record",combinedInput,actor.session_id,actor.agent)).rejects.toThrow()
    expect(count(db)).toBe(beforeCombined)
    write=true
    host.permission.beforeReturn=async req=>{if(req.metadata?.view_sha256)write=false}
    try{
      await expect(host.invoke("record",combinedInput,actor.session_id,actor.agent)).rejects.toThrow()
      expect(count(db)).toBe(beforeCombined)
    }finally{host.permission.beforeReturn=undefined;write=true}
    const permissionStart=host.permissionRequests.length,ownerStart=calls.length
    const combinedAck=(await host.invoke("record",combinedInput,actor.session_id,actor.agent)).result
    expect(combinedAck.format).toBe("loom-semantic-record/v1")
    expect(combined).toHaveLength(1)
    const writePermissions=host.permissionRequests.slice(permissionStart)
    expect(writePermissions.length).toBeLessThanOrEqual(24)
    expect(calls.length-ownerStart).toBeLessThanOrEqual(16)
    const finalRequests=writePermissions.filter(req=>req.metadata?.view_sha256)
    expect(finalRequests).toHaveLength(1)
    expect(finalRequests[0].resources.some((r:string)=>decodeURIComponent(r).includes("/git/commits/"+"c".repeat(40)))).toBe(true)
    expect(finalRequests[0].resources.some((r:string)=>decodeURIComponent(r).includes("/actions/runs/100/attempts/1/jobs"))).toBe(true)
    const combinedSaved=JSON.parse(raw(db,combinedAck.record.key.record_id))
    expect(combinedSaved.data.artifact_refs).toEqual([])
    expect(combinedSaved.data.semantic_v1.statement.evidence.map((e:any)=>e.role)).toEqual(["citation","tested-checkout"])
    expect(combinedSaved.data.semantic_v1.statement.evidence.every((e:any)=>e.strength==="reported")).toBe(true)
    const attempt=discovered.view.navigation.find((a:any)=>a.purpose==="inspect"&&a.target?.key.kind==="ci-attempt"&&a.target.key.attempt===1)
    const inspectedAttempt=(await host.invoke("history",attempt.input,actor.session_id,actor.agent)).result
    expect(inspectedAttempt.status).toBe("available")
    expect(inspectedAttempt.representation.pin).toEqual(attempt.target)
    const ownerFields=JSON.parse(inspectedAttempt.fragment.content_json)
    expect(ownerFields.encoding).toBe("owner-fields")
    expect(ownerFields.value.original.conclusion).toBe("failure")
    const inspected=(await host.invoke("history",old.input,actor.session_id,actor.agent)).result
    expect(inspected.status).toBe("available")
    expect(inspected.representation.pin).toEqual(old.target)
    expect(inspected.fragment.content_json).toContain("fixture checkout")
    expect(JSON.stringify(inspected)).not.toContain('"resolution"')
    const next=inspected.navigation.find((a:any)=>a.purpose==="continue")
    expect(next).toBeDefined()
    const logPath=prefix+"/actions/jobs/11/logs",oldLog=routes.get(logPath)
    routes.set(logPath,String(oldLog)+"changed")
    const changed=(await host.invoke("history",next.input,actor.session_id,actor.agent)).result
    expect(changed.status).not.toBe("available")
    expect(changed.fragment).toBeUndefined()
    routes.set(logPath,oldLog)
    const second=(await host.invoke("history",next.input,actor.session_id,actor.agent)).result
    expect(second.status).toBe("available")
    expect(second.fragment.from).toBe(inspected.fragment.to)
    expect(second.fragment.content_json_sha256).toBe(inspected.fragment.content_json_sha256)
    const pieces=[inspected.fragment.content_json]
    let part=second,offset=inspected.fragment.to
    for(let i=0;i<20;i++){
      expect(part.status).toBe("available")
      expect(part.representation).toEqual(inspected.representation)
      expect(part.fragment.from).toBe(offset)
      expect(part.fragment.to-offset).toBe(part.fragment.content_json.length)
      expect(part.fragment.content_json_sha256).toBe(inspected.fragment.content_json_sha256)
      expect(Buffer.from(part.fragment.content_json).toString("utf8")).toBe(part.fragment.content_json)
      pieces.push(part.fragment.content_json);offset=part.fragment.to
      const next=part.navigation.find((n:any)=>n.purpose==="continue")
      if(offset===inspected.fragment.total_characters){expect(next).toBeUndefined();break}
      expect(next).toBeDefined()
      part=(await host.invoke("history",next.input,actor.session_id,actor.agent)).result
    }
    const stream=pieces.join(""),hash=(value:string)=>createHash("sha256").update(value).digest("hex")
    expect(offset).toBe(inspected.fragment.total_characters)
    expect(stream.length).toBe(inspected.fragment.total_characters)
    expect(Buffer.byteLength(stream)).toBe(inspected.fragment.total_utf8_bytes)
    expect(hash(stream)).toBe(inspected.fragment.content_json_sha256)
    const reconstructed=JSON.parse(stream)
    expect(canonical(reconstructed)).toBe(stream)
    expect(hash(canonical(reconstructed.value))).toBe(inspected.representation.representation_sha256)
    expect(reconstructed.value.original.log.content).toBe(oldLog)
    const inverse=inspected.navigation.find((a:any)=>a.purpose==="expand")
    expect(inverse).toBeDefined()
    const back=(await host.invoke("history",inverse.input,actor.session_id,actor.agent)).result
    expect(back.status).toBe("available")
    expect(back.view.propositions.some((p:any)=>canonical(p.id)===canonical(ack.claims[0].id))).toBe(true)
    const jobLocator="https://github.com/"+repo+"/actions/runs/100/attempts/1/jobs/11"
    await host.close();host=await start()
    const inspectRequest={operation:"inspect",ref:{kind:"github",locator:jobLocator},representation:"owner-original"}
    const wrongAttempt={...inspectRequest,ref:{kind:"github",locator:jobLocator.replace("/attempts/1/","/attempts/2/")}}
    const wrongFork=prefix+"/actions/runs/100/attempts/1",originalAttempt=routes.get(wrongFork)
    let beforeOwner=calls.length
    expect((await host.invoke("history",wrongAttempt,actor.session_id,actor.agent)).result.status).not.toBe("available")
    expect(calls.slice(beforeOwner).some(p=>p.endsWith("/logs"))).toBe(false)
    routes.set(wrongFork,{...head,head_repository:{id:43},run_attempt:1,status:"completed"})
    beforeOwner=calls.length
    expect((await host.invoke("history",inspectRequest,actor.session_id,actor.agent)).result.status).not.toBe("available")
    expect(calls.slice(beforeOwner).some(p=>p.endsWith("/logs"))).toBe(false)
    routes.set(wrongFork,originalAttempt)
    const membership=prefix+"/actions/runs/100/attempts/1/jobs?per_page=100",originalMembership=routes.get(membership)
    routes.set(membership,{total_count:2,jobs:[{id:11,run_id:100,run_attempt:1,head_sha:oid,status:"completed"},{id:11,run_id:100,run_attempt:1,head_sha:oid,status:"completed"}]})
    beforeOwner=calls.length
    expect((await host.invoke("history",inspectRequest,actor.session_id,actor.agent)).result.status).not.toBe("available")
    expect(calls.slice(beforeOwner).some(p=>p.endsWith("/logs"))).toBe(false)
    // M07: a valid selected member cannot make an inconsistent complete
    // attempt membership response an exact original.
    const member={id:11,run_id:100,run_attempt:1,head_sha:oid,status:"completed",conclusion:"failure"}
    const unrelated={...member,id:31}
    for(const jobs of [[member,unrelated,unrelated],[member,{...unrelated,run_attempt:2}],
      [member,{...unrelated,head_sha:"c".repeat(40)}],[member,...Array.from({length:100},(_,i)=>({...unrelated,id:100+i}))]]){
      routes.set(membership,{total_count:jobs.length,jobs})
      beforeOwner=calls.length
      const malformed=(await host.invoke("history",inspectRequest,actor.session_id,actor.agent)).result
      expect(malformed.status).not.toBe("available")
      expect(malformed.fragment).toBeUndefined()
      expect(calls.slice(beforeOwner)).toContain(membership)
      expect(calls.slice(beforeOwner).some(p=>p.endsWith("/logs"))).toBe(false)
    }
    routes.set(membership,originalMembership)
    host.permission.beforeReturn=async req=>{
      if(req.metadata?.view_sha256)throw {_tag:"Tool.Error",error:{_tag:"Permission.BlockedError"}}
    }
    try{
      const revoked=(await host.invoke("history",inspectRequest,actor.session_id,actor.agent)).result
      expect(revoked.status).not.toBe("available");expect(revoked.fragment).toBeUndefined()
    }finally{host.permission.beforeReturn=undefined}
    abortLog=new AbortController()
    try{
      await expect(host.tools.get("history").execute(inspectRequest,{sessionID:actor.session_id,agent:actor.agent,messageID:"message",id:"tool-call",signal:abortLog.signal})).rejects.toThrow("Controlled actual source cancellation")
    }finally{abortLog=undefined}
    const known=(await host.invoke("history",inspectRequest,actor.session_id,actor.agent)).result
    expect(known.status).toBe("available")
    expect(known.representation.pin).toEqual(old.target)
    const reference=known.record_references[0].reference
    const sparse={operation:"add",kind:"result",statement:"Sparse exact job citation",semantic:{version:1,evidence:[{ref:reference,role:"citation"}]}}
    const beforeSparse=count(db)
    routes.set(logPath,String(oldLog)+"changed")
    await expect(host.invoke("record",sparse,actor.session_id,actor.agent)).rejects.toThrow()
    expect(count(db)).toBe(beforeSparse)
    routes.set(logPath,oldLog)
    const cited=(await host.invoke("record",sparse,actor.session_id,actor.agent)).result
    const retained=raw(db,cited.record.key.record_id)
    expect(JSON.parse(retained).data.artifact_refs).toEqual([])
    expect(JSON.parse(retained).data.semantic_v1.statement.evidence[0].ref.pin.key).toEqual(old.target.key)
    await host.close();host=await start()
    const found=(await host.invoke("history",{operation:"discover",question:"Sparse exact job citation"},actor.session_id,actor.agent)).result
    expect(found.status).toBe("available")
    expect(found.view.propositions.some((p:any)=>canonical(p.id)===canonical(cited.claims[0].id)&&p.relations.some((r:any)=>r.kind==="workflow-head"&&canonical(r.to.key)===canonical(exact.key)))).toBe(true)
    const recoveredAction=found.view.navigation.find((a:any)=>a.purpose==="inspect"&&canonical(a.target)===canonical(old.target))
    expect(recoveredAction).toBeDefined()
    const recoveryCalls=calls.length,recoveryAssertions=host.permissionRequests.length
    const recovered=(await host.invoke("history",recoveredAction.input,actor.session_id,actor.agent)).result
    expect(recovered.status).toBe("available")
    expect(recovered.representation).toEqual(known.representation)
    const acquired=calls.slice(recoveryCalls)
    expect(acquired.length).toBeLessThanOrEqual(16)
    expect(acquired.filter(p=>p===prefix+"/actions/jobs/11")).toHaveLength(1)
    expect(acquired.filter(p=>p===prefix+"/actions/runs/100/attempts/1/jobs?per_page=100")).toHaveLength(1)
    expect(acquired.filter(p=>p===prefix+"/actions/jobs/11/logs")).toHaveLength(1)
    expect(host.permissionRequests.length-recoveryAssertions).toBeLessThanOrEqual(24)
    const recoveredRelated=(await host.invoke("history",recovered.navigation.find((a:any)=>a.purpose==="expand").input,actor.session_id,actor.agent)).result
    expect(recoveredRelated.status).toBe("available")
    expect(recoveredRelated.view.propositions.some((p:any)=>canonical(p.id)===canonical(ack.claims[0].id))).toBe(true)
    expect(raw(db,cited.record.key.record_id)).toBe(retained)
    expect(raw(db,ack.record.key.record_id)).toBe(original)
  }finally{await host?.close();db?.close(true);f.close()}
},20000)

test("T07 ordinary documentary reference survives restart and supports exact standalone inverse",async()=>{
  const f=fixture(true),repo="fixture/documents",prefix="/repos/"+repo,commit="a".repeat(40),tree="b".repeat(40)
  const source=Buffer.from("# Governing proposal only\n"+("documentary evidence 🚲\n".repeat(600)))
  const blob=createHash("sha1").update("blob "+source.length+"\0").update(source).digest("hex")
  const locator="https://github.com/"+repo+"/blob/"+commit+"/anchor.md"
  const key={kind:"git-document",repo:{host:"github.com",repository_id:42},root:"",commit,path:"anchor.md",blob}
  const exact={key,revision:"commit:"+commit+":blob:"+blob,representation:"git-blob",resolution:{kind:"github",locator}}
  const routes=new Map<string,unknown>([[prefix,{id:42,full_name:repo}],[prefix+"/git/commits/"+commit,{sha:commit,tree:{sha:tree},parents:[],message:"Fixture",author:{},committer:{}}],
    [prefix+"/git/trees/"+tree,{sha:tree,truncated:false,tree:[{path:"anchor.md",mode:"100644",type:"blob",sha:blob,size:source.length}]}],
    [prefix+"/git/blobs/"+blob,{sha:blob,size:source.length,encoding:"base64",content:source.toString("base64")}]])
  const calls:string[]=[]
  const transport:ExternalOriginalTransport=async path=>{
    calls.push(path);if(!routes.has(path))throw Error("Unexpected document owner endpoint")
    return {status:200,body:Buffer.from(JSON.stringify(routes.get(path)))}
  }
  let enabled=true,host:Awaited<ReturnType<typeof registeredLoom>>|undefined,db:Database|undefined
  const author:SemanticRecordingOwner={
    assertDeployment(location){if(location.state_path!==f.path)unavailable()},
    forInvocation(){return {...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
      assertWrite(){if(!enabled)unavailable()},assertPageWrite(){if(!enabled)unavailable()},assertAcknowledgement(){if(!enabled)unavailable()}}}
  }
  const reader={
    limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
    assertInvocation(){},assertInventory(){},assertAudience(){},assertSession(){},assertBasis(){},
    assertQualifiedLocator(value:string){if(!enabled||value!==locator)unavailable()},
    github:{transport,assertRepository(name:string){if(!enabled||name!==repo)unavailable()},
      assertDocumentCorpus(name:string,root:string){if(!enabled||name!==repo||root!=="")return unavailable();return 42}}
  } satisfies NativeLedgerReadOwner
  try{
    f.closeConnection()
    const start=()=>registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.5.1",core:createLoomCore(author,reader)})
    host=await start();db=new Database(f.path)
    const ref={kind:"known",ref:{kind:"github",locator,corpus_root:""}}
    const input={operation:"add",kind:"assessment",statement:"Documentary proposal applicability assessment",verdict:"inconclusive",session_only:true,
      semantic:{version:1,evidence:[{ref,role:"citation"}],authority:{standing:"proposal"},limitations:["Not governing or verified."]}}
    const ack=(await host.invoke("record",input,actor.session_id,actor.agent)).result
    const saved=raw(db,ack.record.key.record_id),data=JSON.parse(saved).data
    expect(data.artifact_refs).toEqual([])
    expect(data.semantic_v1.statement.evidence[0].ref.pin).toEqual(exact)
    expect(data.semantic_v1.statement.dependencies.required).toContainEqual({kind:"source",pin:exact})
    expect(JSON.stringify(ack)).not.toContain('"resolution"')
    await host.close();host=await start()
    const view=(await host.invoke("history",{operation:"discover",question:input.statement},actor.session_id,actor.agent)).result
    expect(view.status).toBe("available")
    expect(view.view.propositions.some((p:any)=>canonical(p.id)===canonical(ack.claims[0].id)&&p.relations.some((r:any)=>r.kind==="references-document"&&canonical(r.to.key)===canonical(key)))).toBe(true)
    expect(JSON.stringify(view)).not.toContain('"resolution"')
    const action=view.view.navigation.find((n:any)=>n.purpose==="inspect"&&canonical(n.target?.key)===canonical(key))
    expect(action).toBeDefined()
    const original=(await host.invoke("history",action.input,actor.session_id,actor.agent)).result
    expect(original.status).toBe("available")
    expect(original.representation.pin).toEqual(action.target)
    const back=(await host.invoke("history",original.navigation.find((n:any)=>n.purpose==="expand").input,actor.session_id,actor.agent)).result
    expect(back.status).toBe("available")
    expect(back.view.propositions.some((p:any)=>canonical(p.id)===canonical(ack.claims[0].id))).toBe(true)
    const before=count(db)
    enabled=false
    await expect(host.invoke("record",input,actor.session_id,actor.agent)).rejects.toThrow()
    expect(count(db)).toBe(before)
    enabled=true
    const known={operation:"inspect",ref:ref.ref,representation:"git-blob"}
    const standalone=(await host.invoke("history",known,actor.session_id,actor.agent)).result
    expect(standalone.status).toBe("available")
    expect(standalone.representation).toEqual(original.representation)
    const inverse=(await host.invoke("history",standalone.navigation.find((n:any)=>n.purpose==="expand").input,actor.session_id,actor.agent)).result
    expect(inverse.status).toBe("available")
    expect(inverse.view.propositions.some((p:any)=>canonical(p.id)===canonical(ack.claims[0].id))).toBe(true)
    const cite=(await host.invoke("record",{operation:"add",kind:"result",statement:"Sparse documentary reference recovery",semantic:{version:1,evidence:[{ref:standalone.record_references[0].reference,role:"citation"}]}},actor.session_id,actor.agent)).result
    expect(JSON.parse(raw(db,cite.record.key.record_id)).data.artifact_refs).toEqual([])
    await host.close();host=await start()
    const recovered=(await host.invoke("history",{operation:"discover",question:"Sparse documentary reference recovery"},actor.session_id,actor.agent)).result
    expect(recovered.status).toBe("available")
    const recoveredAction=recovered.view.navigation.find((n:any)=>n.purpose==="inspect"&&canonical(n.target?.key)===canonical(key))
    const read=(await host.invoke("history",recoveredAction.input,actor.session_id,actor.agent)).result
    expect(read.status).toBe("available")
    expect(read.representation).toEqual(original.representation)
    const parts:string[]=[];let part=read,offset=0
    for(let i=0;i<20;i++){
      expect(part.status).toBe("available");expect(part.representation).toEqual(read.representation)
      expect(part.fragment.from).toBe(offset);parts.push(part.fragment.content_json);offset=part.fragment.to
      const next=part.navigation.find((n:any)=>n.purpose==="continue")
      if(!next)break
      part=(await host.invoke("history",next.input,actor.session_id,actor.agent)).result
    }
    const stream=parts.join(""),hash=(v:string)=>createHash("sha256").update(v).digest("hex")
    expect(offset).toBe(read.fragment.total_characters);expect(hash(stream)).toBe(read.fragment.content_json_sha256)
    const owner=JSON.parse(stream).value
    expect(hash(canonical(owner))).toBe(read.representation.representation_sha256)
    expect(owner.original.content).toBe(source.toString("utf8"))
    expect(raw(db,ack.record.key.record_id)).toBe(saved)
    expect(calls.every(p=>routes.has(p))).toBe(true)
  }finally{await host?.close();db?.close(true);f.close()}
},20000)

/** Continuity requires explicit independent owner evidence; an ordinary
 * continuity-basis citation is a candidate, not the owner fact itself. */
test("T07.1 registered explicit continuity, distinct replacement, and revocation",async()=>{
  const f=fixture(true),repo="fixture/continuity",prefix="/repos/"+repo
  const old="a".repeat(40),moved="b".repeat(40),replacement="c".repeat(40)
  const routes=new Map<string,unknown>([[prefix,{id:42,full_name:repo}]])
  const make=(commit:string,path:string,body:string,parent?:string)=>{
    const bytes=Buffer.from(body),blob=createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex")
    const tree=createHash("sha1").update(commit+path).digest("hex")
    routes.set(prefix+"/git/commits/"+commit,{sha:commit,tree:{sha:tree},parents:parent?[{sha:parent}]:[],message:parent===old?"Explicit owner relocation of anchor.md to moved.md":"Other change",author:{},committer:{}})
    routes.set(prefix+"/git/trees/"+tree,{sha:tree,truncated:false,tree:[{path,mode:"100644",type:"blob",sha:blob,size:bytes.length}]})
    routes.set(prefix+"/git/blobs/"+blob,{sha:blob,size:bytes.length,encoding:"base64",content:bytes.toString("base64")})
    const locator="https://github.com/"+repo+"/blob/"+commit+"/"+path
    const key={kind:"git-document",repo:{host:"github.com",repository_id:42},root:"",commit,path,blob}
    return {key,locator,ref:{kind:"known",ref:{kind:"github",locator,corpus_root:""}}}
  }
  const a=make(old,"anchor.md","# Same title\nHistorical obligation")
  const b=make(moved,"moved.md","# Same title\nHistorical obligation, relocated",old)
  const c=make(replacement,"anchor.md","# Same title\nUnrelated proposal",moved)
  const basisLocator="https://github.com/"+repo+"/commit/"+moved
  const basis={kind:"known",ref:{kind:"github",locator:basisLocator}}
  const calls:string[]=[]
  const transport:ExternalOriginalTransport=async path=>{
    calls.push(path);if(!routes.has(path))throw Error("Unexpected owner endpoint")
    return {status:200,body:Buffer.from(JSON.stringify(routes.get(path)))}
  }
  let continuity=true,denyMove=false,host:Awaited<ReturnType<typeof registeredLoom>>|undefined,db:Database|undefined
  const author:SemanticRecordingOwner={
    assertDeployment(location){if(location.state_path!==f.path)unavailable()},
    forInvocation(){return {...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
      assertWrite(){},assertPageWrite(){},assertAcknowledgement(){}}}
  }
  const reader={
    limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
    assertInvocation(){},assertInventory(){},assertSession(){},assertBasis(){},
    assertAudience(_actual,request){
      if(denyMove&&request.resources.some(r=>decodeURIComponent(r).includes("/git/blobs/"+b.key.blob)))unavailable()
    },
    github:{transport,assertRepository(name:string){if(name!==repo)unavailable()},
      assertDocumentCorpus(name:string,root:string){if(name!==repo||root!=="")return unavailable();return 42},
      qualifyDocumentContinuity(proof:DocumentContinuityEvidence){
        if(!continuity||canonical(proof.old.key)!==canonical(a.key)||canonical(proof.next.key)!==canonical(b.key)||
          proof.basis.key.commit!==moved||!proof.changeMessage.includes("Explicit owner relocation"))return undefined
        return "Independently established explicit relocation; no applicability claim."
      }}
  } satisfies NativeLedgerReadOwner
  try{
    f.closeConnection()
    const start=()=>registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.5.1",core:createLoomCore(author,reader)})
    host=await start();db=new Database(f.path)
    const invoke=async(name:string,input:any)=>(await host!.invoke(name,input,actor.session_id,actor.agent)).result
    const record=async(statement:string,semantic:any)=>invoke("record",{operation:"add",kind:"result",statement,semantic:{version:1,...semantic}})
    const before=await record("Historical obligation assessment",{evidence:[{ref:a.ref,role:"citation"}]})
    const after=await record("Relocated obligation assessment",{evidence:[{ref:b.ref,role:"citation"}]})
    const change=await record("Documented relocation",{subjects:[{kind:"source",ref:a.ref},{kind:"source",ref:b.ref}],
      evidence:[{ref:basis,role:"continuity-basis"}],limitations:["Historical continuity only."]})
    const oldBytes=raw(db,before.record.key.record_id)
    await host.close();host=await start()
    const history=(input:any)=>invoke("history",input)
    const select=(d:typeof a)=>({operation:"discover",question:"Related documentary work",subject:{kind:"known",ref:d.ref.ref}})
    const ids=(view:any)=>view.view.propositions.map((p:any)=>canonical(p.id))
    const continuityFacts=(view:any)=>view.view.propositions.flatMap((p:any)=>p.relations).filter((r:any)=>r.kind==="document-continuity")
    const pages=async(first:any)=>{
      const views=[first];let page=first
      for(let i=0;i<8&&page.view?.next;i++){
        page=await history(page.view.navigation.find((n:any)=>n.purpose==="continue").input)
        expect(page.status).toBe("available");views.push(page)
      }
      expect(page.view?.next).toBeNull()
      return views
    }
    const forward=await history(select(a))
    expect(forward.status).toBe("available")
    const forwardPages=await pages(forward)
    expect(forwardPages.flatMap(ids)).toContain(canonical(after.claims[0].id))
    expect(forwardPages.flatMap(continuityFacts)).toHaveLength(1)
    const fact=forwardPages.flatMap(continuityFacts)[0]
    expect(fact.from.key).toEqual(a.key);expect(fact.to.key).toEqual(b.key)
    expect(fact.provenance.map((p:any)=>p.key)).toContainEqual(a.key)
    expect(fact.provenance.map((p:any)=>p.key)).toContainEqual(b.key)
    expect(JSON.stringify(forward)).not.toContain('"resolution"')
    expect(forward.view.coverage.some((x:any)=>x.state==="partial"&&x.scope==="documentary discovery")).toBe(true)
    const inverse=await history(select(b))
    expect(inverse.status).toBe("available")
    const inversePages=await pages(inverse)
    expect(inversePages.flatMap(ids)).toContain(canonical(before.claims[0].id))
    expect(inversePages.flatMap(continuityFacts)).toEqual([fact])
    const comparison=await history({operation:"compare",question:"Compare documentary revisions",left:{kind:"known",ref:a.ref.ref},right:{kind:"known",ref:b.ref.ref}})
    expect(comparison.status).toBe("available")
    const comparisonPages=await pages(comparison)
    const left=comparisonPages.flatMap(v=>v.comparison.left_propositions),right=comparisonPages.flatMap(v=>v.comparison.right_propositions)
    expect(left).toContainEqual(before.claims[0].id)
    expect(left).not.toContainEqual(after.claims[0].id)
    expect(right).toContainEqual(after.claims[0].id)
    const parent=await history(select(a))
    const oldAction=parent.view.navigation.find((n:any)=>n.purpose==="inspect"&&canonical(n.target?.key)===canonical(a.key))
    expect(oldAction).toBeDefined()
    expect((await history(oldAction.input)).status).toBe("available")
    const offered=parent.view.record_references.find((r:any)=>r.target.kind==="claim")
    expect(offered).toBeDefined()
    const beforeRevocation=count(db)
    continuity=false
    expect((await history(oldAction.input)).status).toBe("invalidated")
    await expect(record("Revoked parent must not append",{relations:[{kind:"supports",target:offered.reference,scope:"historical"}]})).rejects.toThrow()
    expect(count(db)).toBe(beforeRevocation)
    const independent=await history({operation:"inspect",ref:a.ref.ref,representation:"git-blob"})
    expect(independent.status).toBe("available")
    const narrowed=await history(select(a))
    expect(narrowed.status).toBe("available")
    expect(continuityFacts(narrowed)).toEqual([])
    expect(ids(narrowed)).not.toContain(canonical(after.claims[0].id))
    continuity=true
    denyMove=true
    const withheld=await history(select(a))
    expect(withheld.status).toBe("available")
    expect(ids(withheld)).toContain(canonical(before.claims[0].id))
    expect(ids(withheld)).not.toContain(canonical(change.claims[0].id))
    expect(JSON.stringify(withheld)).not.toContain(b.key.blob)
    expect((await history(select(b))).status).not.toBe("available")
    denyMove=false
    const unrelated=await record("Same title unrelated replacement",{evidence:[{ref:c.ref,role:"citation"}]})
    const result=await history(select(c))
    expect(result.status).toBe("available")
    expect(ids(result)).toContain(canonical(unrelated.claims[0].id))
    expect(ids(result)).not.toContain(canonical(before.claims[0].id))
    expect(continuityFacts(result)).toEqual([])
    expect(raw(db,before.record.key.record_id)).toBe(oldBytes)
  }finally{await host?.close();db?.close(true);f.close()}
},20000)


for(const mode of ["existing","known-document-reuse"] as const)
test("T07.1 cross-corpus exact identity, denied candidate exclusion and mixed owner page retention: "+mode,async()=>{
  const f=fixture(true),repoA="fixture/corpus-a",repoB="fixture/corpus-b",commit="a".repeat(40),tree="b".repeat(40)
  const content=Buffer.from("# Same title\nIdentical bytes in independent corpora")
  const blob=createHash("sha1").update("blob "+content.length+"\0").update(content).digest("hex")
  const routes=new Map<string,unknown>()
  for(const [repo,id] of [[repoA,42],[repoB,43]] as const){
    const prefix="/repos/"+repo
    routes.set(prefix,{id,full_name:repo})
    routes.set(prefix+"/git/commits/"+commit,{sha:commit,tree:{sha:tree},parents:[],message:"Separate corpus",author:{},committer:{}})
    routes.set(prefix+"/git/trees/"+tree,{sha:tree,truncated:false,tree:[{path:"anchor.md",mode:"100644",type:"blob",sha:blob,size:content.length}]})
    routes.set(prefix+"/git/blobs/"+blob,{sha:blob,size:content.length,encoding:"base64",content:content.toString("base64")})
  }
  const prefix="/repos/"+repoA
  const head={id:100,head_sha:commit,repository:{id:42},head_repository:{id:42},run_attempt:1,status:"completed",conclusion:"success"}
  routes.set(prefix+"/actions/runs/100/attempts/1",head)
  const callLog:string[]=[]
  const transport:ExternalOriginalTransport=async path=>{
    callLog.push(path)
    if(!routes.has(path))throw Error("Unexpected owner endpoint")
    return {status:200,body:Buffer.from(JSON.stringify(routes.get(path)))}
  }
  const a={kind:"known",ref:{kind:"github",locator:"https://github.com/"+repoA+"/blob/"+commit+"/anchor.md",corpus_root:""}}
  const b={kind:"known",ref:{kind:"github",locator:"https://github.com/"+repoB+"/blob/"+commit+"/anchor.md",corpus_root:""}}
  const ci={kind:"known",ref:{kind:"github",locator:"https://github.com/"+repoA+"/actions/runs/100/attempts/1"}}
  let denyB=false,denyA=false,abort:AbortController|undefined,host:Awaited<ReturnType<typeof registeredLoom>>|undefined,db:Database|undefined
  let denyReuse=false,documentUnions=0
  const combined:unknown[][]=[],acknowledged:unknown[][]=[]
  const author:SemanticRecordingOwner={
    assertDeployment(location){if(location.state_path!==f.path)unavailable()},
    forInvocation(){return {...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
      assertWrite(){},assertPageWrite(_proposal,material,parent){combined.push([...material,...parent.material])},
      assertAcknowledgement(material){acknowledged.push([...material])}}}
  }
  const reader={
    limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
    assertInvocation(){},assertInventory(){},assertSession(){},assertBasis(){},
    assertAudience(_actual,request){
      if(request.resources.some(r=>r.includes("external:github:"+repoB+":"))&&denyB)unavailable()
      if(request.resources.length===4&&request.resources.some(r=>r.includes("external:github:"+repoA+":")&&decodeURIComponent(r).includes("/git/blobs/"))){
        documentUnions++
        if(denyReuse&&documentUnions===2)unavailable()
      }
      if(request.resources.some(r=>r.includes("external:github:"+repoA+":")&&decodeURIComponent(r).includes("/git/blobs/"))){
        if(abort)abort.abort(new Error("Controlled actual documentary cancellation"))
        if(denyA)unavailable()
      }
    },
    github:{transport,assertRepository(name:string){if(![repoA,repoB].includes(name))unavailable()},
      assertDocumentCorpus(name:string,root:string){if(root!==""||![repoA,repoB].includes(name))return unavailable();return name===repoA?42:43}}
  } satisfies NativeLedgerReadOwner
  try{
    f.closeConnection()
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.5.1",core:createLoomCore(author,reader)})
    db=new Database(f.path)
    const invoke=async(name:string,input:any)=>(await host!.invoke(name,input,actor.session_id,actor.agent)).result
    const record=async(statement:string,semantic:any)=>invoke("record",{operation:"add",kind:"result",statement,semantic:{version:1,...semantic}})
    const history=(input:any)=>invoke("history",input)
    const local=await record("Independent local mixed-owner support",{limitations:["Local only."]})
    const localRef={kind:"known",ref:{kind:"pin",pin:local.record}}
    // A genuine prior local source already exists in the stopped promoted
    // fixture; use its exact owner pin for the mixed closure.
    const localBasis={kind:"known",ref:{kind:"pin",pin:{key:f.sourcePin.key,revision:f.sourcePin.revision,representation:f.sourcePin.representation}}}
    const first=await record("Same title A documentary and CI assessment",{evidence:[{ref:a,role:"citation"},{ref:ci,role:"citation"},{ref:localBasis,role:"support"}]})
    const second=await record("Same title B unrelated proposal",{evidence:[{ref:b,role:"citation"}],authority:{standing:"proposal"}})
    const select=(ref:any)=>({operation:"discover",question:"Same title documentary assessment",subject:ref})
    const found=await history(select(a))
    expect(found.status).toBe("available")
    expect(found.view.propositions.some((p:any)=>canonical(p.id)===canonical(first.claims[0].id))).toBe(true)
    expect(found.view.propositions.some((p:any)=>canonical(p.id)===canonical(second.claims[0].id))).toBe(false)
    const action=found.view.navigation.find((n:any)=>n.purpose==="inspect"&&n.target?.key.kind==="git-document")
    expect(action.target.key.repo.repository_id).toBe(42)
    const directB=await history({operation:"inspect",ref:b.ref,representation:"git-blob"})
    expect(directB.status).toBe("available")
    expect(directB.representation.pin.key.repo.repository_id).toBe(43)
    expect(directB.representation.pin.key.blob).toBe(action.target.key.blob)
    const parent=await history(select(a))
    const offer=parent.view.record_references.find((r:any)=>r.target.kind==="claim"&&canonical(r.target.claim)===canonical(first.claims[0].id))
    expect(offer).toBeDefined()
    const input={operation:"add",kind:"result",statement:"Combined mixed owner citation",semantic:{version:1,relations:[{kind:"supports",target:offer.reference,scope:"Exact admitted mixed owner parent"}]}}
    const before=count(db)
    denyB=true
    await expect(host.invoke("record",input,actor.session_id,actor.agent)).rejects.toThrow()
    expect(count(db)).toBe(before)
    const deniedStart=callLog.length
    const fresh=await history(select(a))
    expect(fresh.status).toBe("available")
    expect(JSON.stringify(fresh)).not.toContain("Same title B unrelated proposal")
    expect(callLog.slice(deniedStart).some(p=>p.startsWith("/repos/"+repoB))).toBe(false)
    const blockedComparison=await history({operation:"compare",question:"Compare exact documents",left:a,right:b})
    expect(blockedComparison.status).not.toBe("available")
    const freshOffer=fresh.view.record_references.find((r:any)=>r.target.kind==="source"&&r.target.pin?.key.kind==="git-document")
    expect(freshOffer).toBeDefined()
    const freshInput={operation:"add",kind:"result",statement:"Current independently admitted document reference",semantic:{version:1,evidence:mode==="known-document-reuse"?[{ref:freshOffer.reference,role:"support"},{ref:a,role:"citation"}]:[{ref:freshOffer.reference,role:"citation"}]}}
    const assertOneDocumentAcquisition=(start:number)=>{
      const actual=callLog.slice(start)
      expect(actual.filter(p=>p===prefix+"/git/trees/"+tree)).toHaveLength(1)
      expect(actual.filter(p=>p===prefix+"/git/blobs/"+blob)).toHaveLength(1)
    }
    if(mode==="known-document-reuse"){
      const deniedCount=count(db),deniedAck=acknowledged.length,deniedCalls=callLog.length
      documentUnions=0;denyReuse=true
      await expect(host.invoke("record",freshInput,actor.session_id,actor.agent)).rejects.toThrow()
      expect(documentUnions).toBe(2)
      expect(count(db)).toBe(deniedCount)
      expect(acknowledged.length).toBe(deniedAck)
      assertOneDocumentAcquisition(deniedCalls)
      denyReuse=false
    }
    documentUnions=0
    const acquisitionStart=callLog.length
    const start=host.permissionRequests.length
    const ackCount=acknowledged.length
    const recorded=await host.invoke("record",freshInput,actor.session_id,actor.agent)
    expect(recorded.result.format).toBe("loom-semantic-record/v1")
    if(mode==="known-document-reuse"){
      assertOneDocumentAcquisition(acquisitionStart)
      expect(documentUnions).toBe(2)
      const unions=host.permissionRequests.slice(start).filter(r=>r.resources.length===4&&r.resources.some((p:string)=>decodeURIComponent(p).includes("/git/blobs/"+blob)))
      expect(unions).toHaveLength(2)
      expect(unions[1]!.resources).toEqual(unions[0]!.resources)
    }
    expect(combined.at(-1)?.some((p:any)=>p.key.kind==="git-document")).toBe(true)
    expect(combined.at(-1)?.some((p:any)=>p.key.kind==="ci-attempt")).toBe(true)
    expect(combined.at(-1)?.some((p:any)=>p.key.kind==="ledger")).toBe(true)
    expect(acknowledged.length).toBe(ackCount+1)
    const decisions=host.permissionRequests.slice(start)
    const final=decisions.find(r=>r.metadata?.view_sha256)
    expect(final).toBeDefined()
    expect(final.resources.some((r:string)=>decodeURIComponent(r).includes("/git/blobs/"+blob))).toBe(true)
    expect(final.resources.some((r:string)=>decodeURIComponent(r).includes("/actions/runs/100/attempts/1"))).toBe(true)
    expect(final.resources.some((r:string)=>r.includes("external:github:"+repoB+":"))).toBe(false)
    expect(decisions.length).toBeLessThanOrEqual(24)
    const direct={operation:"inspect",ref:a.ref,representation:"git-blob"}
    const beforeForeign=callLog.length
    const inspect=fresh.view.navigation.find((n:any)=>n.purpose==="inspect"&&n.target?.key.kind==="git-document")
    expect((await host.invoke("history",inspect.input,"different-recipient",actor.agent)).result.status).toBe("invalidated")
    expect(callLog.length).toBe(beforeForeign)
    await expect(host.invoke("record",{...freshInput,semantic:{version:1,evidence:[{ref:{kind:"returned",target_kind:"source",handle:inspect.input.handle},role:"citation"}]}},actor.session_id,actor.agent)).rejects.toThrow()
    denyA=true
    expect((await history(direct)).status).not.toBe("available")
    denyA=false
    abort=new AbortController()
    await expect(host.tools.get("history").execute(direct,{sessionID:actor.session_id,agent:actor.agent,messageID:"message",id:"tool-call",signal:abort.signal})).rejects.toThrow("Controlled actual documentary cancellation")
    abort=undefined
    expect((await history(direct)).status).toBe("available")
  }finally{await host?.close();db?.close(true);f.close()}
},20000)


// T07-R1 M01: the four durable documentary dependencies deliberately reach
// the invocation-wide owner ceiling through ordinary registered acquisition.
// Only the external transport and authority boundary are controlled here.
for(const mode of ["allowed","native-refusal","audience-refusal","exact-ceiling"] as const)
test("T07.2 documentary acquisition at shared owner ceiling: "+mode,async()=>{
  const f=fixture(true),repo="fixture/document-budget",prefix="/repos/"+repo
  const routes=new Map<string,unknown>([[prefix,{id:42,full_name:repo}]])
  const docs=Array.from({length:4},(_,i)=>{
    const commit=String(i+1).repeat(40),bytes=Buffer.from("# Documentary budget witness "+i)
    const blob=createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex")
    const tree=createHash("sha1").update("tree"+commit).digest("hex")
    const sub=createHash("sha1").update("subtree"+commit).digest("hex")
    const path=mode==="exact-ceiling"?"anchor.md":"docs/anchor.md"
    const entry={path:"anchor.md",mode:"100644",type:"blob",sha:blob,size:bytes.length}
    routes.set(prefix+"/git/commits/"+commit,{sha:commit,tree:{sha:tree},parents:[],message:"Fixture",author:{},committer:{}})
    routes.set(prefix+"/git/trees/"+tree,{sha:tree,truncated:false,tree:mode==="exact-ceiling"?[entry]:[{path:"docs",mode:"040000",type:"tree",sha:sub}]})
    routes.set(prefix+"/git/trees/"+sub,{sha:sub,truncated:false,tree:[entry]})
    routes.set(prefix+"/git/blobs/"+blob,{sha:blob,size:bytes.length,encoding:"base64",content:bytes.toString("base64")})
    return {commit,blob,path,ref:{kind:"known",ref:{kind:"github",locator:"https://github.com/"+repo+"/blob/"+commit+"/"+path,corpus_root:""}}}
  })
  const calls:string[]=[]
  const audienceLog:string[][]=[]
  let host:Awaited<ReturnType<typeof registeredLoom>>|undefined,db:Database|undefined
  let measuring=false,nativeAtCeiling=-1,audienceAtCeiling=-1
  const transport:ExternalOriginalTransport=async endpoint=>{
    if(!routes.has(endpoint))throw Error("Unexpected documentary endpoint")
    if(measuring){
      calls.push(endpoint)
      if(calls.length===16){
        nativeAtCeiling=host!.permissionRequests.length
        audienceAtCeiling=audienceLog.length
      }
    }
    return {status:200,body:Buffer.from(JSON.stringify(routes.get(endpoint)))}
  }
  const nextCommit=(resources:readonly string[])=>measuring&&calls.length===16&&resources.length===1&&
    decodeURIComponent(resources[0]!).includes(prefix+"/git/commits/")
  const author:SemanticRecordingOwner={
    assertDeployment(location){if(location.state_path!==f.path)unavailable()},
    forInvocation(){return {...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
      assertWrite(){},assertPageWrite(){},assertAcknowledgement(){}}}
  }
  const reader={
    limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
    assertInvocation(){},assertInventory(){},assertSession(){},assertBasis(){},
    assertAudience(_actual,request){
      if(measuring)audienceLog.push([...request.resources])
      if(mode==="audience-refusal"&&nextCommit(request.resources))unavailable()
    },
    github:{transport,assertRepository(name:string){if(name!==repo)unavailable()},
      assertDocumentCorpus(name:string,root:string){if(name!==repo||root!=="")return unavailable();return 42}}
  } satisfies NativeLedgerReadOwner
  try{
    f.closeConnection()
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.5.1",core:createLoomCore(author,reader)})
    db=new Database(f.path)
    const retained=new Map<string,string>()
    for(const [i,d] of docs.entries()){
      const ack=(await host.invoke("record",{operation:"add",kind:"result",statement:"Documentary budget witness "+i,
        semantic:{version:1,evidence:[{ref:d.ref,role:"citation"}]}},actor.session_id,actor.agent)).result
      expect(ack.format).toBe("loom-semantic-record/v1")
      const bytes=raw(db,ack.record.key.record_id),saved=JSON.parse(bytes)
      expect(saved.data.artifact_refs).toEqual([])
      expect(saved.data.semantic_v1.statement.dependencies.required).toContainEqual({kind:"source",pin:{
        key:{kind:"git-document",repo:{host:"github.com",repository_id:42},root:"",commit:d.commit,path:d.path,blob:d.blob},
        revision:"commit:"+d.commit+":blob:"+d.blob,representation:"git-blob",resolution:{kind:"github",locator:d.ref.ref.locator}}})
      retained.set(ack.record.key.record_id,bytes)
    }
    const before=count(db),start=host.permissionRequests.length
    host.permission.beforeReturn=async req=>{
      if(mode==="native-refusal"&&nextCommit(req.resources))throw {_tag:"Tool.Error",error:{_tag:"Permission.BlockedError"}}
    }
    measuring=true
    const result=(await host.invoke("history",{operation:"discover",question:"Documentary budget witness",scope:{kind:"current-session"}},actor.session_id,actor.agent)).result
    expect(calls).toHaveLength(16)
    expect(nativeAtCeiling).toBeGreaterThan(start)
    expect(audienceAtCeiling).toBeGreaterThan(0)
    if(mode==="exact-ceiling"){
      // Reaching the ceiling is legal. The last original's resource-union
      // revalidation and the one final digest-bound release still occur.
      expect(calls.filter(p=>p.includes("/git/blobs/"))).toHaveLength(4)
      expect(result.status).toBe("available")
      const after=host.permissionRequests.slice(nativeAtCeiling)
      expect(after).toHaveLength(2)
      expect(after[0].resources).toHaveLength(4)
      expect(after[0].metadata.view_sha256).toBeUndefined()
      expect(after[1].metadata.view_sha256).toMatch(/^[a-f0-9]{64}$/)
      expect(after[1].resources.filter((r:string)=>r.includes("external:github:"))).toHaveLength(13)
      expect(host.permissionRequests.length-start).toBeLessThanOrEqual(24)
    }else{
      expect(calls.filter(p=>p.includes("/git/blobs/"))).toHaveLength(3)
      expect(calls.at(-1)).toBe(prefix)
      // Both would-be allow and refusal are terminal before another
      // audience/native decision, not a partial foundation/handle release.
      expect(result).toEqual({kind:"failure",format:"loom-semantic-history/v1",status:"unavailable",
        limitation:{code:"scope-unavailable",detail:"The requested eligible view is unavailable. A narrower explicit request may help."}})
      expect(host.permissionRequests.length).toBe(nativeAtCeiling)
      expect(audienceLog.length).toBe(audienceAtCeiling)
      expect(host.permissionRequests.slice(start).some(r=>r.metadata?.view_sha256)).toBe(false)
    }
    expect(count(db)).toBe(before)
    for(const [id,bytes] of retained)expect(raw(db,id)).toBe(bytes)
  }finally{await host?.close();db?.close(true);f.close()}
},20000)


for(const scenario of ["five-row recording","five-row latest attempt 4","five-row latest conclusion changed","five-row latest status changed","original-five-row recording","six-row inspection","seven-row recording","eight-row recording","M01 job conclusion","M01 attempt conclusion","M02 resource ceiling","M02 capacity boundaries","M02 direct evidence lane"] as const)test("T08 grouped parent: "+scenario,async()=>{
  const f=fixture(true),repo="fixture/composition",prefix="/repos/"+repo
  const commit="a".repeat(40),docCommit="b".repeat(40),trees=["c","d","e"].map(x=>x.repeat(40))
  const content=Buffer.from("# Restore freshness\nReviewed documentary specification.")
  const blob=createHash("sha1").update("blob "+content.length+"\0").update(content).digest("hex")
  const repository={id:42,full_name:repo},head={id:100,head_sha:commit,repository,head_repository:repository}
  const routes=new Map<string,unknown>([[prefix,repository],
    [prefix+"/git/commits/"+commit,{sha:commit,tree:{sha:trees[0]},parents:[],message:"CI",author:{},committer:{}}],
    [prefix+"/git/commits/"+docCommit,{sha:docCommit,tree:{sha:trees[0]},parents:[],message:"Document",author:{},committer:{}}],
    [prefix+"/git/trees/"+trees[0],{sha:trees[0],truncated:false,tree:[{path:"docs",mode:"040000",type:"tree",sha:trees[1]}]}],
    [prefix+"/git/trees/"+trees[1],{sha:trees[1],truncated:false,tree:[{path:"deep",mode:"040000",type:"tree",sha:trees[2]}]}],
    [prefix+"/git/trees/"+trees[2],{sha:trees[2],truncated:false,tree:[{path:"anchor.md",mode:"100644",type:"blob",sha:blob,size:content.length}]}],
    [prefix+"/git/blobs/"+blob,{sha:blob,size:content.length,encoding:"base64",content:content.toString("base64")}],
    [prefix+"/actions/runs?head_sha="+commit+"&per_page=10&page=1",{total_count:1,workflow_runs:[{...head,run_attempt:3,status:"completed",conclusion:"success"}]}]])
  for(const n of [1,2,3]){
    const conclusion=n===1?"failure":"success"
    const job={id:10+n,run_id:100,run_attempt:n,head_sha:commit,status:"completed",conclusion}
    routes.set(prefix+"/actions/runs/100/attempts/"+n,{...head,run_attempt:n,status:"completed",conclusion})
    routes.set(prefix+"/actions/runs/100/attempts/"+n+"/jobs?per_page=10&page=1",{total_count:1,jobs:[job]})
    routes.set(prefix+"/actions/runs/100/attempts/"+n+"/jobs?per_page=100",{total_count:1,jobs:[job]})
    routes.set(prefix+"/actions/jobs/"+(10+n),job)
    routes.set(prefix+"/actions/jobs/"+(10+n)+"/logs","Controlled test log\n"+("test event 🚲\n".repeat(1500)))
  }
  const calls:string[]=[],writer:string[]=[],grouped:unknown[]=[]
  let conflictingJob=false,conflictingAttempt=false,childStarted=false
  const transport:ExternalOriginalTransport=async path=>{
    calls.push(path)
    if(!routes.has(path))throw new Error("Unexpected fixture endpoint "+path)
    const value=routes.get(path)
    if(path===prefix+"/actions/jobs/11"&&(conflictingJob||conflictingAttempt)){
      childStarted=true
      if(conflictingJob)return {status:200,body:Buffer.from(JSON.stringify({...value as object,conclusion:"success"}))}
    }
    if(conflictingAttempt&&childStarted&&path===prefix+"/actions/runs/100/attempts/1")return {status:200,body:Buffer.from(JSON.stringify({...value as object,conclusion:"success"}))}
    return {status:200,body:Buffer.from(path.endsWith("/logs")?String(value):JSON.stringify(value))}
  }
  const doc={kind:"known",ref:{kind:"github",locator:"https://github.com/"+repo+"/blob/"+docCommit+"/docs/deep/anchor.md",corpus_root:"docs"}}
  const ci={kind:"known",ref:{kind:"github",locator:"https://github.com/"+repo+"/commit/"+commit}}
  let denyGroup=false,denyAcknowledgement=false,host:Awaited<ReturnType<typeof registeredLoom>>|undefined,db:Database|undefined
  const author:SemanticRecordingOwner={
    assertDeployment(location){if(location.state_path!==f.path)unavailable()},
    forInvocation(){return {...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
      assertRoute(){writer.push("route");f.authority.assertRoute()},
      assertStorage(...args){writer.push("storage");f.authority.assertStorage(...args)},
      assertMetadata(...args){writer.push("metadata");f.authority.assertMetadata(...args)},
      assertMaterial(pin,required){writer.push("material");f.authority.assertMaterial(pin,required.filter(isLedgerPin))},
      assertFinal(pins,sha){writer.push("final");f.authority.assertFinal(pins.filter(isLedgerPin),sha)},
      assertWrite(){},assertPageWrite(_proposal,_material,parent){grouped.push(parent);writer.push("retention")},
      assertAcknowledgement(){writer.push("acknowledgement");if(denyAcknowledgement)unavailable()}
    }}
  }
  const reader={
    limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
    assertInvocation(){},assertInventory(){},assertSession(){},assertBasis(){},
    assertAudience(_actual,request){
      const endpoints=request.resources.map(r=>decodeURIComponent(r))
      if(denyGroup&&endpoints.some(r=>r.includes("/git/commits/"+commit))&&endpoints.some(r=>r.includes("/git/commits/"+docCommit)))unavailable()
    },
    github:{transport,assertRepository(name:string){if(name!==repo)unavailable()},
      assertDocumentCorpus(name:string,root:string){if(name!==repo||root!=="docs")unavailable();return 42}}
  } satisfies NativeLedgerReadOwner
  try{
    f.closeConnection()
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.5.1",core:createLoomCore(author,reader)})
    db=new Database(f.path)
    const record=async(session:string,statement:string,semantic:any,extra:Record<string,unknown>={})=>(await host!.invoke("record",{operation:"add",kind:"result",statement,semantic:{version:1,...semantic},...extra},session,actor.agent)).result
    const a="composition-a",c="composition-c",fiveRow=scenario==="five-row recording"||scenario.startsWith("five-row latest"),mixed=!fiveRow
    const base=mixed?await record(a,"Manifest handoff race during rotation may cause duplicate publication.",{
      subjects:[{kind:"described",description:"Manifest handoff race during rotation"}],
      limitations:["Installed incident causation is not established."],
      open_questions:["Does the installed publisher retry preserve one active publisher?"],
      next_discriminating_check:"Trace the installed publisher retry and ownership transition."
    },{kind:"concern"}):await record(a,"Restore freshness base judgment",{limitations:["A reported judgment."]})
    const pin={...base.record,resolution:{kind:"owner-key"}}
    f.expected.set(pin.key.record_id,{pin,required:[]})
    const ref=base.record_references.find((r:any)=>r.target.kind==="claim")
    expect(ref).toBeDefined()
    if(mixed){
      const subject={kind:"source",ref:ci}
      await record(a,"Manifest handoff race: later isolated retry retained one publisher.",{
        subjects:[subject],relations:[{kind:"assesses",target:ref.reference,scope:"Synthetic isolated A retry only"}],
        evidence:[{ref:doc,role:"citation"}],
        checks:[{proposition:"One active publisher",subject,result:"pass",method:"Synthetic isolated authored check",
          coverage:"A only; not actual workflow verification"}]
      },{kind:"assessment",verdict:"pass"})
      await record(c,"Manifest handoff race: documentary assessment leaves the installed retry unresolved.",{
        evidence:[{ref:doc,role:"citation"}],relations:[{kind:"addresses",target:{kind:"claim",claim:base.claims[0].id},scope:"Partial documentary correction only"}],
        limitations:["The committed document is not proof of applicability or a successful installed retry."]
      })
      await record(c,"Manifest handoff race: independent C observation remains unresolved.",{
        subjects:[{kind:"described",description:"Manifest handoff race during rotation"}],
        open_questions:["Which ownership transition precedes duplication?"]
      },{kind:"concern"})
    }else{
      await record(a,"Restore freshness assessment",{relations:[{kind:"supports",target:ref.reference,scope:"Earlier judgment"}],evidence:[{ref:doc,role:"citation"},{ref:ci,role:"citation"}]})
      await record(c,"Restore freshness independent documentary observation",{evidence:[{ref:doc,role:"citation"}]})
      await record(c,"Restore freshness independent observation",{limitations:["No additional verification."]})
    }
    expect(count(db)).toBe(5)
    const query={operation:"discover",question:mixed?"What do we know about manifest handoff race during rotation?":"Restore freshness"}
    const citations=scenario==="six-row inspection"||scenario==="seven-row recording"||scenario==="eight-row recording"||scenario.startsWith("M0")
    const recipient=citations?"composition-reader":actor.session_id
    const discover=async()=>(await host!.invoke("history",query,recipient,actor.agent)).result
    const findAction=async(kind:string)=>{
      let current=await discover()
      for(let i=0;i<8;i++){
        expect(current.status).toBe("available")
        const action=current.view.navigation.find((n:any)=>n.purpose==="inspect"&&n.target?.key.kind===kind)
        if(action)return action
        const next=current.view.navigation.find((n:any)=>n.purpose==="continue")
        if(!next)break
        current=(await host!.invoke("history",next.input,recipient,actor.agent)).result
      }
      return undefined
    }
    // Observe the complete returned page sequence, not just the first
    // allocation lane or the first page containing a CI relation.
    const scan=async(question=query)=>{
      let current=(await host!.invoke("history",question,recipient,actor.agent)).result
      const propositions=new Map<string,string>(),jobActions:any[]=[],kinds=new Set<string>()
      let bounded=false,finished=false,directCI=false
      for(let i=0;i<8;i++){
        expect(current.status).toBe("available")
        for(const p of current.view.propositions){
          directCI ||= p.evidence.some((e:any)=>e.ref?.pin?.key?.kind==="ci-job")
          const {expand,...material}=p
          propositions.set(canonical(p.id),canonical(material))
        }
        for(const a of current.view.navigation)if(a.purpose==="inspect"){
          kinds.add(a.target.key.kind)
          if(a.target.key.kind==="ci-job")jobActions.push(a)
        }
        bounded ||= current.view.gaps.some((g:any)=>JSON.stringify(g).includes("Exact CI job inspection is not offered"))
        const next=current.view.navigation.find((a:any)=>a.purpose==="continue")
        if(!next){finished=true;break}
        current=(await host!.invoke("history",next.input,recipient,actor.agent)).result
      }
      expect(finished).toBe(true)
      return {propositions:[...propositions.entries()].sort((a,b)=>a[0].localeCompare(b[0])),jobActions,kinds,bounded,directCI}
    }
    let parent=await discover()
    expect(parent.status).toBe("available")
    if(citations){
      const localAction=parent.view.navigation.find((r:any)=>r.purpose==="inspect"&&canonical(r.target)===canonical(base.record))
      expect(localAction).toBeDefined()
      const local=(await host.invoke("history",localAction.input,recipient,actor.agent)).result
      expect(local.status).toBe("available")
      const localRef=local.record_references.find((r:any)=>r.target.kind==="source")
      expect(localRef).toBeDefined()
      await record(recipient,"Manifest handoff retained exact ledger citation.",{evidence:[{ref:localRef.reference,role:"citation"}]})
      expect(count(db)).toBe(6)
      if(scenario!=="seven-row recording"){
      if(scenario==="M02 resource ceiling"){
        const eligible=await scan()
        expect(eligible.jobActions.length).toBeGreaterThan(0)
        expect(eligible.propositions.some(([,p])=>p.includes("workflow-head"))).toBe(true)
        for(const limit of [25,26]){
          reader.limits.maxResources=limit
          const before=calls.length
          const constrained=await scan()
          expect(constrained.jobActions).toHaveLength(0)
          expect(constrained.bounded).toBe(true)
          expect(constrained.propositions).toEqual(eligible.propositions)
          expect(constrained.kinds.has("ledger")).toBe(true)
          expect(constrained.kinds.has("git-document")).toBe(true)
          expect(calls.slice(before).some(p=>p.endsWith("/logs"))).toBe(false)
          console.log("T08 C1.3 resource ceiling",JSON.stringify({limit,offers:constrained.jobActions.length,propositions:constrained.propositions.length,inspections:[...constrained.kinds],finalResources:host.permissionRequests.at(-1)?.resources.length}))
        }
        return
      }
      if(scenario==="M02 capacity boundaries")reader.limits.maxResources=27
      let page=await discover()
      expect(page.status).toBe("available")
      let action=page.view.navigation.find((r:any)=>r.purpose==="inspect"&&r.target?.key.kind==="ci-job")
      console.log("T08 six-row first page",JSON.stringify({relations:page.view.propositions.map((p:any)=>p.relations.map((r:any)=>r.kind)),navigation:page.view.navigation.map((n:any)=>({purpose:n.purpose,kind:n.target?.key?.kind}))}))
      for(let i=0;!action&&i<4;i++){
        const next=page.view.navigation.find((r:any)=>r.purpose==="continue")
        if(!next)break
        page=(await host.invoke("history",next.input,recipient,actor.agent)).result
        expect(page.status).toBe("available")
        action=page.view.navigation.find((r:any)=>r.purpose==="inspect"&&r.target?.key.kind==="ci-job")
      }
      console.log("T08 six-row foundation",JSON.stringify({status:page.status,propositions:page.view?.propositions?.map((p:any)=>({id:p.id,relations:p.relations.map((r:any)=>r.kind)})),navigation:page.view?.navigation?.map((n:any)=>({purpose:n.purpose,target:n.target?.key?.kind})),tail:calls.slice(-16)}))
      expect(action).toBeDefined()
      const start=calls.length,permissions=host.permissionRequests.length
      if(scenario==="M01 job conclusion"||scenario==="M01 attempt conclusion"){
        conflictingJob=scenario==="M01 job conclusion"
        conflictingAttempt=scenario==="M01 attempt conclusion"
        const contradictory=(await host.invoke("history",action.input,recipient,actor.agent)).result
        console.log("T08 C1.3 conflicting conclusion",JSON.stringify({scenario,status:contradictory.status,childStarted,get:calls.slice(start)}))
        expect(childStarted).toBe(true)
        expect(contradictory.status).not.toBe("available")
        expect(contradictory.fragment).toBeUndefined()
        expect(contradictory.representation).toBeUndefined()
        expect(contradictory.record_references).toBeUndefined()
        expect(calls.slice(start).some(p=>p.endsWith("/logs"))).toBe(false)
        return
      }
      const inspected=(await host.invoke("history",action.input,recipient,actor.agent)).result
      expect(inspected.status).toBe("available")
      expect(inspected.representation.pin).toEqual(action.target)
      const get=calls.slice(start),requests=host.permissionRequests.slice(permissions)
      console.log("T08 six-row inspection",JSON.stringify({get,decisions:requests.map(r=>r.resources)}))
      expect(get).toHaveLength(16)
      expect(requests.length).toBeLessThanOrEqual(24)
      expect(get.filter(p=>p.endsWith("/logs"))).toHaveLength(1)
      const jobKey=action.target.key
      const membership=prefix+"/actions/runs/"+jobKey.run+"/attempts/"+jobKey.attempt+"/jobs?per_page=100"
      expect(get.filter(p=>p===membership)).toHaveLength(1)
      expect(get.some(p=>p.endsWith("jobs?per_page=10&page=1"))).toBe(false)
      if(scenario==="M02 capacity boundaries"){
        const final=requests.at(-1)!.resources,resourceBytes=Buffer.byteLength(JSON.stringify(final),"utf8")
        expect(final).toHaveLength(27)
        expect(requests).toHaveLength(17)
        // Actual registered requests witness the planned phase arrays.
        // Exercise the exact admission/held/final and per-source ceilings
        // separately without granting any authority from this cost check.
        const parentWork={decisions:requests.slice(0,10).map(r=>r.resources),ownerCalls:12,
          exactCalls:new Map([[prefix+"/commit/"+commit,7],[prefix+"/blob/"+docCommit+"/docs/deep/anchor.md",6]])}
        const source=prefix+"/actions/runs/"+jobKey.run+"/attempts/"+jobKey.attempt+"/jobs/"+jobKey.job
        const childWork={decisions:requests.slice(10,-1).map(r=>r.resources),ownerCalls:4,exactCalls:new Map([[source,4]])}
        const profile={...reader.limits,maxResourceBytes:resourceBytes}
        expect(futureReadFits(profile,parentWork,childWork,final,7)).toBe(true)
        expect(futureReadFits(profile,parentWork,childWork,final,8)).toBe(false)
        expect(futureReadFits(profile,{...parentWork,ownerCalls:13},childWork,final,0)).toBe(false)
        expect(futureReadFits(profile,{...parentWork,exactCalls:new Map([...parentWork.exactCalls,[source,4]])},childWork,final,0)).toBe(true)
        expect(futureReadFits(profile,{...parentWork,exactCalls:new Map([...parentWork.exactCalls,[source,5]])},childWork,final,0)).toBe(false)
        expect(futureReadFits({...profile,maxResources:26},parentWork,childWork,final,0)).toBe(false)
        expect(futureReadFits({...profile,maxResourceBytes:resourceBytes-1},parentWork,childWork,final,0)).toBe(false)
        const accounting=new SemanticReadBudget(new AbortController().signal,profile)
        accounting.reserveFinal(final,3)
        await accounting.admission.run(()=>{})
        accounting.admission.reserve()
        expect(accounting.futureOpaqueAdmissions()).toBe(2)
        console.log("T08 C1.3 structural boundaries",JSON.stringify({native:requests.length,owners:get.length,finalResources:final.length,finalBytes:resourceBytes,admissionExact:24,admissionOver:25,sourceExact:8,sourceOver:9,heldAndUsedOpaque:accounting.futureOpaqueAdmissions()}))
        reader.limits.maxResourceBytes=resourceBytes
        const exactByteAction=await findAction("ci-job")
        expect(exactByteAction).toBeDefined()
        const byteStart=calls.length,bytePermissions=host.permissionRequests.length
        const exactByte=(await host.invoke("history",exactByteAction.input,recipient,actor.agent)).result
        expect(exactByte.status).toBe("available")
        expect(calls.length-byteStart).toBe(16)
        expect(Buffer.byteLength(JSON.stringify(host.permissionRequests.at(-1)!.resources),"utf8")).toBe(resourceBytes)
        expect(host.permissionRequests.length-bytePermissions).toBe(17)
        const eligible=await scan()
        reader.limits.maxResourceBytes=resourceBytes-1
        const constrained=await scan()
        expect(constrained.jobActions).toHaveLength(0)
        expect(constrained.bounded).toBe(true)
        expect(constrained.propositions).toEqual(eligible.propositions)
        expect(constrained.kinds.has("git-document")).toBe(true)
        console.log("T08 C1.3 byte boundary",JSON.stringify({exact:resourceBytes,over:resourceBytes-1,exactInspection:exactByte.status,overOffers:constrained.jobActions.length,propositions:constrained.propositions.length}))
        return
      }
      const originalMembership=routes.get(membership)
      const member=(originalMembership as {jobs:Record<string,unknown>[]}).jobs[0]!
      routes.set(membership,{total_count:2,jobs:[member,{...member,id:900,run_attempt:99}]})
      const invalidStart=calls.length
      try{
        const invalid=(await host.invoke("history",action.input,recipient,actor.agent)).result
        expect(invalid.status).not.toBe("available")
        expect(invalid.fragment).toBeUndefined()
        expect(calls.slice(invalidStart).some(p=>p.includes("/actions/jobs/"))).toBe(false)
      }finally{routes.set(membership,originalMembership)}
      let part=inspected,offset=0
      const pieces:string[]=[]
      for(let i=0;i<20;i++){
        expect(part.status).toBe("available")
        expect(part.representation).toEqual(inspected.representation)
        expect(part.fragment.from).toBe(offset)
        expect(part.fragment.content_json_sha256).toBe(inspected.fragment.content_json_sha256)
        pieces.push(part.fragment.content_json);offset=part.fragment.to
        const next=part.navigation.find((n:any)=>n.purpose==="continue")
        if(offset===inspected.fragment.total_characters){expect(next).toBeUndefined();break}
        expect(next).toBeDefined()
        part=(await host.invoke("history",next.input,recipient,actor.agent)).result
      }
      const stream=pieces.join(""),hash=(value:string)=>createHash("sha256").update(value).digest("hex")
      expect(offset).toBe(inspected.fragment.total_characters)
      expect(Buffer.byteLength(stream)).toBe(inspected.fragment.total_utf8_bytes)
      expect(hash(stream)).toBe(inspected.fragment.content_json_sha256)
      const original=JSON.parse(stream)
      expect(hash(canonical(original.value))).toBe(inspected.representation.representation_sha256)
      expect(original.value.original.log.content).toBe(routes.get(prefix+"/actions/jobs/"+jobKey.job+"/logs"))
      if(scenario==="six-row inspection"){
        const inverse=inspected.navigation.find((n:any)=>n.purpose==="expand")
        expect(inverse).toBeDefined()
        const inverseStart=calls.length,inversePermissions=host.permissionRequests.length
        const back=(await host.invoke("history",inverse.input,recipient,actor.agent)).result
        console.log("T08 inverse",JSON.stringify({status:back.status,result:back.status==="available"?undefined:back,get:calls.slice(inverseStart),decisions:host.permissionRequests.length-inversePermissions}))
        expect(back.status).toBe("available")
        return
      }
      const freshAction=await findAction("ci-job")
      expect(freshAction).toBeDefined()
      const fresh=(await host.invoke("history",freshAction.input,recipient,actor.agent)).result
      expect(fresh.status).toBe("available")
      const jobRef=fresh.record_references.find((r:any)=>r.target.kind==="source")
      expect(jobRef).toBeDefined()
      await record(recipient,"Manifest handoff retained exact ci-job citation.",{evidence:[{ref:jobRef.reference,role:"citation"}]})
      expect(count(db)).toBe(7)
      if(scenario==="M02 direct evidence lane"){
        const direct={operation:"discover",question:"Manifest handoff retained exact ci-job citation."}
        const eligible=await scan(direct)
        const final:readonly string[]=host.permissionRequests.at(-1)!.resources
        expect(eligible.directCI).toBe(true)
        expect(final.some(r=>decodeURIComponent(r).includes("/actions/jobs/"+fresh.representation.pin.key.job+":"))).toBe(true)
        expect(final.some(r=>decodeURIComponent(r).includes("/logs"))).toBe(false)
        reader.limits.maxResources=final.length
        const constrained=await scan(direct)
        expect(constrained.jobActions).toHaveLength(0)
        expect(constrained.bounded).toBe(true)
        expect(constrained.directCI).toBe(true)
        expect(constrained.propositions).toEqual(eligible.propositions)
        expect(constrained.kinds.has("ledger")).toBe(true)
        console.log("T08 C1.3 direct evidence bound",JSON.stringify({limit:final.length,eligibleOffers:eligible.jobActions.length,offers:constrained.jobActions.length,propositions:constrained.propositions.length}))
        return
      }
      }
      const docAction=await findAction("git-document")
      expect(docAction).toBeDefined()
      const inspectedDoc=(await host.invoke("history",docAction.input,recipient,actor.agent)).result
      expect(inspectedDoc.status).toBe("available")
      const docRef=inspectedDoc.record_references.find((r:any)=>r.target.kind==="source")
      expect(docRef).toBeDefined()
      await record(recipient,"Manifest handoff retained exact git-document citation.",{evidence:[{ref:docRef.reference,role:"citation"}]})
      expect(count(db)).toBe(scenario==="eight-row recording"?8:7)
      parent=await discover()
      expect(parent.status).toBe("available")
    }
    let offer=parent.view.record_references.find((r:any)=>r.target.kind==="claim"&&canonical(r.target.claim)===canonical(base.claims[0].id))
    for(let i=0;!offer&&i<8;i++){
      const next=parent.view.navigation.find((n:any)=>n.purpose==="continue")
      if(!next)break
      parent=(await host.invoke("history",next.input,recipient,actor.agent)).result
      expect(parent.status).toBe("available")
      offer=parent.view.record_references.find((r:any)=>r.target.kind==="claim"&&canonical(r.target.claim)===canonical(base.claims[0].id))
    }
    expect(offer).toBeDefined()
    const input={operation:"add",kind:"result",statement:"Restore freshness composed recording",semantic:{version:1,
      relations:[{kind:"supports",target:offer.reference,scope:"Returned judgment"}],evidence:[{ref:doc,role:"citation"}]}}
    if(scenario.startsWith("five-row latest")){
      // The published frontier derived attempt 3 from the run-list row. A
      // replay must fail closed when that row no longer says the same thing.
      const runs=prefix+"/actions/runs?head_sha="+commit+"&per_page=10&page=1",published=routes.get(runs)
      const changed=scenario==="five-row latest attempt 4"?{...head,run_attempt:4,status:"completed",conclusion:"success"}:
        scenario==="five-row latest conclusion changed"?{...head,run_attempt:3,status:"completed",conclusion:"failure"}:
        {...head,run_attempt:3,status:"in_progress",conclusion:null}
      routes.set(runs,{total_count:1,workflow_runs:[changed]})
      const changedStart=calls.length,changedRows=count(db)
      try{
        await expect(host.invoke("record",input,recipient,actor.agent)).rejects.toThrow()
        expect(count(db)).toBe(changedRows)
        // The derivation is not a read: no endpoint for attempt 3 or 4.
        expect(calls.slice(changedStart).some(p=>/\/attempts\/[34](\/|\?|$)/.test(p))).toBe(false)
        if(scenario==="five-row latest attempt 4"){
          const freshStart=calls.length
          const seen=new Set<string>()
          let page=(await host.invoke("history",query,recipient,actor.agent)).result
          for(let i=0;i<8;i++){
            expect(page.status).toBe("available")
            for(const p of page.view.propositions)for(const r of p.relations)
              if(r.kind==="workflow-head"&&r.from.pin.key.kind==="ci-attempt")seen.add(String(r.from.pin.key.attempt))
            const next=page.view.navigation.find((n:any)=>n.purpose==="continue")
            if(!next)break
            page=(await host.invoke("history",next.input,recipient,actor.agent)).result
          }
          expect([...seen].sort()).toEqual(["1","2","4"])
          expect(calls.slice(freshStart).some(p=>/\/attempts\/[34](\/|\?|$)/.test(p))).toBe(false)
        }
      }finally{routes.set(runs,published)}
    }
    const start=calls.length,permissions=host.permissionRequests.length,oldCount=count(db)
    const beforeRows=db.query("SELECT * FROM ledger ORDER BY seq").all()
    writer.length=0;grouped.length=0
    const combined=(await host.invoke("record",input,recipient,actor.agent)).result
    expect(combined.format).toBe("loom-semantic-record/v1")
    expect(count(db)).toBe(oldCount+1)
    expect(db.query("SELECT * FROM ledger ORDER BY seq").all().slice(0,oldCount)).toEqual(beforeRows)
    const required=JSON.parse(raw(db,combined.record.key.record_id)).data.semantic_v1.statement.dependencies.required
    expect(required.map((r:any)=>r.pin.key.kind).sort()).toEqual(["git-document","ledger"])
    const get=calls.slice(start),requests=host.permissionRequests.slice(permissions)
    console.log("T08 parent recording",JSON.stringify({scenario,rows:oldCount,get,decisions:requests.map(r=>r.resources),writer}))
    expect(get.filter(p=>p===prefix)).toHaveLength(1)
    expect(get.length).toBeLessThanOrEqual(16)
    expect(requests.length+writer.length).toBe(24)
    expect(writer).toEqual(["route","route","storage","route","metadata","material","route","final","route","storage","retention","acknowledgement"])
    // The fixed forward window excludes the optional third attempt.
    if(oldCount===5){expect(get).toHaveLength(12);expect(get).not.toContain(prefix+"/actions/runs/100/attempts/3")}
    if(oldCount===7){expect(get).toHaveLength(12);expect(get).not.toContain(prefix+"/actions/runs/100/attempts/3")}
    expect(grouped).toHaveLength(1)
    expect(requests.filter(r=>r.metadata?.view_sha256)).toHaveLength(1)
    expect(get.filter(p=>p===prefix+"/git/blobs/"+blob)).toHaveLength(1)
    const before=count(db),refusalStart=calls.length
    denyGroup=true
    await expect(host.invoke("record",input,recipient,actor.agent)).rejects.toThrow()
    expect(count(db)).toBe(before)
    expect(calls.slice(refusalStart)).toEqual([prefix])
    denyGroup=false
    denyAcknowledgement=true
    await expect(host.invoke("record",input,recipient,actor.agent)).rejects.toThrow()
    expect(count(db)).toBe(before+1)
  }finally{await host?.close();db?.close(true);f.close()}
},20000)


// C1.4: vary real, complete documentary tree width rather than the
// preflight ceiling, internal selection or charged counters. Exact job
// membership comes from a retained ordinary citation, not forward fan-out.
test("T08 retained exact job uses its validated membership at the preflight boundary",async()=>{
  type Accounting=ReturnType<SemanticReadBudget["accounting"]>
  type Work=ReturnType<SemanticReadBudget["futureWork"]>
  type Snapshot={used:Accounting;reserved:number;held:number;opaque:number;work:Work}
  type Trace={reserved:number;plans:{snapshot:Snapshot;estimate:number;fits:boolean}[];beforeFinal?:Snapshot;afterFinal?:Accounting}
  const proto=SemanticReadBudget.prototype
  const reserve=proto.reserveRevalidation,revalidate=proto.revalidation,fits=proto.futurePreflightFits,final=proto.final
  let active:Trace|undefined
  const snapshot=(budget:SemanticReadBudget,trace:Trace):Snapshot=>({
    used:budget.accounting(),reserved:trace.reserved,held:budget.admission.committed-budget.admission.calls,
    opaque:budget.futureOpaqueAdmissions(),work:budget.futureWork([])
  })
  // Read-only observers around the real methods. All actual charges,
  // reservations, capacity checks, I/O and final decisions remain unchanged.
  proto.reserveRevalidation=function(cost){
    reserve.call(this,cost)
    if(active)active.reserved+=cost.visits
  }
  proto.revalidation=function(storedBytes,visits){
    revalidate.call(this,storedBytes,visits)
    if(active)active.reserved-=visits
  }
  proto.futurePreflightFits=function(estimate){
    const accepted=fits.call(this,estimate)
    if(active)active.plans.push({snapshot:snapshot(this,active),estimate,fits:accepted})
    return accepted
  }
  proto.final=async function(...args){
    const trace=active
    if(trace)trace.beforeFinal=snapshot(this,trace)
    const result=await final.apply(this,args)
    if(trace)trace.afterFinal=this.accounting()
    return result
  }
  const memberCount=2
  const run=async(padding:number)=>{
    const f=fixture(true),repo="fixture/retained-job",prefix="/repos/"+repo
    const commit="a".repeat(40),docCommit="b".repeat(40)
    const source=Buffer.from("# Independent documentary evidence\n")
    const blob=createHash("sha1").update("blob "+source.length+"\0").update(source).digest("hex")
    const entries=[{path:"anchor.md",mode:"100644",type:"blob",sha:blob,size:source.length},
      ...Array.from({length:padding},(_,i)=>({path:"sibling-"+String(i).padStart(4,"0")+".md",mode:"100644",type:"blob",sha:blob,size:source.length}))]
    const treeBytes=Buffer.concat(entries.map(e=>Buffer.concat([Buffer.from(e.mode+" "+e.path+"\0"),Buffer.from(e.sha,"hex")])))
    const tree=createHash("sha1").update("tree "+treeBytes.length+"\0").update(treeBytes).digest("hex")
    const repository={id:42,full_name:repo},attempt=prefix+"/actions/runs/100/attempts/1"
    const jobPath=prefix+"/actions/jobs/11",membership=attempt+"/jobs?per_page=100",logPath=jobPath+"/logs"
    const head={id:100,head_sha:commit,repository,head_repository:repository,run_attempt:1,status:"completed",conclusion:"failure"}
    const job={id:11,run_id:100,run_attempt:1,head_sha:commit,status:"completed",conclusion:"failure"}
    const members=[job,{...job,id:12,conclusion:"success"}]
    const log="Exact retained job log: independently inspectable failure.\n"
    const routes=new Map<string,unknown>([
      [prefix,repository],[prefix+"/git/commits/"+commit,{sha:commit,tree:{sha:"c".repeat(40)},parents:[],message:"CI",author:{},committer:{}}],
      [prefix+"/git/commits/"+docCommit,{sha:docCommit,tree:{sha:tree},parents:[],message:"Document",author:{},committer:{}}],
      [prefix+"/git/trees/"+tree,{sha:tree,truncated:false,tree:entries}],
      [prefix+"/git/blobs/"+blob,{sha:blob,size:source.length,encoding:"base64",content:source.toString("base64")}],
      [attempt,head],[membership,{total_count:members.length,jobs:members}],[jobPath,job],[logPath,log]
    ])
    const calls:string[]=[]
    const transport:ExternalOriginalTransport=async path=>{
      calls.push(path)
      if(!routes.has(path))throw Error("Unexpected exact owner endpoint "+path)
      return {status:200,body:Buffer.from(path===logPath?log:JSON.stringify(routes.get(path)))}
    }
    const author:SemanticRecordingOwner={
      assertDeployment(location){if(location.state_path!==f.path)unavailable()},
      forInvocation(){return {...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
        assertWrite(){},assertPageWrite(){},assertAcknowledgement(){}}}
    }
    const reader={
      limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
      assertInvocation(){},assertInventory(){},assertSession(){},assertBasis(){},assertAudience(){},
      github:{transport,assertRepository(name:string){if(name!==repo)unavailable()},
        assertDocumentCorpus(name:string,root:string){if(name!==repo||root!=="")unavailable();return 42}}
    } satisfies NativeLedgerReadOwner
    let host:Awaited<ReturnType<typeof registeredLoom>>|undefined,db:Database|undefined
    try{
      f.closeConnection()
      host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.5.1",core:createLoomCore(author,reader)})
      db=new Database(f.path)
      const invoke=async(tool:string,input:Record<string,unknown>)=>(await host!.invoke(tool,input,actor.session_id,actor.agent)).result
      const observed=async(input:Record<string,unknown>)=>{
        const start=calls.length,permissions=host!.permissionRequests.length,trace:Trace={reserved:0,plans:[]}
        active=trace
        try{
          const result=await invoke("history",input)
          const requests=host!.permissionRequests.slice(permissions)
          return {result,trace,get:calls.slice(start),decisions:requests.map(r=>r.resources as readonly string[])}
        }finally{active=undefined}
      }
      const known=await invoke("history",{operation:"inspect",ref:{kind:"github",locator:"https://github.com/"+repo+"/actions/runs/100/attempts/1/jobs/11"},representation:"owner-original"})
      expect(known.status).toBe("available")
      const cited=await invoke("record",{operation:"add",kind:"result",statement:"Retained job preflight evidence: exact CI observation",
        semantic:{version:1,evidence:[{ref:known.record_references[0].reference,role:"citation"}]}})
      const doc=await invoke("record",{operation:"add",kind:"result",statement:"Retained job preflight evidence: independent document",
        semantic:{version:1,evidence:[{ref:{kind:"known",ref:{kind:"github",locator:"https://github.com/"+repo+"/blob/"+docCommit+"/anchor.md",corpus_root:""}},role:"citation"}]}})
      expect(count(db)).toBe(3)
      expect(JSON.parse(raw(db,cited.record.key.record_id)).data.semantic_v1.statement.evidence[0].ref.pin.key).toEqual(known.representation.pin.key)
      const query={operation:"discover",question:"Retained job preflight evidence",scope:{kind:"current-session"}}
      const parent=await observed(query)
      expect(parent.result.status).toBe("available")
      expect(parent.result.view.propositions.some((p:any)=>canonical(p.id)===canonical(cited.claims[0].id))).toBe(true)
      expect(parent.result.view.propositions.some((p:any)=>canonical(p.id)===canonical(doc.claims[0].id))).toBe(true)
      expect(parent.result.view.propositions.some((p:any)=>p.evidence.some((e:any)=>canonical(e.ref.pin?.key)===canonical(known.representation.pin.key)))).toBe(true)
      expect(parent.result.view.navigation.some((a:any)=>a.purpose==="inspect"&&a.target?.key.kind==="git-document")).toBe(true)
      expect(parent.result.view.navigation.some((a:any)=>a.purpose==="continue")).toBe(false)
      expect(parent.get.filter(p=>p===membership)).toHaveLength(1)
      expect(parent.get.some(p=>p.includes("/actions/runs?")||p.includes("per_page=10&page=1")||p.endsWith("/logs"))).toBe(false)
      const planned=parent.trace.plans.at(-1)!
      expect(planned).toBeDefined()
      const remaining=SEMANTIC_READ_LIMITS.preflightVisits-planned.snapshot.used.preflightVisits-planned.snapshot.reserved
      expect(parent.trace.afterFinal!.preflightVisits).toBe(SEMANTIC_READ_LIMITS.preflightVisits-remaining)
      const action=parent.result.view.navigation.find((a:any)=>a.purpose==="inspect"&&canonical(a.target)===canonical(known.representation.pin))
      const qualified=parent.result.view.gaps.some((g:any)=>JSON.stringify(g).includes("Exact CI job inspection is not offered"))
      console.log("T08 C1.4 parent",JSON.stringify({padding,members:members.length,remaining,estimate:planned.estimate,fit:planned.fits,
        offer:!!action,qualified,used:planned.snapshot.used,reserved:planned.snapshot.reserved,held:planned.snapshot.held,
        opaque:planned.snapshot.opaque,exactCalls:[...planned.snapshot.work.exactCalls],get:parent.get,decisions:parent.decisions,
        final:parent.trace.afterFinal}))
      let inspected:Awaited<ReturnType<typeof observed>>|undefined
      if(action){
        inspected=await observed(action.input)
        expect(inspected.result.status).toBe("available")
        expect(inspected.result.representation).toEqual(known.representation)
        expect(inspected.result.fragment).toEqual(known.fragment)
        expect(inspected.get.filter(p=>p===membership)).toHaveLength(1)
        expect(inspected.get.filter(p=>p===logPath)).toHaveLength(1)
        expect(inspected.get.some(p=>p.includes("/actions/runs?"))).toBe(false)
        expect(inspected.trace.afterFinal!.preflightVisits).toBe(parent.trace.afterFinal!.preflightVisits+memberCount)
        console.log("T08 C1.4 inspection",JSON.stringify({padding,members:members.length,used:inspected.trace.beforeFinal!.used,reserved:inspected.trace.beforeFinal!.reserved,
          held:inspected.trace.beforeFinal!.held,opaque:inspected.trace.beforeFinal!.opaque,exactCalls:[...inspected.trace.beforeFinal!.work.exactCalls],
          get:inspected.get,decisions:inspected.decisions,final:inspected.trace.afterFinal}))
      }
      return {remaining,qualified,action:!!action,parent,inspected,profile:reader.limits}
    }finally{active=undefined;await host?.close();db?.close(true);f.close()}
  }
  try{
    const control=await run(0)
    expect(control.action).toBe(true)
    const reference=control.inspected!
    expect(reference).toBeDefined()
    const parentCount=control.parent.decisions.length-1
    const actualParent=control.parent.trace.plans.at(-1)!.snapshot.work
    const actualReplay=reference.trace.beforeFinal!.work
    const childWork={decisions:reference.decisions.slice(parentCount,-1),
      ownerCalls:actualReplay.ownerCalls-actualParent.ownerCalls,exactCalls:new Map([...actualReplay.exactCalls].map(([key,n])=>[key,n-(actualParent.exactCalls.get(key)??0)] as const))}
    const padding=control.remaining-memberCount
    expect(padding).toBeGreaterThan(0)
    const at=await run(padding),over=await run(padding+1)
    for(const row of [at,over]){
      const planned=row.parent.trace.plans.at(-1)!.snapshot
      const finalResources=[...new Set([...row.parent.decisions.at(-1)!,...childWork.decisions.flat()])]
      const parentWork={...planned.work,decisions:row.parent.decisions.slice(0,-1)}
      expect(parentWork.ownerCalls).toBe(actualParent.ownerCalls)
      expect([...parentWork.exactCalls].sort()).toEqual([...actualParent.exactCalls].sort())
      // Fresh fixtures use generated record IDs, so independent owner admission
      // order can differ. Capacity depends on the whole charged stage sets.
      expect(parentWork.decisions.map(a=>a.length).sort((a,b)=>a-b)).toEqual(control.parent.decisions.slice(0,-1).map(a=>a.length).sort((a,b)=>a-b))
      expect(futureReadFits(row.profile,parentWork,childWork,finalResources,planned.opaque)).toBe(true)
      expect(reference.trace.afterFinal!.admittedVisits).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.admittedVisits)
      expect(reference.trace.afterFinal!.preflightUnits).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.preflightUnits)
      expect(reference.trace.afterFinal!.externalBytes+row.parent.trace.afterFinal!.externalBytes-control.parent.trace.afterFinal!.externalBytes).toBeLessThanOrEqual(SEMANTIC_READ_LIMITS.externalBytes)
      console.log("T08 C1.4 otherwise feasible",JSON.stringify({remaining:row.remaining,visits:memberCount,
        admissions:parentWork.decisions.length+childWork.decisions.length+planned.opaque+1,
        acquisitions:parentWork.ownerCalls+childWork.ownerCalls,finalResources:finalResources.length,finalBytes:Buffer.byteLength(JSON.stringify(finalResources))}))
    }
    expect(at.remaining).toBe(memberCount)
    expect(over.remaining).toBe(memberCount-1)
    expect(over.action).toBe(false)
    expect(over.qualified).toBe(true)
    expect(at.action).toBe(true)
    expect(at.inspected?.trace.afterFinal?.preflightVisits).toBe(SEMANTIC_READ_LIMITS.preflightVisits)
  }finally{
    active=undefined;proto.reserveRevalidation=reserve;proto.revalidation=revalidate;proto.futurePreflightFits=fits;proto.final=final
  }
},30000)


// C2: ordinary recording and restarted registered discovery, not injected
// semantic rows or a mocked dependency qualifier. Only the owner response
// changes. A three-tree path makes a duplicate acquisition terminal at 8/8.
for(const mode of ["same exact pin","distinct corpus root","inconsistent tree identity"] as const)
test("T08-C2 registered unavailable documentary dependency: "+mode,async()=>{
  const f=fixture(true),repo="fixture/unavailable-document",prefix="/repos/"+repo
  const commit="a".repeat(40),docCommit="b".repeat(40),trees=["c","d","e"].map(x=>x.repeat(40))
  const content=Buffer.from("# C2 documentary dependency\nIndependent synthetic evidence.")
  const blob=createHash("sha1").update("blob "+content.length+"\0").update(content).digest("hex")
  const rootTree=prefix+"/git/trees/"+trees[0],blobPath=prefix+"/git/blobs/"+blob
  const repository={id:42,full_name:repo},attempt=prefix+"/actions/runs/100/attempts/1"
  const jobPath=prefix+"/actions/jobs/11",membership=attempt+"/jobs?per_page=100",logPath=jobPath+"/logs"
  const head={id:100,head_sha:commit,repository,head_repository:repository,run_attempt:1,status:"completed",conclusion:"failure"}
  const job={id:11,run_id:100,run_attempt:1,head_sha:commit,status:"completed",conclusion:"failure"}
  const log="C2 exact retained job log.\n"
  const routes=new Map<string,unknown>([
    [prefix,repository],
    [prefix+"/git/commits/"+commit,{sha:commit,tree:{sha:"f".repeat(40)},parents:[],message:"CI",author:{},committer:{}}],
    [prefix+"/git/commits/"+docCommit,{sha:docCommit,tree:{sha:trees[0]},parents:[],message:"Document",author:{},committer:{}}],
    [rootTree,{sha:trees[0],truncated:false,tree:[{path:"docs",mode:"040000",type:"tree",sha:trees[1]}]}],
    [prefix+"/git/trees/"+trees[1],{sha:trees[1],truncated:false,tree:[{path:"deep",mode:"040000",type:"tree",sha:trees[2]}]}],
    [prefix+"/git/trees/"+trees[2],{sha:trees[2],truncated:false,tree:[{path:"anchor.md",mode:"100644",type:"blob",sha:blob,size:content.length}]}],
    [blobPath,{sha:blob,size:content.length,encoding:"base64",content:content.toString("base64")}],
    [attempt,head],[membership,{total_count:1,jobs:[job]}],[jobPath,job],[logPath,log]
  ])
  const calls:string[]=[]
  let failFirst=false,abort:AbortController|undefined
  const transport:ExternalOriginalTransport=async path=>{
    calls.push(path)
    if(!routes.has(path))throw Error("Unexpected exact owner endpoint "+path)
    if(path===rootTree){
      if(abort)abort.abort(new Error("C2 controlled documentary cancellation"))
      if(failFirst){
        failFirst=false
        if(mode==="inconsistent tree identity")return {status:200,body:Buffer.from(JSON.stringify({sha:"0".repeat(40),truncated:false,tree:[]}))}
        return {status:503,body:Buffer.from("{}")}
      }
    }
    return {status:200,body:Buffer.from(path===logPath?log:JSON.stringify(routes.get(path)))}
  }
  const author:SemanticRecordingOwner={
    assertDeployment(location){if(location.state_path!==f.path)unavailable()},
    forInvocation(){return {...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
      assertWrite(){},assertPageWrite(){},assertAcknowledgement(){}}}
  }
  const reader={
    limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
    assertInvocation(){},assertInventory(){},assertSession(){},assertBasis(){},assertAudience(){},
    github:{transport,assertRepository(name:string){if(name!==repo)unavailable()},
      assertDocumentCorpus(name:string,root:string){if(name!==repo||!["","docs"].includes(root))return unavailable();return 42}}
  } satisfies NativeLedgerReadOwner
  const proto=SemanticReadBudget.prototype,requireStage=proto.requireExternalStage
  const guardFailures:{source:string;ownerCalls:number;exactCalls:number}[]=[]
  let measuring=false
  // Observe the real terminal guard, without altering its decision or charges.
  proto.requireExternalStage=function(source){
    if(!measuring)return requireStage.call(this,source)
    const work=this.futureWork([])
    try{return requireStage.call(this,source)}
    catch(error){guardFailures.push({source,ownerCalls:work.ownerCalls,exactCalls:work.exactCalls.get(source)??0});throw error}
  }
  let host:Awaited<ReturnType<typeof registeredLoom>>|undefined,db:Database|undefined
  try{
    f.closeConnection()
    const start=()=>registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.5.1",core:createLoomCore(author,reader)})
    host=await start()
    db=new Database(f.path)
    // Session ordering makes the independently sufficient CI dependency
    // qualify before either document candidate, regardless of record IDs.
    const ciSession="a-c2-ci"
    const invoke=async(name:string,input:unknown,session=actor.session_id)=>(await host!.invoke(name,input,session,actor.agent)).result
    const record=(statement:string,ref:unknown,session=actor.session_id)=>invoke("record",{operation:"add",kind:"result",statement,
      semantic:{version:1,evidence:[{ref,role:"citation"}]}},session)
    const known=await invoke("history",{operation:"inspect",ref:{kind:"github",locator:"https://github.com/"+repo+"/actions/runs/100/attempts/1/jobs/11"},representation:"owner-original"},ciSession)
    expect(known.status).toBe("available")
    const cited=await record("C2 dependency recovery exact CI observation",known.record_references[0].reference,ciSession)
    const path="docs/deep/anchor.md",locator="https://github.com/"+repo+"/blob/"+docCommit+"/"+path
    const document=(root:string)=>({kind:"known",ref:{kind:"github",locator,corpus_root:root}})
    const roots=["",mode==="distinct corpus root"?"docs":""]
    const dependent=[]
    for(const [i,root] of roots.entries()){
      const ack=await record("C2 dependency recovery documentary claim "+i,document(root))
      expect(ack.format).toBe("loom-semantic-record/v1")
      const retained=JSON.parse(raw(db,ack.record.key.record_id))
      expect(retained.data.semantic_v1.statement.dependencies.required).toContainEqual({kind:"source",pin:{
        key:{kind:"git-document",repo:{host:"github.com",repository_id:42},root,commit:docCommit,path,blob},
        revision:"commit:"+docCommit+":blob:"+blob,representation:"git-blob",resolution:{kind:"github",locator}}})
      dependent.push(ack)
    }
    expect(count(db)).toBe(4)
    const retained=[cited,...dependent].map(a=>[a.record.key.record_id,raw(db!,a.record.key.record_id)] as const)
    expect(JSON.parse(retained[0]![1]).data.semantic_v1.statement.evidence[0].ref.pin.key).toEqual(known.representation.pin.key)
    await host.close();host=await start()
    const query={operation:"discover",question:"C2 dependency recovery"}
    const observed=async(input:Record<string,unknown>)=>{
      const start=calls.length,permissions=host!.permissionRequests.length
      guardFailures.length=0;measuring=true
      try{
        const output=await host!.tools.get("history").execute(input,{sessionID:actor.session_id,agent:actor.agent,
          messageID:"message",id:"tool-call",signal:new AbortController().signal})
        const result=JSON.parse(output.content).result
        const requests=host!.permissionRequests.slice(permissions)
        return {result,bytes:output.content as string,get:calls.slice(start),requests,guards:[...guardFailures]}
      }finally{measuring=false}
    }
    const assertRelease=(read:Awaited<ReturnType<typeof observed>>)=>{
      const finals=read.requests.filter(r=>r.metadata?.view_sha256)
      expect(finals).toHaveLength(1)
      expect(finals[0].metadata.view_sha256).toBe(createHash("sha256").update(read.bytes,"utf8").digest("hex"))
      return finals[0]
    }
    failFirst=true
    const partial=await observed(query)
    console.log("T08-C2 discovery",JSON.stringify({mode,status:partial.result.status,get:partial.get,
      decisions:partial.requests.length,guards:partial.guards,finals:partial.requests.filter(r=>r.metadata?.view_sha256).length}))
    const sourceID=prefix+"/blob/"+docCommit+"/"+path
    if(mode!=="same exact pin"){
      // Neither a different structured root nor changed identity is the
      // recoverably unavailable exact pin. Its real ninth read is terminal.
      expect(partial.result).toEqual({kind:"failure",format:"loom-semantic-history/v1",status:"unavailable",
        limitation:{code:"scope-unavailable",detail:"The requested eligible view is unavailable. A narrower explicit request may help."}})
      expect(partial.guards).toEqual([{source:sourceID,ownerCalls:13,exactCalls:8}])
      expect(partial.get).toHaveLength(13)
      expect(partial.get.filter(p=>p===rootTree)).toHaveLength(2)
      expect(partial.get).not.toContain(blobPath)
      expect(partial.requests.some(r=>r.metadata?.view_sha256)).toBe(false)
      return
    }
    expect(partial.result.status).toBe("available")
    expect(partial.guards).toEqual([])
    expect(partial.get).toHaveLength(8)
    expect(partial.get.filter(p=>p===rootTree)).toHaveLength(1)
    expect(partial.get.filter(p=>p===prefix+"/git/commits/"+docCommit)).toHaveLength(1)
    expect(partial.get).not.toContain(blobPath)
    expect(partial.get).not.toContain(logPath)
    expect(partial.get.filter(p=>p===membership)).toHaveLength(1)
    const claimPresent=(read:any,ack:any)=>read.view.propositions.some((p:any)=>canonical(p.id)===canonical(ack.claims[0].id))
    expect(claimPresent(partial.result,cited)).toBe(true)
    expect(partial.result.view.propositions.some((p:any)=>p.evidence.some((e:any)=>canonical(e.ref.pin?.key)===canonical(known.representation.pin.key)))).toBe(true)
    const final=assertRelease(partial)
    for(const ack of dependent){
      expect(claimPresent(partial.result,ack)).toBe(false)
      expect(partial.bytes).not.toContain(ack.record.key.record_id)
    }
    expect(final.resources.some((r:string)=>decodeURIComponent(r).includes(docCommit)||decodeURIComponent(r).includes(rootTree))).toBe(false)
    expect(final.resources.some((r:string)=>decodeURIComponent(r).includes(jobPath))).toBe(true)
    const action=partial.result.view.navigation.find((a:any)=>a.purpose==="inspect"&&canonical(a.target)===canonical(known.representation.pin))
    expect(action).toBeDefined()
    // Replay the returned selection under the same recoverable condition.
    // The subsequent invocation must not inherit the first negative result.
    failFirst=true
    const inspected=await observed(action.input)
    expect(inspected.result.status).toBe("available")
    expect(inspected.result.representation).toEqual(known.representation)
    expect(inspected.result.fragment).toEqual(known.fragment)
    expect(inspected.get.filter(p=>p===rootTree)).toHaveLength(1)
    expect(inspected.get.filter(p=>p===logPath)).toHaveLength(1)
    expect(inspected.guards).toEqual([])
    assertRelease(inspected)
    // Independently requested exact dependent record is indivisible.
    failFirst=true
    const required=await observed({operation:"inspect",ref:{kind:"pin",pin:dependent[0]!.record},representation:"ledger-original"})
    expect(required.result.status).not.toBe("available")
    expect(required.result.fragment).toBeUndefined()
    expect(required.requests.some(r=>r.metadata?.view_sha256)).toBe(false)
    expect(required.get.filter(p=>p===rootTree)).toHaveLength(1)
    // Fresh healthy discovery must actually requalify the same pin, once.
    const healthy=await observed(query)
    expect(healthy.result.status).toBe("available")
    expect(healthy.get.filter(p=>p===rootTree)).toHaveLength(1)
    expect(healthy.get.filter(p=>p===blobPath)).toHaveLength(1)
    for(const ack of [cited,...dependent])expect(claimPresent(healthy.result,ack)).toBe(true)
    assertRelease(healthy)
    // Final native refusal must withhold, not turn into candidate exclusion.
    failFirst=true
    host.permission.beforeReturn=async req=>{
      if(req.metadata?.view_sha256)throw {_tag:"Tool.Error",error:{_tag:"Permission.BlockedError"}}
    }
    try{
      const refused=await observed(query)
      expect(refused.result.status).not.toBe("available")
      expect(refused.result.view).toBeUndefined()
      expect(refused.requests.filter(r=>r.metadata?.view_sha256)).toHaveLength(1)
    }finally{host.permission.beforeReturn=undefined}
    abort=new AbortController()
    try{
      const start=host.permissionRequests.length
      await expect(host.tools.get("history").execute(query,{sessionID:actor.session_id,agent:actor.agent,
        messageID:"message",id:"tool-call",signal:abort.signal})).rejects.toThrow("C2 controlled documentary cancellation")
      expect(host.permissionRequests.slice(start).some(r=>r.metadata?.view_sha256)).toBe(false)
    }finally{abort=undefined}
    expect(count(db)).toBe(4)
    for(const [id,bytes] of retained)expect(raw(db,id)).toBe(bytes)
    console.log("T08-C2 recovered",JSON.stringify({get:inspected.get,decisions:inspected.requests.length,
      final:inspected.requests.find(r=>r.metadata?.view_sha256)?.metadata.view_sha256,
      healthy:healthy.get,healthyDecisions:healthy.requests.length}))
  }finally{measuring=false;proto.requireExternalStage=requireStage;await host?.close();db?.close(true);f.close()}
},20000)


// C2-R1: two independently retained non-grouped parents. Use a returned
// claim from the excluded parent and a returned exact source from the healthy
// parent, so the ordinary writer requires one local root and one document.
// A root-tree failure costs three native decisions; a recoverable audience
// refusal before native admission costs none. Exercise both without changing
// any shared limits or replacing qualification, parent replay or the writer.
for(const mode of ["root-tree failure","pre-acquisition audience refusal"] as const)
test("T08-C2-R1 independently bound non-grouped retained parents: "+mode,async()=>{
  const f=fixture(true),repo="fixture/parent-negative",prefix="/repos/"+repo
  const commit="a".repeat(40),tree="b".repeat(40),source=Buffer.from("# Parent composition evidence\n")
  const blob=createHash("sha1").update("blob "+source.length+"\0").update(source).digest("hex")
  const locator="https://github.com/"+repo+"/blob/"+commit+"/anchor.md"
  const rootTree=prefix+"/git/trees/"+tree,blobPath=prefix+"/git/blobs/"+blob
  const exact={key:{kind:"git-document",repo:{host:"github.com",repository_id:42},root:"",commit,path:"anchor.md",blob},
    revision:"commit:"+commit+":blob:"+blob,representation:"git-blob",resolution:{kind:"github",locator}}
  const routes=new Map<string,unknown>([[prefix,{id:42,full_name:repo}],
    [prefix+"/git/commits/"+commit,{sha:commit,tree:{sha:tree},parents:[],message:"Fixture",author:{},committer:{}}],
    [rootTree,{sha:tree,truncated:false,tree:[{path:"anchor.md",mode:"100644",type:"blob",sha:blob,size:source.length}]}],
    [blobPath,{sha:blob,size:source.length,encoding:"base64",content:source.toString("base64")}]])
  const calls:string[]=[],writer:string[]=[],refusals:string[]=[]
  let failFirst=false,failAll=false,measuring=false
  const rejected=(path:string)=>{
    if(!failFirst&&!failAll)return false
    failFirst=false;refusals.push(path);return true
  }
  const transport:ExternalOriginalTransport=async path=>{
    calls.push(path)
    if(!routes.has(path))throw Error("Unexpected owner endpoint "+path)
    if(mode==="root-tree failure"&&path===rootTree&&rejected(path))return {status:503,body:Buffer.from("{}")}
    return {status:200,body:Buffer.from(JSON.stringify(routes.get(path)))}
  }
  const parents:{proposal:string;material:readonly unknown[];parent:{material:readonly unknown[];resources:readonly string[]}}[]=[]
  const acks:{material:readonly unknown[];hash:string}[]=[]
  const mark=(stage:string)=>{if(measuring)writer.push(stage)}
  const author:SemanticRecordingOwner={
    assertDeployment(location){if(location.state_path!==f.path)unavailable()},
    forInvocation(){return {...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
      assertRoute(){mark("route");f.authority.assertRoute()},
      assertStorage(...args){mark("storage");f.authority.assertStorage(...args)},
      assertMetadata(pin){mark("metadata");f.authority.assertMetadata(pin)},
      assertMaterial(pin,required){mark("material");f.authority.assertMaterial(pin,required.filter(isLedgerPin))},
      assertFinal(material,hash){mark("final");f.authority.assertFinal(material.filter(isLedgerPin),hash)},
      assertWrite(){},
      assertPageWrite(proposal,material,parent){mark("retention");parents.push({proposal,material,parent})},
      assertAcknowledgement(material,hash){mark("acknowledgement");acks.push({material,hash})}}}
  }
  const reader={
    limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
    assertInvocation(){},assertInventory(){},assertSession(){},assertBasis(){},
    assertAudience(_actual,request){
      if(mode==="pre-acquisition audience refusal"&&request.resources.length===1&&
        decodeURIComponent(request.resources[0]!).includes("GET:"+prefix+":recipient:")&&rejected(prefix))unavailable()
    },
    github:{transport,assertRepository(name:string){if(name!==repo)unavailable()},
      assertDocumentCorpus(name:string,root:string){if(name!==repo||root!=="")return unavailable();return 42}}
  } satisfies NativeLedgerReadOwner
  let host:Awaited<ReturnType<typeof registeredLoom>>|undefined,db:Database|undefined
  try{
    f.closeConnection()
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.5.1",core:createLoomCore(author,reader)})
    db=new Database(f.path)
    const invoke=async(name:string,input:unknown)=>(await host!.invoke(name,input,actor.session_id,actor.agent)).result
    const record=(statement:string,semantic:Record<string,unknown>)=>invoke("record",{operation:"add",kind:"result",statement,semantic:{version:1,...semantic}})
    const local=await record("Parent composition independent local observation",{subjects:[{kind:"described",description:"Parent composition observation"}],limitations:["Synthetic observation only."]})
    const localPin={...local.record,resolution:{kind:"owner-key"}}
    f.expected.set(local.record.key.record_id,{pin:localPin,required:[]})
    const dependent=await record("Parent composition documentary observation",{evidence:[{ref:{kind:"known",ref:{kind:"github",locator,corpus_root:""}},role:"citation"}]})
    const before=count(db)
    expect(before).toBe(3)
    const retained=[local,dependent].map(a=>[a.record.key.record_id,raw(db!,a.record.key.record_id)] as const)
    expect(JSON.parse(retained[1]![1]).data.semantic_v1.statement.dependencies.required).toContainEqual({kind:"source",pin:exact})
    const query={operation:"discover",question:"Parent composition observation",scope:{kind:"current-session"}}
    const has=(r:any,a:any)=>r.view.propositions.some((p:any)=>canonical(p.id)===canonical(a.claims[0].id))
    failFirst=true
    const a=await invoke("history",query)
    expect(a.status).toBe("available")
    expect(has(a,local)).toBe(true);expect(has(a,dependent)).toBe(false)
    expect(failFirst).toBe(false)
    const first=a.view.record_references.find((r:any)=>r.target.kind==="claim"&&canonical(r.target.claim)===canonical(local.claims[0].id))
    expect(first).toBeDefined()
    const b=await invoke("history",query)
    expect(b.status).toBe("available")
    expect(has(b,dependent)).toBe(true)
    const second=b.view.record_references.find((r:any)=>r.target.kind==="source"&&canonical(r.target.pin.key)===canonical(exact.key))
    expect(second).toBeDefined()
    const input={operation:"add",kind:"result",statement:"Parent composition combined ordinary recording",
      semantic:{version:1,dependencies:[first.reference,{kind:"source",ref:second.reference}]}}
    // Input dependency order binds parent A before parent B. The first
    // controlled refusal is consumed only once; B's owner is now healthy.
    const observe=async(persistent=false)=>{
      const start=calls.length,native=host!.permissionRequests.length
      writer.length=0;parents.length=0;acks.length=0;refusals.length=0
      failFirst=true;failAll=persistent;measuring=true
      let output:string|undefined,error:unknown
      try{
        output=(await host!.tools.get("record").execute(input,{sessionID:actor.session_id,agent:actor.agent,
          messageID:"message",id:"tool-call",signal:new AbortController().signal})).content
      }catch(e){error=e}
      finally{measuring=false;failAll=false;failFirst=false}
      const get=calls.slice(start),requests=host!.permissionRequests.slice(native),finals=requests.filter(r=>r.metadata?.view_sha256)
      console.log("T08-C2-R1 parent replay",JSON.stringify({mode,persistent,ok:!!output,error:error instanceof Error?error.message:String(error??""),
        get,refusals,writer,native:requests.length,decisions:requests.map(r=>r.resources),
        finals:finals.map(r=>r.metadata.view_sha256),retention:parents.length,acknowledgements:acks.length,rows:count(db!)}))
      return {output,error,get,requests,finals,refusals:[...refusals]}
    }
    const combined=await observe()
    if(mode==="root-tree failure"){
      // Even with an exact source (rather than a second local root), three
      // extra native decisions cannot fit the 24-slot recording composition.
      expect(combined.error).toBeDefined()
      expect(count(db)).toBe(before)
      expect(combined.get).toEqual([prefix,prefix+"/git/commits/"+commit,rootTree,prefix,prefix+"/git/commits/"+commit,rootTree,blobPath])
      expect(combined.finals).toHaveLength(0)
      expect(parents).toHaveLength(0);expect(acks).toHaveLength(0)
      return
    }
    expect(combined.error).toBeUndefined()
    expect(combined.output).toBeDefined()
    const ack=JSON.parse(combined.output!).result
    expect(ack.format).toBe("loom-semantic-record/v1")
    expect(combined.refusals).toEqual([prefix])
    expect(combined.get).toEqual([prefix,prefix+"/git/commits/"+commit,rootTree,blobPath])
    expect(combined.requests).toHaveLength(12)
    expect(writer).toEqual(["route","route","storage","route","metadata","material","route","final","route","storage","retention","acknowledgement"])
    expect(combined.requests.length+writer.length).toBe(SEMANTIC_READ_LIMITS.permissionCalls)
    expect(combined.finals).toHaveLength(1)
    expect(parents).toHaveLength(1);expect(acks).toHaveLength(1)
    expect(combined.finals[0].metadata.view_sha256).toBe(createHash("sha256").update(parents[0]!.proposal,"utf8").digest("hex"))
    expect(combined.finals[0].resources).toEqual(parents[0]!.parent.resources)
    expect(parents[0]!.parent.material).toContainEqual(exact)
    expect(parents[0]!.parent.material).toContainEqual({...dependent.record,resolution:{kind:"owner-key"}})
    expect(parents[0]!.material).toContainEqual(localPin)
    expect(parents[0]!.material).toContainEqual(exact)
    expect(acks[0]!.hash).toBe(createHash("sha256").update(combined.output!,"utf8").digest("hex"))
    expect(count(db)).toBe(before+1)
    const required=JSON.parse(raw(db,ack.record.key.record_id)).data.semantic_v1.statement.dependencies.required
    expect(required).toContainEqual({kind:"claim",claim:local.claims[0].id})
    expect(required).toContainEqual({kind:"source",pin:exact})
    const refused=await observe(true)
    expect(refused.error).toBeDefined()
    expect(refused.refusals).toEqual([prefix,prefix])
    expect(refused.get).toEqual([])
    expect(refused.finals).toHaveLength(0)
    expect(parents).toHaveLength(0);expect(acks).toHaveLength(0)
    expect(count(db)).toBe(before+1)
    for(const [id,bytes] of retained)expect(raw(db,id)).toBe(bytes)
  }finally{await host?.close();db?.close(true);f.close()}
},20000)
