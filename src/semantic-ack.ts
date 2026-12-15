import { createHash, randomBytes, randomUUID } from "node:crypto"
import { canonical, ProcessingBudget, PROCESSING_LIMITS, uid, type Actor, type Focus } from "./model.js"
import type { Store } from "./store.js"
import { decodeSemanticAcknowledgement } from "./semantic-history-wire.js"
import { semanticGitHubAccess, type LedgerReadAuthority } from "./semantic-domain.js"
import { semanticNativeReadRequest } from "./semantic-native-request.js"
import { validCIFrontier, type GitHubCIFrontier } from "./external-originals.js"
import type { LocalReadScope } from "./semantic-domain.js"
import { SemanticReaderUnavailable, localPin, semanticPin, isLedgerPin, type LocalResolvedLedgerPin, type SemanticResolvedPin, type LocalReadOriginal } from "./semantic-reader.js"
import { parseLocalBaseWrite, recordKnownGitHubRequests, type LocalBaseWriteAuthority, type LocalWriteFinalizer, type PageWriteBasis } from "./semantic-record.js"
import { SemanticAdmission, SemanticReadBudget } from "./semantic-read-budget.js"
import type { LedgerRecord } from "./model.js"
import { inspectLocalMeaning, claimPin, type LocalClaimKey, type LocalSemanticValue, type ReturnedReferenceResolver } from "./semantic-meaning.js"

/** Trusted composition seam, not a native eligibility detector. No default
 * production implementation, configuration switch, or caller grant exists. */
export type SemanticDeployment = Readonly<{directory:string;project_id:string;workspace_id:string|null;state_path:string}>
export type SemanticInvocation = Readonly<{actor:Actor;message_id:string;call_id:string;location:SemanticDeployment;store_instance_id:string}>
type AcknowledgementLimits=Readonly<{maxBytes:number;maxLines:number}>
export type SemanticRecordingAuthority = LocalBaseWriteAuthority & {
  // Trusted actual delivery profile, already accounting for outer wrappers.
  // Null/unknown cannot qualify protected output. No caller or host-default
  // assumption supplies this value.
  readonly acknowledgementLimits:AcknowledgementLimits|null
  // Actual recipient/provider/result/retention authority for these exact
  // acknowledgement bytes, independent from the earlier Store retention.
  assertAcknowledgement(material:readonly SemanticResolvedPin[],contentSHA256:string):void|Promise<void>
}
export type SemanticRecordingOwner = {
  assertDeployment(location:SemanticDeployment):void|Promise<void>
  forInvocation(invocation:SemanticInvocation):SemanticRecordingAuthority
}
const refuse=():never=>{throw new SemanticReaderUnavailable()}
const sha=(content:string)=>createHash("sha256").update(content,"utf8").digest("hex")
const publicPin=(pin:SemanticResolvedPin)=>({key:pin.key,revision:pin.revision,representation:pin.representation})
type Scope=LocalSemanticValue["statement"]["scope"]
function publicScope(scope:Scope){
  return {conditions:scope.conditions,proposition:scope.proposition,subjects:scope.subjects.map(subject=>{
    if(subject.kind==="described")return {kind:"described",description:subject.description}
    if(subject.kind==="work")return {kind:"work",ref:subject.ref}
    const ref=subject.ref
    return {kind:"source",ref:ref.state==="qualified"?{state:"qualified",locator:ref.locator,reason:ref.reason}:
      {state:"established",pin:publicPin(ref.pin),basis:ref.basis.map(publicPin)}}
  })}
}
export type LocalReadTarget={kind:"claim";claim:LocalClaimKey}|{kind:"source";pin:SemanticResolvedPin}
type Target=LocalReadTarget
type Intent="record-reference"|"inspect"|"expand"
type Origin={record:LocalResolvedLedgerPin;claims:readonly LocalClaimKey[];material:readonly SemanticResolvedPin[]}
type Binding={recipient:string;intent:Intent;origin:Origin;target:Target}
/** Private local read subset of ARS-018 §4. No cached authority or response
 * bytes. Full public page/action variants and their projection are T05. */
