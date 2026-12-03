import { canonical, ProcessingBudget, PROCESSING_LIMITS } from "./model.js"
import { localKnownRefSchema, parseLocalKnownRef } from "./semantic-meaning.js"
import { localReadScope, type LocalReadScope } from "./semantic-domain.js"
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
const knownSubject=obj({kind:{const:"known"},ref:localKnownRefSchema})
const described=obj({kind:{const:"described"},description:string(2000)})
const scope={oneOf:[obj({kind:{const:"current-location"}}),obj({kind:{const:"current-session"}}),
  obj({kind:{const:"domains"},domains:{type:"array",minItems:1,maxItems:8,uniqueItems:true,items:obj({kind:{const:"session"},session_id:string(120)})}})]}
const props={question:string(8000),subject:{oneOf:[knownSubject,described]},temporal:choice("current","historical"),scope,
  limit:{type:"integer",minimum:1,maximum:20},left:knownSubject,right:knownSubject,ref:localKnownRefSchema,
  representation:{const:"ledger-original"},expected_revision:sha,expected_representation_sha256:sha,handle:token,response_format:choice("json","markdown")}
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
export type HistoryRequest=
  | {operation:"discover"|"compare";question:string;scope:LocalReadScope;page:HistoryNeed;format:HistoryFormat}
  | {operation:"inspect";pin:LocalResolvedLedgerPin;format:HistoryFormat}
  | {operation:"inspect"|"compare"|"expand"|"continue"|"open-report";handle:string;format:HistoryFormat}
function known(v:unknown,storeID:string){
  const x=mapping(v)
  if(!shape(x,["kind","ref"])||x.kind!=="known")return invalid()
  return parseLocalKnownRef(x.ref,storeID)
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
      if(v.representation!=="ledger-original")return invalid()
      const pin=parseLocalKnownRef(v.ref,storeID)
      if(v.expected_revision!==undefined&&hash(v.expected_revision)!==pin.revision)return invalid()
      if(v.expected_representation_sha256!==undefined&&hash(v.expected_representation_sha256)!==pin.revision)return invalid()
      return {operation:"inspect",pin,format}
    }
    const limit=v.limit===undefined?8:v.limit
    if(typeof limit!=="number"||!Number.isSafeInteger(limit)||limit<1||limit>20)return invalid()
    const temporal=v.temporal===undefined?"current":v.temporal
    if(temporal!=="current"&&temporal!=="historical")return invalid()
    const question=nonempty(v.question,8000)
    let page:HistoryNeed={limit,temporal}
    if(v.operation==="compare"){
      const left=known(v.left,storeID),right=known(v.right,storeID)
      if(canonical(left)===canonical(right))return invalid()
      page={...page,pair:[left,right]}
    }else if(v.subject!==undefined){
      const subject=mapping(v.subject)
      if(subject.kind==="described"&&shape(subject,["kind","description"]))page={...page,description:nonempty(subject.description,2000)}
      else page={...page,subject:known(subject,storeID)}
    }else if(temporal==="historical")page={...page,description:question.slice(0,2000)}
    return {operation:v.operation as "discover"|"compare",question,page,scope:v.scope===undefined?"current-location":localReadScope(mapping(v.scope)),format}
  }catch(error){if(error instanceof InvalidHistoryInput)throw error;return invalid()}
}
