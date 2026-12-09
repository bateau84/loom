import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { canonical, type LedgerRecord } from "../../src/model.js"
import { Store, type SQL } from "../../src/store.js"
import { SemanticReaderUnavailable, type LocalResolvedLedgerPin } from "../../src/semantic-reader.js"
import { actor, signal, pinOf, dependency, count, raw, unavailable, fixture } from "./fixture.js"
import { registeredProducerJourney } from "./registered-journey.js"
import { registeredLoom } from "../helpers/registered-loom.js"
import { createLoomCore } from "../../src/plugin.js"
import { decodeSemanticHistoryEnvelope } from "../../src/semantic-history-wire.js"
import type { PageWriteBasis } from "../../src/semantic-record.js"
import type { LocalClaimKey } from "../../src/semantic-meaning.js"
import { SemanticAcknowledgements } from "../../src/semantic-ack.js"


const request=(p:LocalResolvedLedgerPin)=>({kind:"concern",statement:"Synthetic dependent concern",
  semantic:{version:1,dependencies:[dependency(p)]}})

test("T03 controlled ordinary append persists resolved pins atomically and reads exact original after restart",async()=>{
  const f=fixture()
  try {
    const before=raw(f.db,f.original.id)
    const pin=await f.store.recordAdmittedLocalBase(actor,undefined,request(f.sourcePin),f.authority,signal())
    expect(count(f.db)).toBe(2)
    expect(raw(f.db,f.original.id)).toBe(before)
    const bytes=raw(f.db,pin.key.record_id), record=JSON.parse(bytes) as LedgerRecord
    expect(canonical(record)).toBe(bytes)
    expect(pin).toEqual(pinOf(f.store,record))
    expect(record.data).toEqual({
      statement:"Synthetic dependent concern",evidence_ids:[],artifact_refs:[],
      verification:"agent-reported; not independently validated by Loom",
      semantic_v1:{version:1,additional:[],statement:{
        scope:{subjects:[],conditions:null,proposition:null},evidence:[],relations:[],limitations:[],open_questions:[],
        next_discriminating_check:null,checks:[],authority:null,applicability:[],
        dependencies:{qualification:"identified",required:[{kind:"source",pin:f.sourcePin}]}
      }}
    })
    expect(f.db.query("SELECT id FROM ledger_semantic_classification").all()).toEqual([{id:record.id}])
    expect(()=>f.store.records({session_id:actor.session_id,record_id:record.id})).toThrow(SemanticReaderUnavailable)
    f.expected.set(record.id,{pin,required:[f.sourcePin]})
    f.closeConnection()
    const restartedDB=new Database(f.path)
    try {
      const restarted=new Store(restartedDB)
      expect(restarted.reviews.storeID).toBe(f.store.reviews.storeID)
      const content=JSON.parse(await restarted.readAdmittedLocalBase(pin,f.authority,signal()))
      expect(content.claim).toEqual({record:pin.key,revision:pin.revision,slot:0})
      expect(content.statement).toBe("Synthetic dependent concern")
      expect(content.actor).toEqual(actor)
      // Turning off the controlled writer cannot strip or downgrade retained state.
      f.control.route=false
      await expect(restarted.recordAdmittedLocalBase(actor,undefined,request(f.sourcePin),f.authority,signal())).rejects.toThrow()
      expect(restartedDB.query("PRAGMA user_version").get()).toEqual({user_version:3})
      expect(raw(restartedDB,record.id)).toBe(bytes)
      expect(()=>new Store(restartedDB,"",true)).toThrow(SemanticReaderUnavailable)
    } finally { restartedDB.close(true) }
  } finally {f.close()}
})

test("T03 invalid author input, owner refusal and cancellation never produce a stripped append",async()=>{
  const f=fixture()
  try {
    const original=request(f.sourcePin)
    const bad=[
      {...original,semantic:{version:2}},
      {...original,semantic:{version:1,verified:true}},
      {...original,semantic:{version:1,dependencies:[{...dependency(f.sourcePin),resolution:{kind:"owner-key"}}]}},
      {...original,semantic:{version:1,dependencies:[dependency({...f.sourcePin,revision:"0".repeat(64)})]}},
      {...original,semantic:{version:1,dependencies:[dependency(f.sourcePin),dependency(f.sourcePin)]}},
      {...original,semantic:{version:1,dependencies:undefined}},
      {...original,semantic:{version:1,dependencies:[{kind:"source",ref:{kind:"locator",locator:"synthetic"}}]}},
      {...original,actor:{session_id:"forged"}},
    ]
    for(const input of bad){
      await expect(f.store.recordAdmittedLocalBase(actor,undefined,input,f.authority,signal())).rejects.toThrow()
      expect(count(f.db)).toBe(1)
    }
    f.control.write=false
    await expect(f.store.recordAdmittedLocalBase(actor,undefined,original,f.authority,signal())).rejects.toThrow()
    f.control.write=true
    const cancelled=new AbortController()
    f.control.beforeCommit=()=>cancelled.abort()
    await expect(f.store.recordAdmittedLocalBase(actor,undefined,original,f.authority,cancelled.signal)).rejects.toThrow()
    expect(count(f.db)).toBe(1)
    expect(f.db.query("SELECT id FROM ledger_semantic_classification").all()).toEqual([])
    expect(()=>f.store.record(actor,undefined,original as Parameters<Store["record"]>[2])).toThrow(SemanticReaderUnavailable)
  } finally {f.close()}
})

test("T03 exact dependencies are rechecked after asynchronous owner resolution and before append",async()=>{
  const f=fixture()
  try {
    f.control.beforeCommit=()=>{
      const changed={...f.original,data:{...f.original.data,statement:"Changed original"}}
      f.db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical(changed),f.original.id)
    }
    await expect(f.store.recordAdmittedLocalBase(actor,undefined,request(f.sourcePin),f.authority,signal())).rejects.toThrow()
    expect(count(f.db)).toBe(1)
    expect(f.db.query("SELECT id FROM ledger_semantic_classification").all()).toEqual([])
  } finally {f.close()}
})

test("T03 version-2 store refuses controlled writer before any source metadata or write admission",async()=>{
  const db=new Database(":memory:")
  try {
    const store=new Store(db)
    const p=pinOf(store,store.record(actor,undefined,{kind:"result",statement:"Legacy"}))
    const forbidden=()=>{throw new Error("unexpected owner source/write access")}
    await expect(store.recordAdmittedLocalBase(actor,undefined,request(p),{
      assertRoute(){},assertStorage:forbidden,assertMetadata:forbidden,assertMaterial:forbidden,
      assertFinal:forbidden,assertWrite:forbidden
    },signal())).rejects.toThrow(SemanticReaderUnavailable)
    expect(count(db)).toBe(1)
    expect(db.query("PRAGMA user_version").get()).toEqual({user_version:2})
  } finally {db.close(true)}
})

