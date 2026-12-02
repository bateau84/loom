import { uid } from "./model.js"
import { SemanticReaderUnavailable, type LocalCandidateAuthority } from "./semantic-reader.js"
import type { Store } from "./store.js"
import { SemanticReadBudget, type SemanticReadLimits } from "./semantic-read-budget.js"

type Invocation=Readonly<{sessionID:string;agent:string;messageID:string;callID:string}>
type NativeReadRequest=Readonly<{
  action:"read";resources:readonly string[];sessionID:string;agent:string;
  source:Readonly<{type:"tool";messageID:string;id:string}>;
  metadata:Readonly<{purpose:"historical-engineering-evidence";recipient_session_id:string;view_sha256?:string}>
}>
/** Trusted owner composition only. No user-provided identity, resource,
 * effective limit, or foreground flag. The production foreground/audience
 * and full native retention owner is still unqualified (A02.6). A positive
 * controlled implementation must prove those separately. */
export type LedgerReadAuthority={
  readonly invocation:Invocation
  readonly limits:SemanticReadLimits
  readonly inventoryResources:readonly string[]
  assertRoute():void|Promise<void>
  assertAudience(request:NativeReadRequest):void|Promise<void>
  assertNative(request:NativeReadRequest):void|Promise<void>
  // Current actual owner identity/location and eligibility of the intended
  // disclosure/use, after discovery and before view or body matching.
  assertSession(sessionID:string):void|Promise<void>
}
type Domain=Readonly<{sessionID:string;resources:readonly string[]}>
const unavailable=():never=>{throw new SemanticReaderUnavailable()}
const distinct=(r:readonly string[])=>Object.freeze([...new Set(r)])
function recoverable(error:unknown){
  // Structured native error discriminants qualified in A02.2. Never read
  // private rule/resource diagnostics or infer allow from failed assertions.
  if(!error||typeof error!=="object"||!("_tag" in error)||error._tag!=="Tool.Error"||
    !("error" in error)||!error.error||typeof error.error!=="object"||!("_tag" in error.error))return false
  return error.error._tag==="Permission.BlockedError"||error.error._tag==="Permission.CorrectedError"
}
const discovery=(id:string)=>"loom:evidence:discover:session:"+encodeURIComponent(uid(id))
const view=(id:string,recipient:string)=>{
  const scope="session:"+encodeURIComponent(uid(id))
  return ["loom:evidence:inspect:"+scope+":view:engineering-history",
    "loom:evidence:disclose:"+scope+":view:engineering-history:recipient:"+encodeURIComponent(uid(recipient))]
}
function request(invocation:Invocation,resources:readonly string[],digest?:string):NativeReadRequest{
  return Object.freeze({action:"read",resources:distinct(resources),sessionID:invocation.sessionID,agent:invocation.agent,
    source:Object.freeze({type:"tool",messageID:invocation.messageID,id:invocation.callID}),
    metadata:Object.freeze({purpose:"historical-engineering-evidence",recipient_session_id:invocation.sessionID,
      ...(digest===undefined?{}:{view_sha256:digest})})})
}
/** The narrow, private first admission stage. Session domain success is not
 * admission of individual retained representations. No body/score/count or
 * public output is produced. The later record/dependency preflight and final
 * union reservation are required before matching. */
