// Synthetic file-backed comparison using the exact historical Store writer.
import { Database } from "bun:sqlite"
import { mkdtempSync, copyFileSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { Store, type SQL } from "../../src/store.js"
const baseline=process.env.LOOM_T02_BASELINE
if(!baseline)throw new Error("Exact baseline required")
const {Store:LegacyStore}=await import(pathToFileURL(join(baseline,"src/store.ts")).href)
const root=mkdtempSync(join(tmpdir(),"loom-classification-measure-"))
const n=24000, table="ledger_semantic_classification", actor={session_id:"benchmark",agent:"author"}
const measure=<T>(fn:()=>T)=>{const start=performance.now(), value=fn();return {value,ms:performance.now()-start}}
// Instrument the actual owner transaction, not a substitute SQLite workload.
function measuredOpen(db:Database){
  let acquired=0, acquire_ms=0, hold_ms=0, release_ms=0, transactions=0
  const sql:SQL={prepare(text){return db.prepare(text)},exec(text){
    if(text==="BEGIN IMMEDIATE"){
      const start=performance.now();db.exec(text);acquired=performance.now()
      acquire_ms+=acquired-start;transactions++;return
    }
    if(text==="COMMIT"||text==="ROLLBACK"){
      const start=performance.now();db.exec(text);const end=performance.now()
      hold_ms+=end-acquired;release_ms+=end-start;return
    }
    db.exec(text)
  }}
  const start=performance.now(), store=new Store(sql), total_ms=performance.now()-start
  if(transactions!==1||hold_ms<release_ms||total_ms<acquire_ms+hold_ms)throw new Error("Invalid measured owner transaction")
  return {store,total_ms,acquire_ms,hold_ms,release_ms,transactions}
}
function append(store:Store,count:number,offset:number){
  for(let i=0;i<count;i++)store.append({...actor,kind:"result",data:{statement:"Ordinary "+(offset+i),legacy_capture_note:"Literal \\u0041 escape",evidence_ids:[],artifact_refs:[]}})
}
try{
  const original=join(root,"legacy.sqlite"),db=new Database(original),old=new LegacyStore(db)
  const baseBatch=measure(()=>{db.exec("BEGIN IMMEDIATE");append(old,n,0);db.exec("COMMIT")}).ms
  const baseSingle=measure(()=>append(old,100,n)).ms
  const baseComparableBatch=measure(()=>{db.exec("BEGIN IMMEDIATE");append(old,1000,n+100);db.exec("COMMIT")}).ms
  const originalPage=old.records({session_id:actor.session_id,limit:50})
  const engine=db.query("SELECT sqlite_version() AS version,sqlite_source_id() AS source").get()
  db.close()
  const candidatePath=join(root,"candidate.sqlite");copyFileSync(original,candidatePath)
  const candidateDB=new Database(candidatePath),rssBefore=process.memoryUsage().rss
  const installed=measuredOpen(candidateDB),store=installed.store
  const cleanPages=candidateDB.query("PRAGMA page_count").get()
  const basePages=new Database(original,{readonly:true})
  const legacyPages=basePages.query("PRAGMA page_count").get();basePages.close()
  const rssAfter=process.memoryUsage().rss
  if(JSON.stringify(store.records({session_id:actor.session_id,limit:50}))!==JSON.stringify(originalPage))throw new Error("Legacy page changed")
  const oldAfter=new LegacyStore(candidateDB)
  const oldSingleAfter=measure(()=>append(oldAfter,100,n+100)).ms
  const oldBatchAfter=measure(()=>{candidateDB.exec("BEGIN IMMEDIATE");append(oldAfter,1000,n+200);candidateDB.exec("COMMIT")}).ms
  const candidateSingle=measure(()=>append(store,100,n+1200)).ms
  const candidateBatch=measure(()=>{candidateDB.exec("BEGIN IMMEDIATE");append(store,1000,n+1300);candidateDB.exec("COMMIT")}).ms
  const cleanRead=measure(()=>{for(let i=0;i<100;i++)store.records({session_id:actor.session_id,limit:50,projection:"metadata"})}).ms
  const plan=candidateDB.query("EXPLAIN QUERY PLAN SELECT 1 FROM "+table+" WHERE session_id=? AND seq<=? LIMIT 1").all(actor.session_id,n)
  const cleanCount=candidateDB.query("SELECT count(*) AS n FROM "+table).get()
  const derivedSize=()=>candidateDB.query("SELECT name,count(*) AS pages,sum(pgsize) AS bytes FROM dbstat WHERE name LIKE 'ledger_semantic_classification%' OR name='sqlite_autoindex_ledger_semantic_classification_1' GROUP BY name ORDER BY name").all()
  const cleanDerivedSize=derivedSize()
  // Add sparse affected rows in a different permitted root, not a real writer.
  const put=candidateDB.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,NULL,?,'result',?)")
  candidateDB.exec("BEGIN")
  for(let i=0;i<240;i++)put.run("synthetic-"+i,"affected-other",JSON.stringify({data:{semantic_v1:null}}))
  candidateDB.exec("COMMIT")
  const sparseRead=measure(()=>{for(let i=0;i<100;i++)store.records({session_id:actor.session_id,limit:50,projection:"metadata"})}).ms
  const affectedRead=measure(()=>{for(let i=0;i<100;i++){let refused=false;try{store.records({session_id:"affected-other",limit:1})}catch(e){if(!String(e).includes("Semantic material unavailable"))throw e;refused=true}if(!refused)throw new Error("affected root disclosed")}}).ms
  const sparseCount=candidateDB.query("SELECT count(*) AS n FROM "+table).get()
  const sparseDerivedSize=derivedSize()
  const reopened=measuredOpen(candidateDB),restart=reopened.total_ms
  candidateDB.close()
  const size=statSync(candidatePath).size
  console.log("M05_COST "+JSON.stringify({engine,records:n,baseBatch,baseSingle,baseComparableBatch,cleanPages,legacyPages,install_ms:installed.total_ms,install_lock_acquire_ms:installed.acquire_ms,install_lock_hold_ms:installed.hold_ms,install_lock_release_ms:installed.release_ms,restart_lock_acquire_ms:reopened.acquire_ms,restart_lock_hold_ms:reopened.hold_ms,restart_lock_release_ms:reopened.release_ms,lock_profile:"uncontended single owner",rss_delta_bytes:rssAfter-rssBefore,oldSingleAfter,oldBatchAfter,candidateSingle,candidateBatch,cleanRead,sparseRead,affectedRead,plan,cleanCount,sparseCount,cleanDerivedSize,sparseDerivedSize,restart_ms:restart,candidate_file_bytes:size,baseline_file_bytes:statSync(original).size}))
}finally{rmSync(root,{recursive:true,force:true})}
