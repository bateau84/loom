import { uid, canonical, digest } from "./model.js"
import { semanticNativeReadRequest as request, isRecoverableSemanticReadRefusal as recoverable } from "./semantic-native-request.js"
import { assertLocalReturnedTargets, type SemanticAcknowledgements, type SemanticInvocation, type LocalReadSelection, type LocalReadIntent, type LocalReturnedTarget, type ExactReadIntent, type ExactReadOrigin, type PageRecordingPreparation } from "./semantic-ack.js"
import type { LocalWriteFinalizer } from "./semantic-record.js"
import { SemanticReaderUnavailable, SemanticReadInvalidated, localPin, isLedgerPin, type LocalCandidateAuthority, type LocalResolvedLedgerPin, type SemanticResolvedPin } from "./semantic-reader.js"
import { inspectLocalMeaning, claimPin } from "./semantic-meaning.js"
import type { Store } from "./store.js"
import { githubSemanticAccess, SourceGap, type ExternalOriginalTransport, type GitHubSemanticAccess, type GitHubResolvedPin, type GitHubCommitPin, type GitHubCIPin, type GitHubCIStage, type GitHubCIFrontier, validCIFrontier, FORWARD_ATTEMPT_PAIRS, type DocumentContinuityEvidence, type DocumentContinuity } from "./external-originals.js"
import { isDocumentPin, type GitHubDocumentPin } from "./semantic-github-pin.js"
import { SemanticReadBudget, SEMANTIC_READ_LIMITS, futureReadFits, type SemanticReadLimits, type LaneAllocation, type SemanticAdmission } from "./semantic-read-budget.js"
import { controlledBasisDigest, evaluateControlledPortion, type ControlledPortionHistory } from "./controlled-evaluator.js"
import { validatePublicEvents, type ControlledPublicEvent } from "./controlled-public-events.js"
import type { LocalClaimKey } from "./semantic-meaning.js"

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
  controlledTask?:Readonly<{
    resource:string
    read(keys:readonly LocalClaimKey[],budget:SemanticReadBudget):Promise<readonly Readonly<{history:ControlledPortionHistory;publicEvents?:unknown;current():boolean}>[]|undefined>
  }>
  readonly github?:Readonly<{directory:string;assertRepository(name:string):void|Promise<void>;
    assertDocumentCorpus?(name:string,root:string):number|Promise<number>;
    qualifyDocumentContinuity?(proof:DocumentContinuityEvidence):string|undefined|Promise<string|undefined>;
    transport?:ExternalOriginalTransport}>
  assertRoute():void|Promise<void>
  assertInventory?(scope:LocalReadScope):void|Promise<void>
  assertAudience(request:NativeReadRequest):void|Promise<void>
  assertNative(request:NativeReadRequest):void|Promise<void>
  // Current actual owner identity/location and eligibility of the intended
  // disclosure/use, after discovery and before view or body matching.
  assertSession(sessionID:string):void|Promise<void>
}
const githubContexts=new WeakMap<SemanticReadBudget,{authority:LedgerReadAuthority;access:GitHubSemanticAccess}>()
export function semanticGitHubAccess(authority:LedgerReadAuthority,budget:SemanticReadBudget):GitHubSemanticAccess|undefined{
  const github=authority.github
  if(!github)return
  const prior=githubContexts.get(budget)
  if(prior){if(prior.authority!==authority)return unavailable();return prior.access}
  const access=githubSemanticAccess({authority,budget,directory:github.directory,assertRepository:name=>github.assertRepository(name),
    ...(github.assertDocumentCorpus?{assertDocumentCorpus:(name,root)=>github.assertDocumentCorpus!(name,root)}:{}),
    ...(github.qualifyDocumentContinuity?{qualifyDocumentContinuity:(proof)=>github.qualifyDocumentContinuity!(proof)}:{}),transport:github.transport})
  githubContexts.set(budget,{authority,access});return access
}
function githubCandidateAuthority(authority:LocalCandidateAuthority,github:GitHubSemanticAccess|undefined,
  context:"candidate"|"required",group?:LocalCandidateAuthority["assertExternalGroup"]):LocalCandidateAuthority{
  // Each independent candidate plan (including retained parent replay) owns
  // its exclusions; do not share negative qualification across those plans.
  const candidateScan=context==="candidate"&&!group?github?.candidateScanIdentity():undefined
  return {assertBasis:(key,required)=>authority.assertBasis(key,required),
    ...(authority.assertObservation?{assertObservation:(actor,focus,id)=>authority.assertObservation!(actor,focus,id)}:{}),
    ...(authority.assertArtifactReference?{assertArtifactReference:locator=>authority.assertArtifactReference!(locator)}:{}),
    ...(authority.assertQualifiedLocator?{assertQualifiedLocator:locator=>authority.assertQualifiedLocator!(locator)}:{}),
    ...(group?{assertExternalGroup:group}:{}),
    ...(github?{assertExternal:async(pin:GitHubResolvedPin)=>{
      const stage=await (candidateScan?candidateScan(pin):github.identity(pin,context))
      if(stage.coverage!=="exact"||!stage.pin||canonical(stage.pin)!==canonical(pin))return unavailable()
    }}:{})}
}
type Domain=Readonly<{sessionID:string;resources:readonly string[]}>
const unavailable=():never=>{throw new SemanticReaderUnavailable()}
const distinct=(r:readonly string[])=>Object.freeze([...new Set(r)])
const discovery=(id:string)=>"loom:evidence:discover:session:"+encodeURIComponent(uid(id))
const view=(id:string,recipient:string)=>{
  const scope="session:"+encodeURIComponent(uid(id))
  return ["loom:evidence:inspect:"+scope+":view:engineering-history",
    "loom:evidence:disclose:"+scope+":view:engineering-history:recipient:"+encodeURIComponent(uid(recipient))]
}
/** The narrow, private first admission stage. Session domain success is not
 * admission of individual retained representations. No body/score/count or
 * public output is produced. The later record/dependency preflight and final
 * union reservation are required before matching. */