export async function admitCurrentLedgerDomains(store:Store,authority:LedgerReadAuthority,budget:SemanticReadBudget,
  scope:"current-location"|"current-session"="current-location",additionalCalls=0){
  budget.check()
  await authority.assertRoute();budget.check()
  const invocation=Object.freeze({...authority.invocation})
  uid(invocation.sessionID);uid(invocation.messageID);uid(invocation.callID)
  if(typeof invocation.agent!=="string"||!invocation.agent||!Number.isSafeInteger(additionalCalls)||additionalCalls<0||
    scope!=="current-location"&&scope!=="current-session")return unavailable()
  // No default common resource or location grant. The trusted owner provides
  // complete actual scope inventory and physical-file resources.
  const common=distinct(authority.inventoryResources)
  const assert=async(resources:readonly string[],stage:"common"|"source",units:number)=>{
    const req=request(invocation,resources)
    let refused=false
    await budget.permission(req.resources,stage,units,
      ()=>authority.assertAudience(req),async()=>{
        try{await authority.assertNative(req)}catch(error){
          budget.signal.throwIfAborted()
          if(!recoverable(error))throw error
          refused=true
        }
      })
    return !refused
  }
  if(!await assert(common,"common",0))return unavailable()
  const boundary=store.semanticLedgerInventory(scope==="current-session"?invocation.sessionID:undefined,budget.remainingInventory())
  budget.inventory(boundary.sessions.length)
  const ids=boundary.sessions
  const admitted:Domain[]=[]
  const independent=budget.canStage(2*ids.length+additionalCalls)
  if(!independent&&ids.length&&!budget.canStage(2+additionalCalls))return unavailable()
  const lookup=async(id:string)=>{budget.check();await authority.assertSession(id);budget.check()}
  const commit=(id:string)=>admitted.push(Object.freeze({sessionID:id,resources:distinct([discovery(id),...view(id,invocation.sessionID)])}))
  if(independent){
    for(const id of ids){
      if(!await assert([discovery(id)],"source",1))continue
      await lookup(id)
      if(!await assert(view(id,invocation.sessionID),"source",1))continue
      commit(id)
    }
  }else if(ids.length){
    if(!await assert(ids.map(discovery),"source",ids.length))return unavailable()
    for(const id of ids)await lookup(id)
    if(!await assert(ids.flatMap(id=>view(id,invocation.sessionID)),"source",ids.length))return unavailable()
    for(const id of ids)commit(id)
  }
  budget.check()
  // An old or copied domain object is not authority. No public token exists
  // yet; this result is private to the in-flight controlled composition.
  return Object.freeze({invocation,scope,storeID:boundary.storeID,location:boundary.location,
    through:boundary.through,asOf:boundary.asOf,common,domains:Object.freeze(admitted)})
}


/** Dormant T05 composition seam, not a registered tool route. The complete
 * local owner inventory is admitted before matching. The conservative
 * whole-record profile withholds unsupported units. Candidate records and
 * pins are internal material, not wire output. */
export async function prepareCurrentLedgerRead(store:Store,authority:LedgerReadAuthority&LocalCandidateAuthority,
  signal:AbortSignal,scope:"current-location"|"current-session",offers:number){
  const budget=new SemanticReadBudget(signal,authority.limits)
  const admitted=await admitCurrentLedgerDomains(store,authority,budget,scope)
  const plan=await store.stageSemanticLedgerCandidates(admitted,admitted.domains.map(d=>d.sessionID),budget,authority)
  // All admitted domains influence the completeness of this restricted
  // scope. No failed domain or optional owner enters the final union.
  const resources=distinct([...admitted.common,...admitted.domains.flatMap(d=>d.resources)])
  budget.reserveFinal(resources,offers)
  // Reserve each lane; this local whole-record reader only hydrates in the
  // significant lane. T05 owns ranking/traversal and the remaining lanes.
  budget.allocateLanes({significant:{candidates:97000,visits:2000},
    dependencies:{candidates:1000,visits:2000},subject:{candidates:1000,visits:2000},chronology:{candidates:1000,visits:2000}})
  const selected=plan.hydrate()
  let released=false
  const release=async(content:string,actualOffers:number)=>{
    if(released)return unavailable()
    released=true
    budget.check()
    await authority.assertRoute();budget.check()
    if(store.captureScope()!==admitted.location)return unavailable()
    for(const domain of admitted.domains){await authority.assertSession(domain.sessionID);budget.check()}
    await plan.revalidate();budget.check()
    // Any reduction in qualified delivery capacity invalidates this read.
    const current=authority.limits
    if(!current||current.maxResponseBytes<Buffer.byteLength(content,"utf8")||
      current.maxResponseLines<content.split("\n").length||current.maxResources<resources.length||
      current.maxResourceBytes<Buffer.byteLength(JSON.stringify(resources),"utf8"))return unavailable()
    await budget.final(resources,content,actualOffers,
      digest=>authority.assertAudience(request(admitted.invocation,resources,digest)),
      async digest=>{
        try{await authority.assertNative(request(admitted.invocation,resources,digest))}
        catch(error){signal.throwIfAborted();if(recoverable(error))return unavailable();throw error}
      })
    // No asynchronous source access after the final decision.
    signal.throwIfAborted()
    return content
  }
  return {budget,boundary:admitted,candidates:selected.candidates,material:selected.material,release}
}
