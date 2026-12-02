import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { canonical, digest, type LedgerRecord } from "../../src/model.js"
import { Store, type SQL } from "../../src/store.js"
import { SemanticReaderUnavailable, type LocalResolvedLedgerPin } from "../../src/semantic-reader.js"
import { openState } from "../helpers/evaluator-execution-fixture.js"
import { registeredLoom } from "../helpers/registered-loom.js"
import { createLoomCore } from "../../src/plugin.js"

const actor = { session_id: "t03-author", agent: "author" }
const signal = () => new AbortController().signal
const pinOf = (store: Store, record: LedgerRecord): LocalResolvedLedgerPin => ({
  key: {kind:"ledger",store_id:store.reviews.storeID,session_id:record.session_id,record_id:record.id},
  revision:digest(record),representation:"ledger-original",resolution:{kind:"owner-key"},
})
const dependency = (pin: LocalResolvedLedgerPin) => ({kind:"source",ref:{kind:"known",ref:{
  kind:"record",store_id:pin.key.store_id,session_id:pin.key.session_id,record_id:pin.key.record_id,revision:pin.revision
}}})
const count = (db: Database) => (db.query("SELECT COUNT(*) AS n FROM ledger").get() as {n:number}).n
const raw = (db: Database, id: string) => (db.query("SELECT data FROM ledger WHERE id=?").get(id) as {data:string}).data
const unavailable = () => { throw new SemanticReaderUnavailable() }

