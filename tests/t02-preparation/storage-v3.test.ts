import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createHash, randomUUID } from "node:crypto"
import { Store } from "../../src/store.js"
import { canonical, digest, type LedgerRecord } from "../../src/model.js"
import { openState } from "../helpers/evaluator-execution-fixture.js"

const sha = (v: Uint8Array) => createHash("sha256").update(v).digest("hex")
const actor = {session_id:"storage-owner",agent:"author"}
const tool = new URL("../../tools/learning-state-backup.py",import.meta.url).pathname
const revision = "673ebbfbb82170e7683a337bfc4e63d300fa1120"
const run = (args: string[]) => Bun.spawnSync(args,{env:{...process.env,LOOM_WRITERS_STOPPED:"yes"},stdout:"pipe",stderr:"pipe"})
const good = (r: ReturnType<typeof run>) => { if(r.exitCode!==0) throw new Error(r.stderr.toString()+"\n"+r.stdout.toString()); return r }
const fileSet = (p: string) => Object.fromEntries(readdirSync(p).sort().map(name=>[name,sha(readFileSync(join(p,name)))]))
const version = (path: string) => { const db=new Database(join(path,"ledger.sqlite"),{readonly:true});try{return db.query("PRAGMA user_version").get()}finally{db.close()} }
const oldRead = (root:string,path:string,read:boolean) => run([process.execPath,"-e",`import {Database} from "bun:sqlite";import {Store} from ${JSON.stringify(join(root,"src/store.ts"))}; const db=new Database(${JSON.stringify(join(path,"ledger.sqlite"))});try{const store=new Store(db); if(${read})console.log(JSON.stringify(store.records({session_id:"storage-owner"})));}finally{db.close()}`])
const oldRoots = () => [process.env.LOOM_T02_BASELINE,process.env.LOOM_T02_REVIEWED].map(path=>{
  if(!path || !existsSync(join(path,"src/store.ts")))throw new Error("Exact historical checkouts required")
  return path
})
test("F01 F06 F07 F08 F09 F10 F11: real paired dormant promotion, old binaries, protected restore and legacy recovery",async()=>{
  const roots=oldRoots(), root=realpathSync(mkdtempSync(join(tmpdir(),"loom-v3-conformance-")))
  try {
    const project=join(root,"project");mkdirSync(project)
    const scope=digest({project:"t02-v3",canonical:project}), source=join(root,"source",scope)
    const f=openState(source)
    const legacy=f.store.record(actor,undefined,{kind:"result",statement:"Independent pre-enrichment original"})
    const storeID=f.store.reviews.storeID
    const learned=await f.learning.automatic.run(actor.session_id,async()=>{},new AbortController().signal)
    expect(learned.state).toBe("complete");expect(learned.batch_id).toBeString()
    const frozen=canonical(f.learning.automatic.history.report(learned.batch_id!,actor.session_id))
    f.close()
    const sourceBefore=fileSet(source)
    const legacyBackup=join(root,"legacy-backup")
    const flags=["--project-id","t02-v3","--project-canonical",project,"--loom-revision",revision,"--package-version","2.0.0-alpha.1"]
    good(run(["python3",tool,"backup","--source-dir",source,"--backup-dir",legacyBackup,...flags]))
    const legacyBefore=fileSet(legacyBackup)
    const protectedParent=join(root,"protected");mkdirSync(protectedParent,{mode:0o700})
    const active=join(protectedParent,scope)
    const promote = (from: string, destination: string) =>
      ["promote-v3","--source-dir",from,"--backup-dir",legacyBackup,"--destination-dir",destination,...flags]
    // F02/F03: actual baseline Store reads v2 and pauses before initialization.
    // Test on another copy, not the preserved source/recovery set.
    const blockedParent=join(root,"old-open");mkdirSync(blockedParent)
    const blockedSource=join(blockedParent,scope);cpSync(source,blockedSource,{recursive:true})
    const ready=join(root,"old-open-ready")
    const old= Bun.spawn([process.execPath,"-e",`import {Database} from "bun:sqlite";import {Store} from ${JSON.stringify(join(roots[0]!,"src/store.ts"))};import {writeFileSync} from "node:fs";
      const db=new Database(${JSON.stringify(join(blockedSource,"ledger.sqlite"))});
      const sql={exec:s=>db.exec(s),prepare(s){const stmt=db.prepare(s);return {get(...args){const value=stmt.get(...args);if(s==="PRAGMA user_version"){writeFileSync(${JSON.stringify(ready)},JSON.stringify(value));Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0)}return value},all:(...a)=>stmt.all(...a),run:(...a)=>stmt.run(...a)}}};new Store(sql);`],{stdout:"ignore",stderr:"pipe"})
    try{
      const deadline=Date.now()+4000
      while(!existsSync(ready)){if(Date.now()>deadline)throw new Error("Old initializer did not reach actual version read");await Bun.sleep(5)}
      expect(JSON.parse(readFileSync(ready,"utf8"))).toEqual({user_version:2})
      const refused=run(["python3",tool,...promote(blockedSource,active)])
      expect(refused.exitCode).not.toBe(0)
      expect(refused.stderr.toString()).toContain("existing state connection is still open")
      expect(existsSync(active)).toBe(false)
    }finally{old.kill("SIGKILL");await old.exited}
    // The stopped original is unchanged; a failed attempt never publishes a
    // destination. A real deployment must prevent new process admission too.
    good(run(["python3",tool,...promote(source,active)]))
    expect(version(active)).toEqual({user_version:3})
    expect(fileSet(source)).toEqual(sourceBefore)
    expect(fileSet(legacyBackup)).toEqual(legacyBefore)
    // Interrupt the real promotion subprocess at both sides of the SQLite
    // durable commit. These are protected staging copies, never published.
    for(const phase of ["before","after"]){
      const parent=join(protectedParent,"crash-"+phase);mkdirSync(parent,{mode:0o700})
      const destination=join(parent,scope)
      const crash=run(["python3","-c",`import importlib.util,os,pathlib,sqlite3,sys
tool,phase,destination=sys.argv[1:4]
spec=importlib.util.spec_from_file_location("promotion_under_test",tool)
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
original=sqlite3.connect
target=(pathlib.Path(destination)/"ledger.sqlite").as_uri()+"?mode=rw"
class Interrupted(sqlite3.Connection):
 def commit(self):
  if phase=="before": os._exit(71)
  super().commit();os._exit(72)
def connect(path,*args,**kwargs):
 if path==target: kwargs["factory"]=Interrupted
 return original(path,*args,**kwargs)
sqlite3.connect=connect
sys.argv=[tool]+sys.argv[4:]
module.main()
`,tool,phase,destination,...promote(source,destination)])
      expect(crash.exitCode).toBe(phase==="before"?71:72)
      expect(version(destination)).toEqual({user_version:phase==="before"?2:3})
      expect(crash.stdout.toString()).not.toContain("PROMOTION VERIFIED")
      expect(fileSet(source)).toEqual(sourceBefore);expect(fileSet(legacyBackup)).toEqual(legacyBefore)
    }
    const state=openState(active)
    const original={id:randomUUID(),...actor,created_at:new Date().toISOString(),kind:"result",data:{
      statement:"PRIVATE SYNTHETIC UNKNOWN SEMANTIC",artifact_refs:[],evidence_ids:[],verification:"agent-reported; not independently validated by Loom",
      semantic_v1:{version:99}
    }} as LedgerRecord
    const retainedPin={key:{kind:"ledger",store_id:storeID,session_id:legacy.session_id,record_id:legacy.id},revision:digest(legacy),representation:"ledger-original",resolution:{kind:"owner-key"}}
    const normalized: LedgerRecord={id:randomUUID(),...actor,created_at:new Date().toISOString(),kind:"result",data:{statement:"Normalized retained dependency",artifact_refs:[],evidence_ids:[],verification:"agent-reported; not independently validated by Loom",semantic_v1:{version:1,additional:[],statement:{scope:{subjects:[],conditions:null,proposition:null},evidence:[],relations:[],limitations:[],open_questions:[],next_discriminating_check:null,checks:[],authority:null,applicability:[],dependencies:{qualification:"identified",required:[{kind:"source",pin:retainedPin}]}}}}}
    try{
      expect(state.store.reviews.storeID).toBe(storeID)
      expect(canonical(state.learning.automatic.history.report(learned.batch_id!,actor.session_id))).toBe(frozen)
      expect(state.store.records({session_id:actor.session_id,record_id:legacy.id}).items[0]?.data.statement).toBe(legacy.data.statement)
      // Fixture bypasses the disabled producer, never a production write.
      for(const row of [original,normalized])state.ledger.query("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)").run(row.id,null,actor.session_id,row.kind,canonical(row))
      expect(()=>state.store.records({session_id:actor.session_id,record_id:original.id})).toThrow(/unavailable/i)
      expect(()=>state.store.append({...actor,kind:"result",data:{statement:"not authorized",semantic_v1:{version:1}}})).toThrow(/unavailable/i)
      expect(state.ledger.query("PRAGMA user_version").get()).toEqual({user_version:3})
      expect(state.ledger.query("SELECT data FROM ledger WHERE id=?").get(original.id)).toEqual({data:canonical(original)})
    }finally{state.close()}
    const activeBefore=fileSet(active)
    for(const oldRoot of roots){
      // Opening SQLite itself can create sidecars even if the Store refuses
      // initialization. Keep the protected source unopened; use a disposable copy.
      const inspection=join(protectedParent,"old-reader-"+randomUUID())
      cpSync(active,inspection,{recursive:true})
      const before=sha(readFileSync(join(inspection,"ledger.sqlite")))
      const attempt=oldRead(oldRoot,inspection,false)
      expect(attempt.exitCode).not.toBe(0)
      expect(attempt.stderr.toString()).toContain("Unsupported Loom Action database version")
      expect(sha(readFileSync(join(inspection,"ledger.sqlite")))).toBe(before)
      expect(version(inspection)).toEqual({user_version:3})
    }
    expect(fileSet(active)).toEqual(activeBefore)
    const v3backup=join(protectedParent,"v3-backup")
    // Observe real copy locations without substituting the verifier or SQLite.
    // A v3 source must be checked before the first copy; all inspection roots
    // must be inside its protected parent, even with an ambient temp override.
    const ambient=join(root,"ambient-temp");mkdirSync(ambient,{mode:0o700})
    const instrumented=(args:string[])=>run(["python3","-c",`import importlib.util,os,pathlib,sys
tool,root,ambient=sys.argv[1:4]
spec=importlib.util.spec_from_file_location("backup_under_test",tool)
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
os.environ["TMPDIR"]=ambient
original=module.copy_files
def observed(src,dst,names):
 if not pathlib.Path(dst).resolve().is_relative_to(pathlib.Path(root)):
  raise AssertionError("protected copy escaped its inspection root")
 print("PROTECTED COPY",pathlib.Path(dst).name,flush=True)
 return original(src,dst,names)
module.copy_files=observed
sys.argv=[tool]+sys.argv[4:]
module.main()
`,tool,protectedParent,ambient,...args])
    const bad=join(active,"ledger.sqlite");chmodSync(bad,0o644)
    const refusedInspection=instrumented(["backup","--source-dir",active,"--backup-dir",v3backup,...flags])
    expect(refusedInspection.exitCode).not.toBe(0)
    expect(refusedInspection.stderr.toString()).toContain("Protected state")
    expect(refusedInspection.stdout.toString()).not.toContain("PROTECTED COPY")
    expect(existsSync(v3backup)).toBe(false)
    chmodSync(bad,0o600)
    expect(good(instrumented(["backup","--source-dir",active,"--backup-dir",v3backup,...flags])).stdout.toString()).toContain("PROTECTED COPY")
    expect(readdirSync(ambient)).toEqual([])
    const backupBefore=fileSet(v3backup)
    const v3restoreParent=join(protectedParent,"restored");mkdirSync(v3restoreParent,{mode:0o700})
    const restored=join(v3restoreParent,scope)
    good(instrumented(["restore","--backup-dir",v3backup,"--destination-dir",restored,...flags]))
    expect(readdirSync(ambient)).toEqual([])
    expect(fileSet(restored)).toEqual(activeBefore)
    for(const root of roots){
      const forbidden=join(protectedParent,"old-"+randomUUID());mkdirSync(forbidden,{mode:0o700})
      const refusal=run(["python3",join(root,"tools/learning-state-backup.py"),"restore","--backup-dir",v3backup,"--destination-dir",join(forbidden,scope),...flags])
      expect(refusal.exitCode).not.toBe(0);expect(refusal.stderr.toString()).toContain("Unsupported ledger.sqlite user_version=3")
      expect(existsSync(join(forbidden,scope))).toBe(false)
    }
    const compatible=openState(restored)
    try{
      expect(compatible.store.reviews.storeID).toBe(storeID)
      expect(compatible.ledger.query("PRAGMA user_version").get()).toEqual({user_version:3})
      for(const row of [original,normalized])expect(compatible.ledger.query("SELECT data FROM ledger WHERE id=?").get(row.id)).toEqual({data:canonical(row)})
      expect(canonical(compatible.learning.automatic.history.report(learned.batch_id!,actor.session_id))).toBe(frozen)
      expect(()=>compatible.store.records({session_id:actor.session_id})).toThrow(/unavailable/i)
    }finally{compatible.close()}
    for(const rootPath of roots){
      const recoveryParent=join(root,"recovery-"+randomUUID());mkdirSync(recoveryParent)
      const recovery=join(recoveryParent,scope)
      good(run(["python3",join(rootPath,"tools/learning-state-backup.py"),"restore","--backup-dir",legacyBackup,"--destination-dir",recovery,...flags]))
      expect(good(oldRead(rootPath,recovery,true)).stdout.toString()).toContain("Independent pre-enrichment original")
      expect(version(recovery)).toEqual({user_version:2})
    }
    expect(fileSet(active)).toEqual(activeBefore);expect(fileSet(v3backup)).toEqual(backupBefore)
    expect(fileSet(legacyBackup)).toEqual(legacyBefore)
    // Run actual promotion/backup/restore in a separate mount with a fixed
    // admitted executable and distinct unprivileged service identity.
    const witness=new URL("./protected-deployment-witness.py",import.meta.url).pathname
    expect(good(run(["python3",witness,tool,source,legacyBackup,scope,...flags])).stdout.toString())
      .toContain("Same-UID direct, symlink, proc-root, descriptor and namespace-entry refusal")
    expect(fileSet(source)).toEqual(sourceBefore)
    expect(fileSet(legacyBackup)).toEqual(legacyBefore)
    // F04 bounded OS witness: separate UID cannot open the protected file
    // through either direct or alternate symlink path, nor create a hardlink.
    // This does not qualify real deployment executable admission.
    const aliasParent=realpathSync(mkdtempSync(join(tmpdir(),"loom-v3-alias-")))
    try{
      chmodSync(aliasParent,0o777)
      const alias=join(aliasParent,"alias.sqlite");symlinkSync(join(active,"ledger.sqlite"),alias)
      good(run(["sudo","-n","-u","nobody","--","python3","-c",`import os,sqlite3,sys
for path in sys.argv[1:3]:
 try:
  sqlite3.connect("file:"+path+"?mode=ro",uri=True).execute("SELECT data FROM ledger").fetchone()
 except sqlite3.OperationalError: pass
 else: raise SystemExit("incompatible UID read protected data")
try: os.link(sys.argv[1],sys.argv[3])
except OSError: pass
else: raise SystemExit("created alternate hardlink")
print("F04 separate UID direct/alternate/hardlink refusal")
`,join(active,"ledger.sqlite"),alias,join(aliasParent,"hardlink.sqlite")]))
    }finally{rmSync(aliasParent,{recursive:true,force:true})}
  }finally{rmSync(root,{recursive:true,force:true})}
})