export type LocalReadSelection=Readonly<{
  question:string;scope:LocalReadScope;storeID:string;through:number;asOf:string;
  sessions:readonly string[];resources:readonly string[];material:readonly SemanticResolvedPin[];
  ordered:readonly Readonly<{pin:LocalResolvedLedgerPin;role:string;basis:readonly SemanticResolvedPin[];claims?:readonly LocalClaimKey[];slots?:readonly number[]}>[];
  returnedTargets:readonly LocalReturnedTarget[];
  page?:Readonly<{limit:number;temporal:"current"|"historical";description?:string;subject?:SemanticResolvedPin;pair?:readonly [SemanticResolvedPin,SemanticResolvedPin];bounds?:Readonly<{maxResponseBytes:number;maxResponseLines:number}>}>;
  // Exact standalone/known-subject origins and separately pinned target inventory.
  exactOrigins?:readonly Readonly<{root:LocalResolvedLedgerPin;material:readonly SemanticResolvedPin[]}>[];
  targetBasis?:Readonly<{material:readonly SemanticResolvedPin[];resources:readonly string[]}>
  controlledBasisByPlan?:readonly (string|null)[]
  ciSubjects?:readonly import("./semantic-github-pin.js").GitHubCommitPin[]
  externalOrigins?:readonly Readonly<{pin:import("./semantic-github-pin.js").GitHubResolvedPin;representation_sha256:string}>[]
  externalSubjects?:readonly import("./semantic-github-pin.js").GitHubResolvedPin[]
  externalSubjectDigests?:readonly string[]
  publicReselectPins?:readonly import("./semantic-github-pin.js").GitHubResolvedPin[]
  ciProofDigests?:readonly string[]
  ciFrontiers?:readonly GitHubCIFrontier[]
  ciHeads?:readonly import("./semantic-github-pin.js").GitHubCIPin[]
  ciHeadDigests?:readonly string[]
  documentContinuityDigest?:string
}>
export type LocalReadIntent=
  | Readonly<{purpose:"continue-foundation";position:number}>
  | Readonly<{purpose:"current-page";position:number;count:number}>
  | Readonly<{purpose:"inspect";target:SemanticResolvedPin}>
  | Readonly<{purpose:"original-next";target:SemanticResolvedPin;offset:number;stream_sha256:string}>
  | Readonly<{purpose:"expand";target:LocalReadTarget;direction:"outgoing"|"incoming"|"both";role:string|null;question:string;limit:number}>
  | Readonly<{purpose:"compare";left:LocalReadTarget;right:LocalReadTarget;question:string;limit:number}>
  | Readonly<{purpose:"record-reference";target:LocalReadTarget}>
/** Explicitly included targets, independently eligible for the named
 * purpose in this page. Neither ordering nor material membership is an offer. */
export type LocalReturnedTarget=Readonly<{
  purpose:Exclude<LocalReadIntent["purpose"],"continue-foundation"|"original-next"|"current-page">;
  target:LocalReadTarget
}>
export type ExactReadOrigin=Readonly<{source:SemanticResolvedPin;material:readonly SemanticResolvedPin[];
  representation_sha256:string;stream_sha256:string;from:number;to:number}>
export type ExactReadIntent=
  | Readonly<{purpose:"original-next";offset:number;fragment_bound:number;response_bounds?:Readonly<{maxResponseBytes:number;maxResponseLines:number}>}>
  | Readonly<{purpose:"expand";target:Readonly<{kind:"source";pin:SemanticResolvedPin}>;direction:"incoming"|"both";role:string|null;question:string;limit:number}>
  | Readonly<{purpose:"record-reference";target:Readonly<{kind:"source";pin:SemanticResolvedPin}>}>
type ExactReadBinding={kind:"exact-read";recipient:string;origin:ExactReadOrigin;intent:ExactReadIntent}
type LocalReadBinding={kind:"local-read";recipient:string;selection:LocalReadSelection;intent:LocalReadIntent}
type Entry={binding:Binding|LocalReadBinding|ExactReadBinding;bytes:number;borrowed:number;group?:string}
export type PageRecordingReference=Readonly<{selection:LocalReadSelection;target:LocalReadTarget;current():boolean}>
type BorrowedRecordReference=Readonly<{target:LocalReadTarget;material:readonly SemanticResolvedPin[];selection?:LocalReadSelection;exactOrigin?:ExactReadOrigin;current():boolean;release():void}>
export type PageRecordingPreparation=Readonly<{budget:SemanticReadBudget;finalize:LocalWriteFinalizer;includeExternal?:(pin:import("./semantic-github-pin.js").GitHubResolvedPin,resources:readonly string[])=>void}>
function immutable<T>(value:T):T{
  if(value&&typeof value==="object"){
    for(const child of Object.values(value))immutable(child)
    Object.freeze(value)
  }
  return value
}
type Reservation={recipient:string;count:number;bytes:number;active:boolean;victims:readonly string[]}
const BINDING_BYTES=131072, CAPACITY=8388608
const recipient=(i:SemanticInvocation)=>canonical({session:i.actor.session_id,agent:i.actor.agent,location:i.location,instance:i.store_instance_id,format:1})
const handle=()=> "sk1_"+randomBytes(24).toString("base64url")
const shape=(v:object,keys:readonly string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const validHash=(v:string)=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v)
const validNeed=(question:string,limit:number)=>typeof question==="string"&&!!question.trim()&&question.length<=8000&&Number.isSafeInteger(limit)&&limit>0&&limit<=20
const evidenceRoles=new Set(["subject","citation","support","challenge","method","conditions","verification-result","authority-basis","applicability-basis","continuity-basis","tested-checkout","workflow-head"])
function selectionTarget(selection:LocalReadSelection,purpose:LocalReturnedTarget["purpose"],target:LocalReadTarget){
  if(!target||typeof target!=="object")return false
  return selection.returnedTargets.some(offer=>offer.purpose===purpose&&canonical(offer.target)===canonical(target))
}

/** Validate explicit targets against exact, actually hydrated owner originals
 * (including supporting observations). The caller supplies the actual read
 * plan's immutable original descriptors, not a projector-chosen grant.
 * Reuse on page-bound resolution after full parent read admission. */
