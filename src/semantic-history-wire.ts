import { createHash } from "node:crypto"
import { canonical } from "./model.js"
import { matchesSemanticGrammar as matches, type Grammar } from "./semantic-meaning.js"
import { SemanticReaderUnavailable } from "./semantic-reader.js"

const obj=(properties:Record<string,Grammar>,required=Object.keys(properties)):Grammar=>({type:"object",properties,required,additionalProperties:false})
const text=(maxLength=131072):Grammar=>({type:"string",minLength:1,maxLength})
const empty=(maxLength=131072):Grammar=>({type:"string",minLength:0,maxLength})
const lit=(value:string):Grammar=>({const:value})
const choice=(...values:string[]):Grammar=>({type:"string",enum:values})
const union=(...oneOf:Grammar[]):Grammar=>({oneOf})
const nullable=(s:Grammar)=>union(s,{type:"null"})
const arr=(items:Grammar,maxItems=100):Grammar=>({type:"array",items,maxItems})
const int=(minimum=0,maximum=Number.MAX_SAFE_INTEGER):Grammar=>({type:"integer",minimum,maximum})
const uid:Grammar={...text(120),pattern:"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$"}
const hash:Grammar={...text(64),pattern:"^[a-f0-9]{64}$"}
const token:Grammar={...text(36),pattern:"^sk1_[A-Za-z0-9_-]{32}$"}
const oid:Grammar={...text(64),pattern:"^(?:[a-f0-9]{40}|[a-f0-9]{64})$"}
const positive=int(1)
const ledger=obj({kind:lit("ledger"),store_id:uid,session_id:uid,record_id:uid})
const ledgerPin=obj({key:ledger,revision:hash,representation:lit("ledger-original")})
const claim=obj({record:ledger,revision:hash,slot:int(0,50)})

const repo=obj({host:lit("github.com"),repository_id:positive})
const githubKey=union(obj({kind:lit("git-commit"),repo,commit:oid}),obj({kind:lit("git-document"),repo,root:empty(1000),commit:oid,path:text(1000),blob:oid}),
  obj({kind:lit("ci-attempt"),repo,run:positive,attempt:positive}),obj({kind:lit("ci-job"),repo,run:positive,attempt:positive,job:positive}),
  obj({kind:lit("ci-artifact"),repo,run:positive,artifact:positive}))
const pin=union(ledgerPin,obj({key:githubKey,revision:text(160),representation:choice("owner-fields","owner-original","git-blob")}))
const identity=union(pin,claim)
const nativeScope=union(obj({kind:lit("owner"),namespace:text()}),obj({kind:lit("local-context"),project_id:text(),workspace_id:nullable(text()),actual_session_id:uid}))
const nativeFields={reference_store_id:uid,scope:nativeScope,session_id:uid,message_id:uid}
const localKey=union(ledger,obj({kind:lit("review"),store_id:uid,requester_session_id:uid,request_id:uid}),
  obj({kind:lit("review-relation"),store_id:uid,requester_session_id:uid,request_id:uid,sequence:positive}),
  obj({kind:lit("objective"),store_id:uid,objective_id:uid}),obj({kind:lit("objective-link"),store_id:uid,objective_id:uid,sequence:positive}),
  obj({kind:lit("native-user"),...nativeFields,part_id:{type:"null"}}),obj({kind:lit("native-tool"),...nativeFields,part_id:uid}))
export const representationKindSchema=choice("ledger-original","owner-original","git-blob","owner-fields","native-normalized-part","native-user-text","excerpt","redacted","formatted-history","summary","digest-only")
const localKnown=obj({kind:lit("record"),store_id:uid,session_id:uid,record_id:uid,revision:hash})
const publicKnownPin=obj({key:localKey,revision:text(),representation:representationKindSchema})
export const historyKnownRefSchema=union(localKnown,obj({kind:lit("pin"),pin:publicKnownPin}),
  obj({kind:lit("pin"),pin:obj({key:githubKey,revision:text(),representation:representationKindSchema}),locator:text(1000)}),
  obj({kind:lit("github"),locator:text(1000),corpus_root:empty(1000)},["kind","locator"]),
  obj({kind:lit("document"),locator:text(1000),root:empty(1000)}))
