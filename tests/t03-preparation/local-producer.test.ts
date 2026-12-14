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
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,versionedHost:true,hostVersion:"2.5.1",core:createLoomCore(author,readOwner)})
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
    const report=await add(correction.session_id,"A scoped report says the watcher issue was resolved.",{
      version:1,relations:[{kind:"addresses",target:{kind:"claim",claim:a.result.claims[0].id},
        scope:"Isolated reproduction only",qualification:"Reported resolution on this scope."}],
      checks:[{proposition:"Watcher reproduction",subject:{kind:"described",description:"watcher teardown"},result:"pass",coverage:"Isolated reproduction only"}]
    },[a.pin,observed])
    const reported=(await host.invoke("history",{operation:"discover",question:"watcher teardown icon loss"},reader,"author")).result
    const reportedOriginal=reported.view.propositions.find((p:any)=>p.text.includes("Watcher teardown"))
    expect(reportedOriginal.positions).toContainEqual(expect.objectContaining({
      stance:"unresolved",basis:report.result.claims[0].id,scope:"Isolated reproduction only",
      qualification:expect.stringContaining("owner retirement is not confirmed")
    }))
    expect(reportedOriginal.gaps.some((g:any)=>g.detail.includes("historical proposal"))).toBe(true)
    const reportedText=(await host.tools.get("history").execute({operation:"discover",question:"watcher teardown icon loss",response_format:"markdown"},
      {sessionID:reader,agent:"author",messageID:"message",id:"tool-call",signal:new AbortController().signal})).content
    expect(reportedText).toContain("owner retirement is not confirmed")
    expect(reportedText).toContain("historical proposal")
    db.query("DELETE FROM ledger WHERE id=?").run(report.pin.key.record_id)
    f.expected.delete(report.pin.key.record_id)
    const distractor=await add(diagnosis.session_id,"Lost icons in an unrelated theme preview.",{version:1},[])
    // The fixture establishes a possible cause, not installed causation;
    // the challenge is limited to an isolated reproduction and the original
    // trace remains the source to inspect.
    const lexical=(await host.invoke("history",{operation:"discover",question:"Do watchers’ teardowns explain lost icons?"},reader,"author")).result
    expect(lexical.status).toBe("available")
    expect(lexical.view.propositions.some((p:any)=>p.text.includes("Watcher teardown")&&
      p.next_discriminating_check==="Check the installed subscription lifecycle."&&
      p.positions.some((position:any)=>position.stance==="challenged"&&position.scope==="Isolated reproduction only"))).toBe(true)
    expect(lexical.view.propositions.find((p:any)=>p.text.includes("challenges")).gaps.some((g:any)=>g.kind==="historical-applicability-unknown")).toBe(true)
    const lexicalText=(await host.tools.get("history").execute({operation:"discover",
      question:"Do watchers’ teardowns explain lost icons?",response_format:"markdown"},
      {sessionID:reader,agent:"author",messageID:"message",id:"tool-call",signal:new AbortController().signal})).content
    expect(lexicalText.split("## 1.")[0]).toContain("Evidence standing: available")
    expect((decodeSemanticHistoryEnvelope(lexicalText,true) as any).view.propositions.find((p:any)=>p.text.includes("challenges")).gaps)
      .toEqual(lexical.view.propositions.find((p:any)=>p.text.includes("challenges")).gaps)
    expect(JSON.stringify(lexical.view)).toContain("The isolated trace does not establish installed causation.")
    const lexicalInspect=lexical.view.navigation.find((action:any)=>action.purpose==="inspect"&&action.target.key.record_id===observation.id)
    expect(lexicalInspect).toBeDefined()
    const lexicalOriginal=(await host.invoke("history",lexicalInspect.input,reader,"author")).result
    expect(lexicalOriginal.status).toBe("available")
    expect(JSON.parse(lexicalOriginal.fragment.content_json)).toEqual({encoding:"utf8",value:canonical(observation)})
    const identifier=(await host.invoke("history",{operation:"discover",question:"Why WatcherTeardown?"},reader,"author")).result
    expect(identifier.status).toBe("available")
    expect(identifier.view.propositions.some((p:any)=>p.next_discriminating_check==="Check the installed subscription lifecycle.")).toBe(true)
    for(const question of ["Why WatcherTeardown (watcherteardown)?","Why watcherteardown (WatcherTeardown)?"]){
      const reordered=(await host.invoke("history",{operation:"discover",question},reader,"author")).result
      expect(reordered.status).toBe("available")
      expect(reordered.view.propositions.some((p:any)=>p.next_discriminating_check==="Check the installed subscription lifecycle.")).toBe(true)
    }
    const quorum=await add(diagnosis.session_id,"Investigate the quorum.",{
      version:1,subjects:[{kind:"described",description:"quorum"}],limitations:["Quorum remains unverified."]
    },[])
    const queue=await add(diagnosis.session_id,"Inspect the queue.",{
      version:1,subjects:[{kind:"described",description:"queue"}],limitations:["Queue remains unverified."]
    },[])
    for(const question of ["quorum queue","quorum queue queues"]){
      const first=(await host.invoke("history",{operation:"discover",question,limit:1},reader,"author")).result
      expect(first.status).toBe("available")
      expect(first.view.propositions[0].text).toBe("Investigate the quorum.")
    }
    const compound=await add(diagnosis.session_id,"Investigate CacheMiss.",{
      version:1,subjects:[{kind:"described",description:"CacheMiss"}],limitations:["Cache behavior remains unverified."]
    },[])
    for(const question of ["quorum CacheMiss","quorum CacheMiss cache_miss","quorum cache-miss CacheMiss"]){
      const first=(await host.invoke("history",{operation:"discover",question,limit:1},reader,"author")).result
      expect(first.status).toBe("available")
      expect(first.view.propositions[0].text).toBe("Investigate the quorum.")
    }
    const http=await add(diagnosis.session_id,"HTTP request parsing was checked.",{
      version:1,subjects:[{kind:"described",description:"HTTP"}],limitations:["Parsing remains unverified."]
    },[])
    const https=await add(diagnosis.session_id,"HTTP and HTTPS redirect behavior was checked.",{
      version:1,subjects:[{kind:"described",description:"HTTP HTTPS"}],limitations:["Redirects remain unverified."]
    },[])
    const distinct=(await host.invoke("history",{operation:"discover",question:"HTTP HTTPS",limit:1},reader,"author")).result
    expect(distinct.status).toBe("available")
    expect(distinct.view.propositions[0].text).toBe("HTTP and HTTPS redirect behavior was checked.")
    for(const record of [quorum,queue,compound,http,https]){
      db.query("DELETE FROM ledger WHERE id=?").run(record.pin.key.record_id)
      f.expected.delete(record.pin.key.record_id)
    }
    const paraphrase=(await host.invoke("history",{operation:"discover",question:"Why did the picture disappear when the listener stopped?"},reader,"author")).result
    expect(paraphrase.status).toBe("insufficient")
    expect(paraphrase.view).toBeNull()
    expect(paraphrase.limitation.detail).toContain("No permitted material was selected")
    const emptyText=(await host.tools.get("history").execute({operation:"discover",
      question:"Why did the picture disappear when the listener stopped?",response_format:"markdown"},
      {sessionID:reader,agent:"author",messageID:"message",id:"tool-call",signal:new AbortController().signal})).content
    expect((decodeSemanticHistoryEnvelope(emptyText,true) as any).limitation).toEqual(paraphrase.limitation)
    expect(emptyText).toContain("No permitted material was selected")
    const exclusion=await add(diagnosis.session_id,"Zephyrlatch was excluded in a retained assessment.",{
      version:1,applicability:[{subject:{kind:"described",description:"Zephyrlatch"},
        conditions:"only under the recorded conditions",standing:"does-not-apply"}]
    },[])
    const negative=(await host.invoke("history",{operation:"discover",question:"Zephyrlatch"},reader,"author")).result
    expect(negative.status).toBe("insufficient")
    expect(negative.view.propositions[0].applicability[0]).toMatchObject({
      subject:{kind:"described",description:"Zephyrlatch"},conditions:"only under the recorded conditions",standing:"does-not-apply"
    })
    expect(negative.view.propositions[0].gaps.some((gap:any)=>gap.kind==="historical-applicability-unknown")).toBe(true)
    const text=(await host.tools.get("history").execute({operation:"discover",question:"Zephyrlatch",response_format:"markdown"},
      {sessionID:reader,agent:"author",messageID:"message",id:"tool-call",signal:new AbortController().signal})).content
    const textResult=decodeSemanticHistoryEnvelope(text,true) as any
    expect(textResult.status).toBe("insufficient")
    expect(textResult.view.propositions[0].applicability).toEqual(negative.view.propositions[0].applicability)
    expect(text).toContain("does\\-not\\-apply")
    expect(text.split("## 1.")[0]).toContain("Evidence standing: insufficient")
    expect(text.split("## 1.")[0]).toContain("Question orientation:")
    // Unlike the lexical case above, the owner resolves this exact original.
    const exactRef=dependency(f.sourcePin).ref
    const exactExclusion=await add(diagnosis.session_id,"Rhodium exact exclusion",{
      version:1,applicability:[{subject:{kind:"source",ref:exactRef},standing:"does-not-apply"}]
    },[f.sourcePin])
    const exactQuery={operation:"discover",question:"Rhodium exact exclusion",subject:exactRef}
    const exact=(await host.invoke("history",exactQuery,reader,"author")).result
    expect(exact.status).toBe("insufficient")
    const exactProp=exact.view.propositions.find((p:any)=>p.text==="Rhodium exact exclusion")
    expect(exactProp.applicability[0]).toMatchObject({standing:"does-not-apply",conditions:null,
      subject:{kind:"source",ref:{state:"established",pin:{key:f.sourcePin.key,revision:f.sourcePin.revision}}}})
    const exactMarkdown=(await host.tools.get("history").execute({...exactQuery,response_format:"markdown"},
      {sessionID:reader,agent:"author",messageID:"message",id:"tool-call",signal:new AbortController().signal})).content
    expect((decodeSemanticHistoryEnvelope(exactMarkdown,true) as any).status).toBe("insufficient")
    expect(exactMarkdown).toContain("does\\-not\\-apply")
    const conditional=await add(diagnosis.session_id,"Palladium conditional exclusion",{
      version:1,applicability:[{subject:{kind:"source",ref:exactRef},conditions:"only in cold configuration",standing:"does-not-apply"}]
    },[f.sourcePin])
    const conditionalResult=(await host.invoke("history",{operation:"discover",question:"Palladium conditional exclusion",subject:exactRef},reader,"author")).result
    const conditionalProp=conditionalResult.view.propositions.find((p:any)=>p.text==="Palladium conditional exclusion")
    expect(conditionalProp.applicability[0].conditions).toBe("only in cold configuration")
    expect(conditionalProp.gaps.some((gap:any)=>gap.kind==="historical-applicability-unknown")).toBe(true)
    const check=await add(correction.session_id,"Rhodium independent check",{
      version:1,checks:[{proposition:"Independent bounded check",subject:{kind:"source",ref:exactRef},result:"pass",coverage:"Recorded observation only"}]
    },[f.sourcePin])
    const withCheck=(await host.invoke("history",exactQuery,reader,"author")).result
    expect(withCheck.status).toBe("available")
    expect(withCheck.view.propositions.find((p:any)=>p.text==="Rhodium independent check").checks[0]).toMatchObject({result:"pass",coverage:"Recorded observation only"})
    expect(withCheck.view.propositions.find((p:any)=>p.text==="Rhodium independent check").gaps.some((gap:any)=>gap.kind==="historical-applicability-unknown")).toBe(true)
    expect(withCheck.view.propositions.find((p:any)=>p.text==="Rhodium exact exclusion").applicability[0].standing).toBe("does-not-apply")
    const otherRef=dependency(observed).ref
    const otherCheck=await add(correction.session_id,"Iridium separate scoped check",{
      version:1,checks:[{proposition:"Other check",subject:{kind:"source",ref:otherRef},result:"pass",coverage:"Other only"}]
    },[observed])
    // Remove the positive basis on the left: its exact authored exclusion alone
    // remains an adequate comparison side, unlike a question-led basis.
    db.query("DELETE FROM ledger WHERE id=?").run(check.pin.key.record_id)
    f.expected.delete(check.pin.key.record_id)
    const comparison={operation:"compare",question:"Compare Rhodium Iridium",left:exactRef,right:otherRef}
    let compared=(await host.invoke("history",comparison,reader,"author")).result
    expect(compared.status).toBe("available")
    const left=[],right=[]
    while(true){
      left.push(...compared.comparison.left_propositions)
      right.push(...compared.comparison.right_propositions)
      const next=compared.view.navigation.find((n:any)=>n.purpose==="continue")
      if(!next)break
      compared=(await host.invoke("history",next.input,reader,"author")).result
      expect(compared.status).toBe("available")
    }
    expect(left).toContainEqual(exactExclusion.result.claims[0].id)
    expect(right).toContainEqual(otherCheck.result.claims[0].id)
    const missing=(await host.invoke("history",{...comparison,right:dependency(distractor.pin).ref},reader,"author")).result
    expect(missing.status).toBe("insufficient")
    expect(missing.view).toBeNull()
    for(const record of [exactExclusion,conditional,otherCheck]){
      db.query("DELETE FROM ledger WHERE id=?").run(record.pin.key.record_id)
      f.expected.delete(record.pin.key.record_id)
    }
    const contextual=await add(diagnosis.session_id,"Hafnium exclusion for the historical incident.",{
      version:1,subjects:[{kind:"described",description:"historical incident"}],
      proposition:"Historical configuration",conditions:"old configuration",
      limitations:["The exclusion is limited."],open_questions:["Is the configuration current?"],
      next_discriminating_check:"Check the configuration.",
      applicability:[{subject:{kind:"described",description:"historical incident"},
        conditions:"only under the old configuration",standing:"does-not-apply"}]
    },[])
    const contextualResult=(await host.invoke("history",{operation:"discover",question:"Hafnium exclusion"},reader,"author")).result
    expect(contextualResult.status).toBe("insufficient")
    expect(contextualResult.view.propositions[0].applicability[0]).toMatchObject({
      standing:"does-not-apply",conditions:"only under the old configuration",
      subject:{kind:"described",description:"historical incident"}
    })
    const contextualText=(await host.tools.get("history").execute({operation:"discover",question:"Hafnium exclusion",response_format:"markdown"},
      {sessionID:reader,agent:"author",messageID:"message",id:"tool-call",signal:new AbortController().signal})).content
    expect((decodeSemanticHistoryEnvelope(contextualText,true) as any).status).toBe("insufficient")
    expect(contextualText).toContain("does\\-not\\-apply")
    const counter=await add(diagnosis.session_id,"Zephyrlatch has retained counterevidence.",{
      version:1,subjects:[{kind:"described",description:"Zephyrlatch"}],
      limitations:["Current applicability is unknown."]
    },[])
    const mixed=(await host.invoke("history",{operation:"discover",question:"Zephyrlatch"},reader,"author")).result
    expect(mixed.status).toBe("available")
    expect(JSON.stringify(mixed.view)).toContain("Current applicability is unknown.")
    db.query("DELETE FROM ledger WHERE id=?").run(contextual.pin.key.record_id)
    f.expected.delete(contextual.pin.key.record_id)
    db.query("DELETE FROM ledger WHERE id=?").run(counter.pin.key.record_id)
    f.expected.delete(counter.pin.key.record_id)
    db.query("DELETE FROM ledger WHERE id=?").run(exclusion.pin.key.record_id)
    f.expected.delete(exclusion.pin.key.record_id)
    db.query("DELETE FROM ledger WHERE id=?").run(distractor.pin.key.record_id)
    f.expected.delete(distractor.pin.key.record_id)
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
},60000)

