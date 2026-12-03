import { createHash } from "node:crypto"
import { canonical, ProcessingBudget, PROCESSING_LIMITS, type LedgerRecord } from "./model.js"
import type { Store } from "./store.js"
import { SemanticReaderUnavailable, SemanticReadInvalidated, type LocalResolvedLedgerPin } from "./semantic-reader.js"
import { inspectLocalMeaning, claimPin, type LocalSemanticValue, type LocalClaimKey } from "./semantic-meaning.js"
import { executeLocalReadSelection, executeExactReadSelection, prepareCurrentLedgerRead, resumeLocalReadSelection,
  resumeAcknowledgementRead, resumeExactContinuation, stageAcknowledgementOrigin, stageExactOrigin, semanticReadFailure, type LedgerReadAuthority } from "./semantic-domain.js"
import { SemanticReadBudget } from "./semantic-read-budget.js"
import type { LocalCandidateAuthority } from "./semantic-reader.js"
import type { SemanticAcknowledgements, SemanticInvocation, LocalReadIntent, LocalReadSelection, LocalReadTarget, LocalReturnedTarget, ExactReadIntent, ExactReadOrigin } from "./semantic-ack.js"
import { decodeSemanticHistoryEnvelope, SEMANTIC_APPENDIX } from "./semantic-history-wire.js"
import { InvalidHistoryInput, UnsupportedHistoryInput, parseHistoryRequest, type HistoryFormat, type HistoryNeed } from "./semantic-history-input.js"
export { isSemanticHistoryOperation, semanticHistoryInputSchema, SEMANTIC_HISTORY_HELP } from "./semantic-history-input.js"