const session=obj({kind:lit("session"),session_id:uid})
export const historyScopeSchema=union(obj({kind:lit("current-location")}),obj({kind:lit("current-session")}),
  {...obj({kind:lit("domains"),domains:arr(union(session,obj({kind:lit("repository"),locator:text(1000)}),
    obj({kind:lit("document-corpus"),locator:text(1000),root:empty(1000)})),8)})})
const described=obj({kind:lit("described"),description:text(2000)})
const known=obj({kind:lit("known"),ref:historyKnownRefSchema})
const ref=union(obj({state:lit("established"),pin,basis:arr(pin)}),obj({state:lit("qualified"),locator:text(),reason:lit("unqualified")}))
const work=obj({action_id:uid,node_id:uid,action_revision:positive,plan_revision:positive,hash})
const subject=union(obj({kind:lit("source"),ref}),described,obj({kind:lit("work"),ref:work}))
const actor=obj({session_id:uid,agent:text(16000)})
const role=choice("subject","citation","support","challenge","method","conditions","verification-result","authority-basis","applicability-basis","continuity-basis","tested-checkout","workflow-head")
const evidence=obj({ref,role,stage:choice("requested","selected","supplied","retrieved","cited","inspection-claimed","verification-reported"),
  strength:lit("reported"),actor,scope:text(),basis:arr(pin)})
const commitKey=obj({kind:lit("git-commit"),repo,commit:oid})
const documentKey=obj({kind:lit("git-document"),repo,root:empty(1000),commit:oid,path:text(1000),blob:oid})
const documentEndpoint=obj({kind:lit("document-subject"),key:documentKey})
const endpoint=union(obj({kind:lit("claim"),claim}),obj({kind:lit("source"),pin}),obj({kind:lit("commit-subject"),key:commitKey}),documentEndpoint)
const authoredRelation=obj({meaning:lit("authored"),kind:choice("supports","challenges","contradicts","addresses","assesses","contests","supersedes","cites","aligns-with","governing-basis"),
  from:endpoint,to:endpoint,provenance:identity,scope:text(),basis:arr(evidence),qualification:text()})
const factRelation=obj({meaning:lit("fact"),kind:choice("references-commit","workflow-head"),from:endpoint,to:obj({kind:lit("commit-subject"),key:commitKey}),role:choice("subject","citation","workflow-head"),provenance:arr(pin),scope:text(),basis:text()})
const documentFact=obj({meaning:lit("fact"),kind:lit("references-document"),from:endpoint,to:documentEndpoint,role:choice("subject","citation"),provenance:arr(pin),scope:text(),basis:text()})
const continuityFact=obj({meaning:lit("fact"),kind:lit("document-continuity"),from:documentEndpoint,to:documentEndpoint,
  role:lit("continuity-basis"),provenance:arr(pin),scope:text(),basis:text()})
const relation=union(authoredRelation,factRelation,documentFact,continuityFact)
const scope=obj({subjects:arr(subject),conditions:nullable(text()),proposition:nullable(text())})
const check=obj({proposition:text(),subject,method:nullable(text()),conditions:nullable(text()),criteria:nullable(text()),
  result:choice("pass","fail","inconclusive","observed","unknown"),coverage:nullable(text()),basis:arr(evidence),strength:lit("reported")})
const authority=obj({standing:choice("request","proposal","advice","accepted","governing","unknown","contested"),scope:nullable(text()),basis:arr(evidence),qualification:lit("attributed")})
const applies=obj({subject,conditions:nullable(text()),standing:choice("applies","does-not-apply","unknown","contested"),basis:arr(evidence),qualification:lit("attributed")})
const gap=obj({kind:choice("judgment-not-established","original-unavailable","possible-relation","permitted-detail-unselected","insufficient-basis","coverage-limited","historical-applicability-unknown"),detail:text()})
const coverage=obj({state:lit("partial"),scope:text(),limitation:text()})
const position=obj({stance:choice("supported-within-scope","challenged","contradicted","scoped-supersession","unresolved"),basis:identity,scope:text(),qualification:text()})
const expansion=union(obj({kind:lit("proposition"),id:identity}),obj({kind:lit("relations"),endpoint}),obj({kind:lit("source"),pin}))
const proposition=obj({id:identity,text:text(),attribution:nullable(actor),meaning:choice("authored","owner-fact","qualified-candidate"),
  subject_scope:scope,limitations:arr(text()),evidence:arr(evidence,200),relations:arr(relation),checks:arr(check),authority:nullable(authority),
  applicability:arr(applies),positions:arr(position,2000),open_questions:arr(text()),next_discriminating_check:nullable(text()),gaps:arr(gap),expand:arr(expansion,20)})