export function assertLocalReturnedTargets(selection:LocalReadSelection,originals:readonly LocalReadOriginal[],external:readonly SemanticResolvedPin[]=[]){
  // Each of the at most 20 intents has at most two target endpoints.
  if(!Array.isArray(selection.returnedTargets)||selection.returnedTargets.length>40)return refuse()
  const material=new Set(selection.material.map(pin=>canonical(pin)))
  const eligible=new Map(originals.map(original=>[canonical(original.pin),original]))
  const externalEligible=new Set(external.filter(p=>!isLedgerPin(p)).map(p=>canonical(p)))
  const seen=new Set<string>()
  for(const offer of selection.returnedTargets){
    if(!offer||typeof offer!=="object"||!shape(offer,["purpose","target"])||
      !["inspect","expand","compare","record-reference"].includes(offer.purpose))return refuse()
    const target=offer.target
    if(!target||typeof target!=="object")return refuse()
    let pin:SemanticResolvedPin
    if(target.kind==="source"&&shape(target,["kind","pin"])){
      pin=semanticPin(target.pin,selection.storeID)
    }else if(target.kind==="claim"&&shape(target,["kind","claim"])&&offer.purpose!=="inspect"){
      const claim=target.claim
      if(!claim||typeof claim!=="object"||!shape(claim,["record","revision","slot"])||
        !Number.isSafeInteger(claim.slot)||claim.slot<0)return refuse()
      pin=claimPin(claim,selection.storeID)
    }else return refuse()
    const identity=canonical(pin),original=eligible.get(identity)
    if(!material.has(identity)||(!original&&!externalEligible.has(identity))||
      (target.kind==="claim"&&(!original||target.claim.slot>=original.claimSlots)))return refuse()
    const id=canonical(offer)
    if(seen.has(id))return refuse()
    seen.add(id)
  }
}

/** Process-local standalone acknowledgement bindings. Only published entries
 * are resolvable. Reservation never evicts a different recipient or an
 * in-flight entry. Disposal invalidates all tokens. */