// Use the real stopped paired promotion, not an inserted semantic row or an
// application version flag as a claim of production deployment isolation.
// This fixture is restricted to synthetic material; its owner callbacks are
// NOT a production host, provider, recipient, or executable-admission adapter.
function fixture(registered=false) {
  const root=realpathSync(mkdtempSync(join(tmpdir(),"loom-t03-local-")))
  try {
    const project=join(root,"project");mkdirSync(project)
    const projectID=registered?"tool-help":"t03-local"
    const scope=digest({project:projectID,canonical:project})
    const source=join(root,"source",scope), recovery=join(root,"legacy-backup")
    const legacy=openState(source)
    let original:LedgerRecord, sourcePin:LocalResolvedLedgerPin
    try {
      original=legacy.store.record(actor,undefined,{kind:"result",statement:"Synthetic original"})
      sourcePin=pinOf(legacy.store,original)
    } finally { legacy.close() }
    const stateHome=join(root,"protected");mkdirSync(stateHome,{mode:0o700})
    const parent=registered?join(stateHome,"loom","actions-v1"):stateHome
    if(registered)mkdirSync(parent,{recursive:true,mode:0o700})
    const destination=join(parent,scope)
    const script=new URL("../../tools/learning-state-backup.py",import.meta.url).pathname
    const flags=["--project-id",projectID,"--project-canonical",project,
      "--loom-revision","8fa6a779c994a7e2652f3c1be5c709db7fe32337","--package-version","2.0.0-alpha.1"]
    const run=(args:string[])=>{
      const result=Bun.spawnSync(["python3",script,...args,...flags],{
        env:{...process.env,LOOM_WRITERS_STOPPED:"yes"},stdout:"pipe",stderr:"pipe"})
      if(result.exitCode!==0)throw new Error(result.stderr.toString()+result.stdout.toString())
    }
    run(["backup","--source-dir",source,"--backup-dir",recovery])
    run(["promote-v3","--source-dir",source,"--backup-dir",recovery,"--destination-dir",destination])
    const path=join(destination,"ledger.sqlite"), db=new Database(path), store=new Store(db)
    const expected=new Map<string,{pin:LocalResolvedLedgerPin;required:LocalResolvedLedgerPin[]}>()
    expected.set(sourcePin.key.record_id,{pin:sourcePin,required:[]})
    const allowed=(pin:LocalResolvedLedgerPin)=>{
      if(canonical(expected.get(pin.key.record_id)?.pin??null)!==canonical(pin))unavailable()
    }
    const control={route:true,write:true,beforeCommit:undefined as undefined|(()=>void),required:[sourcePin],statement:"Synthetic dependent concern"}
    const authority={
      assertRoute(){if(!control.route)unavailable()},
      assertStorage(id:string,location:string){
        if(id!==store.reviews.storeID||location!==path||!control.route)unavailable()
      },
      assertMetadata(pin:LocalResolvedLedgerPin){allowed(pin)},
      assertMaterial(pin:LocalResolvedLedgerPin,required:readonly LocalResolvedLedgerPin[]){
        allowed(pin)
        if(canonical(expected.get(pin.key.record_id)?.required)!==canonical(required))unavailable()
      },
      assertFinal(pins:readonly LocalResolvedLedgerPin[],sha:string){
        for(const p of pins)allowed(p)
        expect(sha).toMatch(/^[a-f0-9]{64}$/)
      },
      assertWrite(proposal:string,required:readonly LocalResolvedLedgerPin[]){
        if(!control.write||!control.route)unavailable()
        const parsed=JSON.parse(proposal)
        if(parsed.actor.session_id!==actor.session_id||parsed.actor.agent!==actor.agent
          ||parsed.statement!==control.statement
          ||canonical(required)!==canonical(control.required))unavailable()
        control.beforeCommit?.()
      }
    }
    let closed=false
    const closeConnection=()=>{if(!closed){db.close(true);closed=true}}
    return {root,db,store,path,project,stateHome,original,sourcePin,expected,control,authority,closeConnection,
      close(){closeConnection();rmSync(root,{recursive:true,force:true})}}
  } catch(error) {rmSync(root,{recursive:true,force:true});throw error}
}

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
  const f=fixture(true)
  f.closeConnection()
  let enabled=true,ackAllowed=true
  const released:string[]=[]
  const owner={
    assertDeployment(location:{state_path:string}){
      if(location.state_path!==f.path||!enabled)unavailable()
    },
    forInvocation(invocation:{actor:typeof actor}){
      return {...f.authority,
        assertRoute(){if(!enabled)unavailable();f.authority.assertRoute()},
        assertAcknowledgement(material:readonly LocalResolvedLedgerPin[],sha:string){
          if(!enabled||!ackAllowed)unavailable()
          expect(material.length).toBeGreaterThan(0)
          expect(sha).toMatch(/^[a-f0-9]{64}$/);released.push(sha)
        }}
    }
  }
  let host:Awaited<ReturnType<typeof registeredLoom>>|undefined
  let db:Database|undefined
  try{
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,core:createLoomCore(owner)})
    db=new Database(f.path)
    const add=(semantic:unknown,statement="Synthetic dependent concern",session=actor.session_id)=>host!.invoke("record",{
      operation:"add",kind:"concern",statement,semantic},session,actor.agent)
    f.control.required=[]
    const concern=(await add({version:1,limitations:["Synthetic limitation"]})).result
    // The concern is ordinary, not associated with an Action, Plan or Objective.
    expect(concern.format).toBe("loom-semantic-record/v1")
    expect(concern.claims[0].id.slot).toBe(0)
    expect(concern.claims[0].qualification).toBe("authored")
    expect(concern.record.resolution).toBeUndefined()
    expect(concern.navigation.length).toBeGreaterThan(0)
    const offer=concern.record_references.find((r:any)=>r.target.kind==="claim").reference
    const action=concern.navigation[0].input.handle
    expect(offer.handle).toMatch(/^sk1_[A-Za-z0-9_-]{32}$/);expect(action).not.toBe(offer.handle)
    const original=JSON.parse(raw(db,concern.record.key.record_id)) as LedgerRecord
    expect(original.action_id).toBeUndefined()
    const pin=pinOf(f.store,original)
    expect(concern.record.revision).toBe(pin.revision)
    f.expected.set(original.id,{pin,required:[]})
    f.control.required=[pin]
    const correction=(target:unknown)=>({version:1,relations:[{kind:"addresses",target,scope:"Fixture only"}]})
    const before=count(db)
    for(const [target,session] of [
      [offer,"foreign-session"],
      [{...offer,target_kind:"source"},actor.session_id],
      [{...offer,handle:action},actor.session_id],
      [{kind:"claim",claim:{...concern.claims[0].id,slot:1}},actor.session_id],
      [{...offer,handle:"sk1_"+"A".repeat(32)},actor.session_id],
    ] as const){
      await expect(add(correction(target),"Synthetic dependent concern",session)).rejects.toThrow()
      expect(count(db)).toBe(before)
    }
    const corrected=(await add(correction(offer))).result
    const record=JSON.parse(raw(db,corrected.record.key.record_id))
    expect(record.data.semantic_v1.statement.relations[0].target).toEqual({kind:"prior-claim",claim:concern.claims[0].id})
    expect(record.data.semantic_v1.statement.dependencies.required).toEqual([{kind:"source",pin}])
    expect(raw(db,original.id)).toBe(canonical(original));expect(count(db)).toBe(before+1)
    expect(JSON.stringify(record)).not.toContain(offer.handle)
    expect(released.length).toBe(2)
    await host.close();host=undefined
    // A restart invalidates transient offers; an independently known exact
    // claim remains usable with current owner admission.
    host=await registeredLoom([], {directory:f.project,stateHome:f.stateHome,core:createLoomCore(owner)})
    await expect(add(correction(offer))).rejects.toThrow()
    expect(count(db)).toBe(before+1)
    expect((await add(correction({kind:"claim",claim:concern.claims[0].id}))).result.format).toBe("loom-semantic-record/v1")
    ackAllowed=false
    const committed=count(db)
    await expect(add(correction({kind:"claim",claim:concern.claims[0].id}))).rejects.toThrow()
    expect(count(db)).toBe(committed+1)
    enabled=false
    const stopped=count(db)
    await expect(add(correction({kind:"claim",claim:concern.claims[0].id}))).rejects.toThrow()
    expect(count(db)).toBe(stopped)
    expect(db.query("PRAGMA user_version").get()).toEqual({user_version:3})
    expect(raw(db,original.id)).toBe(canonical(original))
  } finally {await host?.close();db?.close(true);f.close()}
})
