import { Database } from "bun:sqlite"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { canonical, digest, type LedgerRecord } from "../../src/model.js"
import { Store } from "../../src/store.js"
import { SemanticReaderUnavailable, type LocalResolvedLedgerPin } from "../../src/semantic-reader.js"
import { openState } from "../helpers/evaluator-execution-fixture.js"

export const actor = { session_id: "t03-author", agent: "author" }
export const signal = () => new AbortController().signal
export const pinOf = (store: Store, record: LedgerRecord): LocalResolvedLedgerPin => ({
  key: {kind:"ledger",store_id:store.reviews.storeID,session_id:record.session_id,record_id:record.id},
  revision:digest(record),representation:"ledger-original",resolution:{kind:"owner-key"},
})
export const dependency = (pin: LocalResolvedLedgerPin) => ({kind:"source",ref:{kind:"known",ref:{
  kind:"record",store_id:pin.key.store_id,session_id:pin.key.session_id,record_id:pin.key.record_id,revision:pin.revision
}}})
export const count = (db: Database) => (db.query("SELECT COUNT(*) AS n FROM ledger").get() as {n:number}).n
export const raw = (db: Database, id: string) => (db.query("SELECT data FROM ledger WHERE id=?").get(id) as {data:string}).data
export const unavailable = () => { throw new SemanticReaderUnavailable() }

// Use the real stopped paired promotion, not an inserted semantic row or an
// application version flag as a claim of production deployment isolation.
// This fixture is restricted to synthetic material; its owner callbacks are
// NOT a production host, provider, recipient, or executable-admission adapter.
export function prepareLocalProducer(registered=false) {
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
    const path=join(destination,"ledger.sqlite")
    return {root,path,project,stateHome,original,sourcePin}
  }catch(error){rmSync(root,{recursive:true,force:true});throw error}
}
export type PreparedLocalProducer=ReturnType<typeof prepareLocalProducer>
export function fixture(registered=false,prepared?:PreparedLocalProducer){
  const {root,path,project,stateHome,original,sourcePin}=prepared??prepareLocalProducer(registered)
  try{
    const db=new Database(path),store=new Store(db)
    if(store.reviews.storeID!==sourcePin.key.store_id)unavailable()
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
        if(!/^[a-f0-9]{64}$/.test(sha))unavailable()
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
