import { createHash } from "node:crypto"
import { canonical, ProcessingBudget, PROCESSING_LIMITS, type LedgerRecord } from "./model.js"
import type { Store } from "./store.js"
import { SemanticReaderUnavailable, SemanticReadInvalidated, type LocalResolvedLedgerPin } from "./semantic-reader.js"
import { inspectLocalMeaning, claimPin, type LocalSemanticValue, type LocalClaimKey } from "./semantic-meaning.js"
import { executeLocalReadSelection, executeExactReadSelection, prepareCurrentLedgerRead, resumeLocalReadSelection,
  resumeAcknowledgementRead, resumeExactContinuation, stageAcknowledgementOrigin, stageExactOrigin, semanticReadFailure, type LedgerReadAuthority } from "./semantic-domain.js"
import { SemanticReadBudget } from "./semantic-read-budget.js"
import type { LocalCandidateAuthority } from "./semantic-reader.js"
import type { SemanticAcknowledgements, SemanticInvocation, LocalReadIntent, LocalReadSelection, LocalReturnedTarget, ExactReadIntent, ExactReadOrigin } from "./semantic-ack.js"
import { InvalidHistoryInput, parseHistoryRequest, type HistoryFormat, type HistoryNeed } from "./semantic-history-input.js"
export { isSemanticHistoryOperation, semanticHistoryInputSchema, SEMANTIC_HISTORY_HELP } from "./semantic-history-input.js"

type Read=Awaited<ReturnType<typeof prepareCurrentLedgerRead>>
type Candidate=Read["candidates"][number]
type Meaning=LocalSemanticValue["statement"]
type Pin=LocalResolvedLedgerPin
const refuse=():never=>{throw new SemanticReaderUnavailable()}
const invalidate=():never=>{throw new SemanticReadInvalidated()}
const format="loom-semantic-history/v1" as const
const sha=(text:string)=>createHash("sha256").update(text,"utf8").digest("hex")
const pin=(p:Pin)=>({key:p.key,revision:p.revision,representation:p.representation})
const id=(p:Pin,slot:number):LocalClaimKey=>({record:p.key,revision:p.revision,slot})
const key=(p:Pin)=>canonical(p)
const same=(a:Pin,b:Pin)=>key(a)===key(b)
const publicRef=(r:Extract<Meaning["scope"]["subjects"][number],{kind:"source"}>["ref"])=>r.state==="established"?
  {state:"established",pin:pin(r.pin),basis:r.basis.map(pin)}:{state:"qualified",locator:r.locator,reason:r.reason}
const subject=(s:Meaning["scope"]["subjects"][number])=>s.kind==="source"?{kind:s.kind,ref:publicRef(s.ref)}:
  s.kind==="described"?{kind:s.kind,description:s.description}:{kind:s.kind,ref:s.ref}
const exactSubject=(p:Pin)=>({kind:"source",ref:{state:"established",pin:pin(p),basis:[pin(p)]}})
const evidence=(e:Meaning["evidence"][number])=>({ref:publicRef(e.ref),role:e.role,stage:e.stage,strength:e.strength,
  actor:e.actor,scope:e.scope,basis:e.basis.map(pin)})
