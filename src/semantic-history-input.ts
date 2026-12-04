import { canonical, ProcessingBudget, PROCESSING_LIMITS } from "./model.js"
import { parseLocalKnownRef, matchesSemanticGrammar } from "./semantic-meaning.js"
import { historyKnownRefSchema, historyScopeSchema, representationKindSchema } from "./semantic-history-wire.js"
import { localReadScope, type LocalReadScope } from "./semantic-domain.js"
import { locator, parseGitHubPin } from "./semantic-github-pin.js"
import type { LocalResolvedLedgerPin } from "./semantic-reader.js"
import type { LocalReadSelection } from "./semantic-ack.js"

const operations=["discover","compare","expand","continue","inspect","open-report"] as const
export const isSemanticHistoryOperation=(value:unknown)=>typeof value==="string"&&(operations as readonly string[]).includes(value)
export const SEMANTIC_HISTORY_HELP="Controlled eligible semantic history: discover(question) without contributing IDs; compare exact local references; use returned inspect, expand and continue requests verbatim. JSON content envelope by default; Markdown equivalent. No HTML delivery."
const string=(maxLength:number)=>({type:"string",minLength:1,maxLength})
const token={type:"string",pattern:"^sk1_[A-Za-z0-9_-]{32}$"}
const sha={type:"string",pattern:"^[a-f0-9]{64}$"}
const choice=(...values:string[])=>({type:"string",enum:values})
const obj=(properties:Record<string,unknown>,required=Object.keys(properties))=>({type:"object",properties,required,additionalProperties:true,propertyNames:{enum:Object.keys(properties)}})
const knownSubject=obj({kind:{const:"known"},ref:historyKnownRefSchema})
const described=obj({kind:{const:"described"},description:string(2000)})
const scope=historyScopeSchema
const props={question:string(8000),subject:{oneOf:[knownSubject,described]},temporal:choice("current","historical"),scope,
  limit:{type:"integer",minimum:1,maximum:20},left:knownSubject,right:knownSubject,ref:historyKnownRefSchema,
  representation:representationKindSchema,expected_revision:string(131072),expected_representation_sha256:sha,handle:token,response_format:choice("json","markdown")}
const variants=[
  ["discover",["question"],["subject","temporal","scope","limit","response_format"]],
  ["compare",["question","left","right"],["scope","limit","response_format"]],
  ["inspect",["ref","representation"],["expected_revision","expected_representation_sha256","response_format"]],
  ...["compare","expand","continue","inspect"].map(op=>[op,["handle"],["response_format"]]),
  ["open-report",["handle"],[]],
] as [string,string[],string[]][]
export function semanticHistoryInputSchema(legacy:Record<string,unknown>){
  const root=legacy.properties as Record<string,unknown>
  const operation=root.operation as {enum:string[]}
  return {...legacy,properties:{...root,...props,limit:root.limit,response_format:root.response_format,
    operation:{...operation,enum:[...operation.enum,...operations]}},
    oneOf:[...(legacy.oneOf as unknown[]),...variants.map(([op,required,optional])=>obj({operation:{const:op},
      ...Object.fromEntries([...required,...optional].map(key=>[key,props[key as keyof typeof props]]))},["operation",...required]))]}
}
export class InvalidHistoryInput extends Error {}
export class UnsupportedHistoryInput extends Error {
  constructor(readonly code:"scope-unavailable"|"representation-unavailable"){super("Unsupported semantic history request")}
}
const invalid=():never=>{throw new InvalidHistoryInput("Invalid semantic history request")}
const mapping=(v:unknown):Record<string,unknown>=>{
  if(!v||typeof v!=="object"||Array.isArray(v)||![Object.prototype,null].includes(Object.getPrototypeOf(v)))return invalid()
  for(const key of Reflect.ownKeys(v)){
    const field=Object.getOwnPropertyDescriptor(v,key)
    if(typeof key!=="string"||!field?.enumerable||!("value" in field)||field.value===undefined)return invalid()
  }
  return v as Record<string,unknown>
}
const shape=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const nonempty=(v:unknown,max:number):string=>typeof v==="string"&&v.trim()&&v.length<=max?v:invalid()
const hash=(v:unknown):string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v)?v:invalid()
export type HistoryFormat="json"|"markdown"
export type HistoryNeed=NonNullable<LocalReadSelection["page"]>
export type HistoryKnownSubject=LocalResolvedLedgerPin|Readonly<{externalRef:unknown}>
export type HistoryRequest=
  | {operation:"discover"|"compare";question:string;scope:LocalReadScope;page:HistoryNeed;knownSubject?:HistoryKnownSubject;knownPair?:readonly [HistoryKnownSubject,HistoryKnownSubject];format:HistoryFormat}
  | {operation:"inspect";pin:LocalResolvedLedgerPin;format:HistoryFormat}
  | {operation:"inspect";externalRef:unknown;representation:"owner-fields"|"owner-original"|"git-blob";expectedRevision?:string;expectedHash?:string;format:HistoryFormat}
  | {operation:"inspect"|"compare"|"expand"|"continue"|"open-report";handle:string;format:HistoryFormat}
