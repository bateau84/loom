import { canonical, PROCESSING_LIMITS, ProcessingBudget, type Actor } from "./model.js"
import { SemanticReaderUnavailable, localPin, semanticPin, isLedgerPin, type SemanticResolvedPin, type LocalResolvedLedgerPin } from "./semantic-reader.js"

/** Closed author and retained grammars for the local ledger owner. Neither
 * grammar provides authority. The reader uses the retained grammar on a
 * redacted structural descriptor BEFORE admitting any original bytes. */
export type Grammar = {
  type?: "object"|"array"|"string"|"integer"|"null"|"boolean"; properties?:Record<string,Grammar>;
  required?:string[]; additionalProperties?:false; items?:Grammar; maxItems?:number;
  minLength?:number;maxLength?:number;pattern?:string;minimum?:number;maximum?:number;
  const?:string|number;enum?:readonly string[];oneOf?:Grammar[];
}
const object=(properties:Record<string,Grammar>,required=Object.keys(properties)):Grammar=>({
  type:"object",properties,required,additionalProperties:false
})
const array=(items:Grammar,maxItems=100):Grammar=>({type:"array",items,maxItems})
const string=(maxLength:number=PROCESSING_LIMITS.recordChars):Grammar=>({type:"string",minLength:1,maxLength})
const literal=(value:string|number):Grammar=>({const:value})
const choices=(...values:string[]):Grammar=>({type:"string",enum:values})
const union=(...oneOf:Grammar[]):Grammar=>({oneOf})
const nullable=(item:Grammar):Grammar=>union(item,{type:"null"})
const integer=(minimum=0,maximum=Number.MAX_SAFE_INTEGER):Grammar=>({type:"integer",minimum,maximum})
const identifier:Grammar={...string(120),pattern:"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$"}
const revision:Grammar={...string(64),pattern:"^[a-f0-9]{64}$"}
const slot=integer(0,50)
const key=object({kind:literal("ledger"),store_id:identifier,session_id:identifier,record_id:identifier})
const publicPin=object({key,revision,representation:literal("ledger-original")})
const ledgerResolvedPin=object({...publicPin.properties!,resolution:object({kind:literal("owner-key")})})
const gitOID:Grammar={...string(64),pattern:"^(?:[a-f0-9]{40}|[a-f0-9]{64})$"}
const githubRepo=object({host:literal("github.com"),repository_id:integer(1)})
const githubLocator:Grammar={...string(1000),pattern:"^https://github[.]com/"}
const githubRevision:Grammar={...string(160),pattern:"^(?:commit:[a-f0-9]{40}(?:[a-f0-9]{24})?(?::blob:[a-f0-9]{40}(?:[a-f0-9]{24})?)?|run:[1-9][0-9]*:attempt:[1-9][0-9]*(?::job:[1-9][0-9]*)?)$"}
const corpusRoot:Grammar={type:"string",minLength:0,maxLength:1000,pattern:"^.*$"}
const documentPath:Grammar={...string(1000),pattern:"^.+$"}
const githubPublicPin=union(
  object({key:object({kind:literal("git-commit"),repo:githubRepo,commit:gitOID}),revision:githubRevision,representation:literal("owner-fields")}),
  object({key:object({kind:literal("git-document"),repo:githubRepo,root:corpusRoot,commit:gitOID,path:documentPath,blob:gitOID}),revision:githubRevision,representation:literal("git-blob")}),
  object({key:object({kind:literal("ci-attempt"),repo:githubRepo,run:integer(1),attempt:integer(1)}),revision:githubRevision,representation:literal("owner-fields")}),
  object({key:object({kind:literal("ci-job"),repo:githubRepo,run:integer(1),attempt:integer(1),job:integer(1)}),revision:githubRevision,representation:literal("owner-original")}))
