import { canonical, uid, PROCESSING_LIMITS, ProcessingBudget, type Actor, type Focus } from "./model.js"
import { SemanticReaderUnavailable, semanticPin, isLedgerPin, type SemanticResolvedPin, type LocalResolvedLedgerPin, type RetainedOwnerAuthority } from "./semantic-reader.js"
import { normalizeLocalMeaning, type LocalSemanticValue, type LocalClaimKey, type ReturnedReferenceResolver, type KnownGitHubResolver, knownGitHubRequests } from "./semantic-meaning.js"
import type { WorkRef } from "./collaboration.js"
import type { AdmissionPermit, SemanticAdmission, SemanticReadBudget } from "./semantic-read-budget.js"
import type { LedgerRecord } from "./model.js"

export type PageWriteBasis=Readonly<{material:readonly SemanticResolvedPin[];resources:readonly string[]}>
export type LocalWriteFinalizer=(proposal:string,authorize:(parent:PageWriteBasis)=>Promise<void>,
  append:(verifyParent?:()=>void)=>LedgerRecord)=>Promise<LedgerRecord>
export type LocalWriteAccounting=Readonly<{admission:SemanticAdmission;finalWrite:AdmissionPermit;work?:SemanticReadBudget;resolveKnown?:KnownGitHubResolver;externalFinal?:(proposal:string,authorize:()=>Promise<void>,append:()=>LedgerRecord)=>Promise<LedgerRecord>}>

/** Internal controlled owner composition only. No native invocation, config,
 * user input or version flag establishes this authority. Storage admission is
 * separate from the source and complete proposed-write retention decision. */
export type LocalBaseWriteAuthority = RetainedOwnerAuthority & {
  assertStorage(storeID: string, location: string): void | Promise<void>
  // The actual owner must establish completeness of this material set, even
  // when empty; a declared dependency list alone is never sufficient.
  assertWrite(proposal: string, material: readonly SemanticResolvedPin[]): void | Promise<void>
  // Required only for page-bound writes. The trusted owner establishes
  // current route, source/use and retention eligibility for the complete
  // proposed write AND the actual re-admitted parent material/resource union.
  // This is a final decision, not another source acquisition or permission
  // loop. Unqualified combined ownership cannot fall back to assertWrite.
  assertPageWrite?(proposal:string,material:readonly SemanticResolvedPin[],parent:PageWriteBasis):void|Promise<void>
  // Optional only because the earlier exact local-base profile has none.
  // Missing authority never makes a qualified locator or work ref eligible.
  assertQualifiedLocator?(locator:string):void|Promise<void>
  assertWork?(ref:WorkRef):void|Promise<void>
}
type OrdinaryBase = { kind: "claim" | "result" | "concern" | "assessment" | "qa"; statement: string; verdict?:string; evidence_ids?:string[]; artifact_refs?:string[] }
const unavailable = (): never => { throw new SemanticReaderUnavailable() }

function shape(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return unavailable()
  const keys = Reflect.ownKeys(value)
  if (keys.some(k => typeof k !== "string" || !required.includes(k) && !optional.includes(k))
    || required.some(k => !Object.hasOwn(value,k))) return unavailable()
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(value,key)
    if (!d || !d.enumerable || !("value" in d) || d.value === undefined) return unavailable()
  }
  return value as Record<string, unknown>
}
function entries(value: unknown, max: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > max || Reflect.ownKeys(value).length !== value.length+1) return unavailable()
  for (let i=0;i<value.length;i++) {
    const d=Object.getOwnPropertyDescriptor(value,String(i))
    if(!d||!d.enumerable||!("value" in d)||d.value===undefined)return unavailable()
  }
  return value
}
/** Parse the existing ordinary fields and the accepted sparse semantic form
 * before any source lookup. The existing ordinary fields retain their checks;
 * populated references require their current owner authority separately. */
function ordinaryInput(value:unknown){
  canonical(value,new ProcessingBudget(PROCESSING_LIMITS.recordChars))
  const input=shape(value,["kind","statement","semantic"],["evidence_ids","artifact_refs","verdict"])
  const kind=input.kind, statement=input.statement
  if((kind!=="claim"&&kind!=="result"&&kind!=="concern"&&kind!=="assessment"&&kind!=="qa")
    ||typeof statement!=="string"||!statement.trim()||statement.length>16000)return unavailable()
  const evidence_ids=Object.hasOwn(input,"evidence_ids")?entries(input.evidence_ids,100).map(v=>uid(v,"evidence_id")):[]
  const artifact_refs=Object.hasOwn(input,"artifact_refs")?entries(input.artifact_refs,50).map(v=>{
    if(typeof v!=="string"||!v.trim()||v.length>2000)return unavailable()
    return v
  }):[]
  if((kind==="assessment"||kind==="qa")&&!["pass","fail","inconclusive"].includes(String(input.verdict)))return unavailable()
  if(Object.hasOwn(input,"verdict")&&(typeof input.verdict!=="string"||!["pass","fail","inconclusive"].includes(input.verdict)))return unavailable()
  const ordinary:OrdinaryBase={kind,statement:statement.trim(),...(evidence_ids.length?{evidence_ids}:{}),
    ...(artifact_refs.length?{artifact_refs}:{}),...(typeof input.verdict==="string"?{verdict:input.verdict}:{})}
  return {ordinary,semantic:input.semantic}
}
export function recordKnownGitHubRequests(value:unknown,resolve?:ReturnedReferenceResolver){
  return knownGitHubRequests(ordinaryInput(value).semantic,resolve)
}
export function parseLocalBaseWrite(value:unknown,storeID:string,actor:Actor,resolve?:ReturnedReferenceResolver,resolveKnown?:KnownGitHubResolver){
  const {ordinary,semantic}=ordinaryInput(value)
  return {ordinary,...normalizeLocalMeaning(semantic,storeID,actor,ordinary.statement,resolve,resolveKnown)}
}