export class SemanticAcknowledgements{
  readonly instance=randomUUID()
  private entries=new Map<string,Entry>()
  private reservations=new Set<Reservation>()
  private disposed=false
  clear(){this.disposed=true;this.entries.clear();this.reservations.clear()}
  reserve(invocation:SemanticInvocation,count:number):Reservation{
    if(this.disposed||invocation.store_instance_id!==this.instance||!Number.isSafeInteger(count)||count<1||count>20)return refuse()
    const owner=recipient(invocation),bytes=count*BINDING_BYTES
    const victims:string[]=[]
    const fits=()=>{
      const retained=[...this.entries.entries()].filter(([token])=>!victims.includes(token)).map(([,entry])=>entry)
      const local=retained.filter(e=>e.binding.recipient===owner).length+
        [...this.reservations].filter(r=>r.recipient===owner).reduce((n,r)=>n+r.count,0)
      const total=retained.length+[...this.reservations].reduce((n,r)=>n+r.count,0)
      const size=retained.reduce((n,e)=>n+e.bytes,0)+[...this.reservations].reduce((n,r)=>n+r.bytes,0)
      return local+count<=64&&total+count<=256&&size+bytes<=CAPACITY
    }
    // Reserve capacity without deleting old handles. Another pending
    // reservation's eviction cannot be counted as free capacity.
    const alreadyReserved=new Set([...this.reservations].flatMap(r=>r.victims))
    for(const [token,entry] of this.entries){
      if(fits())break
      if(entry.binding.recipient!==owner||victims.includes(token))continue
      const group=entry.group?[...this.entries].filter(([,e])=>e.group===entry.group):[[token,entry] as const]
      if(group.every(([key,e])=>e.binding.recipient===owner&&!e.borrowed&&!alreadyReserved.has(key)))
        victims.push(...group.map(([key])=>key))
    }
    if(!fits())return refuse()
    const reservation={recipient:owner,count,bytes,active:true,victims:Object.freeze(victims)}
    this.reservations.add(reservation);return reservation
  }
  release(reservation:Reservation|undefined){
    if(reservation){reservation.active=false;this.reservations.delete(reservation)}
  }
  /** Classify only an existing recipient/purpose-bound action. No owner access
   * or fallback after a failed read. The consumer must still borrow/revalidate. */
  historyBinding(invocation:SemanticInvocation,token:string,operation:"inspect"|"expand"|"continue"|"compare"|"open-report"){
    if(this.disposed||invocation.store_instance_id!==this.instance||!/^sk1_[A-Za-z0-9_-]{32}$/.test(token))return refuse()
    const entry=this.entries.get(token)
    if(!entry||entry.binding.recipient!==recipient(invocation))return refuse()
    const b=entry.binding
    const purpose=typeof b.intent==="string"?b.intent:b.intent.purpose
    if(operation==="continue"?purpose!=="continue-foundation"&&purpose!=="original-next":operation==="open-report"?purpose!=="current-page":purpose!==operation)return refuse()
    return {kind:"kind" in b?b.kind:"acknowledgement" as const,purpose}
  }
  /** Standalone recording offers share the ordinary writer's exact dependency
   * closure. A page-origin reference must not detach from its parent. */
  borrowRecordReference(invocation:SemanticInvocation,token:string,kind:"source"|"claim"):BorrowedRecordReference{
    const entry=this.entries.get(token)
    if(entry&&"kind" in entry.binding&&entry.binding.kind==="local-read"){
      const borrowed=this.borrowLocalSelection(invocation,token,"record-reference",kind)
      const {selection,intent}=borrowed.binding
      if(intent.purpose!=="record-reference"){borrowed.release();return refuse()}
      return {target:intent.target,selection,material:selection.material,current:borrowed.current,release:borrowed.release}
    }
    if(entry&&"kind" in entry.binding&&entry.binding.kind==="exact-read"){
      if(kind!=="source")return refuse()
      const borrowed=this.borrowExactOrigin(invocation,token,"record-reference","source")
      const {origin,intent}=borrowed.binding
      if(intent.purpose!=="record-reference"){borrowed.release();return refuse()}
      return {target:intent.target,material:origin.material,exactOrigin:origin,current:borrowed.current,release:borrowed.release}
    }
    const borrowed=this.borrow(invocation,token,"record-reference",kind)
    return {target:borrowed.binding.target,material:borrowed.binding.origin.material,current:borrowed.current,release:borrowed.release}
  }
  borrow(invocation:SemanticInvocation,token:string,intent:Intent,kind:"source"|"claim"){
    if(this.disposed||invocation.store_instance_id!==this.instance||!/^sk1_[A-Za-z0-9_-]{32}$/.test(token))return refuse()
    const entry=this.entries.get(token)
    if(!entry||"kind" in entry.binding||entry.binding.recipient!==recipient(invocation)||entry.binding.intent!==intent||entry.binding.target.kind!==kind)return refuse()
    entry.borrowed++
    let released=false
    return {binding:entry.binding,current:()=>!released&&!this.disposed&&this.entries.get(token)===entry,release(){if(!released){released=true;entry.borrowed--}}}
  }
  stage(reservation:Reservation,bindings:readonly Binding[]){
    return this.stageBindings(reservation,bindings)
  }
  stageLocalSelection(reservation:Reservation,selection:LocalReadSelection,intents:readonly LocalReadIntent[],originals:readonly LocalReadOriginal[],external:readonly SemanticResolvedPin[]=[]){
    if(!intents.length||intents.length>20)return refuse()
    const material=new Set(selection.material.map(pin=>canonical(pin)))
    if(!selection.question.trim()||selection.question.length>8000||!Number.isSafeInteger(selection.through)||selection.through<0||
      selection.ordered.some(member=>!material.has(canonical(member.pin))||member.basis.some(pin=>!material.has(canonical(pin)))||
        (member.slots!==undefined&&(!member.slots.length||new Set(member.slots).size!==member.slots.length||
          member.slots.some(slot=>!Number.isSafeInteger(slot)||slot<0||slot>=Math.max(1,originals.find(o=>canonical(o.pin)===canonical(member.pin))?.claimSlots??0)))))||
      new Set(selection.ordered.map(member=>canonical(member.pin.key))).size!==selection.ordered.length)return refuse()
    const subjects=selection.ciSubjects??[],frontiers=selection.ciFrontiers??[],digests=selection.ciProofDigests??[]
    if(subjects.length!==frontiers.length||subjects.length!==digests.length||
      frontiers.some(f=>!validCIFrontier(f))||digests.some(d=>!validHash(d)))return refuse()
    assertLocalReturnedTargets(selection,originals,external)
    for(const intent of intents){
      if(intent.purpose==="continue-foundation"){
        if(!shape(intent,["purpose","position"])||!Number.isSafeInteger(intent.position)||intent.position<0||intent.position>=selection.ordered.length)return refuse()
      }else if(intent.purpose==="current-page"){
        if(!shape(intent,["purpose","position","count"])||!Number.isSafeInteger(intent.position)||intent.position<0||
          !Number.isSafeInteger(intent.count)||intent.count<1||intent.count>20||intent.position+intent.count>selection.ordered.length)return refuse()
      }else if(intent.purpose==="original-next"){
        if(!shape(intent,["purpose","target","offset","stream_sha256"])||!Number.isSafeInteger(intent.offset)||intent.offset<1||!validHash(intent.stream_sha256)||
          !selectionTarget(selection,"inspect",{kind:"source",pin:intent.target}))return refuse()
      }else if(intent.purpose==="inspect"){
        if(!shape(intent,["purpose","target"])||!selectionTarget(selection,"inspect",{kind:"source",pin:intent.target}))return refuse()
      }else if(intent.purpose==="expand"){
        if(!shape(intent,["purpose","target","direction","role","question","limit"])||!selectionTarget(selection,"expand",intent.target)||
          !["outgoing","incoming","both"].includes(intent.direction)||(intent.role!==null&&!evidenceRoles.has(intent.role))||
          !validNeed(intent.question,intent.limit))return refuse()
      }else if(intent.purpose==="compare"){
        if(!shape(intent,["purpose","left","right","question","limit"])||!selectionTarget(selection,"compare",intent.left)||
          !selectionTarget(selection,"compare",intent.right)||canonical(intent.left)===canonical(intent.right)||!validNeed(intent.question,intent.limit))return refuse()
      }else if(intent.purpose==="record-reference"){
        if(!shape(intent,["purpose","target"])||!selectionTarget(selection,"record-reference",intent.target))return refuse()
      }else return refuse()
    }
    const bindings:LocalReadBinding[]=intents.map(intent=>({kind:"local-read",recipient:reservation.recipient,selection,intent}))
    return this.stageBindings(reservation,bindings,randomUUID())
  }
  borrowLocalSelection(invocation:SemanticInvocation,token:string,purpose:LocalReadIntent["purpose"],targetKind?:"source"|"claim"){
    if(this.disposed||invocation.store_instance_id!==this.instance||!/^sk1_[A-Za-z0-9_-]{32}$/.test(token))return refuse()
    const entry=this.entries.get(token)
    if(!entry||!("kind" in entry.binding)||entry.binding.kind!=="local-read"||
      entry.binding.recipient!==recipient(invocation)||entry.binding.intent.purpose!==purpose||
      (entry.binding.intent.purpose==="record-reference"?entry.binding.intent.target.kind!==targetKind:targetKind!==undefined))return refuse()
    const binding=entry.binding
    entry.borrowed++
    let released=false
    return {binding,current:()=>!released&&!this.disposed&&this.entries.get(token)===entry,release(){if(!released){released=true;entry.borrowed--}}}
  }
  /** Exact fragment handles remain separate from page positions and record
   * acknowledgements. No bytes or authorization receipt enter the binding. */
  stageExactContinuation(reservation:Reservation,origin:ExactReadOrigin,intent:Extract<ExactReadIntent,{purpose:"original-next"}>){
    return this.stageExactSelection(reservation,origin,[intent])
  }
  stageExactSelection(reservation:Reservation,origin:ExactReadOrigin,intents:readonly ExactReadIntent[]){
    if(!shape(origin,["source","material","representation_sha256","stream_sha256","from","to"])||
      !validHash(origin.representation_sha256)||(isLedgerPin(origin.source)&&origin.representation_sha256!==origin.source.revision)||!validHash(origin.stream_sha256)||
      !Number.isSafeInteger(origin.from)||origin.from<0||!Number.isSafeInteger(origin.to)||origin.to<=origin.from||origin.to-origin.from>8192||
      !origin.material.some(p=>canonical(p)===canonical(origin.source))||!intents.length||intents.length>20)return refuse()
    for(const intent of intents){
      if(intent.purpose==="original-next"){
        const bounds=intent.response_bounds
        if(!shape(intent,bounds===undefined?["purpose","offset","fragment_bound"]:["purpose","offset","fragment_bound","response_bounds"])||intent.offset!==origin.to||
          !Number.isSafeInteger(intent.fragment_bound)||intent.fragment_bound<1||intent.fragment_bound>8192||
          bounds!==undefined&&(!shape(bounds,["maxResponseBytes","maxResponseLines"])||!Number.isSafeInteger(bounds.maxResponseBytes)||
            bounds.maxResponseBytes<1||bounds.maxResponseBytes>32768||!Number.isSafeInteger(bounds.maxResponseLines)||
            bounds.maxResponseLines<1||bounds.maxResponseLines>1000))return refuse()
      }else if(intent.purpose==="expand"){
        if(!shape(intent,["purpose","target","direction","role","question","limit"])||!shape(intent.target,["kind","pin"])||
          intent.target.kind!=="source"||canonical(intent.target.pin)!==canonical(origin.source)||
          !["incoming","both"].includes(intent.direction)||(intent.role!==null&&!evidenceRoles.has(intent.role))||
          !validNeed(intent.question,intent.limit))return refuse()
      }else if(intent.purpose==="record-reference"){
        if(!shape(intent,["purpose","target"])||!shape(intent.target,["kind","pin"])||
          intent.target.kind!=="source"||canonical(intent.target.pin)!==canonical(origin.source))return refuse()
      }else return refuse()
    }
    return this.stageBindings(reservation,intents.map(intent=>({kind:"exact-read" as const,recipient:reservation.recipient,origin,intent})))
  }
  borrowExactContinuation(invocation:SemanticInvocation,token:string){
    return this.borrowExactOrigin(invocation,token,"original-next")
  }
  borrowExactOrigin(invocation:SemanticInvocation,token:string,purpose:ExactReadIntent["purpose"],targetKind?:"source"){
    if(this.disposed||invocation.store_instance_id!==this.instance||!/^sk1_[A-Za-z0-9_-]{32}$/.test(token))return refuse()
    const entry=this.entries.get(token)
    if(!entry||!("kind" in entry.binding)||entry.binding.kind!=="exact-read"||entry.binding.recipient!==recipient(invocation)||
      entry.binding.intent.purpose!==purpose||(purpose==="record-reference"?targetKind!=="source":targetKind!==undefined))return refuse()
    const binding=entry.binding
    entry.borrowed++
    let released=false
    return {binding,current:()=>!released&&!this.disposed&&this.entries.get(token)===entry,release(){if(!released){released=true;entry.borrowed--}}}
  }
  private stageBindings(reservation:Reservation,bindings:readonly (Binding|LocalReadBinding|ExactReadBinding)[],group?:string){
    if(this.disposed||!reservation.active||!this.reservations.has(reservation)||bindings.length>reservation.count)return refuse()
    const staged=new Map<string,Entry>()
    for(const binding of bindings){
      if(binding.recipient!==reservation.recipient)return refuse()
      const serialized=canonical(binding,new ProcessingBudget(BINDING_BYTES)),bytes=Buffer.byteLength(serialized,"utf8")
      if(bytes>BINDING_BYTES)return refuse()
      let token=handle();while(this.entries.has(token)||staged.has(token))token=handle()
      // No mutable caller object retained in a process binding.
      staged.set(token,{binding:immutable(JSON.parse(serialized) as Binding|LocalReadBinding|ExactReadBinding),bytes,borrowed:0,...(group?{group}:{})})
    }
    return {tokens:[...staged.keys()],publish:()=>{
      if(this.disposed||!reservation.active||!this.reservations.has(reservation))return refuse()
      if([...staged.keys()].some(token=>this.entries.has(token))||reservation.victims.some(token=>(this.entries.get(token)?.borrowed??0)>0))return refuse()
      for(const token of reservation.victims)this.entries.delete(token)
      this.release(reservation)
      for(const [token,entry] of staged)this.entries.set(token,entry)
    }}
  }
}

