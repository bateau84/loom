import { semanticNativeReadRequest } from "./semantic-native-request.js"
import { createHash } from "node:crypto"
import { canonical, ProcessingBudget, PROCESSING_LIMITS, type LedgerRecord } from "./model.js"
import type { Store } from "./store.js"
import { SemanticReaderUnavailable, SemanticReadInvalidated, isLedgerPin, type LocalResolvedLedgerPin, type SemanticResolvedPin } from "./semantic-reader.js"
import { inspectLocalMeaning, claimPin, type LocalSemanticValue, type LocalClaimKey } from "./semantic-meaning.js"
import { executeLocalReadSelection, executeExactReadSelection, prepareCurrentLedgerRead, resumeLocalReadSelection,
  resumeAcknowledgementRead, resumeExactContinuation, stageAcknowledgementOrigin, stageExactOrigin, semanticReadFailure, semanticGitHubAccess, verifyRecipient, type LedgerReadAuthority } from "./semantic-domain.js"
import { SemanticReadBudget } from "./semantic-read-budget.js"
import type { LocalCandidateAuthority } from "./semantic-reader.js"
import type { SemanticAcknowledgements, SemanticInvocation, LocalReadIntent, LocalReadSelection, LocalReadTarget, LocalReturnedTarget, ExactReadIntent, ExactReadOrigin } from "./semantic-ack.js"
import { decodeSemanticHistoryEnvelope, SEMANTIC_APPENDIX } from "./semantic-history-wire.js"
import { InvalidHistoryInput, UnsupportedHistoryInput, parseHistoryRequest, type HistoryFormat, type HistoryNeed, type HistoryKnownSubject } from "./semantic-history-input.js"
export { isSemanticHistoryOperation, semanticHistoryInputSchema, SEMANTIC_HISTORY_HELP } from "./semantic-history-input.js"

type Read=Awaited<ReturnType<typeof prepareCurrentLedgerRead>>
type Candidate=Read["candidates"][number]&{selectedSlots?:readonly number[]}
type Meaning=LocalSemanticValue["statement"]
type Pin=LocalResolvedLedgerPin
import type { GitHubCommitPin, GitHubCIPin, GitHubDocumentPin, GitHubResolvedPin } from "./semantic-github-pin.js"
const isCommit=(p:SemanticResolvedPin):p is GitHubCommitPin=>p.key.kind==="git-commit"
const refuse=():never=>{throw new SemanticReaderUnavailable()}
const invalidate=():never=>{throw new SemanticReadInvalidated()}
const format="loom-semantic-history/v1" as const
const sha=(text:string)=>createHash("sha256").update(text,"utf8").digest("hex")
const pin=(p:SemanticResolvedPin)=>({key:p.key,revision:p.revision,representation:p.representation})
const id=(p:Pin,slot:number):LocalClaimKey=>({record:p.key,revision:p.revision,slot})
const key=(p:SemanticResolvedPin)=>canonical(p.key.kind==="git-document"?pin(p):p)
const same=(a:SemanticResolvedPin,b:SemanticResolvedPin)=>key(a)===key(b)
const publicRef=(r:Extract<Meaning["scope"]["subjects"][number],{kind:"source"}>["ref"])=>r.state==="established"?
  {state:"established",pin:pin(r.pin),basis:r.basis.map(pin)}:{state:"qualified",locator:r.locator,reason:r.reason}
const subject=(s:Meaning["scope"]["subjects"][number])=>s.kind==="source"?{kind:s.kind,ref:publicRef(s.ref)}:
  s.kind==="described"?{kind:s.kind,description:s.description}:{kind:s.kind,ref:s.ref}
const exactSubject=(p:SemanticResolvedPin)=>({kind:"source",ref:{state:"established",pin:pin(p),basis:[pin(p)]}})
const evidence=(e:Meaning["evidence"][number])=>({ref:publicRef(e.ref),role:e.role,stage:e.stage,strength:e.strength,
  actor:e.actor,scope:e.scope,basis:e.basis.map(pin)})
const gaps=(kind:string,detail:string)=>({kind,detail})
const qualified=()=>gaps("coverage-limited","Only admitted retained engineering material; optional owner discovery and overall historical coverage are not established.")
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
const stop=new Set("what which when where how does did has have are was were the and for from about know with this that our can should could would will you into why all any do is in on to of an as at by or it if be".split(" "))
const tokens=(text:string)=>new Set((text.match(/[\p{L}\p{N}_-]+/gu)??[]).filter(w=>w.length>=2&&!stop.has(w.toLowerCase())))
const splitWord=(word:string)=>word.replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu,"$1 $2")
  .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu,"$1 $2").split(/[_\-\s]+/u)