test("T03 transitive material remains durably pinned and public local pin input resolves privately",async()=>{
  const f=fixture()
  try {
    const first=await f.store.recordAdmittedLocalBase(actor,undefined,request(f.sourcePin),f.authority,signal())
    f.expected.set(first.key.record_id,{pin:first,required:[f.sourcePin]})
    f.control.required=[first,f.sourcePin]
    const second=await f.store.recordAdmittedLocalBase(actor,undefined,{
      kind:"concern",statement:"Synthetic dependent concern",semantic:{version:1,dependencies:[{kind:"source",ref:{kind:"known",ref:{
        kind:"pin",pin:{key:first.key,revision:first.revision,representation:first.representation}
      }}}]}
    },f.authority,signal())
    const stored=JSON.parse(raw(f.db,second.key.record_id))
    expect(stored.data.semantic_v1.statement.dependencies.required).toEqual(
      [first,f.sourcePin].map(pin=>({kind:"source",pin})))
    expect(count(f.db)).toBe(3)
    f.expected.set(second.key.record_id,{pin:second,required:[first,f.sourcePin]})
    expect(JSON.parse(await f.store.readAdmittedLocalBase(second,f.authority,signal())).claim.revision).toBe(second.revision)
  } finally {f.close()}
})

test("T03 plan changed after the owner admitted the write cannot silently change its fingerprint",async()=>{
  const f=fixture()
  try {
    const action=f.store.create("Synthetic action","Initial scope",actor)
    f.store.savePlan(action.id,0,[{id:"task",kind:"task",title:"Original task"}],actor)
    const focus={action_id:action.id,node_id:"task"}
    f.control.beforeCommit=()=>{f.store.savePlan(action.id,1,[{id:"task",kind:"task",title:"Different task"}],actor)}
    await expect(f.store.recordAdmittedLocalBase(actor,focus,request(f.sourcePin),f.authority,signal())).rejects.toThrow(SemanticReaderUnavailable)
    expect(count(f.db)).toBe(1)
    expect(f.db.query("SELECT id FROM ledger_semantic_classification").all()).toEqual([])
  } finally {f.close()}
})

for(const phase of ["before-commit","after-commit"] as const)
test("T03 cancellation "+phase+" distinguishes rollback from durable append with withheld receipt",async()=>{
  const f=fixture(), controller=new AbortController()
  let armed=false
  const db=new Database(f.path)
  const sql:SQL={
    exec(text){
      const result=db.exec(text)
      if(armed&&phase==="after-commit"&&text==="COMMIT")controller.abort()
      return result
    },
    prepare(text){
      const statement=db.prepare(text)
      return {
        get:(...args)=>statement.get(...args),all:(...args)=>statement.all(...args),
        run:(...args)=>{
          const result=statement.run(...args)
          if(armed&&phase==="before-commit"&&text.startsWith("INSERT INTO ledger("))controller.abort()
          return result
        }
      }
    }
  }
  try {
    const store=new Store(sql);armed=true
    await expect(store.recordAdmittedLocalBase(actor,undefined,request(f.sourcePin),f.authority,controller.signal)).rejects.toThrow()
    expect(controller.signal.aborted).toBe(true)
    const committed=phase==="after-commit"
    expect(count(f.db)).toBe(committed?2:1)
    const classified=f.db.query("SELECT id FROM ledger_semantic_classification").all() as {id:string}[]
    expect(classified.length).toBe(committed?1:0)
    if(committed){
      const record=JSON.parse(raw(f.db,classified[0]!.id)) as LedgerRecord
      expect(record.data.statement).toBe("Synthetic dependent concern")
      const pin=pinOf(store,record)
      f.expected.set(record.id,{pin,required:[f.sourcePin]})
      expect(JSON.parse(await store.readAdmittedLocalBase(pin,f.authority,signal())).claim.revision).toBe(pin.revision)
    }
  } finally {db.close(true);f.close()}
})

test("T03 reader projection byte limit also bounds the writer before commit",async()=>{
  const f=fixture()
  try {
    f.control.statement="界".repeat(15000)
    await expect(f.store.recordAdmittedLocalBase(actor,undefined,{
      ...request(f.sourcePin),statement:f.control.statement
    },f.authority,signal())).rejects.toThrow(SemanticReaderUnavailable)
    expect(count(f.db)).toBe(1)
    expect(f.db.query("SELECT id FROM ledger_semantic_classification").all()).toEqual([])
  } finally {f.close()}
})


test("T03 sparse authored meaning and additional claims are retained together and remain admitted as one unit",async()=>{
  const f=fixture()
  try {
    const input={...request(f.sourcePin),semantic:{
      ...request(f.sourcePin).semantic,conditions:"Isolated experiment",limitations:["No production inference"],
      evidence:[{ref:dependency(f.sourcePin).ref,role:"citation"}],
      checks:[{proposition:"Experiment conclusion",subject:{kind:"described",description:"Synthetic fixture"},result:"observed"}],
      authority:{standing:"governing"},applicability:[{subject:{kind:"described",description:"Fixture"},standing:"unknown"}],
      additional:[{statement:"Separate observation",relations:[{kind:"supports",target:{kind:"local-claim",slot:0},scope:"Fixture only"}]}]
    }}
    const pin=await f.store.recordAdmittedLocalBase(actor,undefined,input,f.authority,signal())
    const record=JSON.parse(raw(f.db,pin.key.record_id))
    const v=record.data.semantic_v1
    expect(v.version).toBe(1);expect(v.statement.scope.conditions).toBe("Isolated experiment")
    expect(v.statement.limitations).toEqual(["No production inference"])
    expect(v.statement.evidence[0]).toEqual({ref:{state:"established",pin:f.sourcePin,basis:[f.sourcePin]},
      role:"citation",stage:"cited",strength:"reported",actor,scope:"Synthetic dependent concern",basis:[]})
    expect(v.statement.checks[0].strength).toBe("reported")
    expect(v.statement.authority.qualification).toBe("attributed")
    expect(v.statement.applicability[0].qualification).toBe("attributed")
    expect(v.additional[0].statement).toBe("Separate observation")
    expect(v.additional[0].meaning.relations[0].target).toEqual({kind:"local-claim",slot:0})
    f.expected.set(record.id,{pin,required:[f.sourcePin]})
    expect(JSON.parse(await f.store.readAdmittedLocalBase(pin,f.authority,signal())).claim.revision).toBe(pin.revision)
    const denied={...f.authority,assertMetadata(p:LocalResolvedLedgerPin){if(p.key.record_id===f.sourcePin.key.record_id)unavailable();f.authority.assertMetadata(p)}}
    await expect(f.store.readAdmittedLocalBase(pin,denied,signal())).rejects.toThrow(SemanticReaderUnavailable)
  } finally {f.close()}
})

test("T03 sparse author rejects self relations, invalid slot, forged verification and unknown nested fields",async()=>{
  const f=fixture()
  try {
    const input=request(f.sourcePin)
    for(const semantic of [
      {...input.semantic,relations:[{kind:"supports",target:{kind:"local-claim",slot:0},scope:"Self"}]},
      {...input.semantic,additional:[{statement:"Second",dependencies:[{kind:"local-claim",slot:2}]}]},
      {...input.semantic,evidence:[{ref:dependency(f.sourcePin).ref,role:"citation",stage:"verification-established"}]},
      {...input.semantic,checks:[{proposition:"p",subject:{kind:"described",description:"s"},result:"pass",strength:"owner-established"}]},
      {...input.semantic,additional:[{statement:"Second",unknown_field:true}]}
    ]){
      await expect(f.store.recordAdmittedLocalBase(actor,undefined,{...input,semantic},f.authority,signal())).rejects.toThrow()
      expect(count(f.db)).toBe(1)
    }
  } finally {f.close()}
})