function claims(pin:LocalResolvedLedgerPin,value:LocalSemanticValue){
  return [value.statement,...value.additional.map(a=>a.meaning)].map((meaning,slot)=>({
    id:{record:pin.key,revision:pin.revision,slot},qualification:"authored" as const,scope:publicScope(meaning.scope)
  }))
}
const placeholderTokens=Array.from({length:4},(_,i)=>"sk1_"+String(i).repeat(32))
function acknowledgement(pin:LocalResolvedLedgerPin,value:LocalSemanticValue,tokens:readonly string[]){
  const all=claims(pin,value),base=all[0]!.id,source=publicPin(pin)
  return {format:"loom-semantic-record/v1" as const,record:source,claims:all,
    navigation:[
      {purpose:"inspect",label:"Inspect recorded original",description:"Read this exact recorded source under current authority.",
        tool:"loom.history",target:source,input:{operation:"inspect",handle:tokens[0]}},
      {purpose:"expand",label:"Find related work",description:"Start a fresh authorized selection for this exact authored claim.",
        tool:"loom.history",target:{kind:"proposition",id:base},direction:"both",role:null,input:{operation:"expand",handle:tokens[1]}}
    ],
    record_references:[
      {label:"Reference recorded claim",description:"Use this reference in a later ordinary claim relation or dependency.",
        target:{kind:"claim",claim:base},reference:{kind:"returned",target_kind:"claim",handle:tokens[2]}},
      {label:"Reference recorded source",description:"Cite this exact recorded source in ordinary recording.",
        target:{kind:"source",pin:source},reference:{kind:"returned",target_kind:"source",handle:tokens[3]}}
    ]}
}
const ACKNOWLEDGEMENT_LIMITS=Object.freeze({maxBytes:32768,maxLines:1000})
function qualifiedLimits(authority:SemanticRecordingAuthority):AcknowledgementLimits{
  const limit=authority.acknowledgementLimits
  if(!limit||!Number.isSafeInteger(limit.maxBytes)||limit.maxBytes<1||
    !Number.isSafeInteger(limit.maxLines)||limit.maxLines<1)return refuse()
  return {maxBytes:Math.min(limit.maxBytes,ACKNOWLEDGEMENT_LIMITS.maxBytes),
    maxLines:Math.min(limit.maxLines,ACKNOWLEDGEMENT_LIMITS.maxLines)}
}
function checkEnvelope(content:string,limit:AcknowledgementLimits){
  // Count delivered bytes and lines, after escaping, across the complete
  // envelope. Never truncate the JSON or spill protected material.
  if(Buffer.byteLength(content,"utf8")>limit.maxBytes||content.split("\n").length>limit.maxLines)return refuse()
  decodeSemanticAcknowledgement(content)
  return content
}
function envelope(result:ReturnType<typeof acknowledgement>){
  return JSON.stringify({result})
}

