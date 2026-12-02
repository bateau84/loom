import { uid, canonical } from "./model.js"
import type { SemanticAcknowledgements, SemanticInvocation, LocalReadSelection, LocalReadIntent } from "./semantic-ack.js"
import { SemanticReaderUnavailable, type LocalCandidateAuthority } from "./semantic-reader.js"
import type { Store } from "./store.js"
import { SemanticReadBudget, type SemanticReadLimits } from "./semantic-read-budget.js"

export type LedgerReadInvocation=Readonly<{sessionID:string;agent:string;messageID:string;callID:string}>
type Invocation=LedgerReadInvocation
export type NativeReadRequest=Readonly<{
  action:"read";resources:readonly string[];sessionID:string;agent:string;
  source:Readonly<{type:"tool";messageID:string;id:string}>;
  metadata:Readonly<{purpose:"historical-engineering-evidence";recipient_session_id:string;view_sha256?:string}>
}>
/** Trusted owner composition only. No user-provided identity, resource,
 * effective limit, or foreground flag. The production foreground/audience
 * and full native retention owner is still unqualified (A02.6). A positive
 * controlled implementation must prove those separately. */
export type LocalReadScope="current-location"|"current-session"|Readonly<{kind:"domains";domains:readonly Readonly<{kind:"session";session_id:string}>[]}>
/** Decode only supported local scope. External/domain owner support is T06/T07;
 * a mixed explicit domain list is not silently narrowed to its local subset. */