test("T03 registered ordinary concern to correction uses distinct recipient-bound returned claim reference",async()=>{
  await registeredProducerJourney()
},15000)

test("T03 enriched assessment retains ordinary observation evidence, verdict and authorized artifact reference",async()=>{
  const f=fixture()
  try{
    const observation=f.store.observe(actor,undefined,{text:"Synthetic observed original"})
    const pin=pinOf(f.store,observation)
    f.expected.set(observation.id,{pin,required:[]})
    f.control.required=[pin]
    const artifact="fixture://declared-artifact"
    const authority={...f.authority,
      assertObservation(a:typeof actor,focus:unknown,id:string){
        if(canonical(a)!==canonical(actor)||focus!==undefined||id!==observation.id)unavailable()
      },
      assertArtifactReference(locator:string){if(locator!==artifact)unavailable()}
    }
    const input={kind:"assessment",statement:f.control.statement,verdict:"pass",
      evidence_ids:[observation.id],artifact_refs:[artifact],semantic:{version:1}}
    const before=count(f.db)
    await expect(f.store.recordAdmittedLocalBase(actor,undefined,input,f.authority,signal())).rejects.toThrow()
    await expect(f.store.recordAdmittedLocalBase(actor,undefined,{...input,evidence_ids:[f.sourcePin.key.record_id]},
      {...authority,assertObservation(){}},signal())).rejects.toThrow()
    await expect(f.store.recordAdmittedLocalBase(actor,undefined,{...input,artifact_refs:["unknown"]},authority,signal())).rejects.toThrow()
    expect(count(f.db)).toBe(before)
    const retained=await f.store.recordAdmittedLocalBase(actor,undefined,input,authority,signal())
    const record=JSON.parse(raw(f.db,retained.key.record_id))
    expect(record.kind).toBe("assessment");expect(record.data.verdict).toBe("pass")
    expect(record.data.evidence_ids).toEqual([observation.id])
    expect(record.data.artifact_refs).toEqual([artifact])
    expect(record.data.semantic_v1.statement.dependencies.required).toEqual([{kind:"source",pin}])
    f.expected.set(record.id,{pin:retained,required:[pin]})
    expect(JSON.parse(await f.store.readAdmittedLocalBase(retained,authority,signal())).claim.revision).toBe(retained.revision)
    await expect(f.store.readAdmittedLocalBase(retained,{...authority,
      assertMetadata(p:LocalResolvedLedgerPin){if(p.key.record_id===observation.id)unavailable();authority.assertMetadata(p)}
    },signal())).rejects.toThrow()
    expect(raw(f.db,observation.id)).toBe(canonical(observation))
    expect(count(f.db)).toBe(before+1)
  }finally{f.close()}
})


test("T03.2 M01 complete registered acknowledgement respects UTF-8, escaping and qualified delivery bounds before append",async()=>{
  const f=fixture(true)
  let host:Awaited<ReturnType<typeof registeredLoom>>|undefined
  let limits:{maxBytes:number;maxLines:number}|null={maxBytes:32768,maxLines:1000}
  let writes=0,releases=0
  let changeBeforeCommit=false,changeAtRelease=false
  const owner={
    assertDeployment(location:{state_path:string}){if(location.state_path!==f.path)unavailable()},
    forInvocation(){
      return {...f.authority,
        get acknowledgementLimits(){return limits},
        assertWrite(proposal:string,material:readonly LocalResolvedLedgerPin[]){
          writes++;f.authority.assertWrite(proposal,material)
          if(changeBeforeCommit)limits={maxBytes:4096,maxLines:1000}
        },
        assertAcknowledgement(material:readonly LocalResolvedLedgerPin[],sha:string){
          releases++;expect(material.length).toBeGreaterThan(0);expect(sha).toMatch(/^[a-f0-9]{64}$/)
          if(changeAtRelease)limits={maxBytes:4096,maxLines:1000}
        }
      }
    }
  }
  try{
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,core:createLoomCore(owner)})
    f.control.required=[]
    const add=async(semantic:unknown)=>host!.tools.get("record").execute({
      operation:"add",kind:"concern",statement:f.control.statement,semantic
    },{sessionID:actor.session_id,agent:actor.agent,messageID:"message",id:"tool-call",signal:signal()})
    // Fit within the 32 KiB limit including the entire envelope, not just the conditions.
    const first=await add({version:1,conditions:"x".repeat(26000)})
    expect(Buffer.byteLength(first.content,"utf8")).toBeLessThanOrEqual(32768)
    const acknowledged=JSON.parse(first.content).result
    expect(acknowledged.claims[0].scope.conditions.length).toBe(26000)
    expect(acknowledged.navigation).toHaveLength(2)
    const offer=acknowledged.record_references.find((r:any)=>r.target.kind==="claim").reference
    const previous=JSON.parse(raw(f.db,acknowledged.record.key.record_id)) as LedgerRecord
    const pin=pinOf(f.store,previous)
    f.expected.set(previous.id,{pin,required:[]})
    const before=count(f.db), beforeWrites=writes,beforeReleases=releases
    for(const [conditions,delivery] of [
      ["x".repeat(60000),{maxBytes:262144,maxLines:2000}],
      ["界".repeat(11000),{maxBytes:32768,maxLines:1000}],
      ["\u0001".repeat(6000),{maxBytes:32768,maxLines:1000}],
      ["x".repeat(8000),{maxBytes:4096,maxLines:1000}],
      ["small",null],
      ["small",{maxBytes:32768,maxLines:0}]
    ] as const){
      limits=delivery
      await expect(add({version:1,conditions})).rejects.toThrow()
      expect(count(f.db)).toBe(before)
      expect(writes).toBe(beforeWrites)
      expect(releases).toBe(beforeReleases)
    }
    limits={maxBytes:32768,maxLines:1000}
    changeBeforeCommit=true
    await expect(add({version:1,conditions:"x".repeat(8000)})).rejects.toThrow()
    expect(count(f.db)).toBe(before)
    expect(writes).toBe(beforeWrites+1)
    expect(releases).toBe(beforeReleases)
    changeBeforeCommit=false
    // A change at final release is genuinely after the durable append.
    limits={maxBytes:32768,maxLines:1000}
    changeAtRelease=true
    await expect(add({version:1,conditions:"x".repeat(8000)})).rejects.toThrow()
    expect(count(f.db)).toBe(before+1)
    expect(writes).toBe(beforeWrites+2)
    expect(releases).toBe(beforeReleases+1)
    changeAtRelease=false
    // Failed predictable preflight did not consume or publish acknowledgement
    // capacity: the previous exact recipient-bound offer remains usable.
    limits={maxBytes:32768,maxLines:1}
    f.control.required=[pin]
    const corrected=await add({version:1,relations:[{kind:"addresses",target:offer,scope:"Synthetic correction"}]})
    expect(corrected.content.split("\n")).toHaveLength(1)
    expect(Buffer.byteLength(corrected.content,"utf8")).toBeLessThanOrEqual(32768)
    expect(count(f.db)).toBe(before+2)
    expect(raw(f.db,previous.id)).toBe(canonical(previous))
  }finally{await host?.close();f.close()}
},15000)