const githubResolvedPin=union(...githubPublicPin.oneOf!.map(pin=>object({...pin.properties!,resolution:object({kind:literal("github"),locator:githubLocator})})))
const resolvedPin=union(ledgerResolvedPin,githubResolvedPin)
const githubKnown=union(object({kind:literal("github"),locator:githubLocator,corpus_root:corpusRoot},["kind","locator"]),
  object({kind:literal("document"),locator:githubLocator,root:corpusRoot}),object({kind:literal("pin"),pin:githubPublicPin,locator:githubLocator}))
const claim=object({record:key,revision,slot})
const roles=choices("subject","citation","support","challenge","method","conditions","verification-result","authority-basis","applicability-basis","continuity-basis","tested-checkout","workflow-head")
const stages=choices("requested","selected","supplied","retrieved","cited","inspection-claimed","verification-reported")
const relations=choices("supports","challenges","contradicts","addresses","assesses","contests","supersedes","cites","aligns-with","governing-basis")
const results=choices("pass","fail","inconclusive","observed","unknown")
const standings=choices("request","proposal","advice","accepted","governing","unknown","contested")
const applicability=choices("applies","does-not-apply","unknown","contested")
const token:Grammar={...string(36),pattern:"^sk1_[A-Za-z0-9_-]{32}$"}
const returnedClaim=object({kind:literal("returned"),target_kind:literal("claim"),handle:token})
const returnedSource=object({kind:literal("returned"),target_kind:literal("source"),handle:token})
const authorKnown=union(object({kind:literal("record"),store_id:identifier,session_id:identifier,record_id:identifier,revision}),
  object({kind:literal("pin"),pin:publicPin}),githubKnown)
export const localKnownRefSchema=authorKnown
export function parseLocalKnownRef(value:unknown,storeID:string){
  if(!matches(value,authorKnown))return refuse()
  const pin=knownPin(value,storeID);if(!isLedgerPin(pin))return refuse();return pin
}
const authorRef=union(object({kind:literal("known"),ref:authorKnown}),object({kind:literal("locator"),locator:string()}),returnedSource)
const work=object({action_id:identifier,node_id:identifier,action_revision:integer(1),plan_revision:integer(1),hash:revision})
const authorSubject=union(object({kind:literal("source"),ref:authorRef}),object({kind:literal("described"),description:string(2000)}),
  object({kind:literal("work"),ref:work}))
const authorEvidence=object({ref:authorRef,role:roles,scope:string(),stage:stages},["ref","role"])
const local=object({kind:literal("local-claim"),slot})
const authorDependency=union(object({kind:literal("source"),ref:authorRef}),object({kind:literal("claim"),claim}),local,returnedClaim)
const authorTarget=authorDependency
const authorRelation=object({kind:relations,target:authorTarget,scope:string(),basis:array(authorEvidence),
  dependencies:array(authorDependency),qualification:string()},["kind","target","scope"])
const authorCheck=object({proposition:string(),subject:authorSubject,method:string(),conditions:string(),criteria:string(),
  result:results,coverage:string(),basis:array(authorEvidence)},["proposition","subject","result"])
const authorAuthority=object({standing:standings,scope:string(),basis:array(authorEvidence)},["standing"])
const authorApplicability=object({subject:authorSubject,conditions:string(),standing:applicability,basis:array(authorEvidence)},["subject","standing"])
const fields={subjects:array(authorSubject),conditions:string(),proposition:string(),evidence:array(authorEvidence),
  relations:array(authorRelation),limitations:array(string()),open_questions:array(string()),next_discriminating_check:string(),
  checks:array(authorCheck),authority:authorAuthority,applicability:array(authorApplicability),dependencies:array(authorDependency)}
export const localSemanticInputSchema=object({...fields,version:literal(1),additional:array(object({...fields,statement:string()},["statement"]),50)},["version"])

// Retained form is deliberately not the author-input form. Only the owner
// creates exact pins, attestation of identity, reported strength and actor.
const ref=union(object({state:literal("established"),pin:resolvedPin,basis:array(resolvedPin)}),
  object({state:literal("qualified"),locator:string(),reason:literal("unqualified")}))
