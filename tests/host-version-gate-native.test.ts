import { expect, test } from "bun:test"
import { hostCapability, HOST_PROFILES } from "../src/host-version.js"
import { nativeLedgerReadAuthority, type NativeLedgerReadOwner } from "../src/semantic-native-read.js"
import { SemanticReaderUnavailable } from "../src/semantic-reader.js"
import { SemanticReadBudget } from "../src/semantic-read-budget.js"
import { Store } from "../src/store.js"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { prepareCurrentLedgerRead } from "../src/semantic-domain.js"
import { SemanticReadInvalidated } from "../src/semantic-reader.js"
import { ControlledTaskFixture } from "./t05-host/controlled-task.js"
import { controlledBasisDigest } from "../src/controlled-evaluator.js"

// Every version-gated capability asks the profile of the exact reported version; earlier, neighbouring and later versions fail closed.
// Semantic native read and request-local routing stay qualified for 2.5.1 only (ADR-012). The dashboard is not profile-gated at all (ADR-018): it
// depends on the placement reader binding on the runtime data contract, so no profile lists a dashboard capability and 2.6.1's profile lists nothing.
const QUALIFIED_OPENCODE_HOST = "2.5.1"
test("the full-capability OpenCode host is exactly 2.5.1, 2.6.1 is profiled for no capability, and both are separate from the plugin SDK", async () => {
  expect(HOST_PROFILES.filter(profile => profile.capabilities.includes("semantic-native-read")).map(profile => profile.version)).toEqual([QUALIFIED_OPENCODE_HOST])
  expect(HOST_PROFILES.filter(profile => profile.capabilities.includes("request-local-routing")).map(profile => profile.version)).toEqual([QUALIFIED_OPENCODE_HOST])
  expect(HOST_PROFILES.find(profile => profile.version === "2.6.1")?.capabilities).toEqual([])
  expect(HOST_PROFILES.flatMap(profile => profile.capabilities).filter(capability => (capability as string).startsWith("dashboard-"))).toEqual([])
  const pkg = await Bun.file(new URL("../package.json", import.meta.url)).json()
  expect(pkg.dependencies["@opencode/plugin"]).toBe("2.4.2")
})

function attempt(version: unknown) {
  const ctx = { app: { version } } as any
  const tc = { sessionID: "s", agent: "a", messageID: "m", id: "c", signal: new AbortController().signal }
  const deployment = { project_id: "p", workspace_id: null, directory: "/x", state_path: "/x/s" } as any
  return () => nativeLedgerReadAuthority(ctx, tc, {} as any, deployment, { instance: "i" } as any,
    {} as NativeLedgerReadOwner, new AbortController().signal)
}

test("native ledger read refuses every unqualified host version before composition", () => {
  // 2.6.1 has a profile that lists no capability; the native ledger read is not among its capabilities.
  for (const version of ["2.4.2", "2.5.0", "2.5.1-dev", "2.5.2", "2.6.0", "2.6.1", "2.6.2", "2.7.0", "", undefined])
    expect(attempt(version)).toThrow(SemanticReaderUnavailable)
  expect(attempt(QUALIFIED_OPENCODE_HOST)()).toHaveProperty("authority")
})

