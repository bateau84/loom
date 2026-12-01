import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { Store } from "../../src/store.js"

test("M05 remaining structural discriminator: arbitrary genuine legacy fields can exhaust the conservative candidate budget (known gap)", async()=>{
  const baseline=process.env.LOOM_T02_BASELINE
  if(!baseline)throw new Error("Exact legacy checkout required")
  const {Store:LegacyStore}=await import(pathToFileURL(join(baseline,"src/store.ts")).href)
  const root=mkdtempSync(join(tmpdir(),"loom-legacy-classifier-gap-"))
  const db=new Database(join(root,"ledger.sqlite"))
  try{
    const legacy=new LegacyStore(db)
    const session_id="legacy-owner",agent="author"
    const actor={session_id,agent}
    const action=legacy.create("Genuine legacy originals","Ordinary nonsemantic capture",actor)
    db.exec("BEGIN IMMEDIATE")
    for(let i=0;i<2101;i++)legacy.append({action_id:action.id,session_id,agent,kind:"result",
      data:{statement:"Ordinary historical original",legacy_capture_note:"Literal \\u0041 escape "+i,evidence_ids:[],artifact_refs:[],verification:"agent-reported; not independently validated by Loom"}})
    db.exec("COMMIT")
    expect(legacy.records({action_id:action.id,limit:2}).items).toHaveLength(2)
    const candidate=new Store(db)
    expect(()=>candidate.records({action_id:action.id,limit:2,projection:"metadata"})).toThrow(/unavailable/i)
    console.log("M05 KNOWN GAP: 2101 arbitrary genuine legacy payload values still exceed conservative candidate budget; not a compatibility pass.")
  }finally{db.close();rmSync(root,{recursive:true,force:true})}
})