const subject=union(object({kind:literal("source"),ref}),object({kind:literal("described"),description:string(2000)}),
  object({kind:literal("work"),ref:work}))
const evidence=object({ref,role:roles,stage:stages,strength:literal("reported"),
  actor:object({session_id:identifier,agent:string(16000)}),scope:string(),basis:array(resolvedPin,0)})
const dependency=union(object({kind:literal("source"),pin:resolvedPin}),object({kind:literal("claim"),claim}),local)
const dependencies=object({required:array(dependency),qualification:literal("identified")})
const target=union(object({kind:literal("source"),ref}),object({kind:literal("prior-claim"),claim}),local)
const relation=object({kind:relations,target,scope:string(),basis:array(evidence),dependencies,qualification:string()})
const scope=object({subjects:array(subject),conditions:nullable(string()),proposition:nullable(string())})
const check=object({proposition:string(),subject,method:nullable(string()),conditions:nullable(string()),
  criteria:nullable(string()),result:results,coverage:nullable(string()),basis:array(evidence),strength:literal("reported")})
const authority=object({standing:standings,scope:nullable(string()),basis:array(evidence),qualification:literal("attributed")})
const applies=object({subject,conditions:nullable(string()),standing:applicability,basis:array(evidence),qualification:literal("attributed")})
const meaning=object({scope,evidence:array(evidence),relations:array(relation),limitations:array(string()),
  open_questions:array(string()),next_discriminating_check:nullable(string()),checks:array(check),authority:nullable(authority),
  applicability:array(applies),dependencies})
const retained=object({version:literal(1),statement:meaning,additional:array(object({statement:string(),meaning}),50)})