const action={label:text(),description:text(),tool:lit("loom.history")}
const handleInput=(op:string)=>obj({operation:lit(op),handle:token})
const discover=obj({operation:lit("discover"),question:text(8000),subject:union(known,described),temporal:choice("current","historical"),scope:historyScopeSchema,
  limit:int(1,20)},["operation","question","temporal","scope","limit"])
const navigation=arr(union(obj({...action,purpose:lit("inspect"),target:pin,input:handleInput("inspect")}),
  obj({...action,purpose:lit("expand"),target:expansion,direction:choice("incoming","outgoing","both"),role:nullable(role),input:handleInput("expand")}),
  obj({...action,purpose:lit("compare"),left:subject,right:subject,input:handleInput("compare")}),
  obj({...action,purpose:lit("continue"),input:handleInput("continue")}),obj({...action,purpose:lit("reselect"),input:discover})),20)
const offer=arr(union(obj({label:text(),description:text(),target:obj({kind:lit("source"),pin}),reference:obj({kind:lit("returned"),target_kind:lit("source"),handle:token})}),
  obj({label:text(),description:text(),target:obj({kind:lit("claim"),claim}),reference:obj({kind:lit("returned"),target_kind:lit("claim"),handle:token})})),20)
const view=obj({format:lit("loom-decision-foundation/v1"),question:text(8000),subject:nullable(subject),historical_or_current:choice("current","historical"),
  intent:nullable(obj({text:text(),basis:identity,qualification:text()})),propositions:arr(proposition,1020),gaps:arr(gap),coverage:arr(coverage),
  scope_label:text(),as_of:text(64),selection:nullable(token),next:nullable(token),navigation,record_references:offer})
const comparison=obj({left:subject,right:subject,left_propositions:arr(identity,1020),right_propositions:arr(identity,1020),limitations:arr(gap)})
const limitation=obj({code:choice("insufficient-basis","scope-unavailable","selection-invalid","invalid-input-or-reference","bounded-scope","source-unavailable","representation-unavailable","changed-original","delivery-unavailable"),detail:text()})
const history={format:lit("loom-semantic-history/v1")}
const fragment=obj({encoding:lit("canonical-json"),offset_unit:lit("utf16"),from:int(),to:positive,total_characters:positive,
  total_utf8_bytes:positive,content_json:empty(8192),content_json_sha256:hash,complete:{type:"boolean"}})
const original=obj({...history,kind:lit("original"),status:lit("available"),
  representation:obj({pin,representation_sha256:hash,integrity:obj({kind:lit("owner-verified"),basis:text()}),
    coverage:obj({kind:lit("complete-selected-representation"),detail:text()}),omissions:arr(text())}),
  fragment,relations:arr(relation),gaps:arr(gap),navigation,record_references:offer})
const resultSchema=union(obj({...history,kind:lit("foundation"),status:lit("available"),view,comparison:nullable(comparison)}),
  obj({...history,kind:lit("foundation"),status:lit("insufficient"),view:nullable(view),comparison:{type:"null"},limitation}),
  original,obj({...history,kind:lit("failure"),status:choice("invalid","invalidated","unavailable"),limitation}),
  obj({...history,kind:lit("report"),status:lit("unavailable"),basis_status:choice("available","insufficient"),view,comparison:nullable(comparison),delivery:{type:"null"},limitation}))
