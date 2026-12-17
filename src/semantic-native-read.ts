import type { Plugin } from "@opencode/plugin"
import { realpath } from "node:fs/promises"
import type { Store } from "./store.js"
import type { SemanticDeployment, SemanticInvocation, SemanticAcknowledgements } from "./semantic-ack.js"
import { SemanticReaderUnavailable, type LocalCandidateAuthority } from "./semantic-reader.js"
import type { LedgerReadAuthority, LedgerReadInvocation, LocalReadScope, NativeReadRequest } from "./semantic-domain.js"
import type { ExternalOriginalTransport, DocumentContinuityEvidence } from "./external-originals.js"
import type { SemanticReadLimits } from "./semantic-read-budget.js"
import { hostCapability } from "./host-version.js"
import { isRecoverableSemanticReadRefusal, semanticNativeReadRequest } from "./semantic-native-request.js"
import type { LocalClaimKey } from "./semantic-meaning.js"
import type { ControlledPortionHistory } from "./controlled-evaluator.js"

type ToolInvocation=Readonly<{sessionID:string;agent:string;messageID:string;id:string;signal:AbortSignal;
  codemode?:boolean;automation?:unknown}>
export type NativeReadInvocation=Readonly<{invocation:LedgerReadInvocation;location:SemanticDeployment;
  codemode:boolean;signal:AbortSignal;purpose:"history"|"record-reference"}>
/** Existing deployment/source-owner authority, supplied ONLY by trusted
 * composition. These methods must not perform independent native permission
 * assertions; the one budgeted adapter below owns every such assertion.
 * Successful locality, host version or absence of an automation marker
 * cannot establish foreground purpose, the native prompt audience, or
 * ordinary recipient/provider/account/retention eligibility. */
export type NativeLedgerReadOwner=LocalCandidateAuthority&{
  readonly limits:SemanticReadLimits
  readonly controlledTask?:Readonly<{
    eligible(actual:NativeReadInvocation,storeID:string):boolean|Promise<boolean>
    /** The trusted source owner checks designation against this actual invocation and Store. */
    readDesignated(actual:NativeReadInvocation,storeID:string,keys:readonly LocalClaimKey[],
      bound:Readonly<{maxBytes:number;signal:AbortSignal}>):Promise<{
        value:readonly Readonly<{history:ControlledPortionHistory;publicEvents?:unknown;current():boolean}>[]|undefined;bytes:number
      }>
  }>
  readonly github?:Readonly<{assertRepository(name:string,actual:NativeReadInvocation):void|Promise<void>;
    assertDocumentCorpus?(name:string,root:string,actual:NativeReadInvocation):number|Promise<number>;
    qualifyDocumentContinuity?(proof:DocumentContinuityEvidence,actual:NativeReadInvocation):string|undefined|Promise<string|undefined>;
    transport?:ExternalOriginalTransport}>
  assertInvocation(actual:NativeReadInvocation):void|Promise<void>
  assertInventory(actual:NativeReadInvocation,scope:LocalReadScope,storeID:string):void|Promise<void>
  assertAudience(actual:NativeReadInvocation,request:NativeReadRequest):void|Promise<void>
  assertSession(actual:NativeReadInvocation,sessionID:string):void|Promise<void>
}
const refuse=():never=>{throw new SemanticReaderUnavailable()}
function mapping(value:unknown):Record<string,unknown>{
  if(!value||typeof value!=="object"||Array.isArray(value))return refuse()
  return value as Record<string,unknown>
}
/** Current-host native adapter for T05 and controlled installed qualification.
 * No production caller or positive default deployment owner is registered.
 * The caller is the actual SDK ToolContext, never a model input. The native
 * assertion request cannot change its caller, purpose or source identity. */