const gaps=(kind:string,detail:string)=>({kind,detail})
const qualified=()=>gaps("coverage-limited","Only admitted local ledger material; other owners and overall historical coverage are not established.")
const gapDetail=()=>gaps("permitted-detail-unselected","Additional permitted detail is not on this page; use the named next read or a narrower explicit question.")
const textOf=(r:LedgerRecord)=>typeof r.data.statement==="string"?r.data.statement:""
const slots=(c:Candidate)=>{
  const raw=c.record.data.semantic_v1
  if(raw===undefined)return [{text:textOf(c.record),meaning:null,slot:0}]
  const value=inspectLocalMeaning(raw,c.pin.key.store_id,{session_id:c.record.session_id,agent:c.record.agent}).semantic
  return [{text:textOf(c.record),meaning:value.statement,slot:0},...value.additional.map((v,i)=>({text:v.statement,meaning:v.meaning,slot:i+1}))]
}
function target(c:Candidate,r:Meaning["relations"][number]){
  const t=r.target
  if(t.kind==="prior-claim")return {pin:claimPin(t.claim,c.pin.key.store_id),endpoint:{kind:"claim",claim:t.claim}}
  if(t.kind==="local-claim")return {pin:c.pin,endpoint:{kind:"claim",claim:id(c.pin,t.slot)}}
  if(t.ref.state==="established")return {pin:t.ref.pin,endpoint:{kind:"source",pin:pin(t.ref.pin)}}
  return null
}
function relations(c:Candidate,s:ReturnType<typeof slots>[number]){
  return (s.meaning?.relations??[]).flatMap(r=>{
    const to=target(c,r)
    return to?[{meaning:"authored",kind:r.kind,from:{kind:"claim",claim:id(c.pin,s.slot)},to:to.endpoint,
      provenance:id(c.pin,s.slot),scope:r.scope,basis:r.basis.map(evidence),qualification:r.qualification}]:[]
  })
}
const stop=new Set("what which when where how does did has have are was were the and for from about know with this that our can should could would will you into why all any".split(" "))
const words=(text:string)=>new Set((text.toLowerCase().match(/[\p{L}\p{N}_-]+/gu)??[]).filter(w=>w.length>=3&&!stop.has(w)))
function subjectMatch(c:Candidate,m:Meaning|null,p:Pin){
  return same(c.pin,p)||!!m?.scope.subjects.some(s=>s.kind==="source"&&s.ref.state==="established"&&same(s.ref.pin,p))
}
function ordered(read:Read,question:string,page:HistoryNeed,seed?:Pin){
  const terms=words(question+" "+(page.description??""))
  const scores=new Map<string,number>(), edges=new Map<string,Set<string>>()
  const available=new Map(read.candidates.map(c=>[key(c.pin),c]))
  const link=(a:string,b:string)=>{if(!available.has(b)||a===b)return;let e=edges.get(a);if(!e)edges.set(a,e=new Set());e.add(b)}
  const exact=seed?[seed]:page.pair??(page.subject?[page.subject]:[])
  if(exact.some(p=>!read.originals.some(o=>same(o.pin,p))))return refuse()
  for(const c of read.candidates){
    read.budget.candidate("significant",1,0,0)
    let score=0
    for(const s of slots(c)){
      read.budget.candidate("significant",1,0,0)
      const scope=s.meaning?.scope
      const content=words([s.text,scope?.conditions,scope?.proposition,...(scope?.subjects.flatMap(v=>v.kind==="described"?[v.description]:[])??[])].filter(Boolean).join(" "))
      if(exact.length){
        if(exact.some(p=>subjectMatch(c,s.meaning,p)||s.meaning?.evidence.some(e=>e.ref.state==="established"&&same(e.ref.pin,p))||
          (s.slot===0&&Array.isArray(c.record.data.evidence_ids)&&c.record.data.evidence_ids.includes(p.key.record_id)&&c.basis.some(b=>same(b,p)))))score=Math.max(score,1)
      }else for(const term of terms)if(content.has(term))score++
      for(const r of s.meaning?.relations??[]){
        read.budget.candidate("dependencies",0,0,1)
        const t=target(c,r)
        if(t){
          link(key(c.pin),key(t.pin));link(key(t.pin),key(c.pin))
          if(exact.some(p=>same(p,t.pin)))score=Math.max(score,1)
        }
      }
    }
    if(score>0)scores.set(key(c.pin),score)
  }
  // Preserve actual authored adjacency including inverses; never use title,
  // chronological proximity or vector similarity as a relation.
  const queue=[...scores.keys()]
  for(let i=0;i<queue.length;i++){
    read.budget.check()
    for(const neighbor of edges.get(queue[i]!)??[]){
      read.budget.candidate("dependencies",0,0,1)
      if(!scores.has(neighbor)){scores.set(neighbor,0);queue.push(neighbor)}
    }
  }
  return [...scores.keys()].sort((a,b)=>(scores.get(b)!-scores.get(a)!)||a.localeCompare(b)).map(k=>available.get(k)!)
}
type Position={stance:"supported-within-scope"|"challenged"|"contradicted"|"scoped-supersession"|"unresolved";
  basis:LocalClaimKey;scope:string;qualification:string}