type Read=Awaited<ReturnType<typeof prepareCurrentLedgerRead>>
type Candidate=Read["candidates"][number]&{selectedSlots?:readonly number[]}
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
function ordered(read:Read,question:string,page:HistoryNeed,seed?:LocalReadTarget){
  const terms=words(question+" "+(page.description??""))
  const scores=new Map<string,number>(),edges=new Map<string,Set<string>>()
  const nodes=new Map<string,{candidate:Candidate;slot:number}>()
  const nodeID=(c:Candidate,slot:number)=>canonical(c.record.data.semantic_v1===undefined?pin(c.pin):id(c.pin,slot))
  const roots=new Map(read.candidates.map(c=>[key(c.pin),c]))
  const exact=seed?.kind==="source"?[seed.pin]:seed?.kind==="claim"?[]:page.pair??(page.subject?[page.subject]:[])
  const originals=new Set(read.originals.map(o=>key(o.pin)))
  if(exact.some(p=>!originals.has(key(p)))||seed?.kind==="claim"&&!originals.has(key(claimPin(seed.claim,read.boundary.storeID))))return refuse()
  for(const c of read.candidates)for(const s of slots(c)){
    read.budget.candidate("significant",1,0,0)
    nodes.set(nodeID(c,s.slot),{candidate:c,slot:s.slot})
  }
  const link=(a:string,b:string)=>{
    if(!nodes.has(b)||a===b)return
    let set=edges.get(a);if(!set)edges.set(a,set=new Set());set.add(b)
  }
  for(const c of read.candidates){
    read.budget.candidate("significant",1,0,0)
    for(const s of slots(c)){
      read.budget.candidate("significant",1,0,0)
      const here=nodeID(c,s.slot),scope=s.meaning?.scope
      let score=0
      if(seed?.kind==="claim"){
        if(here===canonical(seed.claim))score=1
      }else if(exact.length){
        if(exact.some(p=>subjectMatch(c,s.meaning,p)))score=1
        for(const e of s.meaning?.evidence??[]){
          read.budget.candidate("dependencies",0,0,1)
          if(e.ref.state==="established"){const evidencePin=e.ref.pin;if(exact.some(p=>same(p,evidencePin)))score=1}
        }
        if(s.slot===0&&Array.isArray(c.record.data.evidence_ids)&&exact.some(p=>c.record.data.evidence_ids instanceof Array&&
          c.record.data.evidence_ids.includes(p.key.record_id)&&c.basis.some(b=>same(b,p))))score=1
      }else{
        const content=words([s.text,scope?.conditions,scope?.proposition,...(scope?.subjects.flatMap(v=>v.kind==="described"?[v.description]:[])??[])].filter(Boolean).join(" "))
        for(const term of terms)if(content.has(term))score++
      }
      for(const r of s.meaning?.relations??[]){
        read.budget.candidate("dependencies",0,0,1)
        const t=r.target
        if(t.kind==="prior-claim"||t.kind==="local-claim"){
          const claim=t.kind==="prior-claim"?t.claim:id(c.pin,t.slot),there=canonical(claim)
          link(here,there);link(there,here)
          if(seed?.kind==="claim"&&there===canonical(seed.claim)||exact.some(p=>same(p,claimPin(claim,read.boundary.storeID))))score=Math.max(score,1)
        }else if(t.ref.state==="established"){
          const targetPin=t.ref.pin,other=roots.get(key(targetPin))
          if(other){const there=nodeID(other,0);link(here,there);link(there,here)}
          if(exact.some(p=>same(p,targetPin)))score=Math.max(score,1)
        }
      }
      if(score>0)scores.set(here,score)
    }
  }
  // Follow exact authored adjacency by slot, not all claims in a record.
  // A material counterpoint with different wording remains discoverable.
  const queue=[...scores.keys()]
  for(let i=0;i<queue.length;i++){
    read.budget.check()
    for(const neighbor of edges.get(queue[i]!)??[]){
      read.budget.candidate("dependencies",0,0,1)
      if(!scores.has(neighbor)){scores.set(neighbor,0);queue.push(neighbor)}
    }
  }
  const groups=new Map<string,{candidate:Candidate;slots:number[];score:number}>()
  for(const [node,score] of scores){
    read.budget.candidate("significant",1,0,0)
    const {candidate,slot}=nodes.get(node)??refuse(),k=key(candidate.pin)
    const group=groups.get(k)??{candidate,slots:[],score}
    group.slots.push(slot);group.score=Math.max(group.score,score);groups.set(k,group)
  }
  return [...groups.values()].sort((a,b)=>b.score-a.score||
    a.candidate.record.created_at.localeCompare(b.candidate.record.created_at)||key(a.candidate.pin).localeCompare(key(b.candidate.pin)))
    .map(g=>({...g.candidate,selectedSlots:g.slots.sort((a,b)=>a-b)}))
}
const selectedSlots=(c:Candidate)=>slots(c).filter(s=>!c.selectedSlots||c.selectedSlots.includes(s.slot))
const orderedMembers=(all:readonly Candidate[])=>all.map(c=>({pin:c.pin,role:"significant",basis:c.basis,slots:c.selectedSlots}))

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
    expand:[] as ReturnType<typeof expansionTarget>[]}
}
const baseAction={tool:"loom.history" as const}
const nextAction=(token:string)=>({...baseAction,purpose:"continue",label:"Continue",description:"Read the next bound portion under current authority.",input:{operation:"continue",handle:token}})
const inspectAction=(p:Pin,token:string,label="Inspect exact original")=>({...baseAction,purpose:"inspect",label,description:"Read the retained source under the current authorized binding.",target:pin(p),input:{operation:"inspect",handle:token}})
const expansionTarget=(target:LocalReadTarget)=>target.kind==="source"?{kind:"source",pin:pin(target.pin)}:{kind:"proposition",id:target.claim}
const expandAction=(target:LocalReadTarget,token:string,label="Explore related work")=>({...baseAction,purpose:"expand",label,description:"Follow the permitted authored connections of this exact target.",target:expansionTarget(target),direction:"both",role:null,input:{operation:"expand",handle:token}})
const compareAction=(left:Pin,right:Pin,token:string)=>({...baseAction,purpose:"compare",label:"Compare the two exact retained records",description:"Keep their attributed scopes and verification distinct.",left:exactSubject(left),right:exactSubject(right),input:{operation:"compare",handle:token}})
type FoundationView=ReturnType<typeof makeFoundation>
function makeFoundation(read:Read,question:string,page:HistoryNeed,propositions:ReturnType<typeof proposition>[],more:boolean,omitted:boolean,
  navigation:unknown[],next:string|null,record_references:unknown[]=[],selection:string|null=null){
  return {format:"loom-decision-foundation/v1",question,subject:page.subject?exactSubject(page.subject):page.description?{kind:"described",description:page.description}:null,
    historical_or_current:page.temporal,intent:null,propositions,gaps:[qualified(),...(more||omitted?[gapDetail()]:[]),
      ...(propositions.some(p=>p.meaning==="authored")?[]:[gaps("judgment-not-established","No adequate authored decision basis was selected.")])],
    coverage:[{state:"partial",scope:"admitted local ledger",limitation:"No completeness or cross-owner claim."}],
    scope_label:typeof read.boundary.scope==="string"?read.boundary.scope:"requested local Sessions",as_of:read.boundary.asOf,
    selection,next,navigation,record_references}
}
type FoundationResult={kind:"foundation";format:typeof format;status:"available"|"insufficient";view:FoundationView|null;comparison:unknown;limitation?:unknown}
function envelope(result:Record<string,unknown>,mode:HistoryFormat){
  const json=JSON.stringify({result})
  if(mode==="json")return json
  // Literal evidence, not Markdown/HTML instructions or links. Encode all
  // control/format characters and escape Markdown metacharacters.
  const literal=(s:string)=>s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,c=>"\\u"+c.codePointAt(0)!.toString(16).padStart(4,"0"))
    .replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]!))
    .replace(/[\\`*_{}\[\]()#+.!|~-]/g,c=>"\\"+c)
  const detail=(v:unknown):string=>literal(typeof v==="string"?v:JSON.stringify(v)??"unknown")
  const view=result.kind==="foundation"||result.kind==="report"?(result as FoundationResult).view:null
  const lines:string[]=[]
  if(view){
    lines.push("# Decision foundation",detail(view.question),"Scope: "+detail(view.scope_label)+"; "+view.historical_or_current+".",
      "As of: "+detail(view.as_of))
    if(view.subject)lines.push("Subject: "+detail(view.subject))
    if(result.comparison)lines.push("Comparison: "+detail(result.comparison))
    for(const [i,p] of view.propositions.entries()){
      lines.push("## "+(i+1)+". "+detail(p.text),"Attribution: "+detail(p.attribution)+"; "+p.meaning)
      if(p.subject_scope.subjects.length||p.subject_scope.conditions||p.subject_scope.proposition)lines.push("Scope: "+detail(p.subject_scope))
      for(const x of p.limitations)lines.push("- Limitation: "+detail(x))
      for(const x of p.positions)lines.push("- Attributed position: "+detail(x.stance)+"; "+detail(x.scope)+"; "+detail(x.qualification)+"; basis "+detail(x.basis))
      for(const x of p.evidence)lines.push("- Evidence: "+detail(x.role)+"; "+detail(x.stage)+"; "+detail(x.strength)+"; "+detail(x.scope)+"; source "+detail(x.ref))
      for(const x of p.relations)lines.push("- Authored relation: "+detail(x.kind)+"; "+detail(x.scope)+"; "+detail(x.qualification)+"; target "+detail(x.to)+"; provenance "+detail(x.provenance))
      for(const x of p.checks)lines.push("- Check: "+detail(x))
      if(p.authority)lines.push("- Authority: "+detail(p.authority))
      for(const x of p.applicability)lines.push("- Applicability: "+detail(x))
      for(const x of p.gaps)lines.push("- Gap: "+detail(x.detail))
      for(const x of p.open_questions)lines.push("- Open question: "+detail(x))
      if(p.next_discriminating_check)lines.push("Next discriminating check: "+detail(p.next_discriminating_check))
    }
    lines.push("## Coverage and limitations",...view.gaps.map(g=>"- "+detail(g.detail)),...view.coverage.map(c=>"- "+detail(c)))
  }else if(result.kind==="original"){
    lines.push("# Exact retained original","Representation: "+detail(result.representation),
      "The canonical fragment, offsets and complete stream digest appear in the technical appendix.")
  }else lines.push("# Semantic history","The requested view is not available.")
  if(result.limitation)lines.push("Limitation: "+detail(result.limitation))
  const navigation=view?.navigation??(Array.isArray(result.navigation)?result.navigation:[])
  const refs=view?.record_references??(Array.isArray(result.record_references)?result.record_references:[])
  const label=(v:unknown)=>v&&typeof v==="object"&&"label" in v&&"description" in v?
    "- "+detail(v.label)+": "+detail(v.description):""
  if(navigation.length||refs.length)lines.push("## Next reads and recording references",...navigation.map(label),...refs.map(label))
  return lines.join("\n\n")+SEMANTIC_APPENDIX+json
}
const placeholder="sk1_"+"0".repeat(32)
const fits=(read:Read,content:string)=>Buffer.byteLength(content,"utf8")<=read.budget.limits.maxResponseBytes&&content.split("\n").length<=read.budget.limits.maxResponseLines
const ensure=(read:Read,content:string)=>{read.budget.check();if(!fits(read,content))return refuse()
  decodeSemanticHistoryEnvelope(content,!content.startsWith("{"));return content}
const bound=20
function pageView(read:Read,all:readonly Candidate[],offset:number,question:string,page:HistoryNeed,mode:HistoryFormat,
  currentCount?:number,report=false){
  const selected=all.slice(offset,offset+(currentCount??page.limit))
  const positions=incomingPositions(read)
  const groups=selected.map(c=>selectedSlots(c).map(s=>proposition(c,s,read,positions)))
  const originals=new Map(read.originals.map(o=>[canonical(pin(o.pin)),o]))
  const byClaim=new Map(read.originals.map(o=>[canonical({record:o.pin.key,revision:o.pin.revision}),o]))
  const available=all.some(c=>c.record.data.semantic_v1!==undefined)
  const pair=page.pair
  const membership=(p:Pin,items:readonly Candidate[])=>items.flatMap(c=>selectedSlots(c).flatMap(s=>{
    read.budget.candidate("significant",1,0,0)
    return subjectMatch(c,s.meaning,p)?[s.meaning?id(c.pin,s.slot):pin(c.pin)]:[]
  }))
  const paired=pair?pair.every(p=>membership(p,all).length>0):true
  const insufficient=()=>({intents:[] as LocalReadIntent[],returnedTargets:[] as LocalReturnedTarget[],
    serialize:(_tokens:readonly string[])=>ensure(read,envelope({kind:"foundation",format,status:"insufficient",view:null,comparison:null,
      limitation:{code:"insufficient-basis",detail:"The permitted selection does not establish an adequate scoped authored decision basis."}},mode))})
  if(!selected.length||!paired)return insufficient()
  for(let count=selected.length;count>=1;count--){
    read.budget.check()
    if(currentCount!==undefined&&count!==currentCount)return refuse()
    const props=groups.slice(0,count).flat()
    const more=offset+count<all.length
    const intents:LocalReadIntent[]=[{purpose:"current-page",position:offset,count}]
    const returnedTargets:LocalReturnedTarget[]=[]
    const action:((token:string)=>unknown|null)[]=[()=>null]
    const references:{at:number;render:(token:string)=>unknown}[]=[]
    const seen=new Set<string>()
    let omitted=false
    const capacity=()=>{if(intents.length<bound-1)return true;omitted=true;return false}
    if(more){intents.push({purpose:"continue-foundation",position:offset+count});action.push(nextAction)}
    const sourceMap=new Map<string,Pin>(),claimMap=new Map<string,LocalClaimKey>()
    // Only actual public proposition identities/qualified references/relations
    // may supply targets. Never turn a private dependency list into offers.
    const visit=(v:unknown)=>{
      if(!v||typeof v!=="object")return
      read.budget.check()
      if(Array.isArray(v)){for(const x of v)visit(x);return}
      const obj=v as Record<string,unknown>
      if(Object.hasOwn(obj,"key")&&Object.hasOwn(obj,"revision")&&Object.hasOwn(obj,"representation")){
        read.budget.candidate("dependencies",0,0,1)
        const o=originals.get(canonical(obj));if(o)sourceMap.set(key(o.pin),o.pin)
        return
      }
      if(Object.hasOwn(obj,"record")&&Object.hasOwn(obj,"revision")&&Object.hasOwn(obj,"slot")){
        read.budget.candidate("dependencies",0,0,1)
        const o=byClaim.get(canonical({record:obj.record,revision:obj.revision}))
        if(o&&typeof obj.slot==="number"&&Number.isSafeInteger(obj.slot)&&obj.slot>=0&&obj.slot<o.claimSlots){
          const claim=id(o.pin,obj.slot);claimMap.set(canonical(claim),claim);sourceMap.set(key(o.pin),o.pin)
        }
        return
      }
      for(const value of Object.values(obj))visit(value)
    }
    for(const p of props)visit(p)
    const label=(p:Pin)=>{
      const o=originals.get(canonical(pin(p)))??refuse()
      return o.record.kind+" by "+Array.from(o.record.agent).slice(0,60).join("")+" ("+p.revision.slice(0,12)+")"
    }
    const add=(target:LocalReadTarget,purpose:"inspect"|"expand"|"record-reference")=>{
      const identity=purpose+canonical(target)
      if(seen.has(identity))return
      if(!capacity())return
      const p=target.kind==="source"?target.pin:claimPin(target.claim,read.boundary.storeID)
      seen.add(identity);returnedTargets.push({purpose,target})
      if(purpose==="inspect"){intents.push({purpose,target:p});action.push(t=>inspectAction(p,t,"Inspect "+label(p)))}
      else if(purpose==="expand"){intents.push({purpose,target,direction:"both",role:null,question,limit:page.limit})
        action.push(t=>expandAction(target,t,"Explore "+label(p)+(target.kind==="claim"?" claim "+target.claim.slot:"")))}
      else{
        references.push({at:intents.length,render:token=>({label:"Reference "+label(p)+(target.kind==="claim"?" claim "+target.claim.slot:""),
          description:"Use only in ordinary recording under current parent and source authority.",
          target:target.kind==="source"?{kind:"source",pin:pin(target.pin)}:{kind:"claim",claim:target.claim},
          reference:{kind:"returned",target_kind:target.kind,handle:token}})})
        intents.push({purpose,target});action.push(()=>null)
      }
    }
    for(const p of sourceMap.values())add({kind:"source",pin:p},"inspect")
    // Reserve the primary claim reference and related-work action before
    // optional source/reference fan-out. Capacity omissions are explicit.
    for(const c of selected.slice(0,count))for(const s of selectedSlots(c)){
      const target:LocalReadTarget=s.meaning?{kind:"claim",claim:id(c.pin,s.slot)}:{kind:"source",pin:c.pin}
      add(target,"record-reference");add(target,"expand")
    }
    const first=selected[0],second=count>1?selected[1]:undefined
    if(first&&second&&!pair&&capacity()){
      const left={kind:"source" as const,pin:first.pin},right={kind:"source" as const,pin:second.pin}
      returnedTargets.push({purpose:"compare",target:left},{purpose:"compare",target:right})
      intents.push({purpose:"compare",left,right,question,limit:page.limit});action.push(t=>compareAction(left.pin,right.pin,t))
    }
    for(const p of sourceMap.values()){add({kind:"source",pin:p},"expand");add({kind:"source",pin:p},"record-reference")}
    const comparison=pair?{left:exactSubject(pair[0]),right:exactSubject(pair[1]),left_propositions:membership(pair[0],selected.slice(0,count)),
      right_propositions:membership(pair[1],selected.slice(0,count)),
      limitations:[gaps("historical-applicability-unknown","Scoped retained statements only; no implied equivalence or current applicability.")]}:null
    const reselect={...baseAction,purpose:"reselect",label:"Ask a fresh question",description:"Establish a new authorized selection; no reuse of old grants.",
      input:{operation:"discover",question,temporal:page.temporal,limit:page.limit,
        scope:typeof read.boundary.scope==="string"?{kind:read.boundary.scope}:read.boundary.scope,
        ...(page.subject?{subject:{kind:"known",ref:{kind:"pin",pin:pin(page.subject)}}}:page.description?{subject:{kind:"described",description:page.description}}:{})}}
    const result=(tokens:readonly string[])=>{
      const view=makeFoundation(read,question,page,props,more,omitted,[...action.flatMap((a,i)=>{const v=a(tokens[i]!);return v?[v]:[]}),reselect],
        more?tokens[1]!:null,references.map(r=>r.render(tokens[r.at]!)),tokens[0]!)
      // Expand targets are the actual offered targets on this page.
      view.propositions=view.propositions.map(p=>({...p,expand:returnedTargets.filter(t=>t.purpose==="expand"&&
        canonical(t.target.kind==="source"?pin(t.target.pin):t.target.claim)===canonical(p.id)).map(t=>expansionTarget(t.target))}))
      if(report)return {kind:"report",format,status:"unavailable",basis_status:available?"available":"insufficient",view,
        comparison:available?comparison:null,delivery:null,limitation:{code:"delivery-unavailable",detail:"HTML delivery unavailable; equivalent authorized text foundation."}}
      return available?{kind:"foundation",format,status:"available",view,comparison}:
        {kind:"foundation",format,status:"insufficient",view,comparison:null,limitation:{code:"insufficient-basis",detail:"The permitted selection does not establish an adequate authored decision basis."}}
    }
    const tokens=intents.map(()=>placeholder),probe=result(tokens),bounds=page.bounds??read.budget.limits
    const fitsBound=(s:string)=>Buffer.byteLength(s,"utf8")<=bounds.maxResponseBytes&&s.split("\n").length<=bounds.maxResponseLines
    // Choose one semantic page independently of representation. A replay
    // with reduced effective capacity fails instead of changing membership.
    if(fitsBound(envelope(probe,"json"))&&fitsBound(envelope(probe,"markdown")))
      return {intents,returnedTargets,serialize:(tokens:readonly string[])=>ensure(read,envelope(result(tokens),mode))}
  }
  return refuse()
}
function originalBasis(read:Read,p:Pin){
  const originals=new Map(read.originals.map(o=>[key(o.pin),o])),basis=new Map<string,Pin>()
  const visit=(target:Pin)=>{
    read.budget.candidate("dependencies",0,0,1)
    if(basis.has(key(target)))return
    const original=originals.get(key(target))
    if(!original||!original.required)return refuse()
    basis.set(key(target),target)
    for(const dependency of original.required)visit(dependency)
  }
  visit(p)
  return [...basis.values()]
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
    const result=(tokens:readonly string[])=>({kind:"original",format,status:"available",
      representation:{pin:pin(p),representation_sha256:p.revision,integrity:{kind:"owner-verified",basis:"Exact canonical retained ledger bytes and revision."},
        coverage:{kind:"complete-selected-representation",detail:"Exact retained ledger original; not complete native history."},omissions:[]},
      fragment:{encoding:"canonical-json",offset_unit:"utf16",from:offset,to:end,total_characters:encoded.length,total_utf8_bytes:Buffer.byteLength(encoded,"utf8"),
        content_json:encoded.slice(offset,end),content_json_sha256:hash,complete:offset===0&&!more},
      relations:[],gaps:[],navigation:[...(more?[nextAction(tokens[0]!)]:[]),...(standalone?[expandAction(source,tokens[more?1:0]!)]:[])],
      record_references:standalone?[{label:"Reference exact source",description:"Cite the exact original in ordinary recording.",
        target:{kind:"source",pin:pin(p)},reference:{kind:"returned",target_kind:"source",handle:tokens[more?2:1]!}}]:[]})
    const probe=result(intents.map(()=>placeholder))
    if(fits(read,envelope(probe,"json"))&&fits(read,envelope(probe,"markdown")))
      return {from:offset,to:end,stream_sha256:hash,more,intents,serialize:(tokens:readonly string[])=>ensure(read,envelope(result(tokens),mode))}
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
  const safeFailure=(status:"invalid"|"invalidated"|"unavailable",code:string)=>{
    const content=failure(status,code,mode),limits=authority.limits
    if(!limits||Buffer.byteLength(content,"utf8")>Math.min(32768,limits.maxResponseBytes)||
      content.split("\n").length>Math.min(1000,limits.maxResponseLines))return refuse()
    decodeSemanticHistoryEnvelope(content,mode==="markdown");return content
  }
  try{
    signal.throwIfAborted()
    const request=parseHistoryRequest(raw,store.reviews.storeID)
    mode=request.format
    if(!("handle" in request)&&"question" in request){
      return await executeLocalReadSelection(store,registry,invocation,authority,signal,request.scope,request.question,bound,read=>{
        const all=ordered(read,request.question,request.page)
        return {ordered:orderedMembers(all),...pageView(read,all,0,request.question,request.page,mode)}
      },{projection:true,page:request.page,exactRoots:request.page.pair??(request.page.subject?[request.page.subject]:[])})
    }
    if("pin" in request){
      return await executeExactReadSelection(store,registry,invocation,authority,signal,request.pin,3,read=>originalView(read,request.pin,0,mode,undefined,true))
    }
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
          // The first page-bound inspection reauthorizes the complete parent.
          // A newly delivered exact original has its own owner basis thereafter.
          const v=originalView(read,intent.target,intent.purpose==="inspect"?0:intent.offset,mode,
            intent.purpose==="original-next"?intent.stream_sha256:undefined,true)
          const origin:ExactReadOrigin={source:intent.target,material:originalBasis(read,intent.target),
            representation_sha256:intent.target.revision,stream_sha256:v.stream_sha256,from:v.from,to:v.to}
          const staged=registry.stageExactSelection(reservation,origin,v.intents)
          const tokens=staged.tokens,content=ensure(read,v.serialize(tokens))
          await read.release(content,tokens.length);signal.throwIfAborted();staged.publish();return content
        }
        if(!selection.page)return invalidate()
        let all:Candidate[],offset=0,count:number|undefined,need=selection.page,question=selection.question
        if(intent.purpose==="continue-foundation"||intent.purpose==="current-page"){
          const candidates=new Map(read.candidates.map(c=>[key(c.pin),c]))
          all=selection.ordered.map(c=>({...candidates.get(key(c.pin))??invalidate(),selectedSlots:c.slots}));offset=intent.position
          if(intent.purpose==="current-page")count=intent.count
        }else if(intent.purpose==="expand"){
          question=intent.question
          need={limit:intent.limit,temporal:need.temporal,bounds:need.bounds,subject:intent.target.kind==="source"?intent.target.pin:claimPin(intent.target.claim,selection.storeID)}
          all=ordered(read,question,need,intent.target)
        }else if(intent.purpose==="compare"){
          const targetPin=(t:LocalReadTarget)=>t.kind==="source"?t.pin:claimPin(t.claim,selection.storeID)
          question=intent.question;need={limit:intent.limit,temporal:need.temporal,bounds:need.bounds,pair:[targetPin(intent.left),targetPin(intent.right)]}
          all=ordered(read,question,need)
        }else return invalidate()
        const asOf=intent.purpose==="expand"||intent.purpose==="compare"?new Date().toISOString():selection.asOf
        const view=pageView({...read,boundary:{...read.boundary,asOf}},all,offset,question,need,mode,count,request.operation==="open-report")
        const nextSelection:LocalReadSelection={...selection,asOf,question,page:need,ordered:orderedMembers(all),returnedTargets:view.returnedTargets}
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
        const seed:LocalReadTarget="target" in staged?staged.target:{kind:"source",pin:staged.origin.source}
        const question="What retained work relates to this exact source?"
        const page:HistoryNeed={limit:8,temporal:"current",subject:seed.kind==="source"?seed.pin:claimPin(seed.claim,store.reviews.storeID)}
        return await executeLocalReadSelection(store,registry,invocation,authority,signal,"current-location",question,bound,read=>{
          const all=ordered(read,question,page,seed)
          return {ordered:orderedMembers(all),...pageView(read,all,0,question,page,mode)}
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
    return safeFailure("unavailable","scope-unavailable")
  }catch(error){
    signal.throwIfAborted()
    if(error instanceof InvalidHistoryInput)return safeFailure("invalid","invalid-input-or-reference")
    if(error instanceof UnsupportedHistoryInput)return safeFailure("unavailable",error.code)
    const result=semanticReadFailure(error)
    return result==="invalidated"?safeFailure("invalidated","selection-invalid"):safeFailure("unavailable","scope-unavailable")
  }
}