export function nativeLedgerReadAuthority(ctx:Plugin.Context,tc:ToolInvocation,store:Store,
  deployment:SemanticDeployment,registry:SemanticAcknowledgements,owner:NativeLedgerReadOwner|undefined,
  lifetime:AbortSignal,purpose:NativeReadInvocation["purpose"]="history",invocationSignal?:AbortSignal){
  if(!owner||!hostCapability(ctx.app.version,"semantic-native-read")||tc.automation!==undefined)return refuse()
  const signal=invocationSignal??AbortSignal.any([tc.signal,lifetime])
  const invocation=Object.freeze({sessionID:tc.sessionID,agent:tc.agent,messageID:tc.messageID,callID:tc.id})
  const location=Object.freeze({...deployment})
  const actual:NativeReadInvocation=Object.freeze({invocation,location,codemode:tc.codemode===true,signal,purpose})
  const semanticInvocation:SemanticInvocation=Object.freeze({actor:Object.freeze({session_id:tc.sessionID,agent:tc.agent}),
    message_id:tc.messageID,call_id:tc.id,location,store_instance_id:registry.instance})
  const live=async()=>{
    signal.throwIfAborted()
    if(!hostCapability(ctx.app.version,"semantic-native-read")||tc.automation!==undefined||ctx.location.project.id!==location.project_id||
      (ctx.location.workspaceID??null)!==location.workspace_id||
      await realpath(ctx.location.directory)!==location.directory||store.captureScope()!==location.state_path)return refuse()
    await owner.assertInvocation(actual)
    signal.throwIfAborted()
  }
  const localSession=async(sessionID:string)=>{
    signal.throwIfAborted()
    const raw=mapping(await ctx.session.get({sessionID}))
    const session=Object.hasOwn(raw,"data")?mapping(raw.data):raw
    const ref=mapping(session.location)
    if(session.id!==sessionID||session.projectID!==location.project_id||
      (ref.workspaceID??null)!==location.workspace_id||typeof ref.directory!=="string"||
      await realpath(ref.directory)!==location.directory)return refuse()
    signal.throwIfAborted()
  }
  const validate=(request:NativeReadRequest)=>{
    signal.throwIfAborted()
    if(request.action!=="read"||request.sessionID!==tc.sessionID||request.agent!==tc.agent||
      request.source.type!=="tool"||request.source.messageID!==tc.messageID||request.source.id!==tc.id||
      request.metadata.recipient_session_id!==tc.sessionID||request.metadata.purpose!=="historical-engineering-evidence")return refuse()
  }
  const authority:LedgerReadAuthority&LocalCandidateAuthority={
    invocation,inventoryResources:Object.freeze([location.state_path]),
    get limits(){return owner.limits},
    ...(owner.github?{github:{directory:location.directory,assertRepository:async(name:string)=>{await live();await owner.github!.assertRepository(name,actual);signal.throwIfAborted()},
      ...(owner.github.assertDocumentCorpus?{assertDocumentCorpus:async(name:string,root:string)=>{
        await live();const id=await owner.github!.assertDocumentCorpus!(name,root,actual);signal.throwIfAborted();return id
      }}:{}),
      ...(owner.github.qualifyDocumentContinuity?{qualifyDocumentContinuity:async(proof:DocumentContinuityEvidence)=>{
        await live();const scope=await owner.github!.qualifyDocumentContinuity!(proof,actual);signal.throwIfAborted();return scope
      }}:{}),
      ...(owner.github.transport?{transport:owner.github.transport}:{})}}:{}),
    async assertRoute(){await live();await localSession(tc.sessionID)},
    async assertInventory(scope){await live();await owner.assertInventory(actual,scope,store.reviews.storeID);signal.throwIfAborted()},
    async assertAudience(request){validate(request);await live();await owner.assertAudience(actual,request);signal.throwIfAborted()},
    async assertNative(request){
      validate(request)
      await ctx.permission.assert({action:"read",resources:[...request.resources],sessionID:tc.sessionID,agent:tc.agent,
        source:{type:"tool",messageID:tc.messageID,id:tc.id},metadata:{...request.metadata}})
      signal.throwIfAborted()
    },
    async assertSession(id){await owner.assertSession(actual,id);signal.throwIfAborted();await localSession(id)},
    assertBasis:(key,required)=>owner.assertBasis(key,required),
    ...(owner.assertObservation?{assertObservation:(actor,focus,id)=>owner.assertObservation!(actor,focus,id)}:{}),
    ...(owner.assertArtifactReference?{assertArtifactReference:locator=>owner.assertArtifactReference!(locator)}:{}),
    ...(owner.assertQualifiedLocator?{assertQualifiedLocator:locator=>owner.assertQualifiedLocator!(locator)}:{}),
  }
  const source=owner.controlledTask
  if(source&&typeof source.readDesignated==="function"){
    const resource="loom:evidence:external:controlled-task:read:recipient:"+encodeURIComponent(tc.sessionID)
    authority.controlledTask={resource,async read(keys,budget){
      if(budget.signal!==signal)return refuse()
      await live()
      const storeID=store.reviews.storeID
      if(!await source.eligible(actual,storeID)){signal.throwIfAborted();return undefined}
      signal.throwIfAborted()
      if(keys.some(key=>key.record.store_id!==storeID))return refuse()
      const req=semanticNativeReadRequest(invocation,[resource])
      let denied=false
      const eligible=await budget.permission(req.resources,"common",0,()=>authority.assertAudience(req),async()=>{
        try{await authority.assertNative(req)}
        catch(error){
          signal.throwIfAborted()
          if(!isRecoverableSemanticReadRefusal(error))throw error
          denied=true
        }
      },true)
      if(!eligible||denied)return undefined
      const result=await budget.external(resource,"original",bound=>source.readDesignated(actual,storeID,keys,bound))
      if(!result)return undefined
      return result.map(portion=>Object.freeze({history:portion.history,publicEvents:portion.publicEvents,
        current:()=>!signal.aborted&&store.captureScope()===location.state_path&&portion.current()}))
    }}
  }
  return {authority,invocation:semanticInvocation,signal}
}