test("T03.2 M02 registered reference to ordinary legacy assessment and QA retains observation closure and existing originals",async()=>{
  const f=fixture(true)
  let host:Awaited<ReturnType<typeof registeredLoom>>|undefined
  let observationDenied=false,artifactDenied=false
  const obs=f.store.observe(actor,undefined,{text:"Synthetic legacy evidence"})
  const obsPin=pinOf(f.store,obs), artifact="fixture://legacy-artifact"
  const assessment=f.store.record(actor,undefined,{kind:"assessment",statement:"Legacy assessment",verdict:"pass",
    evidence_ids:[obs.id],artifact_refs:[artifact]})
  const qa=f.store.record(actor,undefined,{kind:"qa",statement:"Legacy QA",verdict:"inconclusive",artifact_refs:[artifact]})
  const claim=f.store.record(actor,undefined,{kind:"claim",statement:"Legacy claim",evidence_ids:[obs.id]})
  const assessmentPin=pinOf(f.store,assessment),qaPin=pinOf(f.store,qa),claimPin=pinOf(f.store,claim)
  for(const [pin,required] of [[obsPin,[]],[assessmentPin,[obsPin]],[qaPin,[]],[claimPin,[obsPin]]] as const)
    f.expected.set(pin.key.record_id,{pin,required:[...required]})
  const authority={...f.authority,
    assertObservation(a:typeof actor,focus:unknown,id:string){
      if(observationDenied||canonical(a)!==canonical(actor)||focus!==undefined||id!==obs.id)unavailable()
    },
    assertArtifactReference(locator:string){if(artifactDenied||locator!==artifact)unavailable()},
    assertMetadata(p:LocalResolvedLedgerPin){
      if(observationDenied&&p.key.record_id===obs.id)unavailable()
      f.authority.assertMetadata(p)
    },
    acknowledgementLimits:{maxBytes:32768,maxLines:1000},
    assertAcknowledgement(){}
  }
  const owner={
    assertDeployment(location:{state_path:string}){if(location.state_path!==f.path)unavailable()},
    forInvocation(){return authority}
  }
  try{
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,core:createLoomCore(owner)})
    const add=(p:LocalResolvedLedgerPin)=>host!.invoke("record",{operation:"add",...request(p)},actor.session_id,actor.agent)
    const originals=[obs,assessment,qa,claim].map(record=>[record.id,raw(f.db,record.id)] as const)
    const before=count(f.db)
    f.control.required=[assessmentPin,obsPin]
    observationDenied=true
    await expect(add(assessmentPin)).rejects.toThrow()
    await expect(f.store.readAdmittedLocalBase(assessmentPin,authority,signal())).rejects.toThrow()
    expect(count(f.db)).toBe(before)
    observationDenied=false;artifactDenied=true
    await expect(add(assessmentPin)).rejects.toThrow()
    expect(count(f.db)).toBe(before)
    artifactDenied=false
    // Genuine original bytes, not an injected semantic descriptor, are the
    // root. Read and retain each independently admitted closure.
    for(const [pin,required] of [[assessmentPin,[obsPin]],[qaPin,[]],[claimPin,[obsPin]]] as const){
      f.control.required=[pin,...required]
      const reply=(await add(pin)).result
      const saved=JSON.parse(raw(f.db,reply.record.key.record_id)) as LedgerRecord
      const savedPin=pinOf(f.store,saved)
      expect(saved.data.semantic_v1).toBeDefined()
      expect((saved.data.semantic_v1 as any).statement.dependencies.required).toEqual(
        [pin,...required].map(pin=>({kind:"source",pin})))
      f.expected.set(saved.id,{pin:savedPin,required:[pin,...required]})
      expect(JSON.parse(await f.store.readAdmittedLocalBase(savedPin,authority,signal())).claim.revision).toBe(savedPin.revision)
    }
    expect(count(f.db)).toBe(before+3)
    for(const [id,bytes] of originals)expect(raw(f.db,id)).toBe(bytes)
    // Required legacy observation may disappear, change scope, or change
    // after the asynchronous owner grant. No dependent append is allowed.
    f.control.required=[assessmentPin,obsPin]
    const stable=count(f.db)
    f.db.query("UPDATE ledger SET session_id=?,data=? WHERE id=?").run("wrong-session",canonical({...obs,session_id:"wrong-session"}),obs.id)
    await expect(add(assessmentPin)).rejects.toThrow()
    expect(count(f.db)).toBe(stable)
    f.db.query("UPDATE ledger SET session_id=?,data=? WHERE id=?").run(obs.session_id,canonical(obs),obs.id)
    f.control.beforeCommit=()=>f.db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical({...obs,data:{text:"Changed legacy evidence"}}),obs.id)
    await expect(add(assessmentPin)).rejects.toThrow()
    expect(count(f.db)).toBe(stable)
    f.control.beforeCommit=undefined
    f.db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical(obs),obs.id)
    f.db.query("DELETE FROM ledger WHERE id=?").run(obs.id)
    await expect(add(assessmentPin)).rejects.toThrow()
    expect(count(f.db)).toBe(stable-1)
    // No overbroad refusal of an unrelated independently admitted legacy QA.
    f.control.required=[qaPin]
    expect((await add(qaPin)).result.format).toBe("loom-semantic-record/v1")
    expect(count(f.db)).toBe(stable)
    for(const [id,bytes] of originals.slice(1))expect(raw(f.db,id)).toBe(bytes)
  }finally{await host?.close();f.close()}
},15000)


