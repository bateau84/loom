import { canonical } from "./model.js"

/** Closed GitHub locator and structural identity grammar. Owner validation is
 * a separate current authorized operation; this module performs no I/O. */
export const OID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/
export type Locator = { repository: string } & (
  | { kind: "commit"; commit: string }
  | { kind: "blob"; commit: string; path: string }
  | { kind: "attempt"; run: number; attempt: number }
  | { kind: "job"; run: number; attempt?: number; job: number }
  | { kind: "artifact"; run: number; artifact: number })
export const integer = (value: unknown): number | undefined => typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined
export const sourceNumber = (value: string): number | undefined => /^[1-9][0-9]{0,15}$/.test(value) ? integer(Number(value)) : undefined
export function locator(ref:{kind:string;id:string;session_id?:string;message_id?:string;required:boolean}): Locator | undefined {
  if (ref.kind !== "external-ref" || ref.session_id !== undefined || ref.message_id !== undefined || ref.id.length > 1000) return
  const match = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100})\/(.+)$/.exec(ref.id)
  if (!match || match[2] === "." || match[2] === "..") return
  const repository = `${match[1]}/${match[2]}`.toLowerCase(), path = match[3]!
  let part = /^commit\/([0-9a-f]{40}(?:[0-9a-f]{24})?)$/.exec(path)
  if (part) return { repository, kind: "commit", commit: part[1]! }
  part = /^blob\/([0-9a-f]{40}(?:[0-9a-f]{24})?)\/(.+)$/.exec(path)
  if (part && part[2]!.split("/").every(segment => /^[A-Za-z0-9_.-]+$/.test(segment) && segment !== "." && segment !== ".."))
    return { repository, kind: "blob", commit: part[1]!, path: part[2]! }
  part = /^actions\/runs\/([0-9]+)\/attempts\/([0-9]+)(?:\/jobs\/([0-9]+))?$/.exec(path)
  if (part) {
    const run = sourceNumber(part[1]!), attempt = sourceNumber(part[2]!), job = part[3] ? sourceNumber(part[3]) : undefined
    if (!run || !attempt || part[3] && !job) return
    return job ? { repository, kind: "job", run, attempt, job } : { repository, kind: "attempt", run, attempt }
  }
  part = /^actions\/runs\/([0-9]+)\/job\/([0-9]+)$/.exec(path)
  if (part) {
    const run = sourceNumber(part[1]!), job = sourceNumber(part[2]!)
    if (run && job) return { repository, kind: "job", run, job }
  }
  part = /^actions\/runs\/([0-9]+)\/artifacts\/([0-9]+)$/.exec(path)
  if (part) {
    const run = sourceNumber(part[1]!), artifact = sourceNumber(part[2]!)
    if (run && artifact) return { repository, kind: "artifact", run, artifact }
  }
}
export type GitHubRepo = Readonly<{host:"github.com"; repository_id:number}>
export type CommitKey = Readonly<{kind:"git-commit"; repo:GitHubRepo; commit:string}>
export type DocumentKey = Readonly<{kind:"git-document"; repo:GitHubRepo; root:string; commit:string; path:string; blob:string}>
export const documentPath=(value:unknown):value is string=>typeof value==="string"&&value.length<=1000&&
  value.split("/").every(segment=>/^[A-Za-z0-9_.-]+$/.test(segment)&&segment!=="."&&segment!=="..")
export const withinDocumentRoot=(root:unknown,path:string):root is string=>
  documentPath(path)&&(root===""||documentPath(root)&&path.startsWith(root+"/"))
type AttemptKey = Readonly<{kind:"ci-attempt"; repo:GitHubRepo; run:number; attempt:number}>
type JobKey = Readonly<{kind:"ci-job"; repo:GitHubRepo; run:number; attempt:number; job:number}>
type GitHubResolution = Readonly<{kind:"github"; locator:string}>
export type GitHubCommitPin = Readonly<{key:CommitKey; revision:string; representation:"owner-fields"; resolution:GitHubResolution}>
export type GitHubCIPin = Readonly<({key:AttemptKey; representation:"owner-fields"}|
  {key:JobKey; representation:"owner-original"})&{revision:string; resolution:GitHubResolution}>
export type GitHubDocumentPin=Readonly<{key:DocumentKey;revision:string;representation:"git-blob";resolution:GitHubResolution}>
export type GitHubResolvedPin=GitHubCommitPin|GitHubCIPin|GitHubDocumentPin
export const isDocumentPin=(p:GitHubResolvedPin):p is GitHubDocumentPin=>p.key.kind==="git-document"
export const repoKey=(id:number):GitHubRepo=>({host:"github.com",repository_id:id})
export function commitPin(repository:string,repo:GitHubRepo,commit:string):GitHubCommitPin{
  return {key:{kind:"git-commit",repo,commit},revision:`commit:${commit}`,representation:"owner-fields",
    resolution:{kind:"github",locator:`https://github.com/${repository}/commit/${commit}`}}
}
export function documentPin(repository:string,repo:GitHubRepo,root:string,commit:string,path:string,blob:string):GitHubDocumentPin{
  if(!withinDocumentRoot(root,path)||!OID.test(commit)||!OID.test(blob))throw new Error("Invalid document identity")
  return {key:{kind:"git-document",repo,root,commit,path,blob},revision:`commit:${commit}:blob:${blob}`,representation:"git-blob",
    resolution:{kind:"github",locator:`https://github.com/${repository}/blob/${commit}/${path}`}}
}
export function ciPin(repository:string,repo:GitHubRepo,run:number,attempt:number,job?:number):GitHubCIPin{
  const revision=`run:${run}:attempt:${attempt}`
  const url=`https://github.com/${repository}/actions/runs/${run}/attempts/${attempt}`
  return job===undefined?
    {key:{kind:"ci-attempt",repo,run,attempt},revision,representation:"owner-fields",resolution:{kind:"github",locator:url}}:
    {key:{kind:"ci-job",repo,run,attempt,job},revision:`${revision}:job:${job}`,representation:"owner-original",
      resolution:{kind:"github",locator:`${url}/jobs/${job}`}}
}

const mapping=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v)
export function parseGitHubPin(value:unknown):{pin:GitHubResolvedPin;repository:string}|undefined{
  if(!mapping(value)||!mapping(value.key)||!mapping(value.key.repo)||!mapping(value.resolution))return
  const repo=value.key.repo,resolution=value.resolution,id=integer(repo.repository_id)
  if(!id||repo.host!=="github.com"||resolution.kind!=="github"||typeof resolution.locator!=="string")return
  const target=locator({kind:"external-ref",id:resolution.locator,required:true})
  if(!target)return
  const expected=target.kind==="commit"?commitPin(target.repository,repoKey(id),target.commit):
    target.kind==="blob"&&value.key.kind==="git-document"&&withinDocumentRoot(value.key.root,target.path)&&
      typeof value.key.blob==="string"&&OID.test(value.key.blob)?
      documentPin(target.repository,repoKey(id),value.key.root,target.commit,target.path,value.key.blob):
    target.kind==="attempt"?ciPin(target.repository,repoKey(id),target.run,target.attempt):
    target.kind==="job"&&target.attempt!==undefined?ciPin(target.repository,repoKey(id),target.run,target.attempt,target.job):null
  if(!expected)return
  try{if(canonical(value)!==canonical(expected))return}catch{return}
  return {pin:expected,repository:target.repository}
}
export const validateGitHubPin=(value:unknown)=>parseGitHubPin(value)?.pin
