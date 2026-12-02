import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { Store } from "../src/store.js"
import { SemanticReaderUnavailable } from "../src/semantic-reader.js"
import { SemanticReadBudget } from "../src/semantic-read-budget.js"
import { admitCurrentLedgerDomains, prepareCurrentLedgerRead, type LedgerReadAuthority } from "../src/semantic-domain.js"

const invocation = { sessionID: "reader", agent: "general", messageID: "message", callID: "call" }
const common = ["fixture:authorized-inventory", "/fixture/ledger.sqlite"]
const limits = { maxResources: 902, maxResourceBytes: 1048576, maxResponseBytes: 32768, maxResponseLines: 1000 }
const signal = () => new AbortController().signal
const resource = (id:string) => "loom:evidence:discover:session:" + id
const refusal = () => ({_tag:"Tool.Error",error:{_tag:"Permission.BlockedError"}})
function fixture(ids:readonly string[]) {
  const db = new Database(":memory:")
  const store = new Store(db)
  for (const id of ids) store.record({session_id:id,agent:"author"},undefined,{kind:"result",statement:"Synthetic "+id})
  return {store,db}
}
function owner(denied:string[] = []) {
  const calls:string[][]=[],lookups:string[]=[],audiences:string[][]=[]
  const authority:LedgerReadAuthority={
    invocation,limits,inventoryResources:common,
    assertRoute(){},
    assertAudience(request){audiences.push([...request.resources])},
    assertNative(request){calls.push([...request.resources]);if(request.resources.some(r=>denied.includes(r)))throw refusal()},
    assertSession(id){lookups.push(id)}
  }
  return {authority,calls,lookups,audiences}
}

