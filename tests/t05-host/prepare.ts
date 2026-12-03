/** Disposable installed-test preparation only. Stop the identity probe first;
 * use the real paired backup/promotion rather than changing user_version. */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { digest } from "../../src/model.js"
import { openState } from "../helpers/evaluator-execution-fixture.js"
const root=process.argv[2]!,stateHome=process.argv[3]!
const location=JSON.parse(readFileSync(join(root,"location.json"),"utf8")) as {directory:string;project_id:string;canonical:string}
const scope=digest({project:location.project_id,canonical:location.canonical})
const source=join(root,"legacy",scope),backup=join(root,"backup"),parent=join(stateHome,"loom","actions-v1"),destination=join(parent,scope)
mkdirSync(parent,{recursive:true,mode:0o700})
const state=openState(source),storeID=state.store.reviews.storeID
state.close()
const script=new URL("../../tools/learning-state-backup.py",import.meta.url).pathname
const flags=["--project-id",location.project_id,"--project-canonical",location.canonical,
  "--loom-revision","8fa6a779c994a7e2652f3c1be5c709db7fe32337","--package-version","2.0.0-alpha.1"]
for(const args of [["backup","--source-dir",source,"--backup-dir",backup],["promote-v3","--source-dir",source,"--backup-dir",backup,"--destination-dir",destination]]){
  const r=Bun.spawnSync(["python3",script,...args,...flags],{env:{...process.env,LOOM_WRITERS_STOPPED:"yes"},stdout:"pipe",stderr:"pipe"})
  if(r.exitCode!==0)throw Error(r.stderr.toString()+r.stdout.toString())
}
writeFileSync(join(root,"prepared.json"),JSON.stringify({storeID,path:join(destination,"ledger.sqlite")}),{mode:0o600})