function incomingPositions(read:Read){
  const result=new Map<string,Position[]>()
  for(const c of read.candidates)for(const s of slots(c)){
    read.budget.candidate("significant",1,0,0)
    for(const r of s.meaning?.relations??[]){
      read.budget.candidate("dependencies",0,0,1)
      const t=r.target
      if(t.kind==="source")continue
      const claim=t.kind==="prior-claim"?t.claim:id(c.pin,t.slot)
      const stance:Position["stance"]|null=r.kind==="supports"?"supported-within-scope":r.kind==="challenges"||r.kind==="contests"?"challenged":
        r.kind==="contradicts"?"contradicted":r.kind==="supersedes"?"scoped-supersession":r.kind==="addresses"?"unresolved":null
      if(!stance)continue
      const k=canonical(claim),positions=result.get(k)??[]
      positions.push({stance,basis:id(c.pin,s.slot),scope:r.scope,qualification:"Authored relation, not independent confirmation. "+r.qualification})
      result.set(k,positions)
    }
  }
  return result
}
function proposition(c:Candidate,s:ReturnType<typeof slots>[number],read:Read,positions:ReadonlyMap<string,Position[]>){
  read.budget.candidate("significant",1,0,0)
  const m=s.meaning
  const own=m?id(c.pin,s.slot):pin(c.pin)
  const links=relations(c,s)
  const observations=s.slot===0&&Array.isArray(c.record.data.evidence_ids)?c.record.data.evidence_ids:[]
  const supporting=c.basis.flatMap(p=>observations.includes(p.key.record_id)?[{ref:{state:"established",pin:pin(p),basis:[pin(p)]},
    role:"citation",stage:"cited",strength:"reported",actor:{session_id:c.record.session_id,agent:c.record.agent},
    scope:"Retained ordinary observation citation; not independent verification.",basis:[]}]:[])
  read.budget.candidate("dependencies",0,0,links.length+supporting.length)
  return {id:own,text:s.text,attribution:{session_id:c.record.session_id,agent:c.record.agent},meaning:m?"authored":"qualified-candidate",
    subject_scope:{subjects:m?.scope.subjects.map(subject)??[],conditions:m?.scope.conditions??null,proposition:m?.scope.proposition??null},
    limitations:m?.limitations??["Legacy ordinary record; no scoped semantic interpretation established."],
    evidence:[...(m?.evidence.map(evidence)??[]),...supporting],relations:links,
    checks:m?.checks.map(c=>({proposition:c.proposition,subject:subject(c.subject),method:c.method,conditions:c.conditions,criteria:c.criteria,result:c.result,
      coverage:c.coverage,basis:c.basis.map(evidence),strength:c.strength}))??[],
    authority:m?.authority?{standing:m.authority.standing,scope:m.authority.scope,basis:m.authority.basis.map(evidence),qualification:m.authority.qualification}:null,
    applicability:m?.applicability.map(a=>({subject:subject(a.subject),conditions:a.conditions,standing:a.standing,basis:a.basis.map(evidence),qualification:a.qualification}))??[],
    positions:m?positions.get(canonical(id(c.pin,s.slot)))??[]:[],open_questions:m?.open_questions??[],next_discriminating_check:m?.next_discriminating_check??null,
    gaps:[...(!m?[gaps("judgment-not-established","No authored semantic interpretation of this retained statement.")]:[]),
      ...(m?.relations.some(r=>r.target.kind==="source"&&r.target.ref.state==="qualified")?[gaps("possible-relation","An authored relation has no established exact endpoint.")]:[])],
    expand:[]}
}
const baseAction={tool:"loom.history" as const}
const nextAction=(token:string)=>({...baseAction,purpose:"continue",label:"Continue",description:"Read the next bound portion under current authority.",input:{operation:"continue",handle:token}})
const inspectAction=(p:Pin,token:string)=>({...baseAction,purpose:"inspect",label:"Inspect exact original",description:"Read the retained source under the current authorized binding.",target:pin(p),input:{operation:"inspect",handle:token}})
const expandAction=(p:Pin,token:string)=>({...baseAction,purpose:"expand",label:"Explore authored relations",description:"Follow the permitted authored connections of this exact source.",target:{kind:"source",pin:pin(p)},direction:"both",role:null,input:{operation:"expand",handle:token}})
type FoundationView=ReturnType<typeof makeFoundation>
function makeFoundation(read:Read,question:string,page:HistoryNeed,propositions:ReturnType<typeof proposition>[],more:boolean,omitted:boolean,
  navigation:unknown[],next:string|null,record_references:unknown[]=[]){
  return {format:"loom-decision-foundation/v1",question,subject:page.subject?exactSubject(page.subject):page.description?{kind:"described",description:page.description}:null,
    historical_or_current:page.temporal,intent:null,propositions,gaps:[qualified(),...(more||omitted?[gapDetail()]:[]),
      ...(propositions.some(p=>p.meaning==="authored")?[]:[gaps("judgment-not-established","No adequate authored decision basis was selected.")])],
    coverage:[{state:"partial",scope:"admitted local ledger",limitation:"No completeness or cross-owner claim."}],
    scope_label:typeof read.boundary.scope==="string"?read.boundary.scope:"requested local Sessions",as_of:read.boundary.asOf,
    selection:null,next,navigation,record_references}
}
type FoundationResult={kind:"foundation";format:typeof format;status:"available"|"insufficient";view:FoundationView|null;comparison:unknown;limitation?:unknown}
function envelope(result:Record<string,unknown>|FoundationResult,mode:HistoryFormat){
  const json=JSON.stringify({result})
  if(mode==="json")return json
  // All source prose stays inert. The complete envelope is the technical
  // appendix (not an alternative source query or a reconstructed action).
  const escape=(s:string)=>s.replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]!)).replace(/[^\p{L}\p{N}\s&;]/gu,c=>/[\x21-\x7e]/.test(c)?"\\"+c:c).replace(/[\r\n]+/g," ")
  const view=result.kind==="foundation"?(result as FoundationResult).view:null
  const summary=view?["# Decision foundation",escape(view.question),...view.propositions.map(p=>"- "+escape(p.text)+" ("+p.meaning+")"),
    "Scope: "+escape(view.scope_label)+". "+view.historical_or_current+".",...view.gaps.map(g=>"- "+escape(g.detail))].join("\n\n"):
    result.kind==="original"?"# Exact retained original\n\nThe canonical fragment and exact continuation request are in the appendix.":"# Semantic history\n\nThe requested view is not available."
  return summary+"\n\n## Complete machine-readable result\n\n    "+json
}
const placeholder="sk1_"+"0".repeat(32)
const fits=(read:Read,content:string)=>Buffer.byteLength(content,"utf8")<=read.budget.limits.maxResponseBytes&&content.split("\n").length<=read.budget.limits.maxResponseLines
const ensure=(read:Read,content:string)=>{read.budget.check();if(!fits(read,content))return refuse();return content}
const bound=20
function pageView(read:Read,all:readonly Candidate[],offset:number,question:string,page:HistoryNeed,mode:HistoryFormat){
  const selected=all.slice(offset,offset+page.limit)
  const positions=incomingPositions(read)
  const groups=selected.map(c=>slots(c).map(s=>proposition(c,s,read,positions)))
  const originals=new Map(read.originals.map(o=>[key(o.pin),o]))
  for(let count=selected.length;count>=0;count--){
    read.budget.check()
    if(count===0&&selected.length)return refuse()
    const props=groups.slice(0,count).flat()
    const more=offset+count<all.length
    const intents:LocalReadIntent[]=[],returnedTargets:LocalReturnedTarget[]=[]
    const action:( ((token:string)=>unknown)|null )[]=[]
    const references:((token:string)=>unknown)[]=[]
    const seen=new Set<string>()
    if(more){intents.push({purpose:"continue-foundation",position:offset+count});action.push(nextAction)}
    const add=(p:Pin,purpose:"inspect"|"expand")=>{
      const identity=purpose+key(p)
      if(seen.has(identity)||!originals.has(key(p))||intents.length===bound)return
      seen.add(identity)
      returnedTargets.push({purpose,target:{kind:"source",pin:p}})
      if(purpose==="inspect"){intents.push({purpose,target:p});action.push(t=>inspectAction(p,t))}
      else{intents.push({purpose,target:{kind:"source",pin:p},direction:"both",role:null,question,limit:page.limit});action.push(t=>expandAction(p,t))}
    }
    const basis=new Map<string,Pin>()
    for(const c of selected.slice(0,count))for(const p of c.basis){
      read.budget.candidate("dependencies",0,0,1)
      basis.set(key(p),p)
    }
    for(const p of basis.values())add(p,"inspect")
    for(const c of selected.slice(0,count))add(c.pin,"expand")
    const offer=(target:import("./semantic-ack.js").LocalReadTarget)=>{
      if(intents.length===bound)return
      const identity="record-reference"+canonical(target)
      if(seen.has(identity))return
      seen.add(identity);returnedTargets.push({purpose:"record-reference",target})
      intents.push({purpose:"record-reference",target});action.push(null)
      references.push(token=>({label:target.kind==="claim"?"Reference authored claim":"Reference exact source",
        description:"Use only in ordinary recording under current parent and source authority.",
        target:target.kind==="source"?{kind:"source",pin:pin(target.pin)}:{kind:"claim",claim:target.claim},
        reference:{kind:"returned",target_kind:target.kind,handle:token}}))
    }
    for(const c of selected.slice(0,count))if(c.record.data.semantic_v1!==undefined)offer({kind:"claim",claim:id(c.pin,0)})
    for(const p of basis.values())if(seen.has("inspect"+key(p)))offer({kind:"source",pin:p})
    const comparison=page.pair?(()=>{
      const sides=page.pair.map(p=>selected.slice(0,count).flatMap(c=>slots(c).filter(s=>subjectMatch(c,s.meaning,p)).map(s=>s.meaning?id(c.pin,s.slot):pin(c.pin))))
      return sides.every(s=>s.length)?{left:exactSubject(page.pair[0]),right:exactSubject(page.pair[1]),left_propositions:sides[0],
        right_propositions:sides[1],limitations:[gaps("historical-applicability-unknown","Scoped retained statements only; no implied equivalence or current applicability.")]}:null
    })():null
    if(page.pair&&!comparison){
      return {intents:[],returnedTargets:[],serialize:(_tokens:readonly string[])=>ensure(read,envelope({kind:"foundation",format,status:"insufficient",view:null,comparison:null,
        limitation:{code:"insufficient-basis",detail:"The permitted selection does not establish a scoped basis for both exact sides."}},mode))}
    }
    const serialize=(tokens:readonly string[])=>{
      const view=makeFoundation(read,question,page,props,more,basis.size+count+(more?1:0)>intents.length,action.flatMap((a,i)=>a?[a(tokens[i]!)]:[]),more?tokens[0]!:null,
        references.map((r,i)=>r(tokens[intents.length-references.length+i]!)))
      const available=props.some(p=>p.meaning==="authored")&&(!page.pair||comparison!==null)
      return envelope(available?{kind:"foundation",format,status:"available",view,comparison}:
        {kind:"foundation",format,status:"insufficient",view:page.pair?null:view,comparison:null,limitation:{code:"insufficient-basis",detail:"The permitted selection does not establish an adequate authored decision basis."}},mode)
    }
    if(fits(read,serialize(intents.map(()=>placeholder))))return {intents,returnedTargets,serialize}
  }
  return refuse()
}
function stream(record:LedgerRecord){
  const bytes=canonical(record,new ProcessingBudget(PROCESSING_LIMITS.recordChars))
  return {bytes,encoded:canonical({encoding:"utf8",value:bytes},new ProcessingBudget(PROCESSING_LIMITS.valueChars))}
}
function originalView(read:Read,p:Pin,offset:number,mode:HistoryFormat,expected?:string,standalone=false){
  read.budget.check()
  const found=read.originals.find(o=>same(o.pin,p))
  if(!found)return invalidate()
  const {bytes,encoded}=stream(found.record),hash=sha(encoded)
  if(sha(bytes)!==p.revision||expected!==undefined&&expected!==hash||offset<0||offset>=encoded.length)return invalidate()
  const split=(n:number)=>n>0&&n<encoded.length&&/[\uD800-\uDBFF]/.test(encoded[n-1]!)&&/[\uDC00-\uDFFF]/.test(encoded[n]!)
  if(split(offset))return invalidate()
  let to=Math.min(encoded.length,offset+8192)
  while(to>offset){
    if(split(to))to--
    if(to<=offset)break
    const end=to,more=end<encoded.length
    const source={kind:"source" as const,pin:p}
    const intents:ExactReadIntent[]=[...(more?[{purpose:"original-next" as const,offset:end,fragment_bound:8192}]:[]),
      ...(standalone?[{purpose:"expand" as const,target:source,direction:"both" as const,role:null,question:"What retained work relates to this exact source?",limit:8},
        {purpose:"record-reference" as const,target:source}]:[])]
    const serialize=(tokens:readonly string[])=>envelope({kind:"original",format,status:"available",
      representation:{pin:pin(p),representation_sha256:p.revision,integrity:{kind:"owner-verified",basis:"Exact canonical retained ledger bytes and revision."},
        coverage:{kind:"complete-selected-representation",detail:"Exact retained ledger original; not complete native history."},omissions:[]},
      fragment:{encoding:"canonical-json",offset_unit:"utf16",from:offset,to:end,total_characters:encoded.length,total_utf8_bytes:Buffer.byteLength(encoded,"utf8"),
        content_json:encoded.slice(offset,end),content_json_sha256:hash,complete:offset===0&&!more},
      relations:[],gaps:[],navigation:[...(more?[nextAction(tokens[0]!)]:[]),...(standalone?[expandAction(p,tokens[more?1:0]!)]:[])],
      record_references:standalone?[{label:"Reference exact source",description:"Cite the exact original in ordinary recording.",
        target:{kind:"source",pin:pin(p)},reference:{kind:"returned",target_kind:"source",handle:tokens[more?2:1]!}}]:[]},mode)
    if(fits(read,serialize(intents.map(()=>placeholder))))return {from:offset,to:end,stream_sha256:hash,more,intents,serialize}
    to=offset+Math.floor((to-offset)/2)
  }
  return refuse()
}
function failure(status:"invalid"|"invalidated"|"unavailable",code:string,mode:HistoryFormat){
  return envelope({kind:"failure",format,status,limitation:{code,detail:status==="invalidated"?"The action is no longer valid for this recipient and purpose. Make an explicit fresh request.":status==="invalid"?"Invalid or unsupported request.":"The requested eligible view is unavailable. A narrower explicit request may help."}},mode)
}
/** Shared controlled local consumer. All successful views use exactly one
 * existing owner release; failed bindings never trigger an implicit search. */