const refuse=():never=>{throw new SemanticReaderUnavailable()}
function mapping(v:unknown):v is Record<string,unknown>{
  if(!v||typeof v!=="object"||Array.isArray(v)||![null,Object.prototype].includes(Object.getPrototypeOf(v)))return false
  return Reflect.ownKeys(v).every(k=>{
    const d=Object.getOwnPropertyDescriptor(v,k)
    return typeof k==="string"&&!!d&&d.enumerable&&"value" in d&&d.value!==undefined
  })
}
export function matchesSemanticGrammar(v:unknown,s:Grammar):boolean{return matches(v,s)}
function matches(v:unknown,s:Grammar):boolean{
  if(s.oneOf)return s.oneOf.filter(a=>matches(v,a)).length===1
  if(s.const!==undefined)return v===s.const
  switch(s.type){
    case "null":return v===null
    case "boolean":return typeof v==="boolean"
    case "string":return typeof v==="string"&&(s.minLength===0||!!v.trim())&&v.length>=(s.minLength??1)&&v.length<=(s.maxLength??PROCESSING_LIMITS.recordChars)
      &&(!s.enum||s.enum.includes(v))&&(!s.pattern||new RegExp(s.pattern).test(v))
    case "integer":return typeof v==="number"&&Number.isSafeInteger(v)&&v>=(s.minimum??0)&&v<=(s.maximum??Number.MAX_SAFE_INTEGER)
    case "array":return Array.isArray(v)&&v.length<=(s.maxItems??100)&&Reflect.ownKeys(v).length===v.length+1&&
      Array.from({length:v.length},(_,i)=>Object.getOwnPropertyDescriptor(v,String(i))).every(d=>!!d&&d.enumerable&&"value" in d&&matches(d.value,s.items!))
    case "object":return mapping(v)&&s.required!.every(k=>Object.hasOwn(v,k))&&
      Object.keys(v).every(k=>Object.hasOwn(s.properties!,k)&&matches(v[k],s.properties![k]!))
    default:return false
  }
}
type Mapping=Record<string,unknown>
const map=(v:unknown):Mapping=>{if(!mapping(v))return refuse();return v}
const list=(v:unknown):unknown[]=>v===undefined?[]:Array.isArray(v)?v:refuse()
const text=(v:unknown):string=>typeof v==="string"&&v.trim()?v:refuse()
const number=(v:unknown):number=>typeof v==="number"&&Number.isSafeInteger(v)?v:refuse()
export type LocalClaimKey={record:LocalResolvedLedgerPin["key"];revision:string;slot:number}
export type LocalDependency={kind:"source";pin:SemanticResolvedPin}|{kind:"claim";claim:LocalClaimKey}|{kind:"local-claim";slot:number}
type LocalReference={state:"established";pin:SemanticResolvedPin;basis:SemanticResolvedPin[]}|{state:"qualified";locator:string;reason:"unqualified"}
type WorkReference={action_id:string;node_id:string;action_revision:number;plan_revision:number;hash:string}
type LocalSubject={kind:"source";ref:LocalReference}|{kind:"described";description:string}|{kind:"work";ref:WorkReference}
type LocalEvidence={ref:LocalReference;role:string;stage:string;strength:"reported";actor:Actor;scope:string;basis:SemanticResolvedPin[]}
type DependencyBasis={required:LocalDependency[];qualification:"identified"}
type LocalTarget={kind:"source";ref:LocalReference}|{kind:"prior-claim";claim:LocalClaimKey}|{kind:"local-claim";slot:number}
type LocalMeaning={
  scope:{subjects:LocalSubject[];conditions:string|null;proposition:string|null};
  evidence:LocalEvidence[];relations:{kind:string;target:LocalTarget;scope:string;basis:LocalEvidence[];dependencies:DependencyBasis;qualification:string}[];
  limitations:string[];open_questions:string[];next_discriminating_check:string|null;
  checks:{proposition:string;subject:LocalSubject;method:string|null;conditions:string|null;criteria:string|null;result:string;coverage:string|null;basis:LocalEvidence[];strength:"reported"}[];
  authority:{standing:string;scope:string|null;basis:LocalEvidence[];qualification:"attributed"}|null;
  applicability:{subject:LocalSubject;conditions:string|null;standing:string;basis:LocalEvidence[];qualification:"attributed"}[];
  dependencies:DependencyBasis;
}
export type LocalSemanticValue={version:1;statement:LocalMeaning;additional:{statement:string;meaning:LocalMeaning}[]}
export type ReturnedReferenceResolver=(kind:"source"|"claim",handle:string)=>{kind:"source";pin:SemanticResolvedPin}|{kind:"claim";claim:LocalClaimKey}
export function claimPin(value:LocalClaimKey,storeID:string):LocalResolvedLedgerPin{
  return localPin({key:value.record,revision:value.revision,representation:"ledger-original",resolution:{kind:"owner-key"}},storeID)
}
function checkedClaim(value:unknown,storeID:string):LocalClaimKey{
  if(!matches(value,claim))return refuse()
  const raw=map(value), pin=localPin({key:raw.record,revision:raw.revision,representation:"ledger-original",resolution:{kind:"owner-key"}},storeID)
  return {record:pin.key,revision:pin.revision,slot:number(raw.slot)}
}
export type KnownGitHubResolver=(value:unknown)=>SemanticResolvedPin
function knownPin(value:unknown,storeID:string,resolveKnown?:KnownGitHubResolver):SemanticResolvedPin{
  const raw=map(value)
  if(matches(value,githubKnown)){if(!resolveKnown)return refuse();return resolveKnown(value)}
  if(raw.kind==="record")return localPin({key:{kind:"ledger",store_id:raw.store_id,session_id:raw.session_id,record_id:raw.record_id},
    revision:raw.revision,representation:"ledger-original",resolution:{kind:"owner-key"}},storeID)
  if(raw.kind==="pin"){const p=map(raw.pin);return localPin({key:p.key,revision:p.revision,representation:p.representation,resolution:{kind:"owner-key"}},storeID)}
  return refuse()
}
const optionalText=(v:unknown)=>v===undefined?null:text(v)
const basis=(required:LocalDependency[]):DependencyBasis=>({required,qualification:"identified"})
function uniqueDependencies(values:LocalDependency[]):LocalDependency[]{
  const seen=new Set<string>();return values.filter(v=>{const key=canonical(v);if(seen.has(key))return false;seen.add(key);return true})
}
/** Drafts are normalized locally, but their identified closure is only
 * persistable after the owner accepts the complete actual proposed write. */