test("controlled source is bound to actual invocation and admitted before acquisition", async () => {
  const dir=mkdtempSync(join(tmpdir(),"loom-controlled-adapter-"))
  const db=new Database(join(dir,"state.sqlite")),store=new Store(db),controller=new AbortController()
  try {
    const directory=process.cwd(),state=store.captureScope()
    if(typeof state!=="string")throw new Error("expected file-backed store")
    const calls:string[]=[],keys=[{record:{kind:"ledger" as const,store_id:store.reviews.storeID,session_id:"author",record_id:"r"},revision:"rev",slot:0}]
    let generation=1
    const ctx={app:{version:QUALIFIED_OPENCODE_HOST},location:{project:{id:"p"},directory,workspaceID:null},
      permission:{assert:async()=>{calls.push("native")}}} as any
    const tc={sessionID:"s",agent:"a",messageID:"m",id:"c",signal:controller.signal}
    const deployment={project_id:"p",workspace_id:null,directory,state_path:state}
    const fixture=new ControlledTaskFixture(keys[0]!,{...keys[0]!,slot:0})
    fixture.designate("rollback",{invocation:{sessionID:tc.sessionID,agent:tc.agent,messageID:tc.messageID,callID:tc.id},
      location:deployment,codemode:false,purpose:"record-reference",signal:controller.signal},store.reviews.storeID)
    const owner={limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
      assertInvocation(){},assertAudience(){calls.push("audience")},assertBasis(){},
      controlledTask:{eligible(actual:any,id:string){expect(actual.invocation.callID).toBe("c");expect(id).toBe(store.reviews.storeID);return true},
        async readDesignated(actual:any,id:string,actualKeys:any,bound:any){calls.push("read");expect(actual.purpose).toBe("record-reference")
          expect(id).toBe(store.reviews.storeID);expect(actualKeys).toEqual(keys);expect(bound.maxBytes).toBeGreaterThan(0)
          const portion=fixture.readDesignated("rollback",actual,id)
          return {value:portion?[{...portion,current:()=>generation===1&&portion.current()}]:[],bytes:1}}}} as unknown as NativeLedgerReadOwner
    const native=nativeLedgerReadAuthority(ctx,tc,store,deployment,
      {instance:"i"} as any,owner,controller.signal,"record-reference",controller.signal)
    const result=await native.authority.controlledTask!.read(keys,new SemanticReadBudget(native.signal,owner.limits))
    expect(result?.[0]?.current()).toBe(true)
    generation++
    expect(result?.[0]?.current()).toBe(false)
    expect(calls).toEqual(["audience","native","read"])
    const rawOnly={...owner,controlledTask:{eligible(){return true},async read(){throw new Error("raw read must not run")}}} as unknown as NativeLedgerReadOwner
    const rawNative=nativeLedgerReadAuthority(ctx,tc,store,deployment,
      {instance:"i"} as any,rawOnly,controller.signal,"record-reference",controller.signal)
    expect(rawNative.authority.controlledTask).toBeUndefined()
    const other=nativeLedgerReadAuthority(ctx,{...tc,sessionID:"other"},store,deployment,
      {instance:"i"} as any,owner,controller.signal,"record-reference",controller.signal)
    expect(await other.authority.controlledTask!.read(keys,new SemanticReadBudget(other.signal,owner.limits))).toEqual([])
    fixture.withdraw("rollback")
    expect(await native.authority.controlledTask!.read(keys,new SemanticReadBudget(native.signal,owner.limits))).toEqual([])
    owner.assertAudience=()=>{throw new SemanticReaderUnavailable()}
    const optionalBudget=new SemanticReadBudget(native.signal,owner.limits)
    expect(await native.authority.controlledTask!.read(keys,optionalBudget)).toBeUndefined()
    optionalBudget.check()
    owner.assertAudience=()=>{}
    for(const tag of ["Permission.BlockedError","Permission.CorrectedError"]){
      const refusal={_tag:"Tool.Error",error:{_tag:tag}}
      calls.length=0
      ctx.permission.assert=async()=>{calls.push("native");throw refusal}
      const refusedBudget=new SemanticReadBudget(native.signal,owner.limits)
      expect(await native.authority.controlledTask!.read(keys,refusedBudget)).toBeUndefined()
      refusedBudget.check()
      expect(calls).toEqual(["native"])
      expect(refusedBudget.futureWork([]).decisions).toEqual([[native.authority.controlledTask!.resource]])
    }
    const unknown={_tag:"Tool.Error",error:{_tag:"Permission.OtherError"}}
    ctx.permission.assert=async()=>{throw unknown}
    const failedBudget=new SemanticReadBudget(native.signal,owner.limits)
    await expect(native.authority.controlledTask!.read(keys,failedBudget)).rejects.toBe(unknown)
    expect(()=>failedBudget.check()).toThrow(SemanticReaderUnavailable)
    const cancelled=new Error("cancelled")
    ctx.permission.assert=async()=>{controller.abort(cancelled);throw {_tag:"Tool.Error",error:{_tag:"Permission.BlockedError"}}}
    await expect(native.authority.controlledTask!.read(keys,new SemanticReadBudget(native.signal,owner.limits))).rejects.toBe(cancelled)
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})

test("native controlled source is checked after paused final for release and append",async()=>{
  for(const append of [false,true])for(const changed of [false,true])for(const mode of ["valid","malformed","stale","absent"] as const){
    const dir=mkdtempSync(join(tmpdir(),"loom-controlled-domain-"))
    const db=new Database(join(dir,"state.sqlite")),store=new Store(db),controller=new AbortController()
    try{
      store.record({session_id:"s",agent:"author"},undefined,{kind:"result",statement:"request"})
      const directory=process.cwd(),state=store.captureScope()
      if(typeof state!=="string")throw new Error("expected file-backed store")
      let source:ControlledTaskFixture|undefined,unrelated:ControlledTaskFixture|undefined,entered!:()=>void,resume!:()=>void
      const paused=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>resume=r)
      const calls:string[][]=[]
      const ctx={app:{version:QUALIFIED_OPENCODE_HOST},location:{project:{id:"p"},directory,workspaceID:null},
        session:{get:async({sessionID}:any)=>({id:sessionID,projectID:"p",location:{directory,workspaceID:null}})},
        permission:{assert:async(req:any)=>{calls.push(req.resources);if(req.metadata.view_sha256){entered();await gate}}}} as any
      const owner={limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
        assertInvocation(){},assertInventory(){},assertAudience(){},assertSession(){},assertBasis(){},
        controlledTask:{eligible(){return true},async readDesignated(actual:any,id:string,keys:any[]){
          source??=new ControlledTaskFixture(keys[0],{...keys[0],slot:0})
          unrelated??=new ControlledTaskFixture({...keys[0],revision:"unknown-revision"},{...keys[0],slot:0})
          for(const portion of ["rollback","inventory"] as const)source.designate(portion,actual,id)
          const value=(["rollback","inventory"] as const).flatMap(portion=>source!.readDesignated(portion,actual,id)??[])
          if(mode==="malformed")value[0]!.publicEvents.pop()
          if(mode==="stale")value[0]={...value[0]!,current:()=>false}
          if(mode==="absent")value.shift()
          return {value,bytes:4096}
        }}} as unknown as NativeLedgerReadOwner
      const tc={sessionID:"s",agent:"a",messageID:"m",id:"c",signal:controller.signal}
      const native=nativeLedgerReadAuthority(ctx,tc,store,{project_id:"p",workspace_id:null,directory,state_path:state},
        {instance:"i"} as any,owner,controller.signal)
      const read=await prepareCurrentLedgerRead(store,native.authority,native.signal,"current-location",0)
      const surviving=mode==="valid"?["rollback","inventory"] as const:["inventory"] as const
      expect([...read.controlledByPlan.values()].flat().map(result=>[result.portion,result.state])).toEqual(
        mode==="valid"?[["rollback","resolved"],["inventory","outstanding"]]:[["inventory","outstanding"]])
      const expectedBasis=controlledBasisDigest(surviving.map(portion=>source!.read(portion).history),[])
      if(!expectedBasis)throw new Error("expected controlled basis")
      expect([...read.controlledBasisByPlan.values()][0]).toBe(expectedBasis)
      expect([...read.controlledOriginalsByPlan.values()][0]).toEqual(surviving.map(portion=>source!.read(portion).publicEvents))
      const controlled="loom:evidence:external:controlled-task:read:recipient:s"
      let wrote=false
      const run=read.release("{}",0,append?{authorize:async()=>{},append:verify=>{
        verify();store.record({session_id:"s",agent:"author"},undefined,{kind:"result",statement:"appended"});wrote=true
      }}:undefined)
      await paused
      unrelated!.withdraw("rollback")
      if(changed)source!.withdraw(mode==="valid"?"rollback":"inventory")
      resume()
      if(changed)await expect(run).rejects.toBeInstanceOf(SemanticReadInvalidated)
      else expect(await run).toBe("{}")
      expect(wrote).toBe(append&&!changed)
      expect(calls.at(-1)).toContain(controlled)
    }finally{db.close();rmSync(dir,{recursive:true,force:true})}
  }
})