export async function executeSemanticHistory(store:Store,registry:SemanticAcknowledgements,invocation:SemanticInvocation,
  authority:LedgerReadAuthority&LocalCandidateAuthority,signal:AbortSignal,raw:unknown){
  let mode:HistoryFormat="json"
  try{
    signal.throwIfAborted()
    const request=parseHistoryRequest(raw,store.reviews.storeID)
    mode=request.format
    if(!("handle" in request)&&"question" in request){
      return await executeLocalReadSelection(store,registry,invocation,authority,signal,request.scope,request.question,bound,read=>{
        const all=ordered(read,request.question,request.page)
        return {ordered:all.map(c=>({pin:c.pin,role:"significant"})),...pageView(read,all,0,request.question,request.page,mode)}
      },{projection:true,page:request.page,exactRoots:request.page.pair??(request.page.subject?[request.page.subject]:[])})
    }
    if("pin" in request){
      return await executeExactReadSelection(store,registry,invocation,authority,signal,request.pin,3,read=>originalView(read,request.pin,0,mode,undefined,true))
    }
    if(request.operation==="open-report")return failure("unavailable","delivery-unavailable",mode)
    let binding:ReturnType<SemanticAcknowledgements["historyBinding"]>
    try{binding=registry.historyBinding(invocation,request.handle,request.operation)}catch(e){if(e instanceof SemanticReaderUnavailable)return invalidate();throw e}
    if(binding.kind==="local-read"){
      const purpose=binding.purpose as LocalReadIntent["purpose"]
      const resumed=await resumeLocalReadSelection(store,registry,invocation,authority,signal,request.handle,purpose,undefined,bound,{projection:true})
      let reservation:ReturnType<SemanticAcknowledgements["reserve"]>|undefined
      try{
        const {read,intent,selection}=resumed
        reservation=registry.reserve(invocation,bound)
        if(intent.purpose==="inspect"||intent.purpose==="original-next"){
          const v=originalView(read,intent.target,intent.purpose==="inspect"?0:intent.offset,mode,intent.purpose==="original-next"?intent.stream_sha256:undefined)
          const intents:LocalReadIntent[]=v.more?[{purpose:"original-next",target:intent.target,offset:v.to,stream_sha256:v.stream_sha256}]:[]
          const staged=intents.length?registry.stageLocalSelection(reservation,selection,intents,read.originals):undefined
          const tokens=staged?.tokens??[]
          const content=ensure(read,v.serialize(tokens))
          await read.release(content,tokens.length);signal.throwIfAborted();staged?.publish();return content
        }
        if(!selection.page)return invalidate()
        let all:Candidate[],offset=0
        if(intent.purpose==="continue-foundation"){
          const candidates=new Map(read.candidates.map(c=>[key(c.pin),c]))
          all=selection.ordered.map(c=>candidates.get(key(c.pin))??invalidate());offset=intent.position
        }else if(intent.purpose==="expand"){
          const p=intent.target.kind==="source"?intent.target.pin:claimPin(intent.target.claim,selection.storeID)
          all=ordered(read,intent.question,selection.page,p)
        }else return invalidate()
        const view=pageView(read,all,offset,selection.question,selection.page,mode)
        const nextSelection:LocalReadSelection={...selection,ordered:all.map(c=>({pin:c.pin,role:"significant",basis:c.basis})),returnedTargets:view.returnedTargets}
        const staged=view.intents.length?registry.stageLocalSelection(reservation,nextSelection,view.intents,read.originals):undefined
        const tokens=staged?.tokens??[],content=ensure(read,view.serialize(tokens))
        await read.release(content,tokens.length);signal.throwIfAborted();staged?.publish();return content
      }finally{registry.release(reservation);resumed.releaseBinding()}
    }
    if(request.operation==="expand"&&(binding.kind==="acknowledgement"||binding.kind==="exact-read")){
      const budget=new SemanticReadBudget(signal,authority.limits)
      const staged=binding.kind==="acknowledgement"?
        await stageAcknowledgementOrigin(store,registry,invocation,authority,budget,request.handle,"expand","claim"):
        await stageExactOrigin(store,registry,invocation,authority,budget,request.handle,"expand",
          (record,origin)=>sha(stream(record).encoded)===origin.stream_sha256)
      try{
        const seed="target" in staged?(staged.target.kind==="claim"?claimPin(staged.target.claim,store.reviews.storeID):staged.target.pin):staged.origin.source
        const question="What retained work relates to this exact source?"
        const page:HistoryNeed={limit:8,temporal:"current",subject:seed}
        return await executeLocalReadSelection(store,registry,invocation,authority,signal,"current-location",question,bound,read=>{
          const all=ordered(read,question,page,seed)
          return {ordered:all.map(c=>({pin:c.pin,role:"significant"})),...pageView(read,all,0,question,page,mode)}
        },{budget,projection:true,page,origins:[staged]})
      }finally{staged.releaseBinding()}
    }
    if(binding.kind==="acknowledgement"&&request.operation==="inspect"){
      const resumed=await resumeAcknowledgementRead(store,registry,invocation,authority,signal,request.handle,"inspect","source",3)
      try{
        const {read,origin}=resumed
        const v=originalView(read,origin.record,0,mode,undefined,true)
        const reservation=registry.reserve(invocation,3)
        try{
          const exact:ExactReadOrigin={source:origin.record,material:read.material,representation_sha256:origin.record.revision,
            stream_sha256:v.stream_sha256,from:v.from,to:v.to}
          const staged=registry.stageExactSelection(reservation,exact,v.intents)
          const tokens=staged?.tokens??[],content=ensure(read,v.serialize(tokens))
          await read.release(content,tokens.length);signal.throwIfAborted();staged?.publish();return content
        }finally{registry.release(reservation)}
      }finally{resumed.releaseBinding()}
    }
    if(binding.kind==="exact-read"&&request.operation==="continue"){
      const resumed=await resumeExactContinuation(store,registry,invocation,authority,signal,request.handle,(read,origin)=>{
        const found=read.originals.find(o=>same(o.pin,origin.source))
        return !!found&&sha(stream(found.record).encoded)===origin.stream_sha256
      },3)
      try{
        if(resumed.intent.purpose!=="original-next")return invalidate()
        const {read,origin}=resumed,v=originalView(read,origin.source,resumed.intent.offset,mode,origin.stream_sha256,true)
        const reservation=registry.reserve(invocation,3)
        try{
          const staged=registry.stageExactSelection(reservation,{...origin,from:v.from,to:v.to},v.intents)
          const tokens=staged?.tokens??[],content=ensure(read,v.serialize(tokens))
          await read.release(content,tokens.length);signal.throwIfAborted();staged?.publish();return content
        }finally{registry.release(reservation)}
      }finally{resumed.releaseBinding()}
    }
    return failure("unavailable","scope-unavailable",mode)
  }catch(error){
    signal.throwIfAborted()
    if(error instanceof InvalidHistoryInput)return failure("invalid","invalid-input-or-reference",mode)
    const result=semanticReadFailure(error)
    return result==="invalidated"?failure("invalidated","selection-invalid",mode):failure("unavailable","scope-unavailable",mode)
  }
}