export const SEMANTIC_RECORD_FIELDS=["operation","kind","statement","action_id","node_id","session_only","evidence_ids","artifact_refs","verdict","semantic"] as const
export function semanticRecordInput(input:unknown){
  canonical(input,new ProcessingBudget(PROCESSING_LIMITS.recordChars))
  if(!input||typeof input!=="object"||Array.isArray(input)||![Object.prototype,null].includes(Object.getPrototypeOf(input)))return refuse()
  const request=input as Record<string,unknown>
  for(const key of Reflect.ownKeys(request)){
    const field=Object.getOwnPropertyDescriptor(request,key)
    if(typeof key!=="string"||!(SEMANTIC_RECORD_FIELDS as readonly string[]).includes(key)||!field||!field.enumerable||!("value" in field)||field.value===undefined)return refuse()
  }
  if(request.operation!=="add"||!Object.hasOwn(request,"semantic")||!Object.hasOwn(request,"kind")||!Object.hasOwn(request,"statement"))return refuse()
  if(Object.hasOwn(request,"action_id"))uid(request.action_id)
  if(Object.hasOwn(request,"node_id")){uid(request.node_id);if(!Object.hasOwn(request,"action_id"))return refuse()}
  if(Object.hasOwn(request,"session_only")&&(typeof request.session_only!=="boolean"||
    request.session_only===true&&(Object.hasOwn(request,"action_id")||Object.hasOwn(request,"node_id"))))return refuse()
  const {operation:_,action_id:__,node_id:___,session_only:____,...record}=request
  return record
}