/** The same total bounded serial owner work includes route/storage and the
 * final retention decision. No retry/split/fallback when the allowance ends. */
export function writeBoundary(signal: AbortSignal,maxCalls=24,admission?:SemanticAdmission) {
  let calls=0
  return async (check:()=>void|Promise<void>)=>{
    signal.throwIfAborted()
    if(++calls>maxCalls)return unavailable()
    if(admission)await admission.run(check)
    else await check()
    signal.throwIfAborted()
  }
}
type Boundary=ReturnType<typeof writeBoundary>
type ReadBase=(pin:LocalResolvedLedgerPin,authority:RetainedOwnerAuthority,signal:AbortSignal)=>Promise<string>

export async function resolveLocalBaseMaterial(roots: readonly SemanticResolvedPin[], storeID: string,
  authority: LocalBaseWriteAuthority, boundary: Boundary, read: ReadBase, signal: AbortSignal) {
  const admitted=new Map<string,SemanticResolvedPin>()
  const accept=(pin:SemanticResolvedPin)=>{
    const exact=semanticPin(pin,storeID), key=canonical(exact.key), prior=admitted.get(key)
    if(prior&&canonical(prior)!==canonical(exact))return unavailable()
    admitted.set(key,exact)
    // Including the newly appended record, the existing reader permits ten
    // exact local owner units. Reject a larger closure before retaining it.
    if(admitted.size>9)return unavailable()
  }
  for(const root of roots){
    const known=admitted.get(canonical(root.key))
    if(known){if(canonical(known)!==canonical(root))return unavailable();continue}
    if(!isLedgerPin(root)){
      if(!authority.assertExternal)return unavailable()
      await authority.assertExternal(root);signal.throwIfAborted();accept(root);continue
    }
    const adapter:RetainedOwnerAuthority={
      ...(authority.assertExternal?{assertExternal:p=>authority.assertExternal!(p)}:{}),
      assertRoute:()=>boundary(()=>authority.assertRoute()),
      assertMetadata:p=>boundary(()=>authority.assertMetadata(p)),
      assertMaterial:(p,required)=>boundary(()=>authority.assertMaterial(p,required)),
      ...(authority.assertObservation?{assertObservation:(actor,focus,id)=>boundary(()=>authority.assertObservation!(actor,focus,id))}:{}),
      ...(authority.assertArtifactReference?{assertArtifactReference:locator=>boundary(()=>authority.assertArtifactReference!(locator))}:{}),
      assertFinal:async (material,sha)=>{
        await boundary(()=>authority.assertFinal(material,sha))
        for(const pin of material)accept(pin)
      }
    }
    // Reuse the actual owner-supported exact read path, including metadata
    // admission, transitive closure, exact original and final source union.
    // Its content is not released or stored as a new original.
    await read(root,adapter,signal)
    if(admitted.get(canonical(root.key))?.revision!==root.revision)return unavailable()
  }
  // Preserve direct authored dependency order; include all additional
  // transitive exact required pins without a duplicate or changed revision.
  const ordered=new Map<string,SemanticResolvedPin>()
  for(const pin of [...roots,...admitted.values()])ordered.set(canonical(pin.key),pin)
  return Object.freeze([...ordered.values()])
}

export type LocalBaseCommit = {
  storeID:string; material:readonly SemanticResolvedPin[];
  value:LocalSemanticValue; signal:AbortSignal; fingerprint:string|undefined; claims:readonly LocalClaimKey[]; workRefs:readonly WorkRef[]; work?:SemanticReadBudget
}
export function localBaseProposal(actor:Actor,focus:Focus|undefined,fingerprint:string|undefined,ordinary:OrdinaryBase,value:LocalBaseCommit["value"]):string {
  return canonical({actor,focus:focus??null,fingerprint:fingerprint??null,...ordinary,semantic:value},new ProcessingBudget(PROCESSING_LIMITS.recordChars))
}