export function normalizeLocalMeaning(input:unknown,storeID:string,actor:Actor,statement:string,
  resolve?:ReturnedReferenceResolver,resolveKnown?:KnownGitHubResolver){
  canonical(input,new ProcessingBudget(PROCESSING_LIMITS.recordChars))
  if(!matches(input,localSemanticInputSchema))return refuse()
  const raw=map(input), additional=list(raw.additional), count=1+additional.length
  const roots=new Map<string,SemanticResolvedPin>(), priorClaims=new Map<string,LocalClaimKey>(), workRefs=new Map<string,WorkReference>(), qualified=new Set<string>()
  function admit(pin:SemanticResolvedPin){
    const checked=semanticPin(pin,storeID), id=canonical(checked.key), previous=roots.get(id)
    if(previous&&canonical(previous)!==canonical(checked))return refuse()
    roots.set(id,checked);return checked
  }
  const returned=(v:Mapping,kind:"source"|"claim")=>{
    if(!resolve||v.target_kind!==kind)return refuse()
    const result=resolve(kind,text(v.handle))
    if(result.kind!==kind)return refuse()
    return result
  }
  function reference(v:unknown):LocalReference{
    const r=map(v)
    if(r.kind==="locator"){const locator=text(r.locator);qualified.add(locator);return {state:"qualified",locator,reason:"unqualified"}}
    const pin=r.kind==="known"?knownPin(r.ref,storeID,resolveKnown):(()=>{
      const binding=returned(r,"source");if(binding.kind!=="source")return refuse();return binding.pin
    })()
    const p=admit(pin);return {state:"established",pin:p,basis:[p]}
  }
  function prior(v:Mapping):LocalClaimKey{
    const claim=v.kind==="returned"?(()=>{
      const binding=returned(v,"claim");if(binding.kind!=="claim")return refuse();return checkedClaim(binding.claim,storeID)
    })():checkedClaim(v.claim,storeID)
    admit(claimPin(claim,storeID));priorClaims.set(canonical(claim),claim);return claim
  }
  function localSlot(v:Mapping,from:number,relation:boolean){
    const slot=number(v.slot);if(slot>=count||relation&&slot===from)return refuse()
    return {kind:"local-claim" as const,slot}
  }
  function dep(v:unknown,from:number):LocalDependency{
    const d=map(v)
    if(d.kind==="local-claim")return localSlot(d,from,false)
    if(d.kind==="source"){const r=reference(d.ref);if(r.state!=="established")return refuse();return {kind:"source",pin:r.pin}}
    return {kind:"claim",claim:prior(d)}
  }
  function deps(v:unknown,from:number){
    const values=list(v).map(x=>dep(x,from))
    if(uniqueDependencies(values).length!==values.length)return refuse()
    return basis(values)
  }
  function sub(v:unknown):LocalSubject{
    const s=map(v)
    if(s.kind==="source")return {kind:"source",ref:reference(s.ref)}
    if(s.kind==="described")return {kind:"described",description:text(s.description)}
    const w=map(s.ref), ref={action_id:text(w.action_id),node_id:text(w.node_id),action_revision:number(w.action_revision),
      plan_revision:number(w.plan_revision),hash:text(w.hash)}
    workRefs.set(canonical(ref),ref);return {kind:"work",ref}
  }
  const use=(v:unknown,scope:string):LocalEvidence=>{
    const e=map(v);return {ref:reference(e.ref),role:text(e.role),stage:e.stage===undefined?"cited":text(e.stage),
      strength:"reported",actor:{...actor},scope:e.scope===undefined?scope:text(e.scope),basis:[]}
  }
  const uses=(v:unknown,scope:string)=>list(v).map(e=>use(e,scope))
  function normalize(v:Mapping,from:number,statement:string):LocalMeaning{
    const defaultScope=v.proposition===undefined?statement:text(v.proposition)
    const refs=deps(v.dependencies,from)
    return {scope:{subjects:list(v.subjects).map(sub),conditions:optionalText(v.conditions),proposition:optionalText(v.proposition)},
      evidence:uses(v.evidence,defaultScope),
      relations:list(v.relations).map(r=>{
        const value=map(r), t=map(value.target), scope=text(value.scope), dependencies=deps(value.dependencies,from)
        let target:LocalTarget
        if(t.kind==="local-claim"){target=localSlot(t,from,true);dependencies.required=uniqueDependencies([...dependencies.required,target])}
        else if(t.kind==="source"){
          target={kind:"source",ref:reference(t.ref)}
          if(target.ref.state==="established")dependencies.required=uniqueDependencies([...dependencies.required,{kind:"source",pin:target.ref.pin}])
        }else{
          const claim=prior(t);target={kind:"prior-claim",claim}
          dependencies.required=uniqueDependencies([...dependencies.required,{kind:"claim",claim}])
        }
        return {kind:text(value.kind),target,scope,basis:uses(value.basis,scope),dependencies,
          qualification:value.qualification===undefined?"author-reported; not independently established":text(value.qualification)}
      }),limitations:list(v.limitations).map(text),open_questions:list(v.open_questions).map(text),
      next_discriminating_check:optionalText(v.next_discriminating_check),
      checks:list(v.checks).map(c=>{const q=map(c),proposition=text(q.proposition);return {proposition,subject:sub(q.subject),
        method:optionalText(q.method),conditions:optionalText(q.conditions),criteria:optionalText(q.criteria),
        result:text(q.result),coverage:optionalText(q.coverage),basis:uses(q.basis,proposition),strength:"reported"}}),
      authority:v.authority===undefined?null:(()=>{const a=map(v.authority);return {standing:text(a.standing),scope:optionalText(a.scope),
        basis:uses(a.basis,defaultScope),qualification:"attributed"}})(),
      applicability:list(v.applicability).map(a=>{const q=map(a);return {subject:sub(q.subject),conditions:optionalText(q.conditions),
        standing:text(q.standing),basis:uses(q.basis,defaultScope),qualification:"attributed"}}),
      dependencies:refs}
  }
  const value:LocalSemanticValue={version:1,statement:normalize(raw,0,statement),additional:additional.map((a,i)=>{
    const item=map(a),statement=text(item.statement);return {statement,meaning:normalize(item,i+1,statement)}
  })}
  return {value,roots:Object.freeze([...roots.values()]),priorClaims:Object.freeze([...priorClaims.values()]),workRefs:Object.freeze([...workRefs.values()]),qualified:Object.freeze([...qualified])}
}

