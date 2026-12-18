import { createHash } from "node:crypto"
import { canonical, PROCESSING_LIMITS, ProcessingBudget } from "./model.js"
import { SemanticReaderUnavailable, SemanticReadInvalidated } from "./semantic-reader.js"

const unavailable=():never=>{throw new SemanticReaderUnavailable()}
const KiB=1024, MiB=1024*KiB
export const SEMANTIC_READ_LIMITS=Object.freeze({
  permissionCalls:24,inventoryUnits:2000,preflightUnits:2000,preflightVisits:2000,
  admittedVisits:8000,recordCandidates:100000,storedBytes:64*MiB,
  ownerCalls:16,exactOwnerCalls:8,externalBytes:16*MiB,apiBytes:MiB,originalBytes:512*KiB,
  ownerCallMs:20000,requestMs:40000,responseBytes:32768,responseLines:1000,offers:20,
})
/** Actual, qualified effective capacity of a trusted composition, not native
 * defaults or public input. Lower limits are binding. No production profile
 * is inferred from the A02.2 demonstration of a 902-resource assertion. */
export type SemanticReadLimits=Readonly<{
  maxResources:number;maxResourceBytes:number;maxResponseBytes:number;maxResponseLines:number
}>
type Stage="common"|"source"|"preflight"
export type Lane="significant"|"dependencies"|"subject"|"chronology"
export type LaneAllocation=Readonly<Record<Lane,Readonly<{candidates:number;visits:number}>>>
export type RevalidationCost=Readonly<{candidates:number;storedBytes:number;units:number;visits:number}>
const lanes:readonly Lane[]=["significant","dependencies","subject","chronology"]
const positive=(n:number)=>{if(!Number.isSafeInteger(n)||n<1)return unavailable();return n}
const nonnegative=(n:number)=>{if(!Number.isSafeInteger(n)||n<0)return unavailable();return n}
const bytes=(s:string)=>Buffer.byteLength(s,"utf8")
function measure(resources:readonly string[]){
  if(!Array.isArray(resources)||resources.length<1||resources.length>PROCESSING_LIMITS.values-1)return unavailable()
  for(const r of resources)if(typeof r!=="string"||!r.length)return unavailable()
  const set=Object.freeze([...new Set(resources)])
  const processing=new ProcessingBudget()
  let serialized:string
  try{serialized=canonical(set,processing)}catch{return unavailable()}
  return {set,chars:processing.chars,values:processing.values,bytes:bytes(serialized)}
}
type ResourceMeasure=ReturnType<typeof measure>
/** Private structural cost of a fresh invocation under unchanged eligible
 * material. A prediction is never an admission, reservation or grant. */
export type FutureReadWork=Readonly<{
  decisions:readonly (readonly string[])[];ownerCalls:number;exactCalls:ReadonlyMap<string,number>
}>
export function futureReadFits(limits:SemanticReadLimits,parent:FutureReadWork,child:FutureReadWork,
  finalResources:readonly string[],opaqueAdmissions:number):boolean{
  if(!Number.isSafeInteger(opaqueAdmissions)||opaqueAdmissions<0||
    parent.decisions.length+child.decisions.length+opaqueAdmissions+1>SEMANTIC_READ_LIMITS.permissionCalls||
    parent.ownerCalls+child.ownerCalls>SEMANTIC_READ_LIMITS.ownerCalls)return false
  // Every acquisition is bounded by at most apiBytes, including the log.
  if((parent.ownerCalls+child.ownerCalls)*SEMANTIC_READ_LIMITS.apiBytes>SEMANTIC_READ_LIMITS.externalBytes)return false
  for(const source of new Set([...parent.exactCalls.keys(),...child.exactCalls.keys()]))
    if((parent.exactCalls.get(source)??0)+(child.exactCalls.get(source)??0)>SEMANTIC_READ_LIMITS.exactOwnerCalls)return false
  let bytes=0,chars=0,values=0
  try{
    // Includes the final held union exactly once, just as runtime capacity
    // reserves it alongside each preceding decision.
    for(const resources of [...parent.decisions,...child.decisions,finalResources]){
      const m=measure(resources)
      if(m.set.length>limits.maxResources||m.bytes>limits.maxResourceBytes)return false
      bytes+=m.bytes;chars+=m.chars;values+=m.values
      if(bytes>PROCESSING_LIMITS.valueChars||chars>PROCESSING_LIMITS.valueChars||values>PROCESSING_LIMITS.values)return false
    }
    return true
  }catch(error){if(error instanceof SemanticReaderUnavailable)return false;throw error}
}

