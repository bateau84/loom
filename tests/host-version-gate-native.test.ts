import { expect, test } from "bun:test"
import { QUALIFIED_OPENCODE_HOST } from "../src/host-version.js"
import { nativeLedgerReadAuthority, type NativeLedgerReadOwner } from "../src/semantic-native-read.js"
import { SemanticReaderUnavailable } from "../src/semantic-reader.js"
import { SemanticReadBudget } from "../src/semantic-read-budget.js"
import { Store } from "../src/store.js"
import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

// Exactly one qualified host; earlier and neighbouring versions fail closed.
test("the qualified OpenCode host is exactly 2.5.1 and separate from the plugin SDK", async () => {
  expect(QUALIFIED_OPENCODE_HOST).toBe("2.5.1")
  const pkg = await Bun.file(new URL("../package.json", import.meta.url)).json()
  expect(pkg.dependencies["@opencode/plugin"]).toBe("2.4.2")
})

function attempt(version: unknown) {
  const ctx = { app: { version } } as any
  const tc = { sessionID: "s", agent: "a", messageID: "m", id: "c", signal: new AbortController().signal }
  const deployment = { project_id: "p", workspace_id: null, directory: "/x", state_path: "/x/s" } as any
  return () => nativeLedgerReadAuthority(ctx, tc, {} as any, deployment, { instance: "i" } as any,
    {} as NativeLedgerReadOwner, new AbortController().signal)
}

test("native ledger read refuses every unqualified host version before composition", () => {
  for (const version of ["2.4.2", "2.5.0", "2.5.1-dev", "2.5.2", "", undefined])
    expect(attempt(version)).toThrow(SemanticReaderUnavailable)
  expect(attempt(QUALIFIED_OPENCODE_HOST)()).toHaveProperty("authority")
})

test("controlled source is bound to actual invocation and admitted before acquisition", async () => {
  const dir=mkdtempSync(join(tmpdir(),"loom-controlled-adapter-"))
  const db=new Database(join(dir,"state.sqlite")),store=new Store(db),controller=new AbortController()
  try {
    const directory=process.cwd(),state=store.captureScope()
    if(typeof state!=="string")throw new Error("expected file-backed store")
    const calls:string[]=[],keys=[{record:{kind:"ledger" as const,store_id:store.reviews.storeID,session_id:"author",record_id:"r"},revision:"rev",slot:0}]
    let generation=1
    const ctx={app:{version:QUALIFIED_OPENCODE_HOST},location:{project:{id:"p"},directory,workspaceID:null},
      permission:{assert:async()=>{calls.push("native")}}} as any
    const tc={sessionID:"s",agent:"a",messageID:"m",id:"c",signal:controller.signal}
    const owner={limits:{maxResources:902,maxResourceBytes:1048576,maxResponseBytes:32768,maxResponseLines:1000},
      assertInvocation(){},assertAudience(){calls.push("audience")},assertBasis(){},
      controlledTask:{eligible(actual:any,id:string){expect(actual.invocation.callID).toBe("c");expect(id).toBe(store.reviews.storeID);return true},
        async read(actual:any,id:string,keys:any,bound:any){calls.push("read");expect(actual.purpose).toBe("record-reference")
          expect(id).toBe(store.reviews.storeID);expect(keys).toHaveLength(1);expect(keys[0].record.record_id).toBe("r");expect(bound.maxBytes).toBeGreaterThan(0)
          return {value:{snapshot:{namespace:"n",task:"t",currentVersion:1,versions:[]},current:()=>generation===1},bytes:1}}}} as unknown as NativeLedgerReadOwner
    const native=nativeLedgerReadAuthority(ctx,tc,store,{project_id:"p",workspace_id:null,directory,state_path:state},
      {instance:"i"} as any,owner,controller.signal,"record-reference")
    const result=await native.authority.controlledTask!.read(keys,new SemanticReadBudget(native.signal,owner.limits))
    expect(result?.current()).toBe(true)
    generation++
    expect(result?.current()).toBe(false)
    expect(calls).toEqual(["audience","native","read"])
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})