/** Actual registered add delegates here only after a trusted owner has been
 * composed. It is still the ordinary Store record transaction. No new tool,
 * formal work prerequisite, learning execution, or automatic replay. */
export async function executeSemanticRecord(store:Store,registry:SemanticAcknowledgements,invocation:SemanticInvocation,
  focus:()=>Focus|undefined,input:unknown,authority:SemanticRecordingAuthority,signal:AbortSignal,
  preparePages?:(refs:readonly PageRecordingReference[],admission:SemanticAdmission)=>Promise<PageRecordingPreparation>,nativeAuthority?:LedgerReadAuthority):Promise<string>{
  signal.throwIfAborted()
  const admission=new SemanticAdmission(signal),finalWrite=admission.reserve(),acknowledge=admission.reserve()
  await admission.run(()=>authority.assertRoute())
  signal.throwIfAborted()
  const limits=qualifiedLimits(authority)
  const currentLimits=()=> {
    const current=qualifiedLimits(authority)
    return {maxBytes:Math.min(limits.maxBytes,current.maxBytes),maxLines:Math.min(limits.maxLines,current.maxLines)}
  }
  const actualFocus=focus()
  const borrowed:BorrowedRecordReference[]=[]
  const references=new Map<string,BorrowedRecordReference>()
  let reservation:Reservation|undefined
  const resolve:ReturnedReferenceResolver=(kind,token)=>{
    const key=kind+":"+token,existing=references.get(key)
    if(existing){if(!existing.current())return refuse();return existing.target}
    const entry=registry.borrowRecordReference(invocation,token,kind)
    borrowed.push(entry);references.set(key,entry)
    return entry.target
  }
  try{
    // Decode all references before any target lookup. A page offer keeps its
    // parent binding borrowed through both final authorization and append.
    const known=recordKnownGitHubRequests(input,resolve)
    if(!known.length)parseLocalBaseWrite(input,store.reviews.storeID,invocation.actor,resolve)
    const pages=borrowed.flatMap(ref=>ref.selection?[{selection:ref.selection,target:ref.target,current:ref.current}]:[])
    if(pages.length&&!authority.assertPageWrite)return refuse()
    const prepared=pages.length?await (preparePages??refuse())(pages,admission):undefined
    if(prepared&&prepared.budget.admission!==admission)return refuse()
    signal.throwIfAborted()
    const budget=prepared?.budget??(nativeAuthority?.github?new SemanticReadBudget(signal,nativeAuthority.limits,admission):undefined)
    const github=budget&&nativeAuthority?semanticGitHubAccess(nativeAuthority,budget):undefined
    const exact=new Map<string,SemanticResolvedPin>(),resources=new Set<string>()
    const externalPins=new Map<string,import("./semantic-github-pin.js").GitHubResolvedPin>()
    const acceptExternal=(pin:import("./semantic-github-pin.js").GitHubResolvedPin,selected:readonly string[])=>{
      externalPins.set(canonical(pin),pin)
      if(prepared)(prepared.includeExternal??refuse())(pin,selected)
      for(const resource of selected)resources.add(resource)
    }
    // A standalone inspection reference binds the actual representation,
    // not just a durable tuple. Re-read it before the ordinary append.
    for(const entry of borrowed){
      const origin=entry.exactOrigin
      if(!origin||isLedgerPin(origin.source))continue
      if(!github||!entry.current())return refuse()
      const source=origin.source,original=await github.original(source,source.representation,source.revision,origin.representation_sha256)
      const stream=canonical({encoding:"owner-fields",value:original.value},new ProcessingBudget(PROCESSING_LIMITS.valueChars))
      if(sha(stream)!==origin.stream_sha256||!entry.current())return refuse()
      acceptExternal(source,original.resources)
    }
    const assertExternal=async(pin:import("./external-originals.js").GitHubResolvedPin)=>{
      if(!github)return refuse()
      const stage=await github.identity(pin)
      if(stage.coverage!=="exact"||!stage.pin||canonical(stage.pin)!==canonical(pin))return refuse()
      acceptExternal(pin,stage.resources)
    }
    for(const request of known){
      if(!github)return refuse()
      const stage=prepared?await github.recordKnownIdentity(request):await github.identity(request)
      if(stage.coverage!=="exact"||!stage.pin)return refuse()
      exact.set(canonical(request),stage.pin)
      acceptExternal(stage.pin,stage.resources)
    }
    const resolveKnown=(request:unknown)=>exact.get(canonical(request))??refuse()
    if(known.length)parseLocalBaseWrite(input,store.reviews.storeID,invocation.actor,resolve,resolveKnown)
    const authorize=async(proposal:string,material:readonly SemanticResolvedPin[],parent?:PageWriteBasis)=>{
      const current=new Set(material.map(p=>canonical(p)))
      for(const entry of borrowed)
        if(!entry.current()||(!entry.selection&&entry.material.some(p=>!current.has(canonical(p)))))return refuse()
      if(!!parent!==!!prepared)return refuse()
      const parsed=JSON.parse(proposal) as {semantic:unknown}
      const value=inspectLocalMeaning(parsed.semantic,store.reviews.storeID,invocation.actor).semantic
      const preview:LocalResolvedLedgerPin={key:{kind:"ledger",store_id:store.reviews.storeID,
        session_id:invocation.actor.session_id,record_id:"00000000-0000-0000-0000-000000000000"},
        revision:"0".repeat(64),representation:"ledger-original",resolution:{kind:"owner-key"}}
      const previewContent=envelope(acknowledgement(preview,value,placeholderTokens))
      checkEnvelope(previewContent,currentLimits())
      reservation=registry.reserve(invocation,4)
      if(parent)await authority.assertPageWrite!(proposal,material,parent)
      else await authority.assertWrite(proposal,material)
      if(borrowed.some(entry=>!entry.current()))return refuse()
      checkEnvelope(previewContent,currentLimits())
    }
    // Explicit delegation retains class-backed owner methods and their
    // receiver. No author field can supply any of these callbacks.
    const wrapped:LocalBaseWriteAuthority={
      assertRoute:()=>authority.assertRoute(),
      ...(github?{assertExternal}:{}),
      assertStorage:(id,path)=>authority.assertStorage(id,path),
      assertMetadata:pin=>authority.assertMetadata(pin),
      assertMaterial:(pin,required)=>authority.assertMaterial(pin,required),
      assertFinal:(material,hash)=>authority.assertFinal(material,hash),
      ...(authority.assertWork?{assertWork:ref=>authority.assertWork!(ref)}:{}),
      ...(authority.assertObservation?{assertObservation:(actor,focus,id)=>authority.assertObservation!(actor,focus,id)}:{}),
      ...(authority.assertArtifactReference?{assertArtifactReference:ref=>authority.assertArtifactReference!(ref)}:{}),
      ...(authority.assertQualifiedLocator?{assertQualifiedLocator:locator=>authority.assertQualifiedLocator!(locator)}:{}),
      assertWrite:(proposal,material)=>authorize(proposal,material),
      ...(authority.assertPageWrite?{assertPageWrite:(proposal:string,material:readonly SemanticResolvedPin[],parent:PageWriteBasis)=>authorize(proposal,material,parent)}:{})
    }
    const committed=await store.recordAdmittedSemantic(invocation.actor,actualFocus,input,wrapped,signal,resolve,22,prepared?.finalize,{admission,finalWrite,work:budget,resolveKnown,
      ...(github&&nativeAuthority&&budget?{externalFinal:async(proposal:string,authorize:()=>Promise<void>,append:()=>LedgerRecord)=>{
        if(!resources.size){await authorize();return append()}
        if(prepared)return refuse()
        for(const pin of externalPins.values())await github.assertCurrent(pin)
        const union=[...resources],request=(digest:string)=>semanticNativeReadRequest(nativeAuthority.invocation,union,digest)
        budget.reserveFinal(union,0)
        let result:LedgerRecord|undefined
        await budget.finalWrite(union,proposal,digest=>nativeAuthority.assertAudience(request(digest)),digest=>nativeAuthority.assertNative(request(digest)),authorize,()=>{result=append()})
        return result??refuse()
      }}:{})})
    signal.throwIfAborted()
    if(!reservation)return refuse()
    const {pin,value}=committed
    const all=claims(pin,value),base=all[0]!.id
    const material=Object.freeze([...committed.material,pin])
    const origin={record:pin,claims:all.map(c=>c.id),material}
    const common={recipient:recipient(invocation),origin}
    const staged=registry.stage(reservation,[
      {...common,intent:"inspect",target:{kind:"source",pin}},
      {...common,intent:"expand",target:{kind:"claim",claim:base}},
      {...common,intent:"record-reference",target:{kind:"claim",claim:base}},
      {...common,intent:"record-reference",target:{kind:"source",pin}}
    ])
    const content=checkEnvelope(envelope(acknowledgement(pin,value,staged.tokens)),currentLimits())
    signal.throwIfAborted()
    // Separate, current actual-recipient final release. A failure here
    // withholds acknowledgement and tokens; append is already durable.
    await acknowledge(()=>authority.assertAcknowledgement(material,sha(content)))
    signal.throwIfAborted()
    checkEnvelope(content,currentLimits())
    staged.publish()
    return content
  }finally{
    registry.release(reservation)
    for(const entry of borrowed)entry.release()
  }
}