/** Invocation-wide serial admission allowance. Opaque recording-owner
 * stages consume one conservative slot each; native adapters consume one
 * slot per actual assertion. Owners may not hide multiple/nested native
 * assertions in a callback. Final write, parent decision and acknowledgement
 * reserve distinct slots in the same allowance, never another 24-call pool. */
export type AdmissionPermit=(run:()=>void|Promise<void>,nativeWait?:boolean)=>Promise<void>
export class SemanticAdmission {
  private used=0
  private held=0
  private busy=false
  private readonly started=performance.now()
  private waitingSince:number|null=null
  private permissionWait=0
  constructor(readonly signal:AbortSignal){}
  get calls(){return this.used}
  get committed(){return this.used+this.held}
  get heldPermits(){return this.held}
  elapsed(){const now=performance.now();return now-this.started-this.permissionWait-(this.waitingSince===null?0:now-this.waitingSince)}
  check(){this.signal.throwIfAborted();if(this.elapsed()>=SEMANTIC_READ_LIMITS.requestMs)return unavailable()}
  canUse(count:number){this.check();return nonnegative(count)<=SEMANTIC_READ_LIMITS.permissionCalls-this.used-this.held}
  reserve():AdmissionPermit{
    if(this.busy||!this.canUse(1))return unavailable()
    this.held++
    let active=true
    return async(run,nativeWait=false)=>{
      if(!active)return unavailable()
      active=false;this.held--
      await this.run(run,nativeWait)
    }
  }
  async run(run:()=>void|Promise<void>,nativeWait=false){
    if(this.busy||!this.canUse(1))return unavailable()
    this.busy=true;this.used++
    const start=performance.now()
    if(nativeWait)this.waitingSince=start
    try{await run()}
    finally{
      if(nativeWait){this.permissionWait+=performance.now()-start;this.waitingSince=null}
      this.busy=false
      this.signal.throwIfAborted()
    }
    this.check()
  }
}

/** One invocation, shared across owners. No budget reset at an owner/page,
 * no parallel permission awaits, no deadline on a human permission decision.
 * Internal accounting is not a public diagnostic or policy-decision receipt. */
