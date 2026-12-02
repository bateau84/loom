import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { canonical, digest, type LedgerRecord } from "../src/model.js"
import { Store } from "../src/store.js"
import { SemanticReaderUnavailable, type LocalResolvedLedgerPin } from "../src/semantic-reader.js"
import { openState } from "./helpers/evaluator-execution-fixture.js"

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
function fixture() {
  const root=realpathSync(mkdtempSync(join(tmpdir(),"loom-t03-local-")))
  try {
    const project=join(root,"project");mkdirSync(project)
    const scope=digest({project:"t03-local",canonical:project})
    const source=join(root,"source",scope), recovery=join(root,"legacy-backup")
    const legacy=openState(source)
    let original:LedgerRecord, sourcePin:LocalResolvedLedgerPin
    try {
      original=legacy.store.record(actor,undefined,{kind:"result",statement:"Synthetic original"})
      sourcePin=pinOf(legacy.store,original)
    } finally { legacy.close() }
    const parent=join(root,"protected");mkdirSync(parent,{mode:0o700})
    const destination=join(parent,scope)
    const script=new URL("../tools/learning-state-backup.py",import.meta.url).pathname
    const flags=["--project-id","t03-local","--project-canonical",project,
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
    const control={route:true,write:true,beforeCommit:undefined as undefined|(()=>void)}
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
          ||parsed.statement!=="Synthetic dependent concern"
          ||canonical(required)!==canonical([sourcePin]))unavailable()
        control.beforeCommit?.()
      }
    }
    return {root,db,store,path,original,sourcePin,expected,control,authority,
      close(){db.close(true);rmSync(root,{recursive:true,force:true})}}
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