test("M05-06 actual pre-classification historical paired set restores exactly, then installs only approved derivation during promotion",async()=>{
  const [baseline]=oldRoots(),root=realpathSync(mkdtempSync(join(tmpdir(),"loom-m05-historical-recovery-")))
  try{
    const project=join(root,"project");mkdirSync(project)
    const scope=digest({project:"m05-old",canonical:project})
    const source=join(root,"source",scope),legacyBackup=join(root,"legacy-backup")
    const originalTool=join(baseline!,"tools/learning-state-backup.py")
    const producer=join(baseline!,"tests/helpers/evaluator-execution-fixture.ts")
    const output=good(run([process.execPath,"-e",`import {openState} from ${JSON.stringify(producer)};
      const state=openState(${JSON.stringify(source)});
      try {const record=state.store.record({session_id:"storage-owner",agent:"author"},undefined,{kind:"result",statement:"Historical no-object original"});
      console.log(JSON.stringify({record,store_id:state.store.reviews.storeID}));}finally{state.close()}`])).stdout.toString()
    const original=JSON.parse(output.trim())
    const before=fileSet(source)
    const flags=["--project-id","m05-old","--project-canonical",project,"--loom-revision",revision,"--package-version","2.0.0-alpha.1"]
    good(run(["python3",originalTool,"backup","--source-dir",source,"--backup-dir",legacyBackup,...flags]))
    const backupBefore=fileSet(legacyBackup)
    const restoreParent=join(root,"legacy-restored");mkdirSync(restoreParent)
    const restored=join(restoreParent,scope)
    good(run(["python3",tool,"restore","--backup-dir",legacyBackup,"--destination-dir",restored,...flags]))
    expect(fileSet(restored)).toEqual(before)
    const restoredDB=new Database(join(restored,"ledger.sqlite"),{readonly:true})
    try{expect(restoredDB.query("SELECT name FROM sqlite_schema WHERE name GLOB 'ledger_semantic_*'").all()).toEqual([])}finally{restoredDB.close()}
    const protectedParent=join(root,"protected");mkdirSync(protectedParent,{mode:0o700})
    const active=join(protectedParent,scope)
    good(run(["python3",tool,"promote-v3","--source-dir",source,"--backup-dir",legacyBackup,"--destination-dir",active,...flags]))
    expect(version(active)).toEqual({user_version:3})
    const candidate=openState(active)
    try{
      expect(candidate.store.reviews.storeID).toBe(original.store_id)
      expect(candidate.ledger.query("SELECT data FROM ledger WHERE id=?").get(original.record.id)).toEqual({data:canonical(original.record)})
      expect(candidate.ledger.query("SELECT * FROM ledger_semantic_classification").all()).toEqual([])
      expect(candidate.store.records({session_id:"storage-owner",record_id:original.record.id}).items[0]?.id).toBe(original.record.id)
    }finally{candidate.close()}
    expect(fileSet(source)).toEqual(before)
    expect(fileSet(legacyBackup)).toEqual(backupBefore)
    const newBackup=join(protectedParent,"new-backup")
    good(run(["python3",tool,"backup","--source-dir",active,"--backup-dir",newBackup,...flags]))
    const beforeBackup=fileSet(newBackup)
    // The manifest binds the exact new objects. An invalid derived set is
    // rejected even if all unrelated SQL and authoritative records survive.
    const bad=join(protectedParent,"corrupt-working-copy");cpSync(active,bad,{recursive:true})
    const invalid=new Database(join(bad,"ledger.sqlite"))
    invalid.exec("DROP TRIGGER ledger_semantic_classification_insert")
    invalid.close(true)
    const invalidParent=join(protectedParent,"invalid-source");mkdirSync(invalidParent,{mode:0o700})
    // Backup insists on the real project scope. Use a separate directory.
    const invalidSource=join(invalidParent,scope)
    cpSync(bad,invalidSource,{recursive:true})
    const rejected=run(["python3",tool,"backup","--source-dir",invalidSource,"--backup-dir",join(protectedParent,"bad-backup"),...flags])
    expect(rejected.exitCode).not.toBe(0)
    expect(rejected.stderr.toString()).toContain("semantic classification")
    expect(fileSet(newBackup)).toEqual(beforeBackup)
  }finally{rmSync(root,{recursive:true,force:true})}
})