/** Conservatively retain the exact source closure for the indivisible record.
 * Local/claim dependency declarations retain their own typed identities. */
export function attachLocalMaterial(value:LocalSemanticValue,material:readonly SemanticResolvedPin[]):LocalSemanticValue{
  const units=[value.statement,...value.additional.map(x=>x.meaning)]
  for(const unit of units){
    unit.dependencies.required=uniqueDependencies([...unit.dependencies.required,...material.map(pin=>({kind:"source" as const,pin}))])
    for(const relation of unit.relations)relation.dependencies.required=uniqueDependencies([
      ...relation.dependencies.required,...material.map(pin=>({kind:"source" as const,pin}))])
  }
  return value
}

/** Runtime validator for normalized stored descriptors and full originals.
 * Every source occurrence and prior claim, including nested bases, is covered
 * by the complete base source dependency list. Nothing is inferred from prose. */
export function inspectLocalMeaning(value:unknown,storeID:string,actor?:Actor){
  if(!matches(value,retained))return refuse()
  // This cast follows the closed recursive runtime grammar above, not an
  // assertion about arbitrary JSON. Identity and cross-field rules follow.
  const semantic=value as LocalSemanticValue, count=1+semantic.additional.length
  const roots:SemanticResolvedPin[]=[], claimRefs=new Map<string,LocalClaimKey>()
  const expected=new Map<string,SemanticResolvedPin>()
  for(const d of semantic.statement.dependencies.required){
    if(d.kind!=="source")continue
    const p=semanticPin(d.pin,storeID), id=canonical(p.key)
    if(expected.has(id))return refuse()
    expected.set(id,p);roots.push(p)
  }
  const checkPin=(v:unknown)=>{
    const p=semanticPin(v,storeID), e=expected.get(canonical(p.key))
    if(!e||canonical(p)!==canonical(e))return refuse()
    return p
  }
  function scan(v:unknown):void{
    if(Array.isArray(v)){for(const x of v)scan(x);return}
    if(!mapping(v))return
    if(Object.hasOwn(v,"resolution")){checkPin(v);return}
    if(Object.hasOwn(v,"record")&&Object.hasOwn(v,"revision")&&Object.hasOwn(v,"slot")){
      const claim=checkedClaim(v,storeID);checkPin(claimPin(claim,storeID));claimRefs.set(canonical(claim),claim);return
    }
    if(v.kind==="local-claim"&&number(v.slot)>=count)return refuse()
    if(v.state==="established"){
      const pin=checkPin(v.pin)
      if(canonical(v.basis)!==canonical([pin]))return refuse()
    }
    if(v.strength==="reported"&&Object.hasOwn(v,"actor")&&actor&&canonical(v.actor)!==canonical(actor))return refuse()
    for(const x of Object.values(v))scan(x)
  }
  scan(semantic)
  const units=[semantic.statement,...semantic.additional.map(x=>x.meaning)]
  for(let i=0;i<units.length;i++){
    const unit=units[i]!
    for(const r of unit.relations)if(r.target.kind==="local-claim"&&r.target.slot===i)return refuse()
    for(const b of [unit.dependencies,...unit.relations.map(r=>r.dependencies)]){
      if(uniqueDependencies(b.required).length!==b.required.length)return refuse()
      const pins=b.required.filter(d=>d.kind==="source").map(d=>canonical(d.pin))
      if(roots.some(p=>!pins.includes(canonical(p))))return refuse()
    }
  }
  return {semantic,roots:Object.freeze(roots),claims:Object.freeze([...claimRefs.values()]),slots:count}
}

