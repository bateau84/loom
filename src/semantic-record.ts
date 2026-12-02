import { canonical, PROCESSING_LIMITS, ProcessingBudget, type Actor, type Focus } from "./model.js"
import { SemanticReaderUnavailable, localPin, type LocalResolvedLedgerPin, type RetainedOwnerAuthority } from "./semantic-reader.js"

/** Internal controlled owner composition only. No native invocation, config,
 * user input or version flag establishes this authority. Storage admission is
 * separate from the source and complete proposed-write retention decision. */
export type LocalBaseWriteAuthority = RetainedOwnerAuthority & {
  assertStorage(storeID: string, location: string): void | Promise<void>
  // The actual owner must establish completeness of this material set, even
  // when empty; a declared dependency list alone is never sufficient.
  assertWrite(proposal: string, material: readonly LocalResolvedLedgerPin[]): void | Promise<void>
}
type OrdinaryBase = { kind: "claim" | "result" | "concern"; statement: string }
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
function source(value: unknown, storeID: string): LocalResolvedLedgerPin {
  const dep=shape(value,["kind","ref"])
  if(dep.kind!=="source")return unavailable()
  const input=shape(dep.ref,["kind","ref"])
  if(input.kind!=="known")return unavailable()
  const known=shape(input.ref,["kind"],["store_id","session_id","record_id","revision","pin"])
  if(known.kind==="record") {
    const ref=shape(known,["kind","store_id","session_id","record_id","revision"])
    return localPin({key:{kind:"ledger",store_id:ref.store_id,session_id:ref.session_id,record_id:ref.record_id},
      revision:ref.revision,representation:"ledger-original",resolution:{kind:"owner-key"}},storeID)
  }
  if(known.kind==="pin") {
    const ref=shape(known,["kind","pin"])
    const pin=shape(ref.pin,["key","revision","representation"])
    const key=shape(pin.key,["kind","store_id","session_id","record_id"])
    return localPin({key,revision:pin.revision,representation:pin.representation,resolution:{kind:"owner-key"}},storeID)
  }
  return unavailable()
}

/** First supported internal slice of the accepted sparse author contract:
 * exact local ledger-original source dependencies, whole base statement.
 * Everything outside the T02 exact-local-base reader profile is unavailable,
 * never stripped to a legacy append. In particular, no author-supplied
 * normalized pin, actor, authority, verified status, or private resolution. */
export function parseLocalBaseWrite(value: unknown, storeID: string) {
  // Existing depth, value and serialized-character limits precede copying.
  canonical(value,new ProcessingBudget(PROCESSING_LIMITS.recordChars))
  const input=shape(value,["kind","statement","semantic"],["evidence_ids","artifact_refs"])
  const kind=input.kind, statement=input.statement
  if((kind!=="claim"&&kind!=="result"&&kind!=="concern")
    ||typeof statement!=="string"||!statement.trim()||statement.length>16000)return unavailable()
  if(Object.hasOwn(input,"evidence_ids")&&entries(input.evidence_ids,100).length
    ||Object.hasOwn(input,"artifact_refs")&&entries(input.artifact_refs,50).length)return unavailable()
  const semantic=shape(input.semantic,["version"],["dependencies"])
  if(semantic.version!==1)return unavailable()
  const roots=(Object.hasOwn(semantic,"dependencies")?entries(semantic.dependencies,100):[]).map(d=>source(d,storeID))
  if(new Set(roots.map(p=>canonical(p.key))).size!==roots.length)return unavailable()
  const ordinary:OrdinaryBase={kind,statement:statement.trim()}
  return {ordinary,roots:Object.freeze(roots)}
}

/** The same total bounded serial owner work includes route/storage and the
 * final retention decision. No retry/split/fallback when the allowance ends. */
export function writeBoundary(signal: AbortSignal) {
  let calls=0
  return async (check:()=>void|Promise<void>)=>{
    signal.throwIfAborted()
    if(++calls>24)return unavailable()
    await check()
    signal.throwIfAborted()
  }
}
type Boundary=ReturnType<typeof writeBoundary>
type ReadBase=(pin:LocalResolvedLedgerPin,authority:RetainedOwnerAuthority,signal:AbortSignal)=>Promise<string>

export async function resolveLocalBaseMaterial(roots: readonly LocalResolvedLedgerPin[], storeID: string,
  authority: LocalBaseWriteAuthority, boundary: Boundary, read: ReadBase, signal: AbortSignal) {
  const admitted=new Map<string,LocalResolvedLedgerPin>()
  const accept=(pin:LocalResolvedLedgerPin)=>{
    const exact=localPin(pin,storeID), key=canonical(exact.key), prior=admitted.get(key)
    if(prior&&prior.revision!==exact.revision)return unavailable()
    admitted.set(key,exact)
    // Including the newly appended record, the existing reader permits ten
    // exact local owner units. Reject a larger closure before retaining it.
    if(admitted.size>9)return unavailable()
  }
  for(const root of roots){
    const known=admitted.get(canonical(root.key))
    if(known){if(known.revision!==root.revision)return unavailable();continue}
    const adapter:RetainedOwnerAuthority={
      assertRoute:()=>boundary(()=>authority.assertRoute()),
      assertMetadata:p=>boundary(()=>authority.assertMetadata(p)),
      assertMaterial:(p,required)=>boundary(()=>authority.assertMaterial(p,required)),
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
  const ordered=new Map<string,LocalResolvedLedgerPin>()
  for(const pin of [...roots,...admitted.values()])ordered.set(canonical(pin.key),pin)
  return Object.freeze([...ordered.values()])
}

export function normalizedLocalBase(material:readonly LocalResolvedLedgerPin[]) {
  // The value is only persistable after the complete retention assertion for
  // the actual authored proposal. Empty material is not a grant.
  return {version:1 as const,additional:[],statement:{
    scope:{subjects:[],conditions:null,proposition:null},evidence:[],relations:[],limitations:[],open_questions:[],
    next_discriminating_check:null,checks:[],authority:null,applicability:[],
    dependencies:{qualification:"identified" as const,required:material.map(pin=>({kind:"source" as const,pin}))}
  }}
}
export type LocalBaseCommit = {
  storeID:string; material:readonly LocalResolvedLedgerPin[];
  value:ReturnType<typeof normalizedLocalBase>; signal:AbortSignal; fingerprint:string|undefined
}
export function localBaseProposal(actor:Actor,focus:Focus|undefined,fingerprint:string|undefined,ordinary:OrdinaryBase,value:LocalBaseCommit["value"]):string {
  return canonical({actor,focus:focus??null,fingerprint:fingerprint??null,...ordinary,semantic:value},new ProcessingBudget(PROCESSING_LIMITS.recordChars))
}