const ackSchema=obj({format:lit("loom-semantic-record/v1"),record:pin,claims:arr(obj({id:claim,qualification:lit("authored"),scope}),51),navigation,record_references:offer})
const mapping=(v:unknown)=>v as Record<string,unknown>
const fail=():never=>{throw new SemanticReaderUnavailable()}
const sha=(s:string)=>createHash("sha256").update(s,"utf8").digest("hex")
export const SEMANTIC_APPENDIX="\n\n## Complete machine-readable result\n\n    "
function decode(text:string,schema:Grammar,markdown:boolean){
  if(typeof text!=="string"||Buffer.byteLength(text,"utf8")>32768||text.split("\n").length>1000)return fail()
  const json=markdown?text.slice(text.lastIndexOf(SEMANTIC_APPENDIX)+SEMANTIC_APPENDIX.length):text
  if(markdown&&!text.includes(SEMANTIC_APPENDIX))return fail()
  let parsed:unknown
  try{parsed=JSON.parse(json)}catch{return fail()}
  // Our wire contract is one complete compact JSON text. This also rejects
  // duplicate keys, trailing bytes and truncated host results.
  if(JSON.stringify(parsed)!==json||!matches(parsed,obj({result:schema})))return fail()
  return mapping(mapping(parsed).result)
}
function navigationIntegrity(value:Record<string,unknown>){
  const nav=value.navigation as Record<string,unknown>[],refs=value.record_references as Record<string,unknown>[]
  if(nav.length+refs.length>20)return fail()
  const tokens=[...nav.filter(n=>n.purpose!=="reselect").map(n=>mapping(n.input).handle),...refs.map(r=>mapping(r.reference).handle)]
  if(new Set(tokens).size!==tokens.length)return fail()
  return nav
}
/** Local ARS-018 wire subset. Explicitly allow only projected fields; exact
 * original bytes remain opaque canonical fragments, not projected metadata.
 * Later owner integrations extend key/representation variants, not this gate. */
export function decodeSemanticHistoryEnvelope(text:string,markdown=false){
  const result=decode(text,resultSchema,markdown)
  if(result.kind==="original"){
    const nav=navigationIntegrity(result),f=mapping(result.fragment),r=mapping(result.representation)
    const from=f.from as number,to=f.to as number,total=f.total_characters as number,content=f.content_json as string
    if(to-from!==content.length||content.length<1||to>total||f.complete!==(from===0&&to===total)||
      (mapping(r.pin).representation==="ledger-original"&&r.representation_sha256!==mapping(r.pin).revision)||nav.filter(n=>n.purpose==="continue").length!==(to<total?1:0))return fail()
    if(f.complete){
      let decoded:unknown;try{decoded=JSON.parse(content)}catch{return fail()}
      if(!decoded||typeof decoded!=="object"||Array.isArray(decoded)||Object.keys(decoded).length!==2||!Object.hasOwn(decoded,"value"))return fail()
      const mappingValue=mapping(decoded),local=mapping(r.pin).representation==="ledger-original"
      if(local?!matches(decoded,obj({encoding:lit("utf8"),value:empty()})):
        mappingValue.encoding!=="owner-fields"||!mappingValue.value||typeof mappingValue.value!=="object"||Array.isArray(mappingValue.value))return fail()
      if(canonical(decoded)!==content||sha(content)!==f.content_json_sha256||Buffer.byteLength(content,"utf8")!==f.total_utf8_bytes||
        (local?sha(mappingValue.value as string):sha(canonical(mappingValue.value)))!==r.representation_sha256)return fail()
    }
  }else if((result.kind==="foundation"||result.kind==="report")&&result.view!==null){
    const v=mapping(result.view),nav=navigationIntegrity(v),next=nav.filter(n=>n.purpose==="continue")
    if(next.length!==(v.next===null?0:1)||next.length&&mapping(next[0]!.input).handle!==v.next)return fail()
    if(result.comparison!==null){
      const cmp=mapping(result.comparison),ids=new Set((v.propositions as Record<string,unknown>[]).map(p=>canonical(p.id)))
      if([...(cmp.left_propositions as unknown[]),...(cmp.right_propositions as unknown[])].some(i=>!ids.has(canonical(i))))return fail()
    }
  }
  return result
}
export function decodeSemanticAcknowledgement(text:string){
  const result=decode(text,ackSchema,false)
  navigationIntegrity(result)
  const source=mapping(result.record),claims=result.claims as Record<string,unknown>[]
  if(!claims.length||claims.some((c,i)=>{const id=mapping(c.id);return id.slot!==i||id.revision!==source.revision||canonical(id.record)!==canonical(source.key)}))return fail()
  return result
}