export async function admitCurrentLedgerDomains(store:Store,authority:LedgerReadAuthority,budget:SemanticReadBudget,
  requested:LocalReadScope="current-location",additionalCalls=0,pinned?:LocalReadSelection,groupPinned=false){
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
  // A recording parent is indivisible: one exact successful group can
  // preserve the shared allowance for its independently admitted write.
  // No partial success is inferred from a refused group.
  const independent=(!groupPinned||!pinned)&&budget.canStage(2*ids.length+additionalCalls)
  if(!independent&&ids.length&&!budget.canStage(2+additionalCalls))return unavailable()
  const lookup=async(id:string)=>{budget.check();await authority.assertSession(id);budget.check()}
  const commit=(id:string)=>admitted.push(Object.freeze({sessionID:id,resources:distinct([discovery(id),...view(id,invocation.sessionID)])}))
  if(independent){
    for(const id of ids){
      // A recoverable exclusion of one independently admitted fresh Session is
      // absent from the permitted-only invocation: only the decision view
      // forgets its actual decisions (a replay's refusal is unavailable).
      const mark=pinned?undefined:budget.unitMark()
      if(!await assert([discovery(id)],"source",1)){if(!mark)return unavailable();budget.refundRefusedUnit(mark,1);continue}
      await lookup(id)
      if(!await assert(view(id,invocation.sessionID),"source",1)){if(!mark)return unavailable();budget.refundRefusedUnit(mark,2);continue}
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


/** A shared owner preflight: T05–T07 can compose independent eligible
 * owners using ONE budget, reserve the complete resource/cost union, then
 * hydrate. No caller-selected/pre-admitted rows or parallel allowances. */
export async function stageCurrentLedgerRead(store:Store,authority:LedgerReadAuthority&LocalCandidateAuthority,
  budget:SemanticReadBudget,scope:LocalReadScope,pinned?:LocalReadSelection,groupPinned=false){
  const github=semanticGitHubAccess(authority,budget)
  const pins=pinned?.material.filter((p):p is GitHubResolvedPin=>!isLedgerPin(p))??[]
  const proofs=pinned?pinnedForward(pinned):[]
  const grouped=!!pinned&&!!github&&!pinned.exactOrigins?.length&&!pinned.externalOrigins?.length&&!pinned.externalSubjects?.length&&
    github.supportsPinnedGroup(pins,proofs)
  const admitted=await admitCurrentLedgerDomains(store,authority,budget,scope,0,pinned,groupPinned||grouped)
  const group=grouped?async(actual:readonly GitHubResolvedPin[])=>{
    if(canonical(actual)!==canonical(pins))throw new SemanticReadInvalidated()
    await github!.replayPinnedGroup(actual,proofs)
  }:undefined
  const plan=await store.stageSemanticLedgerCandidates(admitted,admitted.domains.map(d=>d.sessionID),budget,githubCandidateAuthority(authority,github,"candidate",group))
  const used=new Set(plan.scannedSessions)
  // All actually scanned admitted scopes influence bounded coverage, even
  // a coherent zero-candidate scope. No failed/pending/unused owner enters.
  const resources=distinct([...admitted.common,...admitted.domains.filter(d=>used.has(d.sessionID)).flatMap(d=>d.resources),...plan.externalPins.flatMap(p=>github?.resourcesFor(p)??[])])
  if(pinned&&canonical(resources)!==canonical(pinned.resources))return unavailable()
  const {significantRows,dependencyRows,significantVisits,dependencyVisits,storedBytes}=plan.cost
  const rows=significantRows+dependencyRows,visits=significantVisits+dependencyVisits
  // Exact local originals must still match immediately before and after
  // the potentially interactive final decision. No asynchronous source
  // access follows that decision and no atomic outer-release claim.
  budget.reserveRevalidation({candidates:2*rows,storedBytes:2*storedBytes,units:2*rows,visits:2*visits})
  budget.ensureHydration(rows,storedBytes,visits)
  return {admitted,plan,resources,budget,github}
}
/** Exact root admission is indivisible. Discovery proceeds only from the
 * independently requested owner key and its actual required descriptors.
 * Never enumerate the surrounding Session, split a refusal or reuse a grant. */
export async function stageExactLedgerRead(store:Store,authority:LedgerReadAuthority&LocalCandidateAuthority,
  budget:SemanticReadBudget,requested:unknown,expected?:readonly SemanticResolvedPin[]){
  const root=localPin(requested,store.reviews.storeID)
  const invocation=Object.freeze({...authority.invocation})
  const scope:LocalReadScope=localReadScope({kind:"domains",domains:[{kind:"session",session_id:root.key.session_id}]})
  budget.check();await authority.assertRoute();budget.check()
  if(authority.assertInventory){await authority.assertInventory(scope);budget.check()}
  const common=distinct(authority.inventoryResources)
  const assert=async(resources:readonly string[],stage:"common"|"preflight",units:number)=>{
    const req=request(invocation,resources)
    await budget.permission(req.resources,stage,units,()=>authority.assertAudience(req),async()=>{
      try{await authority.assertNative(req)}
      catch(error){budget.signal.throwIfAborted();if(recoverable(error))throw new SemanticReaderUnavailable();throw error}
    })
  }
  await assert(common,"common",0)
  const boundary=store.semanticLedgerInventory([root.key.session_id],budget.remainingInventory())
  budget.inventory(1)
  const admittedKeys=new Map<string,readonly string[]>(),sessions=new Set<string>()
  const admit=async(key:LocalResolvedLedgerPin["key"])=>{
    const id=canonical(key)
    if(admittedKeys.has(id))return
    const recordScope="session:"+encodeURIComponent(uid(key.session_id))+":record:"+encodeURIComponent(uid(key.record_id))
    const discover="loom:evidence:discover:"+recordScope
    const views=["loom:evidence:inspect:"+recordScope+":view:record-full",
      "loom:evidence:disclose:"+recordScope+":view:record-full:recipient:"+encodeURIComponent(uid(invocation.sessionID))]
    await assert([discover],"preflight",1)
    await authority.assertSession(key.session_id);budget.check()
    await assert(views,"preflight",1)
    admittedKeys.set(id,distinct([discover,...views]));sessions.add(key.session_id)
  }
  const github=semanticGitHubAccess(authority,budget)
  const plan=await store.stageSemanticLedgerCandidates(boundary,[],budget,githubCandidateAuthority(authority,github,"required"),{root,admit,...(expected?{expected}:{})})
  const resources=distinct([...common,...[...admittedKeys.values()].flat(),...plan.externalPins.flatMap(p=>github?.resourcesFor(p)??[])])
  const domains=Object.freeze([...sessions].sort().map(sessionID=>Object.freeze({sessionID,resources:Object.freeze([] as string[])})))
  const admitted=Object.freeze({...boundary,scope,invocation,common,domains})
  const c=plan.cost,rows=c.significantRows+c.dependencyRows,visits=c.significantVisits+c.dependencyVisits
  budget.reserveRevalidation({candidates:2*rows,storedBytes:2*c.storedBytes,units:2*rows,visits:2*visits})
  budget.ensureHydration(rows,c.storedBytes,visits)
  return {admitted,plan,resources,budget,root,github}
}

type ExternalExactOrigin=NonNullable<LocalReadSelection["externalOrigins"]>[number]
type ExternalOriginal=Awaited<ReturnType<GitHubSemanticAccess["original"]>>
type ExternalSubject=GitHubCIStage & Readonly<{pin:GitHubResolvedPin}>
const subjectMaterial=(stage:ExternalSubject)=>[stage.pin,...(stage.subject?[stage.subject]:[]),...stage.references.flatMap(r=>r.basis)]
const subjectDigest=(stage:ExternalSubject)=>digest({pin:stage.pin,subject:stage.subject,references:stage.references})
async function stageExternalSubjects(authority:LedgerReadAuthority,budget:SemanticReadBudget,pins:readonly GitHubResolvedPin[],expected?:readonly string[]){
  const stages:ExternalSubject[]=[]
  for(const pin of pins){
    const github=semanticGitHubAccess(authority,budget)??unavailable()
    const stage=await github.identity(pin)
    if(stage.coverage!=="exact"||!stage.pin||(!stage.subject&&stage.pin.key.kind!=="git-document")||canonical(pin)!==canonical(stage.pin))return unavailable()
    stages.push({...stage,pin:stage.pin})
  }
  if(expected&&canonical(stages.map(subjectDigest))!==canonical(expected))throw new SemanticReadInvalidated()
  return stages
}
function pinnedForward(selection:LocalReadSelection){
  const subjects=selection.ciSubjects??[],frontiers=selection.ciFrontiers??[],digests=selection.ciProofDigests??[]
  if(subjects.length!==frontiers.length||subjects.length!==digests.length||frontiers.some(f=>!validCIFrontier(f)))
    throw new SemanticReadInvalidated()
  return subjects.map((subject,index)=>({subject,frontier:frontiers[index]!,digest:digests[index]!}))
}
export type LocalReadOptions=Readonly<{budget?:SemanticReadBudget;lanes?:LaneAllocation;projection?:boolean;continuity?:boolean;page?:LocalReadSelection["page"];origins?:readonly StagedLocalOrigin[];exactRoots?:readonly LocalResolvedLedgerPin[];externalOrigins?:readonly ExternalExactOrigin[];externalSubjects?:readonly GitHubResolvedPin[];externalCurrent?:()=>boolean}>
/** Local-only composition for T05. General owner composition stages each
 * qualified owner above, then reserves the actual union and lane allocation.
 * Only owner hydration is allocated by default; future matching/traversal
 * consumers supply their intended bounded lane plan on the same budget. */
export async function prepareCurrentLedgerRead(store:Store,authority:LedgerReadAuthority&LocalCandidateAuthority,
  signal:AbortSignal,scope:LocalReadScope,offers:number,pinned?:LocalReadSelection,options?:LocalReadOptions){
  const budget=options?.budget??new SemanticReadBudget(signal,authority.limits)
  if(budget.signal!==signal)return unavailable()
  const origins:StagedLocalOrigin[]=[...(options?.origins??[])]
  if(pinned?.exactOrigins){
    if(origins.length||options?.exactRoots?.length)return unavailable()
    for(const origin of pinned.exactOrigins){
      const stage=await stageExactLedgerRead(store,authority,budget,origin.root,origin.material)
      origins.push({...stage,current:()=>true})
    }
  }else for(const root of options?.exactRoots??[]){
    const stage=await stageExactLedgerRead(store,authority,budget,root)
    origins.push({...stage,current:()=>true})
  }
  const target=pinned?.targetBasis?{...pinned,material:pinned.targetBasis.material,resources:pinned.targetBasis.resources}:pinned
  const externalOrigins=pinned?.externalOrigins??options?.externalOrigins??[]
  const external:ExternalOriginal[]=[]
  for(const origin of externalOrigins){
    const github=semanticGitHubAccess(authority,budget)??unavailable()
    external.push(await github.original(origin.pin,origin.pin.representation,origin.pin.revision,origin.representation_sha256))
  }
  const subjects=await stageExternalSubjects(authority,budget,pinned?.externalSubjects??options?.externalSubjects??[],pinned?.externalSubjectDigests)
  const staged=await stageCurrentLedgerRead(store,authority,budget,scope,target)
  const read=await finishLocalLedgerRead(store,authority,signal,staged,offers,target?.material,options,origins,external,subjects)
  if(pinned&&canonical(pinned.controlledBasisByPlan??null)!==canonical(read.selectionBasis.controlledBasisByPlan??null))throw new SemanticReadInvalidated()
  if(pinned?.documentContinuityDigest!==undefined&&pinned.documentContinuityDigest!==read.documentContinuityDigest)throw new SemanticReadInvalidated()
  for(const {subject,frontier,digest:expected} of pinned?pinnedForward(pinned):[]){
    const proof=await read.includeCI(subject,frontier)
    if(!proof||digest(proof.references)!==expected)throw new SemanticReadInvalidated()
  }
  for(const source of pinned?.ciHeads??[])await read.includeHead(source)
  if(pinned?.ciProofDigests&&canonical(pinned.ciProofDigests)!==canonical(read.ciProofDigests)||pinned?.ciHeadDigests&&canonical(pinned.ciHeadDigests)!==canonical(read.ciHeadDigests))throw new SemanticReadInvalidated()
  if(pinned&&(canonical(read.material)!==canonical(pinned.material)||canonical(read.resources)!==canonical(pinned.resources)))throw new SemanticReadInvalidated()
  for(const pin of pinned?.publicReselectPins??[])if(!await read.qualifyReselect(pin))throw new SemanticReadInvalidated()
  return read
}
export async function prepareExactLedgerRead(store:Store,authority:LedgerReadAuthority&LocalCandidateAuthority,
  signal:AbortSignal,root:unknown,offers:number,expected?:readonly SemanticResolvedPin[],options?:LocalReadOptions){
  const budget=options?.budget??new SemanticReadBudget(signal,authority.limits)
  if(budget.signal!==signal)return unavailable()
  const staged=await stageExactLedgerRead(store,authority,budget,root,expected)
  return finishLocalLedgerRead(store,authority,signal,staged,offers,expected,options)
}
type StagedLocalRead=Awaited<ReturnType<typeof stageCurrentLedgerRead>>
type StagedLocalOrigin=StagedLocalRead&Readonly<{current():boolean;root?:LocalResolvedLedgerPin}>
/** Finalize already staged local origins and a target selection with one
 * actual reservation, material union and native final decision. T05 owns
 * projection and releases the borrowed origin binding in its finally path. */
export async function finishLocalLedgerRead(store:Store,authority:LedgerReadAuthority&LocalCandidateAuthority,
  signal:AbortSignal,staged:StagedLocalRead,offers:number,
  expected?:readonly SemanticResolvedPin[],options?:LocalReadOptions,origins:readonly StagedLocalOrigin[]=[],external:readonly ExternalOriginal[]=[],subjects:readonly ExternalSubject[]=[]){
  const {admitted,plan,budget}=staged
  const stages=[...origins,staged]
  if(budget.signal!==signal||new Set(stages.map(s=>s.plan)).size!==stages.length||
    stages.some(s=>s.budget!==budget||s.admitted.storeID!==admitted.storeID||s.admitted.location!==admitted.location||
      canonical(s.admitted.invocation)!==canonical(authority.invocation)))return unavailable()
  const checkOrigins=()=>{if(options?.externalCurrent&&!options.externalCurrent()||origins.some(origin=>!origin.current()))throw new SemanticReadInvalidated()}
  checkOrigins()
  const baseResources=distinct([...stages.flatMap(s=>s.resources),...external.flatMap(e=>e.resources),...subjects.flatMap(s=>s.resources)])
  let resources=baseResources
  budget.reserveFinal(resources,offers)
  const c=stages.reduce((cost,s)=>({
    significantRows:cost.significantRows+s.plan.cost.significantRows,dependencyRows:cost.dependencyRows+s.plan.cost.dependencyRows,
    significantVisits:cost.significantVisits+s.plan.cost.significantVisits,dependencyVisits:cost.dependencyVisits+s.plan.cost.dependencyVisits,
    storedBytes:cost.storedBytes+s.plan.cost.storedBytes
  }),{significantRows:0,dependencyRows:0,significantVisits:0,dependencyVisits:0,storedBytes:0})
  budget.ensureHydration(c.significantRows+c.dependencyRows,c.storedBytes,c.significantVisits+c.dependencyVisits)
  const hydration={
    significant:{candidates:Math.max(1,c.significantRows),visits:Math.max(1,c.significantVisits)},
    dependencies:{candidates:Math.max(1,c.dependencyRows),visits:Math.max(1,c.dependencyVisits)},
    subject:{candidates:1,visits:1},chronology:{candidates:1,visits:1}}
  if(options?.projection){
    // Reserve bounded projection work on the same request before hydration.
    hydration.significant.candidates+=12000
    hydration.dependencies.candidates+=12000
    hydration.dependencies.visits+=Math.max(0,SEMANTIC_READ_LIMITS.admittedVisits-budget.accounting().admittedVisits-
      hydration.significant.visits-hydration.dependencies.visits-2)
  }
  budget.allocateLanes(options?.lanes??hydration)
  await authority.assertRoute();budget.check()
  checkOrigins()
  const originReads=origins.map(origin=>({root:origin.root,read:origin.plan.hydrate()}))
  const originMaterials=originReads.flatMap(origin=>origin.read.material)
  const selected=plan.hydrate()
  const union=new Map<string,SemanticResolvedPin>()
  for(const pin of [...originMaterials,...selected.material]){
    const key=canonical(pin.key),old=union.get(key)
    if(old&&canonical(old)!==canonical(pin))throw new SemanticReadInvalidated()
    union.set(key,pin)
  }
  const addPin=(p:SemanticResolvedPin)=>{const k=canonical(p.key),old=union.get(k);if(old&&canonical(old)!==canonical(p))throw new SemanticReadInvalidated();union.set(k,p)}
  for(const e of external){addPin(e.pin);addPin(e.subject);for(const ref of e.proof.references)for(const pin of ref.basis)addPin(pin)}
  for(const subject of subjects)for(const pin of subjectMaterial(subject))addPin(pin)
  let material=Object.freeze([...union.values()])
  const github=staged.github,ciStages:GitHubCIStage[]=[...external.map(e=>e.proof),...subjects].filter(s=>s.subject!==null)
  const externalPins=new Map<string,GitHubResolvedPin>(material.filter(p=>!isLedgerPin(p)).map(p=>[canonical(p),p]))
  const ciSubjects:GitHubCommitPin[]=[],ciProofDigests:string[]=[],ciFrontiers:GitHubCIFrontier[]=[],forwardStages=new Map<string,GitHubCIStage>(),ciHeads:GitHubCIPin[]=[],ciHeadDigests:string[]=[],headStages=new Map<string,GitHubCIStage>(),externalOrigins:ExternalExactOrigin[]=external.map(e=>({pin:e.pin,representation_sha256:e.representation_sha256}))
  // Plans are prepared for the prospective bound computation before any
  // optional contribution joins it. Failed action feasibility does not
  // remove independently useful admitted metadata or change its frontier.
  let jobOffers=new Map<string,boolean|undefined>(),continuityAdmissions=0
  const planJobOffers=(nextResources:readonly string[],extraPins:readonly GitHubResolvedPin[]=[],extraForward?:GitHubCIStage,extraHead?:GitHubCIPin)=>{
    const planned=new Map<string,boolean|undefined>()
    if(!options?.projection||!github)return planned
    budget.check()
    const pins=selected.material.filter((p):p is GitHubResolvedPin=>!isLedgerPin(p))
    const proofs=ciSubjects.map((subject,i)=>({subject,frontier:ciFrontiers[i]!,digest:ciProofDigests[i]!}))
    if(extraForward?.subject&&extraForward.frontier)proofs.push({subject:extraForward.subject,frontier:extraForward.frontier,digest:digest(extraForward.references)})
    const identities=[...pins,...originMaterials.filter((p):p is GitHubResolvedPin=>!isLedgerPin(p)),...subjects.map(s=>s.pin),...ciHeads,...(extraHead?[extraHead]:[])]
    const heads=[...ciHeads,...(extraHead?[extraHead]:[])]
    const group=!origins.length&&!external.length&&!subjects.length&&github.supportsPinnedGroup(pins,proofs)
    const sourceDecisions=admitted.domains.flatMap(d=>[[discovery(d.sessionID)],view(d.sessionID,admitted.invocation.sessionID)])
    let parent:import("./semantic-read-budget.js").FutureReadWork|undefined=budget.futureWork(sourceDecisions)
    if(group){
      const grouped=github.planPinnedGroup(pins,proofs)
      // All additional exact-head identities must already be established by
      // the planned parent, or their independent replay cost is unproven.
      const knownHeads=[...forwardStages.values(),...(extraForward?[extraForward]:[])].flatMap(stage=>stage.references.map(ref=>ref.pin))
      if(!grouped||heads.some(p=>![...pins,...knownHeads].some(q=>canonical(q)===canonical(p))))parent=undefined
      else parent={...grouped,decisions:[admitted.common,...(admitted.domains.length?[
        admitted.domains.map(d=>discovery(d.sessionID)),admitted.domains.flatMap(d=>view(d.sessionID,admitted.invocation.sessionID))]:[]),...grouped.decisions]}
    }
    const opaque=Math.max(budget.futureOpaqueAdmissions(),continuityAdmissions+2*publicLocators.size)
    for(const pin of new Map([...externalPins.values(),...extraPins].map(p=>[canonical(p),p])).values()){
      if(pin.key.kind!=="ci-job")continue
      const key=pin.key
      const child=parent&&github.planJobChild(pin,nextResources,proofs,identities,external.some(e=>canonical(e.pin)===canonical(pin)))
      const complete=proofs.some(p=>canonical(p.subject.key.repo)===canonical(key.repo)&&
        p.frontier.steps.some(s=>s.kind==="complete-membership"&&s.run===key.run&&s.attempt===key.attempt))
      const fits=!!child&&!!parent&&budget.futurePreflightFits(child.memberVisits)&&futureReadFits(budget.limits,parent,child.work,distinct([...nextResources,...child.resources]),opaque)
      planned.set(canonical(pin),fits?(complete?true:undefined):false)
    }
    return planned
  }
  const completeJobOffer=(pin:SemanticResolvedPin):boolean|undefined=>pin.key.kind==="ci-job"?
    (jobOffers.has(canonical(pin))?jobOffers.get(canonical(pin)):false):undefined
  const addExternal=(pins:readonly GitHubResolvedPin[],selected:readonly string[])=>{
    const next=distinct([...resources,...selected]);if(!budget.tryExtendFinal(next))return false
    resources=next;for(const p of pins){addPin(p);externalPins.set(canonical(p),p)}
    material=Object.freeze([...union.values()]);return true
  }
  const includeOriginal=async(pin:GitHubResolvedPin)=>{
    if(!github)return unavailable()
    const exact=await github.original(pin,pin.representation,pin.revision)
    if(!addExternal([exact.pin,exact.subject,...exact.proof.references.flatMap(r=>r.basis)],exact.resources))return unavailable()
    return exact
  }
  // One plan per invocation, fixed from the request shape before any commit
  // is queried: every selected commit gets the same forward window; a shape
  // that cannot hold two full windows gets the same smaller one for both.
  let ciPairs=FORWARD_ATTEMPT_PAIRS
  const planCI=(commits:readonly GitHubCommitPin[],explicitSubject:boolean)=>{
    if(!github||!options?.projection)return {forward:0,reselect:0,skip:false}
    const distinctCommits=[...new Map(commits.map(c=>[canonical(c),c])).values()]
    const cold=distinctCommits.filter(c=>!github.identityAdmitted(c)).length*2
    const planned=budget.planOwnerWork(distinctCommits.length,cold,explicitSubject&&authority.assertQualifiedLocator?2:0)
    ciPairs=planned.pairs
    return {...planned,skip:distinctCommits.length>0&&planned.forward===0}
  }
  const endCIPlan=()=>{budget.releaseForwardPlan()}
  const includeCI=async(subject:GitHubCommitPin,pinned?:GitHubCIFrontier)=>{
    if(!github)return
    const key=canonical(pinned?[subject,pinned]:subject)
    const previous=forwardStages.get(key);if(previous)return previous
    budget.check()
    let stage:GitHubCIStage
    // Select the complete-membership operation before any optional CI
    // contribution for a mixed exact documentary/commit parent. Short-page
    // coverage remains the independently bounded ordinary discovery mode.
    const completeMembership=!pinned&&selected.material.some(p=>!isLedgerPin(p)&&isDocumentPin(p)&&canonical(p.key.repo)===canonical(subject.key.repo))&&
      selected.material.some(p=>canonical(p)===canonical(subject))
    try{stage=await github.findCommitEvidence(subject,pinned,completeMembership,ciPairs)}catch(error){budget.signal.throwIfAborted();if(!pinned&&error instanceof SemanticReaderUnavailable&&!(error instanceof SemanticReadInvalidated)){budget.check();return}throw error}
    if(!stage.subject||!stage.frontier||!validCIFrontier(stage.frontier)||stage.coverage==="inconsistent"||stage.coverage==="unavailable")return
    const additions=stage.references.flatMap(ref=>[ref.pin,...ref.basis])
    const planned=planJobOffers(distinct([...resources,...stage.resources]),additions,stage)
    if(!addExternal(additions,stage.resources))return
    jobOffers=planned
    ciStages.push(stage);ciSubjects.push(subject);ciProofDigests.push(digest(stage.references));ciFrontiers.push(stage.frontier);forwardStages.set(key,stage);return stage
  }
  const includeHead=async(pin:GitHubCIPin)=>{
    if(!github)return
    const key=canonical(pin),previous=headStages.get(key)
    if(previous)return previous
    const proof=await github.identity(pin)
    if(proof.coverage!=="exact"||!proof.subject||!proof.pin||canonical(proof.pin)!==key)return
    const additions=[pin,proof.subject,...proof.references.flatMap(r=>r.basis)]
    const planned=planJobOffers(distinct([...resources,...proof.resources]),additions,undefined,pin)
    if(!addExternal(additions,proof.resources))return
    jobOffers=planned
    ciStages.push(proof);ciHeads.push(pin);ciHeadDigests.push(digest(proof.references));headStages.set(key,proof)
    return proof
  }
  const includeAdmittedExternal=(pin:GitHubResolvedPin,selected:readonly string[])=>{
    if(!github||!selected.length||canonical(github.resourcesFor(pin))!==canonical(selected)||!addExternal([pin],selected))return unavailable()
  }
  if(expected&&canonical(selected.material.map(pin=>canonical(pin)).sort())!==canonical(expected.map(pin=>canonical(pin)).sort()))throw new SemanticReadInvalidated()
  // Re-emitting a callable locator is distinct from projecting a SourcePin.
  // Only the existing explicit qualified-locator owner may admit it; reserve
  // its current recheck before returning the optional navigation action.
  const publicLocators=new Map<string,{pin:GitHubResolvedPin;permit:import("./semantic-read-budget.js").AdmissionPermit}>()
  const qualifyReselect=async(pin:SemanticResolvedPin|undefined)=>{
    if(!pin||isLedgerPin(pin)||!authority.assertQualifiedLocator||!externalPins.has(canonical(pin)))return undefined
    const locator=pin.resolution.locator
    if(publicLocators.has(locator))return locator
    // The planned qualification and its one held recheck (or the same choice
    // from the decision view when none was planned); paid from the spend view.
    if(!budget.takeReselect())return undefined
    let eligible=false
    await budget.optionalDecision(async()=>{
      try{await authority.assertQualifiedLocator!(locator);eligible=true}
      catch(error){if(!(error instanceof SemanticReaderUnavailable)||error instanceof SemanticReadInvalidated)throw error}
    })
    if(!eligible)return undefined
    publicLocators.set(locator,{pin,permit:budget.reservePermit()})
    jobOffers=planJobOffers(resources)
    return locator
  }
  // Derive only from hydrated, fully admitted ordinary records. The
  // existing ordered subject pair + continuity-basis evidence role is a
  // candidate for the trusted owner's independent explicit change receipt.
  // No new persisted graph, automatic continuity from ordinary citations,
  // or scanning of unadmitted records.
  type ContinuityFact=Readonly<{record:LocalResolvedLedgerPin;slot:number;fact:DocumentContinuity}>
  const ownerReads=new Map(stages.map((stage,i)=>[stage.plan,i===origins.length?selected:originReads[i]!.read]))
  const controlledByPlan=new Map<typeof plan,ReturnType<typeof evaluateControlledPortion>[]>()
  const controlledBasisByPlan=new Map<typeof plan,string>()
  const controlledRequestByPlan=new Map<typeof plan,Readonly<{key:LocalClaimKey;text:string}>>()
  const controlledOriginalsByPlan=new Map<typeof plan,readonly (readonly ControlledPublicEvent[])[]>()
  const controlledCurrent:(()=>boolean)[]=[]
  if(authority.controlledTask){
    for(const [ownerPlan,ownerRead] of ownerReads){
      const keys:LocalClaimKey[]=ownerRead.candidates.flatMap(c=>{
        const count=c.record.data.semantic_v1===undefined?1:
          1+inspectLocalMeaning(c.record.data.semantic_v1,admitted.storeID,{session_id:c.record.session_id,agent:c.record.agent}).semantic.additional.length
        return Array.from({length:count},(_,slot)=>({record:c.pin.key,revision:c.pin.revision,slot}))
      })
      if(!keys.length)continue
      const contribution=await authority.controlledTask.read(keys,budget)
      if(!contribution)continue
      const admittedKeys=new Set(keys.map(key=>canonical(key)))
      const supportKeys:LocalClaimKey[]=ownerRead.originals.flatMap(original=>
        Array.from({length:original.claimSlots},(_,slot)=>({record:original.pin.key,revision:original.pin.revision,slot})))
      const admittedSupport=new Set(supportKeys.map(key=>canonical(key)))
      const candidates=contribution.filter(portion=>admittedKeys.has(canonical(portion.history.scope.criterion))&&
        portion.history.versions.every(({event})=>event.kind!=="act"||event.act.support.kind!=="pin"||
          admittedSupport.has(canonical(event.act.support.pin))))
      // A cross-portion grant is evidence in the local stream, not a new
      // commitment. Its actual target must be independently designated,
      // admitted, current and structurally valid in this very plan.
      const independent=candidates.flatMap(portion=>{
        const events=portion.current()?validatePublicEvents(portion.history,portion.publicEvents):undefined
        return events&&evaluateControlledPortion(portion.history,supportKeys).state!=="unknown"?[{portion,events}]:[]
      })
      const validatedPortions=candidates.flatMap(portion=>{
        if(!portion.current())return []
        const targets=portion.history.versions.flatMap(({event})=>{
          if(event.kind!=="mandate")return []
          const m=event.mandate
          if(m.namespace===portion.history.scope.namespace&&m.task===portion.history.scope.task&&
            m.portion===portion.history.scope.portion&&canonical(m.criterion)===canonical(portion.history.scope.criterion))return []
          const matches=independent.filter(({portion:target})=>
            target!==portion&&canonical(target.history.request)===canonical(portion.history.request)&&
            canonical(target.history.scope)===canonical({namespace:m.namespace,task:m.task,criterion:m.criterion,
              portion:m.portion,subjectRevision:m.subjectRevision,conditions:m.conditions})&&
            target.history.versions.some(({event})=>event.kind==="commitment"&&canonical(event.scope)===canonical(target.history.scope)))
          return matches.length===1?[{mandate:m,target:matches[0]!.portion.history.scope,dependency:matches[0]!.portion}]:[]
        })
        const events=validatePublicEvents(portion.history,portion.publicEvents,targets)
        return events?[{portion,events,targets}]:[]
      })
      const validPortions=validatedPortions.filter(({targets})=>targets.every(({dependency})=>
        validatedPortions.some(item=>item.portion===dependency)))
      const admittedPortions=validPortions.map(item=>item.portion)
      if(!admittedPortions.length)continue
      const request=admittedPortions[0]!.history.request
      if(!request||admittedPortions.some(portion=>!portion.history.request||canonical(portion.history.request)!==canonical(request)))continue
      const original=ownerRead.originals.find(item=>canonical(item.pin.key)===canonical(request.record)&&
        item.pin.revision===request.revision&&Number.isSafeInteger(request.slot)&&request.slot>=0&&request.slot<item.claimSlots)
      if(!original)continue
      const text=request.slot===0?original.record.data.statement:
        inspectLocalMeaning(original.record.data.semantic_v1,admitted.storeID,{session_id:original.record.session_id,agent:original.record.agent}).semantic.additional[request.slot-1]?.statement
      if(typeof text!=="string")continue
      const results=validPortions.map(({portion,targets})=>evaluateControlledPortion(portion.history,supportKeys,targets))
      if(!results.length)continue
      const next=distinct([...resources,authority.controlledTask.resource])
      if(!budget.tryExtendFinal(next))continue
      resources=next
      controlledByPlan.set(ownerPlan,results)
      controlledOriginalsByPlan.set(ownerPlan,validPortions.map(item=>item.events))
      controlledRequestByPlan.set(ownerPlan,{key:request,text})
      const basis=controlledBasisDigest(admittedPortions.map(portion=>portion.history),supportKeys)
      if(basis)controlledBasisByPlan.set(ownerPlan,basis)
      controlledCurrent.push(...admittedPortions.map(portion=>portion.current))
    }
  }
  const continuityByPlan=new Map<typeof plan,readonly ContinuityFact[]>()
  const continuityCandidates=new Set<string>()
  if(github&&authority.github?.qualifyDocumentContinuity&&(options?.projection||options?.continuity)){
    for(const [ownerPlan,ownerRead] of ownerReads){
      const facts:ContinuityFact[]=[],seenFacts=new Set<string>()
      for(const c of ownerRead.candidates){
        budget.preflight(0,1)
        if(c.record.data.semantic_v1===undefined)continue
        const {semantic}=inspectLocalMeaning(c.record.data.semantic_v1,admitted.storeID,{session_id:c.record.session_id,agent:c.record.agent})
        const meanings=[semantic.statement,...semantic.additional.map(s=>s.meaning)]
        for(const [slot,m] of meanings.entries()){
          budget.preflight(0,1+m.scope.subjects.length+m.evidence.length)
          const docs=m.scope.subjects.flatMap(s=>s.kind==="source"&&s.ref.state==="established"&&!isLedgerPin(s.ref.pin)&&isDocumentPin(s.ref.pin)?[s.ref.pin]:[])
          const receipts=m.evidence.flatMap(e=>e.role==="continuity-basis"&&e.ref.state==="established"&&e.ref.pin.key.kind==="git-commit"?[e.ref.pin as GitHubCommitPin]:[])
          if(docs.length!==2||receipts.length!==1||[...docs,...receipts].some(p=>!c.basis.some(b=>canonical(b)===canonical(p))))continue
          const candidate=canonical([docs[0],docs[1],receipts[0]])
          if(!continuityCandidates.has(candidate)){continuityCandidates.add(candidate);continuityAdmissions+=2}
          const fact=await github.qualifyContinuity(docs[0]!,docs[1]!,receipts[0]!)
          if(fact){
            const identity=canonical(fact)
            if(!seenFacts.has(identity)){seenFacts.add(identity);facts.push(Object.freeze({record:c.pin,slot,fact}))}
          }
        }
      }
      continuityByPlan.set(ownerPlan,Object.freeze(facts))
    }
  }
  const continuities=continuityByPlan.get(plan)??[]
  const byContinuitySlot=new Map(continuities.map(x=>[canonical([x.record,x.slot]),x.fact]))
  const continuityFor=(record:LocalResolvedLedgerPin,slot:number)=>byContinuitySlot.get(canonical([record,slot]))
  const documentContinuityDigest=digest(continuities)
  jobOffers=planJobOffers(resources)
  const status=selected.candidates.length?"available" as const:"insufficient" as const
  let released=false
  const release=async(content:string,actualOffers:number,commit?:Readonly<{authorize:()=>Promise<void>;append:(verify:()=>void)=>void}>)=>{
    if(released)throw new SemanticReadInvalidated()
    released=true
    budget.check()
    const checkLimits=()=>{
      const current=authority.limits
      if(!current||[current.maxResources,current.maxResourceBytes,current.maxResponseBytes,current.maxResponseLines].some(n=>!Number.isSafeInteger(n)||n<1)||
        current.maxResponseBytes<Buffer.byteLength(content,"utf8")||
        current.maxResponseLines<content.split("\n").length||current.maxResources<resources.length||
        current.maxResourceBytes<Buffer.byteLength(JSON.stringify(resources),"utf8"))throw new SemanticReadInvalidated()
    }
    try{
      await authority.assertRoute();budget.check()
      if(store.captureScope()!==admitted.location)throw new SemanticReadInvalidated()
      checkOrigins()
      for(const sessionID of new Set(stages.flatMap(s=>s.admitted.domains.map(d=>d.sessionID)))){
        await authority.assertSession(sessionID);budget.check()
      }
      for(const stage of stages){await stage.plan.revalidate();budget.check()}
      for(const pin of externalPins.values()){if(!github)return unavailable();await github.assertCurrent(pin);budget.check()}
      await github?.revalidateContinuity()
      for(const [locator,{permit}] of publicLocators)await permit(()=>authority.assertQualifiedLocator!(locator))
      checkOrigins();checkLimits()
      const audience=(digest:string)=>authority.assertAudience(request(admitted.invocation,resources,digest))
      const native=async(digest:string)=>{
        try{await authority.assertNative(request(admitted.invocation,resources,digest))}
        catch(error){signal.throwIfAborted();if(recoverable(error))throw new SemanticReadInvalidated();throw error}
      }
      const verify=()=>{
        if(store.captureScope()!==admitted.location)throw new SemanticReadInvalidated()
        checkOrigins();checkLimits()
        for(const stage of stages)stage.plan.verifyCurrent()
        if(controlledCurrent.some(current=>!current()))throw new SemanticReadInvalidated()
        budget.check()
      }
      if(commit){
        if(actualOffers!==0)return unavailable()
        await budget.finalWrite(resources,content,audience,native,commit.authorize,()=>commit.append(verify))
      }else await budget.final(resources,content,actualOffers,audience,native,verify)
      signal.throwIfAborted()
      return content
    }catch(error){
      signal.throwIfAborted()
      if(error instanceof SemanticReaderUnavailable)throw new SemanticReadInvalidated()
      throw error
    }
  }
  const originals=Object.freeze([...new Map([...originReads.flatMap(o=>o.read.originals),...selected.originals].map(o=>[canonical(o.pin),o])).values()])
  const selectionBasis=originReads.length&&origins.every(o=>o.root!==undefined)?{
    targetBasis:{material:selected.material,resources:staged.resources},
    exactOrigins:originReads.map(o=>({root:o.root??unavailable(),material:o.read.material}))
  }:{}
  const controlledBasis=stages.map(stage=>controlledBasisByPlan.get(stage.plan)??null)
  return {budget,boundary:admitted,candidates:selected.candidates,originals,continuities,continuityFor,documentContinuityDigest,controlledByPlan,controlledBasisByPlan,controlledRequestByPlan,controlledOriginalsByPlan,
    continuityDigestFor:(p:typeof plan)=>digest(continuityByPlan.get(p)??[]),get material(){return material},get resources(){return resources},release,status,
    get selectionBasis(){return {...(ciStages.length||subjects.length||externalOrigins.length?{...selectionBasis,targetBasis:{material:selected.material,resources:staged.resources},ciSubjects:Object.freeze([...ciSubjects]),ciProofDigests:Object.freeze([...ciProofDigests]),ciFrontiers:Object.freeze([...ciFrontiers]),ciHeads:Object.freeze([...ciHeads]),ciHeadDigests:Object.freeze([...ciHeadDigests]),externalOrigins:Object.freeze([...externalOrigins]),externalSubjects:Object.freeze(subjects.map(s=>s.pin)),externalSubjectDigests:Object.freeze(subjects.map(subjectDigest))}:selectionBasis),
      ...(controlledBasis.some(Boolean)?{targetBasis:{material:selected.material,resources:staged.resources},controlledBasisByPlan:Object.freeze(controlledBasis)}:{}),
      ...(publicLocators.size?{publicReselectPins:Object.freeze([...publicLocators.values()].map(x=>x.pin))}:{}),
      ...(options?.projection||options?.continuity?{documentContinuityDigest}:{})}},ownerReads,
    includeCI,planCI,endCIPlan,includeHead,includeOriginal,includeAdmittedExternal,qualifyReselect,completeJobOffer,get ciHeadDigests(){return [...ciHeadDigests]},get ciProofDigests(){return [...ciProofDigests]},get ciStages(){return [...ciStages]},get externalPins(){return [...externalPins.values()]}}
}
export function semanticReadFailure(error:unknown):"invalidated"|"scope-unavailable"{
  if(error instanceof SemanticReadInvalidated)return "invalidated"
  if(error instanceof SemanticReaderUnavailable||error instanceof SourceGap||recoverable(error))return "scope-unavailable"
  throw error
}

/** Prepare all referenced parent pages before the ordinary writer resolves
 * any requested target. Each actual stage and revalidation shares one
 * budget, including the final assertion over the exact write proposal.
 * No page material is automatically added to durable write dependencies. */
export async function preparePageRecording(store:Store,authority:LedgerReadAuthority&LocalCandidateAuthority,
  signal:AbortSignal,refs:readonly import("./semantic-ack.js").PageRecordingReference[],admission:SemanticAdmission):Promise<PageRecordingPreparation>{
  if(!refs.length||admission.signal!==signal)return unavailable()
  const budget=new SemanticReadBudget(signal,authority.limits,admission)
  const groups=new Map<string,typeof refs[number][]>()
  for(const ref of refs){
    budget.check()
    if(!ref.current())throw new SemanticReadInvalidated()
    const key=canonical(ref.selection),group=groups.get(key)??[]
    group.push(ref);groups.set(key,group)
  }
  const parents: {selection:LocalReadSelection;stages:StagedLocalOrigin[];external:ExternalOriginal[];subjects:ExternalSubject[]}[]=[]
  const all:StagedLocalOrigin[]=[]
  for(const group of groups.values()){
    const selection=group[0]!.selection,current=()=>group.every(r=>r.current())
    const stages:StagedLocalOrigin[]=[],external:ExternalOriginal[]=[]
    for(const origin of selection.exactOrigins??[]){
      const stage=await stageExactLedgerRead(store,authority,budget,origin.root,origin.material)
      stages.push({...stage,current})
    }
    for(const origin of selection.externalOrigins??[]){
      const github=semanticGitHubAccess(authority,budget)??unavailable()
      external.push(await github.original(origin.pin,origin.pin.representation,origin.pin.revision,origin.representation_sha256))
    }
    const subjects=await stageExternalSubjects(authority,budget,selection.externalSubjects??[],selection.externalSubjectDigests)
    const target=selection.targetBasis?{...selection,material:selection.targetBasis.material,resources:selection.targetBasis.resources}:selection
    const staged=await stageCurrentLedgerRead(store,authority,budget,selection.scope,target,true)
    stages.push({...staged,current})
    parents.push({selection,stages,external,subjects});all.push(...stages)
  }
  const primary=all.pop()??unavailable()
  const read=await finishLocalLedgerRead(store,authority,signal,primary,0,undefined,{continuity:true},all,parents.flatMap(p=>p.external),parents.flatMap(p=>p.subjects))
  for(const {selection,stages,external,subjects} of parents){
    const reads=stages.map(stage=>read.ownerReads.get(stage.plan)??unavailable())
    const controlledBasis=stages.map(stage=>read.controlledBasisByPlan.get(stage.plan)??null)
    if(canonical(selection.controlledBasisByPlan??null)!==canonical(controlledBasis.some(Boolean)?controlledBasis:null))throw new SemanticReadInvalidated()
    if(selection.documentContinuityDigest!==undefined&&selection.documentContinuityDigest!==read.continuityDigestFor(stages.at(-1)!.plan))throw new SemanticReadInvalidated()
    const ci:GitHubCIStage[]=[]
    for(const {subject,frontier,digest:expected} of pinnedForward(selection)){
      const stage=await read.includeCI(subject,frontier)
      if(!stage||digest(stage.references)!==expected)throw new SemanticReadInvalidated()
      ci.push(stage)
    }
    if(selection.ciProofDigests&&canonical(selection.ciProofDigests)!==canonical(ci.map(s=>digest(s.references))))throw new SemanticReadInvalidated()
    const heads:GitHubCIStage[]=[]
    for(const source of selection.ciHeads??[]){const stage=await read.includeHead(source);if(!stage)throw new SemanticReadInvalidated();heads.push(stage)}
    if(selection.ciHeadDigests&&canonical(selection.ciHeadDigests)!==canonical(heads.map(s=>digest(s.references))))throw new SemanticReadInvalidated()
    const pins=[...new Map([...reads.flatMap(r=>r.material),...external.flatMap(e=>[e.pin,e.subject,...e.proof.references.flatMap(ref=>ref.basis)]),...subjects.flatMap(subjectMaterial),...ci.flatMap(s=>s.references.flatMap(ref=>[ref.pin,...ref.basis])),...heads.flatMap(s=>[s.pin??unavailable(),s.subject??unavailable(),...s.references.flatMap(ref=>ref.basis)])].map(p=>[canonical(p.key),p])).values()]
    const resources=distinct([...stages.flatMap(s=>s.resources),...external.flatMap(e=>e.resources),...subjects.flatMap(s=>s.resources),...(controlledBasis.some(Boolean)?[authority.controlledTask?.resource??unavailable()]:[]),...ci.flatMap(s=>s.resources),...heads.flatMap(s=>s.resources)])
    if(canonical(pins)!==canonical(selection.material)||canonical(resources)!==canonical(selection.resources))
      throw new SemanticReadInvalidated()
    assertLocalReturnedTargets(selection,reads.flatMap(r=>r.originals),pins.filter(p=>!isLedgerPin(p)))
    for(const pin of selection.publicReselectPins??[])if(!await read.qualifyReselect(pin))throw new SemanticReadInvalidated()
  }
  if(refs.some(r=>!r.current()))throw new SemanticReadInvalidated()
  const finalize:LocalWriteFinalizer=async(proposal,authorize,append)=>{
    let committed:import("./model.js").LedgerRecord|undefined
    await read.release(proposal,0,{
      authorize:async()=>{
        if(refs.some(r=>!r.current()))throw new SemanticReadInvalidated()
        await authorize({material:read.material,resources:read.resources})
      },
      append:verify=>{
        if(refs.some(r=>!r.current()))throw new SemanticReadInvalidated()
        signal.throwIfAborted();committed=append(()=>{
          if(refs.some(r=>!r.current()))throw new SemanticReadInvalidated()
          verify()
        })
      }
    })
    return committed??unavailable()
  }
  return {budget,finalize,includeExternal:read.includeAdmittedExternal}
}

export function verifyRecipient(registry:SemanticAcknowledgements,invocation:SemanticInvocation,authority:LedgerReadAuthority){
  const actual=authority.invocation
  if(invocation.store_instance_id!==registry.instance||invocation.actor.session_id!==actual.sessionID||
    invocation.actor.agent!==actual.agent||invocation.message_id!==actual.messageID||invocation.call_id!==actual.callID)return unavailable()
}
type PreparedLocalRead=Awaited<ReturnType<typeof prepareCurrentLedgerRead>>
type LocalProjection=Readonly<{
  ordered:readonly Readonly<{pin:LocalResolvedLedgerPin;role:string;slots?:readonly number[]}>[];
  // Declares only targets actually included in the projected page and
  // eligible for the specified intent. Supporting originals are not roots.
  returnedTargets:readonly LocalReturnedTarget[];
  intents:readonly LocalReadIntent[];
  serialize(tokens:readonly string[]):string
}>
type LocalProjector=(read:PreparedLocalRead)=>LocalProjection|Promise<LocalProjection>
/** Trusted local projector integration. Reserve actual registry capacity
 * before matching; stage immutable bindings with the complete computation
 * basis; publish atomically only after the exact serialized final assertion.
 * No public history operation is registered by this change. */
export async function executeLocalReadSelection(store:Store,registry:SemanticAcknowledgements,invocation:SemanticInvocation,
  authority:LedgerReadAuthority&LocalCandidateAuthority,signal:AbortSignal,scope:LocalReadScope,
  question:string,offers:number,project:LocalProjector,options?:LocalReadOptions){
  signal.throwIfAborted();verifyRecipient(registry,invocation,authority)
  if(typeof question!=="string"||!question.trim()||question.length>8000)return unavailable()
  const reservation=offers?registry.reserve(invocation,offers):undefined
  try{
    const read=await prepareCurrentLedgerRead(store,authority,signal,scope,offers,undefined,options)
    // Capture the owner result before invoking the trusted projector.
    const view=await project(read)
    const {candidates,originals,boundary,material,resources}=read
    read.budget.check()
    const ordered=view.ordered.map(member=>{
      const match=candidates.find(c=>canonical(c.pin)===canonical(member.pin))
      if(!match||typeof member.role!=="string"||!member.role)return unavailable()
      const meaning=match.record.data.semantic_v1
      const claims=meaning===undefined?[]:Array.from({length:inspectLocalMeaning(meaning,read.boundary.storeID).slots},(_,slot)=>({record:match.pin.key,revision:match.pin.revision,slot}))
      if(member.slots&&(!member.slots.length||new Set(member.slots).size!==member.slots.length||
        member.slots.some(slot=>!Number.isSafeInteger(slot)||slot<0||slot>=Math.max(1,claims.length))))return unavailable()
      return {pin:match.pin,role:member.role,basis:match.basis,claims,...(member.slots?{slots:member.slots}:{})}
    })
    const selection:LocalReadSelection={question,scope:boundary.scope,storeID:boundary.storeID,through:boundary.through,
      asOf:boundary.asOf,sessions:boundary.domains.map(d=>d.sessionID),resources,
      material,ordered,returnedTargets:view.returnedTargets,...read.selectionBasis,...(options?.page?{page:{...options.page,bounds:{maxResponseBytes:read.budget.limits.maxResponseBytes,maxResponseLines:read.budget.limits.maxResponseLines}}}:{})}
    if(view.intents.length>offers||!Array.isArray(view.returnedTargets)||(!view.intents.length&&view.returnedTargets.length))return unavailable()
    const staged=reservation&&view.intents.length?registry.stageLocalSelection(reservation,selection,view.intents,originals,read.externalPins):undefined
    const tokens=staged?.tokens??[]
    const content=view.serialize(tokens)
    await read.release(content,tokens.length)
    signal.throwIfAborted()
    staged?.publish()
    return content
  }finally{registry.release(reservation)}
}
/** A validated local binding names exactly its previous computation domain.
 * Fresh current authority is mandatory for every required Session, and all
 * pinned material must still match. No new domain or record outside its
 * append boundary can silently replace the old basis. The consumer obtains
 * only newly authorized material and must perform its own final release. */
export async function resumeLocalReadSelection(store:Store,registry:SemanticAcknowledgements,invocation:SemanticInvocation,
  authority:LedgerReadAuthority&LocalCandidateAuthority,signal:AbortSignal,token:string,purpose:LocalReadIntent["purpose"],targetKind?:"source"|"claim",offers=0,options?:LocalReadOptions){
  signal.throwIfAborted();verifyRecipient(registry,invocation,authority)
  // Invalid token, wrong recipient or purpose fails before any source lookup.
  let borrowed:ReturnType<SemanticAcknowledgements["borrowLocalSelection"]>
  try{borrowed=registry.borrowLocalSelection(invocation,token,purpose,targetKind)}
  catch(error){if(error instanceof SemanticReaderUnavailable)throw new SemanticReadInvalidated();throw error}
  try{
    const {selection,intent}=borrowed.binding
    const read=await prepareCurrentLedgerRead(store,authority,signal,selection.scope,offers,selection,options)
    if(!borrowed.current())throw new SemanticReadInvalidated()
    assertLocalReturnedTargets(selection,read.originals,read.externalPins)
    return {read:{...read,get selectionBasis(){return read.selectionBasis},get material(){return read.material},get resources(){return read.resources},get externalPins(){return read.externalPins},get ciStages(){return read.ciStages},release:async(content:string,offers:number)=>{
      if(!borrowed.current())throw new SemanticReadInvalidated()
      const result=await read.release(content,offers)
      if(!borrowed.current())throw new SemanticReadInvalidated()
      return result
    }},selection,intent,releaseBinding:borrowed.release}
  }catch(error){
    borrowed.release();signal.throwIfAborted()
    if(error instanceof SemanticReaderUnavailable)throw new SemanticReadInvalidated()
    throw error
  }
}


/** Acknowledgement-origin reads are exact, not a cached page or a fresh
 * broader search. Reauthorize the full acknowledged material first; the
 * consumer owns any subsequent expansion and must share this request budget. */
export async function resumeAcknowledgementRead(store:Store,registry:SemanticAcknowledgements,invocation:SemanticInvocation,
  authority:LedgerReadAuthority&LocalCandidateAuthority,signal:AbortSignal,token:string,purpose:"inspect"|"expand"|"record-reference",
  targetKind:"source"|"claim",offers=0){
  signal.throwIfAborted();verifyRecipient(registry,invocation,authority)
  let borrowed:ReturnType<SemanticAcknowledgements["borrow"]>
  try{borrowed=registry.borrow(invocation,token,purpose,targetKind)}
  catch(error){if(error instanceof SemanticReaderUnavailable)throw new SemanticReadInvalidated();throw error}
  try{
    const {origin,target}=borrowed.binding
    const targetPin=target.kind==="source"?target.pin:claimPin(target.claim,store.reviews.storeID)
    if(canonical(targetPin)!==canonical(origin.record)||
      (target.kind==="claim"&&!origin.claims.some(c=>canonical(c)===canonical(target.claim))))throw new SemanticReadInvalidated()
    const read=await prepareExactLedgerRead(store,authority,signal,origin.record,offers,origin.material)
    if(!borrowed.current())throw new SemanticReadInvalidated()
    if(target.kind==="claim"&&target.claim.slot>=inspectLocalMeaning(read.candidates[0]!.record.data.semantic_v1,read.boundary.storeID).slots)
      throw new SemanticReadInvalidated()
    return {read:{...read,release:async(content:string,count:number)=>{
      if(!borrowed.current())throw new SemanticReadInvalidated()
      const result=await read.release(content,count)
      if(!borrowed.current())throw new SemanticReadInvalidated()
      return result
    }},origin,target,releaseBinding:borrowed.release}
  }catch(error){
    borrowed.release();signal.throwIfAborted()
    if(error instanceof SemanticReaderUnavailable)throw new SemanticReadInvalidated()
    throw error
  }
}

/** For original fragments, validate exact current origin material before the
 * T05 renderer computes/verifies the canonical encoded stream and interval.
 * The verifier is trusted representation-specific code, never a model input. */
export async function resumeExactContinuation(store:Store,registry:SemanticAcknowledgements,invocation:SemanticInvocation,
  authority:LedgerReadAuthority&LocalCandidateAuthority,signal:AbortSignal,token:string,
  verifyStream:(read:Awaited<ReturnType<typeof prepareExactLedgerRead>>,origin:ExactReadOrigin)=>boolean,
  offers=0){
  return resumeExactOrigin(store,registry,invocation,authority,signal,token,"original-next",verifyStream,undefined,offers)
}
export async function resumeExactOrigin(store:Store,registry:SemanticAcknowledgements,invocation:SemanticInvocation,
  authority:LedgerReadAuthority&LocalCandidateAuthority,signal:AbortSignal,token:string,purpose:ExactReadIntent["purpose"],
  verifyStream:(read:Awaited<ReturnType<typeof prepareExactLedgerRead>>,origin:ExactReadOrigin)=>boolean,targetKind?:"source",offers=0){
  signal.throwIfAborted();verifyRecipient(registry,invocation,authority)
  let borrowed:ReturnType<SemanticAcknowledgements["borrowExactContinuation"]>
  try{borrowed=registry.borrowExactOrigin(invocation,token,purpose,targetKind)}
  catch(error){if(error instanceof SemanticReaderUnavailable)throw new SemanticReadInvalidated();throw error}
  try{
    const {origin,intent}=borrowed.binding
    if(!isLedgerPin(origin.source))return unavailable()
    const read=await prepareExactLedgerRead(store,authority,signal,origin.source,offers,origin.material)
    if(!borrowed.current()||!verifyStream(read,origin))throw new SemanticReadInvalidated()
    return {read:{...read,release:async(content:string,count:number)=>{
      if(!borrowed.current())throw new SemanticReadInvalidated()
      const result=await read.release(content,count)
      if(!borrowed.current())throw new SemanticReadInvalidated()
      return result
    }},origin,intent,releaseBinding:borrowed.release}
  }catch(error){
    borrowed.release();signal.throwIfAborted()
    if(error instanceof SemanticReaderUnavailable)throw new SemanticReadInvalidated()
    throw error
  }
}


/** Trusted representation projector; source identity, material, recipient,
 * reservation and final decision are derived by the shared owner path. */
export async function executeExactReadSelection(store:Store,registry:SemanticAcknowledgements,invocation:SemanticInvocation,
  authority:LedgerReadAuthority&LocalCandidateAuthority,signal:AbortSignal,root:unknown,offers:number,
  project:(read:Awaited<ReturnType<typeof prepareExactLedgerRead>>)=>Readonly<{
    stream_sha256:string;from:number;to:number;intents:readonly ExactReadIntent[];serialize(tokens:readonly string[]):string
  }>){
  signal.throwIfAborted();verifyRecipient(registry,invocation,authority)
  const reservation=offers?registry.reserve(invocation,offers):undefined
  try{
    const read=await prepareExactLedgerRead(store,authority,signal,root,offers)
    const selected=read.originals.find(o=>canonical(o.pin)===canonical(root));if(!selected||read.candidates.length!==1)return unavailable()
    const view=project(read);read.budget.check()
    if(view.intents.length>offers)return unavailable()
    const origin:ExactReadOrigin={source:selected.pin,material:read.material,representation_sha256:selected.pin.revision,
      stream_sha256:view.stream_sha256,from:view.from,to:view.to}
    const staged=reservation&&view.intents.length?registry.stageExactSelection(reservation,origin,view.intents):undefined
    const tokens=staged?.tokens??[],content=view.serialize(tokens)
    await read.release(content,tokens.length)
    signal.throwIfAborted();staged?.publish()
    return content
  }finally{registry.release(reservation)}
}

/** Standalone-origin expansion preflight shares the actual request budget
 * with target selection. Return only a staged owner plan, never a grant.
 * The consumer must include its complete cost, material and resources in
 * the single aggregate reservation and final release. */
export async function stageAcknowledgementOrigin(store:Store,registry:SemanticAcknowledgements,invocation:SemanticInvocation,
  authority:LedgerReadAuthority&LocalCandidateAuthority,budget:SemanticReadBudget,token:string,purpose:"inspect"|"expand"|"record-reference",
  targetKind:"source"|"claim"){
  budget.check();verifyRecipient(registry,invocation,authority)
  let borrowed:ReturnType<SemanticAcknowledgements["borrow"]>
  try{borrowed=registry.borrow(invocation,token,purpose,targetKind)}
  catch(error){if(error instanceof SemanticReaderUnavailable)throw new SemanticReadInvalidated();throw error}
  try{
    const {origin,target}=borrowed.binding
    const targetPin=target.kind==="source"?target.pin:claimPin(target.claim,store.reviews.storeID)
    if(canonical(targetPin)!==canonical(origin.record)||(target.kind==="claim"&&!origin.claims.some(c=>canonical(c)===canonical(target.claim))))
      throw new SemanticReadInvalidated()
    const staged=await stageExactLedgerRead(store,authority,budget,origin.record,origin.material)
    if(!borrowed.current())throw new SemanticReadInvalidated()
    return {...staged,origin,target,current:borrowed.current,releaseBinding:borrowed.release}
  }catch(error){
    borrowed.release();budget.signal.throwIfAborted()
    if(error instanceof SemanticReaderUnavailable)throw new SemanticReadInvalidated()
    throw error
  }
}


/** Verify the standalone original's actual immutable representation basis
 * before target admission; stream validation belongs to its trusted encoder.
 * The plan is staged, not finalized: it shares the target request budget. */
export async function stageExactOrigin(store:Store,registry:SemanticAcknowledgements,invocation:SemanticInvocation,
  authority:LedgerReadAuthority&LocalCandidateAuthority,budget:SemanticReadBudget,token:string,purpose:ExactReadIntent["purpose"],
  verifyStream:(record:NonNullable<StagedLocalRead["plan"]["verifiedOrigin"]>,origin:ExactReadOrigin)=>boolean,targetKind?:"source"){
  budget.check();verifyRecipient(registry,invocation,authority)
  let borrowed:ReturnType<SemanticAcknowledgements["borrowExactOrigin"]>
  try{borrowed=registry.borrowExactOrigin(invocation,token,purpose,targetKind)}
  catch(error){if(error instanceof SemanticReaderUnavailable)throw new SemanticReadInvalidated();throw error}
  try{
    const {origin,intent}=borrowed.binding
    if(!isLedgerPin(origin.source))return unavailable()
    const staged=await stageExactLedgerRead(store,authority,budget,origin.source,origin.material)
    if(!borrowed.current()||!staged.plan.verifiedOrigin||!verifyStream(staged.plan.verifiedOrigin,origin))throw new SemanticReadInvalidated()
    return {...staged,origin,intent,current:borrowed.current,releaseBinding:borrowed.release}
  }catch(error){
    borrowed.release();budget.signal.throwIfAborted()
    if(error instanceof SemanticReaderUnavailable)throw new SemanticReadInvalidated()
    throw error
  }
}