const components=(word:string)=>splitWord(word).filter(w=>w.length>=2&&!stop.has(w.toLowerCase()))
const plainWord=(word:string)=>/^(?:[a-z]+|[A-Z][a-z]+)$/.test(word)
const wordForm=(word:string)=>{
  const lower=word.toLowerCase()
  return plainWord(word)&&lower.length>5&&lower.endsWith("s")&&!lower.endsWith("ss")?lower.slice(0,-1):lower
}
function spellingFamilies(text:string){
  const buckets=new Map<string,Set<string>>()
  for(const token of tokens(text)){
    const folded=token.toLowerCase()
    let bucket=buckets.get(folded)
    if(!bucket)buckets.set(folded,bucket=new Set())
    bucket.add(token)
  }
  const families=new Map<string,{spellings:Set<string>;weak:Set<string>}>()
  for(const [folded,bucket] of buckets){
    const splits=new Set([...bucket].map(splitWord).filter(parts=>parts.length>1)
      .map(parts=>JSON.stringify(parts.map(part=>part.toLowerCase()))))
    const plural=splits.size===0&&[...bucket].every(plainWord)&&folded.length>=5
    const family=splits.size===1?"compound:"+[...splits][0]:
      plural?"word:"+wordForm([...bucket][0]!):"exact:"+folded
    let group=families.get(family)
    if(!group)families.set(family,group={spellings:new Set(),weak:new Set()})
    for(const spelling of bucket){
      group.spellings.add(spelling)
      for(const part of components(spelling))group.weak.add(part.toLowerCase())
      if(plural)group.weak.add(wordForm(spelling))
    }
  }
  return families
}
function subjectMatch(c:Candidate,m:Meaning|null,p:SemanticResolvedPin){
  // Compare exact author-established subjects, including a check's own
  // tested subject. A relation to a diagnosis alone cannot establish that
  // the check applies to every revision of the diagnosis's subject.
  const exact=(s:Meaning["scope"]["subjects"][number])=>s.kind==="source"&&s.ref.state==="established"&&same(s.ref.pin,p)
  return same(c.pin,p)||!!m&&(m.scope.subjects.some(exact)||m.checks.some(check=>exact(check.subject))||
    m.applicability.some(applicability=>exact(applicability.subject))||
    p.key.kind==="git-document"&&(m.evidence.some(e=>e.ref.state==="established"&&same(e.ref.pin,p))||
      m.relations.some(r=>r.target.kind==="source"&&r.target.ref.state==="established"&&same(r.target.ref.pin,p))))
}
function hasDecisionBasis(m:Meaning|null,comparison=false){
  // An authored statement with an empty enrichment is retained knowledge,
  // not by itself a scoped decision basis. Keep it as a candidate, without
  // fabricating a verdict or treating matching vocabulary as evidence.
  return !!m&&(m.evidence.length>0||m.relations.length>0||m.checks.length>0||m.authority!==null||
    m.applicability.some(a=>comparison||a.standing!=="does-not-apply")||
    (comparison||!m.applicability.some(a=>a.standing==="does-not-apply"))&&
    (m.scope.subjects.length>0||m.scope.proposition!==null||m.scope.conditions!==null)&&
      (m.limitations.length>0||m.open_questions.length>0||m.next_discriminating_check!==null))
}
const materialKinds=new Set(["supports","challenges","contradicts","addresses","assesses","contests","supersedes","governing-basis","document-continuity"])
function ordered(read:Read,question:string,page:HistoryNeed,seed?:LocalReadTarget){
  const terms=spellingFamilies(question+" "+(page.description??""))
  const scores=new Map<string,number>(),edges=new Map<string,Set<string>>(),materialEdges=new Map<string,Set<string>>()
  const nodes=new Map<string,{candidate:Candidate;slot:number}>()
  const nodeID=(c:Candidate,slot:number)=>canonical(c.record.data.semantic_v1===undefined?pin(c.pin):id(c.pin,slot))
  const roots=new Map(read.candidates.map(c=>[key(c.pin),c]))
  const requested=seed?.kind==="source"?[seed.pin]:seed?.kind==="claim"?[]:page.pair??(page.subject?[page.subject]:[])
  // An explicitly qualified direct continuity edge supports related-work
  // navigation in either direction, not equivalence of comparison sides.
  const continuitySlots=new Set<string>()
  const historicalNeighbors=page.pair?[]:requested.flatMap(p=>read.continuities.flatMap(({record,slot,fact})=>{
    read.budget.candidate("dependencies",0,0,1)
    if(!same(p,fact.old)&&!same(p,fact.next))return []
    continuitySlots.add(canonical(id(record,slot)))
    return same(p,fact.old)?[fact.next]:[fact.old]
  }))
  const exact=[...requested,...historicalNeighbors,...requested.flatMap(p=>read.ciStages.flatMap(stage=>stage.references.some(ci=>same(ci.pin,p))&&stage.subject?[stage.subject]:[]))]
  const originals=new Set([...read.originals.map(o=>key(o.pin)),...read.externalPins.map(key)])
  if(exact.some(p=>!originals.has(key(p)))||seed?.kind==="claim"&&!originals.has(key(claimPin(seed.claim,read.boundary.storeID))))return refuse()
  for(const c of read.candidates)for(const s of slots(c)){
    read.budget.candidate("significant",1,0,0)
    nodes.set(nodeID(c,s.slot),{candidate:c,slot:s.slot})
  }
  const link=(a:string,b:string,material:boolean)=>{
    if(!nodes.has(b)||a===b)return
    let set=edges.get(a);if(!set)edges.set(a,set=new Set());set.add(b)
    if(material){let related=materialEdges.get(a);if(!related)materialEdges.set(a,related=new Set());related.add(b)}
  }
  for(const c of read.candidates){
    read.budget.candidate("significant",1,0,0)
    for(const s of slots(c)){
      read.budget.candidate("significant",1,0,0)
      const here=nodeID(c,s.slot),scope=s.meaning?.scope
      let score=0
      if(seed?.kind==="claim"){
        if(here===canonical(seed.claim))score=2
      }else if(exact.length){
        if(exact.some(p=>subjectMatch(c,s.meaning,p)))score=1
        for(const e of s.meaning?.evidence??[]){
          read.budget.candidate("dependencies",0,0,1)
          if(e.ref.state==="established"){const evidencePin=e.ref.pin;if(exact.some(p=>same(p,evidencePin)))score=1}
        }
        if(s.slot===0&&Array.isArray(c.record.data.evidence_ids)&&exact.some(p=>c.record.data.evidence_ids instanceof Array&&
          isLedgerPin(p)&&c.record.data.evidence_ids.includes(p.key.record_id)&&c.basis.some(b=>same(b,p))))score=1
      }else{
        const content=spellingFamilies([s.text,scope?.conditions,scope?.proposition,...(scope?.subjects.flatMap(v=>v.kind==="described"?[v.description]:[])??[])].filter(Boolean).join(" "))
        const exactWords=new Set([...content.values()].flatMap(group=>[...group.spellings].map(w=>w.toLowerCase())))
        const forms=new Set([...content.values()].flatMap(group=>[...group.weak]))
        for(const group of terms.values()){
          if([...group.spellings].some(term=>exactWords.has(term.toLowerCase())))score+=2
          else if([...group.weak].some(word=>forms.has(word)))score++
        }
      }
      for(const r of s.meaning?.relations??[]){
        read.budget.candidate("dependencies",0,0,1)
        const t=r.target
        if(t.kind==="prior-claim"||t.kind==="local-claim"){
          const claim=t.kind==="prior-claim"?t.claim:id(c.pin,t.slot),there=canonical(claim)
          link(here,there,materialKinds.has(r.kind));link(there,here,materialKinds.has(r.kind))
          if(seed?.kind==="claim"&&there===canonical(seed.claim)||exact.some(p=>same(p,claimPin(claim,read.boundary.storeID))))score=Math.max(score,1)
        }else if(t.ref.state==="established"){
          const targetPin=t.ref.pin,other=roots.get(key(targetPin))
          if(other){const there=nodeID(other,0);link(here,there,materialKinds.has(r.kind));link(there,here,materialKinds.has(r.kind))}
          if(exact.some(p=>same(p,targetPin)))score=Math.max(score,1)
        }
      }
      if(score>0){
        // Keep the explicit change receipt in view before neighboring
        // historical work. The comparison membership itself stays exact.
        if(continuitySlots.has(here))score=Math.max(score,2)
        scores.set(here,score)
      }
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
  // Determine proposition groups from actual material relationships, not
  // time/title similarity or a record's other slots. Rank anchored material
  // groups ahead of optional lexical candidates, even if the latter repeat
  // more question words. An exact authored relation remains attributed.
  const assigned=new Set<string>()
  const groups:{members:string[];score:number;related:boolean;anchor:string}[]=[]
  const chronology=(a:string,b:string)=>nodes.get(a)!.candidate.record.created_at.localeCompare(nodes.get(b)!.candidate.record.created_at)||a.localeCompare(b)
  for(const node of scores.keys()){
    read.budget.candidate("significant",1,0,0)
    if(assigned.has(node))continue
    const members=[node];assigned.add(node)
    for(let cursor=0;cursor<members.length;cursor++){
      for(const neighbor of materialEdges.get(members[cursor]!)??[]){
        read.budget.candidate("dependencies",0,0,1)
        if(scores.has(neighbor)&&!assigned.has(neighbor)){assigned.add(neighbor);members.push(neighbor)}
      }
    }
    const anchor=[...members].sort((a,b)=>scores.get(b)!-scores.get(a)!||chronology(a,b))[0]!
    groups.push({members,score:scores.get(anchor)!,related:members.length>1,anchor})
  }
  groups.sort((a,b)=>Number(b.related&&b.score>0)-Number(a.related&&a.score>0)||
    b.score-a.score||chronology(a.anchor,b.anchor))
  // The existing selection cursor is record-based. Coalesce only selected
  // slots in the same exact record, preserving the first material group
  // position; do not select other slots or manufacture relations.
  const records=new Map<string,{candidate:Candidate;slots:number[]}>()
  for(const group of groups){
    const members=[group.anchor,...group.members.filter(n=>n!==group.anchor).sort(chronology)]
    for(const node of members){
      read.budget.candidate("significant",1,0,0)
      const {candidate,slot}=nodes.get(node)??refuse(),k=key(candidate.pin)
      const retained=records.get(k)??{candidate,slots:[]}
      retained.slots.push(slot);records.set(k,retained)
    }
  }
  return [...records.values()].map(g=>({...g.candidate,selectedSlots:g.slots.sort((a,b)=>a-b)}))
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
        r.kind==="contradicts"?"contradicted":r.kind==="supersedes"?"scoped-supersession":r.kind==="addresses"||r.kind==="assesses"?"unresolved":null
      if(!stance)continue
      const k=canonical(claim),positions=result.get(k)??[]
      // A failed/pass check is a scoped assessment, not automatically a
      // contradiction/support verdict on the related proposition.
      const checks=r.kind==="assesses"?[...new Set((s.meaning?.checks??[]).map(check=>check.result))]:[]
      const qualifier=checks.length?"Authored assessment; reported check results: "+checks.join(", ")+". Not a verdict on the target. ":
        "Authored relation, not independent confirmation. "
      const retirement=r.kind==="addresses"||r.kind==="assesses"||r.kind==="supersedes"?
        "Reported disposition only; owner retirement is not confirmed. ":""
      positions.push({stance,basis:id(c.pin,s.slot),scope:r.scope,qualification:qualifier+retirement+r.qualification})
      result.set(k,positions)
    }
  }
  return result
}
function proposition(c:Candidate,s:ReturnType<typeof slots>[number],read:Read,positions:ReadonlyMap<string,Position[]>){
  read.budget.candidate("significant",1,0,0)
  const m=s.meaning
  const own=m?id(c.pin,s.slot):pin(c.pin)
  const links=[...relations(c,s),...commitRelations(c,s,read),...documentRelations(c,s,read)]
  const observations=s.slot===0&&Array.isArray(c.record.data.evidence_ids)?c.record.data.evidence_ids:[]
  const supporting=c.basis.flatMap(p=>isLedgerPin(p)&&observations.includes(p.key.record_id)?[{ref:{state:"established",pin:pin(p),basis:[pin(p)]},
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
      ...(m?.next_discriminating_check?[gaps("historical-applicability-unknown",
        "The next discriminating check is a historical proposal from this attributed basis, not a verified current obligation.")]:[]),
      ...(m?.applicability.some(a=>a.standing==="does-not-apply")?[gaps("historical-applicability-unknown",
        "Whether the attributed exclusion applies to the question is not established here.")]:[]),
      ...(m&&(m.checks.length>0||m.relations.some(r=>r.kind==="challenges"||r.kind==="contradicts"||r.kind==="contests")||
        (positions.get(canonical(id(c.pin,s.slot)))??[]).some(p=>p.stance==="challenged"||p.stance==="contradicted"))?
        [gaps("historical-applicability-unknown","Whether the scoped check or challenge applies to the question is not established here.")]:[]),
      ...(m?.relations.some(r=>r.target.kind==="source"&&r.target.ref.state==="qualified")?[gaps("possible-relation","An authored relation has no established exact endpoint.")]:[])],
    expand:[] as ReturnType<typeof expansionTarget>[]}
}
/** Compose actual reference roles and independently admitted workflow-head
 * metadata through the canonical commit hub, never a verification claim. */
function commitReferences(s:ReturnType<typeof slots>[number]){
  const out=new Map<string,{pin:GitHubCommitPin;role:"subject"|"citation"}>()
  const add=(p:SemanticResolvedPin,role:"subject"|"citation")=>{if(isCommit(p))out.set(canonical([p.key,role]),{pin:p,role})}
  for(const subject of s.meaning?.scope.subjects??[])if(subject.kind==="source"&&subject.ref.state==="established")add(subject.ref.pin,"subject")
  for(const e of s.meaning?.evidence??[])if(e.ref.state==="established"&&(e.role==="subject"||e.role==="citation"))add(e.ref.pin,e.role)
  return [...out.values()]
}
function ciReferences(s:ReturnType<typeof slots>[number]){
  const refs=new Map<string,GitHubCIPin>()
  const add=(p:SemanticResolvedPin)=>{if(!isLedgerPin(p)&&(p.key.kind==="ci-attempt"||p.key.kind==="ci-job"))refs.set(canonical(p),p as GitHubCIPin)}
  for(const subject of s.meaning?.scope.subjects??[])if(subject.kind==="source"&&subject.ref.state==="established")add(subject.ref.pin)
  for(const e of s.meaning?.evidence??[])if(e.ref.state==="established")add(e.ref.pin)
  return [...refs.values()]
}
function commitRelations(c:Candidate,s:ReturnType<typeof slots>[number],read:Read){
  const facts=new Map<string,{meaning:"fact";kind:"references-commit"|"workflow-head";from:unknown;to:unknown;role:string;provenance:ReturnType<typeof pin>[];scope:string;basis:string}>()
  const refs=commitReferences(s),ciRefs=ciReferences(s)
  for(const ref of refs){
    if(!read.externalPins.some(p=>same(p,ref.pin)))continue
    read.budget.candidate("dependencies",0,0,1)
    const to={kind:"commit-subject",key:ref.pin.key}
    const fact={meaning:"fact" as const,kind:"references-commit" as const,from:{kind:"claim",claim:id(c.pin,s.slot)},to,role:ref.role,
      provenance:[pin(c.pin),pin(ref.pin)],scope:"Exact retained "+ref.role+" reference",basis:"Owner-validated commit identity; not verification of the authored statement."}
    facts.set(canonical(fact),fact)
  }
  for(const stage of read.ciStages)for(const ci of stage.references){
      if(!refs.some(ref=>canonical(ci.workflow_head)===canonical(ref.pin.key))&&!ciRefs.some(ref=>same(ref,ci.pin)))continue
      const to={kind:"commit-subject",key:ci.workflow_head}
      read.budget.candidate("dependencies",0,0,1)
      const edge={meaning:"fact" as const,kind:"workflow-head" as const,from:{kind:"source",pin:pin(ci.pin)},to,role:"workflow-head",
        provenance:ci.basis.map(pin),scope:"Exact CI "+ci.pin.key.kind+" workflow head",
        basis:"GitHub reported conclusion: "+ci.conclusion+". Workflow head is not tested checkout, executed check or proposition verification."}
      facts.set(canonical([edge.kind,edge.from,edge.to,edge.role]),edge)
  }
  return [...facts.values()]
}
function documentRelations(c:Candidate,s:ReturnType<typeof slots>[number],read:Read){
  const refs=new Map<string,{pin:GitHubDocumentPin;role:"subject"|"citation"}>()
  const add=(p:SemanticResolvedPin,role:"subject"|"citation")=>{
    if(p.key.kind==="git-document"&&read.externalPins.some(admitted=>same(admitted,p)))
      refs.set(canonical([p.key,role]),{pin:p as GitHubDocumentPin,role})
  }
  for(const subject of s.meaning?.scope.subjects??[])if(subject.kind==="source"&&subject.ref.state==="established")add(subject.ref.pin,"subject")
  for(const e of s.meaning?.evidence??[])if(e.ref.state==="established"&&(e.role==="subject"||e.role==="citation"))add(e.ref.pin,e.role)
  for(const relation of s.meaning?.relations??[])if(["cites","aligns-with","governing-basis"].includes(relation.kind)&&
    relation.target.kind==="source"&&relation.target.ref.state==="established")add(relation.target.ref.pin,"citation")
  const references=[...refs.values()].map(ref=>{
    read.budget.candidate("dependencies",0,0,1)
    return {meaning:"fact",kind:"references-document",from:{kind:"claim",claim:id(c.pin,s.slot)},to:{kind:"document-subject",key:ref.pin.key},
      role:ref.role,provenance:[pin(c.pin),pin(ref.pin)],scope:"Exact retained "+ref.role+" reference",
      basis:"Owner-validated committed document identity; not independently established authority, continuity, applicability or satisfaction."}
  })
  const selectedFact=read.continuityFor(c.pin,s.slot)
  const continuity=(selectedFact?[selectedFact]:[]).map(fact=>{
    read.budget.candidate("dependencies",0,0,1)
    return {meaning:"fact",kind:"document-continuity",from:{kind:"document-subject",key:fact.old.key},
      to:{kind:"document-subject",key:fact.next.key},role:"continuity-basis",provenance:[pin(c.pin),pin(fact.old),pin(fact.next),pin(fact.basis)],
      scope:fact.scope,basis:"Explicit owner-qualified change evidence for these two exact historical representations; no governing-standing or satisfaction inference."}
  })
  return [...references,...continuity]
}
async function includeSelectedCI(read:Read,all:readonly Candidate[],limit:number,page?:HistoryNeed){
  // Ranking and material dependency traversal precede optional owner fan-out.
  const selected=all.slice(0,limit).flatMap(selectedSlots)
  // Bound optional association fan-out: one forward query plus selected
  // already-admitted CI identities. Required dependency admission happened first.
  const refs=selected.flatMap(commitReferences)
  const roots:readonly SemanticResolvedPin[]=page?.pair??(page?.subject?[page.subject]:[])
  const requested=roots.filter(isCommit)
  const forward=requested.length?requested.filter(p=>refs.some(r=>same(r.pin,p))):refs.slice(0,1).map(r=>r.pin)
  const commits=[...new Map(forward.map(p=>[canonical(p.key),p])).values()]
  // Plan every selected commit (and an explicit subject's reselect action)
  // once, before the first owner query; then spend the plan serially.
  const plan=read.planCI(commits,!!page?.subject&&!isLedgerPin(page.subject))
  try{if(!plan.skip)for(const commit of commits)await read.includeCI(commit)}finally{read.endCIPlan()}
  for(const source of new Map(selected.flatMap(ciReferences).map(p=>[canonical(p),p])).values())await read.includeHead(source)
}
const baseAction={tool:"loom.history" as const}
const nextAction=(token:string)=>({...baseAction,purpose:"continue",label:"Continue",description:"Read the next bound portion under current authority.",input:{operation:"continue",handle:token}})
const inspectAction=(p:SemanticResolvedPin,token:string,label="Inspect exact original")=>({...baseAction,purpose:"inspect",label,description:"Read the retained source under the current authorized binding.",target:pin(p),input:{operation:"inspect",handle:token}})
const expansionTarget=(target:LocalReadTarget)=>target.kind==="source"?{kind:"source",pin:pin(target.pin)}:{kind:"proposition",id:target.claim}
const expandAction=(target:LocalReadTarget,token:string,label="Explore related work")=>({...baseAction,purpose:"expand",label,description:"Follow the permitted authored connections of this exact target.",target:expansionTarget(target),direction:"both",role:null,input:{operation:"expand",handle:token}})
const compareAction=(left:Pin,right:Pin,token:string)=>({...baseAction,purpose:"compare",label:"Compare the two exact retained records",description:"Keep their attributed scopes and verification distinct.",left:exactSubject(left),right:exactSubject(right),input:{operation:"compare",handle:token}})
type FoundationView=ReturnType<typeof makeFoundation>
const qualificationLines=Symbol("qualificationLines")
function makeFoundation(read:Read,question:string,page:HistoryNeed,propositions:ReturnType<typeof proposition>[],more:boolean,omitted:boolean,
  navigation:unknown[],next:string|null,record_references:unknown[]=[],selection:string|null=null,adequate=true,all:readonly Candidate[]=[]){
  const documentary=page.subject?.key.kind==="git-document"||page.pair?.some(p=>p.key.kind==="git-document")||
    propositions.some(p=>p.relations.some(r=>r.kind==="references-document"||r.kind==="document-continuity"))
  const selectedPlan=[...read.ownerReads.keys()].at(-1)
  const request=selectedPlan&&read.controlledRequestByPlan.get(selectedPlan)
  const decisions=selectedPlan&&read.controlledByPlan.get(selectedPlan)
  const originals=selectedPlan&&read.controlledOriginalsByPlan.get(selectedPlan)
  const selectedClaims=new Set(all.flatMap(c=>selectedSlots(c).map(s=>canonical(id(c.pin,s.slot)))))
  const relevant=decisions?.flatMap((decision,i)=>selectedClaims.has(canonical(decision.scope.criterion))?[{decision,events:originals?.[i]}]:[])??[]
  const lines=request&&relevant.length&&relevant.every(item=>item.events)?[
      "Source-qualified current guidance for the exact criteria and portions below. Authored checks, reports and proposals remain historical, not independent confirmation.",
      ...relevant.flatMap(({decision,events})=>{
        const act="act" in decision?decision.act:undefined
        const guidance=decision.state==="resolved"&&act?
          `Resolved by ${act.issuer}, ${act.kind}, mandate ${act.mandate.id}@${act.mandate.version}; no longer outstanding within this exact portion. Predecessors ${canonical(act.predecessors)}; support ${canonical(act.support)}.`:
          decision.state==="outstanding"?"Admitted uncovered work remains actionable.":"Current disposition is unconfirmed; investigation may be needed."
        return [`Criterion ${canonical(decision.scope.criterion)}; portion ${canonical(decision.portion)}; subject revision ${canonical(decision.scope.subjectRevision)}; conditions ${canonical(decision.scope.conditions)}: ${guidance}`,
          "Inert canonical JSON source event quotations:",...events!.map(event=>canonical(event))]
      }),
    ]:null
  const intent=request&&lines?{text:request.text,basis:request.key,qualification:lines.join("\n"),[qualificationLines]:lines}:null
  return {format:"loom-decision-foundation/v1",question,subject:page.subject?exactSubject(page.subject):page.description?{kind:"described",description:page.description}:null,
    historical_or_current:page.temporal,intent,propositions,gaps:[read.ciStages.length?gaps("coverage-limited","Admitted ledger and bounded GitHub CI metadata; no completeness or verification claim."):qualified(),...(more||omitted?[gapDetail()]:[]),
      ...(adequate?[]:[gaps("judgment-not-established","No adequate scoped authored decision basis was selected.")])],
    coverage:[{state:"partial",scope:"admitted local ledger",limitation:"No completeness or cross-owner claim."},
      ...(documentary?[{state:"partial",scope:"documentary discovery",limitation:"No qualified OKF scan/profile generation; only independently admitted committed sources and retained references. No absence or currentness inference."}]:[]),...read.ciStages.map(()=>({state:"partial",scope:"admitted GitHub CI metadata",limitation:"Bounded current owner selection; workflow head only, not tested checkout."}))],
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
  const humanLines=(detail:(v:unknown)=>string)=>{
    const view=result.kind==="foundation"||result.kind==="report"?(result as FoundationResult).view:null
    const lines:string[]=[]
    if(view){
      lines.push("# Decision foundation",detail(view.question),"Question orientation: "+detail(view.historical_or_current)+".",
        "Scope: "+detail(view.scope_label)+".","As of: "+detail(view.as_of),
        "Evidence standing: "+detail(result.kind==="report"?result.basis_status:result.status))
      if(view.subject)lines.push("Subject: "+detail(view.subject))
      if(view.intent)lines.push("## Admitted request and current guidance",detail(view.intent.text),
        "Request basis: "+detail(view.intent.basis),view.intent[qualificationLines].map(detail).join("\n\n"))
      if(result.comparison)lines.push("Comparison: "+detail(result.comparison))
      for(const [i,p] of view.propositions.entries()){
        lines.push("## "+(i+1)+". "+detail(p.text),"Attribution: "+detail(p.attribution)+"; "+p.meaning)
        if(p.subject_scope.subjects.length||p.subject_scope.conditions||p.subject_scope.proposition)lines.push("Scope: "+detail(p.subject_scope))
        for(const x of p.limitations)lines.push("- Limitation: "+detail(x))
        for(const x of p.positions)lines.push("- Attributed position: "+detail(x.stance)+"; "+detail(x.scope)+"; "+detail(x.qualification)+"; basis "+detail(x.basis))
        for(const x of p.evidence)lines.push("- Evidence: "+detail(x.role)+"; "+detail(x.stage)+"; "+detail(x.strength)+"; "+detail(x.scope)+"; source "+detail(x.ref))
        for(const x of p.relations)lines.push("- "+(x.meaning==="fact"?"Owner fact":"Authored relation")+": "+detail(x.kind)+"; "+detail(x.scope)+"; "+detail("qualification" in x?x.qualification:x.basis)+"; target "+detail(x.to)+"; provenance "+detail(x.provenance))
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
    }else if(result.kind==="foundation"&&result.status==="insufficient")
      lines.push("# Decision foundation","No adequate decision foundation was established.")
    else lines.push("# Semantic history","The requested view is not available.")
    if(result.limitation)lines.push("Limitation: "+detail(result.limitation))
    const navigation=view?.navigation??(Array.isArray(result.navigation)?result.navigation:[])
    const refs=view?.record_references??(Array.isArray(result.record_references)?result.record_references:[])
    const label=(v:unknown)=>v&&typeof v==="object"&&"label" in v&&"description" in v?
      "- "+detail(v.label)+": "+detail(v.description):""
    if(navigation.length||refs.length)lines.push("## Next reads and recording references",...navigation.map(label),...refs.map(label))
    return lines
  }
  // Count only the structured public identities actually rendered in the
  // human projection. Never interpret authored strings as pin references.
  const identityKey=(v:unknown):string|undefined=>{
    if(!v||typeof v!=="object"||Array.isArray(v))return
    const p=v as Record<string,unknown>
    if(Object.keys(p).length!==3||!Object.hasOwn(p,"key")||!Object.hasOwn(p,"revision")||
      !Object.hasOwn(p,"representation")||!p.key||typeof p.key!=="object"||
      typeof p.revision!=="string"||typeof p.representation!=="string")return
    return canonical(p)
  }
  const occurrences=new Map<string,number>()
  const count=(v:unknown)=>{
    const key=identityKey(v)
    if(key!==undefined){occurrences.set(key,(occurrences.get(key)??0)+1);return}
    if(v&&typeof v==="object")for(const item of Object.values(v))count(item)
  }
  humanLines(v=>{count(v);return ""})
  const labels=new Map<string,number>()
  const project=(v:unknown):unknown=>{
    const key=identityKey(v)
    if(key!==undefined){
      if((occurrences.get(key)??0)<2)return v
      const existing=labels.get(key)
      if(existing!==undefined)return {page_pin:existing}
      const page_pin=labels.size+1
      labels.set(key,page_pin)
      return {page_pin,identity:v}
    }
    if(Array.isArray(v))return v.map(project)
    if(v&&typeof v==="object")return Object.fromEntries(Object.entries(v).map(([k,value])=>[k,project(value)]))
    return v
  }
  const lines=humanLines(v=>literal(typeof v==="string"?v:JSON.stringify(project(v))??"unknown"))
  if(labels.size)lines.splice(1,0,"Repeated exact public identities: page pin numbers refer to the complete identity at first occurrence.")
  return lines.join("\n\n")+SEMANTIC_APPENDIX+json
}
const placeholder="sk1_"+"0".repeat(32)
const fits=(read:Pick<Read,"budget">,content:string)=>Buffer.byteLength(content,"utf8")<=read.budget.limits.maxResponseBytes&&content.split("\n").length<=read.budget.limits.maxResponseLines
const ensure=(read:Pick<Read,"budget">,content:string)=>{read.budget.check();if(!fits(read,content))return refuse()
  decodeSemanticHistoryEnvelope(content,!content.startsWith("{"));return content}
const bound=20
function pageView(read:Read,all:readonly Candidate[],offset:number,question:string,page:HistoryNeed,mode:HistoryFormat,
  currentCount?:number,report=false,reselectLocator?:string){
  const selected=all.slice(offset,offset+(currentCount??page.limit))
  const positions=incomingPositions(read)
  const groups=selected.map(c=>selectedSlots(c).map(s=>proposition(c,s,read,positions)))
  const originals=new Map(read.originals.map(o=>[canonical(pin(o.pin)),o]))
  const external=new Map(read.externalPins.map(p=>[canonical(pin(p)),p]))
  const byClaim=new Map(read.originals.map(o=>[canonical({record:o.pin.key,revision:o.pin.revision}),o]))
  const adequate=(c:Candidate,s:ReturnType<typeof slots>[number])=>{read.budget.candidate("significant",1,0,0);return hasDecisionBasis(s.meaning,!!page.pair)}
  const available=all.some(c=>selectedSlots(c).some(s=>adequate(c,s)))
  const pair=page.pair
  const membership=(p:SemanticResolvedPin,items:readonly Candidate[])=>items.flatMap(c=>selectedSlots(c).flatMap(s=>{
    read.budget.candidate("significant",1,0,0)
    return subjectMatch(c,s.meaning,p)?[s.meaning?id(c.pin,s.slot):pin(c.pin)]:[]
  }))
  const paired=pair?pair.every(p=>all.some(c=>selectedSlots(c).some(s=>adequate(c,s)&&subjectMatch(c,s.meaning,p)))):true
  const insufficient=(detail:string)=>({intents:[] as LocalReadIntent[],returnedTargets:[] as LocalReturnedTarget[],
    serialize:(_tokens:readonly string[])=>ensure(read,envelope({kind:"foundation",format,status:"insufficient",view:null,comparison:null,
      limitation:{code:"insufficient-basis",detail}},mode))})
  if(!selected.length)return insufficient("No permitted material was selected by this bounded search; this does not establish global absence.")
  if(!paired)return insufficient("The permitted selection does not establish an adequate scoped authored decision basis for both comparison sides.")
  for(let count=selected.length;count>=1;count--){
    read.budget.check()
    if(currentCount!==undefined&&count!==currentCount)return refuse()
    const props=groups.slice(0,count).flat()
    const more=offset+count<all.length
    type Offer={intent:LocalReadIntent;targets:LocalReturnedTarget[];render:(token:string)=>unknown|null;reference?:boolean}
    const required:Offer[]=[{intent:{purpose:"current-page",position:offset,count},targets:[],render:()=>null}]
    if(more)required.push({intent:{purpose:"continue-foundation",position:offset+count},targets:[],render:nextAction})
    const material:Offer[]=[],optional:Offer[]=[],seen=new Set<string>()
    let jobInspectionLimited=false
    const sourceMap=new Map<string,SemanticResolvedPin>(),claimMap=new Map<string,LocalClaimKey>()
    const directEvidence=new Map<string,SemanticResolvedPin>(),relationSources=new Map<string,SemanticResolvedPin>(),relatedClaims=new Map<string,LocalClaimKey>()
    // Extract only actually public identities, not the owner's private
    // hydration/dependency list. Keep the material roles separate from
    // generic source fan-out.
    const visit=(v:unknown,sources:Map<string,SemanticResolvedPin>,claims:Map<string,LocalClaimKey>)=>{
      if(!v||typeof v!=="object")return
      read.budget.check()
      if(Array.isArray(v)){for(const x of v)visit(x,sources,claims);return}
      const obj=v as Record<string,unknown>
      if(Object.hasOwn(obj,"key")&&Object.hasOwn(obj,"revision")&&Object.hasOwn(obj,"representation")){
        read.budget.candidate("dependencies",0,0,1)
        const o=originals.get(canonical(obj));const ext=external.get(canonical(obj));if(o)sources.set(key(o.pin),o.pin);else if(ext)sources.set(key(ext),ext)
        return
      }
      if(Object.hasOwn(obj,"record")&&Object.hasOwn(obj,"revision")&&Object.hasOwn(obj,"slot")){
        read.budget.candidate("dependencies",0,0,1)
        const o=byClaim.get(canonical({record:obj.record,revision:obj.revision}))
        if(o&&typeof obj.slot==="number"&&Number.isSafeInteger(obj.slot)&&obj.slot>=0&&obj.slot<o.claimSlots){
          const claim=id(o.pin,obj.slot);claims.set(canonical(claim),claim);sources.set(key(o.pin),o.pin)
        }
        return
      }
      for(const value of Object.values(obj))visit(value,sources,claims)
    }
    for(const p of props){
      visit(p,sourceMap,claimMap)
      visit(p.evidence,directEvidence,relatedClaims)
      visit(p.checks,directEvidence,relatedClaims)
      visit(p.authority,directEvidence,relatedClaims)
      visit(p.applicability,directEvidence,relatedClaims)
      // These positions/relations can point at exact claims outside this
      // page. They get claim-level exploration, not only record inspection.
      visit(p.positions,relationSources,relatedClaims)
      visit(p.relations.filter(r=>materialKinds.has(r.kind)),relationSources,relatedClaims)
    }
    const label=(p:SemanticResolvedPin)=>{
      if(!isLedgerPin(p))return p.key.kind==="git-commit"?"commit "+p.key.commit.slice(0,12):
        p.key.kind==="git-document"?"document "+p.key.path+" ("+p.key.commit.slice(0,12)+")":
        "CI run "+p.key.run+" attempt "+p.key.attempt+("job" in p.key?" job "+p.key.job:"")
      const o=originals.get(canonical(pin(p)))??refuse()
      return o.record.kind+" by "+Array.from(o.record.agent).slice(0,60).join("")+" ("+p.revision.slice(0,12)+")"
    }
    const add=(lane:Offer[],target:LocalReadTarget,purpose:"inspect"|"expand"|"record-reference")=>{
      read.budget.candidate("dependencies",0,0,1)
      const identity=purpose+canonical(target)
      if(seen.has(identity))return
      const p=target.kind==="source"?target.pin:claimPin(target.claim,read.boundary.storeID)
      if(purpose==="inspect"&&read.completeJobOffer(p)===false){jobInspectionLimited=true;return}
      seen.add(identity)
      const targets=[{purpose,target}]
      if(purpose==="inspect")lane.push({intent:{purpose,target:p},targets,render:t=>inspectAction(p,t,"Inspect "+label(p))})
      else if(purpose==="expand")lane.push({intent:{purpose,target,direction:"both",role:null,question,limit:page.limit},targets,
        render:t=>expandAction(target,t,"Explore "+label(p)+(target.kind==="claim"?" claim "+target.claim.slot:""))})
      else lane.push({intent:{purpose,target},targets,reference:true,
        render:token=>({label:"Reference "+label(p)+(target.kind==="claim"?" claim "+target.claim.slot:""),
          description:"Use only in ordinary recording under current parent and source authority.",
          target:target.kind==="source"?{kind:"source",pin:pin(target.pin)}:{kind:"claim",claim:target.claim},
          reference:{kind:"returned",target_kind:target.kind,handle:token}})})
    }
    // Every displayed significant slot retains its own reference and
    // expansion, and its exact original remains inspectable. Reduce the
    // page, rather than silently strip these actions under saturation.
    for(const c of selected.slice(0,count)){
      for(const s of selectedSlots(c)){
        const target:LocalReadTarget=s.meaning?{kind:"claim",claim:id(c.pin,s.slot)}:{kind:"source",pin:c.pin}
        add(required,target,"record-reference");add(required,target,"expand")
      }
      add(required,{kind:"source",pin:c.pin},"inspect")
    }
    // Prioritize direct evidence and material claim endpoints before generic
    // inspections/expansion of every encountered identity. Supporting source
    // recording offers remain separate from navigation handles.
    // Preserve an actual material route in each relevant lane even if
    // all remaining actions have to be trimmed. Do not allow many source
    // identities to consume the entire claim-expansion allowance.
    const reserveFirst=(targets:Iterable<LocalReadTarget>,purpose:"inspect"|"expand")=>{
      for(const target of targets){
        const previous=required.length
        add(required,target,purpose)
        if(required.length>previous)break
      }
    }
    reserveFirst(Array.from(directEvidence.values(),p=>({kind:"source" as const,pin:p})),"inspect")
    reserveFirst(Array.from(relatedClaims.values(),claim=>({kind:"claim" as const,claim})),"expand")
    reserveFirst(Array.from(relationSources.values(),p=>({kind:"source" as const,pin:p})),"inspect")
    // A displayed continuity fact must have callable exact endpoints in
    // the same bounded page. Reduce the page instead of dropping the move.
    const requiredContinuityEndpoints=new Map<string,SemanticResolvedPin>()
    for(const c of selected.slice(0,count))for(const s of selectedSlots(c)){
      const fact=read.continuityFor(c.pin,s.slot)
      if(fact){requiredContinuityEndpoints.set(key(fact.old),fact.old);requiredContinuityEndpoints.set(key(fact.next),fact.next)}
    }
    for(const p of requiredContinuityEndpoints.values())add(required,{kind:"source",pin:p},"inspect")
    // A viable newly issued exact CI route is more useful than redundant
    // source fan-out. It remains optional: mandatory page material, comparison
    // membership and required navigation are not removed to make it fit.
    for(const p of sourceMap.values())if(read.completeJobOffer(p)===true){
      add(material,{kind:"source",pin:p},"inspect");break
    }
    for(const p of directEvidence.values())add(material,{kind:"source",pin:p},"inspect")
    for(const claim of relatedClaims.values())add(material,{kind:"claim",claim},"expand")
    for(const p of relationSources.values())add(material,{kind:"source",pin:p},"inspect")
    for(const p of directEvidence.values())add(material,{kind:"source",pin:p},"record-reference")
    for(const claim of relatedClaims.values())add(material,{kind:"claim",claim},"record-reference")
    const first=selected[0],second=count>1?selected[1]:undefined
    if(first&&second&&!pair){
      const left={kind:"source" as const,pin:first.pin},right={kind:"source" as const,pin:second.pin}
      optional.push({intent:{purpose:"compare",left,right,question,limit:page.limit},targets:[{purpose:"compare",target:left},{purpose:"compare",target:right}],
        render:t=>compareAction(left.pin,right.pin,t)})
    }
    for(const p of sourceMap.values())add(optional,{kind:"source",pin:p},"inspect")
    for(const claim of claimMap.values()){add(optional,{kind:"claim",claim},"expand");add(optional,{kind:"claim",claim},"record-reference")}
    for(const p of sourceMap.values()){add(optional,{kind:"source",pin:p},"expand");add(optional,{kind:"source",pin:p},"record-reference")}
    // One slot is reserved for the named fresh discovery (not a token);
    // the internal current-page binding also consumes registry capacity.
    if(required.length>bound-1)continue
    const tail=[...material,...optional]
    const plan=[...required,...tail.slice(0,bound-1-required.length)]
    const comparison=pair?{left:exactSubject(pair[0]),right:exactSubject(pair[1]),left_propositions:membership(pair[0],selected.slice(0,count)),
      right_propositions:membership(pair[1],selected.slice(0,count)),
      limitations:[gaps("historical-applicability-unknown","Scoped retained statements only; no implied equivalence or current applicability.")]}:null
    const cannotReselect=page.subject&&!isLedgerPin(page.subject)&&!reselectLocator
    const reselect=cannotReselect?null:{...baseAction,purpose:"reselect",label:pair?"Ask a fresh question (not a comparison)":"Ask a fresh question",description:"Establish a new authorized selection; no reuse of old grants.",
      input:{operation:"discover",question,temporal:page.temporal,limit:page.limit,
        scope:typeof read.boundary.scope==="string"?{kind:read.boundary.scope}:read.boundary.scope,
        ...(page.subject?{subject:{kind:"known",ref:{kind:"pin",pin:pin(page.subject),...(!isLedgerPin(page.subject)&&reselectLocator?{locator:reselectLocator}:{})}}}:page.description?{subject:{kind:"described",description:page.description}}:{})}}
    const result=(tokens:readonly string[])=>{
      const returnedTargets=plan.flatMap(o=>o.targets),omitted=plan.length<required.length+tail.length
      const view=makeFoundation(read,question,page,props,more,omitted,
        [...plan.flatMap((o,i)=>{const v=o.reference?null:o.render(tokens[i]!);return v?[v]:[]}),...(reselect?[reselect]:[])],
        more?tokens[1]!:null,plan.flatMap((o,i)=>o.reference?[o.render(tokens[i]!)]:[]),tokens[0]!,available,all)
      if(jobInspectionLimited)view.gaps.push(gaps("coverage-limited","Exact CI job inspection is not offered for this bounded selection. Admitted CI metadata remains independently useful; an explicit exact-source request requires fresh authority."))
      if(cannotReselect)view.gaps.push(gaps("coverage-limited","Fresh exact-subject selection requires an independently supplied eligible locator; this subject has not been broadened."))
      view.propositions=view.propositions.map(p=>({...p,expand:returnedTargets.filter(t=>t.purpose==="expand"&&
        canonical(t.target.kind==="source"?pin(t.target.pin):t.target.claim)===canonical(p.id)).map(t=>expansionTarget(t.target))}))
      if(report)return {kind:"report",format,status:"unavailable",basis_status:available?"available":"insufficient",view,
        comparison:available?comparison:null,delivery:null,limitation:{code:"delivery-unavailable",detail:"HTML delivery unavailable; equivalent authorized text foundation."}}
      return available?{kind:"foundation",format,status:"available",view,comparison}:
        {kind:"foundation",format,status:"insufficient",view,comparison:null,limitation:{code:"insufficient-basis",detail:"The permitted selection does not establish an adequate scoped authored decision basis."}}
    }
    const bounds=page.bounds??read.budget.limits
    const fitsBound=(s:string)=>Buffer.byteLength(s,"utf8")<=bounds.maxResponseBytes&&s.split("\n").length<=bounds.maxResponseLines
    // Remove only the lowest-priority optional offer until both formats
    // fit. No optional fan-out can consume the required primary capacity.
    while(plan.length>=required.length){
      read.budget.candidate("significant",props.length,0,0)
      const probe=result(plan.map(()=>placeholder))
      if(fitsBound(envelope(probe,"json"))&&fitsBound(envelope(probe,"markdown")))
        return {intents:plan.map(o=>o.intent),returnedTargets:plan.flatMap(o=>o.targets),
          serialize:(tokens:readonly string[])=>ensure(read,envelope(result(tokens),mode))}
      if(plan.length===required.length)break
      plan.pop()
    }
  }
  return refuse()
}
function originalBasis(read:Read,p:Pin){
  const originals=new Map(read.originals.map(o=>[key(o.pin),o])),basis=new Map<string,SemanticResolvedPin>()
  const visit=(target:SemanticResolvedPin)=>{
    read.budget.candidate("dependencies",0,0,1)
    if(basis.has(key(target)))return
    if(!isLedgerPin(target)){if(!read.material.some(p=>same(p,target)))return refuse();basis.set(key(target),target);return}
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
type FragmentBounds=Readonly<{maxResponseBytes:number;maxResponseLines:number}>
function originalView(read:Read,p:Pin,offset:number,mode:HistoryFormat,expected?:string,standalone=false,
  boundIntent?:Extract<ExactReadIntent,{purpose:"original-next"}>){
  read.budget.check()
  const found=read.originals.find(o=>same(o.pin,p))
  if(!found)return invalidate()
  // This is the independently admitted whole exact ledger representation,
  // not a public metadata projection. Its original digest is never relabelled.
  const {bytes,encoded}=stream(found.record)
  if(sha(bytes)!==p.revision)return invalidate()
  return fragmentView(read,p,p.revision,encoded,offset,mode,expected,standalone,boundIntent)
}
function fragmentView(read:Pick<Read,"budget">,p:SemanticResolvedPin,representationHash:string,encoded:string,offset:number,mode:HistoryFormat,expected?:string,standalone=false,
  boundIntent?:Extract<ExactReadIntent,{purpose:"original-next"}>){
  const hash=sha(encoded)
  if(expected!==undefined&&expected!==hash||offset<0||offset>=encoded.length)return invalidate()
  const split=(n:number)=>n>0&&n<encoded.length&&/[\uD800-\uDBFF]/.test(encoded[n-1]!)&&/[\uDC00-\uDFFF]/.test(encoded[n]!)
  if(split(offset))return invalidate()
  const bounds:FragmentBounds=boundIntent?.response_bounds??{maxResponseBytes:read.budget.limits.maxResponseBytes,maxResponseLines:read.budget.limits.maxResponseLines}
  const source={kind:"source" as const,pin:p}
  const totalBytes=Buffer.byteLength(encoded,"utf8")
  const build=(from:number,to:number)=>{
    const more=to<encoded.length
    const result=(tokens:readonly string[])=>({kind:"original",format,status:"available",
      representation:{pin:pin(p),representation_sha256:representationHash,integrity:{kind:"owner-verified",basis:isLedgerPin(p)?"Exact canonical retained ledger bytes and revision.":"Exact owner-validated identity and selected representation digest."},
        coverage:{kind:"complete-selected-representation",detail:isLedgerPin(p)?"Exact retained ledger original; not complete native history.":"Complete selected owner representation; not proof of tested checkout or named execution."},omissions:[]},
      fragment:{encoding:"canonical-json",offset_unit:"utf16",from,to,total_characters:encoded.length,total_utf8_bytes:totalBytes,
        content_json:encoded.slice(from,to),content_json_sha256:hash,complete:from===0&&!more},
      relations:[],gaps:p.key.kind==="git-document"?[gaps("coverage-limited","Exact committed original independently authorized; optional OKF discovery not qualified or consulted.")]:[],navigation:[...(more?[nextAction(tokens[0]!)]:[]),...(standalone?[expandAction(source,tokens[more?1:0]!)]:[])],
      record_references:standalone?[{label:"Reference exact source",description:"Cite the exact original in ordinary recording.",
        target:{kind:"source",pin:pin(p)},reference:{kind:"returned",target_kind:"source",handle:tokens[more?2:1]!}}]:[]})
    return {more,result}
  }
  const fitsFragment=(from:number,to:number,limits:FragmentBounds)=>{
    const {more,result}=build(from,to),probe=result(Array.from({length:(more?1:0)+(standalone?2:0)},()=>placeholder))
    return (["json","markdown"] as const).every(f=>{
      const content=envelope(probe,f)
      return Buffer.byteLength(content,"utf8")<=limits.maxResponseBytes&&content.split("\n").length<=limits.maxResponseLines
    })
  }
  const choose=(from:number)=>{
    let to=Math.min(encoded.length,from+8192)
    while(to>from){
      read.budget.check()
      if(split(to))to--
      if(to>from&&fitsFragment(from,to,bounds))return to
      to=from+Math.floor((to-from)/2)
    }
    return refuse()
  }
  // Every newly issued continuation binds the actual next interval, not a
  // new request's maximum. Larger capacity cannot grow it; a lower cap
  // that cannot carry it safely withholds it, without advancing the stream.
  const to=boundIntent?offset+boundIntent.fragment_bound:choose(offset)
  if(to>encoded.length||split(to)||!fitsFragment(offset,to,bounds)||!fitsFragment(offset,to,read.budget.limits))return invalidate()
  const {more,result}=build(offset,to)
  const intents:ExactReadIntent[]=[...(more?[{purpose:"original-next" as const,offset:to,fragment_bound:choose(to)-to,response_bounds:bounds}]:[]),
    ...(standalone?[{purpose:"expand" as const,target:source,direction:"both" as const,role:null,question:"What retained work relates to this exact source?",limit:8},
      {purpose:"record-reference" as const,target:source}]:[])]
  return {from:offset,to,stream_sha256:hash,more,intents,serialize:(tokens:readonly string[])=>ensure(read,envelope(result(tokens),mode))}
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
      verifyRecipient(registry,invocation,authority)
      const budget=new SemanticReadBudget(signal,authority.limits)
      let page=request.page
      const externalSubjects:GitHubResolvedPin[]=[]
      const resolve=async(ref:HistoryKnownSubject):Promise<SemanticResolvedPin>=>{
        if(!("externalRef" in ref))return ref
        const github=semanticGitHubAccess(authority,budget)??refuse()
        const stage=await github.identity(ref.externalRef)
        if(stage.coverage!=="exact"||!stage.pin||(!stage.subject&&stage.pin.key.kind!=="git-document"))return refuse()
        externalSubjects.push(stage.pin)
        return stage.pin
      }
      if(request.knownSubject)page={...page,subject:await resolve(request.knownSubject)}
      if(request.knownPair){
        const left=await resolve(request.knownPair[0]),right=await resolve(request.knownPair[1])
        if(canonical(left.key)===canonical(right.key))throw new InvalidHistoryInput()
        page={...page,pair:[left,right]}
      }
      const roots:readonly SemanticResolvedPin[]=page.pair??(page.subject?[page.subject]:[])
      return await executeLocalReadSelection(store,registry,invocation,authority,signal,request.scope,request.question,bound,async read=>{
        const all=ordered(read,request.question,page)
        await includeSelectedCI(read,all,page.limit,page)
        const locator=await read.qualifyReselect(page.subject)
        return {ordered:orderedMembers(all),...pageView(read,all,0,request.question,page,mode,undefined,false,locator)}
      },{budget,projection:true,page,externalSubjects,exactRoots:roots.filter(isLedgerPin)})
    }
    const externalView=async(ref:unknown,representation:string,expectedRevision?:string,expectedHash?:string,
      prior?:ExactReadOrigin,next?:Extract<ExactReadIntent,{purpose:"original-next"}>,current=()=>true)=>{
      verifyRecipient(registry,invocation,authority)
      const budget=new SemanticReadBudget(signal,authority.limits),github=semanticGitHubAccess(authority,budget)??refuse()
      const reservation=registry.reserve(invocation,3)
      try{
        const exact=await github.original(ref,representation,expectedRevision,expectedHash)
        if(!current())return invalidate()
        budget.reserveFinal(exact.resources,3)
        const encoded=canonical({encoding:"owner-fields",value:exact.value},new ProcessingBudget(PROCESSING_LIMITS.valueChars))
        const v=fragmentView({budget},exact.pin,exact.representation_sha256,encoded,next?.offset??0,mode,prior?.stream_sha256,true,next)
        const origin:ExactReadOrigin={source:exact.pin,material:[exact.pin],representation_sha256:exact.representation_sha256,stream_sha256:v.stream_sha256,from:v.from,to:v.to}
        const staged=registry.stageExactSelection(reservation,origin,v.intents),content=ensure({budget},v.serialize(staged.tokens))
        await authority.assertRoute();await github.assertCurrent(exact.pin)
        const verify=()=>{
          verifyRecipient(registry,invocation,authority)
          const limits=authority.limits
          if(!current()||!limits||[limits.maxResources,limits.maxResourceBytes,limits.maxResponseBytes,limits.maxResponseLines].some(n=>!Number.isSafeInteger(n)||n<1)||
            limits.maxResources<exact.resources.length||limits.maxResourceBytes<Buffer.byteLength(JSON.stringify(exact.resources),"utf8")||
            limits.maxResponseBytes<Buffer.byteLength(content,"utf8")||limits.maxResponseLines<content.split("\n").length)invalidate()
        }
        verify()
        const req=(digest:string)=>semanticNativeReadRequest(authority.invocation,exact.resources,digest)
        await budget.final(exact.resources,content,staged.tokens.length,d=>authority.assertAudience(req(d)),d=>authority.assertNative(req(d)),verify)
        signal.throwIfAborted();staged.publish();return content
      }finally{registry.release(reservation)}
    }
    if("externalRef" in request)return await externalView(request.externalRef,request.representation,request.expectedRevision,request.expectedHash)
    if("pin" in request){
      return await executeExactReadSelection(store,registry,invocation,authority,signal,request.pin,3,read=>originalView(read,request.pin,0,mode,undefined,true))
    }
     let binding:ReturnType<SemanticAcknowledgements["historyBinding"]>
    try{binding=registry.historyBinding(invocation,request.handle,request.operation)}catch(e){if(e instanceof SemanticReaderUnavailable)return invalidate();throw e}
    if(binding.kind==="local-read"){
      const purpose=binding.purpose as LocalReadIntent["purpose"]
      // Exact fragments issue at most a continuation, expansion and recording
      // reference. Reserve for that output, not a full foundation page.
      const offers=purpose==="inspect"||purpose==="original-next"?3:bound
      const resumed=await resumeLocalReadSelection(store,registry,invocation,authority,signal,request.handle,purpose,undefined,offers,{projection:true})
      let reservation:ReturnType<SemanticAcknowledgements["reserve"]>|undefined
      try{
        const {read,intent,selection}=resumed
        reservation=registry.reserve(invocation,offers)
        if(intent.purpose==="inspect"||intent.purpose==="original-next"){
          if(!isLedgerPin(intent.target)){
            if(intent.purpose!=="inspect")return invalidate()
            const exact=await read.includeOriginal(intent.target)
            const encoded=canonical({encoding:"owner-fields",value:exact.value},new ProcessingBudget(PROCESSING_LIMITS.valueChars))
            const v=fragmentView(read,intent.target,exact.representation_sha256,encoded,0,mode,undefined,true)
            const origin:ExactReadOrigin={source:intent.target,material:[intent.target],representation_sha256:exact.representation_sha256,stream_sha256:v.stream_sha256,from:v.from,to:v.to}
            const staged=registry.stageExactSelection(reservation,origin,v.intents),content=ensure(read,v.serialize(staged.tokens))
            await read.release(content,staged.tokens.length);signal.throwIfAborted();staged.publish();return content
          }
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
          const target=intent.target.kind==="source"?intent.target.pin:claimPin(intent.target.claim,selection.storeID)
          need={limit:intent.limit,temporal:need.temporal,bounds:need.bounds,subject:target}
          all=ordered(read,question,need,intent.target)
        }else if(intent.purpose==="compare"){
          const targetPin=(t:LocalReadTarget)=>{const p=t.kind==="source"?t.pin:claimPin(t.claim,selection.storeID);return isLedgerPin(p)?p:invalidate()}
          question=intent.question;need={limit:intent.limit,temporal:need.temporal,bounds:need.bounds,pair:[targetPin(intent.left),targetPin(intent.right)]}
          all=ordered(read,question,need)
        }else return invalidate()
        const asOf=intent.purpose==="expand"||intent.purpose==="compare"?new Date().toISOString():selection.asOf
        const mayOfferNew=intent.purpose==="expand"||intent.purpose==="compare"
        const locator=mayOfferNew||selection.publicReselectPins?.some(p=>need.subject&&same(p,need.subject))?await read.qualifyReselect(need.subject):undefined
        const view=pageView({...read,boundary:{...read.boundary,asOf}},all,offset,question,need,mode,count,request.operation==="open-report",locator)
        const nextSelection:LocalReadSelection={...selection,...read.selectionBasis,asOf,question,page:need,ordered:orderedMembers(all),returnedTargets:view.returnedTargets}
        const staged=view.intents.length?registry.stageLocalSelection(reservation,nextSelection,view.intents,read.originals,read.externalPins):undefined
        const tokens=staged?.tokens??[],content=ensure(read,view.serialize(tokens))
        await read.release(content,tokens.length);signal.throwIfAborted();staged?.publish();return content
      }finally{registry.release(reservation);resumed.releaseBinding()}
    }
    if(binding.kind==="exact-read"&&(request.operation==="expand"||request.operation==="continue")){
      const borrowed=registry.borrowExactOrigin(invocation,request.handle,request.operation==="expand"?"expand":"original-next")
      try{
        const {origin,intent}=borrowed.binding
        if(!isLedgerPin(origin.source)){
          if(intent.purpose==="original-next")return await externalView(origin.source,origin.source.representation,origin.source.revision,origin.representation_sha256,origin,intent,borrowed.current)
          if(intent.purpose!=="expand")return invalidate()
          const seed:LocalReadTarget={kind:"source",pin:origin.source},question=intent.question
          const page:HistoryNeed={limit:intent.limit,temporal:"current",subject:origin.source}
          return await executeLocalReadSelection(store,registry,invocation,authority,signal,"current-location",question,bound,async read=>{
            if(!borrowed.current())return invalidate()
            const all=ordered(read,question,page,seed)
            const locator=await read.qualifyReselect(page.subject)
            return {ordered:orderedMembers(all),...pageView(read,all,0,question,page,mode,undefined,false,locator)}
          },{projection:true,page,externalOrigins:[{pin:origin.source,representation_sha256:origin.representation_sha256}],externalCurrent:borrowed.current})
        }
      }finally{borrowed.release()}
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
        const selected=seed.kind==="source"?seed.pin:claimPin(seed.claim,store.reviews.storeID)
        if(!isLedgerPin(selected))return invalidate()
        const page:HistoryNeed={limit:8,temporal:"current",subject:selected}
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
        const {read,origin}=resumed;if(!isLedgerPin(origin.source))return invalidate()
        const v=originalView(read,origin.source,resumed.intent.offset,mode,origin.stream_sha256,true,resumed.intent)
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
