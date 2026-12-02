import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { canonical, type LedgerRecord } from "../../src/model.js"
import { Store, type SQL } from "../../src/store.js"
import { SemanticReaderUnavailable, type LocalResolvedLedgerPin } from "../../src/semantic-reader.js"
import { actor, signal, pinOf, dependency, count, raw, unavailable, fixture } from "./fixture.js"
import { registeredProducerJourney } from "./registered-journey.js"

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