/** PF6: actual returned actions, overlapping native final assertions, and
 * real reservation/publication. No override of product resource accounting. */
test("PF6 registered concurrent inspections fit their exact output capacity", async()=>{
  const f=fixture(true)
  const reader="pf6-reader"
  f.closeConnection()
  let host:Awaited<ReturnType<typeof registeredLoom>>|undefined
  let db:Database|undefined
  const author={
    assertDeployment(location:{state_path:string}){if(location.state_path!==f.path)unavailable()},
    forInvocation(){return {...f.authority,acknowledgementLimits:{maxBytes:32768,maxLines:1000},
      assertAcknowledgement(){}}}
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
    versionedHost:true,hostVersion:"2.5.1",core:createLoomCore(author,readOwner)})
  type Outcome={ok:true;value:any}|{ok:false;error:unknown}
  const waits=new Map<string,{arrive:()=>void;gate:Promise<void>;release:()=>void}>()
  const pending:Promise<Outcome>[]=[]
  const exact=(result:any,action:any)=>{
    expect(result.kind).toBe("original");expect(result.status).toBe("available")
    expect(result.representation.pin).toEqual(action.target)
    expect(result.fragment.complete).toBe(true)
    expect(JSON.parse(result.fragment.content_json)).toEqual({
      encoding:"utf8",value:canonical(JSON.parse(raw(db!,action.target.key.record_id)))})
    expect(result.navigation.some((n:any)=>n.purpose==="expand")).toBe(true)
    expect(result.record_references.length).toBe(1)
  }
  const unavailableResult=(outcome:Outcome)=>{
    if(!outcome.ok)throw outcome.error
    expect(outcome.value.kind).toBe("failure")
    expect(outcome.value.status).toBe("unavailable")
    expect(outcome.value.limitation.code).toBe("scope-unavailable")
    expect(outcome.value.view).toBeUndefined()
  }
  try{
    host=await open();db=new Database(f.path)
    f.control.required=[]
    for(let i=0;i<3;i++){
      f.control.statement="PF6 watcher inspection "+i
      const result=(await host.invoke("record",{operation:"add",kind:"concern",statement:f.control.statement,
        semantic:{version:1,subjects:[{kind:"described",description:"PF6 watcher inspection"}],
          limitations:["Synthetic inspection witness "+i]}},actor.session_id,actor.agent)).result
      const row=JSON.parse(raw(db,result.record.key.record_id)) as LedgerRecord
      f.expected.set(row.id,{pin:pinOf(f.store,row),required:[]})
    }
    // Keep only the fresh consumer's actual page group in the registry.
    await host.close();host=undefined;host=await open()
    const before=count(db)
    const result=(await host.invoke("history",{operation:"discover",question:"PF6 watcher inspection"},reader,actor.agent)).result
    expect(result.status).toBe("available")
    const view=result.view,actions=view.navigation.filter((n:any)=>n.purpose==="inspect")
    expect(actions.length).toBeGreaterThanOrEqual(3)
    const published=new Set([view.selection,view.next,
      ...view.navigation.map((n:any)=>n.input.handle),
      ...view.record_references.map((r:any)=>r.reference.handle)].filter((h:unknown)=>typeof h==="string"))
    // Small fixture: the recipient's 64-slot ceiling is the binding limit.
    // One borrowed action protects its entire page group from eviction.
    const feasible=Math.floor((64-published.size)/3)
    expect(feasible).toBeGreaterThanOrEqual(4)
    host.permission.beforeReturn=async(request:any)=>{
      const wait=waits.get(request.source?.id)
      if(wait&&request.metadata?.view_sha256){wait.arrive();await wait.gate}
    }
    const start=async(index:number)=>{
      const action=actions[index%actions.length],id="pf6-inspect-"+index
      const controller=new AbortController()
      let arrive!:()=>void,release!:()=>void
      const atFinal=new Promise<void>(resolve=>{arrive=resolve})
      const gate=new Promise<void>(resolve=>{release=resolve})
      waits.set(id,{arrive,gate,release})
      const outcome:Promise<Outcome>=host!.tools.get("history").execute(action.input,{
        sessionID:reader,agent:actor.agent,messageID:"pf6-message",id,signal:controller.signal
      }).then((output:any)=>({ok:true as const,value:JSON.parse(output.content).result}),
        (error:unknown)=>({ok:false as const,error}))
      pending.push(outcome)
      const entered=await Promise.race([atFinal.then(()=>true),outcome.then(()=>false)])
      return {action,controller,release,outcome,entered}
    }
    const active:Awaited<ReturnType<typeof start>>[]=[]
    for(let i=0;i<feasible;i++){
      const run=await start(i)
      expect(run.entered).toBe(true)
      active.push(run)
    }
    const exhausted=await start(feasible)
    expect(exhausted.entered).toBe(false)
    unavailableResult(await exhausted.outcome)
    // Cancel one held inspection while every other reservation is still live.
    // Its slot/borrow cleanup must make room for a replacement without
    // evicting the protected parent. These capacity assertions do not detect
    // whether the cancelled result was published; non-publication rests on
    // signal.throwIfAborted() preceding staged.publish() in semantic-history.
    const reason=new Error("PF6 controlled cancellation")
    active[0]!.controller.abort(reason);active[0]!.release()
    const cancelled=await active[0]!.outcome
    expect(cancelled.ok).toBe(false)
    if(!cancelled.ok)expect(cancelled.error).toBe(reason)
    const replacement=await start(feasible+1)
    expect(replacement.entered).toBe(true)
    const stillExhausted=await start(feasible+2)
    expect(stillExhausted.entered).toBe(false)
    unavailableResult(await stillExhausted.outcome)
    for(const wait of waits.values())wait.release()
    for(const run of [...active.slice(1),replacement]){
      const outcome=await run.outcome
      if(!outcome.ok)throw outcome.error
      exact(outcome.value,run.action)
    }
    host.permission.beforeReturn=undefined
    const fresh=(await host.invoke("history",actions[0].input,reader,actor.agent)).result
    exact(fresh,actions[0])
    const related=(await host.invoke("history",fresh.navigation.find((n:any)=>n.purpose==="expand").input,reader,actor.agent)).result
    expect(related.status).toBe("available")
    expect(count(db)).toBe(before)
  }finally{
    for(const wait of waits.values())wait.release()
    await Promise.allSettled(pending)
    if(host)host.permission.beforeReturn=undefined
    await host?.close();db?.close(true);f.close()
  }
},30000)