// This is a multi-invocation integration journey, not a five-second product
// latency assertion. Accepted CI completed it in 3064.91 and 4973.05 ms;
// repeated default-deadline failures reached 5023.01 and 5283.88 ms.
// Bound the aggregate harness independently; per-invocation admission,
// response, elapsed-work limits and every existing assertion remain intact.
test("T05 controlled registered producer and natural-question consumer preserve the exact supporting original",async()=>{
  const f=fixture(true)
  const diagnosis={session_id:"t05-diagnosis",agent:"author"}
  const correction={session_id:"t05-correction",agent:"author"}
  const reader="t05-reader"
  const observation=f.store.observe(diagnosis,undefined,{text:"Watcher teardown trace: icon remains until the subscription closes."})
  const observed=pinOf(f.store,observation)
  f.expected.set(observation.id,{pin:observed,required:[]})
  f.closeConnection()
  let host:Awaited<ReturnType<typeof registeredLoom>>|undefined
  let db:Database|undefined
  const allowed=new Set([diagnosis.session_id,correction.session_id,reader,actor.session_id])
  let writeEnabled=true, revokeWriteAtFinal=false, revokedWrite=false
  let writeChecks=0,lastPage:PageWriteBasis|undefined,lastMaterial:readonly LocalResolvedLedgerPin[]=[]
  const ownerStages:string[]=[]
  const checkWrite=(invocation:{actor:{session_id:string;agent:string}},proposal:string,required:readonly LocalResolvedLedgerPin[])=>{
    writeChecks++;ownerStages.push("write")
    const parsed=JSON.parse(proposal)
    if(!writeEnabled||!allowed.has(invocation.actor.session_id)||canonical(parsed.actor)!==canonical(invocation.actor)||
      required.some(p=>canonical(f.expected.get(p.key.record_id)?.pin??null)!==canonical(p)))unavailable()
    lastMaterial=required
  }
  const author={assertDeployment(location:{state_path:string}){if(location.state_path!==f.path)unavailable()},
    forInvocation(invocation:{actor:{session_id:string;agent:string}}){
      return {...f.authority,
        acknowledgementLimits:{maxBytes:32768,maxLines:1000},
        assertRoute(){ownerStages.push("route");f.authority.assertRoute()},
        assertStorage(id:string,location:string){ownerStages.push("storage");f.authority.assertStorage(id,location)},
        assertMetadata(pin:LocalResolvedLedgerPin){ownerStages.push("metadata");f.authority.assertMetadata(pin)},
        assertMaterial(pin:LocalResolvedLedgerPin,required:readonly LocalResolvedLedgerPin[]){ownerStages.push("material");f.authority.assertMaterial(pin,required)},
        assertFinal(pins:readonly LocalResolvedLedgerPin[],hash:string){ownerStages.push("source-final");f.authority.assertFinal(pins,hash)},
        assertObservation(a:typeof actor,focus:unknown,id:string){
          ownerStages.push("observation")
          if(a.session_id!==diagnosis.session_id||a.agent!==diagnosis.agent||focus!==undefined||id!==observation.id)unavailable()
        },
        assertWrite(proposal:string,required:readonly LocalResolvedLedgerPin[]){checkWrite(invocation,proposal,required)},
        assertPageWrite(proposal:string,required:readonly LocalResolvedLedgerPin[],parent:PageWriteBasis){
          if(!parent.resources.length||parent.material.some(p=>p.key.kind!=="ledger"||canonical(f.expected.get(p.key.record_id)?.pin??null)!==canonical(p)))unavailable()
          lastPage=parent;checkWrite(invocation,proposal,required)
        },
        assertAcknowledgement(_material:readonly LocalResolvedLedgerPin[],hash:string){
          ownerStages.push("ack")
          if(!/^[a-f0-9]{64}$/.test(hash))unavailable()
        }}
    }}
  const readOwner={
    limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
    assertInvocation(actual:{invocation:{sessionID:string;agent:string}}){
      if(!allowed.has(actual.invocation.sessionID)||actual.invocation.agent!=="author")unavailable()
    },
    assertInventory(_actual:unknown,_scope:unknown,id:string){if(id!==observed.key.store_id)unavailable()},
    async assertAudience(actual:{purpose:string},request:{metadata:{purpose:string;view_sha256?:string}}){
      if(request.metadata.purpose!=="historical-engineering-evidence")unavailable()
      if(actual.purpose==="record-reference"&&request.metadata.view_sha256&&revokeWriteAtFinal){
        // Native parent policy and exact bytes remain unchanged. Only the
        // recording owner's retention authority changes during final admission.
        await Promise.resolve()
        writeEnabled=false;revokedWrite=true
      }
    },
    assertSession(_actual:unknown,id:string){if(!allowed.has(id))unavailable()},
    assertBasis(key:LocalResolvedLedgerPin["key"],required:readonly LocalResolvedLedgerPin[]){
      const expected=f.expected.get(key.record_id)
      if(!expected||canonical(expected.pin.key)!==canonical(key)||canonical(expected.required)!==canonical(required))unavailable()
    },
    assertObservation(a:typeof actor,focus:unknown,id:string){
      if(a.session_id!==diagnosis.session_id||a.agent!==diagnosis.agent||focus!==undefined||id!==observation.id)unavailable()
    }
  }
  try{
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.4.2",core:createLoomCore(author,readOwner)})
    db=new Database(f.path)
    const add=async(session:string,statement:string,semantic:unknown,required:LocalResolvedLedgerPin[],evidence_ids?:string[])=>{
      const result=(await host!.invoke("record",{operation:"add",kind:"concern",statement,semantic,...(evidence_ids?{evidence_ids}:{})},session,"author")).result
      const record=JSON.parse(raw(db!,result.record.key.record_id)) as LedgerRecord
      const pin=pinOf(f.store,record)
      f.expected.set(record.id,{pin,required})
      return {result,pin}
    }
    const a=await add(diagnosis.session_id,"Watcher teardown is a possible cause of icon loss.",{
      version:1,subjects:[{kind:"described",description:"installed watcher teardown and icon loss"}],
      limitations:["The isolated trace does not establish installed causation."],
      open_questions:["Does the installed subscription close before icon loss?"],
      next_discriminating_check:"Check the installed subscription lifecycle."
    },[observed],[observation.id])
    const b=await add(correction.session_id,"The isolated reproduction challenges the installed causal hypothesis.",{
      version:1,relations:[{kind:"challenges",target:{kind:"claim",claim:a.result.claims[0].id},
        scope:"Isolated reproduction only"}],
      limitations:["The installed cause is unresolved."]
    },[a.pin,observed])
    const question="What do we know about watcher teardown and icon loss?"
    const foundation=(await host.invoke("history",{operation:"discover",question},reader,"author")).result
    expect(foundation.kind).toBe("foundation")
    expect(foundation.status).toBe("available")
    const view=foundation.view
    expect(view.question).toBe(question)
    expect(view.propositions.some((p:any)=>p.text.includes("Watcher teardown"))).toBe(true)
    expect(view.propositions.some((p:any)=>p.text.includes("challenges"))).toBe(true)
    expect(view.propositions.some((p:any)=>p.next_discriminating_check==="Check the installed subscription lifecycle.")).toBe(true)
    expect(view.propositions.find((p:any)=>p.text.includes("Watcher teardown")).positions.some((p:any)=>p.stance==="challenged"&&p.scope==="Isolated reproduction only")).toBe(true)
    expect(JSON.stringify(view)).not.toContain("Synthetic original")
    const inspect=view.navigation.find((action:any)=>action.purpose==="inspect"&&action.target.key.record_id===observation.id)
    expect(inspect).toBeDefined()
    const original=(await host.invoke("history",inspect.input,reader,"author")).result
    expect(original.kind).toBe("original")
    expect(original.status).toBe("available")
    expect(original.representation.pin.revision).toBe(observed.revision)
    expect(original.fragment.complete).toBe(true)
    expect(JSON.parse(original.fragment.content_json)).toEqual({encoding:"utf8",value:canonical(observation)})
    expect(JSON.stringify(view)).not.toContain('"resolution"')
    const before=host.permissionRequests.length
    const foreign=(await host.invoke("history",inspect.input,diagnosis.session_id,"author")).result
    expect(foreign.status).toBe("invalidated")
    expect(host.permissionRequests.length).toBe(before)
    // An independently known exact original is a separate request and does not
    // have to borrow this page's authority.
    const pageRef=view.record_references.find((r:any)=>r.target.kind==="source"&&r.target.pin.key.record_id===observation.id).reference
    const cited=await add(reader,"Cite a supporting observation from this page",{version:1,evidence:[{ref:pageRef,role:"citation"}]},[observed])
    expect(cited.result.format).toBe("loom-semantic-record/v1")
    const known=(await host.invoke("history",{operation:"inspect",ref:{kind:"pin",pin:a.result.record},
      representation:"ledger-original"},reader,"author")).result
    expect(known.status).toBe("available")
    expect(known.representation.pin).toEqual(a.result.record)
    const related=await host.invoke("history",known.navigation.find((n:any)=>n.purpose==="expand").input,reader,"author")
    expect(related.result.status).toBe("available")
    expect(related.result.view.propositions.some((p:any)=>p.text.includes("challenges"))).toBe(true)
    const reference=known.record_references.find((r:any)=>r.target.kind==="source").reference
    const recorded=await add(reader,"Follow-up citing exact diagnosis",{version:1,evidence:[{ref:reference,role:"citation"}]},[a.pin,observed])
    expect(recorded.result.format).toBe("loom-semantic-record/v1")
    const expanded=await host.invoke("history",a.result.navigation.find((n:any)=>n.purpose==="expand").input,diagnosis.session_id,"author")
    expect(expanded.result.status).toBe("available")
    expect(expanded.result.view.propositions.some((p:any)=>p.text.includes("challenges"))).toBe(true)
    const fresh=(await host.invoke("history",{operation:"discover",question},reader,"author")).result
    const freshRef=fresh.view.record_references.find((r:any)=>r.target.kind==="claim"&&canonical(r.target.claim)===canonical(a.result.claims[0].id)).reference
    const freshInspect=fresh.view.navigation.find((n:any)=>n.purpose==="inspect"&&n.target.key.record_id===observation.id)
    expect(decodeSemanticHistoryEnvelope(JSON.stringify({result:fresh}))).toEqual(fresh)
    expect(()=>decodeSemanticHistoryEnvelope(JSON.stringify({result:{...fresh,private_material:[]}}))).toThrow()
    expect(()=>decodeSemanticHistoryEnvelope(JSON.stringify({result:fresh}).slice(0,-1))).toThrow()
    const noLookup=host.permissionRequests.length
    expect((await host.invoke("history",{operation:"discover",question,handle:fresh.view.selection},reader,"author")).result.status).toBe("invalid")
    expect((await host.invoke("history",{operation:"inspect",handle:freshRef.handle},reader,"author")).result.status).toBe("invalidated")
    expect((await host.invoke("history",{operation:"inspect",ref:{kind:"pin",pin:a.result.record},representation:"summary"},reader,"author")).result.status).toBe("unavailable")
    expect((await host.invoke("history",{operation:"inspect",ref:{kind:"pin",pin:a.result.record},representation:"ledger-original",expected_revision:"0".repeat(64)},reader,"author")).result.status).toBe("invalid")
    expect(host.permissionRequests.length).toBe(noLookup)
    const retainedCount=count(db)
    await expect(host.invoke("record",{operation:"add",kind:"concern",statement:"Wrong-purpose record reference",
      semantic:{version:1,evidence:[{ref:{kind:"returned",target_kind:"source",handle:freshInspect.input.handle},role:"citation"}]}},reader,"author")).rejects.toThrow()
    await expect(host.invoke("record",{operation:"add",kind:"concern",statement:"Wrong-kind record reference",
      semantic:{version:1,evidence:[{ref:{...freshRef,target_kind:"source"},role:"citation"}]}},reader,"author")).rejects.toThrow()
    expect(count(db)).toBe(retainedCount)
    // The actual reference target and supporting observation are unchanged.
    // Changing another member of its bound page must still invalidate both
    // the read and ordinary append, rather than silently detach the target.
    expect((await host.invoke("history",freshInspect.input,reader,"author")).result.status).toBe("available")
    const bBytes=raw(db,b.pin.key.record_id)
    const changed=JSON.parse(bBytes);changed.data.statement="Changed parent challenge."
    db.query("UPDATE ledger SET data=? WHERE id=?").run(canonical(changed),b.pin.key.record_id)
    try{
      expect((await host.invoke("history",freshInspect.input,reader,"author")).result.status).toBe("invalidated")
      await expect(host.invoke("record",{operation:"add",kind:"concern",statement:"Stale parent must not append",
        semantic:{version:1,relations:[{kind:"addresses",target:freshRef,scope:"Only stale page"}]}},reader,"author")).rejects.toThrow()
      expect(count(db)).toBe(retainedCount)
      const independent=(await host.invoke("history",{operation:"inspect",ref:{kind:"pin",pin:a.result.record},representation:"ledger-original"},reader,"author")).result
      expect(independent.status).toBe("available")
    }finally{db.query("UPDATE ledger SET data=? WHERE id=?").run(bBytes,b.pin.key.record_id)}
    const precommitPage=(await host.invoke("history",{operation:"discover",question,limit:1,
      scope:{kind:"domains",domains:[{kind:"session",session_id:diagnosis.session_id},{kind:"session",session_id:correction.session_id}]}},reader,"author")).result
    const precommitRef=precommitPage.view.record_references.find((r:any)=>r.target.kind==="claim"&&canonical(r.target.claim)===canonical(a.result.claims[0].id)).reference
    const combinedRequest={operation:"add",kind:"concern",statement:"Combined parent and independently retained source.",
      semantic:{version:1,relations:[{kind:"addresses",target:precommitRef,scope:"Combined scope"}],dependencies:[dependency(f.sourcePin)]}}
    const priorCount=count(db),priorSource=raw(db,f.sourcePin.key.record_id)
    revokeWriteAtFinal=true
    try{
      await expect(host.invoke("record",combinedRequest,reader,"author")).rejects.toThrow()
      expect(revokedWrite).toBe(true)
      expect(count(db)).toBe(priorCount)
      expect(raw(db,f.sourcePin.key.record_id)).toBe(priorSource)
      expect(raw(db,b.pin.key.record_id)).toBe(bBytes)
    }finally{revokeWriteAtFinal=false;writeEnabled=true}
    const writeStart=writeChecks,permissionStart=host.permissionRequests.length,stageStart=ownerStages.length
    const permitted=await add(reader,combinedRequest.statement,combinedRequest.semantic,[a.pin,f.sourcePin,observed])
    expect(permitted.result.format).toBe("loom-semantic-record/v1")
    expect(writeChecks-writeStart).toBe(1)
    expect(lastPage?.material.map(p=>p.key.kind==="ledger"?p.key.record_id:p.key.kind).sort()).toEqual([a.pin.key.record_id,b.pin.key.record_id,observed.key.record_id].sort())
    expect(lastMaterial.map(p=>p.key.record_id).sort()).toEqual([a.pin.key.record_id,f.sourcePin.key.record_id,observed.key.record_id].sort())
    expect(host.permissionRequests.length-permissionStart).toBe(4)
    expect(host.permissionRequests.length-permissionStart+ownerStages.length-stageStart).toBeLessThanOrEqual(24)
    expect(ownerStages.slice(stageStart).at(-1)).toBe("ack")
    // With an extra independent exact source, the writer in isolation fits
    // its old allowance, but the complete invocation does not. All parent
    // admission succeeds; the shared reserved write/final/ack slots prevent
    // the subsequent target path from overspending or appending.
    const extra=await add(actor.session_id,"Another independently retained original.",{version:1},[])
    const over={...combinedRequest,semantic:{...combinedRequest.semantic,dependencies:[dependency(f.sourcePin),dependency(extra.pin)]}}
    const overCount=count(db),overStages=ownerStages.length,overCalls=host.permissionRequests.length,overWrites=writeChecks
    await expect(host.invoke("record",over,reader,"author")).rejects.toThrow()
    expect(host.permissionRequests.length-overCalls).toBe(3)
    expect(host.permissionRequests.length-overCalls+ownerStages.length-overStages).toBe(21)
    expect(writeChecks).toBe(overWrites)
    expect(count(db)).toBe(overCount)

    // M02: material claims outside the primary page must receive targeted
    // claim actions, while the visible anchor keeps its own reference even
    // when generic source inspections could fill the entire offer budget.
    const root=await add(diagnosis.session_id,"Quorum rotation fence regression.",{version:1,
      subjects:[{kind:"described",description:"Quorum rotation fence regression"}],
      open_questions:["Is the production fence durable?"]},[])
    const endpoints:LocalClaimKey[]=[]
    const counterpoints=async(count:number)=>{
      while(endpoints.length<count){
        const n=endpoints.length
        const other=await add(correction.session_id,"Independent attributed counterpoint "+n,{version:1,
          relations:[{kind:"challenges",target:{kind:"claim",claim:root.result.claims[0].id},scope:"Counterpoint "+n}]},[root.pin])
        endpoints.push(other.result.claims[0].id)
      }
    }
    const narrow={operation:"discover",question:"Quorum rotation fence regression?",limit:1}
    const primaryOffers=(v:any)=>{
      expect(v.record_references.some((r:any)=>r.target.kind==="claim"&&canonical(r.target.claim)===canonical(root.result.claims[0].id))).toBe(true)
      expect(v.navigation.some((n:any)=>n.purpose==="expand"&&canonical(n.target.id)===canonical(root.result.claims[0].id))).toBe(true)
      expect(v.navigation.some((n:any)=>n.purpose==="expand"&&n.target.kind==="proposition"&&endpoints.some(e=>canonical(e)===canonical(n.target.id)))).toBe(true)
      expect(v.navigation.some((n:any)=>n.purpose==="continue")).toBe(true)
      expect(v.navigation.some((n:any)=>n.purpose==="reselect")).toBe(true)
    }
    // Eight complete positions fit the smaller byte allowance; verify the
    // meaningful navigation is retained with the full attributed body.
    await counterpoints(8)
    readOwner.limits.maxResponseBytes=20000
    const smaller=(await host.invoke("history",narrow,reader,"author")).result
    expect(smaller.status).toBe("available")
    expect(smaller.view.propositions[0].positions).toHaveLength(8)
    primaryOffers(smaller.view)
    expect(Buffer.byteLength(JSON.stringify({result:smaller}),"utf8")).toBeLessThanOrEqual(20000)
    expect(smaller.view.gaps.some((g:any)=>g.kind==="permitted-detail-unselected")).toBe(true)
    // Sixteen distinct material endpoints exceed the available offers
    // even without optional navigation. Use the standard byte allowance
    // for this separate saturation case; keep every attributed position.
    readOwner.limits.maxResponseBytes=32768
    await counterpoints(16)
    const saturated=(await host.invoke("history",narrow,reader,"author")).result
    expect(saturated.status).toBe("available")
    const sv=saturated.view
    expect(sv.propositions.map((p:any)=>p.id)).toEqual([root.result.claims[0].id])
    expect(sv.propositions[0].positions).toHaveLength(16)
    expect(sv.navigation.length+sv.record_references.length).toBeGreaterThanOrEqual(18)
    expect(sv.navigation.length+sv.record_references.length).toBeLessThanOrEqual(20)
    primaryOffers(sv)

    // A continuation binds the exact next canonical interval even when a
    // later invocation can carry more bytes. Lower capacity withholds it.
    readOwner.limits.maxResponseBytes=32768
    const large=await add(diagnosis.session_id,"Large original "+"🚲 z ".repeat(2200),{version:1},[])
    readOwner.limits.maxResponseBytes=8000
    const firstFragment=(await host.invoke("history",{operation:"inspect",ref:{kind:"pin",pin:large.result.record},
      representation:"ledger-original"},reader,"author")).result
    expect(firstFragment.status).toBe("available")
    const nextFragment=firstFragment.navigation.find((n:any)=>n.purpose==="continue").input
    const secondFragment=(await host.invoke("history",nextFragment,reader,"author")).result
    expect(secondFragment.status).toBe("available")
    readOwner.limits.maxResponseBytes=32768
    const biggerReplay=(await host.invoke("history",nextFragment,reader,"author")).result
    expect(biggerReplay.fragment).toEqual(secondFragment.fragment)
    readOwner.limits.maxResponseBytes=1024
    expect((await host.invoke("history",nextFragment,reader,"author")).result.status).not.toBe("available")
    readOwner.limits.maxResponseBytes=8000
    expect((await host.invoke("history",nextFragment,reader,"author")).result.fragment).toEqual(secondFragment.fragment)
    readOwner.limits.maxResponseBytes=1024
    const bounded=(await host.invoke("history",{operation:"discover",question},reader,"author")).result
    expect(bounded.status).toBe("unavailable")
    expect(Buffer.byteLength(JSON.stringify({result:bounded}),"utf8")).toBeLessThanOrEqual(1024)
    readOwner.limits.maxResponseBytes=32
    await expect(host.invoke("history",{operation:"discover",question},reader,"author")).rejects.toThrow()
  }finally{await host?.close();db?.close(true);f.close()}
},15000)


