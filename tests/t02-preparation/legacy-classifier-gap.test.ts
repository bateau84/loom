import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { Store } from "../../src/store.js"

test("M05-01 genuine arbitrary legacy fields remain available after exact classification", async()=>{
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
    const before=legacy.records({action_id:action.id,limit:2})
    const rows=db.query("SELECT * FROM ledger ORDER BY seq").all()
    const candidate=new Store(db)
    expect(candidate.records({action_id:action.id,limit:2})).toEqual(before)
    expect(candidate.records({action_id:action.id,limit:2,projection:"metadata"}).items.map(item=>item.id)).toEqual(before.items.map((item:{id:string})=>item.id))
    expect(db.query("SELECT * FROM ledger ORDER BY seq").all()).toEqual(rows)
    expect(db.query("SELECT * FROM ledger_semantic_classification").all()).toEqual([])
    const peer=new Database(join(root,"ledger.sqlite"))
    try{
      const historical=new LegacyStore(peer)
      const appended=historical.append({action_id:action.id,session_id,agent,kind:"result",data:{statement:"Actual old writer after install",evidence_ids:[],artifact_refs:[]}})
      expect(candidate.records({action_id:action.id,record_id:appended.id,projection:"fields",fields:["statement"]}).items[0]?.data).toEqual({statement:"Actual old writer after install"})
      expect(new Store(peer).records({action_id:action.id,limit:2})).toEqual(before)
    }finally{peer.close()}
    console.log("M05-01 positive arbitrary-field legacy and historical writer comparison")
  }finally{db.close();rmSync(root,{recursive:true,force:true})}
})