/** The descriptor contains only structural metadata and identity/discriminator
 * atoms. Text fields are redacted in SQL, not after fetching protected prose.
 * Generate exact metadata paths from the same closed retained grammar. */
function grammarPaths(schema:Grammar,path="",meta=new Set<string>(),keys=new Set<string>()){
  if(schema.oneOf){for(const item of schema.oneOf)grammarPaths(item,path,meta,keys);return {meta,keys}}
  if(schema.type==="object")for(const [key,value] of Object.entries(schema.properties!)){
    keys.add(key);grammarPaths(value,path+"/"+JSON.stringify(key),meta,keys)
  }
  else if(schema.type==="array")grammarPaths(schema.items!,path+"/[]",meta,keys)
  else if(schema.enum||schema.const!==undefined||schema.pattern||schema.type==="integer")meta.add(path)
  return {meta,keys}
}
const paths=grammarPaths(retained)
const locatorPaths=[...paths.meta].filter(path=>path.endsWith('/"resolution"/"locator"')||path.endsWith('/"key"/"root"')||path.endsWith('/"key"/"path"'))
const sqlList=(values:Iterable<string>)=>[...values].map(v=>"'"+v.replaceAll("'","''")+"'").join(",")
// Correlated with the owner-selected ledger row. Bounded by the existing
// record size and the value budget; no arbitrary body value crosses this query.
export const richDescriptorSQL="(WITH RECURSIVE nodes AS MATERIALIZED (SELECT id,parent,key,type,atom FROM json_tree(data,'$.data.semantic_v1') LIMIT 32769),"+
  " paths AS (SELECT id,parent,key,type,atom,'' AS route FROM nodes WHERE parent IS NULL UNION ALL "+
  "SELECT n.id,n.parent,n.key,n.type,n.atom,p.route||CASE WHEN typeof(n.key)='integer' THEN '/[]' ELSE '/'||json_quote(n.key) END FROM nodes n JOIN paths p ON n.parent=p.id) "+
  "SELECT json_group_array(json_array(id,parent,CASE WHEN parent IS NULL THEN NULL WHEN typeof(key)='integer' OR key IN ("+sqlList(paths.keys)+") THEN key ELSE '__invalid__' END,type,"+
  "CASE WHEN type='text' THEN CASE WHEN route IN ("+sqlList(locatorPaths)+") THEN CASE WHEN length(atom)<=1000 THEN atom ELSE '' END WHEN route IN ("+sqlList(paths.meta)+") THEN CASE WHEN length(atom)<=200 THEN atom ELSE '' END "+
  "WHEN length(trim(atom))>0 THEN 'x' ELSE '' END WHEN type IN ('integer','real','true','false') THEN atom END)) FROM (SELECT * FROM paths ORDER BY id))"