test("small independent actual Store inventory excludes a refused domain without staging its grants", async()=>{
  const f=fixture(["a","b","c"])
  try {
    const o=owner([resource("b")])
    const budget=new SemanticReadBudget(signal(),limits)
    const result=await admitCurrentLedgerDomains(f.store,o.authority,budget)
    expect(result.domains.map(d=>d.sessionID)).toEqual(["a","c"])
    expect(o.lookups).toEqual(["a","c"])
    expect(o.calls).toHaveLength(6)
    expect(o.audiences).toEqual(o.calls)
    expect(result.domains.flatMap(d=>d.resources)).not.toContain(resource("b"))
    expect(budget.accounting().permissionCalls).toBe(6)
  } finally {f.db.close()}
})
for (const n of [25,300]) test("complete "+n+" Session inventory uses exact same-stage group assertions",async()=>{
  const ids=Array.from({length:n},(_,i)=>"s"+String(i).padStart(3,"0"))
  const f=fixture(ids)
  try{
    const o=owner(),budget=new SemanticReadBudget(signal(),limits)
    const result=await admitCurrentLedgerDomains(f.store,o.authority,budget)
    expect(result.domains.map(d=>d.sessionID)).toEqual(ids)
    expect(o.calls.map(c=>c.length)).toEqual([2,n,2*n])
    const final=[...common,...result.domains.flatMap(d=>d.resources)]
    budget.reserveFinal(final,1)
    await budget.final(final,JSON.stringify({result:"synthetic"}),1,async()=>{},async()=>{})
    expect(budget.accounting().permissionCalls).toBe(4)
    expect(budget.accounting().permissionResources).toBe(4+6*n)
  }finally{f.db.close()}
})
test("large refused group supplies no independent decision and is never split",async()=>{
  const ids=Array.from({length:25},(_,i)=>"s"+String(i).padStart(3,"0"))
  const f=fixture(ids)
  try{
    const o=owner([resource(ids[7]!)])
    await expect(admitCurrentLedgerDomains(f.store,o.authority,new SemanticReadBudget(signal(),limits))).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(o.calls.map(c=>c.length)).toEqual([2,25])
    expect(o.lookups).toEqual([])
  }finally{f.db.close()}
})
test("unknown prompt audience performs no native assertion or Session lookup",async()=>{
  const f=fixture(["a"])
  try{
    const o=owner();o.authority.assertAudience=()=>{throw new SemanticReaderUnavailable()}
    await expect(admitCurrentLedgerDomains(f.store,o.authority,new SemanticReadBudget(signal(),limits))).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(o.calls).toEqual([])
    expect(o.lookups).toEqual([])
  }finally{f.db.close()}
})
test("terminal native refusal propagates without subsequent work",async()=>{
  const f=fixture(["a","b","c"])
  try{
    const o=owner(), terminal={_tag:"Tool.Error",error:{_tag:"Permission.DeclinedError"}}
    o.authority.assertNative=request=>{o.calls.push([...request.resources]);if(request.resources.includes(resource("a")))throw terminal}
    let observed:unknown
    try{await admitCurrentLedgerDomains(f.store,o.authority,new SemanticReadBudget(signal(),limits))}catch(error){observed=error}
    expect(observed).toBe(terminal)
    expect(o.calls).toHaveLength(2)
    expect(o.lookups).toEqual([])
  }finally{f.db.close()}
})
test("permission budget keeps final call and actual exact-set capacity reserved",async()=>{
  const b=new SemanticReadBudget(signal(),{...limits,maxResources:2})
  for(let i=0;i<23;i++)await b.permission(["x"],"common",0,async()=>{},async()=>{})
  expect(b.canStage(1)).toBe(false)
  b.reserveFinal(["x","y"],1)
  await expect(b.final(["x","z"],"{}",1,async()=>{},async()=>{})).rejects.toBeInstanceOf(SemanticReaderUnavailable)
  expect(b.accounting().permissionCalls).toBe(23)
})
test("final resource capacity and complete serialized delivery bounds are enforced before release",async()=>{
  const b=new SemanticReadBudget(signal(),{...limits,maxResources:2,maxResponseBytes:8})
  expect(()=>b.reserveFinal(["a","b","c"],1)).toThrow(SemanticReaderUnavailable)
  const c=new SemanticReadBudget(signal(),{...limits,maxResponseBytes:8})
  c.reserveFinal(["a"],1)
  await expect(c.final(["a"],"øøøøø",1,async()=>{},async()=>{})).rejects.toBeInstanceOf(SemanticReaderUnavailable)
  expect(c.accounting().permissionCalls).toBe(0)
})
test("cancellation after actual assertion prevents subsequent work and final release",async()=>{
  const ctl=new AbortController(),b=new SemanticReadBudget(ctl.signal,limits)
  const reason=new Error("cancel")
  await expect(b.permission(["a"],"common",0,async()=>{},async()=>{ctl.abort(reason)})).rejects.toBe(reason)
  expect(()=>b.reserveFinal(["a"],1)).toThrow(reason)
})


test("real local candidate preflight and final assertion exclude denied Session content",async()=>{
  const f=fixture(["a","b","c"])
  try{
    const o=owner([resource("b")])
    const checks:string[]=[]
    const read=await prepareCurrentLedgerRead(f.store,{...o.authority,assertBasis(key){checks.push(key.session_id)}},
      signal(),"current-location",0)
    expect(read.candidates.map(c=>c.record.session_id)).toEqual(["a","c"])
    expect(read.material.map(p=>p.key.session_id)).toEqual(["a","c"])
    expect(checks).toEqual(["a","c"])
    const content=JSON.stringify({result:read.candidates.map(c=>c.record.data.statement)})
    expect(await read.release(content,0)).toBe(content)
    expect(o.calls.at(-1)).not.toContain(resource("b"))
    expect(o.calls.at(-1)).toContain(resource("a"))
    expect(o.calls.at(-1)).toContain(resource("c"))
  }finally{f.db.close()}
})
test("revoked final authorization does not release the old view",async()=>{
  const f=fixture(["a"])
  try{
    const o=owner()
    let final=false
    const read=await prepareCurrentLedgerRead(f.store,{...o.authority,assertBasis(){},
      assertNative(request){if(request.metadata.view_sha256){final=true;throw refusal()}}},signal(),"current-location",0)
    await expect(read.release("{}",0)).rejects.toBeInstanceOf(SemanticReaderUnavailable)
    expect(final).toBe(true)
    await expect(read.release("{}",0)).rejects.toBeInstanceOf(SemanticReaderUnavailable)
  }finally{f.db.close()}
})
