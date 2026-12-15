import { expect, test } from "bun:test"
import { SemanticAcknowledgements, executeSemanticRecord } from "../src/semantic-ack.js"
import { canonical } from "../src/model.js"
import { SemanticReadInvalidated, type LocalResolvedLedgerPin } from "../src/semantic-reader.js"
import { preparePageRecording, executeLocalReadSelection, localReadScope } from "../src/semantic-domain.js"
import { fixture as producerFixture, count, pinOf } from "./t03-preparation/fixture.js"
import { ControlledTaskFixture } from "./t05-host/controlled-task.js"
import type { NativeReadInvocation } from "../src/semantic-native-read.js"

const limits = { maxResources: 902, maxResourceBytes: 1048576, maxResponseBytes: 32768, maxResponseLines: 1000 }
const signal = () => new AbortController().signal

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