export function localReadScope(input:unknown):LocalReadScope{
  if(input==="current-location"||input==="current-session")return input
  if(!input||typeof input!=="object"||Array.isArray(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))return unavailable()
  const value=input as Record<string,unknown>
  if((value.kind==="current-location"||value.kind==="current-session")&&Object.keys(value).length===1)return value.kind
  if(value.kind!=="domains"||Object.keys(value).length!==2||!Array.isArray(value.domains)||!value.domains.length||value.domains.length>8)return unavailable()
  const ids=new Set<string>(),domains:Readonly<{kind:"session";session_id:string}>[]=[]
  for(const domain of value.domains){
    if(!domain||typeof domain!=="object"||Array.isArray(domain)||![Object.prototype,null].includes(Object.getPrototypeOf(domain))||
      Object.keys(domain).length!==2||domain.kind!=="session")return unavailable()
    let id:string
    try{id=uid(domain.session_id,"source Session")}catch{return unavailable()}
    if(ids.has(id))return unavailable()
    ids.add(id);domains.push(Object.freeze({kind:"session",session_id:id}))
  }
  domains.sort((left,right)=>left.session_id.localeCompare(right.session_id))
  return Object.freeze({kind:"domains",domains:Object.freeze(domains)})
}
export type LedgerReadAuthority={
  readonly invocation:Invocation
  readonly limits:SemanticReadLimits
  readonly inventoryResources:readonly string[]
  assertRoute():void|Promise<void>
  assertInventory?(scope:LocalReadScope):void|Promise<void>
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
  requested:LocalReadScope="current-location",additionalCalls=0,pinned?:LocalReadSelection){
  const scope=localReadScope(requested)
  budget.check()
  await authority.assertRoute();budget.check()
  const invocation=Object.freeze({...authority.invocation})
  uid(invocation.sessionID);uid(invocation.messageID);uid(invocation.callID)
  if(typeof invocation.agent!=="string"||!invocation.agent||!Number.isSafeInteger(additionalCalls)||additionalCalls<0||
    !scope)return unavailable()
  // No default common resource or location grant. The trusted owner provides
  // complete actual scope inventory and physical-file resources.
  const common=distinct(authority.inventoryResources)
  if(pinned&&(canonical(pinned.scope)!==canonical(scope)||canonical(common)!==canonical(pinned.resources.slice(0,common.length))||
    pinned.storeID!==store.reviews.storeID))return unavailable()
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
  if(authority.assertInventory){await authority.assertInventory(scope);budget.check()}
  if(!await assert(common,"common",0))return unavailable()
  const boundary=pinned?{storeID:pinned.storeID,location:store.captureScope(),through:pinned.through,asOf:pinned.asOf,sessions:pinned.sessions}:
    store.semanticLedgerInventory(scope==="current-session"?[invocation.sessionID]:typeof scope==="object"?scope.domains.map(d=>d.session_id):undefined,budget.remainingInventory())
  budget.inventory(boundary.sessions.length)
  const ids=boundary.sessions
  const admitted:Domain[]=[]
  const independent=budget.canStage(2*ids.length+additionalCalls)
  if(!independent&&ids.length&&!budget.canStage(2+additionalCalls))return unavailable()
  const lookup=async(id:string)=>{budget.check();await authority.assertSession(id);budget.check()}
  const commit=(id:string)=>admitted.push(Object.freeze({sessionID:id,resources:distinct([discovery(id),...view(id,invocation.sessionID)])}))
  if(independent){
    for(const id of ids){
      if(!await assert([discovery(id)],"source",1)){if(pinned)return unavailable();continue}
      await lookup(id)
      if(!await assert(view(id,invocation.sessionID),"source",1)){if(pinned)return unavailable();continue}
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
  signal:AbortSignal,scope:LocalReadScope,offers:number,pinned?:LocalReadSelection){
  const budget=new SemanticReadBudget(signal,authority.limits)
  const admitted=await admitCurrentLedgerDomains(store,authority,budget,scope,0,pinned)
  const plan=await store.stageSemanticLedgerCandidates(admitted,admitted.domains.map(d=>d.sessionID),budget,authority)
  // All admitted domains influence the completeness of this restricted
  // scope. No failed domain or optional owner enters the final union.
  const resources=distinct([...admitted.common,...admitted.domains.flatMap(d=>d.resources)])
  if(pinned&&canonical(resources)!==canonical(pinned.resources))return unavailable()
  budget.reserveFinal(resources,offers)
  // Reserve each lane; this local whole-record reader only hydrates in the
  // significant lane. T05 owns ranking/traversal and the remaining lanes.
  budget.allocateLanes({significant:{candidates:97000,visits:2000},
    dependencies:{candidates:1000,visits:2000},subject:{candidates:1000,visits:2000},chronology:{candidates:1000,visits:2000}})
  const selected=plan.hydrate()
  if(pinned&&canonical(selected.material)!==canonical(pinned.material))return unavailable()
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
    if(!current||[current.maxResources,current.maxResourceBytes,current.maxResponseBytes,current.maxResponseLines].some(n=>!Number.isSafeInteger(n)||n<1)||
      current.maxResponseBytes<Buffer.byteLength(content,"utf8")||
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
  return {budget,boundary:admitted,candidates:selected.candidates,material:selected.material,resources,release}
}


function verifyRecipient(registry:SemanticAcknowledgements,invocation:SemanticInvocation,authority:LedgerReadAuthority){
  const actual=authority.invocation
  if(invocation.store_instance_id!==registry.instance||invocation.actor.session_id!==actual.sessionID||
    invocation.actor.agent!==actual.agent||invocation.message_id!==actual.messageID||invocation.call_id!==actual.callID)return unavailable()
}
type PreparedLocalRead=Awaited<ReturnType<typeof prepareCurrentLedgerRead>>
type LocalProjector=(read:PreparedLocalRead)=>Readonly<{
  ordered:readonly Readonly<{pin:PreparedLocalRead["material"][number];role:string}>[];
  intents:readonly LocalReadIntent[];
  serialize(tokens:readonly string[]):string
}>
/** Trusted local projector integration. Reserve actual registry capacity
 * before matching; stage immutable bindings with the complete computation
 * basis; publish atomically only after the exact serialized final assertion.
 * No public history operation is registered by this change. */
export async function executeLocalReadSelection(store:Store,registry:SemanticAcknowledgements,invocation:SemanticInvocation,
  authority:LedgerReadAuthority&LocalCandidateAuthority,signal:AbortSignal,scope:LocalReadScope,
  question:string,offers:number,project:LocalProjector){
  signal.throwIfAborted();verifyRecipient(registry,invocation,authority)
  if(typeof question!=="string"||!question.trim()||question.length>8000)return unavailable()
  const reservation=registry.reserve(invocation,offers)
  try{
    const read=await prepareCurrentLedgerRead(store,authority,signal,scope,offers)
    const view=project(read)
    read.budget.check()
    const ordered=view.ordered.map(member=>{
      const match=read.candidates.find(c=>canonical(c.pin)===canonical(member.pin))
      if(!match||typeof member.role!=="string"||!member.role)return unavailable()
      return {pin:match.pin,role:member.role,basis:match.basis}
    })
    const selection:LocalReadSelection={question,scope:read.boundary.scope,storeID:read.boundary.storeID,through:read.boundary.through,
      asOf:read.boundary.asOf,sessions:read.boundary.domains.map(d=>d.sessionID),resources:read.resources,
      material:read.material,ordered}
    const staged=registry.stageLocalSelection(reservation,selection,view.intents)
    const content=view.serialize(staged.tokens)
    await read.release(content,staged.tokens.length)
    signal.throwIfAborted()
    staged.publish()
    return content
  }finally{registry.release(reservation)}
}
/** A validated local binding names exactly its previous computation domain.
 * Fresh current authority is mandatory for every required Session, and all
 * pinned material must still match. No new domain or record outside its
 * append boundary can silently replace the old basis. The consumer obtains
 * only newly authorized material and must perform its own final release. */
export async function resumeLocalReadSelection(store:Store,registry:SemanticAcknowledgements,invocation:SemanticInvocation,
  authority:LedgerReadAuthority&LocalCandidateAuthority,signal:AbortSignal,token:string,purpose:LocalReadIntent["purpose"]){
  signal.throwIfAborted();verifyRecipient(registry,invocation,authority)
  // Invalid token, wrong recipient or purpose fails before any source lookup.
  const borrowed=registry.borrowLocalSelection(invocation,token,purpose)
  try{
    const {selection,intent}=borrowed.binding
    const read=await prepareCurrentLedgerRead(store,authority,signal,selection.scope,0,selection)
    if(!borrowed.current())return unavailable()
    return {read:{...read,release:async(content:string,offers:number)=>{
      if(!borrowed.current())return unavailable()
      const result=await read.release(content,offers)
      if(!borrowed.current())return unavailable()
      return result
    }},selection,intent,releaseBinding:borrowed.release}
  }catch(error){borrowed.release();throw error}
}