export function parseRichDescriptor(raw:string,storeID:string){
  let decoded:unknown;try{decoded=JSON.parse(raw)}catch{return refuse()}
  if(!Array.isArray(decoded)||decoded.length===0||decoded.length>PROCESSING_LIMITS.values)return refuse()
  const values=new Map<number,{type:string;value:unknown}>();let root:unknown;let roots=0
  for(const row of decoded){
    if(!Array.isArray(row)||row.length!==5)return refuse()
    const [id,parent,key,type,atom]=row
    if(!Number.isSafeInteger(id)||values.has(id))return refuse()
    let value:unknown
    switch(type){
      case "object":value=Object.create(null);break
      case "array":value=[];break
      case "text":if(typeof atom!=="string")return refuse();value=atom;break
      case "integer":if(!Number.isSafeInteger(atom))return refuse();value=atom;break
      case "null":value=null;break
      default:return refuse()
    }
    if(parent===null){if(++roots!==1)return refuse();root=value}
    else{
      const container=values.get(parent)
      if(!container)return refuse()
      if(container.type==="array"){
        if(!Array.isArray(container.value)||key!==container.value.length)return refuse()
        container.value.push(value)
      }else if(container.type==="object"){
        if(typeof key!=="string"||!mapping(container.value)||Object.hasOwn(container.value,key))return refuse()
        container.value[key]=value
      }else return refuse()
    }
    values.set(id,{type,value})
  }
  if(roots!==1)return refuse()
  return inspectLocalMeaning(root,storeID)
}

/** Closed author grammar precedes any external lookup. Borrowed offers
 * are validated before external acquisition, not treated as owner grants. */
export function knownGitHubRequests(value:unknown,borrow?:ReturnedReferenceResolver){
  if(!matches(value,localSemanticInputSchema))return refuse()
  const found=new Map<string,unknown>()
  function visit(v:unknown){
    if(Array.isArray(v)){for(const x of v)visit(x);return}
    if(!mapping(v))return
    if(v.kind==="known"&&matches(v.ref,githubKnown)){found.set(canonical(v.ref),v.ref);return}
    if(v.kind==="returned"){if(!borrow)return refuse();borrow(v.target_kind==="source"?"source":"claim",text(v.handle));return}
    for(const x of Object.values(v))visit(x)
  }
  visit(value)
  return [...found.values()]
}