export class SemanticReadBudget {
  private busy=false
  private finalPermit:AdmissionPermit|undefined
  private failed=false
  private closed=false
  // Logical entitlements of planned owner work. They are not physical holds:
  // only the final and issued permits are held in the allowance.
  private plan={forward:0,reselect:0}
  private forwardActive=false
  // Decision view: actual decisions/bytes spent on independently admitted
  // Sessions that admission then refused. Never an input to spending.
  private refunded={calls:0,bytes:0,chars:0,values:0}
  private readonly marks=new Set<number>()
  private nextMark=0
  private finalReservation:Readonly<{measure:ResourceMeasure;offers:number}>|undefined
  private allocation:Record<Lane,{candidates:number;visits:number}>|undefined
  private readonly finishedLanes=new Set<Lane>()
  private reserved={candidates:0,storedBytes:0,units:0,visits:0}
  private laneUse=new Map<Lane,{candidates:number;visits:number}>()
  private exactCalls=new Map<string,number>()
  private readonly decisionHistory:{stage:Stage;resources:readonly string[]}[]=[]
  private used={permissionCalls:0,permissionResources:0,permissionBytes:0,permissionChars:0,permissionValues:0,
    inventoryUnits:0,sourceDecisions:0,preflightUnits:0,preflightVisits:0,preflightDecisions:0,
    recordCandidates:0,storedBytes:0,admittedVisits:0,ownerCalls:0,externalBytes:0}
  readonly limits:SemanticReadLimits
  constructor(readonly signal:AbortSignal,limits:SemanticReadLimits,readonly admission=new SemanticAdmission(signal)){
    if(!limits||admission.signal!==signal)throw new SemanticReaderUnavailable()
    this.limits=Object.freeze({
      maxResources:Math.min(positive(limits.maxResources),PROCESSING_LIMITS.values-1),
      maxResourceBytes:Math.min(positive(limits.maxResourceBytes),PROCESSING_LIMITS.valueChars),
      maxResponseBytes:Math.min(positive(limits.maxResponseBytes),SEMANTIC_READ_LIMITS.responseBytes),
      maxResponseLines:Math.min(positive(limits.maxResponseLines),SEMANTIC_READ_LIMITS.responseLines),
    })
    this.check()
  }
  private fail():never{this.failed=true;return unavailable()}
  private elapsed(){return this.admission.elapsed()}
  check():void{
    this.signal.throwIfAborted()
    if(this.failed||this.closed||this.elapsed()>=SEMANTIC_READ_LIMITS.requestMs)return this.fail()
  }
  accounting(){return Object.freeze({...this.used,admissionCalls:this.admission.calls,noninteractiveMs:this.elapsed()})}
  private add(key:keyof typeof this.used,n:number,limit:number){
    this.check();nonnegative(n)
    if(n>limit-this.used[key])return this.fail()
    this.used[key]+=n
  }
  remainingInventory(){this.check();return SEMANTIC_READ_LIMITS.inventoryUnits-this.used.inventoryUnits}
  inventory(units:number){this.add("inventoryUnits",units,SEMANTIC_READ_LIMITS.inventoryUnits)}
  remainingPreflight(){this.check();return SEMANTIC_READ_LIMITS.preflightUnits-this.used.preflightUnits-this.reserved.units}
  preflight(units:number,visits:number){
    this.add("preflightUnits",units,SEMANTIC_READ_LIMITS.preflightUnits-this.reserved.units)
    this.add("preflightVisits",visits,SEMANTIC_READ_LIMITS.preflightVisits-this.reserved.visits)
  }
  /** Legacy observation IDs need an actual exact owner pin before their
   * parent can be admitted. This permitted original acquisition is charged
   * separately from relevance lanes, never reset at matching. */
  preflightHydration(storedBytes:number){
    this.add("recordCandidates",1,SEMANTIC_READ_LIMITS.recordCandidates-this.reserved.candidates)
    this.add("storedBytes",storedBytes,SEMANTIC_READ_LIMITS.storedBytes-this.reserved.storedBytes)
  }
  /** Each owner contributes actual final revalidation cost before matching.
   * The same reservation protects later owner work and admitted lanes. */
  reserveRevalidation(cost:RevalidationCost){
    this.check()
    if(this.finalReservation||this.busy)return this.fail()
    const next={candidates:this.reserved.candidates+nonnegative(cost.candidates),
      storedBytes:this.reserved.storedBytes+nonnegative(cost.storedBytes),
      units:this.reserved.units+nonnegative(cost.units),visits:this.reserved.visits+nonnegative(cost.visits)}
    if(next.candidates>SEMANTIC_READ_LIMITS.recordCandidates-this.used.recordCandidates||
      next.storedBytes>SEMANTIC_READ_LIMITS.storedBytes-this.used.storedBytes||
      next.units>SEMANTIC_READ_LIMITS.preflightUnits-this.used.preflightUnits||
      next.visits>SEMANTIC_READ_LIMITS.preflightVisits-this.used.preflightVisits)return this.fail()
    this.reserved=next
  }
  ensureHydration(candidates:number,storedBytes:number,visits:number){
    this.check()
    if(nonnegative(candidates)>SEMANTIC_READ_LIMITS.recordCandidates-this.used.recordCandidates-this.reserved.candidates||
      nonnegative(storedBytes)>SEMANTIC_READ_LIMITS.storedBytes-this.used.storedBytes-this.reserved.storedBytes||
      nonnegative(visits)>SEMANTIC_READ_LIMITS.admittedVisits-this.used.admittedVisits)return this.fail()
  }
  revalidation(storedBytes:number,visits:number){
    this.check()
    if(!this.finalReservation||this.reserved.candidates<1||this.reserved.units<1||
      nonnegative(storedBytes)>this.reserved.storedBytes||nonnegative(visits)>this.reserved.visits)return this.fail()
    this.reserved.candidates--;this.reserved.units--;this.reserved.storedBytes-=storedBytes;this.reserved.visits-=visits
    this.add("recordCandidates",1,SEMANTIC_READ_LIMITS.recordCandidates)
    this.add("storedBytes",storedBytes,SEMANTIC_READ_LIMITS.storedBytes)
    this.add("preflightUnits",1,SEMANTIC_READ_LIMITS.preflightUnits)
    this.add("preflightVisits",visits,SEMANTIC_READ_LIMITS.preflightVisits)
  }
  /** Physical room for one more actual decision, after the final's slot. */
  private canSpend(count=1){return this.admission.canUse(nonnegative(count)+(this.finalPermit?0:1))}
  /** Decision view: allowance as the permitted-only invocation would see it.
   * Every choice about optional or planned work reads this, never the spend
   * view, so a refused Session's actual decisions cannot change a choice.
   * Outstanding entitlements of other owners are not available to the asker. */
  private decisionFree(own?:"forward"|"reselect",countReselect=true){
    this.check()
    const others=(own==="forward"?0:this.plan.forward)+(own==="reselect"||!countReselect?0:this.plan.reselect)
    return SEMANTIC_READ_LIMITS.permissionCalls-(this.admission.calls-this.refunded.calls)-this.admission.heldPermits-(this.finalPermit?0:1)-others
  }
  canStage(calls:number){
    nonnegative(calls)
    return calls<=this.decisionFree()
  }
  /** Choice for optional owner work such as a continuity qualification. */
  canOptional(calls:number){return this.canStage(calls)}
  /** Mark immediately before an independently admitted fresh Session unit. */
  unitMark(){
    this.check()
    if(this.finalReservation||this.busy)return this.fail()
    const id=this.nextMark++
    return Object.freeze({id,calls:this.used.permissionCalls,bytes:this.used.permissionBytes,chars:this.used.permissionChars,
      values:this.used.permissionValues,history:this.decisionHistory.length})
  }
  /** A recoverable exclusion of one independently admitted fresh unpinned
   * Session: the permitted-only invocation never makes these decisions, so
   * the decision view ignores them. The spend view is unchanged. Fail closed
   * on any uncertainty; a mark is used at most once. */
  refundRefusedUnit(mark:ReturnType<SemanticReadBudget["unitMark"]>,expectedCalls:1|2){
    this.check()
    const since=this.decisionHistory.slice(mark.history)
    if(this.finalReservation||this.busy||this.marks.has(mark.id)||this.used.permissionCalls-mark.calls!==expectedCalls||
      since.length!==expectedCalls||since.some(d=>d.stage!=="source"))return this.fail()
    this.marks.add(mark.id)
    this.refunded={calls:this.refunded.calls+expectedCalls,bytes:this.refunded.bytes+this.used.permissionBytes-mark.bytes,
      chars:this.refunded.chars+this.used.permissionChars-mark.chars,values:this.refunded.values+this.used.permissionValues-mark.values}
  }
  /** Plan the planned owner work of one invocation from the decision view:
   * the optional reselect action first, then the forward window. Entitlements
   * only; nothing is held. A commit whose identity and run list cannot be
   * funded gets none (skipped), and compare is all-or-none per allocation so
   * neither side borrows from the other. */
  planOwnerWork(commits:number,cold:number,reselect:number){
    this.check()
    if(this.busy||this.plan.forward||this.plan.reselect||!this.finalPermit)return this.fail()
    nonnegative(commits);nonnegative(cold);nonnegative(reselect)
    const room=this.decisionFree()
    const r=reselect>0&&room>=reselect?reselect:0
    const rest=room-r
    let forward=0,pairs=0
    if(commits===1){forward=rest<cold+1?0:Math.min(cold+5,rest);pairs=2}
    else if(commits>1){
      for(pairs=2;pairs>=0&&commits*(1+2*pairs)+cold>rest;pairs--);
      forward=pairs<0?0:commits*(1+2*pairs)+cold;pairs=Math.max(pairs,0)
    }
    this.plan={forward,reselect:r}
    return Object.freeze({forward,reselect:r,pairs})
  }
  releaseForwardPlan(){this.plan.forward=0}
  releaseReselectPlan(){this.plan.reselect=0}
  private releasePlans(){this.plan={forward:0,reselect:0}}
  plannedWork(){return Object.freeze({...this.plan})}
  /** Run the planned forward owner. Only inside this scope may the owner's
   * entitlement be spent, and only through an actual charged decision. */
  async plannedForward<T>(work:()=>Promise<T>):Promise<T>{
    this.check()
    if(this.forwardActive||this.busy)return this.fail()
    this.forwardActive=true
    try{return await work()}finally{this.forwardActive=false}
  }
  private ownsForward(){return this.forwardActive&&this.plan.forward>0}
  /** Required work outranks the optional reselect plan; it never takes the
   * forward owner's entitlement. */
  private yieldReselect(){
    if(!this.ownsForward()&&this.plan.reselect&&this.decisionFree()<1)this.releaseReselectPlan()
  }
  /** Non-consuming choice for the next forward read: the planned owner's
   * entitlement, otherwise the decision view. */
  canForward(source:string){
    if(this.forwardActive)return this.plan.forward>0&&this.canExternal(source)
    return this.canExternal(source)&&this.canStage(1)
  }
  /** Consume the planned reselect entitlement, or choose from the decision
   * view when none was planned. */
  takeReselect(){
    this.check()
    if(this.plan.reselect>=2){this.plan.reselect=0;return true}
    this.releaseReselectPlan()
    return this.decisionFree("reselect")>=2
  }
  /** An optional owner decision chosen from the decision view and paid from
   * the spend view. A shortfall is sticky. Opaque slots are charged when run. */
  async optionalDecision(run:()=>void|Promise<void>){
    this.check()
    if(this.busy||!this.canSpend(1))return this.fail()
    try{await this.admission.run(run)}catch(error){this.failed=true;throw error}
  }
  /** A held recheck permit for an optional owner unit, paid from the spend view. */
  reservePermit():AdmissionPermit{
    this.check()
    if(this.busy||!this.canSpend(1))return this.fail()
    return this.admission.reserve()
  }
  /** Per-assertion shape against the qualified profile; no spend involved. */
  private shape(m:ResourceMeasure){
    if(m.set.length>this.limits.maxResources||m.bytes>this.limits.maxResourceBytes)return this.fail()
  }
  /** Real aggregate headroom (bytes, characters, values) for one more actual
   * assertion beside the held final union. A spend-view check. */
  private headroom(m:ResourceMeasure,reserved?:ResourceMeasure){
    if(this.used.permissionBytes+m.bytes+(reserved?.bytes??0)>PROCESSING_LIMITS.valueChars||
      this.used.permissionChars+m.chars+(reserved?.chars??0)>PROCESSING_LIMITS.valueChars||
      this.used.permissionValues+m.values+(reserved?.values??0)>PROCESSING_LIMITS.values)return this.fail()
  }
  private capacity(m:ResourceMeasure,reserved?:ResourceMeasure){this.shape(m);this.headroom(m,reserved)}
  /** A conservative replay bound for the same independently admitted
   * owners. Source-domain decisions are planned separately, because a
   * pinned invocation can use a different grouping from discovery. */
  futureWork(sourceDecisions:readonly (readonly string[])[]):FutureReadWork{
    this.check()
    return {decisions:[...this.decisionHistory.filter(d=>d.stage!=="source").map(d=>d.resources),...sourceDecisions],
      ownerCalls:this.used.ownerCalls,exactCalls:new Map(this.exactCalls)}
  }
  futurePreflightFits(extraVisits:number){
    this.check()
    return nonnegative(extraVisits)<=SEMANTIC_READ_LIMITS.preflightVisits-this.used.preflightVisits-this.reserved.visits
  }
  futureOpaqueAdmissions(){
    this.check()
    // Used opaque slots plus issued permits; logical plans are zero, and a
    // refused Session's decisions are not refunded again here.
    return this.admission.committed-this.used.permissionCalls-(this.finalPermit?1:0)
  }
  private charge(m:ResourceMeasure,stage?:Stage){
    if(stage)this.decisionHistory.push({stage,resources:m.set})
    this.used.permissionCalls++
    this.used.permissionResources+=m.set.length
    this.used.permissionBytes+=m.bytes
    this.used.permissionChars+=m.chars
    this.used.permissionValues+=m.values
  }
  /** The audience check is separate from the native decision. Only time
   * actually awaiting the native permission boundary is excluded from the
   * non-interactive clock. No racing or abandoned assertion. */
  private async invoke(m:ResourceMeasure,audience:()=>void|Promise<void>,native:()=>void|Promise<void>,permit?:AdmissionPermit,recoverOptionalAudience=false,stage?:Stage,entitled=false,reserved?:ResourceMeasure){
    this.check()
    if(this.busy)return this.fail()
    this.busy=true
    try{
      try{await audience()}catch(error){
        // Only explicitly optional eligibility refusal before native assertion
        // may leave the shared invocation usable.
        this.check()
        if(recoverOptionalAudience&&error instanceof SemanticReaderUnavailable&&!(error instanceof SemanticReadInvalidated))return false
        throw error
      }
      this.check()
      // The spend boundary: after the optional audience phase and the shape
      // and privacy guards, immediately before the actual native assertion.
      // An audience refusal above costs nothing and cannot fail the read; an
      // eligible decision that cannot physically be paid is a sticky failure.
      // Real aggregate headroom and the physical slot first; the entitlement is
      // consumed only once the decision is eligible and affordable.
      if(!permit){this.headroom(m,reserved);if(!this.canSpend(1))return this.fail()}
      if(entitled){if(this.plan.forward<1)return this.fail();this.plan.forward--}
      const run=async()=>{this.charge(m,stage);await native()}
      if(permit)await permit(run,true)
      else await this.admission.run(run,true)
      this.check();return true
    }catch(error){this.failed=true;throw error}
    finally{this.busy=false;this.signal.throwIfAborted()}
  }
  async permission(resources:readonly string[],stage:Stage,units:number,
    audience:()=>void|Promise<void>,native:()=>void|Promise<void>,recoverOptionalAudience=false){
    this.check()
    const own=this.ownsForward()
    if(this.busy)return this.fail()
    if(!own){this.yieldReselect();if(!this.canStage(1))return this.fail()}
    const m=measure(resources)
    // Early: per-assertion shape only. Aggregate headroom is a spend check made
    // after the optional audience decision (invoke), so a refusal that would
    // consume nothing cannot poison the read.
    this.shape(m)
    if(stage==="source")this.add("sourceDecisions",positive(units),2*this.used.inventoryUnits)
    else if(stage==="preflight")this.add("preflightDecisions",positive(units),2*this.used.preflightUnits)
    else if(stage!=="common"||units!==0)return this.fail()
    // The planned owner spends its own entitlement through this same actual
    // charge; an eligibility refusal before the native call spends nothing.
    return this.invoke(m,audience,native,undefined,recoverOptionalAudience,stage,own,this.finalReservation?.measure)
  }
  /** Reserve the complete possible material union, not a guessed count. All
   * resources used later by computation/serialization must fit this set.
   * Caller still owns complete dependency discovery before reserving. */
  reserveFinal(resources:readonly string[],offers:number){
    this.check()
    if(this.busy||this.finalReservation)return this.fail()
    const m=measure(resources)
    this.capacity(m)
    if(nonnegative(offers)>SEMANTIC_READ_LIMITS.offers)return this.fail()
    this.finalPermit=this.admission.reserve()
    this.finalReservation=Object.freeze({measure:m,offers})
  }
  /** Extend the existing final reservation only with the actual owner union.
   * Optional fan-out cannot consume the final permit or truncate mandatory
   * resource/offer capacity. A non-fitting optional unit is not published. */
  tryExtendFinal(resources:readonly string[]):boolean{
    this.check()
    const old=this.finalReservation
    if(!old||this.busy||!this.finalPermit)return false
    const m=measure(resources),set=new Set(m.set)
    if(old.measure.set.some(r=>!set.has(r)))return this.fail()
    if(m.set.length>this.limits.maxResources||m.bytes>this.limits.maxResourceBytes)return false
    // Choice from the decision view (the permitted-only invocation's bytes);
    // spend from the real totals. Fitting only the former is sticky failure.
    const r=this.refunded
    if(this.used.permissionBytes-r.bytes+m.bytes>PROCESSING_LIMITS.valueChars||
      this.used.permissionChars-r.chars+m.chars>PROCESSING_LIMITS.valueChars||
      this.used.permissionValues-r.values+m.values>PROCESSING_LIMITS.values)return false
    if(this.used.permissionBytes+m.bytes>PROCESSING_LIMITS.valueChars||
      this.used.permissionChars+m.chars>PROCESSING_LIMITS.valueChars||
      this.used.permissionValues+m.values>PROCESSING_LIMITS.values)return this.fail()
    this.finalReservation=Object.freeze({measure:m,offers:old.offers});return true
  }
  allocateLanes(plan:LaneAllocation){
    this.check()
    if(this.allocation||!this.finalReservation)return this.fail()
    let candidates=0,visits=0
    for(const lane of lanes){candidates+=positive(plan[lane].candidates);visits+=positive(plan[lane].visits)}
    if(candidates>SEMANTIC_READ_LIMITS.recordCandidates-this.used.recordCandidates-this.reserved.candidates||
      visits>SEMANTIC_READ_LIMITS.admittedVisits-this.used.admittedVisits)return this.fail()
    this.allocation=Object.fromEntries(lanes.map(l=>[l,{...plan[l]}])) as Record<Lane,{candidates:number;visits:number}>
  }
  candidate(lane:Lane,candidates:number,storedBytes:number,visits:number){
    this.check()
    if(!this.allocation||!this.finalReservation||this.finishedLanes.has(lane))return this.fail()
    const cap=this.allocation[lane],use=this.laneUse.get(lane)??{candidates:0,visits:0}
    if(!cap||nonnegative(candidates)>cap.candidates-use.candidates||nonnegative(visits)>cap.visits-use.visits)return this.fail()
    this.add("recordCandidates",candidates,SEMANTIC_READ_LIMITS.recordCandidates-this.reserved.candidates)
    this.add("storedBytes",storedBytes,SEMANTIC_READ_LIMITS.storedBytes-this.reserved.storedBytes)
    this.add("admittedVisits",visits,SEMANTIC_READ_LIMITS.admittedVisits)
    this.laneUse.set(lane,{candidates:use.candidates+candidates,visits:use.visits+visits})
  }
  /** Lower-priority lanes may borrow only an explicitly finished higher
   * lane's unused reservation. Charging remains monotonic across owners. */
  finishLane(lane:Lane){
    this.check()
    if(!this.allocation||!lanes.includes(lane)||this.finishedLanes.has(lane))return this.fail()
    this.finishedLanes.add(lane)
  }
  transferUnused(from:Lane,to:Lane){
    this.check()
    if(!this.allocation||!this.finishedLanes.has(from)||this.finishedLanes.has(to)||
      lanes.indexOf(from)<0||lanes.indexOf(to)<=lanes.indexOf(from))return this.fail()
    const used=this.laneUse.get(from)??{candidates:0,visits:0},cap=this.allocation[from],target=this.allocation[to]
    target.candidates+=cap.candidates-used.candidates;target.visits+=cap.visits-used.visits
    cap.candidates=used.candidates;cap.visits=used.visits
  }
  /** Non-consuming availability check for bounded optional owner expansion.
   * Acquisition still enforces every limit; this is not a grant or reservation. */
  canExternal(source:string):boolean{
    this.check()
    return !this.busy&&!!source&&(this.exactCalls.get(source)??0)<SEMANTIC_READ_LIMITS.exactOwnerCalls&&
      this.used.ownerCalls<SEMANTIC_READ_LIMITS.ownerCalls&&this.used.externalBytes<SEMANTIC_READ_LIMITS.externalBytes
  }
  /** Required dependency preflight cannot turn exhaustion of the shared
   * allowance into coherent candidate exclusion. Check before any assertion
   * or acquisition, retaining the final reservation and monotonic accounting. */
  requireExternalStage(source:string){
    if(!this.ownsForward())this.yieldReselect()
    if(!this.canForward(source))return this.fail()
  }
  /** Check an indivisible acquisition stage before its audience/native
   * decision. A shared response spends one aggregate call and one call for
   * each participating exact source; the owner still acquires serially. */
  requireExternalGroup(groups:readonly (readonly string[])[]){
    this.check()
    if(this.busy||!groups.length||!this.canStage(1)||
      groups.length>SEMANTIC_READ_LIMITS.ownerCalls-this.used.ownerCalls||
      groups.length>SEMANTIC_READ_LIMITS.externalBytes-this.used.externalBytes)return this.fail()
    const needed=new Map<string,number>()
    for(const group of groups){
      const sources=[...new Set(group)]
      if(!sources.length||sources.some(s=>!s))return this.fail()
      for(const source of sources)needed.set(source,(needed.get(source)??0)+1)
    }
    for(const [source,calls] of needed)
      if(calls>SEMANTIC_READ_LIMITS.exactOwnerCalls-(this.exactCalls.get(source)??0))return this.fail()
  }
  /** Future qualified owners must enforce the supplied byte ceiling during
   * acquisition, not just return a length after unbounded I/O. This method
   * is accounting, not an external-source authorization or adapter. */
  async external<T>(source:string|readonly string[],kind:"api"|"original",
    read:(bound:{maxBytes:number;signal:AbortSignal})=>Promise<{value:T;bytes:number}>):Promise<T>{
    this.check()
    const sources=[...new Set(typeof source==="string"?[source]:source)]
    if(this.busy||!sources.length||sources.some(s=>!s))return this.fail()
    if(sources.some(s=>(this.exactCalls.get(s)??0)>=SEMANTIC_READ_LIMITS.exactOwnerCalls))return this.fail()
    const maxBytes=Math.min(kind==="original"?SEMANTIC_READ_LIMITS.originalBytes:SEMANTIC_READ_LIMITS.apiBytes,
      SEMANTIC_READ_LIMITS.externalBytes-this.used.externalBytes)
    if(maxBytes<1)return this.fail()
    this.add("ownerCalls",1,SEMANTIC_READ_LIMITS.ownerCalls)
    for(const source of sources)this.exactCalls.set(source,(this.exactCalls.get(source)??0)+1)
    const ms=Math.floor(Math.min(SEMANTIC_READ_LIMITS.ownerCallMs,SEMANTIC_READ_LIMITS.requestMs-this.elapsed()))
    if(ms<1)return this.fail()
    const callSignal=AbortSignal.any([this.signal,AbortSignal.timeout(ms)])
    this.busy=true
    try{
      const result=await read({maxBytes,signal:callSignal})
      callSignal.throwIfAborted();this.check()
      if(nonnegative(result.bytes)>maxBytes)return this.fail()
      this.add("externalBytes",result.bytes,SEMANTIC_READ_LIMITS.externalBytes)
      return result.value
    }catch(error){this.failed=true;throw error}
    finally{this.busy=false;this.signal.throwIfAborted()}
  }
  /** Actual final union and exact serialized digest. No source work after the
   * final native decision; this is not atomic outer host result custody. */
  async final(resources:readonly string[],content:string,offers:number,
    audience:(sha256:string)=>void|Promise<void>,native:(sha256:string)=>void|Promise<void>,verifyCurrent?:()=>void){
    this.check()
    return this.completeFinal(resources,content,offers,audience,native,verifyCurrent)
  }
  /** A combined recording decision follows the parent native decision. It
   * must establish current complete write/retention authority, without
   * further source access, independent native assertions or a cached grant.
   * The synchronous verifier/append then owns the Store transaction. */
  async finalWrite(resources:readonly string[],proposal:string,
    audience:(sha256:string)=>void|Promise<void>,native:(sha256:string)=>void|Promise<void>,
    authorizeWrite:()=>Promise<void>,commit:()=>void){
    return this.completeFinal(resources,proposal,0,audience,native,commit,authorizeWrite)
  }
  private async completeFinal(resources:readonly string[],content:string,offers:number,
    audience:(sha256:string)=>void|Promise<void>,native:(sha256:string)=>void|Promise<void>,
    verifyCurrent?:()=>void,authorizeWrite?:()=>Promise<void>){
    this.check()
    const reserved=this.finalReservation,permit=this.finalPermit
    if(this.busy||!reserved||!permit||nonnegative(offers)>reserved.offers)return this.fail()
    this.releasePlans()
    const m=measure(resources)
    const allowed=new Set(reserved.measure.set)
    if(m.set.some(r=>!allowed.has(r))||m.bytes>reserved.measure.bytes)return this.fail()
    this.capacity(m)
    if(typeof content!=="string"||bytes(content)>this.limits.maxResponseBytes||
      content.split("\n").length>this.limits.maxResponseLines)return this.fail()
    const sha=createHash("sha256").update(content,"utf8").digest("hex")
    try{
      await this.invoke(m,()=>audience(sha),()=>native(sha),permit)
      if(authorizeWrite){await authorizeWrite();this.check()}
      // The read route has no async work after its final decision. The
      // write route's last authority step above is the combined retention
      // decision, not source admission. Both then verify synchronously.
      verifyCurrent?.()
      this.check()
    }finally{this.closed=true}
    return sha
  }
}