/** Diagnostic only: keep the real registered tool, Store, authorization,
 * registry and publication. Vary only the requested registry reservation in
 * the comparison arm. No production fix or runtime diagnostic is proposed here. */
test("PF6 registered inspection reservation discriminator", async()=>{
  const f=fixture(true)
  const reader="pf6-reader"
  f.closeConnection()
  let host:Awaited<ReturnType<typeof registeredLoom>>|undefined
  let db:Database|undefined
  const author={
    assertDeployment(location:{state_path:string}){if(location.state_path!==f.path)unavailable()},
    forInvocation(){return {...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
      assertAcknowledgement(){} }}
  }
  const readOwner={
    limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
    assertInvocation(actual:{invocation:{sessionID:string;agent:string}}){
      if(actual.invocation.sessionID!==reader||actual.invocation.agent!==actor.agent)unavailable()
    },
    assertInventory(_actual:unknown,_scope:unknown,id:string){if(id!==f.sourcePin.key.store_id)unavailable()},
    assertAudience(_actual:unknown,request:{metadata:{purpose:string}}){
      if(request.metadata.purpose!=="historical-engineering-evidence")unavailable()
    },
    assertSession(_actual:unknown,id:string){if(id!==actor.session_id&&id!==reader)unavailable()},
    assertBasis(key:LocalResolvedLedgerPin["key"],required:readonly LocalResolvedLedgerPin[]){
      const expected=f.expected.get(key.record_id)
      if(!expected||canonical(expected.pin.key)!==canonical(key)||canonical(expected.required)!==canonical(required))unavailable()
    }
  }
  const open=()=>registeredLoom([], {directory:f.project,stateHome:f.stateHome,
    versionedHost:true,hostVersion:"2.4.2",core:createLoomCore(author,readOwner)})
  const prototype=SemanticAcknowledgements.prototype, realReserve=prototype.reserve
  type RegistryEntry={binding:{recipient:string};bytes:number;borrowed:number;group?:string}
  type Held={recipient:string;count:number;bytes:number}
  type Trace={id:string;asked:number;charged:number;local:number;localHeld:number;total:number;held:number;
    bytes:number;borrowed:number;groups:number;success:boolean}
  const trace:Trace[]=[]
  let handles:string[]=[], narrowed=false
  // TS-private registry members are read only in this disposable diagnostic.
  // The actual reservation, eviction and publish methods remain in use.
  prototype.reserve=function(invocation,count){
    if(invocation.actor.session_id!==reader||!invocation.call_id.startsWith("pf6-inspect-"))
      return realReserve.call(this,invocation,count)
    const state=this as unknown as {entries:Map<string,RegistryEntry>;reservations:Set<Held>}
    const first=state.entries.get(handles[0]!)
    if(!first)throw new Error("PF6 diagnostic: parent handle absent before reservation")
    const entries=[...state.entries.values()], pending=[...state.reservations]
    const local=entries.filter(e=>e.binding.recipient===first.binding.recipient)
    const row:Trace={id:invocation.call_id,asked:count,charged:narrowed?3:count,
      local:local.length,localHeld:pending.filter(p=>p.recipient===first.binding.recipient).reduce((n,p)=>n+p.count,0),
      total:entries.length,held:pending.reduce((n,p)=>n+p.count,0),
      bytes:entries.reduce((n,e)=>n+e.bytes,0)+pending.reduce((n,p)=>n+p.bytes,0),
      borrowed:local.reduce((n,e)=>n+e.borrowed,0),groups:new Set(local.map(e=>e.group)).size,success:false}
    trace.push(row)
    const reservation=realReserve.call(this,invocation,row.charged)
    row.success=true
    return reservation
  }
  const fits=(row:Trace,n:number)=>row.local+row.localHeld+n<=64&&
    row.total+row.held+n<=256&&row.bytes+n*131072<=8388608
  const discover=async()=>{
    const result=(await host!.invoke("history",{operation:"discover",question:"PF6 watcher inspection"},reader,actor.agent)).result
    expect(result.status).toBe("available")
    const actions=result.view.navigation.filter((n:any)=>n.purpose==="inspect")
    expect(actions.length).toBeGreaterThanOrEqual(3)
    handles=actions.map((n:any)=>n.input.handle)
    return actions
  }
  const inspect=async(action:any,index:number)=>{
    const output=await host!.tools.get("history").execute(action.input,{
      sessionID:reader,agent:actor.agent,messageID:"pf6-message",id:"pf6-inspect-"+index,
      signal:new AbortController().signal})
    return JSON.parse(output.content).result
  }
  const exact=(result:any,action:any)=>{
    expect(result.kind).toBe("original");expect(result.status).toBe("available")
    expect(result.representation.pin).toEqual(action.target)
    expect(result.navigation.some((n:any)=>n.purpose==="expand")).toBe(true)
    expect(result.record_references.length).toBe(1)
  }
  const overlap=async(actions:any[],limit:number,stopOnRefusal:boolean)=>{
    let release!:()=>void
    const held=new Promise<void>(resolve=>{release=resolve})
    const arrivals=new Map<string,()=>void>(), pending:Promise<any>[]=[]
    const reached:boolean[]=[]
    host!.permission.beforeReturn=async(request:any)=>{
      if(request.metadata?.view_sha256&&arrivals.has(request.source?.id)){
        arrivals.get(request.source.id)!()
        await held
      }
    }
    try{
      for(let i=0;i<limit;i++){
        let arrive!:()=>void
        const atFinal=new Promise<void>(resolve=>{arrive=resolve})
        arrivals.set("pf6-inspect-"+i,arrive)
        const p=inspect(actions[i%actions.length],i)
        pending.push(p)
        // Each earlier success is now genuinely in flight at the final
        // native assertion. A failure can settle instead; no sleep or
        // waiting for a barrier participant that was refused.
        const entered=await Promise.race([atFinal.then(()=>true),p.then(()=>false)])
        reached.push(entered)
        if(!entered&&stopOnRefusal)break
      }
    }finally{
      release()
      await Promise.allSettled(pending)
      host!.permission.beforeReturn=undefined
    }
    const results=await Promise.all(pending)
    for(let i=0;i<results.length;i++){
      if(reached[i])exact(results[i],actions[i%actions.length])
      else{
        expect(results[i].kind).toBe("failure")
        expect(results[i].status).toBe("unavailable")
        expect(results[i].limitation.code).toBe("scope-unavailable")
        expect(results[i].view).toBeUndefined()
      }
    }
    return reached
  }
  try{
    host=await open()
    db=new Database(f.path)
    f.control.required=[]
    for(let i=0;i<3;i++){
      f.control.statement="PF6 watcher inspection "+i
      const result=(await host.invoke("record",{operation:"add",kind:"concern",statement:f.control.statement,
        semantic:{version:1,subjects:[{kind:"described",description:"PF6 watcher inspection"}],
          limitations:["Synthetic inspection witness "+i]}},actor.session_id,actor.agent)).result
      const row=JSON.parse(raw(db,result.record.key.record_id)) as LedgerRecord
      f.expected.set(row.id,{pin:pinOf(f.store,row),required:[]})
    }
    await host.close();host=undefined
    host=await open()
    let actions=await discover()
    for(let i=0;i<4;i++)exact(await inspect(actions[i%actions.length],i),actions[i%actions.length])
    await host.close();host=undefined
    trace.length=0
    host=await open();actions=await discover()
    const baseline=await overlap(actions,4,false)
    const baselineTrace=[...trace]
    expect(baseline.some(Boolean)).toBe(true)
    expect(baseline.some(r=>!r)).toBe(true)
    expect(baselineTrace).toHaveLength(4)
    expect(baselineTrace.every(t=>t.asked===20&&t.borrowed>0&&t.groups===1)).toBe(true)
    expect(baselineTrace.some(t=>!t.success&&!fits(t,20)&&fits(t,3))).toBe(true)
    expect(baselineTrace.map(t=>t.success)).toEqual(baseline)
    await host.close();host=undefined
    trace.length=0;narrowed=true
    host=await open();actions=await discover()
    const probe=await overlap(actions,4,false)
    expect(probe).toEqual([true,true,true,true])
    expect(trace.every(t=>t.asked===20&&t.charged===3&&t.success)).toBe(true)
    const probeTrace=[...trace]
    await host.close();host=undefined
    trace.length=0
    host=await open();actions=await discover()
    const exhausted=await overlap(actions,24,true)
    expect(exhausted.at(-1)).toBe(false)
    expect(exhausted.slice(0,-1).every(Boolean)).toBe(true)
    const refusal=trace.at(-1)!
    expect(refusal.success).toBe(false)
    expect(fits(refusal,3)).toBe(false)
    expect(refusal.borrowed).toBeGreaterThan(0)
    const exhaustedTrace=[...trace]
    // Fresh exact output after all held operations have settled proves
    // reservation and borrowing cleanup, without retrying within the product.
    exact(await inspect(actions[0],99),actions[0])
    console.log("PF6_DIAGNOSTIC "+JSON.stringify({baseline,baselineTrace,probe,probeTrace,exhausted,exhaustedTrace}))
  }finally{
    prototype.reserve=realReserve
    await host?.close();db?.close(true);f.close()
  }
},30000)