function localKnownRef(value:unknown,storeID:string){
  if(!matchesSemanticGrammar(value,historyKnownRefSchema))return invalid()
  const x=mapping(value)
  if(x.kind==="pin"){
    const p=mapping(x.pin),key=mapping(p.key)
    if(key.kind!=="ledger")throw new UnsupportedHistoryInput("scope-unavailable")
    if(p.representation!=="ledger-original")throw new UnsupportedHistoryInput("representation-unavailable")
    if(typeof p.revision!=="string"||! /^[a-f0-9]{64}$/.test(p.revision))return invalid()
  }else if(x.kind!=="record")throw new UnsupportedHistoryInput("scope-unavailable")
  try{return parseLocalKnownRef(value,storeID)}catch{throw new UnsupportedHistoryInput("scope-unavailable")}
}
function requestedScope(value:unknown):LocalReadScope{
  if(!matchesSemanticGrammar(value,historyScopeSchema))return invalid()
  const v=mapping(value)
  if(v.kind==="domains"){
    const domains=v.domains as unknown[]
    if(!domains.length||new Set(domains.map(d=>canonical(d))).size!==domains.length)return invalid()
    if(domains.some(d=>mapping(d).kind!=="session"))throw new UnsupportedHistoryInput("scope-unavailable")
  }
  return localReadScope(v)
}
function externalKnown(ref:Record<string,unknown>){
  return ref.kind==="github"&&(shape(ref,["kind","locator"])||shape(ref,["kind","locator","corpus_root"]))||
    ref.kind==="document"&&shape(ref,["kind","locator","root"])||ref.kind==="pin"&&shape(ref,["kind","pin","locator"])
}
function known(v:unknown,storeID:string):HistoryKnownSubject{
  const x=mapping(v)
  if(!shape(x,["kind","ref"])||x.kind!=="known")return invalid()
  if(!matchesSemanticGrammar(x.ref,historyKnownRefSchema))return invalid()
  const ref=mapping(x.ref)
  if(externalKnown(ref)){
    const target=typeof ref.locator==="string"?locator({kind:"external-ref",id:ref.locator,required:true}):undefined
    if(!target||!(target.kind==="commit"||target.kind==="blob"||target.kind==="attempt"||target.kind==="job"&&target.attempt!==undefined)||
      target.kind!=="blob"&&(ref.kind==="document"||Object.hasOwn(ref,"corpus_root")))throw new UnsupportedHistoryInput("scope-unavailable")
    if(ref.kind==="pin"&&!parseGitHubPin({...mapping(ref.pin),resolution:{kind:"github",locator:ref.locator}}))return invalid()
    return {externalRef:x.ref}
  }
  return localKnownRef(x.ref,storeID)
}
export function parseHistoryRequest(value:unknown,storeID:string):HistoryRequest{
  try{
    canonical(value,new ProcessingBudget(PROCESSING_LIMITS.recordChars))
    const v=mapping(value)
    if(!variants.some(([op,required,optional])=>op===v.operation&&required.every(k=>Object.hasOwn(v,k))&&
      Object.keys(v).every(k=>k==="operation"||required.includes(k)||optional.includes(k))))return invalid()
    const format=v.response_format===undefined?"json":v.response_format
    if(format!=="json"&&format!=="markdown")return invalid()
    if(Object.hasOwn(v,"handle")){
      if(typeof v.handle!=="string"||!/^sk1_[A-Za-z0-9_-]{32}$/.test(v.handle))return invalid()
      return {operation:v.operation as "inspect"|"compare"|"expand"|"continue"|"open-report",handle:v.handle,format}
    }
    if(v.operation==="inspect"){
      if(!matchesSemanticGrammar(v.representation,representationKindSchema)||!matchesSemanticGrammar(v.ref,historyKnownRefSchema))return invalid()
      if(v.expected_revision!==undefined)nonempty(v.expected_revision,131072)
      if(v.expected_representation_sha256!==undefined)hash(v.expected_representation_sha256)
      if(v.representation==="owner-fields"||v.representation==="owner-original"||v.representation==="git-blob"){
        const ref=mapping(v.ref)
        if(!externalKnown(ref))throw new UnsupportedHistoryInput("scope-unavailable")
        return {operation:"inspect",externalRef:v.ref,representation:v.representation,expectedRevision:v.expected_revision===undefined?undefined:nonempty(v.expected_revision,131072),expectedHash:v.expected_representation_sha256===undefined?undefined:hash(v.expected_representation_sha256),format}
      }
      if(v.representation!=="ledger-original")throw new UnsupportedHistoryInput("representation-unavailable")
      const pin=localKnownRef(v.ref,storeID)
      if(v.expected_revision!==undefined&&hash(v.expected_revision)!==pin.revision)return invalid()
      if(v.expected_representation_sha256!==undefined&&hash(v.expected_representation_sha256)!==pin.revision)return invalid()
      return {operation:"inspect",pin,format}
    }
    const limit=v.limit===undefined?8:v.limit
    if(typeof limit!=="number"||!Number.isSafeInteger(limit)||limit<1||limit>20)return invalid()
    const temporal=v.temporal===undefined?"current":v.temporal
    if(temporal!=="current"&&temporal!=="historical")return invalid()
    const question=nonempty(v.question,8000)
    let page:HistoryNeed={limit,temporal},knownSubject:HistoryKnownSubject|undefined,knownPair:readonly [HistoryKnownSubject,HistoryKnownSubject]|undefined
    if(v.operation==="compare"){
      const left=known(v.left,storeID),right=known(v.right,storeID)
      if(canonical(left)===canonical(right))return invalid()
      if("externalRef" in left||"externalRef" in right)knownPair=[left,right]
      else page={...page,pair:[left,right]}
    }else if(v.subject!==undefined){
      const subject=mapping(v.subject)
      if(subject.kind==="described"&&shape(subject,["kind","description"]))page={...page,description:nonempty(subject.description,2000)}
      else {const exact=known(subject,storeID);if("externalRef" in exact)knownSubject=exact;else page={...page,subject:exact}}
    }else if(temporal==="historical")page={...page,description:question.slice(0,2000)}
    return {operation:v.operation as "discover"|"compare",question,page,...(knownSubject?{knownSubject}:{}),...(knownPair?{knownPair}:{}),scope:v.scope===undefined?"current-location":requestedScope(v.scope),format}
  }catch(error){if(error instanceof InvalidHistoryInput||error instanceof UnsupportedHistoryInput)throw error;return invalid()}
}
